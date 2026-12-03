const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const { IS_WINDOWS, resolvePowerShellBinary, resolveCmdBinary } = require('../../config/platform');
const systemMonitorService = require('../systemMonitorService');
const instanceService = require('../instanceService');
const tunnelService = require('../tunnelService');
const fileManagerService = require('../fileManagerService');
const androidService = require('../androidService');
const logStreamService = require('../logStreamService');
const { getRecentActivity, logActivity } = require('../../config/database');
const { escapeHtml } = require('./entityParser');
const { toJsonSafe, fromJsonSafe } = require('./mtproto/tlCodec');

const NUSASERVER_BOT_COMMANDS = [
  { command: 'start', description: 'Buka dashboard kontrol NusaServer' },
  { command: 'menu', description: 'Tampilkan menu tombol interaktif' },
  { command: 'status', description: 'Telemetri CPU, RAM, Storage & Uptime' },
  { command: 'instances', description: 'Kelola Mini-VPS / PM2 Instances' },
  { command: 'logs', description: 'Lihat log terbaru instance (/logs <nama>)' },
  { command: 'tunnels', description: 'Kelola Public Tunnels (cloudflared/ngrok)' },
  { command: 'files', description: 'Jelajahi file instance (/files <nama> [path])' },
  { command: 'cat', description: 'Baca isi file teks (/cat <nama> <path>)' },
  { command: 'download', description: 'Unduh file instance ke Telegram (hingga 2GB)' },
  { command: 'wakelock', description: 'Kontrol Android Termux Wake-Lock (on/off)' },
  { command: 'android', description: 'Status Android PRoot & Battery checklist' },
  { command: 'activity', description: 'Log audit & aktivitas panel terbaru' },
  { command: 'exec', description: 'Jalankan perintah shell Debian (Admin)' },
  { command: 'rpc', description: 'Eksekusi method TL-Schema Layer 225 langsung' },
  { command: 'whoami', description: 'Tampilkan Telegram User & Chat ID Anda' },
  { command: 'help', description: 'Panduan lengkap perintah bot NusaServer' },
];

function parseAllowedChatIds(raw) {
  return String(raw || '')
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function isAuthorizedUser(botRecord, chatId, fromId) {
  const allowed = parseAllowedChatIds(botRecord.allowed_chat_ids);
  if (allowed.length === 0) return false;
  if (allowed.includes('*')) return true;
  const set = new Set(allowed);
  return set.has(String(chatId)) || (fromId && set.has(String(fromId)));
}

function buildMainMenuMarkup() {
  return {
    inline_keyboard: [
      [
        { text: '📊 Status Sistem', callback_data: 'nusa:status' },
        { text: '🖥️ Instances', callback_data: 'nusa:instances' },
      ],
      [
        { text: '🌐 Tunnels', callback_data: 'nusa:tunnels' },
        { text: '🔋 Wake-Lock', callback_data: 'nusa:android' },
      ],
      [
        { text: '📜 Aktivitas', callback_data: 'nusa:activity' },
        { text: '❓ Bantuan', callback_data: 'nusa:help' },
      ],
    ],
  };
}

async function formatStatusText() {
  const snap = await systemMonitorService.collectMetricsSnapshot();
  const lines = [
    `<b>🖥️ NusaServer Live Telemetry</b>`,
    ``,
    `• <b>CPU:</b> <code>${snap.cpu.percent}%</code> (${snap.cpu.cores} core) | Load: <code>${snap.cpu.loadAvg.join(' / ')}</code>`,
    `• <b>RAM:</b> <code>${snap.ram.percent}%</code> (${escapeHtml(snap.ram.usedText)} / ${escapeHtml(snap.ram.totalText)})`,
    `• <b>Disk:</b> <code>${snap.storage.percent}%</code> (${escapeHtml(snap.storage.usedText)} / ${escapeHtml(snap.storage.totalText)})`,
    `• <b>Instances:</b> <code>${snap.instances.running}</code> aktif / <code>${snap.instances.total}</code> total`,
    `• <b>OS Uptime:</b> <code>${escapeHtml(snap.uptime.systemText)}</code> | Panel: <code>${escapeHtml(snap.uptime.panelText)}</code>`,
    `• <b>Host:</b> <code>${escapeHtml(snap.environment.distro)}</code> (${escapeHtml(snap.environment.arch)})`,
    `• <b>Node.js:</b> <code>${escapeHtml(snap.environment.nodeVersion)}</code>`,
  ];
  if (snap.cpu.topProcess) {
    lines.push(`• <b>Top Process:</b> <code>${escapeHtml(snap.cpu.topProcess.comm)}</code> (${snap.cpu.topProcess.cpu}%)`);
  }
  lines.push(``, `<i>Update: ${escapeHtml(snap.label)}</i>`);
  return lines.join('\n');
}

async function formatInstancesView() {
  const instances = await instanceService.listInstancesWithStatus();
  if (instances.length === 0) {
    return {
      text: '<b>🖥️ Instances Mini-VPS</b>\n\nBelum ada instance terdaftar di NusaServer.',
      markup: {
        inline_keyboard: [[{ text: '⬅️ Menu Utama', callback_data: 'nusa:menu' }]],
      },
    };
  }

  const lines = ['<b>🖥️ Daftar Instances Mini-VPS</b>', ''];
  const rows = [];
  for (const inst of instances.slice(0, 12)) {
    const icon = inst.status === 'running' || inst.status === 'online' ? '🟢' : '🔴';
    lines.push(
      `${icon} <b>${escapeHtml(inst.display_name)}</b> (<code>${escapeHtml(inst.name)}</code>)\n` +
        `   Runtime: <code>${escapeHtml(inst.runtime)}</code> | Port: <code>${inst.port || '-'}</code> | Status: <code>${escapeHtml(inst.status)}</code>`
    );
    rows.push([
      { text: `${icon} ${inst.name}`, callback_data: `nusa:inst_detail:${inst.name}` },
      { text: '▶️', callback_data: `nusa:inst_start:${inst.name}` },
      { text: '🔄', callback_data: `nusa:inst_restart:${inst.name}` },
      { text: '⏹️', callback_data: `nusa:inst_stop:${inst.name}` },
    ]);
  }
  rows.push([
    { text: '🔄 Refresh', callback_data: 'nusa:instances' },
    { text: '⬅️ Menu', callback_data: 'nusa:menu' },
  ]);

  return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
}

async function formatInstanceDetailView(name) {
  const inst = await instanceService.getInstanceByName(name);
  if (!inst) {
    return {
      text: `❌ Instance <code>${escapeHtml(name)}</code> tidak ditemukan.`,
      markup: { inline_keyboard: [[{ text: '⬅️ Daftar Instances', callback_data: 'nusa:instances' }]] },
    };
  }
  const icon = inst.status === 'running' || inst.status === 'online' ? '🟢' : '🔴';
  const text = [
    `${icon} <b>${escapeHtml(inst.display_name)}</b> (<code>${escapeHtml(inst.name)}</code>)`,
    ``,
    `• <b>Status:</b> <code>${escapeHtml(inst.status)}</code>`,
    `• <b>Runtime:</b> <code>${escapeHtml(inst.runtime)}</code> (<code>${escapeHtml(inst.entry_script)}</code>)`,
    `• <b>Port:</b> <code>${inst.port || '-'}</code>`,
    `• <b>CPU / RAM:</b> <code>${inst.metrics?.cpu || 0}%</code> / <code>${inst.metrics?.memoryMb || 0} MB</code>`,
    `• <b>PID / Restarts:</b> <code>${inst.metrics?.pid || 0}</code> / <code>${inst.metrics?.restarts || 0}</code>`,
  ].join('\n');

  const markup = {
    inline_keyboard: [
      [
        { text: '▶️ Start', callback_data: `nusa:inst_start:${inst.name}` },
        { text: '🔄 Restart', callback_data: `nusa:inst_restart:${inst.name}` },
        { text: '⏹️ Stop', callback_data: `nusa:inst_stop:${inst.name}` },
      ],
      [
        { text: '📄 Logs', callback_data: `nusa:inst_logs:${inst.name}` },
        { text: '📁 Files', callback_data: `nusa:inst_files:${inst.name}` },
      ],
      [{ text: '⬅️ Kembali ke Instances', callback_data: 'nusa:instances' }],
    ],
  };

  return { text, markup };
}

function formatTunnelsView() {
  const tunnels = tunnelService.listTunnels();
  if (tunnels.length === 0) {
    return {
      text: '<b>🌐 Public Tunnels</b>\n\nBelum ada konfigurasi tunnel terdaftar.',
      markup: { inline_keyboard: [[{ text: '⬅️ Menu Utama', callback_data: 'nusa:menu' }]] },
    };
  }
  const lines = ['<b>🌐 Daftar Public Tunnels</b>', ''];
  const rows = [];
  for (const t of tunnels.slice(0, 10)) {
    const icon = t.status === 'running' ? '🟢' : '⚪';
    lines.push(
      `${icon} <b>${escapeHtml(t.name)}</b> (<code>${escapeHtml(t.provider)} :${t.local_port}</code>)` +
        (t.public_url ? `\n   🔗 ${escapeHtml(t.public_url)}` : '')
    );
    rows.push([
      { text: `${icon} ${t.name}`, callback_data: 'nusa:tunnels' },
      { text: '▶️ Start', callback_data: `nusa:tunnel_start:${t.id}` },
      { text: '⏹️ Stop', callback_data: `nusa:tunnel_stop:${t.id}` },
    ]);
  }
  rows.push([
    { text: '🔄 Refresh', callback_data: 'nusa:tunnels' },
    { text: '⬅️ Menu', callback_data: 'nusa:menu' },
  ]);
  return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
}

function formatAndroidView() {
  const st = androidService.getAndroidEnvironmentStatus();
  const hostLabel = st.isProot
    ? 'Ya (Debian PRoot)'
    : st.isWindows
      ? 'Tidak (Windows Host)'
      : 'Tidak (Linux Host)';
  const text = [
    `<b>🔋 ${st.isWindows ? 'Windows Host &amp; Keep-Awake Status' : 'Android &amp; Termux PRoot Status'}</b>`,
    ``,
    `• <b>Lingkungan PRoot:</b> <code>${hostLabel}</code>`,
    `• <b>Arsitektur:</b> <code>${escapeHtml(st.arch)}</code>`,
    `• <b>Status Wake-Lock:</b> <code>${escapeHtml(st.wakeLockState)}</code>`,
    `• <b>Engine Wake-Lock:</b> <code>${st.wakeLockToolAvailable ? escapeHtml(st.wakeLockToolPath) : 'Tidak ditemukan'}</code>`,
    `• <b>Optimasi Daya OK:</b> <code>${st.batteryIgnoredConfirmed ? 'Terkonfirmasi' : 'Belum'}</code>`,
  ].join('\n');

  const markup = {
    inline_keyboard: [
      [
        { text: '🔒 Aktifkan Wake-Lock', callback_data: 'nusa:wakelock_on' },
        { text: '🔓 Lepaskan Wake-Lock', callback_data: 'nusa:wakelock_off' },
      ],
      [{ text: '⬅️ Menu Utama', callback_data: 'nusa:menu' }],
    ],
  };
  return { text, markup };
}

function formatActivityText() {
  const acts = getRecentActivity(12);
  if (!acts.length) return '<b>📜 Aktivitas Terbaru</b>\n\nBelum ada catatan aktivitas.';
  const lines = ['<b>📜 12 Aktivitas Terbaru Panel</b>', ''];
  for (const a of acts) {
    lines.push(`• <code>[${escapeHtml(a.category)}]</code> ${escapeHtml(a.message)} <i>(${escapeHtml(a.created_at)})</i>`);
  }
  return lines.join('\n');
}

function formatHelpText(allowShell) {
  return [
    `<b>📘 Panduan Bot Kontrol NusaServer (MTProto Layer 225)</b>`,
    ``,
    `<code>/start</code>, <code>/menu</code> — Dashboard interaktif`,
    `<code>/status</code> — Telemetri CPU, RAM, Disk, Uptime`,
    `<code>/instances</code> — Daftar &amp; kontrol Mini-VPS PM2`,
    `<code>/start_instance &lt;nama&gt;</code> — Jalankan instance`,
    `<code>/stop_instance &lt;nama&gt;</code> — Hentikan instance`,
    `<code>/restart_instance &lt;nama&gt;</code> — Restart instance`,
    `<code>/logs &lt;nama&gt; [baris]</code> — Lihat log stdout/stderr`,
    `<code>/tunnels</code> — Daftar &amp; kontrol Public Tunnel`,
    `<code>/files &lt;instance&gt; [path]</code> — Daftar file dalam sandbox`,
    `<code>/cat &lt;instance&gt; &lt;path&gt;</code> — Baca isi file teks`,
    `<code>/download &lt;instance&gt; &lt;path&gt;</code> — Unduh file langsung ke Telegram`,
    `<code>/wakelock [on|off]</code> — Kontrol Termux Wake-Lock`,
    `<code>/android</code> — Info Android PRoot`,
    `<code>/activity</code> — Log audit terbaru`,
    `<code>/rpc &lt;method&gt; [json]</code> — Panggil method TL-Schema Layer 225`,
    allowShell
      ? `<code>/exec &lt;perintah&gt;</code> — Jalankan shell Debian (Aktif)`
      : `<code>/exec</code> — <i>Nonaktif (aktifkan di Pengaturan Bot Panel)</i>`,
    `<code>/whoami</code> — Tampilkan ID Telegram Anda`,
  ].join('\n');
}

function execShellCommand(cmd, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const shell = IS_WINDOWS
      ? resolvePowerShellBinary() || resolveCmdBinary() || 'powershell.exe'
      : fs.existsSync('/bin/bash')
        ? '/bin/bash'
        : '/bin/sh';
    exec(
      cmd,
      {
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
        shell,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        resolve({
          code: err ? err.code || 1 : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          timedOut: Boolean(err && err.killed),
        });
      }
    );
  });
}

async function handleNusaCommand({ botRecord, sender, chatId, fromId, text, replyToMsgId }) {
  const trimmed = String(text || '').trim();
  if (!trimmed.startsWith('/')) return false;

  const firstSpace = trimmed.indexOf(' ');
  const rawCmd = (firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)).split('@')[0].toLowerCase();
  const restArgs = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();
  const args = restArgs ? restArgs.split(/\s+/) : [];

  // /whoami is always available so admin can obtain their Chat/User ID for whitelisting
  if (rawCmd === '/whoami' || rawCmd === '/id') {
    const auth = isAuthorizedUser(botRecord, chatId, fromId);
    await sender.sendMessage(
      chatId,
      `<b>🆔 Identitas Telegram Anda</b>\n\n` +
        `• <b>Chat ID:</b> <code>${escapeHtml(String(chatId))}</code>\n` +
        `• <b>User ID:</b> <code>${escapeHtml(String(fromId || chatId))}</code>\n` +
        `• <b>Status Akses Panel:</b> ${auth ? '✅ Terotorisasi (Admin)' : '🔒 Belum terdaftar di Allowed Chat IDs'}`,
      { parseMode: 'HTML', replyToMsgId }
    );
    return true;
  }

  if (!botRecord.control_enabled) return false;

  if (!isAuthorizedUser(botRecord, chatId, fromId)) {
    await sender.sendMessage(
      chatId,
      `🔒 <b>Akses Ditolak</b>\n\nID Anda (<code>${escapeHtml(String(fromId || chatId))}</code>) belum terdaftar pada daftar <i>Allowed Chat IDs</i> di panel NusaServer.\nTambahkan ID ini melalui halaman <b>Telegram Bot</b> pada panel web.`,
      { parseMode: 'HTML', replyToMsgId }
    );
    return true;
  }

  if (rawCmd === '/start' || rawCmd === '/menu') {
    await sender.sendMessage(
      chatId,
      `<b>⚡ NusaServer Control Panel</b>\n\nBot terhubung dengan <b>NusaServer Mini-VPS</b>.\nPilih menu di bawah untuk memantau dan mengendalikan server Anda secara real-time:`,
      { parseMode: 'HTML', replyMarkup: buildMainMenuMarkup(), replyToMsgId }
    );
    return true;
  }

  if (rawCmd === '/help') {
    await sender.sendMessage(chatId, formatHelpText(Boolean(botRecord.allow_shell_exec)), {
      parseMode: 'HTML',
      replyMarkup: buildMainMenuMarkup(),
      replyToMsgId,
    });
    return true;
  }

  if (rawCmd === '/status' || rawCmd === '/metrics' || rawCmd === '/monitor') {
    const statusText = await formatStatusText();
    await sender.sendMessage(chatId, statusText, {
      parseMode: 'HTML',
      replyMarkup: {
        inline_keyboard: [
          [
            { text: '🔄 Refresh', callback_data: 'nusa:status' },
            { text: '🖥️ Instances', callback_data: 'nusa:instances' },
          ],
          [{ text: '⬅️ Menu Utama', callback_data: 'nusa:menu' }],
        ],
      },
      replyToMsgId,
    });
    return true;
  }

  if (rawCmd === '/instances') {
    const view = await formatInstancesView();
    await sender.sendMessage(chatId, view.text, { parseMode: 'HTML', replyMarkup: view.markup, replyToMsgId });
    return true;
  }

  if (rawCmd === '/start_instance' || rawCmd === '/stop_instance' || rawCmd === '/restart_instance') {
    const name = args[0];
    if (!name) {
      await sender.sendMessage(chatId, `Gunakan: <code>${rawCmd} &lt;nama-instance&gt;</code>`, { parseMode: 'HTML' });
      return true;
    }
    try {
      let inst;
      if (rawCmd === '/start_instance') inst = await instanceService.startInstanceByName(name);
      else if (rawCmd === '/stop_instance') inst = await instanceService.stopInstanceByName(name);
      else inst = await instanceService.restartInstanceByName(name);
      await sender.sendMessage(
        chatId,
        `✅ Perintah <code>${rawCmd}</code> berhasil untuk <b>${escapeHtml(inst.name)}</b> (status: <code>${escapeHtml(inst.status)}</code>).`,
        { parseMode: 'HTML', replyToMsgId }
      );
    } catch (err) {
      await sender.sendMessage(chatId, `❌ Gagal: ${escapeHtml(err.message)}`, { parseMode: 'HTML', replyToMsgId });
    }
    return true;
  }

  if (rawCmd === '/logs') {
    const name = args[0];
    const limit = Math.max(5, Math.min(80, Number(args[1]) || 25));
    if (!name) {
      await sender.sendMessage(chatId, 'Gunakan: <code>/logs &lt;nama-instance&gt; [jumlah_baris]</code>', { parseMode: 'HTML' });
      return true;
    }
    try {
      const logs = logStreamService.getRecentInstanceLogs(name, limit);
      const outLines = (logs.out || []).slice(-limit).map((l) => l.line).join('\n');
      const errLines = (logs.err || []).slice(-10).map((l) => l.line).join('\n');
      let body = `<b>📄 Logs: ${escapeHtml(name)}</b>\n`;
      if (outLines) body += `\n<b>STDOUT:</b>\n<pre>${escapeHtml(outLines.slice(-2600))}</pre>`;
      if (errLines) body += `\n<b>STDERR:</b>\n<pre>${escapeHtml(errLines.slice(-1000))}</pre>`;
      if (!outLines && !errLines) body += '\n<i>Belum ada output log.</i>';
      await sender.sendMessage(chatId, body, { parseMode: 'HTML', replyToMsgId });
    } catch (err) {
      await sender.sendMessage(chatId, `❌ Gagal membaca log: ${escapeHtml(err.message)}`, { parseMode: 'HTML' });
    }
    return true;
  }

  if (rawCmd === '/tunnels') {
    const view = formatTunnelsView();
    await sender.sendMessage(chatId, view.text, { parseMode: 'HTML', replyMarkup: view.markup, replyToMsgId });
    return true;
  }

  if (rawCmd === '/tunnel_start' || rawCmd === '/tunnel_stop') {
    const id = args[0];
    if (!id) {
      await sender.sendMessage(chatId, `Gunakan: <code>${rawCmd} &lt;id&gt;</code>`, { parseMode: 'HTML' });
      return true;
    }
    try {
      const tunnel = rawCmd === '/tunnel_start' ? tunnelService.startTunnel(id) : tunnelService.stopTunnel(id);
      await sender.sendMessage(
        chatId,
        `✅ Tunnel <b>${escapeHtml(tunnel.name)}</b> -> status: <code>${escapeHtml(tunnel.status)}</code>` +
          (tunnel.public_url ? `\n🔗 ${escapeHtml(tunnel.public_url)}` : ''),
        { parseMode: 'HTML', replyToMsgId }
      );
    } catch (err) {
      await sender.sendMessage(chatId, `❌ Gagal: ${escapeHtml(err.message)}`, { parseMode: 'HTML' });
    }
    return true;
  }

  if (rawCmd === '/files') {
    const instName = args[0];
    const relPath = args.slice(1).join(' ');
    if (!instName) {
      await sender.sendMessage(chatId, 'Gunakan: <code>/files &lt;instance&gt; [subpath]</code>', { parseMode: 'HTML' });
      return true;
    }
    try {
      const listing = fileManagerService.listDirectory(instName, relPath);
      const lines = [`<b>📁 ${escapeHtml(instName)}/${escapeHtml(listing.currentPath || '')}</b>`, ''];
      if (listing.entries.length === 0) {
        lines.push('<i>Direktori kosong.</i>');
      } else {
        for (const e of listing.entries.slice(0, 40)) {
          lines.push(`${e.isDirectory ? '📁' : '📄'} <code>${escapeHtml(e.path)}</code>${e.isDirectory ? '/' : ` (${e.size} B)`}`);
        }
      }
      await sender.sendMessage(chatId, lines.join('\n'), { parseMode: 'HTML', replyToMsgId });
    } catch (err) {
      await sender.sendMessage(chatId, `❌ ${escapeHtml(err.message)}`, { parseMode: 'HTML' });
    }
    return true;
  }

  if (rawCmd === '/cat') {
    const instName = args[0];
    const relPath = args.slice(1).join(' ');
    if (!instName || !relPath) {
      await sender.sendMessage(chatId, 'Gunakan: <code>/cat &lt;instance&gt; &lt;path&gt;</code>', { parseMode: 'HTML' });
      return true;
    }
    try {
      const file = fileManagerService.readInstanceFile(instName, relPath);
      const snippet = file.content.slice(0, 3500);
      await sender.sendMessage(
        chatId,
        `<b>📄 ${escapeHtml(instName)}/${escapeHtml(file.path)}</b> (${file.size} B)\n<pre>${escapeHtml(snippet)}</pre>`,
        { parseMode: 'HTML', replyToMsgId }
      );
    } catch (err) {
      await sender.sendMessage(chatId, `❌ ${escapeHtml(err.message)}`, { parseMode: 'HTML' });
    }
    return true;
  }

  if (rawCmd === '/download') {
    const instName = args[0];
    const relPath = args.slice(1).join(' ');
    if (!instName || !relPath) {
      await sender.sendMessage(chatId, 'Gunakan: <code>/download &lt;instance&gt; &lt;path&gt;</code>', { parseMode: 'HTML' });
      return true;
    }
    try {
      const { targetPath, relativePath } = fileManagerService.resolveSandboxedPath(instName, relPath);
      if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
        throw new Error('File tidak ditemukan atau merupakan direktori.');
      }
      await sender.sendDocument(chatId, targetPath, {
        fileName: path.basename(targetPath),
        caption: `📦 <code>${escapeHtml(instName)}/${escapeHtml(relativePath)}</code>`,
        parseMode: 'HTML',
        replyToMsgId,
      });
    } catch (err) {
      await sender.sendMessage(chatId, `❌ Gagal mengunduh file: ${escapeHtml(err.message)}`, { parseMode: 'HTML' });
    }
    return true;
  }

  if (rawCmd === '/wakelock') {
    const mode = (args[0] || '').toLowerCase();
    if (mode !== 'on' && mode !== 'off') {
      const view = formatAndroidView();
      await sender.sendMessage(chatId, view.text, { parseMode: 'HTML', replyMarkup: view.markup, replyToMsgId });
      return true;
    }
    const res = await androidService.toggleWakeLock(mode === 'on');
    await sender.sendMessage(
      chatId,
      `${res.executed ? '✅' : '⚠️'} <b>Wake-Lock (${escapeHtml(res.state)})</b>\n${escapeHtml(res.message)}`,
      { parseMode: 'HTML', replyToMsgId }
    );
    return true;
  }

  if (rawCmd === '/android') {
    const view = formatAndroidView();
    await sender.sendMessage(chatId, view.text, { parseMode: 'HTML', replyMarkup: view.markup, replyToMsgId });
    return true;
  }

  if (rawCmd === '/activity') {
    await sender.sendMessage(chatId, formatActivityText(), {
      parseMode: 'HTML',
      replyMarkup: { inline_keyboard: [[{ text: '🔄 Refresh', callback_data: 'nusa:activity' }, { text: '⬅️ Menu', callback_data: 'nusa:menu' }]] },
      replyToMsgId,
    });
    return true;
  }

  if (rawCmd === '/exec' || rawCmd === '/shell') {
    if (!botRecord.allow_shell_exec) {
      await sender.sendMessage(
        chatId,
        '🔒 <b>Shell Exec Nonaktif</b>\nAktifkan opsi <i>Izinkan /exec Shell</i> pada pengaturan bot di panel web NusaServer jika Anda membutuhkannya.',
        { parseMode: 'HTML', replyToMsgId }
      );
      return true;
    }
    if (!restArgs) {
      await sender.sendMessage(chatId, 'Gunakan: <code>/exec &lt;perintah bash&gt;</code>', { parseMode: 'HTML' });
      return true;
    }
    logActivity('telegram', `Bot "${botRecord.name}" menjalankan /exec dari chat ${chatId}: ${restArgs.slice(0, 120)}`);
    const result = await execShellCommand(restArgs);
    const combined = [result.stdout, result.stderr ? `\n[STDERR]\n${result.stderr}` : ''].join('').trim() || '(tidak ada output)';
    if (combined.length > 3500 && typeof sender.sendDocument === 'function') {
      await sender.sendDocument(chatId, Buffer.from(combined, 'utf8'), {
        fileName: 'exec-output.txt',
        caption: `💻 <code>exit ${result.code}</code>${result.timedOut ? ' (timeout)' : ''}`,
        parseMode: 'HTML',
        replyToMsgId,
      });
    } else {
      await sender.sendMessage(
        chatId,
        `<b>💻 Exit ${result.code}${result.timedOut ? ' (timeout)' : ''}</b>\n<pre>${escapeHtml(combined.slice(0, 3600))}</pre>`,
        { parseMode: 'HTML', replyToMsgId }
      );
    }
    return true;
  }

  if (rawCmd === '/rpc') {
    if (!sender.invoke) {
      await sender.sendMessage(chatId, '⚠️ Perintah <code>/rpc</code> hanya tersedia pada mode <b>MTProto 2.0 Native</b>.', { parseMode: 'HTML' });
      return true;
    }
    const method = args[0];
    const jsonRaw = restArgs.slice((method || '').length).trim();
    if (!method) {
      await sender.sendMessage(
        chatId,
        'Gunakan: <code>/rpc &lt;method&gt; [json_params]</code>\nContoh: <code>/rpc help.getConfig {}</code>',
        { parseMode: 'HTML' }
      );
      return true;
    }
    try {
      const parsedParams = jsonRaw ? fromJsonSafe(JSON.parse(jsonRaw)) : {};
      const rpcRes = await sender.invoke(method, parsedParams);
      const formatted = JSON.stringify(toJsonSafe(rpcRes), null, 2);
      await sender.sendMessage(
        chatId,
        `<b>⚡ RPC ${escapeHtml(method)}</b>\n<pre>${escapeHtml(formatted.slice(0, 3500))}</pre>`,
        { parseMode: 'HTML', replyToMsgId }
      );
    } catch (err) {
      await sender.sendMessage(chatId, `❌ RPC Error: ${escapeHtml(err.message)}`, { parseMode: 'HTML', replyToMsgId });
    }
    return true;
  }

  return false;
}

async function handleNusaCallback({ botRecord, sender, queryId, chatId, messageId, fromId, data }) {
  const payload = String(data || '');
  if (!payload.startsWith('nusa:')) return false;
  if (!botRecord.control_enabled) return false;

  if (!isAuthorizedUser(botRecord, chatId, fromId)) {
    await sender.answerCallbackQuery(queryId, { message: 'Akses ditolak: Anda bukan admin panel.', alert: true }).catch(() => {});
    return true;
  }

  try {
    if (payload === 'nusa:menu') {
      await sender.editMessage(
        chatId,
        messageId,
        `<b>⚡ NusaServer Control Panel</b>\n\nPilih menu untuk mengendalikan Mini-VPS Anda:`,
        { parseMode: 'HTML', replyMarkup: buildMainMenuMarkup() }
      );
      await sender.answerCallbackQuery(queryId, { message: 'Menu utama' });
      return true;
    }

    if (payload === 'nusa:status') {
      const text = await formatStatusText();
      await sender.editMessage(chatId, messageId, text, {
        parseMode: 'HTML',
        replyMarkup: {
          inline_keyboard: [
            [
              { text: '🔄 Refresh', callback_data: 'nusa:status' },
              { text: '🖥️ Instances', callback_data: 'nusa:instances' },
            ],
            [{ text: '⬅️ Menu Utama', callback_data: 'nusa:menu' }],
          ],
        },
      });
      await sender.answerCallbackQuery(queryId, { message: 'Telemetri diperbarui' });
      return true;
    }

    if (payload === 'nusa:instances') {
      const view = await formatInstancesView();
      await sender.editMessage(chatId, messageId, view.text, { parseMode: 'HTML', replyMarkup: view.markup });
      await sender.answerCallbackQuery(queryId, { message: 'Daftar instance diperbarui' });
      return true;
    }

    if (payload.startsWith('nusa:inst_detail:')) {
      const name = payload.slice('nusa:inst_detail:'.length);
      const view = await formatInstanceDetailView(name);
      await sender.editMessage(chatId, messageId, view.text, { parseMode: 'HTML', replyMarkup: view.markup });
      await sender.answerCallbackQuery(queryId);
      return true;
    }

    if (payload.startsWith('nusa:inst_start:') || payload.startsWith('nusa:inst_stop:') || payload.startsWith('nusa:inst_restart:')) {
      const [, actionPart, name] = payload.split(':');
      if (actionPart === 'inst_start') await instanceService.startInstanceByName(name);
      else if (actionPart === 'inst_stop') await instanceService.stopInstanceByName(name);
      else await instanceService.restartInstanceByName(name);

      const view = await formatInstanceDetailView(name);
      await sender.editMessage(chatId, messageId, view.text, { parseMode: 'HTML', replyMarkup: view.markup });
      await sender.answerCallbackQuery(queryId, { message: `Berhasil: ${actionPart.replace('inst_', '')} ${name}` });
      return true;
    }

    if (payload.startsWith('nusa:inst_logs:')) {
      const name = payload.slice('nusa:inst_logs:'.length);
      const logs = logStreamService.getRecentInstanceLogs(name, 20);
      const out = (logs.out || []).slice(-20).map((l) => l.line).join('\n') || '(kosong)';
      await sender.editMessage(
        chatId,
        messageId,
        `<b>📄 Logs ${escapeHtml(name)}</b>\n<pre>${escapeHtml(out.slice(-3000))}</pre>`,
        {
          parseMode: 'HTML',
          replyMarkup: {
            inline_keyboard: [
              [{ text: '🔄 Refresh Logs', callback_data: `nusa:inst_logs:${name}` }],
              [{ text: '⬅️ Detail Instance', callback_data: `nusa:inst_detail:${name}` }],
            ],
          },
        }
      );
      await sender.answerCallbackQuery(queryId);
      return true;
    }

    if (payload.startsWith('nusa:inst_files:')) {
      const name = payload.slice('nusa:inst_files:'.length);
      const listing = fileManagerService.listDirectory(name, '');
      const listTxt = listing.entries
        .slice(0, 25)
        .map((e) => `${e.isDirectory ? '📁' : '📄'} <code>${escapeHtml(e.path)}</code>`)
        .join('\n') || '<i>Kosong</i>';
      await sender.editMessage(chatId, messageId, `<b>📁 Files: ${escapeHtml(name)}</b>\n\n${listTxt}`, {
        parseMode: 'HTML',
        replyMarkup: {
          inline_keyboard: [[{ text: '⬅️ Detail Instance', callback_data: `nusa:inst_detail:${name}` }]],
        },
      });
      await sender.answerCallbackQuery(queryId);
      return true;
    }

    if (payload === 'nusa:tunnels') {
      const view = formatTunnelsView();
      await sender.editMessage(chatId, messageId, view.text, { parseMode: 'HTML', replyMarkup: view.markup });
      await sender.answerCallbackQuery(queryId);
      return true;
    }

    if (payload.startsWith('nusa:tunnel_start:') || payload.startsWith('nusa:tunnel_stop:')) {
      const [, actionPart, id] = payload.split(':');
      if (actionPart === 'tunnel_start') tunnelService.startTunnel(id);
      else tunnelService.stopTunnel(id);
      const view = formatTunnelsView();
      await sender.editMessage(chatId, messageId, view.text, { parseMode: 'HTML', replyMarkup: view.markup });
      await sender.answerCallbackQuery(queryId, { message: `Tunnel #${id} diperbarui` });
      return true;
    }

    if (payload === 'nusa:android') {
      const view = formatAndroidView();
      await sender.editMessage(chatId, messageId, view.text, { parseMode: 'HTML', replyMarkup: view.markup });
      await sender.answerCallbackQuery(queryId);
      return true;
    }

    if (payload === 'nusa:wakelock_on' || payload === 'nusa:wakelock_off') {
      const res = await androidService.toggleWakeLock(payload === 'nusa:wakelock_on');
      const view = formatAndroidView();
      await sender.editMessage(chatId, messageId, `${view.text}\n\n<i>${escapeHtml(res.message)}</i>`, {
        parseMode: 'HTML',
        replyMarkup: view.markup,
      });
      await sender.answerCallbackQuery(queryId, { message: res.state });
      return true;
    }

    if (payload === 'nusa:activity') {
      await sender.editMessage(chatId, messageId, formatActivityText(), {
        parseMode: 'HTML',
        replyMarkup: {
          inline_keyboard: [[{ text: '🔄 Refresh', callback_data: 'nusa:activity' }, { text: '⬅️ Menu', callback_data: 'nusa:menu' }]],
        },
      });
      await sender.answerCallbackQuery(queryId);
      return true;
    }

    if (payload === 'nusa:help') {
      await sender.editMessage(chatId, messageId, formatHelpText(Boolean(botRecord.allow_shell_exec)), {
        parseMode: 'HTML',
        replyMarkup: buildMainMenuMarkup(),
      });
      await sender.answerCallbackQuery(queryId);
      return true;
    }
  } catch (err) {
    await sender.answerCallbackQuery(queryId, { message: `Error: ${err.message.slice(0, 180)}`, alert: true }).catch(() => {});
  }

  return true;
}

async function handleNusaInlineQuery({ botRecord, sdk, queryId, fromId, query }) {
  if (!botRecord.control_enabled) return false;
  if (!isAuthorizedUser(botRecord, fromId, fromId)) return false;

  const statusText = await formatStatusText();
  const instances = await instanceService.listInstancesWithStatus();
  const tunnels = tunnelService.listTunnels();

  const results = [
    {
      _: 'inputBotInlineResult',
      id: 'nusa-status',
      type: 'article',
      title: '📊 NusaServer Live Status',
      description: 'Kirim telemetri CPU, RAM, Storage & Uptime saat ini',
      send_message: {
        _: 'inputBotInlineMessageText',
        message: statusText.replace(/<[^>]+>/g, ''),
      },
    },
    {
      _: 'inputBotInlineResult',
      id: 'nusa-instances',
      type: 'article',
      title: `🖥️ Instances (${instances.filter((i) => i.status === 'running').length}/${instances.length} Aktif)`,
      description: 'Ringkasan daftar Mini-VPS PM2 aktif',
      send_message: {
        _: 'inputBotInlineMessageText',
        message:
          `NusaServer Instances (${instances.length}):\n` +
          (instances.map((i) => `- ${i.name} [${i.status}] (${i.runtime}${i.port ? ':' + i.port : ''})`).join('\n') || '(kosong)'),
      },
    },
    {
      _: 'inputBotInlineResult',
      id: 'nusa-tunnels',
      type: 'article',
      title: `🌐 Public Tunnels (${tunnels.filter((t) => t.status === 'running').length} Aktif)`,
      description: 'Bagikan URL HTTPS tunnel publik aktif',
      send_message: {
        _: 'inputBotInlineMessageText',
        message:
          `NusaServer Tunnels:\n` +
          (tunnels.map((t) => `- ${t.name} [${t.status}] ${t.public_url || '(offline)'}`).join('\n') || '(kosong)'),
      },
    },
  ];

  const q = String(query || '').trim().toLowerCase();
  const filtered = q
    ? results.filter((r) => r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q))
    : results;

  await sdk.answerInlineQuery(queryId, filtered.length ? filtered : results, { is_personal: true, cache_time: 10 });
  return true;
}

module.exports = {
  NUSASERVER_BOT_COMMANDS,
  parseAllowedChatIds,
  isAuthorizedUser,
  buildMainMenuMarkup,
  formatStatusText,
  execShellCommand,
  handleNusaCommand,
  handleNusaCallback,
  handleNusaInlineQuery,
};
