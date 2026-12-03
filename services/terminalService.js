const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT_DIR, INSTANCES_DIR } = require('../config/env');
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
  return fs.existsSync('/usr/bin/python3') || fs.existsSync('/bin/python3');
}

function createTerminalSession({ instanceName = '', cols = 100, rows = 28, onData, onExit }) {
  const cwd = resolveTerminalCwd(instanceName);
  const shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';

  if (hasPython3()) {
    const child = spawn('python3', ['-u', '-c', PYTHON_PTY_BRIDGE, shell, cwd], {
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

  return {
    mode: 'pipe-fallback',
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
};
