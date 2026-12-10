const STORAGE_CHATS = 'nexus_ai_chats_v1';
const STORAGE_SETTINGS = 'nexus_ai_settings_v1';
const STORAGE_THEME = 'nexus_ai_theme_v1';

const DEFAULT_SETTINGS = {
  provider: 'auto',
  apiKey: '',
  model: '',
  baseUrl: 'http://127.0.0.1:11434',
  systemPrompt:
    'You are a helpful, accurate, and thoughtful AI assistant. Answer questions clearly, concisely, and truthfully.',
};

const PROVIDER_LABELS = {
  auto: 'Auto',
  gemini: 'Gemini',
  openai: 'OpenAI',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  anthropic: 'Claude',
  ollama: 'Ollama',
  custom: 'Custom AI',
  knowledge: 'Built-in Knowledge',
};

const els = {
  sidebar: document.getElementById('sidebar'),
  sidebarOverlay: document.getElementById('sidebarOverlay'),
  openSidebarBtn: document.getElementById('openSidebarBtn'),
  closeSidebarBtn: document.getElementById('closeSidebarBtn'),
  newChatBtn: document.getElementById('newChatBtn'),
  chatList: document.getElementById('chatList'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  themeLabel: document.getElementById('themeLabel'),
  openSettingsBtn: document.getElementById('openSettingsBtn'),
  providerPill: document.getElementById('providerPill'),
  providerPillText: document.getElementById('providerPillText'),
  chatContainer: document.getElementById('chatContainer'),
  welcomeView: document.getElementById('welcomeView'),
  messagesList: document.getElementById('messagesList'),
  chatForm: document.getElementById('chatForm'),
  promptInput: document.getElementById('promptInput'),
  sendBtn: document.getElementById('sendBtn'),
  stopBtn: document.getElementById('stopBtn'),
  settingsModal: document.getElementById('settingsModal'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  settingsForm: document.getElementById('settingsForm'),
  providerSelect: document.getElementById('providerSelect'),
  apiKeyField: document.getElementById('apiKeyField'),
  apiKeyInput: document.getElementById('apiKeyInput'),
  toggleKeyVisibility: document.getElementById('toggleKeyVisibility'),
  modelField: document.getElementById('modelField'),
  modelInput: document.getElementById('modelInput'),
  baseUrlField: document.getElementById('baseUrlField'),
  baseUrlInput: document.getElementById('baseUrlInput'),
  systemPromptInput: document.getElementById('systemPromptInput'),
  resetSettingsBtn: document.getElementById('resetSettingsBtn'),
};

let chats = loadJson(STORAGE_CHATS, []);
let settings = { ...DEFAULT_SETTINGS, ...loadJson(STORAGE_SETTINGS, {}) };
let activeChatId = chats[0]?.id || null;
let serverHealth = null;
let activeAbortController = null;

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveChats() {
  localStorage.setItem(STORAGE_CHATS, JSON.stringify(chats));
}

function saveSettings() {
  localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(STORAGE_THEME, theme);
  els.themeLabel.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safe lightweight Markdown renderer with code block copy support.
 */
function renderMarkdown(rawText) {
  const codeBlocks = [];
  const withPlaceholders = rawText.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const index = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'code', code: code.replace(/\n$/, '') });
    return `@@CODEBLOCK_${index}@@`;
  });

  let html = escapeHtml(withPlaceholders);

  // Inline code
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Headings
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  // Horizontal rule
  html = html.replace(/^---$/gm, '<hr />');
  // Bold & italic
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  // Safe links (http/https only)
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  // Lists & paragraphs
  const blocks = html.split(/\n{2,}/);
  html = blocks
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (/^@@CODEBLOCK_\d+@@$/.test(trimmed)) return trimmed;
      if (/^<(h1|h2|h3|hr)/.test(trimmed)) return trimmed;

      const lines = trimmed.split('\n');
      if (lines.every((l) => /^[-*] /.test(l.trim()))) {
        const items = lines.map((l) => `<li>${l.trim().slice(2)}</li>`).join('');
        return `<ul>${items}</ul>`;
      }
      if (lines.every((l) => /^\d+\. /.test(l.trim()))) {
        const items = lines.map((l) => `<li>${l.trim().replace(/^\d+\. /, '')}</li>`).join('');
        return `<ol>${items}</ol>`;
      }
      return `<p>${lines.join('<br />')}</p>`;
    })
    .join('\n');

  // Restore fenced code blocks safely
  html = html.replace(/@@CODEBLOCK_(\d+)@@/g, (_, idx) => {
    const block = codeBlocks[Number(idx)];
    if (!block) return '';
    return [
      '<div class="code-block-wrapper">',
      `<div class="code-block-header"><span>${escapeHtml(block.lang)}</span><button type="button" class="copy-code-btn">Copy</button></div>`,
      `<pre><code>${escapeHtml(block.code)}</code></pre>`,
      '</div>',
    ].join('');
  });

  return html;
}

function getActiveChat() {
  return chats.find((c) => c.id === activeChatId) || null;
}

function createNewChat() {
  const id = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const chat = { id, title: 'New chat', messages: [], createdAt: Date.now() };
  chats.unshift(chat);
  activeChatId = id;
  saveChats();
  renderSidebar();
  renderMessages();
  els.promptInput.focus();
}

function deleteChat(id) {
  chats = chats.filter((c) => c.id !== id);
  if (activeChatId === id) {
    activeChatId = chats[0]?.id || null;
  }
  saveChats();
  renderSidebar();
  renderMessages();
}

function renderSidebar() {
  els.chatList.innerHTML = '';
  if (chats.length === 0) {
    const empty = document.createElement('div');
    empty.style.padding = '10px';
    empty.style.fontSize = '12.5px';
    empty.style.color = 'var(--text-muted)';
    empty.textContent = 'No conversations yet.';
    els.chatList.appendChild(empty);
    return;
  }

  for (const chat of chats) {
    const item = document.createElement('div');
    item.className = `chat-item${chat.id === activeChatId ? ' active' : ''}`;
    item.addEventListener('click', () => {
      activeChatId = chat.id;
      renderSidebar();
      renderMessages();
      closeMobileSidebar();
    });

    const titleSpan = document.createElement('span');
    titleSpan.className = 'chat-item-title';
    titleSpan.textContent = chat.title || 'New chat';

    const delBtn = document.createElement('button');
    delBtn.className = 'chat-item-delete';
    delBtn.type = 'button';
    delBtn.title = 'Delete chat';
    delBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2m-1 0v14H9V6" stroke-linecap="round"/></svg>';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteChat(chat.id);
    });

    item.append(titleSpan, delBtn);
    els.chatList.appendChild(item);
  }
}

function createMessageElement(msg, index, isStreaming = false) {
  const row = document.createElement('div');
  row.className = `message-row ${msg.role}`;

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = msg.role === 'user' ? 'You' : 'AI';

  const bubble = document.createElement('div');
  bubble.className = 'message-bubble';

  const content = document.createElement('div');
  content.className = 'message-content';

  if (msg.role === 'user') {
    content.textContent = msg.content;
  } else if (!msg.content && isStreaming) {
    content.innerHTML = '<div class="typing-dots"><span></span><span></span><span></span></div>';
  } else {
    content.innerHTML = renderMarkdown(msg.content);
  }

  bubble.appendChild(content);

  if (msg.role === 'assistant' && !isStreaming && msg.content) {
    const actions = document.createElement('div');
    actions.className = 'message-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'msg-action-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(msg.content);
      copyBtn.textContent = 'Copied!';
      setTimeout(() => (copyBtn.textContent = 'Copy'), 1400);
    });
    actions.appendChild(copyBtn);

    if (index === (getActiveChat()?.messages.length ?? 0) - 1) {
      const regenBtn = document.createElement('button');
      regenBtn.type = 'button';
      regenBtn.className = 'msg-action-btn';
      regenBtn.textContent = 'Regenerate';
      regenBtn.addEventListener('click', regenerateLastResponse);
      actions.appendChild(regenBtn);
    }

    bubble.appendChild(actions);
  }

  row.append(avatar, bubble);
  return row;
}

function renderMessages() {
  const chat = getActiveChat();
  const hasMessages = Boolean(chat && chat.messages.length > 0);

  els.welcomeView.hidden = hasMessages;
  els.messagesList.hidden = !hasMessages;
  els.messagesList.innerHTML = '';

  if (!hasMessages) return;

  chat.messages.forEach((msg, idx) => {
    const isStreamingMsg = Boolean(activeAbortController && idx === chat.messages.length - 1 && msg.role === 'assistant');
    els.messagesList.appendChild(createMessageElement(msg, idx, isStreamingMsg));
  });

  els.chatContainer.scrollTop = els.chatContainer.scrollHeight;
}

function updateProviderPill() {
  if (settings.provider === 'auto') {
    const def = serverHealth?.activeDefault;
    if (def && def.provider !== 'knowledge') {
      els.providerPillText.textContent = `${PROVIDER_LABELS[def.provider] || def.provider} (${def.model})`;
      return;
    }
    els.providerPillText.textContent = 'Built-in Free Knowledge Mode';
    return;
  }

  const label = PROVIDER_LABELS[settings.provider] || settings.provider;
  els.providerPillText.textContent = settings.model ? `${label} (${settings.model})` : label;
}

async function fetchHealth() {
  try {
    const res = await fetch('/api/health');
    if (res.ok) {
      serverHealth = await res.json();
    }
  } catch {
    // Ignore transient health error
  }
  updateProviderPill();
}

function setGeneratingState(isGenerating) {
  els.stopBtn.hidden = !isGenerating;
  els.sendBtn.hidden = isGenerating;
  els.promptInput.disabled = isGenerating;
}

async function sendPrompt(promptText) {
  const text = promptText.trim();
  if (!text || activeAbortController) return;

  let chat = getActiveChat();
  if (!chat) {
    createNewChat();
    chat = getActiveChat();
  }

  if (chat.messages.length === 0) {
    chat.title = text.slice(0, 42) + (text.length > 42 ? '…' : '');
  }

  chat.messages.push({ role: 'user', content: text });
  const assistantMsg = { role: 'assistant', content: '' };
  chat.messages.push(assistantMsg);

  els.promptInput.value = '';
  els.promptInput.style.height = 'auto';
  els.sendBtn.disabled = true;

  const controller = new AbortController();
  activeAbortController = controller;
  setGeneratingState(true);
  saveChats();
  renderSidebar();
  renderMessages();

  try {
    const payloadMessages = chat.messages.slice(0, -1);
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        messages: payloadMessages,
        provider: settings.provider,
        apiKey: settings.apiKey,
        model: settings.model,
        baseUrl: settings.baseUrl,
        systemPrompt: settings.systemPrompt,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Server error (${res.status})`);
    }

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
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;

        const evt = JSON.parse(jsonStr);
        if (evt.type === 'delta' && evt.text) {
          assistantMsg.content += evt.text;
          updateLastAssistantBubble(assistantMsg.content);
        } else if (evt.type === 'error') {
          throw new Error(evt.error || 'AI generation error');
        }
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      if (!assistantMsg.content) {
        assistantMsg.content = '*Generation stopped.*';
      }
    } else {
      assistantMsg.content = `**Error:** ${err.message}`;
    }
  } finally {
    activeAbortController = null;
    setGeneratingState(false);
    saveChats();
    renderMessages();
    els.promptInput.focus();
  }
}

function updateLastAssistantBubble(text) {
  const lastContent = els.messagesList.querySelector('.message-row.assistant:last-child .message-content');
  if (lastContent) {
    lastContent.innerHTML = renderMarkdown(text);
    els.chatContainer.scrollTop = els.chatContainer.scrollHeight;
  }
}

function regenerateLastResponse() {
  const chat = getActiveChat();
  if (!chat || chat.messages.length < 2 || activeAbortController) return;
  const last = chat.messages[chat.messages.length - 1];
  if (last.role === 'assistant') {
    chat.messages.pop();
  }
  const lastUser = chat.messages[chat.messages.length - 1];
  if (!lastUser || lastUser.role !== 'user') return;
  const promptText = lastUser.content;
  chat.messages.pop();
  saveChats();
  sendPrompt(promptText);
}

function syncSettingsFieldsVisibility() {
  const p = els.providerSelect.value;
  const needsKey = !['knowledge', 'ollama'].includes(p);
  const needsUrl = p === 'ollama' || p === 'custom';
  const needsModel = p !== 'knowledge';

  els.apiKeyField.hidden = !needsKey;
  els.baseUrlField.hidden = !needsUrl;
  els.modelField.hidden = !needsModel;

  if (p === 'ollama' && !els.baseUrlInput.value) {
    els.baseUrlInput.value = 'http://127.0.0.1:11434';
  }
}

function openSettingsModal() {
  els.providerSelect.value = settings.provider;
  els.apiKeyInput.value = settings.apiKey;
  els.modelInput.value = settings.model;
  els.baseUrlInput.value = settings.baseUrl;
  els.systemPromptInput.value = settings.systemPrompt;
  syncSettingsFieldsVisibility();
  els.settingsModal.hidden = false;
}

function closeSettingsModal() {
  els.settingsModal.hidden = true;
}

function closeMobileSidebar() {
  els.sidebar.classList.remove('mobile-open');
  els.sidebarOverlay.hidden = true;
}

// Event Listeners
els.openSidebarBtn.addEventListener('click', () => {
  if (window.innerWidth <= 780) {
    els.sidebar.classList.add('mobile-open');
    els.sidebarOverlay.hidden = false;
  } else {
    els.sidebar.classList.toggle('collapsed');
  }
});

els.closeSidebarBtn.addEventListener('click', closeMobileSidebar);
els.sidebarOverlay.addEventListener('click', closeMobileSidebar);

els.newChatBtn.addEventListener('click', () => {
  createNewChat();
  closeMobileSidebar();
});

els.themeToggleBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

els.openSettingsBtn.addEventListener('click', openSettingsModal);
els.providerPill.addEventListener('click', openSettingsModal);
els.closeSettingsBtn.addEventListener('click', closeSettingsModal);
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) closeSettingsModal();
});

els.providerSelect.addEventListener('change', syncSettingsFieldsVisibility);

els.toggleKeyVisibility.addEventListener('click', () => {
  const isPass = els.apiKeyInput.type === 'password';
  els.apiKeyInput.type = isPass ? 'text' : 'password';
  els.toggleKeyVisibility.textContent = isPass ? 'Hide' : 'Show';
});

els.resetSettingsBtn.addEventListener('click', () => {
  settings = { ...DEFAULT_SETTINGS };
  saveSettings();
  openSettingsModal();
  updateProviderPill();
});

els.settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  settings = {
    provider: els.providerSelect.value,
    apiKey: els.apiKeyInput.value.trim(),
    model: els.modelInput.value.trim(),
    baseUrl: els.baseUrlInput.value.trim(),
    systemPrompt: els.systemPromptInput.value.trim() || DEFAULT_SETTINGS.systemPrompt,
  };
  saveSettings();
  updateProviderPill();
  closeSettingsModal();
});

els.promptInput.addEventListener('input', () => {
  els.promptInput.style.height = 'auto';
  els.promptInput.style.height = `${Math.min(els.promptInput.scrollHeight, 180)}px`;
  els.sendBtn.disabled = !els.promptInput.value.trim();
});

els.promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (els.promptInput.value.trim()) {
      sendPrompt(els.promptInput.value);
    }
  }
});

els.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  sendPrompt(els.promptInput.value);
});

els.stopBtn.addEventListener('click', () => {
  if (activeAbortController) {
    activeAbortController.abort();
  }
});

// Event delegation for Copy Code buttons
els.messagesList.addEventListener('click', async (e) => {
  const btn = e.target.closest('.copy-code-btn');
  if (!btn) return;
  const codeEl = btn.closest('.code-block-wrapper')?.querySelector('pre code');
  if (!codeEl) return;
  await navigator.clipboard.writeText(codeEl.textContent || '');
  btn.textContent = 'Copied!';
  setTimeout(() => (btn.textContent = 'Copy'), 1400);
});

document.querySelectorAll('.prompt-card').forEach((card) => {
  card.addEventListener('click', () => {
    const prompt = card.getAttribute('data-prompt');
    if (prompt) sendPrompt(prompt);
  });
});

// Initialize
applyTheme(localStorage.getItem(STORAGE_THEME) || 'dark');
renderSidebar();
renderMessages();
fetchHealth();
