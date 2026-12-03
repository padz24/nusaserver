const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const IS_WINDOWS = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const IS_MACOS = process.platform === 'darwin';

let cachedPythonBinary;
let cachedBashBinary;
let cachedPowerShellBinary;

function isFileReadable(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (!IS_WINDOWS) {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch (err) {
    // On Windows, NTFS AppExecLink reparse points (e.g. WindowsApps shims) throw EACCES on statSync
    if (IS_WINDOWS && (err.code === 'EACCES' || err.code === 'EPERM')) {
      try {
        const lstat = fs.lstatSync(filePath);
        return lstat.isSymbolicLink() || lstat.isFile();
      } catch (_) {
        return false;
      }
    }
    return false;
  }
}

function getWindowsPathExts() {
  const raw = process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD';
  return raw
    .split(';')
    .map((ext) => ext.trim().toLowerCase())
    .filter(Boolean);
}

function findExecutableInPath(names, extraDirs = []) {
  const nameList = Array.isArray(names) ? names : [names];
  const pathDirs = String(process.env.PATH || '')
    .split(path.delimiter)
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
  const dirs = [...extraDirs.filter(Boolean), ...pathDirs];
  const exts = IS_WINDOWS ? getWindowsPathExts() : [''];

  for (const rawName of nameList) {
    if (!rawName) continue;
    if (path.isAbsolute(rawName) && isFileReadable(rawName)) {
      return rawName;
    }

    const hasExt = IS_WINDOWS && path.extname(rawName) !== '';
    for (const dir of dirs) {
      if (hasExt || !IS_WINDOWS) {
        const candidate = path.join(dir, rawName);
        if (isFileReadable(candidate)) return candidate;
      } else {
        for (const ext of exts) {
          const candidate = path.join(dir, `${rawName}${ext}`);
          if (isFileReadable(candidate)) return candidate;
        }
      }
    }
  }
  return null;
}

function verifyExecutable(binPath, args = ['--version']) {
  try {
    execFileSync(binPath, args, {
      stdio: 'ignore',
      timeout: 3000,
      windowsHide: true,
    });
    return true;
  } catch (_) {
    return false;
  }
}

function resolvePythonBinary(forceRefresh = false) {
  if (!forceRefresh && cachedPythonBinary !== undefined) {
    return cachedPythonBinary;
  }

  if (!IS_WINDOWS) {
    const unixCandidates = [
      '/usr/bin/python3',
      '/bin/python3',
      '/usr/local/bin/python3',
      '/data/data/com.termux/files/usr/bin/python3',
    ];
    for (const candidate of unixCandidates) {
      if (isFileReadable(candidate)) {
        cachedPythonBinary = candidate;
        return cachedPythonBinary;
      }
    }
    cachedPythonBinary = findExecutableInPath(['python3', 'python']);
    return cachedPythonBinary;
  }

  // On Windows, resolve the real underlying python.exe via sys.executable so AppExecLink
  // shims in WindowsApps (which cause EACCES on fs.statSync / PM2) resolve to the real binary.
  for (const cmdName of ['python', 'python3', 'py']) {
    try {
      const out = execFileSync(cmdName, ['-c', 'import sys; print(sys.executable)'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 4000,
        windowsHide: true,
      }).trim();
      if (out && fs.existsSync(out)) {
        cachedPythonBinary = out;
        return cachedPythonBinary;
      }
    } catch (_) {
      // try next candidate
    }
  }

  const pathDirs = String(process.env.PATH || '')
    .split(path.delimiter)
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);

  const localAppData = process.env.LOCALAPPDATA || '';
  const extraDirs = [];
  if (localAppData) {
    for (const base of [path.join(localAppData, 'Programs', 'Python'), path.join(localAppData, 'Python')]) {
      if (fs.existsSync(base)) {
        try {
          for (const entry of fs.readdirSync(base)) {
            extraDirs.push(path.join(base, entry));
          }
        } catch (_) {
          // ignore
        }
      }
    }
  }

  const seen = new Set();
  const candidates = [];
  for (const dir of [...extraDirs, ...pathDirs]) {
    for (const exe of ['python.exe', 'python3.exe', 'py.exe']) {
      const full = path.join(dir, exe);
      const key = full.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (isFileReadable(full)) {
        candidates.push(full);
      }
    }
  }

  for (const candidate of candidates) {
    if (verifyExecutable(candidate, ['--version'])) {
      cachedPythonBinary = candidate;
      return cachedPythonBinary;
    }
  }

  cachedPythonBinary = null;
  return cachedPythonBinary;
}

function resolveBashBinary(forceRefresh = false) {
  if (!forceRefresh && cachedBashBinary !== undefined) {
    return cachedBashBinary;
  }

  if (!IS_WINDOWS) {
    const unixCandidates = [
      '/bin/bash',
      '/usr/bin/bash',
      '/data/data/com.termux/files/usr/bin/bash',
      '/bin/sh',
    ];
    for (const candidate of unixCandidates) {
      if (isFileReadable(candidate)) {
        cachedBashBinary = candidate;
        return cachedBashBinary;
      }
    }
    cachedBashBinary = findExecutableInPath(['bash', 'sh']);
    return cachedBashBinary;
  }

  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localAppData = process.env.LOCALAPPDATA || '';

  const winCandidates = [
    path.join(programFiles, 'Git', 'bin', 'bash.exe'),
    path.join(programFiles, 'Git', 'usr', 'bin', 'bash.exe'),
    path.join(programFilesX86, 'Git', 'bin', 'bash.exe'),
    localAppData ? path.join(localAppData, 'Programs', 'Git', 'bin', 'bash.exe') : '',
  ].filter(Boolean);

  for (const candidate of winCandidates) {
    if (isFileReadable(candidate)) {
      cachedBashBinary = candidate;
      return cachedBashBinary;
    }
  }

  const inPath = findExecutableInPath(['bash.exe']);
  // Avoid C:\Windows\System32\bash.exe if WSL is not actually configured
  if (inPath && verifyExecutable(inPath, ['--version'])) {
    cachedBashBinary = inPath;
    return cachedBashBinary;
  }

  cachedBashBinary = null;
  return cachedBashBinary;
}

function resolvePowerShellBinary(forceRefresh = false) {
  if (!forceRefresh && cachedPowerShellBinary !== undefined) {
    return cachedPowerShellBinary;
  }

  if (!IS_WINDOWS) {
    cachedPowerShellBinary = findExecutableInPath(['pwsh']);
    return cachedPowerShellBinary;
  }

  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    findExecutableInPath(['pwsh.exe']),
    path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    findExecutableInPath(['powershell.exe']),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (isFileReadable(candidate)) {
      cachedPowerShellBinary = candidate;
      return cachedPowerShellBinary;
    }
  }

  cachedPowerShellBinary = 'powershell.exe';
  return cachedPowerShellBinary;
}

function resolveCmdBinary() {
  if (!IS_WINDOWS) return null;
  const comSpec = process.env.ComSpec || path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  return isFileReadable(comSpec) ? comSpec : 'cmd.exe';
}

function detectProotEnvironment() {
  if (IS_WINDOWS) return false;
  return (
    process.env.container === 'proot-distro' ||
    os.release().toLowerCase().includes('proot') ||
    Boolean(process.env.PROOT_L2S_DIR) ||
    fs.existsSync('/data/data/com.termux')
  );
}

function detectAndroidHost() {
  if (IS_WINDOWS) return false;
  return fs.existsSync('/system/bin') || fs.existsSync('/data/data/com.termux');
}

function getHostPlatformInfo() {
  const isProot = detectProotEnvironment();
  const isAndroidHost = detectAndroidHost();
  const osLabel = IS_WINDOWS
    ? 'Windows Host'
    : isProot
      ? 'PRoot-Distro'
      : IS_MACOS
        ? 'macOS Host'
        : 'Linux Host';

  const brandSubtitle = IS_WINDOWS
    ? 'Windows Host Control'
    : isProot
      ? 'Debian PRoot Control'
      : 'Linux Host Control';

  const terminalTitle = IS_WINDOWS ? 'Web Terminal Windows' : 'Web Terminal Debian';
  const systemNavLabel = IS_WINDOWS ? 'Sistem & Keamanan' : 'Android & Keamanan';

  return {
    platform: process.platform,
    arch: process.arch,
    isWindows: IS_WINDOWS,
    isLinux: IS_LINUX,
    isMacOS: IS_MACOS,
    isProot,
    isAndroidHost,
    osLabel,
    brandSubtitle,
    terminalTitle,
    systemNavLabel,
  };
}

function isPathInside(parentDir, childPath) {
  const normParent = IS_WINDOWS ? parentDir.toLowerCase() : parentDir;
  const normChild = IS_WINDOWS ? childPath.toLowerCase() : childPath;
  if (normChild === normParent) return true;
  const prefix = normParent.endsWith(path.sep) ? normParent : normParent + path.sep;
  return normChild.startsWith(prefix);
}

function terminateProcessTree(child) {
  if (!child) return;
  const pid = child.pid;
  try {
    if (IS_WINDOWS) {
      child.kill();
    } else {
      child.kill('SIGTERM');
    }
  } catch (_) {
    // ignore
  }
  if (IS_WINDOWS && pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.unref();
    } catch (_) {
      // ignore
    }
  }
}

module.exports = {
  IS_WINDOWS,
  IS_LINUX,
  IS_MACOS,
  isFileReadable,
  findExecutableInPath,
  resolvePythonBinary,
  resolveBashBinary,
  resolvePowerShellBinary,
  resolveCmdBinary,
  detectProotEnvironment,
  detectAndroidHost,
  getHostPlatformInfo,
  isPathInside,
  terminateProcessTree,
};
