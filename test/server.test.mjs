import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { evaluateMathExpression, tryAnswerMath } from '../lib/math.mjs';
import { answerWithKnowledgeBase } from '../lib/knowledge.mjs';
import { resolveProviderConfig } from '../lib/providers.mjs';
import { createAppServer } from '../server.mjs';

function invokeServer(server, { method = 'GET', url = '/', body = null }) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough();
    req.method = method;
    req.url = url;
    req.headers = { 'content-type': 'application/json' };

    const chunks = [];
    const res = new PassThrough();
    res.statusCode = 200;
    res.headers = {};
    res.writeHead = (code, headers = {}) => {
      res.statusCode = code;
      res.headers = headers;
    };
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('finish', () => {
      resolve({
        statusCode: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
    });

    server.emit('request', req, res);
    if (body !== null) {
      req.end(typeof body === 'string' ? body : JSON.stringify(body));
    } else {
      req.end();
    }
    req.on('error', reject);
  });
}

test('evaluateMathExpression handles arithmetic, powers, functions, and percentages', () => {
  assert.equal(evaluateMathExpression('2 + 3 * 4'), 14);
  assert.equal(evaluateMathExpression('(245 * 18) + sqrt(144) - 15% of 200'), 4392);
  assert.equal(evaluateMathExpression('2^10'), 1024);
  assert.equal(evaluateMathExpression('1 / 0'), null);
  assert.equal(evaluateMathExpression('process.exit(1)'), null);
});

test('tryAnswerMath extracts natural language math queries', () => {
  const ans = tryAnswerMath('What is 25 * 48?');
  assert.ok(ans && ans.includes('1200'));
  assert.equal(tryAnswerMath('Who is Ada Lovelace?'), null);
});

test('answerWithKnowledgeBase handles greetings, units, and math offline', async () => {
  const greeting = await answerWithKnowledgeBase('Hello!', { enableWebLookup: false });
  assert.match(greeting, /AI Chatbox/i);

  const temp = await answerWithKnowledgeBase('Convert 100 C to F', { enableWebLookup: false });
  assert.match(temp, /212°F/);

  const math = await answerWithKnowledgeBase('Calculate 12 * 12', { enableWebLookup: false });
  assert.match(math, /144/);
});

test('resolveProviderConfig selects auto provider from env or falls back to knowledge', () => {
  const fallback = resolveProviderConfig({ provider: 'auto' }, {});
  assert.equal(fallback.provider, 'knowledge');

  const gemini = resolveProviderConfig({ provider: 'auto' }, { GEMINI_API_KEY: 'test-key' });
  assert.equal(gemini.provider, 'gemini');
  assert.equal(gemini.apiKey, 'test-key');

  const custom = resolveProviderConfig(
    { provider: 'custom', baseUrl: 'https://example.com/v1', apiKey: 'k', model: 'm' },
    {}
  );
  assert.equal(custom.endpoint, 'https://example.com/v1/chat/completions');
});

test('HTTP server serves static UI, health, and SSE chat stream', async () => {
  const server = createAppServer({ env: {}, enableWebLookup: false });

  const indexRes = await invokeServer(server, { method: 'GET', url: '/' });
  assert.equal(indexRes.statusCode, 200);
  assert.match(indexRes.body, /Nexus AI/);

  const cssRes = await invokeServer(server, { method: 'GET', url: '/styles.css' });
  assert.equal(cssRes.statusCode, 200);
  assert.match(cssRes.body, /\.app-shell/);

  const healthRes = await invokeServer(server, { method: 'GET', url: '/api/health' });
  assert.equal(healthRes.statusCode, 200);
  const health = JSON.parse(healthRes.body);
  assert.equal(health.ok, true);
  assert.equal(health.activeDefault.provider, 'knowledge');

  const badChatRes = await invokeServer(server, {
    method: 'POST',
    url: '/api/chat',
    body: { messages: [] },
  });
  assert.equal(badChatRes.statusCode, 400);

  const chatRes = await invokeServer(server, {
    method: 'POST',
    url: '/api/chat',
    body: {
      messages: [{ role: 'user', content: 'What is 15 * 6?' }],
    },
  });
  assert.equal(chatRes.statusCode, 200);
  assert.match(chatRes.body, /"type":"meta"/);
  assert.match(chatRes.body, /"type":"delta"/);
  assert.match(chatRes.body, /90/);
  assert.match(chatRes.body, /"type":"done"/);
});
