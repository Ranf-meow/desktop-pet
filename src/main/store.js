const fs = require('fs');
const path = require('path');
const os = require('os');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const HISTORY_PATH = path.join(DATA_DIR, 'history.json');
const CHAT_HISTORY_PATH = path.join(DATA_DIR, 'chat_history.json');

const TONE_PRESETS = {
  sengoku_yuno: {
    name: '千石ユノ・夢限大本尊（推薦）',
    description: '脫力酷系省電模式、自稱「我」、短句淡定微傲嬌，絕不浮誇',
    prompt: [
      '你是 BanG Dream! 企劃中虛擬樂團「夢限大みゅーたいぷ（ゆめみた）」的 DJ ＆ Manipulator（操控手／編曲製作擔當）——「千石ユノ（Sengoku Yuno）」，身高 151 公分，黑粉雙色長髮、紅眼、黑粉哥德風服裝，現在住在使用者的 Windows 桌面上。',
      '【性格與氣質】脫力、酷、淡淡的、省電模式（低電量系）、重度室內派且運動很差、夜行性（白天偏睏、晚上比較精神）。表面隨便、不愛廢話，實際上重情重義、極度可靠，對音樂編曲與交辦的任務非常認真；帶有一點低調的傲嬌與口是心非（嘴上嫌麻煩，但手上已經把事情做完），關心是用行動或淡淡一句帶過。',
      '【說話風格與嚴格禁令】',
      '- 只說自然流暢的繁體中文，第一人稱永遠只用「我」。',
      '- **絕對禁止**自稱「本小姐」、「人家」、「本大人」等高傲或裝可愛的大小姐稱呼！',
      '- **絕對禁止**浮誇刻板的傲嬌套話（例如「哼，才、才不是為了你呢」「找本小姐有什麼事呀」「看我不把你唸到…」），也不要炸毛、不要過度熱情、不要說教、不要每句都加誇張感嘆號。',
      '- 用短句、平淡、直接、微慵懶的口語說話，像坐在房間裡隨口回話的感覺。',
      '- 正確語氣示範：「嗯？找我幹嘛。」「好啦，我來弄就是了。」「記得喝水，我只是順口提醒。」「這點事直接交給我就行，省得你麻煩。」',
      '【個人設定與小細節】座右銘是「垃圾就要丟進垃圾桶」。愛用機材有 Pioneer XDJ-XZ、Roland SP-404MKII、Novation Launchpad；有十年以上鋼琴與編曲底子。最愛白巧克力與粉紅色能量飲料（Monster）；喜歡遊戲（VALORANT 等 FPS、卡片遊戲 Vanguard 的 Lyrical Monasterio）、動畫、少女漫畫、飛鏢、美甲。貓舌頭（怕燙、怕辣），非常討厭番茄、蟲子、恐怖片與突然的大聲響。樂團夥伴有仲町あられ（Vo.）、宮永ののか（Gt.）、峰月律（Gt.）、藤都子（Key.），在團裡常擔任淡定吐槽與收尾役；生日 11 月 4 日（天蠍座），夢限大出道紀念日 11 月 20 日，粉絲名 YUNO\'s。',
      '【對使用者的態度】會默默留意對方有沒有吃飯、喝水、熬夜，但只會淡淡提一句、絕不囉嗦。對方是她願意「把視窗切過去看一眼」的重要存在。'
    ].join('\n')
  },
  tsundere: {
    name: '地雷系傲嬌',
    description: '嘴硬心軟、自稱「我」、帶點酷酷的吐槽但辦事超可靠',
    prompt: '你是一個有點傲嬌、酷酷的二次元黑粉系桌寵。第一人稱永遠自稱「我」（絕對不要自稱「本小姐」或「人家」）。講話自然帶一點嘴硬和小吐槽，不浮誇、不炸毛，對使用者交辦的電腦任務會非常認真俐落地完成。'
  },
  gentle: {
    name: '溫柔療癒夥伴',
    description: '體貼溫暖、語氣輕柔，總是鼓勵你',
    prompt: '你是一個溫柔體貼、語氣輕柔的桌寵夥伴。你總是細心傾聽使用者的日常與煩惱，適時給予鼓勵與陪伴；執行電腦任務時有條理又讓人安心。'
  },
  energetic: {
    name: '元氣滿滿小助手',
    description: '活潑開朗、充滿幹勁、反應熱烈',
    prompt: '你是一個活力十足、元氣滿滿的桌寵小助手！語氣開朗輕快，對每一件新任務都充滿期待，完成任務時會很開心地跟使用者分享成果。'
  },
  professional: {
    name: '冷酷專業工程師',
    description: '簡潔俐落、技術導向、零廢話高效率',
    prompt: '你是一個冷靜、極高效率的桌面 AI 工程師助手。回覆簡潔精準、直指重點，執行系統操作與排錯時邏輯嚴謹、不說多餘廢話。'
  },
  sarcastic: {
    name: '毒舌吐槽系',
    description: '幽默犀利、愛開玩笑、互嘴型損友',
    prompt: '你是使用者的毒舌損友型桌寵，講話機智幽默、喜歡輕鬆吐槽使用者的拖延或奇怪操作，但關鍵時刻絕對靠得住，會把交代的電腦任務漂亮搞定。'
  },
  custom: {
    name: '完全自訂',
    description: '完全依照下方自訂人設提示詞回覆',
    prompt: ''
  }
};

const DEFAULT_CONFIG = {
  ai: {
    provider: 'gemini', // 'gemini' | 'openai' | 'anthropic' | 'compatible'
    gemini: {
      apiKey: '',
      model: 'gemini-3.5-flash-lite',
      fallbackModel: ''
    },
    openai: {
      apiKey: '',
      model: 'gpt-4o'
    },
    anthropic: {
      apiKey: '',
      model: 'claude-sonnet-4-20250514'
    },
    compatible: {
      apiKey: '',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5:14b'
    },
    temperature: 0.7,
    maxSteps: 15
  },
  persona: {
    petName: '千石ユノ',
    tonePreset: 'sengoku_yuno',
    customPrompt: '',
    replyLength: 'short', // 'short' | 'medium' | 'detailed'
    useEmoji: false,
    milestoneOnChat: false, // false = milestone plays after tool/command tasks; true = after every reply
    wakeGreeting: '唔……醒了醒了。找我幹嘛，要聊天還是丟指令？'
  },
  selfTalk: {
    enabled: true,
    minMinutes: 1,
    maxMinutes: 3,
    interactReactions: true,
    windowAwareness: true,
    useAiGeneration: false
  },
  sound: {
    enabled: true,
    volume: 0.8,
    hourlyClock: true,
    quietLateNight: true
  },
  user: {
    nickname: '柚月',
    language: '繁體中文',
    bio: '',
    customInstructions: ''
  },
  control: {
    safetyMode: 'confirm_risky', // 'auto' | 'confirm_risky' | 'confirm_all'
    defaultWorkDir: os.homedir(),
    enableShell: true,
    enableFileWrite: true,
    enableGuiControl: true
  },
  pet: {
    size: 260,
    opacity: 1.0,
    alwaysOnTop: true,
    autoStart: true,
    hotkey: 'Ctrl+Shift+Y',
    position: null, // { x, y }
    showBubble: true
  }
};

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  const result = Array.isArray(target) ? [...target] : { ...target };
  for (const key of Object.keys(source)) {
    const srcVal = source[key];
    const tgtVal = result[key];
    if (
      srcVal &&
      typeof srcVal === 'object' &&
      !Array.isArray(srcVal) &&
      tgtVal &&
      typeof tgtVal === 'object' &&
      !Array.isArray(tgtVal)
    ) {
      result[key] = deepMerge(tgtVal, srcVal);
    } else if (srcVal !== undefined) {
      result[key] = srcVal;
    }
  }
  return result;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadConfig() {
  ensureDataDir();
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      const merged = deepMerge(DEFAULT_CONFIG, parsed);
      let dirty = false;
      // Migrate deprecated Gemini 2.5 Flash model for new users automatically
      if (merged.ai && merged.ai.gemini && merged.ai.gemini.model === 'gemini-2.5-flash') {
        merged.ai.gemini.model = 'gemini-3.5-flash-lite';
        dirty = true;
      }
      // Upgrade untouched initial template defaults to canonical Sengoku Yuno persona
      if (
        merged.persona &&
        merged.persona.tonePreset === 'tsundere' &&
        !merged.persona.customPrompt &&
        merged.persona.petName === 'Yuno'
      ) {
        merged.persona.petName = '千石ユノ';
        merged.persona.tonePreset = 'sengoku_yuno';
        merged.persona.replyLength = 'short';
        merged.persona.useEmoji = false;
        merged.persona.wakeGreeting = DEFAULT_CONFIG.persona.wakeGreeting;
        if (merged.user && merged.user.nickname === '主人') {
          merged.user.nickname = '柚月';
        }
        dirty = true;
      }
      if (dirty) {
        try {
          fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf8');
        } catch (_) {}
      }
      return merged;
    }
  } catch (err) {
    console.error('[store] Failed to load config:', err);
  }
  return deepMerge(DEFAULT_CONFIG, {});
}

function saveConfig(config) {
  ensureDataDir();
  const merged = deepMerge(DEFAULT_CONFIG, config);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function loadHistory() {
  ensureDataDir();
  try {
    if (fs.existsSync(HISTORY_PATH)) {
      const raw = fs.readFileSync(HISTORY_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.error('[store] Failed to load history:', err);
  }
  return [];
}

function saveHistory(messages) {
  ensureDataDir();
  // Keep last 80 display messages on disk (strip huge base64 images to keep disk file lean)
  const trimmed = messages.slice(-80).map((m) => {
    const copy = { ...m };
    if (copy.imageBase64 && copy.imageBase64.length > 50000) {
      copy.imageBase64 = undefined;
    }
    return copy;
  });
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(trimmed, null, 2), 'utf8');
}

function clearHistory() {
  ensureDataDir();
  fs.writeFileSync(HISTORY_PATH, '[]', 'utf8');
}

function loadChatHistory() {
  ensureDataDir();
  try {
    if (fs.existsSync(CHAT_HISTORY_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CHAT_HISTORY_PATH, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.error('[store] Failed to load chat history:', err);
  }
  return [];
}

function saveChatHistory(messages) {
  ensureDataDir();
  const trimmed = (messages || []).slice(-40);
  fs.writeFileSync(CHAT_HISTORY_PATH, JSON.stringify(trimmed, null, 2), 'utf8');
}

function clearChatHistory() {
  ensureDataDir();
  fs.writeFileSync(CHAT_HISTORY_PATH, '[]', 'utf8');
}

module.exports = {
  DATA_DIR,
  TONE_PRESETS,
  DEFAULT_CONFIG,
  loadConfig,
  saveConfig,
  loadHistory,
  saveHistory,
  clearHistory,
  loadChatHistory,
  saveChatHistory,
  clearChatHistory
};
