const { spawn } = require('child_process');

// Strictly local foreground window inspection (NO screenshots, NO network, NO API tokens)
// Uses a lightweight PowerShell Win32 GetForegroundWindow call only when triggered.
const FOREGROUND_PS = `
Add-Type @"
using System;
using System.Text;
using System.Diagnostics;
using System.Runtime.InteropServices;
public class YunoFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  public static string GetInfo() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return "";
    StringBuilder sb = new StringBuilder(512);
    GetWindowText(h, sb, sb.Capacity);
    uint pid = 0;
    GetWindowThreadProcessId(h, out pid);
    string proc = "";
    try { proc = Process.GetProcessById((int)pid).ProcessName; } catch {}
    return proc + "\\t" + sb.ToString();
  }
}
"@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[YunoFg]::GetInfo()
`;

const ENCODED_PS = Buffer.from(FOREGROUND_PS, 'utf16le').toString('base64');

function getActiveWindowInfo() {
  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED_PS],
      { windowsHide: true }
    );
    let out = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (_) {}
      resolve(null);
    }, 3500);

    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('close', () => {
      clearTimeout(timer);
      const trimmed = out.trim();
      if (!trimmed) return resolve(null);
      const tabIdx = trimmed.indexOf('\t');
      if (tabIdx === -1) return resolve({ processName: '', title: trimmed });
      return resolve({
        processName: trimmed.slice(0, tabIdx).trim(),
        title: trimmed.slice(tabIdx + 1).trim()
      });
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

// Privacy filter: never comment on password managers, private browsing, or banking screens
const PRIVATE_REGEX = /1password|bitwarden|keepass|lastpass|incognito|inprivate|無痕|私密瀏覽|網路銀行|online banking|登入|sign in|password/i;

function classifyWindow(info) {
  if (!info) return null;
  const proc = (info.processName || '').toLowerCase();
  const title = info.title || '';
  const combined = `${proc} ${title}`;

  if (!proc && !title) return null;
  // Ignore Yuno herself or desktop shell
  if (proc === 'electron' && (/yuno|千石ユノ/i.test(title) || !title)) return null;
  if (proc === 'explorer' && (!title || title === 'Program Manager')) return null;
  if (PRIVATE_REGEX.test(combined)) return null;

  // 1. Watching Yuno / Mugendai MewType / BanG Dream!
  if (/千石ユノ|ユノ|夢限大|ゆめみた|mewtype|mugendai|bang dream|バンドリ|仲町あられ|宮永ののか|峰月律|藤都子/i.test(title)) {
    return 'yuno_fan';
  }

  // 2. Specific games Yuno loves or reacts strongly to
  if (/valorant|特戰英豪/i.test(combined)) return 'game_valorant';
  if (/resident evil|biohazard|惡靈古堡|outlast|phasmophobia|silent hill|恐怖/i.test(combined)) return 'game_horror';
  if (/vanguard|先導者|master duel|shadowverse|hearthstone|cardfight/i.test(combined)) return 'game_card';

  // 3. General gaming
  if (
    /^(steam|steamwebhelper|epicgameslauncher|riotclientux|leagueclient|genshinimpact|starrail|zenlesszonezero|r5apex|overwatch|minecraft|javaw|eldenring|palworld|osu!|cyberpunk2077|helldivers2|monhun|monsterhunter|dota2|cs2|pubg)$/i.test(proc) ||
    /steam|minecraft|apex legends|league of legends|英雄聯盟|原神|崩壞|絕區零|帕魯|osu!/i.test(title)
  ) {
    return 'game_general';
  }

  // 4. Coding / IDE / Dev tools / Terminals
  if (
    /^(code|cursor|windsurf|antigravity|devenv|idea64|pycharm64|webstorm64|clion64|rider64|goland64|windowsterminal|powershell|pwsh|cmd|wt|git-bash|postman|docker desktop)$/i.test(proc) ||
    /visual studio code|github|gitlab|stackoverflow|localhost:\d+/i.test(title)
  ) {
    return 'coding';
  }

  // 5. Music & DAW
  if (
    /^(spotify|applemusic|itunes|foobar2000|musicbee|aimp|fl64|ableton live|reaper|cubase|audacity|rekordbox|serato|traktor)$/i.test(proc) ||
    /spotify|youtube music|soundcloud|rekordbox|ableton|fl studio/i.test(title)
  ) {
    return 'music';
  }

  // 6. Video / Streaming platforms
  if (/youtube|twitch|bilibili|niconico|netflix|bahamut|動畫瘋|disney\+|prime video/i.test(title)) {
    return 'video';
  }

  // 7. Creative / Design / Editing / OBS
  if (
    /^(photoshop|illustrator|clipstudiopaint|afterfx|adobe premiere pro|resolve|capcut|blender|obs64|figma|aseprite|sai2)$/i.test(proc) ||
    /figma|canva|photoshop|premiere|davinci|capcut|obs studio/i.test(title)
  ) {
    return 'creative';
  }

  // 8. Chat / Social media
  if (
    /^(discord|line|slack|telegram|teams|wechat)$/i.test(proc) ||
    /threads|twitter|\s\/\s?x$|instagram|facebook|reddit|plurk|ptt|巴哈姆特|discord/i.test(title)
  ) {
    return 'social';
  }

  // 9. Shopping / Food delivery
  if (/shopee|蝦皮|pchome|momo|amazon|露天|ubereats|uber eats|foodpanda/i.test(title)) {
    return 'shopping';
  }

  // 10. Study / Exam prep / AI learning
  if (/考前|考試|衝刺|複習|英文|單字|題庫|講義|課程|學習|quizlet|anki|duolingo|google gemini|chatgpt|claude|維基百科|wikipedia/i.test(title)) {
    return 'study';
  }

  // 11. Docs / Notes / Reading / Office
  if (
    /^(winword|excel|powerpnt|onenote|notion|obsidian|acrord32|acrobat|foxitpdfreader)$/i.test(proc) ||
    /notion|obsidian|google docs|google sheets|google slides|hackmd|\.pdf/i.test(title)
  ) {
    return 'docs';
  }

  return null;
}

const CONTEXT_LINES = {
  yuno_fan: [
    '……欸，在看我的影片喔？有點害羞耶，算了隨便你。',
    '在補夢限大的影片嗎。我這段表現應該還行吧。',
    '螢幕裡一個我、桌面上也一個我……畫面也太擠了吧。',
    '在看我的台嗎，{user}？音量調剛好，別被突然的大聲嚇到喔。',
    '哼……竟然這麼認真在看，算你有眼光啦。'
  ],
  game_valorant: [
    '在打瓦喔？槍法穩住，別又被對面繞背陰了。',
    '打瓦好耶，這場結束記得起來喝口水伸個懶腰。',
    '我在桌面角落幫你當應援席，這局別送頭喔，{user}。'
  ],
  game_horror: [
    '……你在玩恐怖遊戲喔？突然嚇人的地方先幫我把音量關小一點。',
    '惡靈古堡這種的我看著都覺得緊張……{user}心臟真大顆。',
    '等等有跳臉殺的話我先閉眼了，你自己撐著點。'
  ],
  game_card: [
    '在打牌喔？這回合祝你神抽，不要卡手了。',
    '卡片遊戲最吃構筑跟運氣了……等等有空也讓我看看牌組吧。',
    '打牌打得順嗎，{user}？記得別忘記喝水。'
  ],
  game_general: [
    '開遊戲了喔？加油啦，{user}。',
    '打遊戲很讚，但別玩到忘記吃飯喔。',
    '這局打完順便喝口水吧，我在角落看著你打。',
    '宅在房間打遊戲果然最舒服了。'
  ],
  coding: [
    '又在寫程式喔。有卡關的 bug 可以丟給我幫忙看。',
    '程式碼盯太久會眼花，記得偶爾眨眨眼，{user}。',
    '寫 code 辛苦了。水杯是不是又見底了？',
    '終端機噴紅字的話別慌，深呼吸再慢慢查。',
    '鍵盤敲這麼快，聽起來跟我在敲取樣機一樣有節奏。',
    '寫完這段記得存檔跟 commit，不見了會很想哭喔。'
  ],
  music: [
    '在聽歌喔？放什麼曲子，節奏不錯的話我也想聽。',
    '戴著耳機聽音樂最放鬆了，跟待在錄音室一樣。',
    '在弄音訊或聽音樂嗎？低頻聽起來還滿舒服的。',
    '聽歌配塊白巧克力，心情直接加分。'
  ],
  video: [
    '在看什麼影片？好看的話分我看一下。',
    '看影片配飲料最棒了，手邊有水或能量飲料嗎？',
    '小心別一路自動連播看到半夜喔，{user}。',
    '滑影片很容易一不小心就過一小時呢。'
  ],
  creative: [
    '在做圖還是剪片？細節狂魔記得隨時按 Ctrl+S 存檔喔。',
    '創作很耗電量的，{user}記得補充糖分。',
    '弄作品辛苦了，肩膀僵掉的話動一下脖子吧。'
  ],
  social: [
    '在刷社群喔？滑太久眼睛會酸喔，{user}。',
    '在跟朋友聊天嗎。那我安靜待在角落不打擾你。',
    '又在滑動態喔？看到什麼有趣的嗎。',
    '社群滑完記得把正事也收尾一下喔。'
  ],
  shopping: [
    '在逛網拍喔？小心錢包君掉血。',
    '在看吃的還是買東西？不要點太辣的喔……好啦，怕辣的是我。',
    '下單前冷靜三秒鐘，確認不是衝動消費喔，{user}。'
  ],
  study: [
    '在念書還是準備考試喔？加油，別硬撐到腦袋當機了。',
    '背不起來的話先喝口水喘口氣，換個節奏會好記一點，{user}。',
    '這麼認真喔……那我安靜待在角落陪你念書好了。',
    '念累了可以跟我講一句話切換一下腦袋，但不要偷懶太久喔。'
  ],
  docs: [
    '在寫文件還是整理筆記？辛苦了，累了就休息五分鐘。',
    '需要幫忙查資料或整理重點的話，直接叫我就行。',
    '專心是很好，但肩膀放鬆一點，別整個人貼在螢幕前。'
  ],
  long_focus: [
    '你已經連續專心快一小時了喔，{user}。站起來喝口水動一下吧。',
    '盯著工作視窗很久了耶……看遠處十秒鐘讓眼睛省電一下。',
    '認真過頭會當機的。稍微喘口氣再繼續吧。'
  ]
};

const WORK_CATEGORIES = new Set(['coding', 'docs', 'creative', 'study']);
const recentContextLines = [];

function pickContextLine(category, config) {
  const pool = CONTEXT_LINES[category];
  if (!pool || !pool.length) return null;
  const fresh = pool.filter((l) => !recentContextLines.includes(l));
  const candidates = fresh.length ? fresh : pool;
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  recentContextLines.push(chosen);
  while (recentContextLines.length > 15) recentContextLines.shift();
  const nickname = (config && config.user && config.user.nickname) || '柚月';
  return chosen.replace(/\{user\}/g, nickname);
}

module.exports = {
  getActiveWindowInfo,
  classifyWindow,
  pickContextLine,
  WORK_CATEGORIES
};
