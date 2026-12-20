let config = null;
let tonePresets = {};
let history = [];
let isWorking = false;
let pendingAttachment = null;
let liveToolCards = new Map();
let liveContainer = null;
let liveThinkingEl = null;

// DOM elements
const headerPetName = document.getElementById('header-pet-name');
const headerStateBadge = document.getElementById('header-state-badge');
const headerModelInfo = document.getElementById('header-model-info');
const setupBanner = document.getElementById('setup-banner');
const chatScroll = document.getElementById('chat-scroll');
const emptyState = document.getElementById('empty-state');
const welcomeTitle = document.getElementById('welcome-title');
const messagesList = document.getElementById('messages-list');
const liveTurnArea = document.getElementById('live-turn-area');
const chatInput = document.getElementById('chat-input');
const btnSend = document.getElementById('btn-send');
const btnStop = document.getElementById('btn-stop');
const attachmentPreview = document.getElementById('attachment-preview');
const attachmentThumb = document.getElementById('attachment-thumb');
const attachmentDim = document.getElementById('attachment-dim');
const settingsOverlay = document.getElementById('settings-overlay');

const STATE_LABELS = {
  idle: '待機中',
  wake: '剛醒來 ✨',
  work: '工作中…',
  milestone: '任務完成 ⭐'
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Lightweight safe Markdown renderer (handles code blocks, inline code, bold, italic, lists, links)
function renderMarkdown(rawText) {
  const text = String(rawText || '');
  const codeBlocks = [];
  let html = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code class="lang-${escapeHtml(lang)}">${escapeHtml(code.trimEnd())}</code></pre>`);
    return `@@CODEBLOCK_${idx}@@`;
  });

  html = escapeHtml(html);

  // Inline code
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Bold & italic
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  // Links
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');

  // Paragraphs & simple bullet lists
  const lines = html.split(/\r?\n/);
  const out = [];
  let inList = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^@@CODEBLOCK_\d+@@$/.test(trimmed)) {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push(trimmed);
      continue;
    }
    const listMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (listMatch) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${listMatch[1]}</li>`);
    } else {
      if (inList) { out.push('</ul>'); inList = false; }
      if (trimmed === '') {
        out.push('');
      } else {
        out.push(`<p>${line}</p>`);
      }
    }
  }
  if (inList) out.push('</ul>');

  let finalHtml = out.join('\n');
  codeBlocks.forEach((block, idx) => {
    finalHtml = finalHtml.replace(`@@CODEBLOCK_${idx}@@`, block);
  });
  return finalHtml;
}

function summarizeArgs(args) {
  if (!args || typeof args !== 'object') return '';
  if (args.command) return args.command;
  if (args.path) return args.path;
  if (args.target) return args.target;
  if (args.directory) return args.directory;
  if (args.keys) return args.keys;
  if (args.text) return `"${String(args.text).slice(0, 40)}"`;
  if (args.x !== undefined && args.y !== undefined) return `(${args.x}, ${args.y})`;
  const s = JSON.stringify(args);
  return s === '{}' ? '' : s.slice(0, 60);
}

function createToolCardElement({ id, name, args, status = 'running', output = '', imageBase64 = null }) {
  const card = document.createElement('div');
  card.className = `tool-card ${status}`;
  card.dataset.toolId = id;

  const statusText = status === 'running'
    ? '執行中…'
    : status === 'ok'
      ? '✓ 完成'
      : status === 'rejected'
        ? '⛔ 已拒絕'
        : '✕ 失敗';

  const statusClass = status === 'running' ? 'running' : status === 'ok' ? 'ok' : status === 'rejected' ? 'rejected' : 'err';

  card.innerHTML = `
    <div class="tool-card-head">
      <div class="tool-head-left">
        <span class="tool-name">⚡ ${escapeHtml(name)}</span>
        <span class="tool-arg-preview">${escapeHtml(summarizeArgs(args))}</span>
      </div>
      <span class="tool-status ${statusClass}">${statusText}</span>
    </div>
    <div class="tool-card-body">
      <div class="tool-section-label">參數</div>
      <pre class="tool-pre tool-args-pre">${escapeHtml(JSON.stringify(args || {}, null, 2))}</pre>
      <div class="tool-section-label tool-out-label ${output ? '' : 'hidden'}">執行結果</div>
      <pre class="tool-pre tool-out-pre ${output ? '' : 'hidden'}">${escapeHtml(output || '')}</pre>
      ${imageBase64 ? `<img class="msg-img" src="data:image/jpeg;base64,${imageBase64}" alt="screenshot" />` : ''}
    </div>
  `;

  card.querySelector('.tool-card-head').addEventListener('click', () => {
    card.classList.toggle('expanded');
  });

  return card;
}

function updateToolCard(card, { ok, rejected, output, imageBase64 }) {
  card.classList.remove('running', 'ok', 'failed', 'rejected');
  const statusEl = card.querySelector('.tool-status');
  if (rejected) {
    card.classList.add('rejected');
    statusEl.className = 'tool-status rejected';
    statusEl.textContent = '⛔ 已拒絕';
  } else if (ok) {
    card.classList.add('ok');
    statusEl.className = 'tool-status ok';
    statusEl.textContent = '✓ 完成';
  } else {
    card.classList.add('failed');
    statusEl.className = 'tool-status err';
    statusEl.textContent = '✕ 失敗';
  }

  const outLabel = card.querySelector('.tool-out-label');
  const outPre = card.querySelector('.tool-out-pre');
  if (output) {
    outLabel.classList.remove('hidden');
    outPre.classList.remove('hidden');
    outPre.textContent = output;
  }

  if (imageBase64) {
    const body = card.querySelector('.tool-card-body');
    const img = document.createElement('img');
    img.className = 'msg-img';
    img.src = `data:image/jpeg;base64,${imageBase64}`;
    body.appendChild(img);
  }
}

function scrollToBottom() {
  chatScroll.scrollTop = chatScroll.scrollHeight;
}

function renderMessageItem(msg) {
  const wrap = document.createElement('div');
  wrap.className = `msg ${msg.role}`;

  if (msg.role === 'assistant' && Array.isArray(msg.toolLogs) && msg.toolLogs.length > 0) {
    const stack = document.createElement('div');
    stack.className = 'tool-stack';
    for (const t of msg.toolLogs) {
      const st = t.rejected ? 'rejected' : t.ok ? 'ok' : 'failed';
      stack.appendChild(createToolCardElement({
        id: t.id,
        name: t.name,
        args: t.args,
        status: st,
        output: t.output
      }));
    }
    wrap.appendChild(stack);
  }

  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  if (msg.role === 'user') {
    bubble.textContent = msg.text;
    if (msg.imageBase64) {
      const img = document.createElement('img');
      img.className = 'msg-img';
      img.src = `data:image/jpeg;base64,${msg.imageBase64}`;
      bubble.appendChild(img);
    } else if (msg.hasImage) {
      const badge = document.createElement('div');
      badge.style.cssText = 'font-size:11px;opacity:0.85;margin-top:4px;';
      badge.textContent = '📎 [已附螢幕截圖]';
      bubble.appendChild(badge);
    }
  } else {
    bubble.innerHTML = renderMarkdown(msg.text);
  }

  wrap.appendChild(bubble);
  messagesList.appendChild(wrap);
}

function renderHistory() {
  messagesList.innerHTML = '';
  if (!history || history.length === 0) {
    emptyState.classList.remove('hidden');
  } else {
    emptyState.classList.add('hidden');
    history.forEach(renderMessageItem);
  }
  scrollToBottom();
}

function updateHeaderFromConfig() {
  if (!config) return;
  const petName = (config.persona && config.persona.petName) || 'Yuno';
  headerPetName.textContent = petName;
  welcomeTitle.textContent = `⚡ ${petName} 電腦指令控制台`;

  const provider = (config.ai && config.ai.provider) || 'gemini';
  let model = '';
  let needsKey = false;
  if (provider === 'gemini') {
    model = config.ai.gemini.model;
    needsKey = !config.ai.gemini.apiKey;
  } else if (provider === 'openai') {
    model = config.ai.openai.model;
    needsKey = !config.ai.openai.apiKey;
  } else if (provider === 'anthropic') {
    model = config.ai.anthropic.model;
    needsKey = !config.ai.anthropic.apiKey;
  } else {
    model = config.ai.compatible.model;
    needsKey = !config.ai.compatible.baseUrl;
  }

  const providerLabel = {
    gemini: 'Gemini',
    openai: 'OpenAI',
    anthropic: 'Claude',
    compatible: '自訂端點'
  }[provider] || provider;

  headerModelInfo.textContent = `${providerLabel} · ${model || '未指定模型'}`;
  setupBanner.classList.toggle('hidden', !needsKey);
}

function updatePetStateBadge(state) {
  headerStateBadge.textContent = STATE_LABELS[state] || state;
  headerStateBadge.className = `state-badge state-${state}`;
}

function setWorkingUI(working) {
  isWorking = working;
  btnSend.classList.toggle('hidden', working);
  btnStop.classList.toggle('hidden', !working);
  chatInput.disabled = working;
}

function startLiveTurn() {
  liveTurnArea.innerHTML = '';
  liveToolCards.clear();

  liveContainer = document.createElement('div');
  liveContainer.className = 'msg assistant';

  const stack = document.createElement('div');
  stack.className = 'tool-stack';
  stack.id = 'live-tool-stack';
  liveContainer.appendChild(stack);

  liveThinkingEl = document.createElement('div');
  liveThinkingEl.className = 'thinking-row';
  liveThinkingEl.innerHTML = `<span class="spinner"></span><span id="live-thinking-text">思考與規劃中…</span>`;
  liveContainer.appendChild(liveThinkingEl);

  liveTurnArea.appendChild(liveContainer);
  scrollToBottom();
}

function clearLiveTurn() {
  liveTurnArea.innerHTML = '';
  liveToolCards.clear();
  liveContainer = null;
  liveThinkingEl = null;
}

async function sendCurrentMessage(overrideText = null) {
  if (isWorking) return;
  const text = (overrideText !== null ? overrideText : chatInput.value).trim();
  if (!text && !pendingAttachment) return;

  const imageToSend = pendingAttachment;
  chatInput.value = '';
  chatInput.style.height = 'auto';
  clearAttachment();

  emptyState.classList.add('hidden');
  const userMsg = {
    role: 'user',
    text: text || '（附上一張螢幕截圖）',
    hasImage: Boolean(imageToSend),
    imageBase64: imageToSend ? imageToSend.base64 : undefined
  };
  history.push(userMsg);
  renderMessageItem(userMsg);
  scrollToBottom();

  setWorkingUI(true);
  startLiveTurn();

  const res = await window.yunoAPI.sendMessage({
    text: userMsg.text,
    image: imageToSend
  });

  clearLiveTurn();
  setWorkingUI(false);

  if (res && res.ok && res.message) {
    history.push(res.message);
    renderMessageItem(res.message);
  } else {
    const errDiv = document.createElement('div');
    errDiv.className = 'msg assistant error';
    errDiv.innerHTML = `<div class="msg-bubble">⚠️ ${escapeHtml((res && res.error) || '發生未知錯誤')}</div>`;
    messagesList.appendChild(errDiv);
  }
  scrollToBottom();
  chatInput.focus();
}

function clearAttachment() {
  pendingAttachment = null;
  attachmentPreview.classList.add('hidden');
  attachmentThumb.src = '';
}

// Auto-resize textarea
chatInput.addEventListener('input', () => {
  chatInput.style.height = 'auto';
  chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
});

chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendCurrentMessage();
  }
});

btnSend.addEventListener('click', () => sendCurrentMessage());
btnStop.addEventListener('click', () => window.yunoAPI.abortTurn());

document.getElementById('btn-attach-screen').addEventListener('click', async () => {
  const btn = document.getElementById('btn-attach-screen');
  btn.disabled = true;
  try {
    const cap = await window.yunoAPI.captureQuickScreenshot();
    pendingAttachment = { base64: cap.base64, mimeType: cap.mimeType };
    attachmentThumb.src = `data:${cap.mimeType};base64,${cap.base64}`;
    attachmentDim.textContent = `${cap.width} × ${cap.height}`;
    attachmentPreview.classList.remove('hidden');
    chatInput.focus();
  } catch (err) {
    console.error(err);
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btn-remove-attachment').addEventListener('click', clearAttachment);

document.querySelectorAll('.quick-chips .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    const p = btn.dataset.prompt;
    if (p) sendCurrentMessage(p);
  });
});

document.getElementById('btn-new-chat').addEventListener('click', async () => {
  if (isWorking) return;
  await window.yunoAPI.clearHistory();
  history = [];
  renderHistory();
});

document.getElementById('btn-hide').addEventListener('click', () => {
  window.yunoAPI.hideChat();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!settingsOverlay.classList.contains('hidden')) {
      closeSettings();
    } else {
      window.yunoAPI.hideChat();
    }
  }
});

// Handle live agent events (thinking, tools, approval requests)
window.yunoAPI.onAgentEvent((ev) => {
  if (!liveContainer) return;
  const stack = liveContainer.querySelector('#live-tool-stack');
  const thinkingText = liveContainer.querySelector('#live-thinking-text');

  if (ev.type === 'thinking') {
    if (thinkingText) {
      thinkingText.textContent = ev.step > 1 ? `分析結果並規劃下一步（第 ${ev.step} 步）…` : '思考中…';
    }
    scrollToBottom();
  } else if (ev.type === 'status' && ev.text) {
    if (thinkingText) thinkingText.textContent = ev.text;
    scrollToBottom();
  } else if (ev.type === 'thought' && ev.text) {
    const p = document.createElement('div');
    p.className = 'msg-bubble';
    p.style.cssText = 'opacity:0.88;font-size:12.5px;';
    p.innerHTML = renderMarkdown(ev.text);
    stack.appendChild(p);
    scrollToBottom();
  } else if (ev.type === 'tool_start') {
    const card = createToolCardElement({
      id: ev.id,
      name: ev.name,
      args: ev.args,
      status: 'running'
    });
    liveToolCards.set(ev.id, card);
    stack.appendChild(card);
    if (thinkingText) thinkingText.textContent = `執行工具：${ev.name}…`;
    scrollToBottom();
  } else if (ev.type === 'approval_request') {
    const card = document.createElement('div');
    card.className = 'approval-card';
    card.innerHTML = `
      <div class="approval-title">🛡️ 請求確認執行：<code>${escapeHtml(ev.name)}</code></div>
      <pre class="approval-args">${escapeHtml(JSON.stringify(ev.args || {}, null, 2))}</pre>
      <div class="approval-actions">
        <button type="button" class="btn-deny">⛔ 拒絕</button>
        <button type="button" class="btn-approve">✅ 允許執行</button>
      </div>
    `;
    const approveBtn = card.querySelector('.btn-approve');
    const denyBtn = card.querySelector('.btn-deny');
    approveBtn.addEventListener('click', () => {
      window.yunoAPI.respondApproval(ev.id, true);
      card.remove();
    });
    denyBtn.addEventListener('click', () => {
      window.yunoAPI.respondApproval(ev.id, false);
      card.remove();
    });
    stack.appendChild(card);
    if (thinkingText) thinkingText.textContent = `等待你確認 ${ev.name}…`;
    scrollToBottom();
  } else if (ev.type === 'tool_end') {
    const card = liveToolCards.get(ev.id);
    if (card) {
      updateToolCard(card, ev);
    }
    scrollToBottom();
  }
});

// ========================
// SETTINGS UI LOGIC
// ========================
let selectedProvider = 'gemini';
let selectedTone = 'sengoku_yuno';

function switchSettingsTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-pane').forEach((p) => {
    p.classList.toggle('active', p.dataset.pane === tabName);
  });
}

function selectProviderUI(provider) {
  selectedProvider = provider;
  document.querySelectorAll('.provider-card').forEach((c) => {
    c.classList.toggle('active', c.dataset.provider === provider);
  });
  document.querySelectorAll('.provider-section').forEach((s) => {
    s.classList.toggle('hidden', s.dataset.providerFields !== provider);
  });
}

function renderTonePresetsUI() {
  const grid = document.getElementById('tone-preset-grid');
  grid.innerHTML = '';
  Object.entries(tonePresets).forEach(([key, item]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tone-card ${selectedTone === key ? 'active' : ''}`;
    btn.innerHTML = `<strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.description)}</span>`;
    btn.addEventListener('click', () => {
      selectedTone = key;
      renderTonePresetsUI();
    });
    grid.appendChild(btn);
  });
}

function populateSettingsForm(cfg) {
  if (!cfg) return;
  selectProviderUI((cfg.ai && cfg.ai.provider) || 'gemini');

  document.getElementById('cfg-gemini-key').value = (cfg.ai.gemini && cfg.ai.gemini.apiKey) || '';
  document.getElementById('cfg-gemini-model').value = (cfg.ai.gemini && cfg.ai.gemini.model) || 'gemini-3.5-flash-lite';
  document.getElementById('cfg-gemini-fallback').value = (cfg.ai.gemini && cfg.ai.gemini.fallbackModel) || '';

  document.getElementById('cfg-openai-key').value = (cfg.ai.openai && cfg.ai.openai.apiKey) || '';
  document.getElementById('cfg-openai-model').value = (cfg.ai.openai && cfg.ai.openai.model) || 'gpt-4o';

  document.getElementById('cfg-anthropic-key').value = (cfg.ai.anthropic && cfg.ai.anthropic.apiKey) || '';
  document.getElementById('cfg-anthropic-model').value = (cfg.ai.anthropic && cfg.ai.anthropic.model) || 'claude-sonnet-4-20250514';

  document.getElementById('cfg-compat-url').value = (cfg.ai.compatible && cfg.ai.compatible.baseUrl) || 'http://localhost:11434/v1';
  document.getElementById('cfg-compat-key').value = (cfg.ai.compatible && cfg.ai.compatible.apiKey) || '';
  document.getElementById('cfg-compat-model').value = (cfg.ai.compatible && cfg.ai.compatible.model) || 'qwen2.5:14b';

  const temp = cfg.ai.temperature ?? 0.7;
  document.getElementById('cfg-temp').value = temp;
  document.getElementById('val-temp').textContent = temp;
  document.getElementById('cfg-max-steps').value = cfg.ai.maxSteps || 15;

  // Persona
  document.getElementById('cfg-pet-name').value = (cfg.persona && cfg.persona.petName) || '千石ユノ';
  document.getElementById('cfg-reply-length').value = (cfg.persona && cfg.persona.replyLength) || 'short';
  selectedTone = (cfg.persona && cfg.persona.tonePreset) || 'sengoku_yuno';
  renderTonePresetsUI();
  document.getElementById('cfg-custom-prompt').value = (cfg.persona && cfg.persona.customPrompt) || '';
  document.getElementById('cfg-wake-greeting').value = (cfg.persona && cfg.persona.wakeGreeting) || '';
  document.getElementById('cfg-use-emoji').checked = cfg.persona.useEmoji !== false;
  document.getElementById('cfg-milestone-chat').checked = Boolean(cfg.persona.milestoneOnChat);

  // Self-Talk
  const st = cfg.selfTalk || {};
  document.getElementById('cfg-st-enabled').checked = st.enabled !== false;
  document.getElementById('cfg-st-interact').checked = st.interactReactions !== false;
  document.getElementById('cfg-st-window').checked = st.windowAwareness !== false;
  document.getElementById('cfg-st-ai').checked = Boolean(st.useAiGeneration);
  document.getElementById('cfg-st-min').value = st.minMinutes ?? 1;
  document.getElementById('cfg-st-max').value = st.maxMinutes ?? 3;

  // User
  document.getElementById('cfg-user-nickname').value = (cfg.user && cfg.user.nickname) || '';
  document.getElementById('cfg-user-lang').value = (cfg.user && cfg.user.language) || '繁體中文';
  document.getElementById('cfg-user-bio').value = (cfg.user && cfg.user.bio) || '';
  document.getElementById('cfg-user-instructions').value = (cfg.user && cfg.user.customInstructions) || '';

  // Control
  const safety = (cfg.control && cfg.control.safetyMode) || 'confirm_risky';
  document.querySelectorAll('input[name="safety-mode"]').forEach((r) => {
    r.checked = r.value === safety;
  });
  document.getElementById('cfg-work-dir').value = (cfg.control && cfg.control.defaultWorkDir) || '';
  document.getElementById('cfg-enable-shell').checked = cfg.control.enableShell !== false;
  document.getElementById('cfg-enable-file-write').checked = cfg.control.enableFileWrite !== false;
  document.getElementById('cfg-enable-gui').checked = cfg.control.enableGuiControl !== false;

  // Pet
  const size = (cfg.pet && cfg.pet.size) || 260;
  document.getElementById('cfg-pet-size').value = size;
  document.getElementById('val-pet-size').textContent = size;
  const opacityPct = Math.round(((cfg.pet && cfg.pet.opacity) ?? 1) * 100);
  document.getElementById('cfg-pet-opacity').value = opacityPct;
  document.getElementById('val-pet-opacity').textContent = opacityPct;
  document.getElementById('cfg-hotkey').value = (cfg.pet && cfg.pet.hotkey) || 'Ctrl+Shift+Y';
  document.getElementById('cfg-auto-start').checked = cfg.pet.autoStart !== false;
  document.getElementById('cfg-always-on-top').checked = cfg.pet.alwaysOnTop !== false;
  document.getElementById('cfg-show-bubble').checked = cfg.pet.showBubble !== false;

  // Sound
  const snd = cfg.sound || {};
  document.getElementById('cfg-sound-enabled').checked = snd.enabled !== false;
  document.getElementById('cfg-sound-clock').checked = snd.hourlyClock !== false;
  document.getElementById('cfg-sound-quiet-night').checked = snd.quietLateNight !== false;
  const volPct = Math.round((snd.volume !== undefined ? Number(snd.volume) : 0.8) * 100);
  document.getElementById('cfg-sound-vol').value = volPct;
  document.getElementById('val-sound-vol').textContent = volPct;

  document.getElementById('test-result').textContent = '';
  document.getElementById('save-toast').textContent = '';
}

function collectSettingsForm() {
  const safetyChecked = document.querySelector('input[name="safety-mode"]:checked');
  return {
    ...config,
    ai: {
      provider: selectedProvider,
      gemini: {
        apiKey: document.getElementById('cfg-gemini-key').value.trim(),
        model: document.getElementById('cfg-gemini-model').value.trim() || 'gemini-3.5-flash-lite',
        fallbackModel: document.getElementById('cfg-gemini-fallback').value.trim()
      },
      openai: {
        apiKey: document.getElementById('cfg-openai-key').value.trim(),
        model: document.getElementById('cfg-openai-model').value.trim() || 'gpt-4o'
      },
      anthropic: {
        apiKey: document.getElementById('cfg-anthropic-key').value.trim(),
        model: document.getElementById('cfg-anthropic-model').value.trim() || 'claude-sonnet-4-20250514'
      },
      compatible: {
        baseUrl: document.getElementById('cfg-compat-url').value.trim() || 'http://localhost:11434/v1',
        apiKey: document.getElementById('cfg-compat-key').value.trim(),
        model: document.getElementById('cfg-compat-model').value.trim() || 'qwen2.5:14b'
      },
      temperature: Number(document.getElementById('cfg-temp').value) || 0.7,
      maxSteps: Math.min(Math.max(Number(document.getElementById('cfg-max-steps').value) || 15, 1), 30)
    },
    persona: {
      petName: document.getElementById('cfg-pet-name').value.trim() || '千石ユノ',
      tonePreset: selectedTone,
      customPrompt: document.getElementById('cfg-custom-prompt').value.trim(),
      replyLength: document.getElementById('cfg-reply-length').value,
      useEmoji: document.getElementById('cfg-use-emoji').checked,
      milestoneOnChat: document.getElementById('cfg-milestone-chat').checked,
      wakeGreeting: document.getElementById('cfg-wake-greeting').value.trim()
    },
    selfTalk: {
      enabled: document.getElementById('cfg-st-enabled').checked,
      interactReactions: document.getElementById('cfg-st-interact').checked,
      windowAwareness: document.getElementById('cfg-st-window').checked,
      useAiGeneration: document.getElementById('cfg-st-ai').checked,
      minMinutes: Math.max(0.25, Number(document.getElementById('cfg-st-min').value) || 1),
      maxMinutes: Math.max(0.25, Number(document.getElementById('cfg-st-max').value) || 3)
    },
    user: {
      nickname: document.getElementById('cfg-user-nickname').value.trim() || '主人',
      language: document.getElementById('cfg-user-lang').value,
      bio: document.getElementById('cfg-user-bio').value.trim(),
      customInstructions: document.getElementById('cfg-user-instructions').value.trim()
    },
    control: {
      safetyMode: safetyChecked ? safetyChecked.value : 'confirm_risky',
      defaultWorkDir: document.getElementById('cfg-work-dir').value.trim(),
      enableShell: document.getElementById('cfg-enable-shell').checked,
      enableFileWrite: document.getElementById('cfg-enable-file-write').checked,
      enableGuiControl: document.getElementById('cfg-enable-gui').checked
    },
    pet: {
      ...config.pet,
      size: Number(document.getElementById('cfg-pet-size').value) || 260,
      opacity: (Number(document.getElementById('cfg-pet-opacity').value) || 100) / 100,
      hotkey: document.getElementById('cfg-hotkey').value.trim() || 'Ctrl+Shift+Y',
      autoStart: document.getElementById('cfg-auto-start').checked,
      alwaysOnTop: document.getElementById('cfg-always-on-top').checked,
      showBubble: document.getElementById('cfg-show-bubble').checked
    },
    sound: {
      enabled: document.getElementById('cfg-sound-enabled').checked,
      hourlyClock: document.getElementById('cfg-sound-clock').checked,
      quietLateNight: document.getElementById('cfg-sound-quiet-night').checked,
      volume: (Number(document.getElementById('cfg-sound-vol').value) || 0) / 100
    }
  };
}

function openSettings(tab = 'ai') {
  populateSettingsForm(config);
  switchSettingsTab(tab);
  settingsOverlay.classList.remove('hidden');
}

function closeSettings() {
  settingsOverlay.classList.add('hidden');
}

document.getElementById('btn-open-settings').addEventListener('click', () => openSettings('ai'));
document.getElementById('btn-quick-setup').addEventListener('click', () => openSettings('ai'));
document.getElementById('btn-close-settings').addEventListener('click', closeSettings);
document.getElementById('btn-cancel-settings').addEventListener('click', closeSettings);

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchSettingsTab(btn.dataset.tab));
});

document.querySelectorAll('.provider-card').forEach((card) => {
  card.addEventListener('click', () => selectProviderUI(card.dataset.provider));
});

document.querySelectorAll('.eye-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
  });
});

document.querySelectorAll('.mini-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const input = document.getElementById(chip.dataset.fill);
    if (input) input.value = chip.dataset.val;
  });
});

document.getElementById('cfg-temp').addEventListener('input', (e) => {
  document.getElementById('val-temp').textContent = e.target.value;
});
document.getElementById('cfg-pet-size').addEventListener('input', (e) => {
  document.getElementById('val-pet-size').textContent = e.target.value;
  window.yunoAPI.resizePet(Number(e.target.value), true);
});
document.getElementById('cfg-pet-opacity').addEventListener('input', (e) => {
  document.getElementById('val-pet-opacity').textContent = e.target.value;
});
document.getElementById('cfg-sound-vol').addEventListener('input', (e) => {
  document.getElementById('val-sound-vol').textContent = e.target.value;
});

document.querySelectorAll('.sound-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    window.yunoAPI.testSound(btn.dataset.sound);
  });
});

document.querySelectorAll('.anim-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    window.yunoAPI.triggerAnimation(btn.dataset.anim);
  });
});

document.getElementById('btn-test-selftalk').addEventListener('click', () => {
  window.yunoAPI.triggerSelfTalk();
});

document.getElementById('btn-start-showcase').addEventListener('click', () => {
  window.yunoAPI.startShowcase();
});

document.getElementById('btn-stop-showcase').addEventListener('click', () => {
  window.yunoAPI.stopShowcase();
});

document.getElementById('btn-test-conn').addEventListener('click', async () => {
  const resEl = document.getElementById('test-result');
  resEl.className = 'test-result';
  resEl.textContent = '連線測試中…';
  const draftCfg = collectSettingsForm();
  const res = await window.yunoAPI.testConnection(draftCfg);
  resEl.className = `test-result ${res.ok ? 'ok' : 'err'}`;
  resEl.textContent = res.ok ? `✅ ${res.message}` : `❌ ${res.message}`;
});

document.getElementById('btn-fetch-models').addEventListener('click', async () => {
  const resEl = document.getElementById('test-result');
  const wrap = document.getElementById('fetched-models-wrap');
  const chips = document.getElementById('fetched-models-chips');
  resEl.className = 'test-result';
  resEl.textContent = '讀取可用模型中…';
  const draftCfg = collectSettingsForm();
  const res = await window.yunoAPI.listModels(draftCfg);
  if (!res || !res.ok || !res.models || res.models.length === 0) {
    resEl.className = 'test-result err';
    resEl.textContent = `❌ ${(res && res.message) || '找不到可用模型'}`;
    wrap.classList.add('hidden');
    return;
  }
  resEl.className = 'test-result ok';
  resEl.textContent = `✅ 找到 ${res.models.length} 個可用模型，點擊下方套用`;
  chips.innerHTML = '';
  const targetInputId = {
    gemini: 'cfg-gemini-model',
    openai: 'cfg-openai-model',
    anthropic: 'cfg-anthropic-model',
    compatible: 'cfg-compat-model'
  }[selectedProvider];

  res.models.slice(0, 24).forEach((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini-chip';
    b.textContent = m;
    b.addEventListener('click', () => {
      const inp = document.getElementById(targetInputId);
      if (inp) inp.value = m;
    });
    chips.appendChild(b);
  });
  wrap.classList.remove('hidden');
});

document.getElementById('btn-save-settings').addEventListener('click', async () => {
  const newCfg = collectSettingsForm();
  const res = await window.yunoAPI.saveConfig(newCfg);
  if (res && res.ok) {
    config = res.config;
    updateHeaderFromConfig();
    const toast = document.getElementById('save-toast');
    toast.textContent = '✅ 已儲存並套用！';
    setTimeout(() => closeSettings(), 450);
  }
});

// IPC subscriptions
window.yunoAPI.onPetState(({ state }) => {
  updatePetStateBadge(state);
});

window.yunoAPI.onConfigUpdated((newCfg) => {
  config = newCfg;
  updateHeaderFromConfig();
});

window.yunoAPI.onOpenSettings((tab) => {
  openSettings(tab || 'ai');
});

window.yunoAPI.onFocusInput(() => {
  if (settingsOverlay.classList.contains('hidden')) {
    setTimeout(() => chatInput.focus(), 60);
  }
});

// Boot
window.yunoAPI.getInitData().then((data) => {
  config = data.config;
  tonePresets = data.tonePresets || {};
  history = data.history || [];
  updateHeaderFromConfig();
  updatePetStateBadge(data.petState || 'idle');
  setWorkingUI(Boolean(data.isWorking));
  renderHistory();
});
