const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const STARTUP_DIR = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'Microsoft',
  'Windows',
  'Start Menu',
  'Programs',
  'Startup'
);
const SHORTCUT_PATH = path.join(STARTUP_DIR, 'YunoAIPet.lnk');
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');

function isAutoStartEnabled() {
  return fs.existsSync(SHORTCUT_PATH);
}

function setAutoStart(enable) {
  try {
    if (!enable) {
      if (fs.existsSync(SHORTCUT_PATH)) {
        fs.unlinkSync(SHORTCUT_PATH);
      }
      return { ok: true, enabled: false };
    }

    if (!fs.existsSync(STARTUP_DIR)) {
      fs.mkdirSync(STARTUP_DIR, { recursive: true });
    }

    const esc = (s) => String(s).replace(/'/g, "''");
    const targetExe = fs.existsSync(ELECTRON_EXE) ? ELECTRON_EXE : process.execPath;
    const psScript = `
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut('${esc(SHORTCUT_PATH)}')
$sc.TargetPath = '${esc(targetExe)}'
$sc.Arguments = '"${esc(ROOT)}"'
$sc.WorkingDirectory = '${esc(ROOT)}'
$sc.Description = '千石ユノ AI 桌寵'
$sc.Save()
`;
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 10000 }
    );
    return { ok: true, enabled: fs.existsSync(SHORTCUT_PATH), shortcutPath: SHORTCUT_PATH };
  } catch (err) {
    console.error('[autostart] Failed to update auto-start:', err);
    return { ok: false, enabled: isAutoStartEnabled(), error: String(err.message || err) };
  }
}

module.exports = {
  SHORTCUT_PATH,
  isAutoStartEnabled,
  setAutoStart
};
