import { answerWithKnowledgeBase } from './knowledge.mjs';

export const DEFAULT_SYSTEM_PROMPT =
  'You are a helpful, accurate, and thoughtful AI assistant. Answer questions clearly, concisely, and truthfully. Use markdown formatting and code blocks where helpful. If you are uncertain about something, say so instead of guessing.';

export function getServerProviderStatus(env = process.env) {
  return {
    gemini: {
      configured: Boolean(env.GEMINI_API_KEY),
      model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    },
    openai: {
      configured: Boolean(env.OPENAI_API_KEY),
      model: env.OPENAI_MODEL || 'gpt-4o-mini',
    },
    groq: {
      configured: Boolean(env.GROQ_API_KEY),
      model: env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    },
    openrouter: {
      configured: Boolean(env.OPENROUTER_API_KEY),
      model: env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
    },
    anthropic: {
      configured: Boolean(env.ANTHROPIC_API_KEY),
      model: env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-latest',
    },
    ollama: {
      configured: Boolean(env.OLLAMA_BASE_URL),
      model: env.OLLAMA_MODEL || 'llama3.2',
      baseUrl: env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    },
  };
}

/**
 * Resolves which provider + credentials to use for a chat request.
 */
export function resolveProviderConfig({ provider = 'auto', apiKey = '', model = '', baseUrl = '' }, env = process.env) {
  const cleanKey = (apiKey || '').trim();
  const cleanModel = (model || '').trim();
  const cleanBaseUrl = (baseUrl || '').trim();

  const configs = {
    gemini: () => ({
      provider: 'gemini',
      apiKey: cleanKey || env.GEMINI_API_KEY || '',
      model: cleanModel || env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    }),
    openai: () => ({
      provider: 'openai',
      apiKey: cleanKey || env.OPENAI_API_KEY || '',
      model: cleanModel || env.OPENAI_MODEL || 'gpt-4o-mini',
      endpoint: 'https://api.openai.com/v1/chat/completions',
    }),
    groq: () => ({
      provider: 'groq',
      apiKey: cleanKey || env.GROQ_API_KEY || '',
      model: cleanModel || env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    }),
    openrouter: () => ({
      provider: 'openrouter',
      apiKey: cleanKey || env.OPENROUTER_API_KEY || '',
      model: cleanModel || env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    }),
    anthropic: () => ({
      provider: 'anthropic',
      apiKey: cleanKey || env.ANTHROPIC_API_KEY || '',
      model: cleanModel || env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-latest',
    }),
    ollama: () => ({
      provider: 'ollama',
      apiKey: '',
      model: cleanModel || env.OLLAMA_MODEL || 'llama3.2',
      baseUrl: (cleanBaseUrl || env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
    }),
    custom: () => {
      const normalized = cleanBaseUrl.replace(/\/+$/, '');
      const endpoint = normalized.endsWith('/chat/completions')
        ? normalized
        : `${normalized}/chat/completions`;
      return {
        provider: 'custom',
        apiKey: cleanKey,
        model: cleanModel || 'gpt-4o-mini',
        endpoint,
      };
    },
    knowledge: () => ({
      provider: 'knowledge',
      apiKey: '',
      model: 'built-in-knowledge',
    }),
  };

  if (provider === 'auto') {
    for (const candidate of ['gemini', 'openai', 'groq', 'openrouter', 'anthropic']) {
      const resolved = configs[candidate]();
      if (resolved.apiKey) return resolved;
    }
    if (env.OLLAMA_ENABLED === 'true') {
      return configs.ollama();
    }
    return configs.knowledge();
  }

  const builder = configs[provider] || configs.knowledge;
  return builder();
}

/**
 * Reads an SSE response stream line-by-line and invokes onEvent(dataStr) for each `data:` payload.
 */
async function consumeSSEStream(response, onDataLine) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      onDataLine(payload);
    }
  }

  if (buffer.startsWith('data:')) {
    const payload = buffer.slice(5).trim();
    if (payload && payload !== '[DONE]') {
      onDataLine(payload);
    }
  }
}

async function assertOkResponse(res, providerName) {
  if (res.ok) return;
  let detail = `${providerName} returned HTTP ${res.status}`;
  try {
    const body = await res.text();
    const parsed = JSON.parse(body);
    detail = parsed?.error?.message || parsed?.error || parsed?.message || detail;
  } catch {
    // Keep HTTP status fallback
  }
  throw new Error(detail);
}

async function streamOpenAICompatible({ endpoint, apiKey, model, messages, systemPrompt, provider, signal, onDelta }) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const fullMessages = [
    { role: 'system', content: systemPrompt || DEFAULT_SYSTEM_PROMPT },
    ...messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model,
      messages: fullMessages,
      stream: true,
      temperature: 0.7,
    }),
  });

  await assertOkResponse(res, provider);

  await consumeSSEStream(res, (payload) => {
    try {
      const json = JSON.parse(payload);
      const delta = json.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        onDelta(delta);
      }
    } catch {
      // Ignore non-JSON keepalive frames
    }
  });
}

async function streamGemini({ apiKey, model, messages, systemPrompt, signal, onDelta }) {
  const buildUrl = (targetModel) =>
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      targetModel
    )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const payloadBody = JSON.stringify({
    systemInstruction: {
      parts: [{ text: systemPrompt || DEFAULT_SYSTEM_PROMPT }],
    },
    contents,
    generationConfig: {
      temperature: 0.7,
    },
  });

  let res = await fetch(buildUrl(model), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: payloadBody,
  });

  if (!res.ok && model === 'gemini-2.5-flash') {
    res = await fetch(buildUrl('gemini-3.5-flash-lite'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: payloadBody,
    });
  }

  await assertOkResponse(res, 'Gemini');

  await consumeSSEStream(res, (payload) => {
    try {
      const json = JSON.parse(payload);
      const parts = json.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (typeof part.text === 'string' && part.text.length > 0) {
            onDelta(part.text);
          }
        }
      }
    } catch {
      // Ignore partial frame
    }
  });
}

async function streamAnthropic({ apiKey, model, messages, systemPrompt, signal, onDelta }) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    signal,
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      system: systemPrompt || DEFAULT_SYSTEM_PROMPT,
      stream: true,
      messages: messages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      })),
    }),
  });

  await assertOkResponse(res, 'Anthropic');

  await consumeSSEStream(res, (payload) => {
    try {
      const json = JSON.parse(payload);
      if (json.type === 'content_block_delta' && typeof json.delta?.text === 'string') {
        onDelta(json.delta.text);
      }
    } catch {
      // Ignore non-text events
    }
  });
}

async function streamOllama({ baseUrl, model, messages, systemPrompt, signal, onDelta }) {
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        { role: 'system', content: systemPrompt || DEFAULT_SYSTEM_PROMPT },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
  });

  await assertOkResponse(res, 'Ollama');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const json = JSON.parse(trimmed);
        if (typeof json.message?.content === 'string' && json.message.content.length > 0) {
          onDelta(json.message.content);
        }
      } catch {
        // Ignore malformed chunk
      }
    }
  }
}

/**
 * Streams a chat completion from the selected provider into onDelta(chunk).
 */
export async function streamChatCompletion({
  messages,
  systemPrompt,
  providerConfig,
  signal,
  onDelta,
  enableWebLookup = true,
}) {
  const { provider, apiKey, model, endpoint, baseUrl } = providerConfig;

  if (provider === 'knowledge') {
    const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user');
    const answer = await answerWithKnowledgeBase(lastUserMessage?.content || '', { enableWebLookup });
    // Stream in clean word-group chunks for a smooth ChatGPT-like feel
    const chunks = answer.match(/\S+\s*/g) || [answer];
    for (const chunk of chunks) {
      if (signal?.aborted) break;
      onDelta(chunk);
    }
    return;
  }

  if (provider !== 'ollama' && provider !== 'custom' && !apiKey) {
    throw new Error(`No API key configured for provider "${provider}". Add it in Settings or .env.`);
  }

  if (provider === 'gemini') {
    return streamGemini({ apiKey, model, messages, systemPrompt, signal, onDelta });
  }
  if (provider === 'anthropic') {
    return streamAnthropic({ apiKey, model, messages, systemPrompt, signal, onDelta });
  }
  if (provider === 'ollama') {
    return streamOllama({ baseUrl, model, messages, systemPrompt, signal, onDelta });
  }
  if (provider === 'custom' && !endpoint) {
    throw new Error('Custom provider requires a Base URL.');
  }
  return streamOpenAICompatible({
    endpoint,
    apiKey,
    model,
    messages,
    systemPrompt,
    provider,
    signal,
    onDelta,
  });
}
