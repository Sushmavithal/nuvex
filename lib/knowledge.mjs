import { tryAnswerMath } from './math.mjs';

const CONVERSATIONAL_RULES = [
  {
    pattern: /^(hi|hello|hey|good\s*(morning|afternoon|evening)|howdy|greetings)[!.\s]*$/i,
    reply: () =>
      "Hello! I'm your AI Chatbox assistant. Ask me any general knowledge question, math calculation, unit conversion, or connect an AI provider key (Gemini, OpenAI, Groq, Anthropic, or local Ollama) in **Settings** for full ChatGPT-style reasoning, coding, and writing.",
  },
  {
    pattern: /^(who are you|what are you|what can you do|help)[?\s!]*$/i,
    reply: () =>
      [
        "I'm **Nexus AI Chatbox**, your web assistant.",
        '',
        '- **Full AI Mode (Recommended):** Add a free **Google Gemini**, **Groq**, **OpenAI**, **OpenRouter**, **Anthropic**, or local **Ollama** configuration in **Settings** (or `.env`) for full ChatGPT-level answers, coding, debugging, essays, and multi-turn reasoning.',
        '- **Built-in Free Knowledge Mode (Active when no key is set):** I can solve math expressions, convert common units, tell the date/time, and look up factual answers from Wikipedia & DuckDuckGo.',
      ].join('\n'),
  },
  {
    pattern: /\b(what time is it|current time|time now)\b/i,
    reply: () => `The current server local time is **${new Date().toLocaleTimeString()}** (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`,
  },
  {
    pattern: /\b(what('s| is) the date|today('s| is) date|current date|what day is (it|today))\b/i,
    reply: () =>
      `Today is **${new Date().toLocaleDateString(undefined, {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })}**.`,
  },
];

const UNIT_CONVERSIONS = [
  {
    regex: /(-?\d+(?:\.\d+)?)\s*(?:°?\s*c|celsius)\s+(?:to|in)\s+(?:°?\s*f|fahrenheit)/i,
    convert: (v) => `${v}°C = **${Number(((v * 9) / 5 + 32).toFixed(4))}°F**`,
  },
  {
    regex: /(-?\d+(?:\.\d+)?)\s*(?:°?\s*f|fahrenheit)\s+(?:to|in)\s+(?:°?\s*c|celsius)/i,
    convert: (v) => `${v}°F = **${Number((((v - 32) * 5) / 9).toFixed(4))}°C**`,
  },
  {
    regex: /(-?\d+(?:\.\d+)?)\s*(?:km|kilometers?|kilometres?)\s+(?:to|in)\s+(?:mi|miles?)/i,
    convert: (v) => `${v} km = **${Number((v * 0.621371).toFixed(4))} miles**`,
  },
  {
    regex: /(-?\d+(?:\.\d+)?)\s*(?:mi|miles?)\s+(?:to|in)\s+(?:km|kilometers?|kilometres?)/i,
    convert: (v) => `${v} miles = **${Number((v * 1.609344).toFixed(4))} km**`,
  },
  {
    regex: /(-?\d+(?:\.\d+)?)\s*(?:kg|kilograms?)\s+(?:to|in)\s+(?:lb|lbs|pounds?)/i,
    convert: (v) => `${v} kg = **${Number((v * 2.20462262).toFixed(4))} lbs**`,
  },
  {
    regex: /(-?\d+(?:\.\d+)?)\s*(?:lb|lbs|pounds?)\s+(?:to|in)\s+(?:kg|kilograms?)/i,
    convert: (v) => `${v} lbs = **${Number((v * 0.45359237).toFixed(4))} kg**`,
  },
];

function tryUnitConversion(prompt) {
  for (const rule of UNIT_CONVERSIONS) {
    const match = prompt.match(rule.regex);
    if (match) {
      const value = Number(match[1]);
      if (Number.isFinite(value)) {
        return rule.convert(value);
      }
    }
  }
  return null;
}

function cleanQuestionToSearchQuery(question) {
  return question
    .trim()
    .replace(/^(who|what|where|when|why|how|tell me about|explain|define)\s+(is|are|was|were|did|does|do|the|a|an)?\s*/i, '')
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/[?!.]+$/g, '')
    .trim();
}

async function fetchJsonWithTimeout(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'NexusAIChatbox/1.0 (local-assistant)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function lookupWikipedia(query) {
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
    query
  )}&limit=3&namespace=0&format=json`;
  const searchData = await fetchJsonWithTimeout(searchUrl);

  let titles = Array.isArray(searchData?.[1]) ? searchData[1] : [];

  // Fall back to full-text Wikipedia search if prefix opensearch has no hits
  if (titles.length === 0) {
    const fullTextUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=3&format=json`;
    const fullTextData = await fetchJsonWithTimeout(fullTextUrl);
    if (Array.isArray(fullTextData?.query?.search)) {
      titles = fullTextData.query.search.map((hit) => hit.title).filter(Boolean);
    }
  }

  const candidateTitle = titles[0] || query;

  const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
    candidateTitle.replace(/\s+/g, '_')
  )}`;
  const summary = await fetchJsonWithTimeout(summaryUrl);

  if (summary?.extract && summary.type !== 'disambiguation') {
    const pageUrl = summary.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(candidateTitle)}`;
    return {
      title: summary.title || candidateTitle,
      extract: summary.extract,
      source: pageUrl,
    };
  }

  // If first hit was disambiguation, try second title
  if (titles[1]) {
    const secondUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
      titles[1].replace(/\s+/g, '_')
    )}`;
    const secondSummary = await fetchJsonWithTimeout(secondUrl);
    if (secondSummary?.extract) {
      return {
        title: secondSummary.title || titles[1],
        extract: secondSummary.extract,
        source:
          secondSummary.content_urls?.desktop?.page ||
          `https://en.wikipedia.org/wiki/${encodeURIComponent(titles[1])}`,
      };
    }
  }

  return null;
}

async function lookupDuckDuckGo(query) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const data = await fetchJsonWithTimeout(url);
  if (!data) return null;

  const text = data.AbstractText || data.Answer || data.Definition;
  if (!text) return null;

  return {
    title: data.Heading || query,
    extract: text,
    source: data.AbstractURL || '',
  };
}

/**
 * Generates an accurate answer in Built-in Free Knowledge Mode (when no LLM API key is set).
 */
export async function answerWithKnowledgeBase(prompt, { enableWebLookup = true } = {}) {
  const trimmed = (prompt || '').trim();
  if (!trimmed) {
    return 'Please enter a question so I can help.';
  }

  for (const rule of CONVERSATIONAL_RULES) {
    if (rule.pattern.test(trimmed)) {
      return rule.reply();
    }
  }

  const unitResult = tryUnitConversion(trimmed);
  if (unitResult) return unitResult;

  const mathResult = tryAnswerMath(trimmed);
  if (mathResult) return mathResult;

  if (enableWebLookup) {
    const searchQuery = cleanQuestionToSearchQuery(trimmed) || trimmed;
    const ddg = await lookupDuckDuckGo(trimmed);
    const wiki = await lookupWikipedia(searchQuery);

    const best = wiki || ddg;
    if (best) {
      const sourceLine = best.source ? `\n\n*Source: [${best.title}](${best.source})*` : '';
      return `### ${best.title}\n\n${best.extract}${sourceLine}\n\n---\n*Answered in **Built-in Free Knowledge Mode**. For open-ended coding, essays, or complex reasoning like ChatGPT, add a free Gemini/Groq/OpenAI API key or Ollama in **Settings**.*`;
    }
  }

  return [
    "I'm currently running in **Built-in Free Knowledge Mode** (no AI model API key configured yet), and I couldn't find a direct instant lookup for that question.",
    '',
    'To unlock full ChatGPT-style answers for **any** question (coding, reasoning, writing, translation, math explanations, and conversation):',
    '1. Click **Settings** in the bottom-left sidebar.',
    '2. Choose a provider — **Google Gemini** (free key at aistudio.google.com), **Groq** (free tier), **OpenAI**, **Anthropic**, or **Local Ollama** (100% free & offline).',
    '3. Paste your API key and save — your chat will immediately stream full AI answers!',
  ].join('\n');
}
