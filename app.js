/* ═══════════════════════════════════════════════════════ NEXUS AI — app.js ══ */

// ─── Marked.js Configuration ─────────────────────────────────────────────────

marked.setOptions({
  breaks: true,
  gfm: true,
  highlight: null,
});

const renderer = new marked.Renderer();
renderer.code = function(code, lang) {
  const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
  let highlighted;
  try {
    highlighted = hljs.highlight(typeof code === 'object' ? code.text || '' : code, { language }).value;
  } catch {
    highlighted = typeof code === 'object' ? code.text || '' : code;
  }
  const displayLang = language === 'plaintext' ? 'text' : language;
  return `
    <div class="code-block-wrapper">
      <div class="code-block-header">
        <span class="code-lang">${displayLang}</span>
        <button class="btn-copy-code" onclick="copyCode(this)">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
          Copy
        </button>
      </div>
      <pre><code class="hljs language-${language}">${highlighted}</code></pre>
    </div>`;
};
marked.use({ renderer });

// ─── State ───────────────────────────────────────────────────────────────────

const state = {
  conversations: [],
  currentConvId: null,
  models: {},             // { claude: [...], gemini: [...], openai: [...] }
  activeModel: null,      // { id, name, provider }
  isStreaming: false,
  streamController: null,
  totalTokens: 0,
  registeredProviders: [],
};

// ─── Constants ───────────────────────────────────────────────────────────────

const STORAGE_KEY = 'nexus_conversations';
const MAX_CONVERSATIONS = 100;

const PROVIDER_INFO = {
  claude:  { label: 'Claude',  icon: '◆', color: 'var(--claude)' },
  gemini:  { label: 'Gemini',  icon: '✦', color: 'var(--gemini)' },
  openai:  { label: 'OpenAI',  icon: '◎', color: 'var(--openai)' },
};

// ─── LocalStorage ────────────────────────────────────────────────────────────

function loadConversations() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveConversations() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.conversations.slice(0, MAX_CONVERSATIONS)));
  } catch (e) { console.warn('Storage save failed:', e); }
}

function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ─── Conversation Management ─────────────────────────────────────────────────

function createConversation(title = 'New Chat') {
  const conv = {
    id: genId(),
    title,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
    model: state.activeModel ? { ...state.activeModel } : null,
    systemPrompt: el('system-prompt').value || '',
    temperature: parseFloat(el('temperature').value) || 0.7,
    totalTokens: 0,
  };
  state.conversations.unshift(conv);
  saveConversations();
  return conv;
}

function getCurrentConv() {
  return state.conversations.find(c => c.id === state.currentConvId) || null;
}

function switchConversation(id) {
  const conv = state.conversations.find(c => c.id === id);
  if (!conv) return;
  state.currentConvId = id;

  // Restore model
  if (conv.model) {
    state.activeModel = { ...conv.model };
    updateActiveModelBadge();
    highlightActiveModel();
  }

  // Restore settings
  el('system-prompt').value = conv.systemPrompt || '';
  el('temperature').value = conv.temperature || 0.7;
  el('temp-value').textContent = conv.temperature || 0.7;

  // Update token display
  state.totalTokens = conv.totalTokens || 0;
  updateTokenDisplay();

  // Render messages
  renderMessages(conv.messages);
  updateChatTitle(conv.title);
  renderChatList();
}

function deleteConversation(id) {
  const idx = state.conversations.findIndex(c => c.id === id);
  if (idx === -1) return;
  state.conversations.splice(idx, 1);
  saveConversations();

  if (state.currentConvId === id) {
    if (state.conversations.length > 0) {
      switchConversation(state.conversations[0].id);
    } else {
      state.currentConvId = null;
      showWelcomeScreen();
      updateChatTitle('New Chat');
    }
  }
  renderChatList();
}

function renameConversation(id, newTitle) {
  const conv = state.conversations.find(c => c.id === id);
  if (!conv || !newTitle.trim()) return;
  conv.title = newTitle.trim();
  conv.updatedAt = Date.now();
  saveConversations();
  renderChatList();
  if (state.currentConvId === id) updateChatTitle(conv.title);
}

function autoTitleConversation(conv, firstUserMessage) {
  const words = firstUserMessage.trim().split(/\s+/).slice(0, 6).join(' ');
  conv.title = words.length > 40 ? words.slice(0, 40) + '…' : words;
  conv.updatedAt = Date.now();
  saveConversations();
  renderChatList();
  updateChatTitle(conv.title);
}

// ─── API Calls ────────────────────────────────────────────────────────────────

async function apiSaveKey(provider, apiKey) {
  const res = await fetch('/api/keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, apiKey }),
  });
  return res.json();
}

async function apiRemoveKey(provider) {
  const res = await fetch(`/api/keys/${provider}`, { method: 'DELETE' });
  return res.json();
}

async function apiFetchProviders() {
  const res = await fetch('/api/keys');
  const data = await res.json();
  return data.providers || [];
}

async function apiFetchModels() {
  const res = await fetch('/api/models');
  return res.json();
}

// ─── Models Loading ───────────────────────────────────────────────────────────

async function loadModels(showSpinner = true) {
  const btn = el('btn-refresh-models');
  if (showSpinner) btn.classList.add('spinning');

  try {
    const data = await apiFetchModels();
    state.models = {};

    for (const [provider, info] of Object.entries(data.models || {})) {
      if (info && info.models) {
        state.models[provider] = info.models;
      }
    }
    renderModelPanel();

    if (Object.keys(state.models).length === 0) {
      // No models — show empty state
      el('models-empty').classList.remove('hidden');
    }
  } catch (err) {
    showToast('Failed to load models: ' + err.message, 'error');
  } finally {
    if (showSpinner) btn.classList.remove('spinning');
  }
}

async function checkRegisteredProviders() {
  state.registeredProviders = await apiFetchProviders();
  updateKeyStatusUI();
}

// ─── Model Panel Rendering ────────────────────────────────────────────────────

function renderModelPanel() {
  const container = el('model-list-container');
  const empty = el('models-empty');

  const providerEntries = Object.entries(state.models);
  if (providerEntries.length === 0) {
    container.innerHTML = '';
    container.appendChild(empty);
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  container.innerHTML = '';

  for (const [provider, models] of providerEntries) {
    if (!models || models.length === 0) continue;
    const info = PROVIDER_INFO[provider] || { label: provider, icon: '●' };

    const group = document.createElement('div');
    group.className = 'provider-group';
    group.dataset.provider = provider;

    group.innerHTML = `
      <div class="provider-group-header">
        <span class="provider-group-dot"></span>
        <span>${info.label} Models</span>
        <span class="provider-model-count">${models.length}</span>
        <svg class="provider-group-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <polyline points="6 9 12 15 18 9"/>
        </svg>
      </div>
      <div class="provider-models" style="max-height: ${models.length * 50}px">
        ${models.map(m => `
          <div class="model-item ${state.activeModel?.id === m.id ? 'active' : ''}"
               data-id="${m.id}" data-provider="${provider}" data-name="${escHtml(m.name)}">
            <span class="model-item-name">${escHtml(m.name)}</span>
            ${m.contextWindow ? `<span class="model-context">${m.contextWindow}</span>` : ''}
          </div>
        `).join('')}
      </div>
    `;

    // Toggle collapse
    group.querySelector('.provider-group-header').addEventListener('click', () => {
      group.classList.toggle('collapsed');
    });

    // Model click
    group.querySelectorAll('.model-item').forEach(item => {
      item.addEventListener('click', () => {
        const model = {
          id: item.dataset.id,
          name: item.dataset.name,
          provider: item.dataset.provider,
        };
        selectModel(model);
      });
    });

    container.appendChild(group);
  }
}

function selectModel(model) {
  state.activeModel = model;
  updateActiveModelBadge();
  highlightActiveModel();

  // Update current conversation model
  const conv = getCurrentConv();
  if (conv) {
    conv.model = { ...model };
    saveConversations();
  }

  showToast(`Switched to ${model.name}`, 'success');
}

function highlightActiveModel() {
  document.querySelectorAll('.model-item').forEach(item => {
    item.classList.toggle('active', item.dataset.id === state.activeModel?.id);
  });
}

function updateActiveModelBadge() {
  const nameEl = el('active-model-name');
  const dot = document.querySelector('.model-dot');

  if (state.activeModel) {
    nameEl.textContent = state.activeModel.name;
    if (dot) {
      dot.classList.add('active');
      const info = PROVIDER_INFO[state.activeModel.provider];
      if (info) dot.style.background = info.color;
    }
  } else {
    nameEl.textContent = 'No model selected';
    if (dot) { dot.classList.remove('active'); dot.style.background = ''; }
  }
}

// ─── Chat List Rendering ──────────────────────────────────────────────────────

function renderChatList(filter = '') {
  const list = el('chat-list');
  const filterLower = filter.toLowerCase();

  let convs = state.conversations;
  if (filterLower) {
    convs = convs.filter(c => c.title.toLowerCase().includes(filterLower));
  }

  if (convs.length === 0) {
    list.innerHTML = `<div class="chat-list-empty">${filter ? 'No chats found' : 'No conversations yet'}</div>`;
    return;
  }

  list.innerHTML = convs.map(conv => {
    const model = conv.model;
    const provider = model?.provider || '';
    const info = PROVIDER_INFO[provider];
    const providerIcon = info ? `<span style="color:${info.color}">${info.icon}</span>` : '💬';
    const date = formatDate(conv.updatedAt);

    return `
      <div class="chat-item ${conv.id === state.currentConvId ? 'active' : ''}" data-id="${conv.id}">
        <div class="chat-item-icon">${providerIcon}</div>
        <div class="chat-item-content">
          <div class="chat-item-title">${escHtml(conv.title)}</div>
          <div class="chat-item-meta">${date} · ${conv.messages.length} msg</div>
        </div>
        <div class="chat-item-actions">
          <button class="chat-item-btn rename-btn" data-id="${conv.id}" title="Rename">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
            </svg>
          </button>
          <button class="chat-item-btn delete delete-btn" data-id="${conv.id}" title="Delete">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
            </svg>
          </button>
        </div>
      </div>
    `;
  }).join('');

  // Click events
  list.querySelectorAll('.chat-item').forEach(item => {
    item.addEventListener('click', e => {
      if (e.target.closest('.chat-item-actions')) return;
      switchConversation(item.dataset.id);
    });
  });

  list.querySelectorAll('.rename-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      openRenameModal(btn.dataset.id);
    });
  });

  list.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (confirm('Delete this conversation?')) deleteConversation(btn.dataset.id);
    });
  });
}

// ─── Message Rendering ────────────────────────────────────────────────────────

function renderMessages(messages) {
  const container = el('messages');
  container.innerHTML = '';
  hideWelcomeScreen();

  if (messages.length === 0) {
    showWelcomeScreen();
    return;
  }

  messages.forEach(msg => {
    container.appendChild(createMessageEl(msg));
  });

  scrollToBottom();
}

function createMessageEl(msg) {
  const wrap = document.createElement('div');
  wrap.className = `message ${msg.role}`;
  wrap.dataset.id = msg.id;
  if (msg.provider) wrap.dataset.provider = msg.provider;

  const info = PROVIDER_INFO[msg.provider] || {};
  const avatarText = msg.role === 'user' ? 'You' : (info.icon || 'AI');
  const roleName = msg.role === 'user' ? 'You' : (state.activeModel?.name || msg.modelName || 'Assistant');
  const time = msg.timestamp ? formatTime(msg.timestamp) : '';

  const contentHtml = msg.role === 'user'
    ? escHtml(msg.content).replace(/\n/g, '<br>')
    : renderMarkdown(msg.content);

  wrap.innerHTML = `
    <div class="message-avatar">${avatarText}</div>
    <div class="message-body">
      <div class="message-header">
        <span class="message-role">${escHtml(roleName)}</span>
        ${msg.modelName && msg.role === 'assistant' ? `<span class="message-model-tag">${escHtml(msg.modelName)}</span>` : ''}
        ${time ? `<span class="message-timestamp">${time}</span>` : ''}
      </div>
      <div class="message-content">${contentHtml}</div>
      <div class="message-actions">
        <button class="msg-action-btn" onclick="copyMessage(this, '${msg.id}')">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
          </svg>
          Copy
        </button>
        ${msg.role === 'assistant' ? `
        <button class="msg-action-btn" onclick="regenerateMessage('${msg.id}')">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="23 4 23 10 17 10"/>
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
          </svg>
          Regenerate
        </button>` : ''}
      </div>
    </div>
  `;
  return wrap;
}

function appendMessage(msg) {
  hideWelcomeScreen();
  const container = el('messages');
  const msgEl = createMessageEl(msg);
  container.appendChild(msgEl);
  scrollToBottom();
  return msgEl;
}

function appendStreamingMessage(role, provider) {
  hideWelcomeScreen();
  const container = el('messages');

  const info = PROVIDER_INFO[provider] || {};
  const avatarText = role === 'user' ? 'You' : (info.icon || 'AI');
  const roleName = state.activeModel?.name || 'Assistant';

  const wrap = document.createElement('div');
  wrap.className = `message ${role} streaming`;
  wrap.dataset.provider = provider || '';
  wrap.innerHTML = `
    <div class="message-avatar">${avatarText}</div>
    <div class="message-body">
      <div class="message-header">
        <span class="message-role">${escHtml(roleName)}</span>
        ${state.activeModel?.name ? `<span class="message-model-tag">${escHtml(state.activeModel.name)}</span>` : ''}
      </div>
      <div class="message-content">
        <div class="typing-indicator">
          <div class="typing-dot"></div>
          <div class="typing-dot"></div>
          <div class="typing-dot"></div>
        </div>
      </div>
    </div>
  `;
  container.appendChild(wrap);
  scrollToBottom();
  return wrap;
}

function updateStreamingMessage(wrap, fullText) {
  const contentEl = wrap.querySelector('.message-content');
  contentEl.innerHTML = renderMarkdown(fullText) || '<span style="opacity:0.4">▊</span>';
  scrollToBottom();
}

function finalizeStreamingMessage(wrap, msg) {
  wrap.classList.remove('streaming');
  wrap.dataset.id = msg.id;

  const info = PROVIDER_INFO[msg.provider] || {};
  const roleName = msg.modelName || state.activeModel?.name || 'Assistant';

  const headerEl = wrap.querySelector('.message-header');
  headerEl.innerHTML = `
    <span class="message-role">${escHtml(roleName)}</span>
    ${msg.modelName ? `<span class="message-model-tag">${escHtml(msg.modelName)}</span>` : ''}
    <span class="message-timestamp">${formatTime(msg.timestamp)}</span>
  `;

  const contentEl = wrap.querySelector('.message-content');
  contentEl.innerHTML = renderMarkdown(msg.content);

  const bodyEl = wrap.querySelector('.message-body');
  const actionsHtml = `
    <div class="message-actions">
      <button class="msg-action-btn" onclick="copyMessage(this, '${msg.id}')">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
        </svg>
        Copy
      </button>
      <button class="msg-action-btn" onclick="regenerateMessage('${msg.id}')">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="23 4 23 10 17 10"/>
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
        </svg>
        Regenerate
      </button>
    </div>
  `;
  bodyEl.insertAdjacentHTML('beforeend', actionsHtml);
}

// ─── Markdown ─────────────────────────────────────────────────────────────────

function renderMarkdown(text) {
  if (!text) return '';
  try {
    return marked.parse(text);
  } catch {
    return escHtml(text).replace(/\n/g, '<br>');
  }
}

// ─── Sending Messages ─────────────────────────────────────────────────────────

async function sendMessage() {
  const input = el('message-input');
  const content = input.value.trim();
  if (!content || state.isStreaming) return;

  if (!state.activeModel) {
    showToast('Please select a model first', 'error');
    return;
  }

  // Get or create conversation
  let conv = getCurrentConv();
  if (!conv) {
    conv = createConversation('New Chat');
    state.currentConvId = conv.id;
  }

  // User message
  const userMsg = {
    id: genId(),
    role: 'user',
    content,
    timestamp: Date.now(),
  };

  conv.messages.push(userMsg);
  conv.updatedAt = Date.now();
  if (conv.messages.length === 1) autoTitleConversation(conv, content);
  saveConversations();
  renderChatList();

  appendMessage(userMsg);
  input.value = '';
  resizeTextarea(input);
  updateCharCount();

  // Start streaming
  await streamResponse(conv);
}

async function streamResponse(conv) {
  if (!state.activeModel) return;

  state.isStreaming = true;
  setStreamingUI(true);

  const streamWrap = appendStreamingMessage('assistant', state.activeModel.provider);
  let fullText = '';
  let usage = null;

  state.streamController = new AbortController();

  try {
    const response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: state.activeModel.provider,
        model: state.activeModel.id,
        messages: conv.messages.filter(m => m.role !== 'system').map(m => ({
          role: m.role,
          content: m.content,
        })),
        systemPrompt: el('system-prompt').value || '',
        temperature: parseFloat(el('temperature').value) || 0.7,
      }),
      signal: state.streamController.signal,
    });

    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.error || 'Request failed');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (!data) continue;

        try {
          const parsed = JSON.parse(data);

          if (parsed.token) {
            fullText += parsed.token;
            updateStreamingMessage(streamWrap, fullText);
          }

          if (parsed.error) {
            throw new Error(parsed.error);
          }

          if (parsed.usage) {
            usage = parsed.usage;
          }

          if (parsed.done) {
            if (parsed.usage) usage = parsed.usage;
            break;
          }
        } catch (e) {
          if (e.message !== 'Unexpected end of JSON input') {
            throw e;
          }
        }
      }
    }

  } catch (err) {
    if (err.name === 'AbortError') {
      // User stopped generation
    } else {
      showToast('Error: ' + err.message, 'error');
      fullText = fullText || `⚠ Error: ${err.message}`;
    }
  }

  // Save assistant message
  const assistantMsg = {
    id: genId(),
    role: 'assistant',
    content: fullText || '(No response)',
    timestamp: Date.now(),
    provider: state.activeModel.provider,
    modelId: state.activeModel.id,
    modelName: state.activeModel.name,
    usage,
  };

  conv.messages.push(assistantMsg);
  conv.updatedAt = Date.now();

  // Update token count
  if (usage) {
    conv.totalTokens = (conv.totalTokens || 0) + (usage.total || usage.output || 0);
    state.totalTokens = conv.totalTokens;
    updateTokenDisplay();
  }

  saveConversations();
  renderChatList();
  finalizeStreamingMessage(streamWrap, assistantMsg);

  state.isStreaming = false;
  state.streamController = null;
  setStreamingUI(false);
}

// ─── Regenerate ───────────────────────────────────────────────────────────────

window.regenerateMessage = async function(msgId) {
  const conv = getCurrentConv();
  if (!conv || state.isStreaming) return;

  const msgIdx = conv.messages.findIndex(m => m.id === msgId);
  if (msgIdx === -1) return;

  // Remove this and all subsequent messages
  conv.messages.splice(msgIdx);
  saveConversations();
  renderMessages(conv.messages);

  await streamResponse(conv);
};

// ─── Copy Handlers ────────────────────────────────────────────────────────────

window.copyMessage = function(btn, msgId) {
  const conv = getCurrentConv();
  if (!conv) return;
  const msg = conv.messages.find(m => m.id === msgId);
  if (!msg) return;

  navigator.clipboard.writeText(msg.content).then(() => {
    btn.classList.add('copied');
    btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg> Copied`;
    setTimeout(() => {
      btn.classList.remove('copied');
      btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy`;
    }, 2000);
  });
};

window.copyCode = function(btn) {
  const pre = btn.closest('.code-block-wrapper').querySelector('pre');
  const text = pre.textContent;
  navigator.clipboard.writeText(text).then(() => {
    btn.classList.add('copied');
    btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg> Copied!`;
    setTimeout(() => {
      btn.classList.remove('copied');
      btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy`;
    }, 2000);
  });
};

// ─── Export / Import ──────────────────────────────────────────────────────────

function exportChatMarkdown() {
  const conv = getCurrentConv();
  if (!conv) { showToast('No conversation to export', 'error'); return; }

  let md = `# ${conv.title}\n\n`;
  md += `**Model:** ${conv.model?.name || 'Unknown'}\n`;
  md += `**Date:** ${new Date(conv.createdAt).toLocaleString()}\n\n---\n\n`;

  for (const msg of conv.messages) {
    const role = msg.role === 'user' ? '**You**' : `**${msg.modelName || 'Assistant'}**`;
    md += `${role}\n\n${msg.content}\n\n---\n\n`;
  }

  const blob = new Blob([md], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${conv.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.md`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Chat exported as Markdown', 'success');
}

function exportChatJSON() {
  const conv = getCurrentConv();
  if (!conv) return;
  const blob = new Blob([JSON.stringify(conv, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${conv.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

let importFileData = null;

function handleImportFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    try {
      importFileData = JSON.parse(e.target.result);
      el('import-filename').textContent = file.name;
      el('btn-do-import').disabled = false;
    } catch {
      showToast('Invalid JSON file', 'error');
      importFileData = null;
    }
  };
  reader.readAsText(file);
}

function doImport() {
  if (!importFileData) return;
  try {
    const conv = importFileData;
    if (!conv.id || !conv.messages) throw new Error('Invalid format');
    conv.id = genId(); // new ID to avoid collision
    conv.updatedAt = Date.now();
    state.conversations.unshift(conv);
    saveConversations();
    switchConversation(conv.id);
    closeModal('settings-modal');
    showToast('Chat imported successfully', 'success');
  } catch (err) {
    showToast('Import failed: ' + err.message, 'error');
  }
  importFileData = null;
  el('import-filename').textContent = 'No file chosen';
  el('btn-do-import').disabled = true;
}

// ─── Settings Modal ───────────────────────────────────────────────────────────

function updateKeyStatusUI() {
  const providers = ['claude', 'gemini', 'openai'];
  providers.forEach(p => {
    const statusEl = el(`${p}-key-status`);
    const removeBtn = el(`${p}-remove-btn`);
    const isActive = state.registeredProviders.includes(p);

    if (statusEl) {
      statusEl.textContent = isActive ? '● Active' : '○ Not set';
      statusEl.className = `key-status ${isActive ? 'active' : 'inactive'}`;
    }
    if (removeBtn) {
      removeBtn.classList.toggle('hidden', !isActive);
    }
  });
}

async function saveApiKey(provider) {
  const input = el(`${provider}-api-key`);
  const key = input.value.trim();
  if (!key) { showToast('Please enter an API key', 'error'); return; }

  try {
    const data = await apiSaveKey(provider, key);
    if (data.success) {
      input.value = '';
      if (!state.registeredProviders.includes(provider)) {
        state.registeredProviders.push(provider);
      }
      updateKeyStatusUI();
      showToast(`${provider} key saved. Loading models...`, 'success');
      await loadModels();
    } else {
      showToast(data.error || 'Failed to save key', 'error');
    }
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

async function removeApiKey(provider) {
  try {
    await apiRemoveKey(provider);
    state.registeredProviders = state.registeredProviders.filter(p => p !== provider);
    delete state.models[provider];
    updateKeyStatusUI();
    renderModelPanel();
    showToast(`${provider} key removed`, 'success');
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
}

// ─── Rename Modal ─────────────────────────────────────────────────────────────

let renamingId = null;

function openRenameModal(id) {
  const conv = state.conversations.find(c => c.id === id);
  if (!conv) return;
  renamingId = id;
  el('rename-input').value = conv.title;
  openModal('rename-modal');
  setTimeout(() => el('rename-input').focus(), 100);
}

// ─── UI Helpers ───────────────────────────────────────────────────────────────

function el(id) { return document.getElementById(id); }

function escHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showWelcomeScreen() {
  const ws = el('welcome-screen');
  if (ws) {
    ws.style.display = '';
  } else {
    el('messages').innerHTML = `<div class="welcome-screen" id="welcome-screen">
      <div class="welcome-logo">⬡</div>
      <h1 class="welcome-title">Nexus AI</h1>
      <p class="welcome-sub">Select a model and start chatting</p>
    </div>`;
  }
}

function hideWelcomeScreen() {
  const ws = el('welcome-screen');
  if (ws) ws.remove();
}

function scrollToBottom(smooth = true) {
  const wrapper = document.querySelector('.messages-wrapper');
  if (wrapper) {
    wrapper.scrollTo({ top: wrapper.scrollHeight, behavior: smooth ? 'smooth' : 'instant' });
  }
}

function updateChatTitle(title) {
  el('chat-title').textContent = title;
}

function updateTokenDisplay() {
  el('token-count').textContent = state.totalTokens > 0
    ? state.totalTokens.toLocaleString()
    : '—';
}

function setStreamingUI(streaming) {
  el('btn-send').classList.toggle('hidden', streaming);
  el('btn-stop').classList.toggle('hidden', !streaming);
  el('message-input').disabled = streaming;
}

function resizeTextarea(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 200) + 'px';
}

function updateCharCount() {
  const input = el('message-input');
  el('char-count').textContent = `${input.value.length.toLocaleString()} / 32,000`;
}

function openModal(id) {
  el(id).classList.remove('hidden');
}

function closeModal(id) {
  el(id).classList.add('hidden');
}

function showToast(msg, type = 'info') {
  const container = el('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('out');
    setTimeout(() => toast.remove(), 220);
  }, 3000);
}

function formatDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const diff = now - d;
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  if (diff < 604800000) return `${Math.floor(diff / 86400000)}d ago`;
  return d.toLocaleDateString();
}

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// ─── Event Listeners ──────────────────────────────────────────────────────────

function initEvents() {
  // New chat
  el('btn-new-chat').addEventListener('click', () => {
    state.currentConvId = null;
    state.totalTokens = 0;
    updateTokenDisplay();
    el('messages').innerHTML = '';
    showWelcomeScreen();
    updateChatTitle('New Chat');
    renderChatList();
  });

  // Send message
  el('btn-send').addEventListener('click', sendMessage);

  el('message-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  el('message-input').addEventListener('input', function() {
    resizeTextarea(this);
    updateCharCount();
  });

  // Stop generation
  el('btn-stop').addEventListener('click', () => {
    if (state.streamController) {
      state.streamController.abort();
      state.isStreaming = false;
      setStreamingUI(false);
      showToast('Generation stopped', 'info');
    }
  });

  // Search chats
  el('search-chats').addEventListener('input', function() {
    renderChatList(this.value);
  });

  // Temperature slider
  el('temperature').addEventListener('input', function() {
    el('temp-value').textContent = parseFloat(this.value).toFixed(1);
    const conv = getCurrentConv();
    if (conv) { conv.temperature = parseFloat(this.value); saveConversations(); }
  });

  // System prompt
  el('system-prompt').addEventListener('input', () => {
    const conv = getCurrentConv();
    if (conv) { conv.systemPrompt = el('system-prompt').value; saveConversations(); }
  });

  // Settings modal
  el('btn-settings').addEventListener('click', () => {
    checkRegisteredProviders().then(updateKeyStatusUI);
    openModal('settings-modal');
  });
  el('btn-open-settings').addEventListener('click', () => openModal('settings-modal'));

  // Save API keys
  document.querySelectorAll('.btn-save-key').forEach(btn => {
    btn.addEventListener('click', () => saveApiKey(btn.dataset.provider));
  });

  // Remove API keys
  document.querySelectorAll('.btn-remove-key').forEach(btn => {
    btn.addEventListener('click', () => removeApiKey(btn.dataset.provider));
  });

  // API key input Enter
  ['claude-api-key', 'gemini-api-key', 'openai-api-key'].forEach(id => {
    const input = el(id);
    if (input) {
      const provider = id.replace('-api-key', '');
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') saveApiKey(provider);
      });
    }
  });

  // Refresh models
  el('btn-refresh-models').addEventListener('click', () => loadModels());

  // Export
  el('btn-export').addEventListener('click', exportChatMarkdown);

  // Clear chat
  el('btn-clear-chat').addEventListener('click', () => {
    const conv = getCurrentConv();
    if (!conv) return;
    if (confirm('Clear all messages in this conversation?')) {
      conv.messages = [];
      conv.updatedAt = Date.now();
      saveConversations();
      renderMessages([]);
      showWelcomeScreen();
    }
  });

  // Rename chat
  el('btn-rename-chat').addEventListener('click', () => {
    if (state.currentConvId) openRenameModal(state.currentConvId);
  });

  el('btn-confirm-rename').addEventListener('click', () => {
    if (renamingId) {
      renameConversation(renamingId, el('rename-input').value);
      closeModal('rename-modal');
      renamingId = null;
    }
  });

  el('rename-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      renameConversation(renamingId, e.target.value);
      closeModal('rename-modal');
      renamingId = null;
    }
  });

  // Modal close buttons
  document.querySelectorAll('.btn-modal-close, [data-close]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  // Close modal on overlay click
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', e => {
      if (e.target === overlay) closeModal(overlay.id);
    });
  });

  // Import
  el('import-file').addEventListener('change', e => handleImportFile(e.target.files[0]));
  el('btn-import-file').addEventListener('click', () => el('import-file').click());
  el('btn-do-import').addEventListener('click', doImport);

  // Mobile sidebar toggle
  el('mobile-sidebar-toggle').addEventListener('click', () => {
    el('sidebar').classList.toggle('open');
  });

  // Provider chips on welcome screen (open settings)
  document.querySelectorAll('.provider-chip').forEach(chip => {
    chip.addEventListener('click', () => openModal('settings-modal'));
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
      e.preventDefault();
      el('btn-new-chat').click();
      el('message-input').focus();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'e') {
      e.preventDefault();
      exportChatMarkdown();
    }
    if (e.key === 'Escape') {
      ['settings-modal', 'rename-modal'].forEach(closeModal);
    }
  });
}

// ─── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  // Load saved conversations
  state.conversations = loadConversations();

  // Render initial state
  renderChatList();
  showWelcomeScreen();

  // Load registered providers
  try {
    state.registeredProviders = await apiFetchProviders();
  } catch {}

  // Load models if providers exist
  if (state.registeredProviders.length > 0) {
    await loadModels(true);
  } else {
    // Show empty model panel
    renderModelPanel();
  }

  // Load most recent conversation if exists
  if (state.conversations.length > 0) {
    switchConversation(state.conversations[0].id);
  }

  // Init event listeners
  initEvents();

  // Focus input
  el('message-input').focus();

  console.log('Nexus AI initialized ✓');
}

document.addEventListener('DOMContentLoaded', init);
