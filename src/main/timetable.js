const fs = require('fs');
const path = require('path');
const { Notification } = require('electron');

const ROOT = path.join(__dirname, '..', '..');
const TIMETABLE_DIR = path.join(ROOT, 'timetable');
const DATA_DIR = path.join(ROOT, 'data');
const NOTIFIED_PATH = path.join(DATA_DIR, 'timetable_notified.json');

const SUPPORTED_EXTS = new Set(['.txt', '.md', '.csv', '.json']);
const LEAD_MINUTES_LIST = [60, 30, 15];

let parsedEvents = [];
let notifiedKeys = new Set();
let checkInterval = null;
let folderWatcher = null;
let reloadDebounce = null;
let onAlertCallback = null;

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function loadNotifiedKeys() {
  ensureDir(DATA_DIR);
  try {
    if (fs.existsSync(NOTIFIED_PATH)) {
      const arr = JSON.parse(fs.readFileSync(NOTIFIED_PATH, 'utf8'));
      if (Array.isArray(arr)) {
        // Keep last 400 notified keys
        notifiedKeys = new Set(arr.slice(-400));
      }
    }
  } catch (err) {
    console.warn('[timetable] Failed to load notified keys:', err.message);
    notifiedKeys = new Set();
  }
}

function saveNotifiedKeys() {
  ensureDir(DATA_DIR);
  try {
    fs.writeFileSync(NOTIFIED_PATH, JSON.stringify(Array.from(notifiedKeys).slice(-400), null, 2), 'utf8');
  } catch (err) {
    console.warn('[timetable] Failed to save notified keys:', err.message);
  }
}

function detectFileYear(filename, content) {
  // 1. Check content header (e.g. "2026 年 12 月" or "2026/12" or "2026-12")
  const headerLines = content.split(/\r?\n/).slice(0, 5).join(' ');
  const mHeader = headerLines.match(/(20\d{2})\s*[年/\-\.]/);
  if (mHeader) return Number(mHeader[1]);

  // 2. Check filename (e.g. "yuno-2026-12-stream-schedule.txt")
  const mFile = filename.match(/(20\d{2})/);
  if (mFile) return Number(mFile[1]);

  // 3. Default to current year
  return new Date().getFullYear();
}

function buildLocalDate(year, month, day, hour, minute) {
  // Support Japanese late-night broadcast hours like 24:00, 25:30
  let extraDays = 0;
  let h = hour;
  if (h >= 24) {
    extraDays = Math.floor(h / 24);
    h = h % 24;
  }
  const d = new Date(year, month - 1, day + extraDays, h, minute, 0, 0);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function parseLine(rawLine, defaultYear, sourceFile) {
  const line = String(rawLine || '').trim();
  if (!line || line.startsWith('#') || line.startsWith('//')) return null;

  let year = defaultYear;
  let month = null;
  let day = null;
  let hour = null;
  let minute = null;
  let title = '';

  // Pattern 1: Optional YYYY年 + M月D日 + optional (weekday) + HH:MM + title
  // e.g. "12 月 16 日（三）22:00 惡靈古堡 7" or "2026年12月16日 22:00 惡靈古堡 7"
  let m = line.match(
    /^(?:(20\d{2})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日?\s*(?:[（(][^）)]*[）)])?\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*(.*)$/
  );
  if (m) {
    if (m[1]) year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
    hour = Number(m[4]);
    minute = Number(m[5]);
    title = (m[6] || '').trim();
  }

  // Pattern 2: Optional YYYY/ or YYYY- + M/D or M-D + optional (weekday) + HH:MM + title
  // e.g. "2026-12-16 22:00 惡靈古堡 7" or "12/16 (三) 22:00 惡靈古堡 7"
  if (!m) {
    m = line.match(
      /^(?:(20\d{2})\s*[\/\-]\s*)?(\d{1,2})\s*[\/\-]\s*(\d{1,2})\s*(?:[（(][^）)]*[）)])?\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*(.*)$/
    );
    if (m) {
      if (m[1]) year = Number(m[1]);
      month = Number(m[2]);
      day = Number(m[3]);
      hour = Number(m[4]);
      minute = Number(m[5]);
      title = (m[6] || '').trim();
    }
  }

  if (month === null || day === null || hour === null || minute === null) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 29 || minute < 0 || minute > 59) {
    return null;
  }

  const dateObj = buildLocalDate(year, month, day, hour, minute);
  if (!dateObj) return null;

  const cleanTitle = title.replace(/^[-–—:：|\s]+/, '').trim() || '直播';
  const hh = String(dateObj.getHours()).padStart(2, '0');
  const mm = String(dateObj.getMinutes()).padStart(2, '0');
  const dateStr = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
  const timeStr = `${hh}:${mm}`;

  return {
    key: `${dateStr}_${timeStr}_${cleanTitle}`,
    startAt: dateObj.getTime(),
    dateStr,
    timeStr,
    month: dateObj.getMonth() + 1,
    day: dateObj.getDate(),
    title: cleanTitle,
    sourceFile
  };
}

function parseJsonFile(content, defaultYear, sourceFile) {
  const results = [];
  try {
    const parsed = JSON.parse(content);
    const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.events) ? parsed.events : []);
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      if (item.datetime || item.startAt) {
        const ts = typeof item.startAt === 'number' ? item.startAt : Date.parse(item.datetime);
        if (!Number.isNaN(ts)) {
          const d = new Date(ts);
          const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          const title = String(item.title || item.name || '直播').trim();
          results.push({
            key: `${dateStr}_${timeStr}_${title}`,
            startAt: d.getTime(),
            dateStr,
            timeStr,
            month: d.getMonth() + 1,
            day: d.getDate(),
            title,
            sourceFile
          });
        }
      } else if (item.date && item.time) {
        const ev = parseLine(`${item.date} ${item.time} ${item.title || ''}`, defaultYear, sourceFile);
        if (ev) results.push(ev);
      }
    }
  } catch (err) {
    console.warn(`[timetable] JSON parse error in ${sourceFile}:`, err.message);
  }
  return results;
}

function reloadTimetable() {
  if (!fs.existsSync(TIMETABLE_DIR)) {
    parsedEvents = [];
    return parsedEvents;
  }

  const seen = new Map();
  let files = [];
  try {
    files = fs.readdirSync(TIMETABLE_DIR)
      .filter((name) => SUPPORTED_EXTS.has(path.extname(name).toLowerCase()))
      .sort();
  } catch (err) {
    console.warn('[timetable] Failed to read timetable directory:', err.message);
    return parsedEvents;
  }

  for (const filename of files) {
    const fullPath = path.join(TIMETABLE_DIR, filename);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      const defaultYear = detectFileYear(filename, content);

      if (path.extname(filename).toLowerCase() === '.json') {
        for (const ev of parseJsonFile(content, defaultYear, filename)) {
          seen.set(ev.key, ev);
        }
      } else {
        for (const line of content.split(/\r?\n/)) {
          const ev = parseLine(line, defaultYear, filename);
          if (ev) seen.set(ev.key, ev);
        }
      }
    } catch (err) {
      console.warn(`[timetable] Failed to read ${filename}:`, err.message);
    }
  }

  parsedEvents = Array.from(seen.values()).sort((a, b) => a.startAt - b.startAt);
  console.log(`[timetable] Loaded ${parsedEvents.length} stream event(s) from ${files.length} file(s).`);
  return parsedEvents;
}

function getTodayDateStr(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getTodayEvents(now = new Date()) {
  const todayStr = getTodayDateStr(now);
  return parsedEvents.filter((ev) => ev.dateStr === todayStr);
}

function getUpcomingEvents(limit = 10, nowTs = Date.now()) {
  return parsedEvents.filter((ev) => ev.startAt >= nowTs - 15 * 60 * 1000).slice(0, limit);
}

function checkDueAlerts(getPetName) {
  const now = Date.now();
  const todayStr = getTodayDateStr(new Date(now));

  for (const ev of parsedEvents) {
    // Only alert on the same calendar day as the stream (or within 65 min before midnight crossover)
    if (ev.dateStr !== todayStr && (ev.startAt - now) > 65 * 60 * 1000) continue;
    if (ev.startAt <= now) continue; // Already started

    for (const leadMin of LEAD_MINUTES_LIST) {
      const alertKey = `${ev.key}__${leadMin}m`;
      if (notifiedKeys.has(alertKey)) continue;

      const triggerAt = ev.startAt - leadMin * 60 * 1000;
      // Fire if we are at or past triggerAt, and within a 4-minute grace window (so we don't fire 1h alert 5 min before start!)
      const diffFromTrigger = now - triggerAt;
      if (diffFromTrigger >= 0 && diffFromTrigger <= 4 * 60 * 1000) {
        notifiedKeys.add(alertKey);
        saveNotifiedKeys();

        const leadLabel = leadMin === 60 ? '1 小時後' : `${leadMin} 分鐘後`;
        const petName = typeof getPetName === 'function' ? getPetName() : '千石ユノ';
        const message = leadMin === 60
          ? `📺 直播提醒（1 小時後開播）\n今天 ${ev.timeStr}「${ev.title}」，先把手邊的事收尾吧。`
          : leadMin === 30
            ? `📺 直播快開始了（30 分鐘後）\n${ev.timeStr}「${ev.title}」，快準備好飲料跟點心喔。`
            : `📺 倒數 15 分鐘開播！\n${ev.timeStr}「${ev.title}」馬上就要開始了，快切畫面過去待機吧。`;

        try {
          if (Notification.isSupported()) {
            const n = new Notification({
              title: `📺 ${petName} 直播提醒（${leadLabel}）`,
              body: `${ev.timeStr} ${ev.title}`,
              silent: true
            });
            n.show();
          }
        } catch (err) {
          console.warn('[timetable] Notification error:', err.message);
        }

        if (typeof onAlertCallback === 'function') {
          onAlertCallback({ event: ev, leadMinutes: leadMin, message });
        }
      }
    }
  }
}

function initTimetable({ onAlert, getPetName }) {
  onAlertCallback = onAlert;
  loadNotifiedKeys();
  reloadTimetable();

  // Check every 15 seconds for 1h / 30m triggers (super lightweight & immune to sleep/clock drift!)
  if (checkInterval) clearInterval(checkInterval);
  checkInterval = setInterval(() => checkDueAlerts(getPetName), 15000);
  // Run initial check shortly after startup
  setTimeout(() => checkDueAlerts(getPetName), 2500);

  // Watch timetable folder live so newly added/edited schedule files take effect automatically
  if (folderWatcher) {
    try { folderWatcher.close(); } catch (_) {}
    folderWatcher = null;
  }
  if (fs.existsSync(TIMETABLE_DIR)) {
    try {
      folderWatcher = fs.watch(TIMETABLE_DIR, () => {
        if (reloadDebounce) clearTimeout(reloadDebounce);
        reloadDebounce = setTimeout(() => {
          reloadTimetable();
          checkDueAlerts(getPetName);
        }, 500);
      });
    } catch (err) {
      console.warn('[timetable] fs.watch unavailable:', err.message);
    }
  }
}

function stopTimetable() {
  if (checkInterval) {
    clearInterval(checkInterval);
    checkInterval = null;
  }
  if (reloadDebounce) {
    clearTimeout(reloadDebounce);
    reloadDebounce = null;
  }
  if (folderWatcher) {
    try { folderWatcher.close(); } catch (_) {}
    folderWatcher = null;
  }
}

function formatScheduleSummary(limit = 6) {
  const now = new Date();
  const today = getTodayEvents(now);
  const upcoming = getUpcomingEvents(limit, now.getTime());

  if (!upcoming.length) {
    return '目前 timetable 資料夾裡沒有未來的直播排程喔。';
  }

  const lines = [];
  if (today.length) {
    lines.push('【今天的直播】');
    for (const ev of today) {
      const status = ev.startAt <= now.getTime() ? '（已開播／已過）' : '';
      lines.push(`• ${ev.timeStr} ${ev.title}${status}`);
    }
  }

  const futureOther = upcoming.filter((ev) => ev.dateStr !== getTodayDateStr(now)).slice(0, 5);
  if (futureOther.length) {
    if (lines.length) lines.push('');
    lines.push('【接下來幾場】');
    for (const ev of futureOther) {
      lines.push(`• ${ev.month}/${ev.day} ${ev.timeStr} ${ev.title}`);
    }
  }

  return lines.join('\n');
}

module.exports = {
  TIMETABLE_DIR,
  initTimetable,
  stopTimetable,
  reloadTimetable,
  getTodayEvents,
  getUpcomingEvents,
  formatScheduleSummary
};
