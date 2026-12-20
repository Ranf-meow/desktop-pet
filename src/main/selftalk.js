const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const EXTERNAL_LINES_PATH = path.join(ROOT, 'yuno-desktop-pet-lines.json');

// Built-in 130+ original Traditional Chinese lines tailored to 千石ユノ (夢限大みゅーたいぷ)
// Uses {user} placeholder dynamically replaced with the user's configured nickname (default: 柚月).
// If the user places `yuno-desktop-pet-lines.json` in the workspace root, it will automatically be loaded!
const BUILTIN_LINES = {
  idle: [
    '……省電模式中。沒事別叫我。',
    '桌面好安靜。這樣剛好。',
    '發呆也是一種待機最佳化。',
    '嗯……剛剛想到一個鼓點，算了，等下再記。',
    '今天也在房間裡成功活下來了。',
    '我才 151 公分，坐桌面角落剛剛好吧。',
    '滑鼠游標一直晃來晃去……看得我都睏了。',
    '有種今天什麼都不想動的預感。',
    '反正出門也只會消耗電量，待在螢幕上最划算。',
    '……呼啊。打個哈欠應該沒被看到吧。',
    '桌布還行，至少不會太刺眼。',
    '稍微晃一下證明我還活著。這算生存報告吧。',
    '如果可以把一整天快轉到晚上就好了。',
    '待在這裡看你操作電腦，其實也不算太無聊。',
    '……嗯？沒事，只是確認一下你還在不在。',
    '低耗能運轉中。請勿隨意餵食番茄。',
    '突然覺得好像該喝點什麼……算了，懶得走去拿。'
  ],
  clicked: [
    '嗯？叫我幹嘛。',
    '在啦，沒睡死。',
    '有事快說，我還開著省電模式。',
    '幹嘛戳我。聊天還是要丟指令？',
    '……喔，還活著呢，{user}。',
    '切視窗過來看你一眼了，說吧。',
    '嗯，我在聽。大概有在聽。',
    '不要沒事亂點啦……好啦，什麼事？'
  ],
  rapid_click: [
    '……喂，一直戳我是能幫我充電嗎。',
    '連點太多次了，電量直接掉到 5%。',
    '停。再點我就要進入強制休眠了喔。',
    '你很閒喔，{user}？去喝水啦。',
    '吵死了……我又不是 Launchpad 的按鍵。',
    '別把我當節奏遊戲狂敲好嗎。',
    '低電量警告。請{user}停止無意義點擊。'
  ],
  drag_start: [
    '欸、不要突然拎我起來啦。',
    '等一下，我會暈車……雖然這不是車。',
    '要搬去哪？別放太靠邊，會掉下去吧。',
    '輕一點，我才 151 公分經不起這樣甩。',
    '好麻煩……算了，隨便你搬。'
  ],
  drag_end: [
    '……放好了？等我整理一下頭髮。',
    '這位置還行，視野不錯。',
    '下次搬家可以先講一聲嗎。',
    '嗯，這裡比較不會擋到你。'
  ],
  wake: [
    '唔……醒了醒了。{user}找我幹嘛？',
    '開機完成。有話快說，要聊天還是派工作？',
    '……哈欠。剛切過來，發生什麼事了？',
    '在喔。別一臉驚訝，我本來就在桌上。',
    '來了啦，{user}。請多指教囉。'
  ],
  morning: [
    '早……太早了吧，陽光好刺眼。',
    '白天的我電量上限只有 30%。',
    '早安，{user}。先喝杯水再開始吧。',
    '早上完全不想動……人類為什麼要早起。',
    '剛開機，腦袋還在緩衝。',
    '早餐吃了沒？沒吃的話等下會沒力氣喔。',
    '上午模式：半夢半醒待機中。',
    '感覺這時間點連能量飲料都救不了我。'
  ],
  afternoon: [
    '下午最容易想睡了……{user}還撐得住嗎？',
    '這時間剛好適合配一塊白巧克力。',
    '下午茶時間。要不要偷懶五分鐘？',
    '盯螢幕太久眼睛會乾喔，偶爾眨一下眼。',
    '外面的天氣怎樣？算了，反正我也不出門。',
    '下午的進度還順利嗎？懶得弄的話就交給我吧。'
  ],
  evening: [
    '天黑了，我的本體終於開機了。',
    '晚上比較精神呢……果然我還是夜行性。',
    '晚餐吃了嗎，{user}？不要隨便敷衍過去喔。',
    '忙了一天辛苦了，晚上就放鬆一點吧。',
    '夜晚的房間配耳機剛剛好。',
    '這個時間點，寫曲子跟打遊戲的效率都會變高。',
    '晚餐別吃太燙的，貓舌頭會受不了……啊，那是我的問題。'
  ],
  late_night: [
    '……小聲點，已經深夜了喔。',
    '夜深了反而是我最清醒的時候。但{user}不該熬夜吧？',
    '還在撐喔……快去睡啦，明天又會起不來。',
    '深夜的桌面意外很舒服，安靜得像在錄音室。',
    '……還沒睡嗎。我就安靜陪你一下好了。',
    '再不睡的話，明天早上我也不會叫你起床喔。大概。',
    '深夜能量飲料喝太多會心悸喔，喝溫水吧。',
    '燈暗著看螢幕很傷眼，至少把亮度調低一點。'
  ],
  work_companion: [
    '你還在忙喔？加油啦，有需要直接按指令叫我。',
    '打字聲好有節奏感，有點像在敲取樣機。',
    '專心是很好，但肩膀是不是僵掉了？動一下。',
    '進度卡住了嗎？懶得自己查就丟給我處理。',
    '偶爾站起來伸個懶腰啦，雖然我自己也懶得動。',
    '忙完這段記得休息，不用一口氣全做完。'
  ],
  music_dj: [
    '剛剛腦海裡閃過一段很帥的 Drop……記下來好了。',
    'XDJ-XZ 跟 SP-404MKII 還是最順手。',
    '聽說都子又在想什麼奇怪企劃了，真拿她們沒辦法。',
    'あられ今天精力也太過剩了吧……分我一點電量也好。',
    '律跟ののか的吉他音色配這段節奏應該滿搭的。',
    '編曲這種事，果然還是半夜靈感最多。',
    '耳機戴上去，世界就安靜了。最棒。',
    '雖然嘴上說麻煩，但做音樂的時候我可是很認真的喔。',
    '等下稍微調一下節拍跟音效好了。',
    '有時候只是掛著節拍發呆，就會冒出不錯的旋律。'
  ],
  gaming: [
    '好想打幾場瓦……但現在先把正事弄完吧。',
    'Vanguard 的牌組好像可以再微調一下。',
    'Lyrical Monasterio 的卡面還是這麼可愛啊……',
    '等等有空的話，要不要開遊戲放鬆一下？',
    '別叫我玩恐怖遊戲，那種突然嚇人的音效最討厭了。',
    '宅在家打遊戲跟看漫畫，就是人類最完美的休息方式。',
    '最近看的少女漫畫最新一話好讓人期待……咳，沒事。'
  ],
  food_drink: [
    '想喝粉紅色那罐 Monster 了。',
    '白巧克力是最偉大的發明，不接受反駁。',
    '只要沒有番茄、不要太燙太辣，基本上都能吃。',
    '貓舌頭的痛，吃熱湯的時候最懂……',
    '{user}，你有記得喝水嗎？水杯是不是空的。',
    '補充糖分也是維持系統穩定的一環。',
    '能量飲料喝完記得把空罐丟垃圾桶喔。'
  ],
  to_user: [
    '……幹嘛，我只是剛好視線飄到你那邊而已。',
    '嘴上嫌麻煩，但你開口的話我還是會幫的啦，{user}。',
    '{user}今天看起來還行嗎？累了就講一聲。',
    '我才不是特地盯著你呢，只是桌面就這麼大。',
    '如果真有什麼煩人的雜事，就丟過來讓我做吧。',
    '……嗯，待在{user}的桌面上，其實還不賴。',
    '別太勉強自己喔。這不是說教，只是陳述事實。'
  ],
  low_battery: [
    '電量剩 12%……進入低功耗省電模式。',
    '需要白巧克力或能量飲料進行緊急充電。',
    '今天不想動了，運動什麼的本來就不是我的強項。',
    '如果人生也有一鍵休眠就好了。',
    '講話好花體力……先安靜三分鐘。'
  ],
  cleanup_trash: [
    '垃圾就要丟進垃圾桶。桌面上的廢檔也是喔。',
    '資源回收筒是不是快滿了？垃圾就要丟進垃圾桶啦。',
    '檔案亂放的話，之後找起來會很麻煩的。',
    '需要我幫你整理桌面資料夾嗎？按指令跟我說就行。',
    '把不要的東西清掉，心情跟硬碟都會清爽很多。'
  ],
  weather_indoor: [
    '外面不管是晴天還是下雨，我都決定待在室內。',
    '蟲子不會飛進螢幕裡吧……應該不會吧。',
    '吹著冷氣待在房間最安全了。',
    '今天也很適合當個專業室內派。',
    '如果外面在下雨，雨聲拿來當 Lo-Fi 採樣倒是不錯。'
  ],
  birthday: [
    '今天 11 月 4 日喔。……嗯，生日快樂什麼的，收下了，謝啦{user}。',
    '生日嘛，有白巧克力跟粉紅能量飲料我就很滿足了。',
    '多虧有{user}陪著，今年的生日也不算無聊呢。'
  ],
  anniversary: [
    '11 月 20 日……夢限大みゅーたいぷ的出道紀念日呢。時間過真快。',
    '一路走到現在真是發生一堆事……以後也請繼續看著我們吧，{user}。',
    '紀念日快樂！偶爾還是會覺得，當初答應加入樂團也不錯呢。'
  ]
};

const recentHistory = [];
const RECENT_LIMIT = 24;

let externalCache = null;
let externalMtime = 0;

function loadExternalLinesIfPresent() {
  try {
    if (!fs.existsSync(EXTERNAL_LINES_PATH)) {
      externalCache = null;
      return null;
    }
    const stat = fs.statSync(EXTERNAL_LINES_PATH);
    if (externalCache && stat.mtimeMs === externalMtime) {
      return externalCache;
    }
    const raw = JSON.parse(fs.readFileSync(EXTERNAL_LINES_PATH, 'utf8'));
    externalMtime = stat.mtimeMs;
    externalCache = raw;
    return raw;
  } catch (err) {
    console.warn('[selftalk] Failed to parse external yuno-desktop-pet-lines.json:', err.message);
    return null;
  }
}

function getAllExternalLinesFlat(ext) {
  if (!ext) return [];
  if (Array.isArray(ext)) {
    return ext.map((item) => (typeof item === 'string' ? item : (item && (item.text || item.line)))).filter(Boolean);
  }
  if (typeof ext === 'object') {
    const collected = [];
    for (const val of Object.values(ext)) {
      if (Array.isArray(val)) {
        for (const item of val) {
          const s = typeof item === 'string' ? item : (item && (item.text || item.line));
          if (s) collected.push(s);
        }
      }
    }
    return collected;
  }
  return [];
}

function getExternalCategory(ext, keywords) {
  if (!ext || typeof ext !== 'object' || Array.isArray(ext)) return [];
  const results = [];
  for (const [k, val] of Object.entries(ext)) {
    const kl = k.toLowerCase();
    if (keywords.some((kw) => kl.includes(kw))) {
      if (Array.isArray(val)) {
        for (const item of val) {
          const s = typeof item === 'string' ? item : (item && (item.text || item.line));
          if (s) results.push(s);
        }
      }
    }
  }
  return results;
}

function formatLine(text, config) {
  const nickname = (config && config.user && config.user.nickname) || '柚月';
  return String(text || '').replace(/\{user\}/g, nickname);
}

function pickNonRepeating(pool, config) {
  if (!pool || pool.length === 0) return null;
  const fresh = pool.filter((line) => !recentHistory.includes(line));
  const candidates = fresh.length > 0 ? fresh : pool;
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  recentHistory.push(chosen);
  while (recentHistory.length > RECENT_LIMIT) {
    recentHistory.shift();
  }
  return formatLine(chosen, config);
}

function checkSpecialDate(now = new Date()) {
  const m = now.getMonth() + 1;
  const d = now.getDate();
  if (m === 11 && Math.abs(d - 4) <= 1) return 'birthday';
  if (m === 11 && Math.abs(d - 20) <= 1) return 'anniversary';
  return null;
}

/**
 * Pick a contextual line for idle self-talk based on time of day & special dates.
 * Yuno is nocturnal: sleepier in the morning, livelier at night!
 */
function pickIdleSelfTalkLine(config) {
  const now = new Date();
  const hour = now.getHours();
  const special = checkSpecialDate(now);
  const ext = loadExternalLinesIfPresent();

  // Special date bonus (35% chance on birthday / anniversary window)
  if (special && Math.random() < 0.35) {
    const line = pickNonRepeating(BUILTIN_LINES[special], config);
    if (line) return { text: line, special };
  }

  let pool = [];
  if (ext) {
    // Prefer user's custom yuno-desktop-pet-lines.json if present
    if (hour >= 5 && hour < 12) {
      pool.push(...getExternalCategory(ext, ['早', 'morning', '待機', 'idle', '低電量', '宅']));
    } else if (hour >= 0 && hour < 5) {
      pool.push(...getExternalCategory(ext, ['深夜', 'night', '睡', '待機', 'idle', '對柚月']));
    } else {
      pool.push(...getAllExternalLinesFlat(ext));
    }
  }

  if (pool.length === 0) {
    // Weighted time-aware built-in pool
    pool.push(
      ...BUILTIN_LINES.idle,
      ...BUILTIN_LINES.music_dj,
      ...BUILTIN_LINES.gaming,
      ...BUILTIN_LINES.food_drink,
      ...BUILTIN_LINES.to_user,
      ...BUILTIN_LINES.cleanup_trash,
      ...BUILTIN_LINES.weather_indoor,
      ...BUILTIN_LINES.work_companion
    );

    if (hour >= 5 && hour < 12) {
      // Morning: extra sleepy & low-battery weight
      pool.push(...BUILTIN_LINES.morning, ...BUILTIN_LINES.morning, ...BUILTIN_LINES.low_battery);
    } else if (hour >= 12 && hour < 18) {
      pool.push(...BUILTIN_LINES.afternoon, ...BUILTIN_LINES.afternoon);
    } else if (hour >= 18 && hour < 24) {
      // Evening: night owl waking up!
      pool.push(...BUILTIN_LINES.evening, ...BUILTIN_LINES.evening, ...BUILTIN_LINES.music_dj, ...BUILTIN_LINES.gaming);
    } else {
      // Late night (00:00 - 04:59): quiet nocturnal whispers
      pool.push(...BUILTIN_LINES.late_night, ...BUILTIN_LINES.late_night, ...BUILTIN_LINES.late_night);
    }
  }

  const text = pickNonRepeating(pool, config);
  return { text, special: null };
}

function pickInteractionLine(category, config) {
  const ext = loadExternalLinesIfPresent();
  const keywordMap = {
    clicked: ['被點擊', 'click'],
    rapid_click: ['連點', '低電量', 'rapid'],
    drag_start: ['拖曳', 'drag'],
    drag_end: ['拖曳', 'drag'],
    wake: ['醒來', 'wake']
  };
  let pool = [];
  if (ext && keywordMap[category]) {
    pool = getExternalCategory(ext, keywordMap[category]);
  }
  if (pool.length === 0) {
    pool = BUILTIN_LINES[category] || BUILTIN_LINES.idle;
  }
  return pickNonRepeating(pool, config);
}

/**
 * Adaptive display duration matching yuno-desktop-pet.md guidance:
 * Shorter lines show 3.5-5s, slightly longer lines up to 6.5s.
 */
function computeDisplayDuration(text) {
  const len = String(text || '').length;
  if (len <= 14) return 3800;
  if (len <= 26) return 4800;
  return Math.min(6800, 4200 + len * 70);
}

/**
 * Compute next delay (ms) between idle self-talk mutters.
 * Nocturnal rhythm: slightly quieter in late night/morning, slightly livelier in evening!
 */
function computeNextSelfTalkDelayMs(config) {
  const st = (config && config.selfTalk) || {};
  const minMin = Math.max(0.25, Number(st.minMinutes) || 1);
  const maxMin = Math.max(minMin, Number(st.maxMinutes) || 3);
  const baseMin = minMin + Math.random() * (maxMin - minMin);

  const hour = new Date().getHours();
  let multiplier = 1.0;
  if (hour >= 1 && hour < 6) multiplier = 1.45;       // Late night: gentler frequency
  else if (hour >= 6 && hour < 11) multiplier = 1.25; // Morning: sleepy, talks a bit less
  else if (hour >= 19 && hour < 24) multiplier = 0.85; // Night owl prime time: talks a bit more!

  return Math.round(baseMin * multiplier * 60 * 1000);
}

module.exports = {
  BUILTIN_LINES,
  pickIdleSelfTalkLine,
  pickInteractionLine,
  computeDisplayDuration,
  computeNextSelfTalkDelayMs,
  checkSpecialDate
};
