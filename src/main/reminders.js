const fs = require('fs');
const path = require('path');
const { Notification } = require('electron');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const REMINDERS_PATH = path.join(DATA_DIR, 'reminders.json');

let reminders = [];
const timers = new Map();
let onReminderFireCallback = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function saveReminders() {
  ensureDir();
  fs.writeFileSync(REMINDERS_PATH, JSON.stringify(reminders, null, 2), 'utf8');
}

function scheduleTimer(rem) {
  if (timers.has(rem.id)) {
    clearTimeout(timers.get(rem.id));
    timers.delete(rem.id);
  }
  const delay = rem.fireAt - Date.now();
  if (delay <= 0) {
    // Already due
    setTimeout(() => triggerReminder(rem.id), 500);
    return;
  }
  // Node setTimeout max is ~24.8 days (2147483647 ms)
  const cappedDelay = Math.min(delay, 2147483000);
  const t = setTimeout(() => {
    if (rem.fireAt - Date.now() > 1000) {
      scheduleTimer(rem);
    } else {
      triggerReminder(rem.id);
    }
  }, cappedDelay);
  timers.set(rem.id, t);
}

function triggerReminder(id) {
  const idx = reminders.findIndex((r) => r.id === id);
  if (idx === -1) return;
  const [rem] = reminders.splice(idx, 1);
  if (timers.has(id)) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  }
  saveReminders();

  try {
    if (Notification.isSupported()) {
      const n = new Notification({
        title: `⏰ ${rem.petName || '千石ユノ'} 提醒你！`,
        body: rem.message,
        silent: true
      });
      n.show();
    }
  } catch (err) {
    console.warn('[reminders] Notification failed:', err.message);
  }

  if (typeof onReminderFireCallback === 'function') {
    onReminderFireCallback(rem);
  }
}

function initReminders(onFire) {
  onReminderFireCallback = onFire;
  ensureDir();
  try {
    if (fs.existsSync(REMINDERS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(REMINDERS_PATH, 'utf8'));
      if (Array.isArray(parsed)) {
        const now = Date.now();
        // Keep future reminders or those missed by less than 10 minutes
        reminders = parsed.filter((r) => r && r.fireAt && r.fireAt > now - 10 * 60 * 1000);
        saveReminders();
        reminders.forEach(scheduleTimer);
      }
    }
  } catch (err) {
    console.error('[reminders] Load failed:', err);
    reminders = [];
  }
}

function addReminder({ delaySeconds, delayMinutes, atTime, message, petName }) {
  const now = Date.now();
  let fireAt = null;

  if (delaySeconds !== undefined && delaySeconds !== null && Number(delaySeconds) > 0) {
    fireAt = now + Math.round(Number(delaySeconds) * 1000);
  } else if (delayMinutes !== undefined && delayMinutes !== null && Number(delayMinutes) > 0) {
    fireAt = now + Math.round(Number(delayMinutes) * 60 * 1000);
  } else if (atTime) {
    const str = String(atTime).trim();
    // Support HH:MM (today or tomorrow if already passed) or ISO/date string
    const hmMatch = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (hmMatch) {
      const d = new Date();
      d.setHours(Number(hmMatch[1]), Number(hmMatch[2]), Number(hmMatch[3] || 0), 0);
      if (d.getTime() <= now) {
        d.setDate(d.getDate() + 1);
      }
      fireAt = d.getTime();
    } else {
      const parsed = Date.parse(str);
      if (!Number.isNaN(parsed)) {
        fireAt = parsed;
      }
    }
  }

  if (!fireAt || fireAt <= now) {
    return { ok: false, error: '無法解析有效的未來提醒時間，請提供 delay_minutes、delay_seconds 或未來的 at_time（例如 "16:30" 或 "2026-12-16 16:30"）。' };
  }

  const rem = {
    id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    message: String(message || '時間到囉！').trim(),
    fireAt,
    createdAt: now,
    petName: petName || 'Yuno'
  };

  reminders.push(rem);
  reminders.sort((a, b) => a.fireAt - b.fireAt);
  saveReminders();
  scheduleTimer(rem);

  const fireDateStr = new Date(rem.fireAt).toLocaleString();
  const diffSec = Math.max(1, Math.round((rem.fireAt - now) / 1000));
  const diffLabel = diffSec >= 60
    ? `${Math.floor(diffSec / 60)} 分 ${diffSec % 60 ? `${diffSec % 60} 秒` : ''}`.trim()
    : `${diffSec} 秒`;

  return {
    ok: true,
    reminder: rem,
    summary: `已設定提醒（ID: ${rem.id}）：將於 ${diffLabel} 後（${fireDateStr}）提醒「${rem.message}」`
  };
}

function listReminders() {
  const now = Date.now();
  return reminders
    .filter((r) => r.fireAt > now)
    .map((r) => {
      const leftSec = Math.max(1, Math.round((r.fireAt - now) / 1000));
      const leftStr = leftSec >= 60
        ? `${Math.floor(leftSec / 60)} 分 ${leftSec % 60} 秒`
        : `${leftSec} 秒`;
      return {
        ...r,
        fireTimeStr: new Date(r.fireAt).toLocaleString(),
        remaining: leftStr
      };
    });
}

function cancelReminder({ id, query }) {
  if (query && /^(all|全部|所有)$/i.test(String(query).trim())) {
    const count = reminders.length;
    for (const r of reminders) {
      if (timers.has(r.id)) {
        clearTimeout(timers.get(r.id));
        timers.delete(r.id);
      }
    }
    reminders = [];
    saveReminders();
    return { ok: true, summary: `已取消全部 ${count} 個提醒。` };
  }

  let idx = -1;
  if (id) {
    idx = reminders.findIndex((r) => r.id === id);
  }
  if (idx === -1 && query) {
    const q = String(query).toLowerCase();
    idx = reminders.findIndex((r) => r.message.toLowerCase().includes(q));
  }

  if (idx === -1) {
    return { ok: false, summary: '找不到符合條件的提醒。' };
  }

  const [removed] = reminders.splice(idx, 1);
  if (timers.has(removed.id)) {
    clearTimeout(timers.get(removed.id));
    timers.delete(removed.id);
  }
  saveReminders();
  return { ok: true, summary: `已取消提醒：「${removed.message}」` };
}

module.exports = {
  initReminders,
  addReminder,
  listReminders,
  cancelReminder
};
