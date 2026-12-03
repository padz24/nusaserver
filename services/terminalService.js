const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT_DIR, INSTANCES_DIR } = require('../config/env');
const {
  IS_WINDOWS,
  resolvePythonBinary,
  resolvePowerShellBinary,
  resolveCmdBinary,
  resolveBashBinary,
  terminateProcessTree,
} = require('../config/platform');
const { sanitizeInstanceName } = require('../middleware/validateMiddleware');

const PYTHON_PTY_BRIDGE = `
import base64
import errno
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios

shell = sys.argv[1] if len(sys.argv) > 1 else "/bin/bash"
cwd = sys.argv[2] if len(sys.argv) > 2 else os.getcwd()

pid, master_fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.environ["TERM"] = "xterm-256color"
    os.environ["COLORTERM"] = "truecolor"
    os.execvp(shell, [shell, "-i"])

def set_winsize(fd, rows, cols):
    rows = max(5, min(500, int(rows)))
    cols = max(10, min(500, int(cols)))
    winsize = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)

set_winsize(master_fd, 28, 100)

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
stdin_buf = b""

try:
    while True:
        rlist, _, _ = select.select([master_fd, stdin_fd], [], [], 0.5)
        if master_fd in rlist:
            try:
                data = os.read(master_fd, 8192)
                if not data:
                    break
                os.write(stdout_fd, data)
            except OSError as e:
                if e.errno in (errno.EIO, errno.EBADF):
                    break
                raise
        if stdin_fd in rlist:
            chunk = os.read(stdin_fd, 8192)
            if not chunk:
                break
            stdin_buf += chunk
            while b"\\n" in stdin_buf:
                line, stdin_buf = stdin_buf.split(b"\\n", 1)
                if not line.strip():
                    continue
                try:
                    msg = json.loads(line.decode("utf-8"))
                    t = msg.get("t")
                    if t == "i":
                        raw = base64.b64decode(msg.get("d", ""))
                        if raw:
                            os.write(master_fd, raw)
                    elif t == "r":
                        set_winsize(master_fd, msg.get("r", 28), msg.get("c", 100))
                except Exception:
                    pass
finally:
    try:
        os.close(master_fd)
    except Exception:
        pass
    try:
        os.kill(pid, signal.SIGTERM)
    except Exception:
        pass
`;

const WINDOWS_CONPTY_BRIDGE = `
import base64
import ctypes
import ctypes.wintypes as wt
import json
import os
import sys
import threading

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016
EXTENDED_STARTUPINFO_PRESENT = 0x00080000
STARTF_USESTDHANDLES = 0x00000100
INFINITE = 0xFFFFFFFF
STILL_ACTIVE = 259

class COORD(ctypes.Structure):
    _fields_ = [("X", ctypes.c_short), ("Y", ctypes.c_short)]

class STARTUPINFOW(ctypes.Structure):
    _fields_ = [
        ("cb", wt.DWORD),
        ("lpReserved", wt.LPWSTR),
        ("lpDesktop", wt.LPWSTR),
        ("lpTitle", wt.LPWSTR),
        ("dwX", wt.DWORD),
        ("dwY", wt.DWORD),
        ("dwXSize", wt.DWORD),
        ("dwYSize", wt.DWORD),
        ("dwXCountChars", wt.DWORD),
        ("dwYCountChars", wt.DWORD),
        ("dwFillAttribute", wt.DWORD),
        ("dwFlags", wt.DWORD),
        ("wShowWindow", wt.WORD),
        ("cbReserved2", wt.WORD),
        ("lpReserved2", ctypes.c_void_p),
        ("hStdInput", wt.HANDLE),
        ("hStdOutput", wt.HANDLE),
        ("hStdError", wt.HANDLE),
    ]

class STARTUPINFOEXW(ctypes.Structure):
    _fields_ = [
        ("StartupInfo", STARTUPINFOW),
        ("lpAttributeList", ctypes.c_void_p),
    ]

class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("hProcess", wt.HANDLE),
        ("hThread", wt.HANDLE),
        ("dwProcessId", wt.DWORD),
        ("dwThreadId", wt.DWORD),
    ]

kernel32.CreatePipe.argtypes = [ctypes.POINTER(wt.HANDLE), ctypes.POINTER(wt.HANDLE), ctypes.c_void_p, wt.DWORD]
kernel32.CreatePipe.restype = wt.BOOL
kernel32.CreatePseudoConsole.argtypes = [COORD, wt.HANDLE, wt.HANDLE, wt.DWORD, ctypes.POINTER(ctypes.c_void_p)]
kernel32.CreatePseudoConsole.restype = ctypes.c_long
kernel32.ResizePseudoConsole.argtypes = [ctypes.c_void_p, COORD]
kernel32.ResizePseudoConsole.restype = ctypes.c_long
kernel32.ClosePseudoConsole.argtypes = [ctypes.c_void_p]
kernel32.ClosePseudoConsole.restype = None
kernel32.InitializeProcThreadAttributeList.argtypes = [ctypes.c_void_p, wt.DWORD, wt.DWORD, ctypes.POINTER(ctypes.c_size_t)]
kernel32.InitializeProcThreadAttributeList.restype = wt.BOOL
kernel32.UpdateProcThreadAttribute.argtypes = [ctypes.c_void_p, wt.DWORD, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_void_p]
kernel32.UpdateProcThreadAttribute.restype = wt.BOOL
kernel32.DeleteProcThreadAttributeList.argtypes = [ctypes.c_void_p]
kernel32.DeleteProcThreadAttributeList.restype = None
kernel32.CreateProcessW.argtypes = [
    wt.LPCWSTR, wt.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, wt.BOOL, wt.DWORD,
    ctypes.c_void_p, wt.LPCWSTR, ctypes.POINTER(STARTUPINFOEXW), ctypes.POINTER(PROCESS_INFORMATION)
]
kernel32.CreateProcessW.restype = wt.BOOL
kernel32.ReadFile.argtypes = [wt.HANDLE, ctypes.c_void_p, wt.DWORD, ctypes.POINTER(wt.DWORD), ctypes.c_void_p]
kernel32.ReadFile.restype = wt.BOOL
kernel32.WriteFile.argtypes = [wt.HANDLE, ctypes.c_char_p, wt.DWORD, ctypes.POINTER(wt.DWORD), ctypes.c_void_p]
kernel32.WriteFile.restype = wt.BOOL
kernel32.WaitForSingleObject.argtypes = [wt.HANDLE, wt.DWORD]
kernel32.WaitForSingleObject.restype = wt.DWORD
kernel32.GetExitCodeProcess.argtypes = [wt.HANDLE, ctypes.POINTER(wt.DWORD)]
kernel32.GetExitCodeProcess.restype = wt.BOOL
kernel32.TerminateProcess.argtypes = [wt.HANDLE, wt.UINT]
kernel32.TerminateProcess.restype = wt.BOOL
kernel32.CloseHandle.argtypes = [wt.HANDLE]
kernel32.CloseHandle.restype = wt.BOOL

shell_cmd = sys.argv[1] if len(sys.argv) > 1 else "powershell.exe -NoLogo"
cwd = sys.argv[2] if len(sys.argv) > 2 else os.getcwd()
cols = max(10, min(500, int(sys.argv[3]))) if len(sys.argv) > 3 else 100
rows = max(5, min(500, int(sys.argv[4]))) if len(sys.argv) > 4 else 28

pty_in_read = wt.HANDLE()
pty_in_write = wt.HANDLE()
pty_out_read = wt.HANDLE()
pty_out_write = wt.HANDLE()

if not kernel32.CreatePipe(ctypes.byref(pty_in_read), ctypes.byref(pty_in_write), None, 0):
    raise OSError("CreatePipe input failed")
if not kernel32.CreatePipe(ctypes.byref(pty_out_read), ctypes.byref(pty_out_write), None, 0):
    raise OSError("CreatePipe output failed")

hpc = ctypes.c_void_p()
hr = kernel32.CreatePseudoConsole(COORD(cols, rows), pty_in_read, pty_out_write, 0, ctypes.byref(hpc))
if hr != 0:
    raise OSError(f"CreatePseudoConsole failed: 0x{hr & 0xFFFFFFFF:08x}")

kernel32.CloseHandle(pty_in_read)
kernel32.CloseHandle(pty_out_write)

attr_size = ctypes.c_size_t(0)
kernel32.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(attr_size))
attr_buf = (ctypes.c_byte * attr_size.value)()
if not kernel32.InitializeProcThreadAttributeList(attr_buf, 1, 0, ctypes.byref(attr_size)):
    raise OSError("InitializeProcThreadAttributeList failed")

if not kernel32.UpdateProcThreadAttribute(
    attr_buf, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, hpc, ctypes.sizeof(ctypes.c_void_p), None, None
):
    raise OSError("UpdateProcThreadAttribute failed")

si = STARTUPINFOEXW()
si.StartupInfo.cb = ctypes.sizeof(STARTUPINFOEXW)
si.StartupInfo.dwFlags = STARTF_USESTDHANDLES
si.lpAttributeList = ctypes.addressof(attr_buf)
pi = PROCESS_INFORMATION()

cmd_buf = ctypes.create_unicode_buffer(shell_cmd)
ok = kernel32.CreateProcessW(
    None, cmd_buf, None, None, False, EXTENDED_STARTUPINFO_PRESENT,
    None, cwd, ctypes.byref(si), ctypes.byref(pi)
)
kernel32.DeleteProcThreadAttributeList(attr_buf)
if not ok:
    err = ctypes.get_last_error()
    kernel32.ClosePseudoConsole(hpc)
    raise OSError(f"CreateProcessW failed: {err}")

stop_event = threading.Event()

def read_pty_loop():
    buf = ctypes.create_string_buffer(8192)
    read_bytes = wt.DWORD(0)
    stdout_fd = sys.stdout.fileno()
    while True:
        res = kernel32.ReadFile(pty_out_read, buf, 8192, ctypes.byref(read_bytes), None)
        if not res or read_bytes.value == 0:
            break
        try:
            os.write(stdout_fd, buf.raw[:read_bytes.value])
        except Exception:
            break

def read_stdin_loop():
    stdin_fd = sys.stdin.fileno()
    stdin_buf = b""
    while not stop_event.is_set():
        try:
            chunk = os.read(stdin_fd, 4096)
        except Exception:
            break
        if not chunk:
            try:
                kernel32.TerminateProcess(pi.hProcess, 0)
            except Exception:
                pass
            break
        stdin_buf += chunk
        while b"\\n" in stdin_buf:
            line, stdin_buf = stdin_buf.split(b"\\n", 1)
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line.decode("utf-8"))
                t = msg.get("t")
                if t == "i":
                    raw = base64.b64decode(msg.get("d", ""))
                    if raw:
                        written = wt.DWORD(0)
                        kernel32.WriteFile(pty_in_write, raw, len(raw), ctypes.byref(written), None)
                elif t == "r":
                    c = max(10, min(500, int(msg.get("c", 100))))
                    r = max(5, min(500, int(msg.get("r", 28))))
                    kernel32.ResizePseudoConsole(hpc, COORD(c, r))
            except Exception:
                pass

t_out = threading.Thread(target=read_pty_loop, daemon=True)
t_in = threading.Thread(target=read_stdin_loop, daemon=True)
t_out.start()
t_in.start()

kernel32.WaitForSingleObject(pi.hProcess, INFINITE)
exit_code = wt.DWORD(0)
kernel32.GetExitCodeProcess(pi.hProcess, ctypes.byref(exit_code))
stop_event.set()

kernel32.ClosePseudoConsole(hpc)
t_out.join(timeout=1.0)
kernel32.CloseHandle(pty_in_write)
kernel32.CloseHandle(pty_out_read)
kernel32.CloseHandle(pi.hThread)
kernel32.CloseHandle(pi.hProcess)
os._exit(exit_code.value if exit_code.value != STILL_ACTIVE else 0)
`;

function resolveTerminalCwd(instanceName) {
  if (!instanceName) return ROOT_DIR;
  try {
    const safeName = sanitizeInstanceName(instanceName);
    const dir = path.join(INSTANCES_DIR, safeName);
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      return dir;
    }
  } catch (_) {
    // fallback to ROOT_DIR
  }
  return ROOT_DIR;
}

function hasPython3() {
  if (IS_WINDOWS) {
    return Boolean(resolvePythonBinary());
  }
  return (
    fs.existsSync('/usr/bin/python3') ||
    fs.existsSync('/bin/python3') ||
    fs.existsSync('/data/data/com.termux/files/usr/bin/python3')
  );
}

function resolveWindowsShellCommand(preferredShell = '') {
  const pref = String(preferredShell || '').toLowerCase();
  if (pref === 'cmd') {
    const cmdBin = resolveCmdBinary() || 'cmd.exe';
    return { commandLine: `"${cmdBin}"`, bin: cmdBin, args: ['/Q', '/K'], label: 'cmd' };
  }
  if (pref === 'bash') {
    const bashBin = resolveBashBinary();
    if (bashBin) {
      return { commandLine: `"${bashBin}" -i`, bin: bashBin, args: ['-i'], label: 'bash' };
    }
  }
  const psBin = resolvePowerShellBinary();
  if (psBin) {
    return {
      commandLine: `"${psBin}" -NoLogo`,
      bin: psBin,
      args: ['-NoLogo', '-NoExit', '-Command', '-'],
      label: path.basename(psBin).toLowerCase().includes('pwsh') ? 'pwsh' : 'powershell',
    };
  }
  const cmdBin = resolveCmdBinary() || 'cmd.exe';
  return { commandLine: `"${cmdBin}"`, bin: cmdBin, args: ['/Q', '/K'], label: 'cmd' };
}

function createWindowsTerminalSession({ cwd, cols = 100, rows = 28, shell: preferredShell = '', forcePipe = false, onData, onExit }) {
  const safeCols = Math.max(10, Math.min(500, Number(cols) || 100));
  const safeRows = Math.max(5, Math.min(500, Number(rows) || 28));
  const shellSpec = resolveWindowsShellCommand(preferredShell);
  const pyBin = forcePipe ? null : resolvePythonBinary();

  if (pyBin) {
    let exited = false;
    const emitExit = (code) => {
      if (exited) return;
      exited = true;
      onExit(code ?? 0);
    };

    const child = spawn(
      pyBin,
      ['-u', '-c', WINDOWS_CONPTY_BRIDGE, shellSpec.commandLine, cwd, String(safeCols), String(safeRows)],
      {
        cwd,
        env: {
          ...process.env,
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
          PYTHONIOENCODING: 'utf-8',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      }
    );

    const sendControl = (obj) => {
      if (!child.killed && child.stdin && child.stdin.writable) {
        child.stdin.write(`${JSON.stringify(obj)}\n`);
      }
    };

    child.stdout.on('data', (chunk) => {
      onData(chunk.toString('utf8'));
    });

    child.stderr.on('data', (chunk) => {
      onData(chunk.toString('utf8'));
    });

    child.on('close', (code) => {
      emitExit(code ?? 0);
    });

    child.on('error', (err) => {
      onData(`\r\n[Windows ConPTY error: ${err.message}]\r\n`);
      emitExit(1);
    });

    return {
      mode: 'windows-conpty',
      shell: shellSpec.label,
      cwd,
      write(data) {
        // Normalize lone LF to CR for Windows ConPTY enter key compatibility while preserving CRLF/CR
        const normalized = String(data).replace(/\r?\n/g, '\r');
        sendControl({ t: 'i', d: Buffer.from(normalized, 'utf8').toString('base64') });
      },
      resize(newCols, newRows) {
        sendControl({ t: 'r', c: newCols, r: newRows });
      },
      kill() {
        try {
          if (child.stdin && !child.stdin.destroyed) {
            child.stdin.end();
          }
        } catch (_) {
          // ignore
        }
        terminateProcessTree(child);
      },
    };
  }

  // Fallback Windows interactive pipe mode (no Python required)
  const cmdBin = resolveCmdBinary() || 'cmd.exe';
  const useCmd = preferredShell === 'cmd' || !shellSpec.bin;
  const targetBin = useCmd ? cmdBin : shellSpec.bin;
  const targetArgs = useCmd ? ['/Q', '/K'] : shellSpec.args;

  let exited = false;
  const emitExit = (code) => {
    if (exited) return;
    exited = true;
    onExit(code ?? 0);
  };

  const child = spawn(targetBin, targetArgs, {
    cwd,
    env: {
      ...process.env,
      TERM: 'xterm-256color',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8').replace(/\r?\n/g, '\r\n');
    onData(text);
  });

  child.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8').replace(/\r?\n/g, '\r\n');
    onData(text);
  });

  child.on('close', (code) => {
    emitExit(code ?? 0);
  });

  child.on('error', (err) => {
    onData(`\r\n[Windows shell error: ${err.message}]\r\n`);
    emitExit(1);
  });

  return {
    mode: 'windows-pipe',
    shell: useCmd ? 'cmd' : shellSpec.label,
    cwd,
    write(data) {
      if (!child.killed && child.stdin && child.stdin.writable) {
        const str = String(data);
        if (str === '\x03') {
          terminateProcessTree(child);
          return;
        }
        // Convert xterm CR to CRLF for standard pipe input
        const normalized = str.replace(/\r(?!\n)/g, '\r\n');
        child.stdin.write(normalized);
      }
    },
    resize() {},
    kill() {
      terminateProcessTree(child);
    },
  };
}

function createTerminalSession({ instanceName = '', cols = 100, rows = 28, shell: preferredShell = '', forcePipe = false, onData, onExit }) {
  const cwd = resolveTerminalCwd(instanceName);

  if (IS_WINDOWS) {
    return createWindowsTerminalSession({
      cwd,
      cols,
      rows,
      shell: preferredShell,
      forcePipe,
      onData,
      onExit,
    });
  }

  // Linux / Debian proot-distro / Termux path (preserved intact)
  const shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';

  if (!forcePipe && hasPython3()) {
    const pyCmd = fs.existsSync('/usr/bin/python3') || fs.existsSync('/bin/python3')
      ? 'python3'
      : resolvePythonBinary() || 'python3';

    const child = spawn(pyCmd, ['-u', '-c', PYTHON_PTY_BRIDGE, shell, cwd], {
      cwd,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        LANG: process.env.LANG || 'C.UTF-8',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const sendControl = (obj) => {
      if (!child.killed && child.stdin.writable) {
        child.stdin.write(`${JSON.stringify(obj)}\n`);
      }
    };

    sendControl({ t: 'r', c: cols, r: rows });

    child.stdout.on('data', (chunk) => {
      onData(chunk.toString('utf8'));
    });

    child.stderr.on('data', (chunk) => {
      onData(chunk.toString('utf8'));
    });

    child.on('close', (code) => {
      onExit(code ?? 0);
    });

    child.on('error', (err) => {
      onData(`\r\n[Terminal error: ${err.message}]\r\n`);
      onExit(1);
    });

    return {
      mode: 'python-pty',
      shell: path.basename(shell),
      cwd,
      write(data) {
        sendControl({ t: 'i', d: Buffer.from(String(data), 'utf8').toString('base64') });
      },
      resize(newCols, newRows) {
        sendControl({ t: 'r', c: newCols, r: newRows });
      },
      kill() {
        try {
          child.kill('SIGTERM');
        } catch (_) {
          // ignore
        }
      },
    };
  }

  // Fallback raw bash child_process
  const child = spawn(shell, ['-i'], {
    cwd,
    env: { ...process.env, TERM: 'xterm-256color' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => onData(chunk.toString('utf8')));
  child.stderr.on('data', (chunk) => onData(chunk.toString('utf8')));
  child.on('close', (code) => onExit(code ?? 0));
  child.on('error', (err) => {
    onData(`\r\n[Terminal error: ${err.message}]\r\n`);
    onExit(1);
  });

  return {
    mode: 'pipe-fallback',
    shell: path.basename(shell),
    cwd,
    write(data) {
      if (!child.killed && child.stdin.writable) {
        child.stdin.write(String(data));
      }
    },
    resize() {},
    kill() {
      try {
        child.kill('SIGTERM');
      } catch (_) {
        // ignore
      }
    },
  };
}

module.exports = {
  createTerminalSession,
  resolveTerminalCwd,
  resolveWindowsShellCommand,
};
