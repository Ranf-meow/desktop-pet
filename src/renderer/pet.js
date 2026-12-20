const appEl = document.getElementById('app');
const stageEl = document.getElementById('pet-stage');
const bubbleWrap = document.getElementById('bubble-wrap');
const bubbleText = document.getElementById('bubble-text');
const btnBubbleClose = document.getElementById('btn-bubble-close');
const statePill = document.getElementById('state-pill');
const stateLabel = document.getElementById('state-label');
const sizePill = document.getElementById('size-pill');
const petDock = document.getElementById('pet-dock');
const quickInput = document.getElementById('quick-chat-input');
const btnQuickSend = document.getElementById('btn-quick-send');
const btnCommand = document.getElementById('btn-command');
const btnSettings = document.getElementById('btn-settings');

const videos = {
  idle: document.getElementById('vid-idle'),
  wake: document.getElementById('vid-wake'),
  work: document.getElementById('vid-work'),
  milestone: document.getElementById('vid-milestone')
};

const STATE_LABELS = {
  idle: '待機中',
  wake: '醒來啦 ✨',
  work: '執行任務中…',
  milestone: '任務完成 ⭐'
};

let currentState = 'idle';
let oneShotFallbackTimer = null;
let bubbleTimer = null;
let bubbleHovering = false;
let bubbleRemainingMs = 0;
let isIgnoringMouse = true;
let isDragging = false;
let pointerDownPos = null;
let isSendingChat = false;
let rapidClickCount = 0;
let rapidClickResetTimer = null;
let sizePillTimer = null;
let lastRenderedSize = null;
let activeAudio = null;
let activeAudioPriority = 0;
let dockHideTimer = null;
let isHoveringPetOrDock = false;
let isInputFocused = false;

function refreshDockVisibility(immediateHide = false) {
  const shouldShow = isHoveringPetOrDock || isInputFocused || isSendingChat || isDragging;
  if (shouldShow) {
    if (dockHideTimer) {
      clearTimeout(dockHideTimer);
      dockHideTimer = null;
    }
    appEl.classList.add('dock-visible');
  } else {
    if (dockHideTimer) clearTimeout(dockHideTimer);
    if (immediateHide) {
      appEl.classList.remove('dock-visible');
    } else {
      dockHideTimer = setTimeout(() => {
        if (!isHoveringPetOrDock && !isInputFocused && !isSendingChat && !isDragging) {
          appEl.classList.remove('dock-visible');
        }
      }, 450);
    }
  }
}

// Offscreen 1x1 canvas for pixel-perfect alpha hit testing on the active WebM video
const hitCanvas = document.createElement('canvas');
hitCanvas.width = 1;
hitCanvas.height = 1;
const hitCtx = hitCanvas.getContext('2d', { willReadFrequently: true });

function setMouseIgnore(ignore) {
  if (isDragging && ignore) return;
  if (ignore === isIgnoringMouse) return;
  isIgnoringMouse = ignore;
  window.yunoAPI.setMouseIgnore(ignore);
}

function pointInRect(x, y, rect, pad = 0) {
  return x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad;
}

function isInteractiveAtPoint(clientX, clientY) {
  // Capture mouse over the bottom dock (also reveals dock when hovering over its area)
  if (pointInRect(clientX, clientY, petDock.getBoundingClientRect(), 4)) {
    return true;
  }

  // Capture mouse over visible speech bubble
  if (!bubbleWrap.classList.contains('hidden')) {
    if (pointInRect(clientX, clientY, bubbleWrap.getBoundingClientRect(), 2)) {
      return true;
    }
  }

  // Pixel-perfect hit test on Yuno's transparent WebM character
  const rect = stageEl.getBoundingClientRect();
  if (!pointInRect(clientX, clientY, rect)) {
    return false;
  }

  const vid = videos[currentState] || videos.idle;
  if (!vid || !vid.videoWidth || !vid.videoHeight) {
    const rx = (clientX - rect.left) / rect.width;
    const ry = (clientY - rect.top) / rect.height;
    return rx > 0.15 && rx < 0.85 && ry > 0.08 && ry < 0.98;
  }

  const vx = Math.floor(((clientX - rect.left) / rect.width) * vid.videoWidth);
  const vy = Math.floor(((clientY - rect.top) / rect.height) * vid.videoHeight);

  try {
    hitCtx.clearRect(0, 0, 1, 1);
    hitCtx.drawImage(vid, vx, vy, 1, 1, 0, 0, 1, 1);
    const alpha = hitCtx.getImageData(0, 0, 1, 1).data[3];
    return alpha > 20;
  } catch (_) {
    return true;
  }
}

window.addEventListener('pointermove', (e) => {
  if (isDragging) return;
  const overDock = pointInRect(e.clientX, e.clientY, petDock.getBoundingClientRect(), 4);
  const overVisibleBubble = !bubbleWrap.classList.contains('hidden') && pointInRect(e.clientX, e.clientY, bubbleWrap.getBoundingClientRect(), 2);
  const hit = overDock || overVisibleBubble || isInteractiveAtPoint(e.clientX, e.clientY);

  const overPetOrDock = overDock || (!overVisibleBubble && hit);
  if (overPetOrDock !== isHoveringPetOrDock) {
    isHoveringPetOrDock = overPetOrDock;
    refreshDockVisibility();
  }

  setMouseIgnore(!hit);
});

window.addEventListener('pointerleave', () => {
  isHoveringPetOrDock = false;
  refreshDockVisibility();
  if (!isDragging) {
    setMouseIgnore(true);
  }
});

// Drift-free OS-cursor dragging (driven by main process polling hardware cursor!)
stageEl.addEventListener('pointerdown', async (e) => {
  if (e.button === 2) {
    window.yunoAPI.showPetContextMenu();
    return;
  }
  if (e.button !== 0) return;
  if (!isInteractiveAtPoint(e.clientX, e.clientY)) return;

  pointerDownPos = { x: e.screenX, y: e.screenY };
  isDragging = true;
  setMouseIgnore(false);
  stageEl.classList.add('dragging');
  try {
    stageEl.setPointerCapture(e.pointerId);
  } catch (_) {}

  await window.yunoAPI.dragStart();
});

function finishDrag(e) {
  if (!isDragging) return;
  const moved = pointerDownPos
    ? (Math.abs(e.screenX - pointerDownPos.x) > 5 || Math.abs(e.screenY - pointerDownPos.y) > 5)
    : false;

  isDragging = false;
  pointerDownPos = null;
  stageEl.classList.remove('dragging');
  try {
    if (e && e.pointerId !== undefined) stageEl.releasePointerCapture(e.pointerId);
  } catch (_) {}

  window.yunoAPI.dragEnd();
  refreshDockVisibility();

  if (!moved) {
    // Track rapid clicks (4+ within 4 seconds triggers low-battery dry sarcasm!)
    rapidClickCount += 1;
    if (rapidClickResetTimer) clearTimeout(rapidClickResetTimer);
    rapidClickResetTimer = setTimeout(() => {
      rapidClickCount = 0;
    }, 4000);
    window.yunoAPI.petClicked(rapidClickCount);
  }
}

stageEl.addEventListener('pointerup', finishDrag);
stageEl.addEventListener('pointercancel', finishDrag);

stageEl.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.yunoAPI.showPetContextMenu();
});

// Mouse wheel directly on Yuno (or Ctrl+Wheel anywhere) smoothly resizes her in place!
window.addEventListener('wheel', (e) => {
  const overStage = pointInRect(e.clientX, e.clientY, stageEl.getBoundingClientRect());
  if (!overStage && !e.ctrlKey) return;
  e.preventDefault();
  const delta = e.deltaY < 0 ? 15 : -15;
  window.yunoAPI.resizePet(delta, false);
}, { passive: false });

// Speech Bubble hover-to-pause & dismiss
bubbleWrap.addEventListener('mouseenter', () => {
  bubbleHovering = true;
  if (bubbleTimer) {
    clearTimeout(bubbleTimer);
    bubbleTimer = null;
  }
});

bubbleWrap.addEventListener('mouseleave', () => {
  bubbleHovering = false;
  if (!bubbleWrap.classList.contains('hidden') && bubbleRemainingMs > 0) {
    bubbleTimer = setTimeout(() => {
      bubbleWrap.classList.add('hidden');
    }, Math.min(bubbleRemainingMs, 6000));
  }
});

btnBubbleClose.addEventListener('click', (e) => {
  e.stopPropagation();
  if (bubbleTimer) clearTimeout(bubbleTimer);
  bubbleWrap.classList.add('hidden');
});

// Bottom Dock: Quick Chat + Full Commands
async function submitQuickChat() {
  if (isSendingChat) {
    window.yunoAPI.abortTurn();
    return;
  }
  const text = quickInput.value.trim();
  if (!text) return;

  quickInput.value = '';
  isSendingChat = true;
  refreshDockVisibility();
  btnQuickSend.textContent = '⏹';
  btnQuickSend.title = '停止執行';

  try {
    await window.yunoAPI.sendQuickChat(text);
  } finally {
    isSendingChat = false;
    btnQuickSend.textContent = '➤';
    btnQuickSend.title = '送出聊天或指令 (Enter)';
    refreshDockVisibility();
  }
}

quickInput.addEventListener('focus', () => {
  isInputFocused = true;
  refreshDockVisibility();
});

quickInput.addEventListener('blur', () => {
  isInputFocused = false;
  refreshDockVisibility();
});

quickInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    quickInput.blur();
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submitQuickChat();
  }
});

btnQuickSend.addEventListener('click', submitQuickChat);

// Bottom Dock: Command Console Button & Settings Button
btnCommand.addEventListener('click', () => {
  window.yunoAPI.openCommandWindow();
});

btnSettings.addEventListener('click', () => {
  window.yunoAPI.openCommandWindow('ai');
});

// Animation State Machine
function updateStatePill(state) {
  stateLabel.textContent = STATE_LABELS[state] || state;
  statePill.className = '';
  if (state === 'idle') {
    statePill.classList.add('hidden');
  } else {
    statePill.classList.add(`state-${state}`);
  }
}

function switchAnimation(nextState) {
  if (!videos[nextState]) return;
  currentState = nextState;

  if (oneShotFallbackTimer) {
    clearTimeout(oneShotFallbackTimer);
    oneShotFallbackTimer = null;
  }

  const isOneShot = nextState === 'wake' || nextState === 'milestone';

  Object.entries(videos).forEach(([key, vid]) => {
    if (key === nextState) {
      vid.loop = !isOneShot;
      if (isOneShot) {
        try { vid.currentTime = 0; } catch (_) {}
      }
      vid.play().catch(() => {});
      vid.classList.add('active');
    } else {
      vid.classList.remove('active');
      setTimeout(() => {
        if (currentState !== key) {
          try { vid.pause(); } catch (_) {}
        }
      }, 180);
    }
  });

  updateStatePill(nextState);

  if (isOneShot) {
    oneShotFallbackTimer = setTimeout(() => {
      if (currentState === nextState) {
        window.yunoAPI.notifyAnimationEnded(nextState);
      }
    }, 5600);
  }
}

['wake', 'milestone'].forEach((stateKey) => {
  videos[stateKey].addEventListener('ended', () => {
    if (currentState === stateKey) {
      if (oneShotFallbackTimer) {
        clearTimeout(oneShotFallbackTimer);
        oneShotFallbackTimer = null;
      }
      window.yunoAPI.notifyAnimationEnded(stateKey);
    }
  });
});

function showBubble(text, durationMs = 12000, kind = 'normal') {
  if (!text) return;
  bubbleText.textContent = text;
  bubbleWrap.className = `interactive kind-${kind}`;
  bubbleRemainingMs = durationMs;

  if (bubbleTimer) {
    clearTimeout(bubbleTimer);
    bubbleTimer = null;
  }
  if (!bubbleHovering && durationMs > 0) {
    bubbleTimer = setTimeout(() => {
      bubbleWrap.classList.add('hidden');
    }, durationMs);
  }
}

function showSizeBadge(size) {
  if (!sizePill) return;
  sizePill.textContent = `${size} px`;
  sizePill.classList.remove('hidden');
  if (sizePillTimer) clearTimeout(sizePillTimer);
  sizePillTimer = setTimeout(() => {
    sizePill.classList.add('hidden');
  }, 1100);
}

function applyConfig(cfg) {
  if (!cfg || !cfg.pet) return;
  const size = Math.min(Math.max(Number(cfg.pet.size) || 260, 140), 460);
  if (lastRenderedSize !== null && lastRenderedSize !== size) {
    showSizeBadge(size);
  }
  lastRenderedSize = size;
  document.documentElement.style.setProperty('--pet-size', `${size}px`);
  stageEl.style.width = `${size}px`;
  stageEl.style.height = `${size}px`;
  const dockWidth = Math.max(Math.round(size * 0.92), 200);
  petDock.style.width = `${dockWidth}px`;
  bubbleWrap.style.maxWidth = `${Math.max(size, 220)}px`;
  const opacity = cfg.pet.opacity !== undefined ? Number(cfg.pet.opacity) : 1;
  stageEl.style.opacity = String(Math.min(Math.max(opacity, 0.35), 1));
  const petName = (cfg.persona && cfg.persona.petName) || '千石ユノ';
  quickInput.placeholder = `跟 ${petName} 聊天或下指令…`;
}

function playVoiceClip(payload) {
  if (!payload || !payload.url) return;
  const prio = Number(payload.priority) || 1;
  // Don't interrupt a higher-priority currently playing clip (e.g. alarm / hourly clock)
  if (activeAudio && !activeAudio.paused && !activeAudio.ended && activeAudioPriority > prio) {
    return;
  }
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.src = '';
    } catch (_) {}
    activeAudio = null;
  }

  const audio = new Audio(payload.url);
  audio.volume = Math.min(Math.max(Number(payload.volume ?? 0.8), 0), 1);
  activeAudio = audio;
  activeAudioPriority = prio;

  const cleanup = () => {
    if (activeAudio === audio) {
      activeAudio = null;
      activeAudioPriority = 0;
    }
  };
  audio.addEventListener('ended', cleanup, { once: true });
  audio.addEventListener('error', cleanup, { once: true });
  audio.play().catch((err) => {
    console.warn('[sound] Audio play blocked/failed:', err && err.message);
    cleanup();
  });
}

window.yunoAPI.onPetState(({ state }) => {
  switchAnimation(state);
});

window.yunoAPI.onPetBubble(({ text, durationMs, kind }) => {
  showBubble(text, durationMs, kind || 'normal');
});

window.yunoAPI.onPetSound((payload) => {
  playVoiceClip(payload);
});

window.yunoAPI.onPetFocusChat(() => {
  appEl.classList.add('dock-visible');
  setTimeout(() => quickInput.focus(), 50);
});

window.yunoAPI.onConfigUpdated((cfg) => {
  applyConfig(cfg);
});

// Initialize
window.yunoAPI.getInitData().then((data) => {
  if (data && data.config) applyConfig(data.config);
  videos.idle.play().catch(() => {});
  if (data && data.petState) switchAnimation(data.petState);
});
