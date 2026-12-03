const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { ROOT_DIR, DATA_DIR } = require('../config/env');
const { IS_WINDOWS, findExecutableInPath, terminateProcessTree } = require('../config/platform');
const { getDb, logActivity } = require('../config/database');
const { sanitizeInstanceName, validatePort } = require('../middleware/validateMiddleware');

const activeProcesses = new Map(); // tunnelId -> { child, logs: [] }
let ioRef = null;

function setIo(io) {
  ioRef = io;
}

function findBinary(name) {
  if (IS_WINDOWS) {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || '';
    const userProfile = process.env.USERPROFILE || '';
    const extraDirs = [
      path.join(DATA_DIR, 'bin'),
      path.join(ROOT_DIR, 'bin'),
      path.join(programFiles, name),
      path.join(programFilesX86, name),
      localAppData ? path.join(localAppData, 'Microsoft', 'WinGet', 'Links') : '',
      localAppData ? path.join(localAppData, 'NusaServer', 'bin') : '',
      userProfile ? path.join(userProfile, 'scoop', 'shims') : '',
      'C:\\ProgramData\\chocolatey\\bin',
    ].filter(Boolean);
    return findExecutableInPath(name, extraDirs);
  }

  const candidates = [
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
    `/bin/${name}`,
    `/data/data/com.termux/files/usr/bin/${name}`,
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const pathDirs = (process.env.PATH || '').split(':').filter(Boolean);
  for (const dir of pathDirs) {
    const full = path.join(dir, name);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

function checkBinariesAvailability() {
  return {
    cloudflared: {
      installed: Boolean(findBinary('cloudflared')),
      path: findBinary('cloudflared'),
      arch: process.arch,
    },
    ngrok: {
      installed: Boolean(findBinary('ngrok')),
      path: findBinary('ngrok'),
      arch: process.arch,
    },
  };
}

function listTunnels() {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM tunnels ORDER BY created_at DESC').all();
  return rows.map((row) => {
    const active = activeProcesses.get(row.id);
    const isRunning = Boolean(active && !active.child.killed);
    if (!isRunning && row.status === 'running') {
      db.prepare("UPDATE tunnels SET status = 'stopped', updated_at = datetime('now') WHERE id = ?").run(row.id);
    }
    return {
      ...row,
      status: isRunning ? 'running' : 'stopped',
      tokenMasked: row.token ? `${row.token.slice(0, 6)}...${row.token.slice(-4)}` : '',
      hasToken: Boolean(row.token),
      logs: active ? active.logs.slice(-40) : [],
    };
  });
}

function getTunnelById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM tunnels WHERE id = ?').get(Number(id));
  if (!row) return null;
  const active = activeProcesses.get(row.id);
  return {
    ...row,
    status: active && !active.child.killed ? 'running' : 'stopped',
    hasToken: Boolean(row.token),
    logs: active ? active.logs.slice(-60) : [],
  };
}

function createTunnel({ name, provider = 'cloudflared', mode = 'quick', localPort, instanceName = '', token = '' }) {
  const db = getDb();
  const cleanName = sanitizeInstanceName(name);
  const validPort = validatePort(localPort);
  if (!validPort) {
    throw new Error('Port lokal wajib diisi (1024-65535).');
  }
  if (!['cloudflared', 'ngrok'].includes(provider)) {
    throw new Error('Provider tunnel harus cloudflared atau ngrok.');
  }
  if (!['quick', 'token'].includes(mode)) {
    throw new Error('Mode tunnel tidak valid.');
  }
  if (mode === 'token' && !String(token || '').trim()) {
    throw new Error('Token tunnel wajib diisi untuk mode Named/Token.');
  }

  const existing = db.prepare('SELECT id FROM tunnels WHERE name = ?').get(cleanName);
  if (existing) {
    throw new Error(`Tunnel "${cleanName}" sudah ada.`);
  }

  const info = db
    .prepare(
      `INSERT INTO tunnels (name, provider, mode, local_port, instance_name, token, status)
       VALUES (?, ?, ?, ?, ?, ?, 'stopped')`
    )
    .run(cleanName, provider, mode, validPort, String(instanceName || ''), String(token || '').trim());

  logActivity('tunnel', `Tunnel dibuat: ${cleanName} (${provider} -> localhost:${validPort})`);
  return getTunnelById(info.lastInsertRowid);
}

function appendTunnelLog(tunnelId, line) {
  const entry = activeProcesses.get(tunnelId);
  if (!entry) return;
  entry.logs.push(line);
  if (entry.logs.length > 120) {
    entry.logs.shift();
  }
}

function emitTunnelUpdate(tunnelId) {
  if (!ioRef) return;
  const tunnel = getTunnelById(tunnelId);
  if (tunnel) {
    ioRef.emit('tunnel:update', tunnel);
  }
}

function startTunnel(id) {
  const db = getDb();
  const tunnel = db.prepare('SELECT * FROM tunnels WHERE id = ?').get(Number(id));
  if (!tunnel) throw new Error('Tunnel tidak ditemukan.');

  const existing = activeProcesses.get(tunnel.id);
  if (existing && !existing.child.killed) {
    return getTunnelById(tunnel.id);
  }

  const binPath = findBinary(tunnel.provider);
  if (!binPath) {
    const envHint = IS_WINDOWS
      ? `Binary "${tunnel.provider}" belum terpasang di Windows. Gunakan tombol instalasi otomatis atau pasang via winget/manual terlebih dahulu.`
      : `Binary "${tunnel.provider}" belum terpasang di Debian proot-distro. Gunakan tombol instalasi atau pasang manual terlebih dahulu.`;
    throw new Error(envHint);
  }

  let args = [];
  if (tunnel.provider === 'cloudflared') {
    if (tunnel.mode === 'token' && tunnel.token) {
      args = ['tunnel', '--no-autoupdate', 'run', '--token', tunnel.token];
    } else {
      args = ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${tunnel.local_port}`];
    }
  } else if (tunnel.provider === 'ngrok') {
    args = ['http', String(tunnel.local_port), '--log=stdout', '--log-format=logfmt'];
    if (tunnel.token) {
      args.push('--authtoken', tunnel.token);
    }
  }

  const child = spawn(binPath, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  activeProcesses.set(tunnel.id, { child, logs: [] });
  db.prepare("UPDATE tunnels SET status = 'running', public_url = '', updated_at = datetime('now') WHERE id = ?").run(
    tunnel.id
  );

  const handleOutput = (chunk) => {
    const text = chunk.toString('utf8');
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      appendTunnelLog(tunnel.id, line);

      // Extract trycloudflare.com or ngrok URL
      const cfMatch = line.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
      const ngrokMatch = line.match(/url=(https:\/\/[^\s]+)/) || line.match(/(https:\/\/[a-zA-Z0-9.-]+\.ngrok[^\s]*)/);
      const foundUrl = cfMatch?.[0] || ngrokMatch?.[1] || ngrokMatch?.[0];
      if (foundUrl) {
        db.prepare("UPDATE tunnels SET public_url = ?, updated_at = datetime('now') WHERE id = ?").run(
          foundUrl,
          tunnel.id
        );
        logActivity('tunnel', `Public URL aktif (${tunnel.name}): ${foundUrl}`);
        try {
          require('./telegram/telegramService').notifyTunnelUrl(tunnel.name, foundUrl);
        } catch (_) {
          // non-critical alert hook
        }
      }
    }
    emitTunnelUpdate(tunnel.id);
  };

  child.stdout.on('data', handleOutput);
  child.stderr.on('data', handleOutput);

  child.on('close', (code) => {
    appendTunnelLog(tunnel.id, `[Tunnel process exited with code ${code}]`);
    activeProcesses.delete(tunnel.id);
    db.prepare("UPDATE tunnels SET status = 'stopped', updated_at = datetime('now') WHERE id = ?").run(tunnel.id);
    emitTunnelUpdate(tunnel.id);
  });

  child.on('error', (err) => {
    appendTunnelLog(tunnel.id, `[Tunnel error: ${err.message}]`);
    activeProcesses.delete(tunnel.id);
    db.prepare("UPDATE tunnels SET status = 'stopped', updated_at = datetime('now') WHERE id = ?").run(tunnel.id);
    emitTunnelUpdate(tunnel.id);
  });

  logActivity('tunnel', `Tunnel dijalankan: ${tunnel.name}`);
  emitTunnelUpdate(tunnel.id);
  return getTunnelById(tunnel.id);
}

function stopTunnel(id) {
  const db = getDb();
  const tunnelId = Number(id);
  const active = activeProcesses.get(tunnelId);
  if (active && !active.child.killed) {
    terminateProcessTree(active.child);
    activeProcesses.delete(tunnelId);
  }
  db.prepare("UPDATE tunnels SET status = 'stopped', updated_at = datetime('now') WHERE id = ?").run(tunnelId);
  emitTunnelUpdate(tunnelId);
  return getTunnelById(tunnelId);
}

function deleteTunnel(id) {
  const db = getDb();
  const tunnelId = Number(id);
  stopTunnel(tunnelId);
  const row = db.prepare('SELECT name FROM tunnels WHERE id = ?').get(tunnelId);
  if (!row) throw new Error('Tunnel tidak ditemukan.');
  db.prepare('DELETE FROM tunnels WHERE id = ?').run(tunnelId);
  logActivity('tunnel', `Tunnel dihapus: ${row.name}`);
  return true;
}

function installCloudflared() {
  return new Promise((resolve, reject) => {
    const existing = findBinary('cloudflared');
    if (existing) {
      return resolve({ installed: true, path: existing, message: 'cloudflared sudah terpasang.' });
    }

    if (IS_WINDOWS) {
      const winArchMap = {
        x64: 'cloudflared-windows-amd64.exe',
        arm64: 'cloudflared-windows-amd64.exe',
        ia32: 'cloudflared-windows-386.exe',
      };
      const asset = winArchMap[process.arch];
      if (!asset) {
        return reject(new Error(`Arsitektur Windows ${process.arch} tidak didukung instalasi otomatis.`));
      }
      const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
      const binDir = path.join(DATA_DIR, 'bin');
      fs.mkdirSync(binDir, { recursive: true });
      const dest = path.join(binDir, 'cloudflared.exe');

      fetch(url, { redirect: 'follow' })
        .then(async (res) => {
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} saat mengunduh ${asset}`);
          }
          const arrayBuf = await res.arrayBuffer();
          fs.writeFileSync(dest, Buffer.from(arrayBuf));
          logActivity('tunnel', `cloudflared (${asset}) berhasil dipasang ke ${dest}`);
          resolve({ installed: true, path: dest, message: 'cloudflared.exe berhasil dipasang!' });
        })
        .catch((err) => {
          reject(new Error(`Gagal mengunduh cloudflared: ${err.message}`));
        });
      return;
    }

    const archMap = {
      arm64: 'cloudflared-linux-arm64',
      arm: 'cloudflared-linux-arm',
      x64: 'cloudflared-linux-amd64',
    };
    const asset = archMap[process.arch];
    if (!asset) {
      return reject(new Error(`Arsitektur ${process.arch} tidak didukung instalasi otomatis.`));
    }
    const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
    const dest = '/usr/local/bin/cloudflared';
    execFile('curl', ['-fsSL', url, '-o', dest], { timeout: 120000 }, (err) => {
      if (err) {
        return reject(new Error(`Gagal mengunduh cloudflared: ${err.message}`));
      }
      try {
        fs.chmodSync(dest, 0o755);
      } catch (chmodErr) {
        return reject(chmodErr);
      }
      logActivity('tunnel', `cloudflared (${asset}) berhasil dipasang ke ${dest}`);
      return resolve({ installed: true, path: dest, message: 'cloudflared berhasil dipasang!' });
    });
  });
}

function stopAllTunnels() {
  for (const [id] of activeProcesses.entries()) {
    stopTunnel(id);
  }
}

module.exports = {
  setIo,
  findBinary,
  checkBinariesAvailability,
  listTunnels,
  getTunnelById,
  createTunnel,
  startTunnel,
  stopTunnel,
  deleteTunnel,
  installCloudflared,
  stopAllTunnels,
};
