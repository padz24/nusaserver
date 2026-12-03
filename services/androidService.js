const fs = require('fs');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { ROOT_DIR } = require('../config/env');
const { IS_WINDOWS, resolvePowerShellBinary, terminateProcessTree } = require('../config/platform');
const { getSetting, setSetting, logActivity } = require('../config/database');

const TERMUX_PREFIX = '/data/data/com.termux/files/usr';
const TERMUX_BIN_DIR = `${TERMUX_PREFIX}/bin`;
const TERMUX_AM_SOCKET = '/data/data/com.termux/files/apps/com.termux/termux-am/am.sock';
const WAKELOCK_EXEC_TIMEOUT_MS = 30000;
const TERMUX_AM_SOCKET_TIMEOUT_MS = 5000;

let wakeLockQueue = Promise.resolve();
let windowsWakeLockChild = null;

function isExecutable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch (_) {
    return false;
  }
}

function findTermuxTool(toolName) {
  if (IS_WINDOWS) return null;
  const candidates = [
    `${TERMUX_BIN_DIR}/${toolName}`,
    `/usr/bin/${toolName}`,
    `/usr/local/bin/${toolName}`,
  ];
  for (const p of candidates) {
    if (isExecutable(p)) return p;
  }
  return null;
}

function stopWindowsWakeLock() {
  if (windowsWakeLockChild) {
    const child = windowsWakeLockChild;
    windowsWakeLockChild = null;
    terminateProcessTree(child);
    return true;
  }
  return false;
}

function executeWindowsWakeLock(enable) {
  return new Promise((resolve) => {
    if (!enable) {
      stopWindowsWakeLock();
      return resolve({
        ok: true,
        method: 'windows-execution-state',
        output: 'Windows Keep-Awake dilepaskan',
      });
    }

    if (windowsWakeLockChild && !windowsWakeLockChild.killed) {
      return resolve({
        ok: true,
        method: 'windows-execution-state',
        output: 'Windows Keep-Awake sudah aktif',
      });
    }

    const psBin = resolvePowerShellBinary();
    const psScript = [
      'Add-Type -MemberDefinition "[DllImport(\\"kernel32.dll\\")] public static extern uint SetThreadExecutionState(uint esFlags);" -Name "WinPower" -Namespace "NusaServer"',
      '$res = [NusaServer.WinPower]::SetThreadExecutionState(0x80000001)',
      'if ($res -eq 0) { exit 1 }',
      'Write-Output "WAKELOCK_READY"',
      'while ($true) { Start-Sleep -Seconds 60 }',
    ].join('; ');

    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    try {
      const child = spawn(psBin, ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      if (typeof child.unref === 'function') {
        child.unref();
      }
      windowsWakeLockChild = child;

      let stderr = '';
      const timer = setTimeout(() => {
        if (!settled) {
          stopWindowsWakeLock();
          finish({ ok: false, reason: 'Windows Keep-Awake melebihi batas waktu inisialisasi' });
        }
      }, 10000);
      if (typeof timer.unref === 'function') timer.unref();

      child.stdout.on('data', (chunk) => {
        if (chunk.toString('utf8').includes('WAKELOCK_READY')) {
          clearTimeout(timer);
          finish({
            ok: true,
            method: 'windows-execution-state',
            output: 'SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)',
          });
        }
      });

      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        if (windowsWakeLockChild === child) windowsWakeLockChild = null;
        finish({ ok: false, reason: err.message });
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (windowsWakeLockChild === child) windowsWakeLockChild = null;
        if (!settled) {
          finish({
            ok: false,
            reason: summarizeExecError(null, stderr, `PowerShell keluar dengan kode ${code}`),
          });
        }
      });
    } catch (err) {
      finish({ ok: false, reason: err.message });
    }
  });
}

function resolveTermuxUserId(env = process.env) {
  const raw = String(env.TERMUX__USER_ID || '').trim();
  if (/^(0|[1-9]\d*)$/.test(raw)) return raw;
  return '0';
}

function buildTermuxEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  // Prevent Debian glibc preload/library paths from interfering with Android/Termux Bionic binaries
  delete env.LD_LIBRARY_PATH;
  delete env.LD_PRELOAD;

  const existingPath = String(
    env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
  )
    .split(':')
    .filter(Boolean)
    .filter((entry) => entry !== TERMUX_BIN_DIR && entry !== '/system/bin');

  // Put Termux bin first so `am` resolves to Termux's am (never /system/bin/am which fails non-root)
  env.PATH = [TERMUX_BIN_DIR, ...existingPath, '/system/bin'].join(':');
  env.PREFIX = env.PREFIX || TERMUX_PREFIX;
  env.ANDROID_ROOT = env.ANDROID_ROOT || '/system';
  env.ANDROID_DATA = env.ANDROID_DATA || '/data';

  if (!env.ANDROID_ART_ROOT && fs.existsSync('/apex/com.android.art')) {
    env.ANDROID_ART_ROOT = '/apex/com.android.art';
  }
  if (!env.ANDROID_I18N_ROOT && fs.existsSync('/apex/com.android.i18n')) {
    env.ANDROID_I18N_ROOT = '/apex/com.android.i18n';
  }
  if (!env.ANDROID_TZDATA_ROOT && fs.existsSync('/apex/com.android.tzdata')) {
    env.ANDROID_TZDATA_ROOT = '/apex/com.android.tzdata';
  }

  return env;
}

function execFileAsync(file, args, options) {
  return new Promise((resolve) => {
    execFile(file, args, options, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        err: err || null,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
      });
    });
  });
}

function summarizeExecError(err, stderr = '', stdout = '', timeoutMs = WAKELOCK_EXEC_TIMEOUT_MS) {
  if (err && (err.killed || err.signal === 'SIGTERM' || err.signal === 'SIGKILL')) {
    const secs = Math.max(1, Math.round(timeoutMs / 1000));
    return `Proses melebihi batas waktu (${secs} detik)`;
  }
  const detail = String(stderr || stdout || (err && err.message) || 'Gagal menjalankan perintah')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  return detail || 'Gagal menjalankan perintah';
}

function getAndroidEnvironmentStatus() {
  const isProot =
    !IS_WINDOWS &&
    (process.env.container === 'proot-distro' ||
      os.release().toLowerCase().includes('proot') ||
      Boolean(process.env.PROOT_L2S_DIR) ||
      fs.existsSync('/data/data/com.termux'));

  const wakeLockBin = findTermuxTool('termux-wake-lock');
  const wakeUnlockBin = findTermuxTool('termux-wake-unlock');
  const savedWakeLockState = getSetting('wakelock_state', 'unknown');
  const windowsWakeLockActive = Boolean(IS_WINDOWS && windowsWakeLockChild && !windowsWakeLockChild.killed);
  const wakeLockState = IS_WINDOWS
    ? windowsWakeLockActive
      ? 'active'
      : savedWakeLockState === 'active'
        ? 'released'
        : savedWakeLockState
    : savedWakeLockState;
  const batteryIgnoredConfirmed = getSetting('battery_optimization_confirmed', '0') === '1';

  let sysWakeLocks = null;
  if (!IS_WINDOWS) {
    try {
      if (fs.existsSync('/sys/power/wake_lock')) {
        sysWakeLocks = fs.readFileSync('/sys/power/wake_lock', 'utf8').trim();
      }
    } catch (_) {
      sysWakeLocks = null; // Non-root Android normally denies /sys/power/wake_lock
    }
  }

  const port = Number(process.env.PORT || 3000);
  const bootScript = `#!/data/data/com.termux/files/usr/bin/sh
# Simpan ke: ~/.termux/boot/start-nusaserver.sh lalu chmod +x
termux-wake-lock
proot-distro login debian -- bash -lc "cd '${ROOT_DIR}' && PORT=${port} npx pm2 start server.js --name nusaserver-panel || npm start"
`;

  const windowsBootScript = `# Jalankan di PowerShell (Administrator opsional untuk Task Scheduler)
# Otomatis jalankan NusaServer saat login Windows:
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument '/c cd /d "${ROOT_DIR}" && set PORT=${port} && npx pm2 start server.js --name nusaserver-panel || npm start'
$trigger = New-ScheduledTaskTrigger -AtLogOn
Register-ScheduledTask -TaskName "NusaServerPanel" -Action $action -Trigger $trigger -Description "Auto-start NusaServer Mini-VPS Panel" -Force
`;

  return {
    platform: process.platform,
    isWindows: IS_WINDOWS,
    isProot,
    isAndroidHost: !IS_WINDOWS && (fs.existsSync('/system/bin') || fs.existsSync('/data/data/com.termux')),
    arch: process.arch,
    kernel: os.release(),
    wakeLockToolAvailable: IS_WINDOWS ? true : Boolean(wakeLockBin),
    wakeLockToolPath: IS_WINDOWS ? 'Win32 SetThreadExecutionState' : wakeLockBin,
    wakeUnlockToolPath: IS_WINDOWS ? 'Win32 SetThreadExecutionState' : wakeUnlockBin,
    windowsWakeLockActive,
    wakeLockState,
    batteryIgnoredConfirmed,
    sysWakeLocksAccessible: sysWakeLocks !== null,
    bootScript,
    windowsBootScript,
    termuxCommands: {
      acquireWakeLock: 'termux-wake-lock',
      releaseWakeLock: 'termux-wake-unlock',
      installTermuxApi: 'pkg install termux-api',
      startInProot: `proot-distro login debian -- bash -lc "cd '${ROOT_DIR}' && npm start"`,
    },
    windowsCommands: {
      setup: 'powershell -ExecutionPolicy Bypass -File setup.ps1',
      start: 'npm start',
      startPm2: 'npx pm2 start server.js --name nusaserver-panel',
      disableSleepAc: 'powercfg /change standby-timeout-ac 0',
    },
  };
}

async function executeWakeLock(enable, options = {}) {
  const hasTermuxOverride =
    options.wakeBin !== undefined ||
    options.termuxAmBin !== undefined ||
    options.termuxAmDirect !== undefined ||
    options.termuxAmSocketExists !== undefined ||
    options.execRunner !== undefined;

  if (IS_WINDOWS && !hasTermuxOverride) {
    return executeWindowsWakeLock(enable);
  }

  const cmdName = enable ? 'termux-wake-lock' : 'termux-wake-unlock';
  const serviceAction = enable
    ? 'com.termux.service_wake_lock'
    : 'com.termux.service_wake_unlock';
  const env = buildTermuxEnv(options.env || process.env);
  const userId = resolveTermuxUserId(env);
  const timeoutMs = Number(options.timeoutMs) || WAKELOCK_EXEC_TIMEOUT_MS;
  const execRunner = options.execRunner || execFileAsync;

  const amArgs = [
    'startservice',
    '--user',
    userId,
    '-a',
    serviceAction,
    'com.termux/com.termux.app.TermuxService',
  ];

  const termuxAmBin =
    options.termuxAmBin !== undefined ? options.termuxAmBin : findTermuxTool('termux-am');
  const termuxAmSocketExists =
    options.termuxAmSocketExists !== undefined
      ? Boolean(options.termuxAmSocketExists)
      : fs.existsSync(TERMUX_AM_SOCKET);
  const termuxAmSocketReady =
    env.TERMUX_APP__AM_SOCKET_SERVER_ENABLED !== 'false' &&
    termuxAmSocketExists &&
    Boolean(termuxAmBin);

  // Fast path (~100ms): use Termux AM Unix socket server if mounted and reachable
  if (termuxAmSocketReady) {
    const sockRes = await execRunner(termuxAmBin, amArgs, {
      timeout: Math.min(timeoutMs, TERMUX_AM_SOCKET_TIMEOUT_MS),
      env,
    });
    const combined = `${sockRes.stdout}\n${sockRes.stderr}`;
    if (
      sockRes.ok &&
      (/Starting service:/i.test(sockRes.stdout) ||
        !/^\s*(Error:|Could not connect|Exception|Failure)/im.test(combined))
    ) {
      return { ok: true, method: 'termux-am-socket', output: sockRes.stdout.trim() };
    }
  }

  const wakeBin = options.wakeBin !== undefined ? options.wakeBin : findTermuxTool(cmdName);
  const termuxAmDirect =
    options.termuxAmDirect !== undefined
      ? options.termuxAmDirect
      : isExecutable(`${TERMUX_BIN_DIR}/am`)
        ? `${TERMUX_BIN_DIR}/am`
        : null;

  // Primary path on Termux proot: run Termux's `am` directly without `> /dev/null`
  // so we can verify Android ART actually started TermuxService instead of failing silently
  if (wakeBin && wakeBin.startsWith(`${TERMUX_BIN_DIR}/`) && termuxAmDirect) {
    const amRes = await execRunner(termuxAmDirect, amArgs, { timeout: timeoutMs, env });
    if (amRes.ok && /Starting service:/i.test(amRes.stdout) && !/^\s*Error:/im.test(amRes.stdout)) {
      return { ok: true, method: 'termux-am', output: amRes.stdout.trim() };
    }

    if (amRes.ok && !amRes.stdout.trim() && !amRes.stderr.trim()) {
      return {
        ok: false,
        reason:
          'Android runtime (BOOTCLASSPATH) tidak tersedia di sesi proot ini sehingga TermuxService tidak merespons',
      };
    }

    return {
      ok: false,
      reason: summarizeExecError(amRes.err, amRes.stderr, amRes.stdout, timeoutMs),
    };
  }

  if (!wakeBin) {
    return { ok: false, missingBinary: true, cmdName };
  }

  // Fallback path for non-standard/custom termux-wake-lock wrapper binaries
  const binRes = await execRunner(wakeBin, [], { timeout: timeoutMs, env });
  if (binRes.ok) {
    return { ok: true, method: 'binary', output: binRes.stdout.trim() };
  }

  return {
    ok: false,
    reason: summarizeExecError(binRes.err, binRes.stderr, binRes.stdout, timeoutMs),
  };
}

async function toggleWakeLockInternal(enable, options = {}) {
  const cmdName = enable ? 'termux-wake-lock' : 'termux-wake-unlock';
  const execRes = await executeWakeLock(enable, options);

  if (execRes.ok) {
    const nextState = enable ? 'active' : 'released';
    setSetting('wakelock_state', nextState);
    const isWinMethod = execRes.method === 'windows-execution-state';
    logActivity(
      isWinMethod ? 'system' : 'android',
      isWinMethod
        ? enable
          ? 'Windows Keep-Awake diaktifkan.'
          : 'Windows Keep-Awake dinonaktifkan.'
        : enable
          ? 'Termux Wake-Lock diaktifkan.'
          : 'Termux Wake-Lock dinonaktifkan.'
    );
    return {
      executed: true,
      state: nextState,
      method: execRes.method,
      message: isWinMethod
        ? enable
          ? 'Windows Keep-Awake berhasil diaktifkan! Sistem dicegah masuk mode sleep selama NusaServer aktif.'
          : 'Windows Keep-Awake dilepaskan. Pengaturan sleep Windows kembali normal.'
        : enable
          ? 'termux-wake-lock berhasil diaktifkan! Proses Debian tetap hidup saat layar mati.'
          : 'termux-wake-unlock berhasil dijalankan. Wake-Lock Android dilepaskan.',
    };
  }

  const prevState = getSetting('wakelock_state', 'unknown');

  if (execRes.missingBinary) {
    return {
      executed: false,
      state: prevState,
      message: `Binary ${cmdName} tidak tersedia di lingkungan ini. Jalankan perintah "${cmdName}" di sesi Termux Android (atau gunakan tombol Acquire/Release Wakelock pada notifikasi Termux).`,
    };
  }

  return {
    executed: false,
    state: prevState,
    message: `Gagal menjalankan ${cmdName} dari proot: ${execRes.reason}. Alternatif: jalankan "${cmdName}" langsung di sesi Termux host.`,
  };
}

function toggleWakeLock(enable, options = {}) {
  const run = () => toggleWakeLockInternal(enable, options);
  const next = wakeLockQueue.then(run, run);
  wakeLockQueue = next.catch(() => {});
  return next;
}

function setBatteryConfirmed(confirmed) {
  setSetting('battery_optimization_confirmed', confirmed ? '1' : '0');
  logActivity(
    'android',
    confirmed
      ? 'Checklist optimasi baterai Android ditandai selesai.'
      : 'Checklist optimasi baterai direset.'
  );
  return getAndroidEnvironmentStatus();
}

module.exports = {
  WAKELOCK_EXEC_TIMEOUT_MS,
  buildTermuxEnv,
  executeWakeLock,
  executeWindowsWakeLock,
  stopWindowsWakeLock,
  summarizeExecError,
  getAndroidEnvironmentStatus,
  toggleWakeLock,
  setBatteryConfirmed,
};
