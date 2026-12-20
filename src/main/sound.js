const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const SOUND_ROOT = path.join(__dirname, '..', '..', 'sound');
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.webm', '.m4a']);

const lastPlayedByCategory = new Map();

function listCategoryFiles(category) {
  const dir = path.join(SOUND_ROOT, category);
  if (!fs.existsSync(dir)) return [];
  try {
    return fs.readdirSync(dir)
      .filter((name) => AUDIO_EXTS.has(path.extname(name).toLowerCase()))
      .map((name) => path.join(dir, name));
  } catch (err) {
    console.warn(`[sound] Failed to scan ${dir}:`, err.message);
    return [];
  }
}

function pickRandomFile(category) {
  const files = listCategoryFiles(category);
  if (!files.length) return null;
  if (files.length === 1) return files[0];
  const prev = lastPlayedByCategory.get(category);
  const candidates = files.filter((f) => f !== prev);
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  lastPlayedByCategory.set(category, chosen);
  return chosen;
}

/**
 * Resolve the exact hourly time-signal audio file for hour 0..23
 * (matches filenames like yuno_時報_0時.wav, yuno_時報_19時_re.wav, etc.)
 */
function pickClockFileForHour(hour) {
  const h = ((Number(hour) % 24) + 24) % 24;
  const files = listCategoryFiles('clock');
  if (!files.length) return null;

  // Match exact hour number followed by 時 (avoid matching 1時 against 11時 or 21時!)
  const exactRegex = new RegExp(`(^|[^0-9])${h}時`, 'i');
  const exact = files.find((f) => exactRegex.test(path.basename(f)));
  if (exact) return exact;

  // Fallback: match standalone number
  const numRegex = new RegExp(`(^|[^0-9])${h}([^0-9]|$)`);
  const fallback = files.find((f) => numRegex.test(path.basename(f)));
  return fallback || files[0];
}

function isLowBatteryText(text) {
  if (!text) return false;
  return /低電量|電量|省電|低功耗|充電|沒電|強制休眠|休眠模式|battery/i.test(String(text));
}

function resolveSoundPayload(category, options = {}) {
  let filePath = null;
  if (category === 'clock') {
    const hour = options.hour !== undefined ? options.hour : new Date().getHours();
    filePath = pickClockFileForHour(hour);
  } else {
    filePath = pickRandomFile(category);
  }
  if (!filePath) return null;

  const config = options.config || {};
  const soundCfg = config.sound || {};
  if (soundCfg.enabled === false && !options.force) return null;

  let volume = soundCfg.volume !== undefined ? Number(soundCfg.volume) : 0.8;
  volume = Math.min(Math.max(volume, 0), 1);

  // Respect late-night quieter volume (00:00-05:59) unless manually testing or alarm
  const hourNow = new Date().getHours();
  if (soundCfg.quietLateNight !== false && !options.force && category !== 'alarm' && hourNow >= 0 && hourNow < 6) {
    volume = Math.max(0.15, volume * 0.5);
  }

  return {
    category,
    url: pathToFileURL(filePath).href,
    filename: path.basename(filePath),
    volume,
    priority: {
      alarm: 5,
      clock: 4,
      error: 3,
      wake: 3,
      low_battery: 2,
      notice: 1
    }[category] || 1
  };
}

function getHourlyBubbleText(hour, config) {
  const nickname = (config && config.user && config.user.nickname) || '柚月';
  const hh = String(hour).padStart(2, '0');
  if (hour === 0) return `🕐 00:00 了。新的一天，${nickname}差不多該睡了吧。`;
  if (hour >= 1 && hour <= 5) return `🕐 已經 ${hh}:00 了喔……深夜安靜一點。`;
  if (hour >= 6 && hour <= 10) return `🕐 ${hh}:00。早上的電量還是好低……`;
  if (hour === 12) return `🕐 12:00 了，${nickname}記得吃午餐。`;
  if (hour === 18) return `🕐 18:00。天快黑了，我的本體要開機了。`;
  if (hour === 23) return `🕐 23:00 了，別太晚睡喔。`;
  return `🕐 現在 ${hh}:00 整。`;
}

module.exports = {
  SOUND_ROOT,
  listCategoryFiles,
  pickRandomFile,
  pickClockFileForHour,
  isLowBatteryText,
  resolveSoundPayload,
  getHourlyBubbleText
};
