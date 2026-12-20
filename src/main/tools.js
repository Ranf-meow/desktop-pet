const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { clipboard, shell, desktopCapturer, screen } = require('electron');
const { addReminder, listReminders, cancelReminder } = require('./reminders');
const { reloadTimetable, getTodayEvents, getUpcomingEvents } = require('./timetable');

const SCREENSHOT_DIR = path.join(__dirname, '..', '..', 'data', 'screenshots');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function resolvePath(inputPath, defaultWorkDir) {
  if (!inputPath) return defaultWorkDir || os.homedir();
  let p = String(inputPath).trim();
  if (p.startsWith('~')) {
    p = path.join(os.homedir(), p.slice(1));
  }
  if (!path.isAbsolute(p)) {
    p = path.resolve(defaultWorkDir || os.homedir(), p);
  }
  return p;
}

function truncateText(text, maxChars = 12000) {
  if (typeof text !== 'string') return '';
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + `\n... [已截斷，共 ${text.length} 字元]`;
}

function runPowerShell(script, options = {}) {
  const { cwd = os.homedir(), timeoutMs = 30000, signal } = options;
  return new Promise((resolve) => {
    const encoded = Buffer.from(
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8;\n${script}`,
      'utf16le'
    ).toString('base64');

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        cwd: fs.existsSync(cwd) ? cwd : os.homedir(),
        windowsHide: true
      }
    );

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch (_) {}
    }, timeoutMs);

    const onAbort = () => {
      aborted = true;
      try {
        child.kill('SIGKILL');
      } catch (_) {}
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 60000) stdout = stdout.slice(0, 60000);
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 30000) stderr = stderr.slice(0, 30000);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({
        exitCode: code,
        timedOut,
        aborted,
        stdout: truncateText(stdout.trim(), 12000),
        stderr: truncateText(stderr.trim(), 6000)
      });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({
        exitCode: -1,
        timedOut: false,
        aborted: false,
        stdout: '',
        stderr: String(err.message || err)
      });
    });
  });
}

// Win32 GUI automation helper using PowerShell (zero external dependencies, always works on Windows!)
const WIN32_MOUSE_TYPE = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class YunoWin32 {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  public const uint LEFTDOWN = 0x0002;
  public const uint LEFTUP = 0x0004;
  public const uint RIGHTDOWN = 0x0008;
  public const uint RIGHTUP = 0x0010;
  public const uint MIDDLEDOWN = 0x0020;
  public const uint MIDDLEUP = 0x0040;
  public const uint WHEEL = 0x0800;
  public const uint KEYUP = 0x0002;
}
"@
`;

const VK_MAP = {
  ctrl: 0x11, control: 0x11,
  alt: 0x12, menu: 0x12,
  shift: 0x10,
  win: 0x5B, lwin: 0x5B, meta: 0x5B, super: 0x5B,
  enter: 0x0D, return: 0x0D,
  tab: 0x09,
  esc: 0x1B, escape: 0x1B,
  space: 0x20,
  backspace: 0x08, bs: 0x08,
  delete: 0x2E, del: 0x2E,
  insert: 0x2D, ins: 0x2D,
  home: 0x24, end: 0x23,
  pageup: 0x21, pgup: 0x21,
  pagedown: 0x22, pgdn: 0x22,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  prtsc: 0x2C, printscreen: 0x2C,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75,
  f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B,
  volumemute: 0xAD, volumedown: 0xAE, volumeup: 0xAF,
  playpause: 0xB3, nexttrack: 0xB0, prevtrack: 0xB1
};

function keyToVk(keyName) {
  const k = String(keyName).trim().toLowerCase();
  if (VK_MAP[k] !== undefined) return VK_MAP[k];
  if (k.length === 1) {
    const code = k.toUpperCase().charCodeAt(0);
    if ((code >= 65 && code <= 90) || (code >= 48 && code <= 57)) {
      return code;
    }
  }
  return null;
}

const TOOL_DEFINITIONS = [
  {
    name: 'set_reminder',
    risk: 'safe',
    category: 'simple',
    description: '設定一個倒數計時或指定時間的桌面提醒（例如「5分鐘後提醒我喝水」、「30秒後叫我」、「16:30提醒我開會」）。時間到時桌寵會跳出來並發送系統通知提醒使用者。',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: '提醒內容（例如：喝水、開會、休息一下）' },
        delay_minutes: { type: 'number', description: '選填：幾分鐘後提醒（支援小數，如 0.5 代表 30 秒）' },
        delay_seconds: { type: 'number', description: '選填：幾秒後提醒' },
        at_time: { type: 'string', description: '選填：指定時間，例如 "16:30" 或 "2026-12-16 16:30"' }
      },
      required: ['message']
    }
  },
  {
    name: 'list_reminders',
    risk: 'safe',
    category: 'simple',
    description: '查看目前所有尚未到期的桌面提醒清單。',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'cancel_reminder',
    risk: 'safe',
    category: 'simple',
    description: '取消指定的提醒，或輸入 query="all" 取消全部提醒。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '選填：提醒 ID' },
        query: { type: 'string', description: '選填：提醒內容關鍵字，或 "all" 取消全部' }
      }
    }
  },
  {
    name: 'get_current_time',
    risk: 'safe',
    category: 'simple',
    description: '取得目前精確的本機日期、星期與時間。',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'get_stream_schedule',
    risk: 'safe',
    category: 'simple',
    description: '讀取 timetable 資料夾內的直播時間表，查詢今天與接下來幾場直播的日期、時間與主題（系統也會自動在當天開播前 1 小時、30 分鐘與 15 分鐘提醒使用者）。',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: '選填：最多回傳幾場近期直播（預設 12）' }
      }
    }
  },
  {
    name: 'run_command',
    risk: 'high',
    category: 'shell',
    description: '在 Windows 上執行 PowerShell 指令並取得輸出結果（可用於管理檔案、安裝套件、執行腳本、查詢系統、自動化任何任務）。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要執行的 PowerShell 指令字串' },
        cwd: { type: 'string', description: '選填：工作目錄路徑' },
        timeout_seconds: { type: 'number', description: '選填：逾時秒數（預設 30，最多 120）' }
      },
      required: ['command']
    }
  },
  {
    name: 'read_file',
    risk: 'safe',
    category: 'file_read',
    description: '讀取電腦上的文字檔案內容。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '檔案路徑（絕對路徑或相對於預設工作目錄）' },
        start_line: { type: 'number', description: '選填：起始行號（從 1 開始）' },
        end_line: { type: 'number', description: '選填：結束行號（含）' }
      },
      required: ['path']
    }
  },
  {
    name: 'write_file',
    risk: 'medium',
    category: 'file_write',
    description: '建立新檔案或覆寫現有檔案內容（自動建立父資料夾）。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目標檔案路徑' },
        content: { type: 'string', description: '要寫入的完整文字內容' }
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'edit_file',
    risk: 'medium',
    category: 'file_write',
    description: '取代檔案中的指定文字片段（精準局部修改）。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '檔案路徑' },
        target: { type: 'string', description: '檔案中原本的精確文字' },
        replacement: { type: 'string', description: '要替換成的新文字' }
      },
      required: ['path', 'target', 'replacement']
    }
  },
  {
    name: 'list_directory',
    risk: 'safe',
    category: 'file_read',
    description: '列出指定資料夾內的檔案與子資料夾。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '資料夾路徑（支援 ~ 代表使用者家目錄）' }
      },
      required: ['path']
    }
  },
  {
    name: 'search_files',
    risk: 'safe',
    category: 'file_read',
    description: '在資料夾內遞迴搜尋檔名或檔案內的文字內容。',
    parameters: {
      type: 'object',
      properties: {
        directory: { type: 'string', description: '搜尋根目錄' },
        name_pattern: { type: 'string', description: '選填：檔名關鍵字（不分大小寫）' },
        text_query: { type: 'string', description: '選填：檔案內容關鍵字（不分大小寫）' },
        max_results: { type: 'number', description: '選填：最多回傳筆數（預設 30）' }
      },
      required: ['directory']
    }
  },
  {
    name: 'open_app_or_url',
    risk: 'medium',
    category: 'shell',
    description: '開啟網站網址 (URL)、本機檔案、資料夾，或啟動 Windows 應用程式（例如 notepad、calc、chrome、code、spotify）。',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'URL（http/https）、檔案/資料夾路徑，或程式名稱/執行檔路徑' },
        args: { type: 'string', description: '選填：傳給程式的啟動參數' }
      },
      required: ['target']
    }
  },
  {
    name: 'take_screenshot',
    risk: 'safe',
    category: 'vision',
    description: '擷取目前電腦主螢幕的畫面截圖並回傳給你檢視，同時回傳螢幕解析度（供後續 GUI 滑鼠點擊座標參考）。',
    parameters: {
      type: 'object',
      properties: {
        display_index: { type: 'number', description: '選填：螢幕編號（0 為主螢幕，預設 0）' }
      }
    }
  },
  {
    name: 'gui_mouse_click',
    risk: 'high',
    category: 'gui',
    description: '移動滑鼠游標到螢幕絕對座標 (x, y) 並點擊（座標基準為螢幕實體解析度，請先用 take_screenshot 確認畫面與座標）。',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: '螢幕 X 座標（像素）' },
        y: { type: 'number', description: '螢幕 Y 座標（像素）' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: '按鍵類型（預設 left）' },
        clicks: { type: 'number', description: '點擊次數（1 為單擊，2 為雙擊，預設 1）' }
      },
      required: ['x', 'y']
    }
  },
  {
    name: 'gui_mouse_move',
    risk: 'high',
    category: 'gui',
    description: '移動滑鼠游標到 (x, y)，或按住左鍵拖曳到目標座標。',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: '目標 X 座標' },
        y: { type: 'number', description: '目標 Y 座標' },
        drag_from_x: { type: 'number', description: '選填：若要拖曳，起始 X 座標' },
        drag_from_y: { type: 'number', description: '選填：若要拖曳，起始 Y 座標' }
      },
      required: ['x', 'y']
    }
  },
  {
    name: 'gui_type_text',
    risk: 'high',
    category: 'gui',
    description: '在目前焦點視窗輸入文字（支援中文與 Unicode，透過剪貼簿安全貼上並可選擇按下 Enter）。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要輸入的文字內容' },
        press_enter: { type: 'boolean', description: '選填：輸入完後是否按 Enter（預設 false）' }
      },
      required: ['text']
    }
  },
  {
    name: 'gui_press_hotkey',
    risk: 'high',
    category: 'gui',
    description: '按下鍵盤按鍵或組合快捷鍵，例如 "ctrl+c"、"ctrl+v"、"alt+tab"、"win+d"、"enter"、"escape"、"ctrl+shift+s"。',
    parameters: {
      type: 'object',
      properties: {
        keys: { type: 'string', description: '按鍵組合，用 + 分隔（例如 ctrl+c、alt+f4、enter）' }
      },
      required: ['keys']
    }
  },
  {
    name: 'gui_scroll',
    risk: 'high',
    category: 'gui',
    description: '在指定座標（或目前滑鼠位置）滾動滑鼠滾輪。正數向上滾，負數向下滾。',
    parameters: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: '滾動格數（正數向上，負數向下，例如 -5 代表往下滾 5 格）' },
        x: { type: 'number', description: '選填：先移到此 X 座標再滾動' },
        y: { type: 'number', description: '選填：先移到此 Y 座標再滾動' }
      },
      required: ['amount']
    }
  },
  {
    name: 'list_windows',
    risk: 'safe',
    category: 'vision',
    description: '列出目前桌面所有開啟中的應用程式視窗（視窗標題、程式名稱與 PID）。',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'focus_window',
    risk: 'medium',
    category: 'gui',
    description: '將標題或程式名稱包含關鍵字的視窗切換到最前面（取得焦點）。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '視窗標題或程式名稱關鍵字（不分大小寫）' }
      },
      required: ['query']
    }
  },
  {
    name: 'get_system_info',
    risk: 'safe',
    category: 'vision',
    description: '取得電腦系統資訊（作業系統、CPU/記憶體、螢幕解析度、桌面路徑、目前時間）。',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'clipboard_read',
    risk: 'safe',
    category: 'vision',
    description: '讀取目前 Windows 剪貼簿中的文字內容。',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'clipboard_write',
    risk: 'medium',
    category: 'file_write',
    description: '將指定文字寫入 Windows 剪貼簿。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要複製到剪貼簿的文字' }
      },
      required: ['text']
    }
  }
];

function getEnabledTools(config) {
  const ctrl = (config && config.control) || {};
  return TOOL_DEFINITIONS.filter((tool) => {
    if (tool.category === 'shell' && ctrl.enableShell === false) return false;
    if (tool.category === 'file_write' && ctrl.enableFileWrite === false) return false;
    if (tool.category === 'gui' && ctrl.enableGuiControl === false) return false;
    return true;
  });
}

function getToolDefinition(name) {
  return TOOL_DEFINITIONS.find((t) => t.name === name) || null;
}

function needsApproval(toolName, config) {
  const mode = (config && config.control && config.control.safetyMode) || 'confirm_risky';
  if (mode === 'auto') return false;
  if (mode === 'confirm_all') return true;
  const def = getToolDefinition(toolName);
  if (!def) return true;
  return def.risk !== 'safe';
}

async function captureScreenshotData(displayIndex = 0) {
  const displays = screen.getAllDisplays();
  const display = displays[displayIndex] || screen.getPrimaryDisplay();
  const scaleFactor = display.scaleFactor || 1;
  const physWidth = Math.round(display.size.width * scaleFactor);
  const physHeight = Math.round(display.size.height * scaleFactor);

  // Capture at manageable vision resolution (max width 1280) while preserving exact aspect ratio
  const maxW = 1280;
  const thumbW = Math.min(physWidth, maxW);
  const thumbH = Math.round((physHeight / physWidth) * thumbW);

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: thumbW, height: thumbH }
  });

  if (!sources || sources.length === 0) {
    throw new Error('無法取得螢幕截圖來源');
  }

  const chosen = sources[displayIndex] || sources[0];
  const jpegBuffer = chosen.thumbnail.toJPEG(80);
  const base64 = jpegBuffer.toString('base64');

  ensureDir(SCREENSHOT_DIR);
  const filename = `screen_${Date.now()}.jpg`;
  const savedPath = path.join(SCREENSHOT_DIR, filename);
  fs.writeFileSync(savedPath, jpegBuffer);

  // Keep screenshot directory tidy (max 20 latest)
  try {
    const files = fs.readdirSync(SCREENSHOT_DIR)
      .filter((f) => f.endsWith('.jpg'))
      .sort();
    while (files.length > 20) {
      const old = files.shift();
      fs.unlinkSync(path.join(SCREENSHOT_DIR, old));
    }
  } catch (_) {}

  return {
    savedPath,
    base64,
    mimeType: 'image/jpeg',
    logicalWidth: display.size.width,
    logicalHeight: display.size.height,
    physicalWidth: physWidth,
    physicalHeight: physHeight,
    scaleFactor,
    imageWidth: thumbW,
    imageHeight: thumbH
  };
}

async function executeTool(name, args = {}, context = {}) {
  const { config, signal } = context;
  const defaultWorkDir = (config && config.control && config.control.defaultWorkDir) || os.homedir();

  switch (name) {
    case 'set_reminder': {
      const petName = (config && config.persona && config.persona.petName) || 'Yuno';
      const res = addReminder({
        delaySeconds: args.delay_seconds,
        delayMinutes: args.delay_minutes,
        atTime: args.at_time,
        message: args.message,
        petName
      });
      return res.ok ? { ok: true, text: res.summary } : { ok: false, text: res.error };
    }

    case 'list_reminders': {
      const list = listReminders();
      if (!list.length) return { ok: true, text: '目前沒有任何待執行的提醒。' };
      const lines = list.map((r, i) => `${i + 1}. [${r.id}] ${r.fireTimeStr}（剩餘 ${r.remaining}）— ${r.message}`);
      return { ok: true, text: `目前共有 ${list.length} 個提醒：\n${lines.join('\n')}` };
    }

    case 'cancel_reminder': {
      const res = cancelReminder({ id: args.id, query: args.query });
      return { ok: res.ok, text: res.summary };
    }

    case 'get_current_time': {
      const now = new Date();
      const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
      return {
        ok: true,
        text: `${now.toLocaleString()}（${weekdays[now.getDay()]}）`
      };
    }

    case 'get_stream_schedule': {
      reloadTimetable();
      const limit = Math.min(Math.max(Number(args.limit) || 12, 1), 40);
      const today = getTodayEvents();
      const upcoming = getUpcomingEvents(limit);
      const lines = [];
      if (today.length) {
        lines.push('【今日直播】');
        for (const ev of today) {
          lines.push(`- ${ev.dateStr} ${ev.timeStr} ${ev.title}`);
        }
      } else {
        lines.push('【今日直播】今天沒有排定直播。');
      }
      if (upcoming.length) {
        lines.push('\n【近期直播排程】');
        for (const ev of upcoming) {
          lines.push(`- ${ev.dateStr} ${ev.timeStr} ${ev.title}（開播前 1 小時、30 分鐘與 15 分鐘會自動提醒）`);
        }
      } else {
        lines.push('\n目前 timetable 資料夾內沒有未來的直播排程。');
      }
      return { ok: true, text: lines.join('\n') };
    }

    case 'run_command': {
      const command = String(args.command || '');
      if (!command.trim()) return { ok: false, text: '錯誤：command 不能為空' };
      const cwd = resolvePath(args.cwd, defaultWorkDir);
      const timeoutSec = Math.min(Math.max(Number(args.timeout_seconds) || 30, 3), 120);
      const res = await runPowerShell(command, { cwd, timeoutMs: timeoutSec * 1000, signal });
      const parts = [];
      if (res.timedOut) parts.push(`[逾時：超過 ${timeoutSec} 秒已強制中止]`);
      if (res.aborted) parts.push('[已由使用者中止]');
      parts.push(`ExitCode: ${res.exitCode}`);
      if (res.stdout) parts.push(`STDOUT:\n${res.stdout}`);
      if (res.stderr) parts.push(`STDERR:\n${res.stderr}`);
      if (!res.stdout && !res.stderr) parts.push('(無輸出)');
      return { ok: res.exitCode === 0 && !res.timedOut && !res.aborted, text: parts.join('\n\n') };
    }

    case 'read_file': {
      const targetPath = resolvePath(args.path, defaultWorkDir);
      if (!fs.existsSync(targetPath)) {
        return { ok: false, text: `找不到檔案：${targetPath}` };
      }
      const stat = fs.statSync(targetPath);
      if (stat.isDirectory()) {
        return { ok: false, text: `這是一個資料夾，請改用 list_directory：${targetPath}` };
      }
      const content = fs.readFileSync(targetPath, 'utf8');
      const lines = content.split(/\r?\n/);
      const start = Math.max(1, Number(args.start_line) || 1);
      const end = Math.min(lines.length, Number(args.end_line) || Math.min(lines.length, start + 399));
      const slice = lines.slice(start - 1, end).map((l, i) => `${start + i}: ${l}`).join('\n');
      return {
        ok: true,
        text: `檔案：${targetPath}（共 ${lines.length} 行，顯示第 ${start}-${end} 行）\n\n${truncateText(slice, 12000)}`
      };
    }

    case 'write_file': {
      const targetPath = resolvePath(args.path, defaultWorkDir);
      ensureDir(path.dirname(targetPath));
      const content = String(args.content ?? '');
      fs.writeFileSync(targetPath, content, 'utf8');
      return { ok: true, text: `已成功寫入檔案：${targetPath}（${Buffer.byteLength(content, 'utf8')} bytes）` };
    }

    case 'edit_file': {
      const targetPath = resolvePath(args.path, defaultWorkDir);
      if (!fs.existsSync(targetPath)) {
        return { ok: false, text: `找不到檔案：${targetPath}` };
      }
      const original = fs.readFileSync(targetPath, 'utf8');
      const target = String(args.target ?? '');
      const replacement = String(args.replacement ?? '');
      if (!target || !original.includes(target)) {
        return { ok: false, text: `在檔案 ${targetPath} 中找不到相符的目標文字。` };
      }
      const updated = original.split(target).join(replacement);
      fs.writeFileSync(targetPath, updated, 'utf8');
      return { ok: true, text: `已成功修改檔案：${targetPath}` };
    }

    case 'list_directory': {
      const dirPath = resolvePath(args.path, defaultWorkDir);
      if (!fs.existsSync(dirPath)) {
        return { ok: false, text: `找不到資料夾：${dirPath}` };
      }
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      const items = entries.slice(0, 120).map((entry) => {
        const full = path.join(dirPath, entry.name);
        let sizeStr = '';
        try {
          const st = fs.statSync(full);
          if (!entry.isDirectory()) {
            sizeStr = st.size > 1048576
              ? `${(st.size / 1048576).toFixed(1)} MB`
              : st.size > 1024
                ? `${(st.size / 1024).toFixed(1)} KB`
                : `${st.size} B`;
          }
        } catch (_) {}
        return `${entry.isDirectory() ? '[DIR] ' : '[FILE]'} ${entry.name}${sizeStr ? ` (${sizeStr})` : ''}`;
      });
      const more = entries.length > 120 ? `\n...（還有 ${entries.length - 120} 個項目）` : '';
      return { ok: true, text: `資料夾：${dirPath}（共 ${entries.length} 項）\n${items.join('\n')}${more}` };
    }

    case 'search_files': {
      const rootDir = resolvePath(args.directory, defaultWorkDir);
      if (!fs.existsSync(rootDir)) {
        return { ok: false, text: `找不到資料夾：${rootDir}` };
      }
      const namePattern = args.name_pattern ? String(args.name_pattern).toLowerCase() : null;
      const textQuery = args.text_query ? String(args.text_query).toLowerCase() : null;
      const maxResults = Math.min(Math.max(Number(args.max_results) || 30, 1), 100);
      const ignoreDirs = new Set(['node_modules', '.git', 'dist', 'build', '__pycache__', '$RECYCLE.BIN', 'System Volume Information']);
      const matches = [];

      function walk(dir, depth = 0) {
        if (depth > 6 || matches.length >= maxResults) return;
        let entries;
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (_) {
          return;
        }
        for (const entry of entries) {
          if (matches.length >= maxResults) break;
          if (entry.isDirectory()) {
            if (!ignoreDirs.has(entry.name)) {
              walk(path.join(dir, entry.name), depth + 1);
            }
            continue;
          }
          const full = path.join(dir, entry.name);
          const nameOk = !namePattern || entry.name.toLowerCase().includes(namePattern);
          if (!nameOk) continue;

          if (textQuery) {
            try {
              const st = fs.statSync(full);
              if (st.size > 512 * 1024) continue;
              const content = fs.readFileSync(full, 'utf8');
              const idx = content.toLowerCase().indexOf(textQuery);
              if (idx !== -1) {
                const lineNum = content.slice(0, idx).split(/\r?\n/).length;
                const snippet = content.slice(Math.max(0, idx - 40), idx + 80).replace(/\r?\n/g, ' ');
                matches.push(`${full}:${lineNum}  ...${snippet}...`);
              }
            } catch (_) {}
          } else {
            matches.push(full);
          }
        }
      }

      walk(rootDir);
      return {
        ok: true,
        text: matches.length
          ? `找到 ${matches.length} 筆結果：\n${matches.join('\n')}`
          : `在 ${rootDir} 中沒有找到符合條件的檔案。`
      };
    }

    case 'open_app_or_url': {
      const target = String(args.target || '').trim();
      if (!target) return { ok: false, text: '錯誤：target 不能為空' };
      if (/^https?:\/\//i.test(target)) {
        await shell.openExternal(target);
        return { ok: true, text: `已在預設瀏覽器開啟網址：${target}` };
      }
      const resolved = resolvePath(target, defaultWorkDir);
      if (fs.existsSync(resolved)) {
        const errMsg = await shell.openPath(resolved);
        if (errMsg) return { ok: false, text: `開啟失敗：${errMsg}` };
        return { ok: true, text: `已開啟：${resolved}` };
      }
      // Otherwise launch via PowerShell Start-Process (e.g. notepad, calc, chrome, code)
      const escapedTarget = target.replace(/'/g, "''");
      const escapedArgs = args.args ? String(args.args).replace(/'/g, "''") : '';
      const cmd = escapedArgs
        ? `Start-Process -FilePath '${escapedTarget}' -ArgumentList '${escapedArgs}'`
        : `Start-Process -FilePath '${escapedTarget}'`;
      const res = await runPowerShell(cmd, { timeoutMs: 10000, signal });
      if (res.exitCode === 0) {
        return { ok: true, text: `已啟動程式：${target}` };
      }
      return { ok: false, text: `無法啟動 ${target}：${res.stderr || '找不到該程式或路徑'}` };
    }

    case 'take_screenshot': {
      const idx = Number(args.display_index) || 0;
      const cap = await captureScreenshotData(idx);
      return {
        ok: true,
        text: `已擷取螢幕截圖！\n實體解析度：${cap.physicalWidth}x${cap.physicalHeight}（邏輯解析度：${cap.logicalWidth}x${cap.logicalHeight}，縮放比：${cap.scaleFactor}）\n若需使用 gui_mouse_click，請使用實體像素座標範圍 X: 0~${cap.physicalWidth - 1}, Y: 0~${cap.physicalHeight - 1}。\n檔案已儲存至：${cap.savedPath}`,
        image: {
          base64: cap.base64,
          mimeType: cap.mimeType,
          path: cap.savedPath
        }
      };
    }

    case 'gui_mouse_click': {
      const x = Math.round(Number(args.x));
      const y = Math.round(Number(args.y));
      if (Number.isNaN(x) || Number.isNaN(y)) return { ok: false, text: '座標 x, y 無效' };
      const button = (args.button || 'left').toLowerCase();
      const clicks = Math.min(Math.max(Number(args.clicks) || 1, 1), 3);
      const downFlag = button === 'right' ? 'RIGHTDOWN' : button === 'middle' ? 'MIDDLEDOWN' : 'LEFTDOWN';
      const upFlag = button === 'right' ? 'RIGHTUP' : button === 'middle' ? 'MIDDLEUP' : 'LEFTUP';

      const script = `
${WIN32_MOUSE_TYPE}
[YunoWin32]::SetCursorPos(${x}, ${y}) | Out-Null
Start-Sleep -Milliseconds 60
for ($i = 0; $i -lt ${clicks}; $i++) {
  [YunoWin32]::mouse_event([YunoWin32]::${downFlag}, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [YunoWin32]::mouse_event([YunoWin32]::${upFlag}, 0, 0, 0, [UIntPtr]::Zero)
  if ($i -lt ${clicks - 1}) { Start-Sleep -Milliseconds 70 }
}
`;
      const res = await runPowerShell(script, { timeoutMs: 10000, signal });
      return res.exitCode === 0
        ? { ok: true, text: `已於座標 (${x}, ${y}) 執行滑鼠 ${button} 鍵點擊 ${clicks} 次` }
        : { ok: false, text: `點擊失敗：${res.stderr}` };
    }

    case 'gui_mouse_move': {
      const x = Math.round(Number(args.x));
      const y = Math.round(Number(args.y));
      if (Number.isNaN(x) || Number.isNaN(y)) return { ok: false, text: '座標無效' };
      const isDrag = args.drag_from_x !== undefined && args.drag_from_y !== undefined;
      const script = isDrag
        ? `
${WIN32_MOUSE_TYPE}
[YunoWin32]::SetCursorPos(${Math.round(args.drag_from_x)}, ${Math.round(args.drag_from_y)}) | Out-Null
Start-Sleep -Milliseconds 50
[YunoWin32]::mouse_event([YunoWin32]::LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 80
[YunoWin32]::SetCursorPos(${x}, ${y}) | Out-Null
Start-Sleep -Milliseconds 80
[YunoWin32]::mouse_event([YunoWin32]::LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
`
        : `
${WIN32_MOUSE_TYPE}
[YunoWin32]::SetCursorPos(${x}, ${y}) | Out-Null
`;
      const res = await runPowerShell(script, { timeoutMs: 10000, signal });
      return res.exitCode === 0
        ? { ok: true, text: isDrag ? `已從 (${args.drag_from_x}, ${args.drag_from_y}) 拖曳至 (${x}, ${y})` : `已移動滑鼠至 (${x}, ${y})` }
        : { ok: false, text: `滑鼠移動失敗：${res.stderr}` };
    }

    case 'gui_type_text': {
      const text = String(args.text ?? '');
      const pressEnter = Boolean(args.press_enter);
      // Save previous clipboard, put text into clipboard, press Ctrl+V, restore clipboard
      const prevClip = clipboard.readText();
      clipboard.writeText(text);
      const script = `
${WIN32_MOUSE_TYPE}
Start-Sleep -Milliseconds 60
[YunoWin32]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)
[YunoWin32]::keybd_event(0x56, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 35
[YunoWin32]::keybd_event(0x56, 0, [YunoWin32]::KEYUP, [UIntPtr]::Zero)
[YunoWin32]::keybd_event(0x11, 0, [YunoWin32]::KEYUP, [UIntPtr]::Zero)
${pressEnter ? `
Start-Sleep -Milliseconds 80
[YunoWin32]::keybd_event(0x0D, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 30
[YunoWin32]::keybd_event(0x0D, 0, [YunoWin32]::KEYUP, [UIntPtr]::Zero)
` : ''}
`;
      const res = await runPowerShell(script, { timeoutMs: 10000, signal });
      setTimeout(() => {
        try { clipboard.writeText(prevClip); } catch (_) {}
      }, 300);
      return res.exitCode === 0
        ? { ok: true, text: `已輸入文字（${text.length} 字元）${pressEnter ? '並按下 Enter' : ''}` }
        : { ok: false, text: `輸入失敗：${res.stderr}` };
    }

    case 'gui_press_hotkey': {
      const rawKeys = String(args.keys || '').trim();
      const keyParts = rawKeys.split('+').map((k) => k.trim()).filter(Boolean);
      const vks = keyParts.map(keyToVk);
      if (!vks.length || vks.some((v) => v === null)) {
        return { ok: false, text: `無法辨識按鍵組合：${rawKeys}` };
      }
      const downLines = vks.map((vk) => `[YunoWin32]::keybd_event(${vk}, 0, 0, [UIntPtr]::Zero)`).join('\n');
      const upLines = [...vks].reverse().map((vk) => `[YunoWin32]::keybd_event(${vk}, 0, [YunoWin32]::KEYUP, [UIntPtr]::Zero)`).join('\n');
      const script = `
${WIN32_MOUSE_TYPE}
${downLines}
Start-Sleep -Milliseconds 45
${upLines}
`;
      const res = await runPowerShell(script, { timeoutMs: 10000, signal });
      return res.exitCode === 0
        ? { ok: true, text: `已按下快捷鍵：${rawKeys}` }
        : { ok: false, text: `按鍵失敗：${res.stderr}` };
    }

    case 'gui_scroll': {
      const amount = Math.round(Number(args.amount) || 0);
      const wheelDelta = amount * 120;
      const moveLine = (args.x !== undefined && args.y !== undefined)
        ? `[YunoWin32]::SetCursorPos(${Math.round(args.x)}, ${Math.round(args.y)}) | Out-Null\nStart-Sleep -Milliseconds 40`
        : '';
      const script = `
${WIN32_MOUSE_TYPE}
${moveLine}
[YunoWin32]::mouse_event([YunoWin32]::WHEEL, 0, 0, ${wheelDelta}, [UIntPtr]::Zero)
`;
      const res = await runPowerShell(script, { timeoutMs: 10000, signal });
      return res.exitCode === 0
        ? { ok: true, text: `已滾動滑鼠滾輪 ${amount} 格` }
        : { ok: false, text: `滾動失敗：${res.stderr}` };
    }

    case 'list_windows': {
      const script = `Get-Process | Where-Object { $_.MainWindowTitle -ne '' } | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress`;
      const res = await runPowerShell(script, { timeoutMs: 10000, signal });
      if (res.exitCode !== 0) return { ok: false, text: `取得視窗清單失敗：${res.stderr}` };
      try {
        let list = JSON.parse(res.stdout || '[]');
        if (!Array.isArray(list)) list = [list];
        const formatted = list.map((w) => `[PID ${w.Id}] ${w.ProcessName} — ${w.MainWindowTitle}`).join('\n');
        return { ok: true, text: formatted || '(目前沒有可見視窗)' };
      } catch (_) {
        return { ok: true, text: res.stdout || '(無可見視窗)' };
      }
    }

    case 'focus_window': {
      const q = String(args.query || '').replace(/'/g, "''");
      const script = `
${WIN32_MOUSE_TYPE}
$p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -like '*${q}*' -or $_.ProcessName -like '*${q}*') } | Select-Object -First 1
if ($null -eq $p) { Write-Output 'NOT_FOUND'; exit 1 }
[YunoWin32]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
[YunoWin32]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
Write-Output ("FOCUSED: " + $p.ProcessName + " - " + $p.MainWindowTitle)
`;
      const res = await runPowerShell(script, { timeoutMs: 10000, signal });
      return res.exitCode === 0
        ? { ok: true, text: res.stdout }
        : { ok: false, text: `找不到符合「${args.query}」的視窗` };
    }

    case 'get_system_info': {
      const primary = screen.getPrimaryDisplay();
      const totalMemGb = (os.totalmem() / 1073741824).toFixed(1);
      const freeMemGb = (os.freemem() / 1073741824).toFixed(1);
      const info = {
        os: `${os.type()} ${os.release()} (${os.arch()})`,
        hostname: os.hostname(),
        username: os.userInfo().username,
        homeDir: os.homedir(),
        desktopDir: path.join(os.homedir(), 'Desktop'),
        cpuModel: (os.cpus()[0] && os.cpus()[0].model) || 'Unknown',
        cpuCores: os.cpus().length,
        memory: `${freeMemGb} GB 可用 / 共 ${totalMemGb} GB`,
        screenLogical: `${primary.size.width}x${primary.size.height}`,
        screenPhysical: `${Math.round(primary.size.width * primary.scaleFactor)}x${Math.round(primary.size.height * primary.scaleFactor)}`,
        scaleFactor: primary.scaleFactor,
        localTime: new Date().toLocaleString()
      };
      return { ok: true, text: JSON.stringify(info, null, 2) };
    }

    case 'clipboard_read': {
      const text = clipboard.readText();
      return { ok: true, text: text ? truncateText(text, 6000) : '(剪貼簿目前沒有文字)' };
    }

    case 'clipboard_write': {
      const text = String(args.text ?? '');
      clipboard.writeText(text);
      return { ok: true, text: `已寫入剪貼簿（${text.length} 字元）` };
    }

    default:
      return { ok: false, text: `未知的工具名稱：${name}` };
  }
}

module.exports = {
  TOOL_DEFINITIONS,
  getEnabledTools,
  getToolDefinition,
  needsApproval,
  captureScreenshotData,
  executeTool
};
