const fs = require('fs');
const path = require('path');
const net = require('net');
const { INSTANCES_DIR } = require('../config/env');
const { IS_WINDOWS } = require('../config/platform');
const { getDb, logActivity } = require('../config/database');
const { sanitizeInstanceName, validatePort } = require('../middleware/validateMiddleware');
const pm2Service = require('./pm2Service');

const STARTER_TEMPLATES = {
  'node-web': {
    label: 'Node.js Web Server (HTTP API)',
    runtime: 'node',
    entry_script: 'index.js',
    files: (name, port) => ({
      'index.js': `const http = require('http');

const PORT = Number(process.env.PORT || ${port || 4000});
const INSTANCE_NAME = process.env.INSTANCE_NAME || '${name}';

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, instance: INSTANCE_NAME, uptime: process.uptime() }));
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(\`<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <title>\${INSTANCE_NAME} — NusaServer Instance</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center;
      background-color: #eef2f7;
      background-image:
        radial-gradient(ellipse 72% 58% at 12% 8%, rgba(255, 255, 255, 0.92), transparent 62%),
        radial-gradient(ellipse 68% 54% at 88% 92%, rgba(148, 163, 184, 0.22), transparent 60%),
        linear-gradient(155deg, #f4f6fa 0%, #e9eef5 52%, #e2e8f0 100%);
      color: #0b1220; padding: 24px; }
    .card { position: relative; padding: 32px 34px; border-radius: 30px; max-width: 460px; width: 100%;
      background: linear-gradient(135deg, rgba(255, 255, 255, 0.64) 0%, rgba(255, 255, 255, 0.44) 52%, rgba(255, 255, 255, 0.30) 100%);
      -webkit-backdrop-filter: blur(16px) saturate(195%) brightness(1.04); backdrop-filter: blur(16px) saturate(195%) brightness(1.04);
      box-shadow: 0 20px 46px -12px rgba(15, 23, 42, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.94), inset 0 -1px 1px rgba(15, 23, 42, 0.08); }
    .card::before { content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
      background: linear-gradient(135deg, rgba(255, 255, 255, 0.98), rgba(255, 255, 255, 0.56) 30%, rgba(15, 23, 42, 0.08) 56%, rgba(255, 255, 255, 0.92));
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor;
      mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); mask-composite: exclude; }
    .badge { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 9999px;
      background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.34); color: #046c4e; font-size: 12px; font-weight: 700; }
    h1 { margin: 14px 0 8px; font-size: 1.45rem; letter-spacing: -0.03em; }
    p { margin: 0; color: #293548; font-size: 0.92rem; line-height: 1.55; }
    code { font-family: ui-monospace, monospace; background: rgba(15, 23, 42, 0.06); border: 1px solid rgba(15, 23, 42, 0.10); padding: 2px 8px; border-radius: 8px; color: #0b1220; }
    @media (prefers-color-scheme: dark) {
      body { background-color: #05070b; background-image: radial-gradient(ellipse 72% 58% at 14% 8%, rgba(148, 163, 184, 0.16), transparent 58%), linear-gradient(155deg, #090c13 0%, #05070b 52%, #0b1018 100%); color: #f8fafc; }
      .card { background: linear-gradient(135deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0.06) 52%, rgba(255, 255, 255, 0.03) 100%); box-shadow: 0 24px 52px -12px rgba(0, 0, 0, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.40), inset 0 -1px 1px rgba(0, 0, 0, 0.46); }
      .card::before { background: linear-gradient(135deg, rgba(255, 255, 255, 0.58), rgba(255, 255, 255, 0.18) 30%, rgba(255, 255, 255, 0.06) 56%, rgba(255, 255, 255, 0.52)); }
      .badge { background: rgba(16, 185, 129, 0.18); border-color: rgba(134, 239, 172, 0.34); color: #86efac; }
      p { color: #dce4ef; }
      code { background: rgba(255, 255, 255, 0.08); border-color: rgba(255, 255, 255, 0.14); color: #f8fafc; }
    }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Running on NusaServer</span>
    <h1>\${INSTANCE_NAME}</h1>
    <p>Aktif di port <code>\${PORT}</code> menggunakan Node.js <code>\${process.version}</code>.</p>
  </div>
</body>
</html>\`);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(\`[\${INSTANCE_NAME}] HTTP Server listening on http://0.0.0.0:\${PORT}\`);
});

process.on('SIGTERM', () => {
  console.log('Gracefully shutting down...');
  server.close(() => process.exit(0));
});
`,
      'package.json': JSON.stringify(
        {
          name,
          version: '1.0.0',
          main: 'index.js',
          scripts: { start: 'node index.js' },
        },
        null,
        2
      ),
    }),
  },
  'node-bot': {
    label: 'Node.js Worker / Bot Service',
    runtime: 'node',
    entry_script: 'bot.js',
    files: (name) => ({
      'bot.js': `const INSTANCE_NAME = process.env.INSTANCE_NAME || '${name}';

console.log(\`[\${INSTANCE_NAME}] Bot worker started at \${new Date().toISOString()}\`);

const timer = setInterval(() => {
  console.log(\`[\${INSTANCE_NAME}] Heartbeat OK | Mem: \${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB\`);
}, 15000);

process.on('SIGINT', () => {
  clearInterval(timer);
  console.log(\`[\${INSTANCE_NAME}] Worker stopped.\`);
  process.exit(0);
});
`,
    }),
  },
  'python-web': {
    label: 'Python 3 Web Server',
    runtime: 'python',
    entry_script: 'app.py',
    files: (name, port) => ({
      'app.py': `import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get("PORT", "${port || 4000}"))
INSTANCE = os.environ.get("INSTANCE_NAME", "${name}")

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        payload = {"status": "running", "instance": INSTANCE, "port": PORT, "engine": "python3"}
        self.wfile.write(json.dumps(payload).encode("utf-8"))

if __name__ == "__main__":
    print(f"[{INSTANCE}] Python server starting on port {PORT}", flush=True)
    HTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
`,
    }),
  },
  'static-site': {
    label: 'Static Web Hosting (HTML/CSS/JS)',
    runtime: 'static',
    entry_script: 'index.html',
    files: (name) => ({
      'index.html': `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${name} — NusaServer Static Site</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center;
      background-color: #eef2f7;
      background-image:
        radial-gradient(ellipse 72% 58% at 12% 8%, rgba(255, 255, 255, 0.92), transparent 62%),
        radial-gradient(ellipse 68% 54% at 88% 92%, rgba(148, 163, 184, 0.22), transparent 60%),
        linear-gradient(155deg, #f4f6fa 0%, #e9eef5 52%, #e2e8f0 100%);
      color: #0b1220; padding: 24px; }
    .card { position: relative; padding: 32px 34px; border-radius: 30px; max-width: 460px; width: 100%;
      background: linear-gradient(135deg, rgba(255, 255, 255, 0.64) 0%, rgba(255, 255, 255, 0.44) 52%, rgba(255, 255, 255, 0.30) 100%);
      -webkit-backdrop-filter: blur(16px) saturate(195%) brightness(1.04); backdrop-filter: blur(16px) saturate(195%) brightness(1.04);
      box-shadow: 0 20px 46px -12px rgba(15, 23, 42, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.94), inset 0 -1px 1px rgba(15, 23, 42, 0.08); }
    .card::before { content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
      background: linear-gradient(135deg, rgba(255, 255, 255, 0.98), rgba(255, 255, 255, 0.56) 30%, rgba(15, 23, 42, 0.08) 56%, rgba(255, 255, 255, 0.92));
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor;
      mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); mask-composite: exclude; }
    h1 { margin: 0 0 8px; font-size: 1.45rem; letter-spacing: -0.03em; }
    p { margin: 0; color: #293548; font-size: 0.92rem; line-height: 1.55; }
    @media (prefers-color-scheme: dark) {
      body { background-color: #05070b; background-image: radial-gradient(ellipse 72% 58% at 14% 8%, rgba(148, 163, 184, 0.16), transparent 58%), linear-gradient(155deg, #090c13 0%, #05070b 52%, #0b1018 100%); color: #f8fafc; }
      .card { background: linear-gradient(135deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0.06) 52%, rgba(255, 255, 255, 0.03) 100%); box-shadow: 0 24px 52px -12px rgba(0, 0, 0, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.40), inset 0 -1px 1px rgba(0, 0, 0, 0.46); }
      .card::before { background: linear-gradient(135deg, rgba(255, 255, 255, 0.58), rgba(255, 255, 255, 0.18) 30%, rgba(255, 255, 255, 0.06) 56%, rgba(255, 255, 255, 0.52)); }
      p { color: #dce4ef; }
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>${name}</h1>
    <p>Situs statis ini di-hosting langsung oleh <strong>NusaServer</strong> di Debian proot-distro.</p>
  </div>
</body>
</html>
`,
    }),
  },
  'telegram-bot-mtproto': {
    label: 'Telegram Bot (MTProto 2.0 Layer 225 SDK)',
    runtime: 'node',
    entry_script: 'bot.js',
    files: (name) => ({
      'bot.js': `const path = require('path');
const { MTProtoClient } = require(path.resolve(__dirname, '../../services/telegram/mtproto/client'));
const { TelegramBotSdk, buildInlineKeyboard } = require(path.resolve(__dirname, '../../services/telegram/botSdk'));

const API_ID = Number(process.env.TELEGRAM_API_ID || 0);
const API_HASH = process.env.TELEGRAM_API_HASH || '';
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const DC_ID = Number(process.env.TELEGRAM_DC_ID || 2);

if (!API_ID || !API_HASH || !BOT_TOKEN) {
  console.error('[${name}] Harap isi TELEGRAM_API_ID, TELEGRAM_API_HASH, dan TELEGRAM_BOT_TOKEN di .env');
  process.exit(1);
}

const client = new MTProtoClient({
  apiId: API_ID,
  apiHash: API_HASH,
  dcId: DC_ID,
});
const sdk = new TelegramBotSdk(client);

client.on('update', async (update) => {
  if (update._ === 'updateNewMessage' && update.message && !update.message.out) {
    const msg = update.message;
    if (msg.message === '/start') {
      await sdk.sendMessage(msg.peer_id, '<b>Halo dari ${name}!</b>\\nBot MTProto 2.0 Layer 225 berjalan di NusaServer.', {
        parseMode: 'HTML',
        replyMarkup: buildInlineKeyboard([[{ text: 'Ping', callback_data: 'ping' }]]),
      });
    }
  } else if (update._ === 'updateBotCallbackQuery') {
    await sdk.answerCallbackQuery(update.query_id, { message: 'Pong dari MTProto 2.0!' });
  }
});

(async () => {
  await client.connect(DC_ID);
  const me = await client.signInBot(BOT_TOKEN);
  console.log(\`[${name}] Terhubung sebagai @\${me.username} (ID: \${me.id}) pada DC\${client.dcId}\`);
})().catch((err) => {
  console.error('[${name}] Fatal error:', err.message);
  process.exit(1);
});

process.on('SIGTERM', async () => {
  await client.disconnect();
  process.exit(0);
});
`,
    }),
  },
  'bash-service': {
    label: 'Bash Script / Shell Service',
    runtime: 'bash',
    entry_script: 'start.sh',
    files: (name) => ({
      'start.sh': `#!/usr/bin/env bash
echo "[${name}] Bash service started at $(date)"
while true; do
  echo "[${name}] Alive at $(date '+%H:%M:%S')"
  sleep 20
done
`,
    }),
  },
  'powershell-service': {
    label: 'PowerShell Script Service (Windows / pwsh)',
    runtime: 'powershell',
    entry_script: 'start.ps1',
    files: (name) => ({
      'start.ps1': `Write-Output "[${name}] PowerShell service started at $(Get-Date -Format o)"
while ($true) {
  Write-Output "[${name}] Alive at $(Get-Date -Format 'HH:mm:ss')"
  Start-Sleep -Seconds 20
}
`,
    }),
  },
};

function getInstanceDir(name) {
  const safeName = sanitizeInstanceName(name);
  return path.join(INSTANCES_DIR, safeName);
}

function parseEnvContent(content) {
  const result = {};
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

function readInstanceEnv(name) {
  const envPath = path.join(getInstanceDir(name), '.env');
  if (!fs.existsSync(envPath)) return { raw: '', map: {} };
  const raw = fs.readFileSync(envPath, 'utf8');
  return { raw, map: parseEnvContent(raw) };
}

function writeInstanceEnv(name, rawContent) {
  const dir = getInstanceDir(name);
  fs.mkdirSync(dir, { recursive: true });
  const envPath = path.join(dir, '.env');
  fs.writeFileSync(envPath, String(rawContent || ''), 'utf8');
  return parseEnvContent(rawContent);
}

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const tester = net
      .createServer()
      .once('error', () => resolve(false))
      .once('listening', () => {
        tester.close(() => resolve(true));
      })
      .listen(port, '0.0.0.0');
  });
}

async function suggestAvailablePort(startPort = 4000) {
  const db = getDb();
  const usedRows = db.prepare('SELECT port FROM instances WHERE port IS NOT NULL').all();
  const usedPorts = new Set(usedRows.map((r) => Number(r.port)));
  usedPorts.add(Number(process.env.PORT || 3000));

  for (let port = startPort; port < startPort + 500; port += 1) {
    if (usedPorts.has(port)) continue;
    // eslint-disable-next-line no-await-in-loop
    if (await isPortAvailable(port)) return port;
  }
  return startPort;
}

async function listInstancesWithStatus() {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM instances ORDER BY created_at DESC').all();
  const procs = await pm2Service.listManagedProcesses().catch(() => []);
  const procMap = new Map(procs.map((p) => [p.instanceName, p]));

  return rows.map((row) => {
    const proc = procMap.get(row.name);
    const liveStatus = proc ? proc.normalizedStatus : 'stopped';
    if (row.status !== liveStatus) {
      db.prepare("UPDATE instances SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
        liveStatus,
        row.id
      );
    }
    return {
      ...row,
      status: liveStatus,
      auto_restart: Boolean(row.auto_restart),
      directory: getInstanceDir(row.name),
      metrics: proc || {
        pid: 0,
        cpu: 0,
        memoryMb: 0,
        restarts: 0,
        uptimeMs: 0,
      },
    };
  });
}

async function getInstanceByName(name) {
  const safeName = sanitizeInstanceName(name);
  const db = getDb();
  const row = db.prepare('SELECT * FROM instances WHERE name = ?').get(safeName);
  if (!row) return null;

  const proc = await pm2Service.describeInstance(safeName).catch(() => null);
  const liveStatus = proc ? proc.normalizedStatus : 'stopped';
  if (row.status !== liveStatus) {
    db.prepare("UPDATE instances SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
      liveStatus,
      row.id
    );
  }

  const envData = readInstanceEnv(safeName);
  return {
    ...row,
    status: liveStatus,
    auto_restart: Boolean(row.auto_restart),
    directory: getInstanceDir(safeName),
    envRaw: envData.raw,
    envMap: envData.map,
    metrics: proc || {
      pid: 0,
      cpu: 0,
      memoryMb: 0,
      restarts: 0,
      uptimeMs: 0,
    },
  };
}

async function createInstance(payload) {
  const db = getDb();
  const name = sanitizeInstanceName(payload.name);
  const displayName = String(payload.displayName || name).trim().slice(0, 60) || name;
  const description = String(payload.description || '').trim().slice(0, 200);
  const templateKey = payload.template || 'node-web';
  const template = STARTER_TEMPLATES[templateKey];

  const existing = db.prepare('SELECT id FROM instances WHERE name = ?').get(name);
  if (existing) {
    throw new Error(`Instance "${name}" sudah terdaftar.`);
  }

  let port = validatePort(payload.port);
  if (port) {
    const portUsed = db.prepare('SELECT name FROM instances WHERE port = ?').get(port);
    if (portUsed) {
      throw new Error(`Port ${port} sudah digunakan oleh instance "${portUsed.name}".`);
    }
  } else if (
    templateKey !== 'node-bot' &&
    templateKey !== 'bash-service' &&
    templateKey !== 'powershell-service' &&
    templateKey !== 'telegram-bot-mtproto'
  ) {
    port = await suggestAvailablePort(4000);
  }

  const runtime = payload.runtime || template?.runtime || 'node';
  const entryScript = String(payload.entryScript || template?.entry_script || 'index.js').trim();
  const args = String(payload.args || '').trim();
  const autoRestart = payload.autoRestart === false || payload.autoRestart === 'false' || payload.autoRestart === '0' ? 0 : 1;
  const maxMemoryMb = Math.max(32, Math.min(4096, Number(payload.maxMemoryMb || 256) || 256));

  const instanceDir = getInstanceDir(name);
  fs.mkdirSync(instanceDir, { recursive: true });
  pm2Service.ensureInstanceLogPaths(name);

  if (template && typeof template.files === 'function') {
    const files = template.files(name, port);
    for (const [relFile, content] of Object.entries(files)) {
      const targetFile = path.join(instanceDir, relFile);
      if (!fs.existsSync(targetFile)) {
        fs.writeFileSync(targetFile, content, 'utf8');
        if (relFile.endsWith('.sh') && !IS_WINDOWS) {
          try {
            fs.chmodSync(targetFile, 0o755);
          } catch (_) {
            // ignore chmod issues on non-POSIX filesystems
          }
        }
      }
    }
  }

  const defaultEnv = [
    `# Environment variables for ${name}`,
    `INSTANCE_NAME=${name}`,
    port ? `PORT=${port}` : '# PORT=4000',
    `NODE_ENV=production`,
  ].join('\n') + '\n';
  writeInstanceEnv(name, payload.envRaw || defaultEnv);

  db.prepare(
    `INSERT INTO instances (name, display_name, description, runtime, entry_script, args, port, auto_restart, max_memory_mb, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'stopped')`
  ).run(name, displayName, description, runtime, entryScript, args, port, autoRestart, maxMemoryMb);

  logActivity('instance', `Instance baru dibuat: ${name} (${runtime}${port ? `, port ${port}` : ''})`);

  const created = await getInstanceByName(name);
  if (payload.autoStart) {
    await startInstanceByName(name);
    return getInstanceByName(name);
  }
  return created;
}

async function updateInstanceConfig(name, payload) {
  const safeName = sanitizeInstanceName(name);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM instances WHERE name = ?').get(safeName);
  if (!existing) throw new Error('Instance tidak ditemukan.');

  const displayName = String(payload.displayName || existing.display_name).trim().slice(0, 60);
  const description = String(payload.description ?? existing.description).trim().slice(0, 200);
  const runtime = payload.runtime || existing.runtime;
  const entryScript = String(payload.entryScript || existing.entry_script).trim();
  const args = String(payload.args ?? existing.args).trim();
  const port = payload.port !== undefined ? validatePort(payload.port) : existing.port;
  const autoRestart =
    payload.autoRestart !== undefined
      ? payload.autoRestart === true || payload.autoRestart === 'true' || payload.autoRestart === '1' || payload.autoRestart === 1
        ? 1
        : 0
      : existing.auto_restart;
  const maxMemoryMb =
    payload.maxMemoryMb !== undefined
      ? Math.max(32, Math.min(4096, Number(payload.maxMemoryMb) || 256))
      : existing.max_memory_mb;

  if (port) {
    const conflict = db.prepare('SELECT name FROM instances WHERE port = ? AND name != ?').get(port, safeName);
    if (conflict) {
      throw new Error(`Port ${port} sudah digunakan oleh instance "${conflict.name}".`);
    }
  }

  db.prepare(
    `UPDATE instances
     SET display_name = ?, description = ?, runtime = ?, entry_script = ?, args = ?, port = ?, auto_restart = ?, max_memory_mb = ?, updated_at = datetime('now')
     WHERE name = ?`
  ).run(displayName, description, runtime, entryScript, args, port, autoRestart, maxMemoryMb, safeName);

  if (payload.envRaw !== undefined) {
    writeInstanceEnv(safeName, payload.envRaw);
  }

  logActivity('instance', `Konfigurasi instance diperbarui: ${safeName}`);
  return getInstanceByName(safeName);
}

async function startInstanceByName(name) {
  const instance = await getInstanceByName(name);
  if (!instance) throw new Error('Instance tidak ditemukan.');
  await pm2Service.startInstance(instance, instance.envMap);
  const db = getDb();
  db.prepare("UPDATE instances SET status = 'running', updated_at = datetime('now') WHERE name = ?").run(
    instance.name
  );
  logActivity('process', `Instance dijalankan: ${instance.name}`);
  return getInstanceByName(instance.name);
}

async function stopInstanceByName(name) {
  const instance = await getInstanceByName(name);
  if (!instance) throw new Error('Instance tidak ditemukan.');
  await pm2Service.stopInstance(instance.name);
  const db = getDb();
  db.prepare("UPDATE instances SET status = 'stopped', updated_at = datetime('now') WHERE name = ?").run(
    instance.name
  );
  logActivity('process', `Instance dihentikan: ${instance.name}`);
  return getInstanceByName(instance.name);
}

async function restartInstanceByName(name) {
  const instance = await getInstanceByName(name);
  if (!instance) throw new Error('Instance tidak ditemukan.');
  await pm2Service.restartInstance(instance, instance.envMap);
  const db = getDb();
  db.prepare("UPDATE instances SET status = 'running', updated_at = datetime('now') WHERE name = ?").run(
    instance.name
  );
  logActivity('process', `Instance di-restart: ${instance.name}`);
  return getInstanceByName(instance.name);
}

async function deleteInstanceByName(name) {
  const safeName = sanitizeInstanceName(name);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM instances WHERE name = ?').get(safeName);
  if (!existing) throw new Error('Instance tidak ditemukan.');

  await pm2Service.deleteInstanceProcess(safeName).catch(() => {});
  const dir = getInstanceDir(safeName);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  db.prepare('DELETE FROM instances WHERE name = ?').run(safeName);
  logActivity('instance', `Instance dihapus: ${safeName}`);
  return true;
}

module.exports = {
  STARTER_TEMPLATES,
  getInstanceDir,
  parseEnvContent,
  readInstanceEnv,
  writeInstanceEnv,
  suggestAvailablePort,
  listInstancesWithStatus,
  getInstanceByName,
  createInstance,
  updateInstanceConfig,
  startInstanceByName,
  stopInstanceByName,
  restartInstanceByName,
  deleteInstanceByName,
};
