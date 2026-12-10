import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getServerProviderStatus,
  resolveProviderConfig,
  streamChatCompletion,
} from './lib/providers.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * Lightweight .env loader so no third-party dotenv dependency is needed.
 */
export function loadDotEnv(envPath = path.join(__dirname, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function sendJson(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function writeSSE(res, eventObj) {
  if (!res.writableEnded) {
    res.write(`data: ${JSON.stringify(eventObj)}\n\n`);
  }
}

function serveStaticFile(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);

  if (!resolved.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.stat(resolved, (err, stats) => {
    if (err || !stats.isFile()) {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

export function createAppServer({ env = process.env, enableWebLookup = true } = {}) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');

    if (req.method === 'GET' && url.pathname === '/api/health') {
      const providers = getServerProviderStatus(env);
      const defaultResolved = resolveProviderConfig({ provider: 'auto' }, env);
      sendJson(res, 200, {
        ok: true,
        activeDefault: {
          provider: defaultResolved.provider,
          model: defaultResolved.model,
        },
        providers,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { error: err.message });
        return;
      }

      const rawMessages = Array.isArray(body.messages) ? body.messages : [];
      const messages = rawMessages
        .filter(
          (m) =>
            m &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            m.content.trim().length > 0
        )
        .slice(-30);

      if (messages.length === 0) {
        sendJson(res, 400, { error: 'At least one non-empty message is required.' });
        return;
      }

      const providerConfig = resolveProviderConfig(
        {
          provider: body.provider || 'auto',
          apiKey: body.apiKey || '',
          model: body.model || '',
          baseUrl: body.baseUrl || '',
        },
        env
      );

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });

      const controller = new AbortController();
      res.on('close', () => controller.abort());

      writeSSE(res, {
        type: 'meta',
        provider: providerConfig.provider,
        model: providerConfig.model,
      });

      try {
        await streamChatCompletion({
          messages,
          systemPrompt: typeof body.systemPrompt === 'string' ? body.systemPrompt : '',
          providerConfig,
          signal: controller.signal,
          enableWebLookup,
          onDelta: (text) => writeSSE(res, { type: 'delta', text }),
        });
        writeSSE(res, { type: 'done' });
      } catch (err) {
        if (!controller.signal.aborted) {
          writeSSE(res, { type: 'error', error: err.message || 'Generation failed' });
        }
      } finally {
        if (!res.writableEnded) {
          res.end();
        }
      }
      return;
    }

    if (req.method === 'GET') {
      serveStaticFile(url.pathname, res);
      return;
    }

    sendJson(res, 405, { error: 'Method not allowed' });
  });
}

// Start server when executed directly
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  loadDotEnv();
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`AI Chatbox running at http://${host}:${port}`);
  });
}
