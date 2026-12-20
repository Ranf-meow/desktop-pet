const path = require('path');
const {
  app,
  BrowserWindow,
  ipcMain,
  Tray,
  Menu,
  globalShortcut,
  screen,
  nativeImage
} = require('electron');

const {
  TONE_PRESETS,
  loadConfig,
  saveConfig,
  loadHistory,
  saveHistory,
  clearHistory,
  loadChatHistory,
  saveChatHistory,
  clearChatHistory
} = require('./store');
const { runAgentTurn, testConnection, listModels, generateAiSelfTalk } = require('./llm');
const { captureScreenshotData } = require('./tools');
const { initReminders, listReminders } = require('./reminders');
const {
  pickIdleSelfTalkLine,
  pickInteractionLine,
  computeDisplayDuration,
  computeNextSelfTalkDelayMs
} = require('./selftalk');
const {
  isLowBatteryText,
  resolveSoundPayload,
  getHourlyBubbleText
} = require('./sound');
const {
  initTimetable,
  stopTimetable,
  reloadTimetable,
  getTodayEvents,
  formatScheduleSummary
} = require('./timetable');
const {
  getActiveWindowInfo,
  classifyWindow,
  pickContextLine,
  WORK_CATEGORIES
} = require('./context_watch');
const { isAutoStartEnabled, setAutoStart } = require('./autostart');

const ROOT = path.join(__dirname, '..', '..');
const ICON_PATH = path.join(ROOT, 'assets', 'icon.png');

let config = loadConfig();
let history = loadHistory();       // Command Console history
let chatHistory = loadChatHistory(); // Daily Quick Chat history

let petWindow = null;
let chatWindow = null;
let tray = null;
let isQuitting = false;

let currentPetState = 'idle'; // 'idle' | 'wake' | 'work' | 'milestone'
let activeHotkey = '';
let activeAbortController = null;
let isWorking = false;
let isQuickChatting = false;
let isShowcasing = false;
let showcaseTimers = [];
const pendingApprovals = new Map();

// Idle self-talk scheduler, hourly clock chime, context watcher & sound trigger tracking
let selfTalkTimer = null;
let hourlyClockTimer = null;
let contextWatchTimer = null;
let lastChimedHourKey = '';
let reminderBubbleUntil = 0;
let selfTalkCountSinceNotice = 0;
let nextNoticeThreshold = 3 + Math.floor(Math.random() * 3); // 3..5
let lastErrorSoundAt = 0;
let lastObservedCategory = null;
let lastContextBubbleAt = 0;
const categoryCooldowns = new Map();
let workFocusStartedAt = 0;
let lastLongFocusNudgeAt = 0;

function playPetSound(category, options = {}) {
  if (!petWindow || petWindow.isDestroyed()) return false;
  if (category === 'error' && !options.force) {
    const now = Date.now();
    if (now - lastErrorSoundAt < 2500) return false;
    lastErrorSoundAt = now;
  }
  const payload = resolveSoundPayload(category, { config, ...options });
  if (!payload) return false;
  petWindow.webContents.send('pet:sound', payload);
  return true;
}

function scheduleNextHourlyClock() {
  if (hourlyClockTimer) {
    clearTimeout(hourlyClockTimer);
    hourlyClockTimer = null;
  }
  if (config.sound && config.sound.hourlyClock === false) return;

  const now = new Date();
  const nextHour = new Date(now);
  nextHour.setMinutes(0, 0, 0);
  nextHour.setHours(now.getHours() + 1);
  const msUntilNextHour = Math.max(1000, nextHour.getTime() - now.getTime() + 120);

  hourlyClockTimer = setTimeout(() => {
    const fireNow = new Date();
    const hour = fireNow.getHours();
    const hourKey = `${fireNow.getFullYear()}-${fireNow.getMonth()}-${fireNow.getDate()}-${hour}`;
    if (hourKey !== lastChimedHourKey && !(config.sound && config.sound.hourlyClock === false)) {
      lastChimedHourKey = hourKey;
      playPetSound('clock', { hour });
      if (!isWorking && !isQuickChatting && Date.now() >= reminderBubbleUntil) {
        const line = getHourlyBubbleText(hour, config);
        showPetBubble(line, 6000, 'selftalk');
      }
    }
    scheduleNextHourlyClock();
  }, msUntilNextHour);
}

// Drift-free OS-cursor dragging loop (immune to Windows DPI scaling & synthetic pointermove!)
let dragSession = null;

// Clip top 42px via Win32 SetWindowRgn (setShape) so Windows can NEVER paint a ghost titlebar
// on transparent frameless Electron windows during focus/blur/click-through transitions.
const TOP_CLIP = 42;

function applyPetClipShape() {
  if (!petWindow || petWindow.isDestroyed()) return;
  const [w, h] = petWindow.getSize();
  petWindow.setShape([{ x: 0, y: TOP_CLIP, width: w, height: Math.max(1, h - TOP_CLIP) }]);
}

let resizeSaveTimer = null;

function resizePetTo(targetSize) {
  const newSize = Math.min(Math.max(Math.round(Number(targetSize) || 260), 140), 460);
  if (!petWindow || petWindow.isDestroyed()) return newSize;

  const oldBounds = petWindow.getBounds();
  const nextBounds = computePetWindowBounds(newSize, null);
  // Keep bottom-center anchored so Yuno stays planted in place while growing/shrinking!
  const centerX = oldBounds.x + oldBounds.width / 2;
  const bottomY = oldBounds.y + oldBounds.height;
  const anchoredPos = {
    x: Math.round(centerX - nextBounds.width / 2),
    y: Math.round(bottomY - nextBounds.height)
  };
  const finalBounds = computePetWindowBounds(newSize, anchoredPos);

  petWindow.setBounds(finalBounds);
  applyPetClipShape();

  config = {
    ...config,
    pet: {
      ...config.pet,
      size: newSize,
      position: { x: finalBounds.x, y: finalBounds.y }
    }
  };
  broadcast('config:updated', config);

  if (resizeSaveTimer) clearTimeout(resizeSaveTimer);
  resizeSaveTimer = setTimeout(() => {
    config = saveConfig(config);
    if (tray) tray.setContextMenu(buildContextMenu());
  }, 250);

  return newSize;
}

function computePetWindowBounds(petSize, savedPos) {
  const size = Math.min(Math.max(Number(petSize) || 260, 140), 460);
  // Tightly match character width so the chat bar aligns with Yuno
  const winW = Math.max(size + 18, 220);
  const winH = size + 186 + TOP_CLIP;

  const display = screen.getPrimaryDisplay();
  const wa = display.workArea;

  let x = wa.x + wa.width - winW - 18;
  let y = wa.y + wa.height - winH - 6;

  if (savedPos && typeof savedPos.x === 'number' && typeof savedPos.y === 'number') {
    x = savedPos.x;
    y = savedPos.y;
    const allDisplays = screen.getAllDisplays();
    const minX = Math.min(...allDisplays.map((d) => d.workArea.x)) - winW + 90;
    const maxX = Math.max(...allDisplays.map((d) => d.workArea.x + d.workArea.width)) - 90;
    const minY = Math.min(...allDisplays.map((d) => d.workArea.y)) - 80;
    const maxY = Math.max(...allDisplays.map((d) => d.workArea.y + d.workArea.height)) - 80;
    x = Math.min(Math.max(x, minX), maxX);
    y = Math.min(Math.max(y, minY), maxY);
  }

  return { x: Math.round(x), y: Math.round(y), width: winW, height: winH };
}

function broadcast(channel, payload) {
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send(channel, payload);
  }
  if (chatWindow && !chatWindow.isDestroyed()) {
    chatWindow.webContents.send(channel, payload);
  }
}

function setPetState(newState, reason = '') {
  currentPetState = newState;
  broadcast('pet:state', { state: newState, reason, timestamp: Date.now() });
}

function showPetBubble(text, durationMs = 12000, kind = 'normal') {
  if (!config.pet.showBubble && kind === 'normal') return;
  if (kind === 'selftalk' && Date.now() < reminderBubbleUntil) {
    // Never overwrite an active important reminder with random self-talk!
    return;
  }
  if (kind === 'reminder') {
    reminderBubbleUntil = Date.now() + Math.min(durationMs, 30000);
  }
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('pet:bubble', { text, durationMs, kind });
  }
}

async function emitSelfTalk(forceManual = false) {
  if (!petWindow || petWindow.isDestroyed() || !petWindow.isVisible()) return;
  if (!forceManual) {
    if (isWorking || isQuickChatting || isShowcasing || currentPetState !== 'idle') return;
    if (Date.now() < reminderBubbleUntil) return;
    if (config.selfTalk && config.selfTalk.enabled === false) return;
  }

  let text = null;
  let special = null;

  // Optional AI-generated self-talk (only when explicitly enabled by user)
  const useAi = Boolean(config.selfTalk && config.selfTalk.useAiGeneration);
  if (useAi && (forceManual || Math.random() < 0.35)) {
    text = await generateAiSelfTalk(config);
  }

  // Context-aware reaction (~55% chance when windowAwareness is enabled & a known app is active)
  if (!text && !(config.selfTalk && config.selfTalk.windowAwareness === false) && Math.random() < 0.55) {
    const winInfo = await getActiveWindowInfo();
    const cat = classifyWindow(winInfo);
    if (cat) {
      text = pickContextLine(cat, config);
      if (text) {
        categoryCooldowns.set(cat, Date.now());
        lastContextBubbleAt = Date.now();
      }
    }
  }

  if (!text) {
    const picked = pickIdleSelfTalkLine(config);
    text = picked.text;
    special = picked.special;
  }

  if (!text) return;
  if (!forceManual && (isWorking || isQuickChatting || Date.now() < reminderBubbleUntil)) return;

  if (special && !isWorking) {
    setPetState('milestone', special);
  }

  const dur = computeDisplayDuration(text);
  showPetBubble(text, dur, special ? 'reminder' : 'selftalk');

  // Sound triggers for self-talk:
  // 1) low_battery voice if line mentions low battery / power-saving
  // 2) notice voice every 3 to 5 self-talk utterances
  if (isLowBatteryText(text)) {
    playPetSound('low_battery');
  } else {
    selfTalkCountSinceNotice += 1;
    if (selfTalkCountSinceNotice >= nextNoticeThreshold) {
      selfTalkCountSinceNotice = 0;
      nextNoticeThreshold = 3 + Math.floor(Math.random() * 3); // 3..5
      playPetSound('notice');
    }
  }
}

function scheduleNextSelfTalk() {
  if (selfTalkTimer) {
    clearTimeout(selfTalkTimer);
    selfTalkTimer = null;
  }
  if (config.selfTalk && config.selfTalk.enabled === false) return;
  const delay = computeNextSelfTalkDelayMs(config);
  selfTalkTimer = setTimeout(async () => {
    await emitSelfTalk(false);
    scheduleNextSelfTalk();
  }, delay);
}

function startContextWatcher() {
  if (contextWatchTimer) {
    clearInterval(contextWatchTimer);
    contextWatchTimer = null;
  }
  if (config.selfTalk && config.selfTalk.windowAwareness === false) return;

  contextWatchTimer = setInterval(async () => {
    if (!petWindow || petWindow.isDestroyed() || !petWindow.isVisible()) return;
    if (isWorking || isQuickChatting || isShowcasing || currentPetState !== 'idle') return;
    if (Date.now() < reminderBubbleUntil) return;
    if (config.selfTalk && config.selfTalk.windowAwareness === false) return;

    const info = await getActiveWindowInfo();
    const cat = classifyWindow(info);
    const now = Date.now();

    // Track continuous work focus for gentle 50-minute rest nudge
    if (cat && WORK_CATEGORIES.has(cat)) {
      if (!workFocusStartedAt) workFocusStartedAt = now;
      if (
        now - workFocusStartedAt >= 50 * 60 * 1000 &&
        now - lastLongFocusNudgeAt >= 50 * 60 * 1000 &&
        now - lastContextBubbleAt >= 90 * 1000
      ) {
        lastLongFocusNudgeAt = now;
        lastContextBubbleAt = now;
        const nudge = pickContextLine('long_focus', config);
        if (nudge) {
          showPetBubble(nudge, computeDisplayDuration(nudge) + 1200, 'selftalk');
          playPetSound(isLowBatteryText(nudge) ? 'low_battery' : 'notice');
        }
        return;
      }
    } else if (cat) {
      workFocusStartedAt = 0;
    }

    if (!cat) {
      lastObservedCategory = null;
      return;
    }

    // Trigger reactive comment when switching into a new category (with respectful cooldowns)
    if (cat !== lastObservedCategory) {
      lastObservedCategory = cat;
      const lastCatAt = categoryCooldowns.get(cat) || 0;
      const catCooldownMs = cat === 'yuno_fan' ? 3 * 60 * 1000 : 6 * 60 * 1000;
      if (now - lastContextBubbleAt >= 75 * 1000 && now - lastCatAt >= catCooldownMs) {
        const line = pickContextLine(cat, config);
        if (line) {
          categoryCooldowns.set(cat, now);
          lastContextBubbleAt = now;
          showPetBubble(line, computeDisplayDuration(line) + 800, 'selftalk');
          if (isLowBatteryText(line)) {
            playPetSound('low_battery');
          } else {
            selfTalkCountSinceNotice += 1;
            if (selfTalkCountSinceNotice >= nextNoticeThreshold) {
              selfTalkCountSinceNotice = 0;
              nextNoticeThreshold = 3 + Math.floor(Math.random() * 3);
              playPetSound('notice');
            }
          }
        }
      }
    }
  }, 15000);
}

function positionChatNearPet() {
  if (!chatWindow || chatWindow.isDestroyed() || !petWindow || petWindow.isDestroyed()) return;
  const petBounds = petWindow.getBounds();
  const chatBounds = chatWindow.getBounds();
  const display = screen.getDisplayMatching(petBounds);
  const wa = display.workArea;

  let x = petBounds.x - chatBounds.width - 10;
  if (x < wa.x + 8) {
    x = petBounds.x + petBounds.width + 10;
  }
  if (x + chatBounds.width > wa.x + wa.width - 8) {
    x = wa.x + wa.width - chatBounds.width - 12;
  }
  x = Math.max(wa.x + 8, x);

  let y = petBounds.y + petBounds.height - chatBounds.height;
  y = Math.min(Math.max(y, wa.y + 8), wa.y + wa.height - chatBounds.height - 8);

  chatWindow.setPosition(Math.round(x), Math.round(y));
}

function stopShowcase(silent = false) {
  if (!isShowcasing) return;
  isShowcasing = false;
  for (const t of showcaseTimers) clearTimeout(t);
  showcaseTimers = [];
  if (!isWorking) setPetState('idle', 'showcase_stopped');
  if (!silent) {
    showPetBubble('展示模式已停止，回到省電模式。', 3200, 'selftalk');
  }
  if (tray) tray.setContextMenu(buildContextMenu());
}

function startShowcase() {
  if (isWorking || isQuickChatting) {
    showPetBubble('等我先把目前的任務做完再展示喔。', 3500, 'status');
    return;
  }
  stopShowcase(true);

  if (petWindow && !petWindow.isDestroyed() && !petWindow.isVisible()) {
    petWindow.show();
  }
  // Hide command/settings window so desktop is clean for screen recording
  if (chatWindow && !chatWindow.isDestroyed() && chatWindow.isVisible()) {
    chatWindow.hide();
  }

  isShowcasing = true;
  if (tray) tray.setContextMenu(buildContextMenu());

  const petName = (config.persona && config.persona.petName) || '千石ユノ';
  const curHour = new Date().getHours();
  const todayCount = getTodayEvents().length;
  const streamHint = todayCount > 0
    ? `今天也有 ${todayCount} 場直播排程，開播前 1 小時、30 分、15 分鐘都會自動叫你看台。`
    : '還會即時監聽直播時間表，開播前 1 小時、30 分、15 分鐘自動叫你看台。';

  const scenes = [
    {
      delay: 700,
      duration: 5100,
      state: 'wake',
      sound: 'wake',
      kind: 'normal',
      text: `唔……醒了。我是夢限大みゅーたいぷ的 DJ，${petName}。\n現在住在這個桌面上，開機就會自己上線喔。`
    },
    {
      delay: 6100,
      duration: 4900,
      state: 'idle',
      sound: 'notice',
      kind: 'selftalk',
      text: '平常輸入欄會自動隱藏，滑鼠移過來才會顯示。\n滾輪可直接調大小、拖曳換位置，關機重開也會記住。'
    },
    {
      delay: 11300,
      duration: 4900,
      state: 'idle',
      sound: 'low_battery',
      kind: 'selftalk',
      text: '待機時會依早晚時段自言自語，被拖曳也會碎念。\n……順便一提，連點我四次以上會觸發低電量吐槽喔。'
    },
    {
      delay: 16500,
      duration: 5100,
      state: 'idle',
      sound: null,
      kind: 'selftalk',
      text: '👀 純本機視窗感知：你在念書、寫程式、打遊戲或看我的影片時我會主動搭話，久坐 50 分鐘也會提醒你休息。'
    },
    {
      delay: 21900,
      duration: 5500,
      state: 'work',
      sound: null,
      kind: 'status',
      text: '💻 聊天欄跟「⚡指令」都能幫你控電腦：開程式、整理檔案、看螢幕畫面、滑鼠鍵盤操作全部交給我。'
    },
    {
      delay: 27700,
      duration: 5300,
      state: 'milestone',
      sound: null,
      kind: 'normal',
      text: '⭐ 任務完成！垃圾就要丟進垃圾桶。\n支援 Gemini／OpenAI／Claude／本地模型，塞車還會自動切備用模型。'
    },
    {
      delay: 33300,
      duration: 5300,
      state: 'idle',
      sound: 'clock',
      soundOpts: { hour: curHour, force: true },
      kind: 'reminder',
      text: `🕐 內建 0～23 點整點報時語音！\n${streamHint}`
    },
    {
      delay: 38900,
      duration: 5100,
      state: 'wake',
      sound: 'alarm',
      soundOpts: { force: true },
      kind: 'reminder',
      text: '⏰ 隨時能設倒數提醒、自訂語氣跟記住對話。\n……自我介紹完畢，我要回去省電待機了。'
    }
  ];

  for (const scene of scenes) {
    const t = setTimeout(() => {
      if (!isShowcasing) return;
      setPetState(scene.state, 'showcase');
      if (scene.sound) {
        playPetSound(scene.sound, scene.soundOpts || { force: true });
      }
      showPetBubble(scene.text, scene.duration, scene.kind);
    }, scene.delay);
    showcaseTimers.push(t);
  }

  // Finish cleanly back to idle
  const endTimer = setTimeout(() => {
    if (!isShowcasing) return;
    isShowcasing = false;
    showcaseTimers = [];
    if (!isWorking) setPetState('idle', 'showcase_done');
    if (tray) tray.setContextMenu(buildContextMenu());
  }, 44500);
  showcaseTimers.push(endTimer);
}

function openCommandWindow(openSettingsTab = null) {
  if (!chatWindow || chatWindow.isDestroyed()) {
    createChatWindow();
  }
  if (!chatWindow.isVisible()) {
    positionChatNearPet();
    chatWindow.show();
  }
  chatWindow.focus();
  if (openSettingsTab) {
    chatWindow.webContents.send('chat:open-settings', openSettingsTab);
  } else {
    chatWindow.webContents.send('chat:focus-input');
  }
}

function summonPet() {
  if (petWindow && !petWindow.isDestroyed()) {
    if (!petWindow.isVisible()) petWindow.show();
    petWindow.focus();
    petWindow.webContents.send('pet:focus-chat');
  }
  if (!isWorking) {
    setPetState('wake', 'summoned');
    const customWake = config.persona && config.persona.wakeGreeting;
    const line = (Math.random() < 0.65 ? pickInteractionLine('wake', config) : null) || customWake || '醒了啦，什麼事？';
    showPetBubble(line, computeDisplayDuration(line) + 1200, 'normal');
    playPetSound(isLowBatteryText(line) ? 'low_battery' : 'wake');
  } else {
    showPetBubble('還在處理指令中，別催。', 3800, 'status');
  }
}

function stopDragSession(savePos = true) {
  if (!dragSession) return;
  clearInterval(dragSession.timer);
  const moved = dragSession.moved;
  dragSession = null;
  if (savePos && moved && petWindow && !petWindow.isDestroyed()) {
    const b = petWindow.getBounds();
    config = saveConfig({
      ...config,
      pet: { ...config.pet, position: { x: b.x, y: b.y } }
    });
    if (config.selfTalk && config.selfTalk.interactReactions !== false && !isWorking && !isQuickChatting) {
      const line = pickInteractionLine('drag_end', config);
      if (line) showPetBubble(line, computeDisplayDuration(line), 'selftalk');
    }
  }
}

function createPetWindow() {
  const bounds = computePetWindowBounds(config.pet.size, config.pet.position);
  petWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    title: '',
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: Boolean(config.pet.alwaysOnTop),
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (config.pet.alwaysOnTop) {
    petWindow.setAlwaysOnTop(true, 'screen-saver');
  }

  applyPetClipShape();
  petWindow.setIgnoreMouseEvents(true, { forward: true });
  petWindow.loadFile(path.join(ROOT, 'src', 'renderer', 'pet.html'));

  petWindow.on('focus', () => applyPetClipShape());
  petWindow.on('blur', () => applyPetClipShape());

  petWindow.webContents.once('did-finish-load', () => {
    applyPetClipShape();
    petWindow.webContents.send('config:updated', config);
    setTimeout(() => {
      setPetState('wake', 'startup');
      playPetSound('wake');
      const petName = (config.persona && config.persona.petName) || '千石ユノ';
      const hotkey = activeHotkey || (config.pet && config.pet.hotkey) || 'Ctrl+Shift+Y';
      showPetBubble(`${petName} 上線了。下方可直接聊天或下指令，點「⚡指令」開控制台（快捷鍵 ${hotkey}）。`, 7500, 'normal');
    }, 350);
  });

  petWindow.on('closed', () => {
    stopDragSession(false);
    petWindow = null;
  });
}

function createChatWindow() {
  chatWindow = new BrowserWindow({
    width: 470,
    height: 660,
    minWidth: 380,
    minHeight: 500,
    frame: false,
    transparent: false,
    backgroundColor: '#0e0b14',
    show: false,
    alwaysOnTop: Boolean(config.pet.alwaysOnTop),
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  chatWindow.loadFile(path.join(ROOT, 'src', 'renderer', 'chat.html'));

  chatWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      chatWindow.hide();
    }
  });

  chatWindow.on('closed', () => {
    chatWindow = null;
  });
}

function buildContextMenu() {
  const petName = (config.persona && config.persona.petName) || 'Yuno';
  const activeRems = listReminders();
  return Menu.buildFromTemplate([
    {
      label: `✨ 呼叫 ${petName}（${activeHotkey || config.pet.hotkey || 'Ctrl+Shift+Y'}）`,
      click: () => summonPet()
    },
    {
      label: '⚡ 開啟指令控制台（控制電腦）',
      click: () => openCommandWindow()
    },
    {
      label: '💭 讓她現在自言自語一句',
      click: () => emitSelfTalk(true)
    },
    {
      label: '🗣️ 啟用待機自言自語',
      type: 'checkbox',
      checked: !(config.selfTalk && config.selfTalk.enabled === false),
      click: (item) => {
        config = saveConfig({
          ...config,
          selfTalk: { ...(config.selfTalk || {}), enabled: item.checked }
        });
        applyConfigToWindows();
      }
    },
    {
      label: '👀 視窗情境感知互動',
      type: 'checkbox',
      checked: !(config.selfTalk && config.selfTalk.windowAwareness === false),
      click: (item) => {
        config = saveConfig({
          ...config,
          selfTalk: { ...(config.selfTalk || {}), windowAwareness: item.checked }
        });
        applyConfigToWindows();
      }
    },
    {
      label: '🔊 啟用語音包',
      type: 'checkbox',
      checked: !(config.sound && config.sound.enabled === false),
      click: (item) => {
        config = saveConfig({
          ...config,
          sound: { ...(config.sound || {}), enabled: item.checked }
        });
        applyConfigToWindows();
      }
    },
    {
      label: '🕐 播放目前整點報時',
      click: () => {
        const h = new Date().getHours();
        playPetSound('clock', { hour: h, force: true });
        showPetBubble(getHourlyBubbleText(h, config), 5500, 'selftalk');
      }
    },
    {
      label: `⏰ 目前待辦提醒（${activeRems.length} 筆）`,
      click: () => {
        if (!activeRems.length) {
          showPetBubble('目前沒有任何待執行的提醒喔！直接在下方聊天欄說「5分鐘後提醒我…」就能設定～', 7000, 'normal');
        } else {
          const text = activeRems.map((r, i) => `${i + 1}. ${r.message}（剩餘 ${r.remaining}）`).join('\n');
          showPetBubble(`⏰ 待執行提醒：\n${text}`, 12000, 'reminder');
        }
      }
    },
    {
      label: `📺 直播時間表（今日 ${getTodayEvents().length} 場）`,
      click: () => {
        reloadTimetable();
        showPetBubble(formatScheduleSummary(6), 14000, 'normal');
      }
    },
    {
      label: '⚙️ 偏好設定與語氣自訂',
      click: () => openCommandWindow('ai')
    },
    {
      label: '🧹 清除桌面聊天記憶',
      click: () => {
        chatHistory = [];
        clearChatHistory();
        showPetBubble('桌面日常聊天記憶已清空囉～', 4500, 'normal');
      }
    },
    { type: 'separator' },
    {
      label: '📏 調整桌寵大小（滑鼠在角色上滾輪也可縮放）',
      submenu: [
        { label: '➕ 放大一點 (+20px)', click: () => resizePetTo((config.pet.size || 260) + 20) },
        { label: '➖ 縮小一點 (-20px)', click: () => resizePetTo((config.pet.size || 260) - 20) },
        { type: 'separator' },
        ...[160, 200, 260, 320, 380, 440].map((sz) => ({
          label: `${sz === 160 ? '極小' : sz === 200 ? '小' : sz === 260 ? '標準' : sz === 320 ? '大' : sz === 380 ? '超大' : '巨無霸'} (${sz}px)`,
          type: 'radio',
          checked: Math.abs((config.pet.size || 260) - sz) < 15,
          click: () => resizePetTo(sz)
        }))
      ]
    },
    {
      label: isShowcasing ? '⏹ 停止展示模式' : '🎬 展示模式（自動自我介紹）',
      click: () => {
        if (isShowcasing) stopShowcase();
        else startShowcase();
      }
    },
    {
      label: '🎬 預覽動畫',
      submenu: [
        { label: '🌅 醒來動畫', click: () => setPetState('wake', 'preview') },
        { label: '😌 待機動畫', click: () => setPetState('idle', 'preview') },
        { label: '💻 工作動畫', click: () => setPetState('work', 'preview') },
        { label: '⭐ 里程碑動畫', click: () => setPetState('milestone', 'preview') }
      ]
    },
    {
      label: '📌 永遠置頂',
      type: 'checkbox',
      checked: Boolean(config.pet.alwaysOnTop),
      click: (item) => {
        config = saveConfig({ ...config, pet: { ...config.pet, alwaysOnTop: item.checked } });
        applyConfigToWindows();
      }
    },
    {
      label: '🚀 開機自動啟動',
      type: 'checkbox',
      checked: isAutoStartEnabled(),
      click: (item) => {
        const res = setAutoStart(item.checked);
        config = saveConfig({ ...config, pet: { ...config.pet, autoStart: res.enabled } });
        applyConfigToWindows();
      }
    },
    {
      label: petWindow && petWindow.isVisible() ? '🙈 暫時隱藏桌寵' : '👀 顯示桌寵',
      click: () => {
        if (!petWindow) return;
        if (petWindow.isVisible()) petWindow.hide();
        else petWindow.show();
      }
    },
    { type: 'separator' },
    {
      label: '❌ 結束桌寵',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
}

function createTray() {
  const icon = nativeImage.createFromPath(ICON_PATH).resize({ width: 32, height: 32 });
  tray = new Tray(icon);
  tray.setToolTip(`${(config.persona && config.persona.petName) || 'Yuno'} AI 桌寵`);
  tray.setContextMenu(buildContextMenu());
  tray.on('click', () => summonPet());
  tray.on('right-click', () => {
    tray.setContextMenu(buildContextMenu());
    tray.popUpContextMenu();
  });
}

function registerGlobalHotkey() {
  globalShortcut.unregisterAll();
  activeHotkey = '';
  const desired = (config.pet && config.pet.hotkey) || 'Ctrl+Shift+Y';
  const candidates = Array.from(new Set([desired, 'Ctrl+Shift+Y', 'Ctrl+Alt+Y', 'Alt+Q'].filter(Boolean)));
  for (const key of candidates) {
    try {
      if (globalShortcut.register(key, () => summonPet())) {
        activeHotkey = key;
        if (key !== desired) {
          console.log(`[hotkey] "${desired}" was occupied; fell back to "${key}"`);
        }
        return true;
      }
    } catch (err) {
      console.warn('[hotkey] Invalid hotkey:', key, err.message);
    }
  }
  console.warn('[hotkey] Failed to register any global hotkey');
  return false;
}

function applyConfigToWindows() {
  if (petWindow && !petWindow.isDestroyed()) {
    const bounds = computePetWindowBounds(config.pet.size, config.pet.position || petWindow.getBounds());
    petWindow.setBounds(bounds);
    if (config.pet.alwaysOnTop) {
      petWindow.setAlwaysOnTop(true, 'screen-saver');
    } else {
      petWindow.setAlwaysOnTop(false);
    }
    applyPetClipShape();
  }
  if (chatWindow && !chatWindow.isDestroyed()) {
    chatWindow.setAlwaysOnTop(Boolean(config.pet.alwaysOnTop));
  }
  if (tray) {
    tray.setToolTip(`${(config.persona && config.persona.petName) || 'Yuno'} AI 桌寵`);
    tray.setContextMenu(buildContextMenu());
  }
  registerGlobalHotkey();
  scheduleNextSelfTalk();
  scheduleNextHourlyClock();
  startContextWatcher();
  broadcast('config:updated', config);
}

function setupIpc() {
  ipcMain.handle('app:get-init-data', () => ({
    config: {
      ...config,
      pet: { ...config.pet, autoStart: isAutoStartEnabled() }
    },
    history,
    tonePresets: TONE_PRESETS,
    petState: currentPetState,
    isWorking
  }));

  ipcMain.handle('config:save', (_event, newConfig) => {
    if (newConfig && newConfig.pet && typeof newConfig.pet.autoStart === 'boolean') {
      const res = setAutoStart(newConfig.pet.autoStart);
      newConfig = {
        ...newConfig,
        pet: { ...newConfig.pet, autoStart: res.enabled }
      };
    }
    config = saveConfig(newConfig);
    applyConfigToWindows();
    return { ok: true, config };
  });

  ipcMain.handle('ai:test-connection', async (_event, testCfg) => {
    const res = await testConnection(testCfg || config);
    if (res && !res.ok) playPetSound('error');
    return res;
  });

  ipcMain.handle('ai:list-models', async (_event, testCfg) => {
    return await listModels(testCfg || config);
  });

  ipcMain.handle('chat:clear-history', () => {
    history = [];
    clearHistory();
    return { ok: true };
  });

  ipcMain.handle('pet:clear-quick-chat', () => {
    chatHistory = [];
    clearChatHistory();
    return { ok: true };
  });

  ipcMain.handle('chat:capture-screenshot', async () => {
    const cap = await captureScreenshotData(0);
    return {
      base64: cap.base64,
      mimeType: cap.mimeType,
      path: cap.savedPath,
      width: cap.physicalWidth,
      height: cap.physicalHeight
    };
  });

  ipcMain.on('pet:set-mouse-ignore', (_event, ignore) => {
    if (petWindow && !petWindow.isDestroyed()) {
      if (ignore && !dragSession) {
        petWindow.setIgnoreMouseEvents(true, { forward: true });
      } else {
        petWindow.setIgnoreMouseEvents(false);
      }
    }
  });

  // Drift-free OS-cursor polling drag loop: ONLY moves when hardware cursor actually moves!
  ipcMain.handle('pet:drag-start', () => {
    stopDragSession(false);
    if (!petWindow || petWindow.isDestroyed()) return null;

    const startCursor = screen.getCursorScreenPoint();
    const startBounds = petWindow.getBounds();

    const session = {
      startCursorX: startCursor.x,
      startCursorY: startCursor.y,
      lastCursorX: startCursor.x,
      lastCursorY: startCursor.y,
      startWinX: startBounds.x,
      startWinY: startBounds.y,
      width: startBounds.width,
      height: startBounds.height,
      moved: false,
      timer: null
    };

    session.timer = setInterval(() => {
      if (!petWindow || petWindow.isDestroyed() || !dragSession) {
        stopDragSession(false);
        return;
      }
      const now = screen.getCursorScreenPoint();
      if (now.x === session.lastCursorX && now.y === session.lastCursorY) {
        // Hardware cursor did NOT move -> zero window calls, zero drift!
        return;
      }
      const dx = now.x - session.startCursorX;
      const dy = now.y - session.startCursorY;
      if (!session.moved && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
        session.moved = true;
        if (config.selfTalk && config.selfTalk.interactReactions !== false && !isWorking && !isQuickChatting) {
          const line = pickInteractionLine('drag_start', config);
          if (line) showPetBubble(line, computeDisplayDuration(line), 'selftalk');
        }
      }
      if (!session.moved) return;

      session.lastCursorX = now.x;
      session.lastCursorY = now.y;

      petWindow.setBounds({
        x: Math.round(session.startWinX + dx),
        y: Math.round(session.startWinY + dy),
        width: session.width,
        height: session.height
      });
    }, 16);

    dragSession = session;
    return { ok: true };
  });

  ipcMain.on('pet:drag-end', () => {
    stopDragSession(true);
    applyPetClipShape();
  });

  ipcMain.on('pet:summon', () => summonPet());

  ipcMain.on('pet:trigger-selftalk', () => {
    emitSelfTalk(true);
  });

  ipcMain.on('pet:resize', (_event, { value, isAbsolute }) => {
    const cur = (config.pet && config.pet.size) || 260;
    const next = isAbsolute ? Number(value) : cur + Number(value || 0);
    resizePetTo(next);
  });

  ipcMain.on('pet:test-sound', (_event, category) => {
    if (!['alarm', 'clock', 'error', 'low_battery', 'notice', 'wake'].includes(category)) return;
    playPetSound(category, { force: true });
  });

  ipcMain.on('pet:showcase-start', () => startShowcase());
  ipcMain.on('pet:showcase-stop', () => stopShowcase());

  ipcMain.on('pet:clicked', (_event, rapidCount) => {
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.focus();
      petWindow.webContents.send('pet:focus-chat');
    }
    if (isWorking) {
      showPetBubble('還在處理指令，別一直戳。', 3500, 'status');
      return;
    }
    const interactOn = !(config.selfTalk && config.selfTalk.interactReactions === false);
    if (interactOn && Number(rapidCount) >= 4) {
      const line = pickInteractionLine('rapid_click', config);
      if (line) {
        showPetBubble(line, computeDisplayDuration(line) + 600, 'selftalk');
      }
      playPetSound('low_battery');
      return;
    }
    setPetState('wake', 'clicked');
    const line = interactOn
      ? pickInteractionLine('clicked', config)
      : ((config.persona && config.persona.wakeGreeting) || '叫我幹嘛？');
    showPetBubble(line, computeDisplayDuration(line) + 1000, 'normal');
    playPetSound(isLowBatteryText(line) ? 'low_battery' : 'wake');
  });

  ipcMain.on('chat:open', (_event, tab) => openCommandWindow(tab || null));

  ipcMain.on('chat:hide', () => {
    if (chatWindow && !chatWindow.isDestroyed()) chatWindow.hide();
  });

  ipcMain.on('pet:context-menu', () => {
    if (petWindow && !petWindow.isDestroyed()) {
      buildContextMenu().popup({ window: petWindow });
    }
  });

  ipcMain.on('pet:trigger-animation', (_event, state) => {
    if (['idle', 'wake', 'work', 'milestone'].includes(state)) {
      setPetState(state, 'manual');
    }
  });

  ipcMain.on('pet:animation-ended', (_event, endedState) => {
    if (endedState === currentPetState && (endedState === 'wake' || endedState === 'milestone')) {
      if (isWorking) {
        setPetState('work', 'resume_work');
      } else {
        setPetState('idle', 'auto_return');
      }
    }
  });

  ipcMain.on('tool:approval-response', (_event, { id, approved }) => {
    const resolver = pendingApprovals.get(id);
    if (resolver) {
      pendingApprovals.delete(id);
      resolver(Boolean(approved));
    }
  });

  ipcMain.on('chat:abort', () => {
    if (activeAbortController) {
      activeAbortController.abort();
    }
    for (const [id, resolver] of pendingApprovals.entries()) {
      resolver(false);
      pendingApprovals.delete(id);
    }
  });

  const TOOL_LABELS = {
    set_reminder: '設定提醒',
    list_reminders: '查詢提醒',
    cancel_reminder: '取消提醒',
    get_current_time: '查詢時間',
    get_stream_schedule: '查詢直播時間表',
    run_command: '執行終端機指令',
    read_file: '讀取檔案',
    write_file: '寫入檔案',
    edit_file: '修改檔案',
    list_directory: '檢視資料夾',
    search_files: '搜尋檔案',
    open_app_or_url: '開啟程式/網頁',
    take_screenshot: '截圖查看螢幕',
    gui_mouse_click: '點擊畫面',
    gui_mouse_move: '移動滑鼠',
    gui_type_text: '輸入文字',
    gui_press_hotkey: '按下快捷鍵',
    gui_scroll: '滾動畫面',
    list_windows: '檢查視窗清單',
    focus_window: '切換視窗',
    get_system_info: '查詢系統資訊',
    clipboard_read: '讀取剪貼簿',
    clipboard_write: '寫入剪貼簿'
  };

  // ======================================================
  // MODE 1: QUICK CHAT BAR (Daily Chat + Reminders + Full Commands!)
  // ======================================================
  ipcMain.handle('pet:quick-chat', async (_event, payload) => {
    if (isShowcasing) stopShowcase(true);
    if (isQuickChatting || isWorking) {
      return { ok: false, error: '等等，我還在處理上一個任務。' };
    }
    const userText = String((payload && payload.text) || '').trim();
    if (!userText) return { ok: false, error: '空訊息' };

    isQuickChatting = true;
    activeAbortController = new AbortController();

    const historyBefore = [...chatHistory];
    const userMsg = { role: 'user', text: userText, timestamp: Date.now() };
    chatHistory.push(userMsg);
    saveChatHistory(chatHistory);

    showPetBubble('思考中… 💭', 20000, 'status');

    const requestApproval = ({ id, name, args }) => {
      return new Promise((resolve) => {
        pendingApprovals.set(id, resolve);
        openCommandWindow();
        showPetBubble(`需要你確認執行：${name}`, 20000, 'status');
        broadcast('agent:event', {
          type: 'approval_request',
          id,
          name,
          args
        });
      });
    };

    try {
      const result = await runAgentTurn({
        config,
        history: historyBefore,
        userText,
        attachedImage: null,
        mode: 'chat',
        signal: activeAbortController.signal,
        requestApproval,
        onEvent: (ev) => {
          if (ev.type === 'status' && ev.text) {
            showPetBubble(`⏳ ${ev.text}`, 12000, 'status');
          } else if (ev.type === 'tool_start') {
            isWorking = true;
            setPetState('work', 'quick_chat_tool');
            showPetBubble(`⚙️ ${TOOL_LABELS[ev.name] || ev.name}…`, 15000, 'status');
          } else if (ev.type === 'tool_end' && !ev.ok && !ev.rejected) {
            playPetSound('error');
          }
        }
      });

      const assistantMsg = { role: 'assistant', text: result.reply, timestamp: Date.now() };
      chatHistory.push(assistantMsg);
      saveChatHistory(chatHistory);
      isQuickChatting = false;
      isWorking = false;
      activeAbortController = null;

      // Play MILESTONE animation whenever a tool/command was executed (or milestoneOnChat is enabled)
      if (result.usedTools || Boolean(config.persona && config.persona.milestoneOnChat)) {
        setPetState('milestone', 'quick_command_done');
      } else {
        setPetState('idle', 'quick_chat_done');
      }

      const displayDuration = Math.min(Math.max(9000, result.reply.length * 140), 24000);
      const isReminderTool = (result.toolLogs || []).some((t) => t.name === 'set_reminder');
      showPetBubble(result.reply, displayDuration, isReminderTool ? 'reminder' : 'normal');
      if (isLowBatteryText(result.reply)) {
        playPetSound('low_battery');
      }
      return { ok: true, reply: result.reply, usedTools: result.usedTools };
    } catch (err) {
      isQuickChatting = false;
      isWorking = false;
      activeAbortController = null;
      const isAborted = err && (err.message === 'ABORTED' || err.name === 'AbortError');
      setPetState('idle', isAborted ? 'aborted' : 'quick_chat_error');
      const errMsg = isAborted ? '已停止執行。' : String(err.message || err);
      if (!isAborted) playPetSound('error');
      showPetBubble(isAborted ? '好，先停下來了。' : `⚠️ ${errMsg}`, 10000, isAborted ? 'normal' : 'error');
      return { ok: false, aborted: isAborted, error: errMsg };
    }
  });

  // ======================================================
  // MODE 2: FULL ANTIGRAVITY COMMAND CONSOLE (Computer Control)
  // ======================================================
  ipcMain.handle('chat:send', async (_event, payload) => {
    if (isShowcasing) stopShowcase(true);
    if (isWorking) {
      return { ok: false, error: '我正在處理上一個指令，請稍等或先按「停止」喔！' };
    }

    const userText = String((payload && payload.text) || '').trim();
    const attachedImage = (payload && payload.image) || null;
    if (!userText && !attachedImage) {
      return { ok: false, error: '請輸入指令' };
    }

    isWorking = true;
    activeAbortController = new AbortController();

    const userMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: userText || '（附上一張螢幕截圖）',
      hasImage: Boolean(attachedImage),
      imageBase64: attachedImage ? attachedImage.base64 : undefined,
      timestamp: Date.now()
    };

    const historyBeforeTurn = [...history];
    history.push(userMsg);
    saveHistory(history);

    // Immediately switch to WORK animation!
    setPetState('work', 'user_instruction');
    showPetBubble('收到指令！正在幫你執行中… 💻', 15000, 'status');

    const requestApproval = ({ id, name, args }) => {
      return new Promise((resolve) => {
        pendingApprovals.set(id, resolve);
        openCommandWindow();
        showPetBubble(`需要你確認執行：${name}`, 20000, 'status');
        broadcast('agent:event', {
          type: 'approval_request',
          id,
          name,
          args
        });
      });
    };

    try {
      const result = await runAgentTurn({
        config,
        history: historyBeforeTurn,
        userText: userMsg.text,
        attachedImage,
        mode: 'command',
        signal: activeAbortController.signal,
        requestApproval,
        onEvent: (ev) => {
          broadcast('agent:event', ev);
          if (ev.type === 'status' && ev.text) {
            showPetBubble(`⏳ ${ev.text}`, 12000, 'status');
          } else if (ev.type === 'tool_start') {
            showPetBubble(`⚙️ ${TOOL_LABELS[ev.name] || ev.name}…`, 15000, 'status');
          } else if (ev.type === 'tool_end' && !ev.ok && !ev.rejected) {
            playPetSound('error');
          }
        }
      });

      const assistantMsg = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: result.reply,
        usedTools: result.usedTools,
        toolLogs: result.toolLogs.map((t) => ({
          id: t.id,
          name: t.name,
          args: t.args,
          ok: t.ok,
          rejected: t.rejected,
          output: t.output,
          imagePath: t.imagePath
        })),
        timestamp: Date.now()
      };

      history.push(assistantMsg);
      saveHistory(history);

      isWorking = false;
      activeAbortController = null;

      // Command Console completion -> always celebrate with MILESTONE animation!
      setPetState('milestone', 'task_completed');

      const shortBubble = result.reply.replace(/```[\s\S]*?```/g, '[程式碼]').replace(/\s+/g, ' ').trim();
      showPetBubble(shortBubble.length > 90 ? shortBubble.slice(0, 90) + '…' : shortBubble, 9000, 'normal');
      if (isLowBatteryText(result.reply)) {
        playPetSound('low_battery');
      }

      return { ok: true, message: assistantMsg, celebrated: true };
    } catch (err) {
      isWorking = false;
      activeAbortController = null;
      const isAborted = err && (err.message === 'ABORTED' || err.name === 'AbortError');
      setPetState('idle', isAborted ? 'aborted' : 'error');

      const errorText = isAborted ? '已停止本次任務執行。' : String(err.message || err);
      if (!isAborted) playPetSound('error');
      showPetBubble(isAborted ? '好，我先停下來囉！' : `⚠️ ${errorText}`, 7000, 'error');

      return { ok: false, aborted: isAborted, error: errorText };
    }
  });
}

// Allow voice pack playback immediately on startup without requiring prior click
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    summonPet();
  });

  app.whenReady().then(() => {
    setupIpc();
    createPetWindow();
    createChatWindow();
    createTray();
    registerGlobalHotkey();
    scheduleNextSelfTalk();
    scheduleNextHourlyClock();
    startContextWatcher();

    // Initialize persistent reminders -> wake Yuno, play alarm voice & show reminder bubble!
    initReminders((rem) => {
      if (petWindow && !petWindow.isDestroyed() && !petWindow.isVisible()) {
        petWindow.show();
      }
      if (!isWorking) {
        setPetState('wake', 'reminder_fired');
      }
      playPetSound('alarm');
      showPetBubble(`⏰ 提醒時間到囉！\n${rem.message}`, 30000, 'reminder');
    });

    // Initialize live stream timetable watcher -> alert 1 hour & 30 minutes before each stream!
    initTimetable({
      getPetName: () => (config.persona && config.persona.petName) || '千石ユノ',
      onAlert: ({ message }) => {
        if (petWindow && !petWindow.isDestroyed() && !petWindow.isVisible()) {
          petWindow.show();
        }
        if (!isWorking) {
          setPetState('wake', 'stream_reminder');
        }
        playPetSound('alarm');
        showPetBubble(message, 30000, 'reminder');
      }
    });
  });

  app.on('will-quit', () => {
    stopDragSession(false);
    stopShowcase(true);
    stopTimetable();
    if (selfTalkTimer) clearTimeout(selfTalkTimer);
    if (hourlyClockTimer) clearTimeout(hourlyClockTimer);
    if (contextWatchTimer) clearInterval(contextWatchTimer);
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', (e) => {
    if (!isQuitting) e.preventDefault();
  });
}
