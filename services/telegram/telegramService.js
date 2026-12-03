const crypto = require('crypto');
const { getDb, getSetting, setSetting, logActivity } = require('../../config/database');
const { sanitizeInstanceName } = require('../../middleware/validateMiddleware');
const { MTProtoClient } = require('./mtproto/client');
const { TRANSPORT_MODES } = require('./mtproto/transport');
const { toJsonSafe, fromJsonSafe } = require('./mtproto/tlCodec');
const { TelegramBotSdk, buildInlineKeyboard, normalizeReplyMarkup } = require('./botSdk');
const { TelegramBotApiClient } = require('./botApiClient');
const { toBotApiDialogId } = require('./peerUtils');
const {
  NUSASERVER_BOT_COMMANDS,
  parseAllowedChatIds,
  handleNusaCommand,
  handleNusaCallback,
  handleNusaInlineQuery,
} = require('./nusaBotCommands');

const DEFAULT_ALERT_CONFIG = {
  enabled: false,
  botId: null,
  chatIds: '',
  cpuThreshold: 85,
  ramThreshold: 85,
  storageThreshold: 90,
  alertOnInstanceCrash: true,
  alertOnTunnelUrl: true,
  alertOnLoginFail: true,
  cooldownSeconds: 300,
};

const activeBots = new Map(); // botId -> runtime entry
const alertCooldowns = new Map(); // key -> timestamp ms
let lastOnlineInstances = new Set();
let ioRef = null;

function setIo(io) {
  ioRef = io;
}

function emitSocket(event, payload) {
  if (!ioRef) return;
  try {
    ioRef.emit(event, payload);
  } catch (_) {
    // non-fatal
  }
}

function maskSecret(val) {
  const s = String(val || '');
  if (!s) return '';
  if (s.length <= 10) return '••••••';
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

function sanitizeBotRow(row) {
  if (!row) return null;
  const runtime = activeBots.get(row.id);
  const liveStatus = runtime
    ? runtime.protocol === 'mtproto'
      ? runtime.mtprotoClient?.connected
        ? runtime.mtprotoClient.authorized
          ? 'running'
          : 'connecting'
        : 'reconnecting'
      : runtime.botApiClient?.running
        ? 'running'
        : 'stopped'
    : 'stopped';

  const statusSnapshot = runtime
    ? runtime.protocol === 'mtproto'
      ? runtime.mtprotoClient.getStatusSnapshot()
      : runtime.botApiClient.getStatusSnapshot()
    : null;

  return {
    id: row.id,
    name: row.name,
    display_name: row.display_name,
    protocol: row.protocol,
    api_id: row.api_id || 0,
    has_api_hash: Boolean(row.api_hash),
    api_hash_masked: maskSecret(row.api_hash),
    has_bot_token: Boolean(row.bot_token),
    bot_token_masked: maskSecret(row.bot_token),
    dc_id: row.dc_id || 2,
    test_mode: Boolean(row.test_mode),
    transport_mode: row.transport_mode || TRANSPORT_MODES.INTERMEDIATE,
    has_proxy_secret: Boolean(row.proxy_secret),
    api_base_url: row.api_base_url || 'https://api.telegram.org',
    webhook_url: row.webhook_url || '',
    has_webhook_secret: Boolean(row.webhook_secret),
    auto_start: Boolean(row.auto_start),
    control_enabled: Boolean(row.control_enabled),
    allow_shell_exec: Boolean(row.allow_shell_exec),
    allowed_chat_ids: row.allowed_chat_ids || '',
    status: liveStatus,
    bot_user_id: row.bot_user_id || statusSnapshot?.me?.id || '',
    bot_username: row.bot_username || statusSnapshot?.me?.username || '',
    bot_first_name: row.bot_first_name || statusSnapshot?.me?.firstName || '',
    last_error: row.last_error || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
    runtime: statusSnapshot,
    logs: runtime ? runtime.logs.slice(-60) : [],
  };
}

function getRawBotById(id) {
  const db = getDb();
  return db.prepare('SELECT * FROM telegram_bots WHERE id = ?').get(Number(id)) || null;
}

function listBots() {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM telegram_bots ORDER BY created_at DESC').all();
  return rows.map((row) => {
    const sanitized = sanitizeBotRow(row);
    if (sanitized.status === 'stopped' && row.status === 'running') {
      db.prepare("UPDATE telegram_bots SET status = 'stopped', updated_at = datetime('now') WHERE id = ?").run(row.id);
    }
    return sanitized;
  });
}

function getBotById(id) {
  const row = getRawBotById(id);
  return row ? sanitizeBotRow(row) : null;
}

function appendBotLog(botId, level, message) {
  const entry = activeBots.get(Number(botId));
  const item = {
    time: new Date().toISOString(),
    level: level || 'info',
    message: String(message || ''),
  };
  if (entry) {
    entry.logs.push(item);
    if (entry.logs.length > 200) entry.logs.shift();
  }
  emitSocket('telegram:log', { botId: Number(botId), ...item });
}

function createPeerStoreForBot(botId) {
  const id = Number(botId);

  const upsertEntities = ({ users = [], chats = [] } = {}) => {
    const db = getDb();
    const stmt = db.prepare(`
      INSERT INTO telegram_peers
        (bot_id, bot_api_id, peer_type, mtproto_id, access_hash, username, title, first_name, last_name, phone, is_bot, is_min, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(bot_id, bot_api_id) DO UPDATE SET
        access_hash = CASE WHEN excluded.is_min = 0 AND excluded.access_hash != '0' THEN excluded.access_hash ELSE telegram_peers.access_hash END,
        username = COALESCE(NULLIF(excluded.username, ''), telegram_peers.username),
        title = COALESCE(NULLIF(excluded.title, ''), telegram_peers.title),
        first_name = COALESCE(NULLIF(excluded.first_name, ''), telegram_peers.first_name),
        last_name = COALESCE(NULLIF(excluded.last_name, ''), telegram_peers.last_name),
        phone = COALESCE(NULLIF(excluded.phone, ''), telegram_peers.phone),
        is_bot = excluded.is_bot,
        is_min = CASE WHEN excluded.is_min = 0 THEN 0 ELSE telegram_peers.is_min END,
        updated_at = datetime('now')
    `);

    for (const u of users) {
      if (!u || u.id === undefined) continue;
      try {
        const botApiId = toBotApiDialogId('user', u.id).toString();
        stmt.run(
          id,
          botApiId,
          'user',
          String(u.id),
          String(u.access_hash || '0'),
          String(u.username || ''),
          '',
          String(u.first_name || ''),
          String(u.last_name || ''),
          String(u.phone || ''),
          u.bot ? 1 : 0,
          u.min ? 1 : 0
        );
      } catch (_) {
        // ignore invalid peer ranges
      }
    }

    for (const c of chats) {
      if (!c || c.id === undefined) continue;
      try {
        const isChannel = c._ === 'channel' || c._ === 'channelForbidden';
        const peerType = isChannel ? (c.monoforum ? 'monoforum' : 'channel') : 'chat';
        const botApiId = toBotApiDialogId(peerType, c.id).toString();
        stmt.run(
          id,
          botApiId,
          peerType,
          String(c.id),
          String(c.access_hash || '0'),
          String(c.username || ''),
          String(c.title || ''),
          '',
          '',
          '',
          0,
          c.min ? 1 : 0
        );
      } catch (_) {
        // ignore
      }
    }
  };

  return {
    upsertEntities,
    findByBotApiId(botApiId) {
      const db = getDb();
      return db
        .prepare('SELECT * FROM telegram_peers WHERE bot_id = ? AND bot_api_id = ?')
        .get(id, String(botApiId));
    },
    findByMtprotoId(peerType, mtprotoId) {
      const db = getDb();
      return db
        .prepare('SELECT * FROM telegram_peers WHERE bot_id = ? AND peer_type = ? AND mtproto_id = ?')
        .get(id, String(peerType), String(mtprotoId));
    },
    findByUsername(username) {
      const db = getDb();
      return db
        .prepare('SELECT * FROM telegram_peers WHERE bot_id = ? AND LOWER(username) = LOWER(?)')
        .get(id, String(username || '').replace(/^@/, ''));
    },
    list(limit = 100) {
      const db = getDb();
      return db
        .prepare('SELECT * FROM telegram_peers WHERE bot_id = ? ORDER BY updated_at DESC LIMIT ?')
        .all(id, Math.max(1, Math.min(500, Number(limit) || 100)));
    },
  };
}

function createSessionStoreForBot(botId) {
  const id = Number(botId);
  return {
    load(dcId, testMode) {
      const db = getDb();
      const row = db
        .prepare('SELECT * FROM telegram_sessions WHERE bot_id = ? AND dc_id = ? AND test_mode = ?')
        .get(id, Number(dcId), testMode ? 1 : 0);
      if (!row) return null;
      return {
        dcId: row.dc_id,
        testMode: Boolean(row.test_mode),
        authKeyHex: row.auth_key_hex,
        authKeyIdHex: row.auth_key_id_hex,
        serverSalt: row.server_salt,
        timeOffset: row.time_offset,
        pts: row.pts,
        qts: row.qts,
        date: row.date,
        seq: row.seq,
        authorized: Boolean(row.authorized),
      };
    },
    save(data) {
      const db = getDb();
      db.prepare(`
        INSERT INTO telegram_sessions
          (bot_id, dc_id, test_mode, auth_key_hex, auth_key_id_hex, server_salt, time_offset, pts, qts, date, seq, authorized, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(bot_id, dc_id, test_mode) DO UPDATE SET
          auth_key_hex = excluded.auth_key_hex,
          auth_key_id_hex = excluded.auth_key_id_hex,
          server_salt = excluded.server_salt,
          time_offset = excluded.time_offset,
          pts = excluded.pts,
          qts = excluded.qts,
          date = excluded.date,
          seq = excluded.seq,
          authorized = excluded.authorized,
          updated_at = datetime('now')
      `).run(
        id,
        Number(data.dcId),
        data.testMode ? 1 : 0,
        String(data.authKeyHex || ''),
        String(data.authKeyIdHex || ''),
        String(data.serverSalt || '0'),
        Number(data.timeOffset || 0),
        Number(data.pts || 0),
        Number(data.qts || 0),
        Number(data.date || 0),
        Number(data.seq || 0),
        data.authorized ? 1 : 0
      );
    },
    clearAll() {
      const db = getDb();
      db.prepare('DELETE FROM telegram_sessions WHERE bot_id = ?').run(id);
    },
  };
}

function recordIncomingUpdate(botId, { updateType, chatId = '', fromId = '', summary = '', payload = {} }) {
  try {
    const db = getDb();
    const payloadJson = JSON.stringify(toJsonSafe(payload)).slice(0, 16000);
    const info = db
      .prepare(
        `INSERT INTO telegram_updates (bot_id, update_type, chat_id, from_id, summary, payload_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        Number(botId),
        String(updateType || 'unknown'),
        String(chatId || ''),
        String(fromId || ''),
        String(summary || '').slice(0, 400),
        payloadJson
      );
    // Keep updates table bounded per bot (max 500 entries)
    db.prepare(
      `DELETE FROM telegram_updates
       WHERE bot_id = ? AND id NOT IN (SELECT id FROM telegram_updates WHERE bot_id = ? ORDER BY id DESC LIMIT 500)`
    ).run(Number(botId), Number(botId));

    emitSocket('telegram:update', {
      id: Number(info.lastInsertRowid),
      botId: Number(botId),
      updateType,
      chatId: String(chatId || ''),
      fromId: String(fromId || ''),
      summary: String(summary || ''),
      payload: toJsonSafe(payload),
      createdAt: new Date().toISOString(),
    });
  } catch (_) {
    // non-fatal
  }
}

function createBot(payload = {}) {
  const db = getDb();
  const name = sanitizeInstanceName(payload.name);
  const displayName = String(payload.displayName || payload.display_name || name).trim().slice(0, 80) || name;
  const protocol = payload.protocol === 'bot-api' ? 'bot-api' : 'mtproto';
  const apiId = Number(payload.apiId ?? payload.api_id ?? 0) || 0;
  const apiHash = String(payload.apiHash ?? payload.api_hash ?? '').trim();
  const botToken = String(payload.botToken ?? payload.bot_token ?? '')
    .trim()
    .replace(/^bot(?=\d+:)/i, '');
  const dcId = Math.max(1, Math.min(5, Number(payload.dcId ?? payload.dc_id ?? 2) || 2));
  const testMode = payload.testMode === true || payload.test_mode === true || payload.testMode === 'true' || payload.testMode === '1' ? 1 : 0;
  const transportMode = Object.values(TRANSPORT_MODES).includes(payload.transportMode || payload.transport_mode)
    ? payload.transportMode || payload.transport_mode
    : TRANSPORT_MODES.INTERMEDIATE;
  const proxySecret = String(payload.proxySecret ?? payload.proxy_secret ?? '').trim();
  const apiBaseUrl = String(payload.apiBaseUrl ?? payload.api_base_url ?? 'https://api.telegram.org').trim();
  const webhookUrl = String(payload.webhookUrl ?? payload.webhook_url ?? '').trim();
  const webhookSecret =
    String(payload.webhookSecret ?? payload.webhook_secret ?? '').trim() ||
    crypto.randomBytes(16).toString('hex');
  const autoStart = payload.autoStart === true || payload.auto_start === true || payload.autoStart === '1' ? 1 : 0;
  const controlEnabled = payload.controlEnabled === false || payload.control_enabled === false || payload.controlEnabled === '0' ? 0 : 1;
  const allowShellExec = payload.allowShellExec === true || payload.allow_shell_exec === true || payload.allowShellExec === '1' ? 1 : 0;
  const allowedChatIds = String(payload.allowedChatIds ?? payload.allowed_chat_ids ?? '').trim();

  if (!botToken || !botToken.includes(':')) {
    throw new Error('Bot Token dari @BotFather wajib diisi (format: 123456:ABC...).');
  }
  if (protocol === 'mtproto' && (!apiId || !apiHash)) {
    throw new Error('Mode MTProto 2.0 wajib mengisi API ID dan API Hash dari my.telegram.org.');
  }

  const existing = db.prepare('SELECT id FROM telegram_bots WHERE name = ?').get(name);
  if (existing) {
    throw new Error(`Bot dengan slug "${name}" sudah terdaftar.`);
  }

  const info = db
    .prepare(
      `INSERT INTO telegram_bots (
        name, display_name, protocol, api_id, api_hash, bot_token, dc_id, test_mode,
        transport_mode, proxy_secret, api_base_url, webhook_url, webhook_secret,
        auto_start, control_enabled, allow_shell_exec, allowed_chat_ids, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'stopped')`
    )
    .run(
      name,
      displayName,
      protocol,
      apiId,
      apiHash,
      botToken,
      dcId,
      testMode,
      transportMode,
      proxySecret,
      apiBaseUrl,
      webhookUrl,
      webhookSecret,
      autoStart,
      controlEnabled,
      allowShellExec,
      allowedChatIds
    );

  logActivity('telegram', `Bot Telegram dibuat: ${name} (${protocol}, DC${dcId})`);
  return getBotById(info.lastInsertRowid);
}

function updateBot(id, payload = {}) {
  const db = getDb();
  const existing = getRawBotById(id);
  if (!existing) throw new Error('Bot Telegram tidak ditemukan.');

  const displayName = String(payload.displayName ?? payload.display_name ?? existing.display_name).trim().slice(0, 80);
  const protocol = payload.protocol ? (payload.protocol === 'bot-api' ? 'bot-api' : 'mtproto') : existing.protocol;
  const apiId = payload.apiId !== undefined || payload.api_id !== undefined ? Number(payload.apiId ?? payload.api_id) || 0 : existing.api_id;
  const apiHash = payload.apiHash || payload.api_hash ? String(payload.apiHash || payload.api_hash).trim() : existing.api_hash;
  const botToken = payload.botToken || payload.bot_token
    ? String(payload.botToken || payload.bot_token)
        .trim()
        .replace(/^bot(?=\d+:)/i, '')
    : existing.bot_token;
  const dcId = payload.dcId !== undefined || payload.dc_id !== undefined ? Math.max(1, Math.min(5, Number(payload.dcId ?? payload.dc_id) || 2)) : existing.dc_id;
  const testMode =
    payload.testMode !== undefined || payload.test_mode !== undefined
      ? (payload.testMode === true || payload.test_mode === true || payload.testMode === 'true' || payload.testMode === '1' ? 1 : 0)
      : existing.test_mode;
  const transportMode =
    payload.transportMode || payload.transport_mode
      ? payload.transportMode || payload.transport_mode
      : existing.transport_mode;
  const proxySecret = payload.proxySecret !== undefined || payload.proxy_secret !== undefined ? String(payload.proxySecret ?? payload.proxy_secret).trim() : existing.proxy_secret;
  const apiBaseUrl = payload.apiBaseUrl !== undefined || payload.api_base_url !== undefined ? String(payload.apiBaseUrl ?? payload.api_base_url).trim() : existing.api_base_url;
  const webhookUrl = payload.webhookUrl !== undefined || payload.webhook_url !== undefined ? String(payload.webhookUrl ?? payload.webhook_url).trim() : existing.webhook_url;
  const webhookSecret = payload.webhookSecret || payload.webhook_secret ? String(payload.webhookSecret || payload.webhook_secret).trim() : existing.webhook_secret;
  const autoStart =
    payload.autoStart !== undefined || payload.auto_start !== undefined
      ? (payload.autoStart === true || payload.auto_start === true || payload.autoStart === '1' ? 1 : 0)
      : existing.auto_start;
  const controlEnabled =
    payload.controlEnabled !== undefined || payload.control_enabled !== undefined
      ? (payload.controlEnabled === true || payload.control_enabled === true || payload.controlEnabled === '1' ? 1 : 0)
      : existing.control_enabled;
  const allowShellExec =
    payload.allowShellExec !== undefined || payload.allow_shell_exec !== undefined
      ? (payload.allowShellExec === true || payload.allow_shell_exec === true || payload.allowShellExec === '1' ? 1 : 0)
      : existing.allow_shell_exec;
  const allowedChatIds =
    payload.allowedChatIds !== undefined || payload.allowed_chat_ids !== undefined
      ? String(payload.allowedChatIds ?? payload.allowed_chat_ids).trim()
      : existing.allowed_chat_ids;

  db.prepare(`
    UPDATE telegram_bots SET
      display_name = ?, protocol = ?, api_id = ?, api_hash = ?, bot_token = ?, dc_id = ?, test_mode = ?,
      transport_mode = ?, proxy_secret = ?, api_base_url = ?, webhook_url = ?, webhook_secret = ?,
      auto_start = ?, control_enabled = ?, allow_shell_exec = ?, allowed_chat_ids = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    displayName,
    protocol,
    apiId,
    apiHash,
    botToken,
    dcId,
    testMode,
    transportMode,
    proxySecret,
    apiBaseUrl,
    webhookUrl,
    webhookSecret,
    autoStart,
    controlEnabled,
    allowShellExec,
    allowedChatIds,
    existing.id
  );

  const runtime = activeBots.get(existing.id);
  if (runtime) {
    runtime.botRecord = getRawBotById(existing.id);
  }

  logActivity('telegram', `Konfigurasi bot diperbarui: ${existing.name}`);
  return getBotById(existing.id);
}

async function deleteBot(id) {
  const botId = Number(id);
  await stopBot(botId).catch(() => {});
  const db = getDb();
  const row = getRawBotById(botId);
  if (!row) throw new Error('Bot Telegram tidak ditemukan.');
  db.prepare('DELETE FROM telegram_sessions WHERE bot_id = ?').run(botId);
  db.prepare('DELETE FROM telegram_peers WHERE bot_id = ?').run(botId);
  db.prepare('DELETE FROM telegram_updates WHERE bot_id = ?').run(botId);
  db.prepare('DELETE FROM telegram_rules WHERE bot_id = ?').run(botId);
  db.prepare('DELETE FROM telegram_bots WHERE id = ?').run(botId);
  logActivity('telegram', `Bot Telegram dihapus: ${row.name}`);
  return true;
}

// =========================================================================
// CUSTOM AUTOMATION RULES ENGINE
// =========================================================================

function listRules(botId) {
  const db = getDb();
  return db
    .prepare('SELECT * FROM telegram_rules WHERE bot_id = ? ORDER BY id DESC')
    .all(Number(botId))
    .map((r) => ({
      ...r,
      enabled: Boolean(r.enabled),
      action_payload: (() => {
        try {
          return JSON.parse(r.action_payload_json || '{}');
        } catch (_) {
          return {};
        }
      })(),
    }));
}

function createRule(botId, payload = {}) {
  const db = getDb();
  const bot = getRawBotById(botId);
  if (!bot) throw new Error('Bot tidak ditemukan.');
  const name = String(payload.name || '').trim().slice(0, 80);
  if (!name) throw new Error('Nama aturan wajib diisi.');
  const triggerType = ['command', 'keyword', 'regex', 'callback', 'join_request'].includes(payload.triggerType || payload.trigger_type)
    ? payload.triggerType || payload.trigger_type
    : 'keyword';
  const pattern = String(payload.pattern || '').trim();
  const actionType = ['reply_text', 'reply_keyboard', 'approve_join', 'forward_webhook', 'run_rpc'].includes(payload.actionType || payload.action_type)
    ? payload.actionType || payload.action_type
    : 'reply_text';
  const enabled = payload.enabled === false || payload.enabled === '0' ? 0 : 1;
  const actionPayload = payload.actionPayload ?? payload.action_payload ?? {};

  const info = db
    .prepare(
      `INSERT INTO telegram_rules (bot_id, name, enabled, trigger_type, pattern, action_type, action_payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(bot.id, name, enabled, triggerType, pattern, actionType, JSON.stringify(actionPayload));

  logActivity('telegram', `Aturan otomasi ditambahkan pada bot ${bot.name}: ${name}`);
  return listRules(bot.id).find((r) => r.id === Number(info.lastInsertRowid));
}

function updateRule(botId, ruleId, payload = {}) {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM telegram_rules WHERE id = ? AND bot_id = ?')
    .get(Number(ruleId), Number(botId));
  if (!row) throw new Error('Aturan tidak ditemukan.');

  const name = String(payload.name ?? row.name).trim().slice(0, 80);
  const enabled = payload.enabled !== undefined ? (payload.enabled ? 1 : 0) : row.enabled;
  const triggerType = payload.triggerType || payload.trigger_type || row.trigger_type;
  const pattern = payload.pattern !== undefined ? String(payload.pattern).trim() : row.pattern;
  const actionType = payload.actionType || payload.action_type || row.action_type;
  const actionPayloadJson =
    payload.actionPayload !== undefined || payload.action_payload !== undefined
      ? JSON.stringify(payload.actionPayload ?? payload.action_payload)
      : row.action_payload_json;

  db.prepare(
    `UPDATE telegram_rules SET name = ?, enabled = ?, trigger_type = ?, pattern = ?, action_type = ?, action_payload_json = ?, updated_at = datetime('now')
     WHERE id = ? AND bot_id = ?`
  ).run(name, enabled, triggerType, pattern, actionType, actionPayloadJson, row.id, row.bot_id);

  return listRules(botId).find((r) => r.id === row.id);
}

function deleteRule(botId, ruleId) {
  const db = getDb();
  db.prepare('DELETE FROM telegram_rules WHERE id = ? AND bot_id = ?').run(Number(ruleId), Number(botId));
  return true;
}

async function evaluateAutomationRules(runtime, event) {
  const rules = listRules(runtime.botRecord.id).filter((r) => r.enabled);
  if (rules.length === 0) return;

  for (const rule of rules) {
    let matched = false;
    if (rule.trigger_type === 'command' && event.kind === 'message' && event.text) {
      const cmd = event.text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();
      const target = rule.pattern.startsWith('/') ? rule.pattern.toLowerCase() : `/${rule.pattern.toLowerCase()}`;
      matched = cmd === target;
    } else if (rule.trigger_type === 'keyword' && event.kind === 'message' && event.text) {
      matched = event.text.toLowerCase().includes(rule.pattern.toLowerCase());
    } else if (rule.trigger_type === 'regex' && event.kind === 'message' && event.text) {
      try {
        matched = new RegExp(rule.pattern, 'i').test(event.text);
      } catch (_) {
        matched = false;
      }
    } else if (rule.trigger_type === 'callback' && event.kind === 'callback' && event.data) {
      matched = event.data === rule.pattern || event.data.startsWith(rule.pattern);
    } else if (rule.trigger_type === 'join_request' && event.kind === 'join_request') {
      matched = !rule.pattern || String(event.chatId) === rule.pattern;
    }

    if (!matched) continue;

    try {
      const p = rule.action_payload || {};
      const sender = getUnifiedSender(runtime);
      if (rule.action_type === 'reply_text' && event.chatId) {
        const text = String(p.text || 'Diterima.')
          .replace(/\{\{chat_id\}\}/g, String(event.chatId))
          .replace(/\{\{from_id\}\}/g, String(event.fromId || ''))
          .replace(/\{\{text\}\}/g, String(event.text || ''));
        await sender.sendMessage(event.chatId, text, {
          parseMode: p.parseMode || 'HTML',
          replyToMsgId: event.messageId,
        });
      } else if (rule.action_type === 'reply_keyboard' && event.chatId) {
        await sender.sendMessage(event.chatId, String(p.text || 'Pilih opsi:'), {
          parseMode: p.parseMode || 'HTML',
          replyMarkup: p.replyMarkup || p.inline_keyboard ? normalizeReplyMarkup(p.replyMarkup || { inline_keyboard: p.inline_keyboard }) : undefined,
          replyToMsgId: event.messageId,
        });
      } else if (rule.action_type === 'approve_join' && event.kind === 'join_request') {
        if (runtime.botSdk) {
          await runtime.botSdk.handleJoinRequest(event.chatId, event.fromId, true);
        } else if (runtime.botApiClient) {
          await runtime.botApiClient.call('approveChatJoinRequest', { chat_id: event.chatId, user_id: Number(event.fromId) });
        }
      } else if (rule.action_type === 'forward_webhook' && p.url) {
        await fetch(String(p.url), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ botId: runtime.botRecord.id, rule: rule.name, event: toJsonSafe(event) }),
        });
      } else if (rule.action_type === 'run_rpc' && p.method && runtime.botSdk) {
        await runtime.botSdk.invoke(p.method, fromJsonSafe(p.params || {}));
      }
      appendBotLog(runtime.botRecord.id, 'info', `Aturan "${rule.name}" dieksekusi (${rule.trigger_type} -> ${rule.action_type}).`);
    } catch (err) {
      appendBotLog(runtime.botRecord.id, 'error', `Gagal mengeksekusi aturan "${rule.name}": ${err.message}`);
    }
  }
}

function getUnifiedSender(runtime) {
  if (runtime.protocol === 'mtproto' && runtime.botSdk) {
    return {
      sendMessage: (chatId, text, opts) => runtime.botSdk.sendMessage(chatId, text, opts),
      editMessage: (chatId, msgId, text, opts) => runtime.botSdk.editMessage(chatId, msgId, text, opts),
      sendDocument: (chatId, file, opts) => runtime.botSdk.sendDocument(chatId, file, opts),
      sendPhoto: (chatId, file, opts) => runtime.botSdk.sendPhoto(chatId, file, opts),
      answerCallbackQuery: (qid, opts) => runtime.botSdk.answerCallbackQuery(qid, opts),
      invoke: (method, params, opts) => runtime.botSdk.invoke(method, params, opts),
    };
  }
  return {
    sendMessage: (chatId, text, opts) => runtime.botApiClient.sendMessage(chatId, text, opts),
    editMessage: (chatId, msgId, text, opts) => runtime.botApiClient.editMessage(chatId, msgId, text, opts),
    sendDocument: (chatId, file, opts) => runtime.botApiClient.sendDocument(chatId, file, opts),
    sendPhoto: (chatId, file, opts) => runtime.botApiClient.sendPhoto(chatId, file, opts),
    answerCallbackQuery: (qid, opts) => runtime.botApiClient.answerCallbackQuery(qid, opts),
    invoke: null,
  };
}

async function handleMtprotoUpdate(runtime, update) {
  const botId = runtime.botRecord.id;
  const sender = getUnifiedSender(runtime);

  if (update._ === 'updateNewMessage' || update._ === 'updateNewChannelMessage' || update._ === 'updateBotNewBusinessMessage') {
    const msg = update.message;
    if (!msg || msg._ !== 'message' || msg.out) return;
    let chatId = '';
    try {
      chatId = msg.peer_id ? toBotApiDialogId(msg.peer_id).toString() : '';
    } catch (_) {
      chatId = '';
    }
    let fromId = chatId;
    if (msg.from_id) {
      try {
        fromId = toBotApiDialogId(msg.from_id).toString();
      } catch (_) {
        // fallback to chatId
      }
    }
    const text = String(msg.message || '');
    recordIncomingUpdate(botId, {
      updateType: update._,
      chatId,
      fromId,
      summary: text ? text.slice(0, 140) : `[${msg.media?._ || 'message'}]`,
      payload: update,
    });

    const handledCmd = text.startsWith('/')
      ? await handleNusaCommand({
          botRecord: runtime.botRecord,
          sender,
          chatId,
          fromId,
          text,
          replyToMsgId: msg.id,
        }).catch((err) => {
          appendBotLog(botId, 'error', `Command error: ${err.message}`);
          return true;
        })
      : false;

    if (!handledCmd) {
      await evaluateAutomationRules(runtime, {
        kind: 'message',
        chatId,
        fromId,
        messageId: msg.id,
        text,
        raw: update,
      });
    }
    return;
  }

  if (update._ === 'updateBotCallbackQuery' || update._ === 'updateBusinessBotCallbackQuery') {
    let chatId = '';
    try {
      chatId = update.peer ? toBotApiDialogId(update.peer).toString() : String(update.user_id || '');
    } catch (_) {
      chatId = String(update.user_id || '');
    }
    const fromId = String(update.user_id || chatId);
    const dataStr = Buffer.isBuffer(update.data) ? update.data.toString('utf8') : String(update.data || '');

    recordIncomingUpdate(botId, {
      updateType: update._,
      chatId,
      fromId,
      summary: `Callback: ${dataStr}`,
      payload: update,
    });

    const handled = await handleNusaCallback({
      botRecord: runtime.botRecord,
      sender,
      queryId: update.query_id,
      chatId,
      messageId: update.msg_id,
      fromId,
      data: dataStr,
    }).catch(() => false);

    if (!handled) {
      await evaluateAutomationRules(runtime, {
        kind: 'callback',
        chatId,
        fromId,
        messageId: update.msg_id,
        queryId: update.query_id,
        data: dataStr,
        raw: update,
      });
    }
    return;
  }

  if (update._ === 'updateBotInlineQuery') {
    const fromId = String(update.user_id || '');
    recordIncomingUpdate(botId, {
      updateType: update._,
      chatId: fromId,
      fromId,
      summary: `Inline query: ${update.query || ''}`,
      payload: update,
    });
    await handleNusaInlineQuery({
      botRecord: runtime.botRecord,
      sdk: runtime.botSdk,
      queryId: update.query_id,
      fromId,
      query: update.query,
    }).catch((err) => appendBotLog(botId, 'error', `Inline query error: ${err.message}`));
    return;
  }

  if (update._ === 'updateBotChatInviteRequester') {
    let chatId = '';
    try {
      chatId = update.peer ? toBotApiDialogId(update.peer).toString() : '';
    } catch (_) {
      chatId = '';
    }
    const fromId = String(update.user_id || '');
    recordIncomingUpdate(botId, {
      updateType: update._,
      chatId,
      fromId,
      summary: `Join request dari user ${fromId}`,
      payload: update,
    });
    await evaluateAutomationRules(runtime, {
      kind: 'join_request',
      chatId,
      fromId,
      raw: update,
    });
    return;
  }

  // Record every other MTProto update type (polls, reactions, payments, precheckout, shipping, business, stories, boosts, etc.)
  recordIncomingUpdate(botId, {
    updateType: update._,
    summary: `MTProto event: ${update._}`,
    payload: update,
  });
}

async function handleBotApiUpdate(runtime, upd) {
  const botId = runtime.botRecord.id;
  const sender = getUnifiedSender(runtime);
  const peerStore = runtime.peerStore;

  const msg = upd.message || upd.edited_message || upd.channel_post || upd.business_message;
  if (msg) {
    if (msg.from) {
      peerStore.upsertEntities({
        users: [{ id: msg.from.id, username: msg.from.username, first_name: msg.from.first_name, last_name: msg.from.last_name, bot: msg.from.is_bot }],
      });
    }
    const chatId = String(msg.chat?.id || '');
    const fromId = String(msg.from?.id || chatId);
    const text = String(msg.text || msg.caption || '');
    recordIncomingUpdate(botId, {
      updateType: upd.business_message ? 'business_message' : upd.channel_post ? 'channel_post' : 'message',
      chatId,
      fromId,
      summary: text.slice(0, 140) || '[media]',
      payload: upd,
    });

    const handledCmd = text.startsWith('/')
      ? await handleNusaCommand({
          botRecord: runtime.botRecord,
          sender,
          chatId,
          fromId,
          text,
          replyToMsgId: msg.message_id,
        }).catch(() => true)
      : false;

    if (!handledCmd) {
      await evaluateAutomationRules(runtime, {
        kind: 'message',
        chatId,
        fromId,
        messageId: msg.message_id,
        text,
        raw: upd,
      });
    }
    return;
  }

  if (upd.callback_query) {
    const cq = upd.callback_query;
    const chatId = String(cq.message?.chat?.id || cq.from?.id || '');
    const fromId = String(cq.from?.id || '');
    const data = String(cq.data || '');
    recordIncomingUpdate(botId, {
      updateType: 'callback_query',
      chatId,
      fromId,
      summary: `Callback: ${data}`,
      payload: upd,
    });
    const handled = await handleNusaCallback({
      botRecord: runtime.botRecord,
      sender,
      queryId: cq.id,
      chatId,
      messageId: cq.message?.message_id,
      fromId,
      data,
    }).catch(() => false);
    if (!handled) {
      await evaluateAutomationRules(runtime, {
        kind: 'callback',
        chatId,
        fromId,
        messageId: cq.message?.message_id,
        queryId: cq.id,
        data,
        raw: upd,
      });
    }
    return;
  }

  if (upd.chat_join_request) {
    const req = upd.chat_join_request;
    const chatId = String(req.chat?.id || '');
    const fromId = String(req.from?.id || '');
    recordIncomingUpdate(botId, {
      updateType: 'chat_join_request',
      chatId,
      fromId,
      summary: `Join request dari ${fromId}`,
      payload: upd,
    });
    await evaluateAutomationRules(runtime, { kind: 'join_request', chatId, fromId, raw: upd });
    return;
  }

  recordIncomingUpdate(botId, {
    updateType: Object.keys(upd).find((k) => k !== 'update_id') || 'bot_api_update',
    summary: `Bot API update #${upd.update_id}`,
    payload: upd,
  });
}

async function startBot(id, options = {}) {
  const botId = Number(id);
  const db = getDb();
  const botRecord = getRawBotById(botId);
  if (!botRecord) throw new Error('Bot Telegram tidak ditemukan.');

  if (activeBots.has(botId)) {
    await stopBot(botId);
  }

  const peerStore = createPeerStoreForBot(botId);
  const sessionStore = createSessionStoreForBot(botId);
  const runtime = {
    botRecord,
    protocol: botRecord.protocol,
    mtprotoClient: null,
    botSdk: null,
    botApiClient: null,
    peerStore,
    sessionStore,
    logs: [],
  };
  activeBots.set(botId, runtime);

  try {
    if (botRecord.protocol === 'mtproto') {
      const client = new MTProtoClient({
        apiId: botRecord.api_id,
        apiHash: botRecord.api_hash,
        dcId: botRecord.dc_id || 2,
        testMode: Boolean(botRecord.test_mode),
        transportMode: botRecord.transport_mode || TRANSPORT_MODES.INTERMEDIATE,
        proxySecret: botRecord.proxy_secret || null,
        customEndpoint: options.customEndpoint || null,
        extraRsaPems: options.extraRsaPems || [],
        allowSmallTestPrime: Boolean(options.allowSmallTestPrime),
        sessionStore,
        onEntities: (ents) => peerStore.upsertEntities(ents),
      });

      const sdk = new TelegramBotSdk(client, peerStore);
      runtime.mtprotoClient = client;
      runtime.botSdk = sdk;

      client.on('log', ({ level, message }) => appendBotLog(botId, level, message));
      client.on('error', (err) => appendBotLog(botId, 'error', err.message));
      client.on('connected', () => emitSocket('telegram:bot-status', getBotById(botId)));
      client.on('disconnected', () => emitSocket('telegram:bot-status', getBotById(botId)));
      client.on('update', (upd) => {
        handleMtprotoUpdate(runtime, upd).catch((err) => appendBotLog(botId, 'error', `Update handler error: ${err.message}`));
      });

      await client.connect(botRecord.dc_id || 2);
      const me = await client.signInBot(botRecord.bot_token);

      db.prepare(
        `UPDATE telegram_bots SET
          dc_id = ?, status = 'running', bot_user_id = ?, bot_username = ?, bot_first_name = ?,
          last_error = '', updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        client.dcId,
        me?.id ? me.id.toString() : '',
        String(me?.username || ''),
        String(me?.first_name || ''),
        botId
      );

      // Auto-register NusaServer commands when control mode enabled
      if (botRecord.control_enabled && !options.skipCommandSync) {
        sdk.setBotCommands(NUSASERVER_BOT_COMMANDS).catch((err) => {
          appendBotLog(botId, 'warning', `Gagal sinkronisasi commands: ${err.message}`);
        });
      }

      appendBotLog(botId, 'info', `Bot @${me?.username || botRecord.name} aktif di MTProto 2.0 DC${client.dcId} (Layer ${client.getStatusSnapshot().layer}).`);
    } else {
      const apiClient = new TelegramBotApiClient({
        botToken: botRecord.bot_token,
        apiBaseUrl: botRecord.api_base_url || 'https://api.telegram.org',
        testMode: Boolean(botRecord.test_mode),
        fetchFn: options.fetchFn,
      });
      runtime.botApiClient = apiClient;

      apiClient.on('log', ({ level, message }) => appendBotLog(botId, level, message));
      apiClient.on('botApiUpdate', (upd) => {
        handleBotApiUpdate(runtime, upd).catch((err) => appendBotLog(botId, 'error', `Bot API update error: ${err.message}`));
      });

      const useWebhook = Boolean(botRecord.webhook_url);
      const me = await apiClient.connect({ startPolling: !useWebhook });

      db.prepare(
        `UPDATE telegram_bots SET
          status = 'running', bot_user_id = ?, bot_username = ?, bot_first_name = ?,
          last_error = '', updated_at = datetime('now')
         WHERE id = ?`
      ).run(String(me?.id || ''), String(me?.username || ''), String(me?.first_name || ''), botId);

      if (botRecord.control_enabled && !options.skipCommandSync) {
        apiClient.setMyCommands(NUSASERVER_BOT_COMMANDS).catch(() => {});
      }
      appendBotLog(botId, 'info', `Bot @${me?.username || botRecord.name} aktif via HTTP Bot API (${useWebhook ? 'Webhook' : 'Long Polling'}).`);
    }

    logActivity('telegram', `Bot Telegram dijalankan: ${botRecord.name} (${botRecord.protocol})`);
    const updated = getBotById(botId);
    emitSocket('telegram:bot-status', updated);
    return updated;
  } catch (err) {
    activeBots.delete(botId);
    if (runtime.mtprotoClient) await runtime.mtprotoClient.disconnect().catch(() => {});
    if (runtime.botApiClient) await runtime.botApiClient.disconnect().catch(() => {});
    db.prepare("UPDATE telegram_bots SET status = 'error', last_error = ?, updated_at = datetime('now') WHERE id = ?").run(
      err.message.slice(0, 400),
      botId
    );
    emitSocket('telegram:bot-status', getBotById(botId));
    throw err;
  }
}

async function stopBot(id) {
  const botId = Number(id);
  const runtime = activeBots.get(botId);
  if (runtime) {
    activeBots.delete(botId);
    if (runtime.mtprotoClient) await runtime.mtprotoClient.disconnect().catch(() => {});
    if (runtime.botApiClient) await runtime.botApiClient.disconnect().catch(() => {});
  }
  const db = getDb();
  const existing = getRawBotById(botId);
  if (existing) {
    db.prepare("UPDATE telegram_bots SET status = 'stopped', updated_at = datetime('now') WHERE id = ?").run(botId);
    logActivity('telegram', `Bot Telegram dihentikan: ${existing.name}`);
  }
  const updated = getBotById(botId);
  emitSocket('telegram:bot-status', updated);
  return updated;
}

async function restartBot(id) {
  await stopBot(id);
  return startBot(id);
}

function clearBotSession(id) {
  const botId = Number(id);
  createSessionStoreForBot(botId).clearAll();
  logActivity('telegram', `Session MTProto direset untuk bot #${botId}`);
  return true;
}

function getActiveRuntime(botId) {
  const rt = activeBots.get(Number(botId));
  if (!rt) {
    throw new Error('Bot belum berjalan. Jalankan bot terlebih dahulu sebelum mengirim permintaan.');
  }
  return rt;
}

function requireMtprotoSdk(botId) {
  const rt = getActiveRuntime(botId);
  if (rt.protocol !== 'mtproto' || !rt.botSdk) {
    throw new Error('Operasi ini membutuhkan bot aktif pada mode MTProto 2.0 Native.');
  }
  return rt.botSdk;
}

async function invokeBotRpc(botId, method, rawParams = {}, options = {}) {
  const rt = getActiveRuntime(botId);
  const cleanMethod = String(method || '').trim();
  if (!cleanMethod) throw new Error('Nama method RPC wajib diisi.');

  if (rt.protocol === 'mtproto' && rt.botSdk) {
    const params = fromJsonSafe(rawParams || {});
    const started = Date.now();
    const result = await rt.botSdk.invoke(cleanMethod, params, {
      businessConnectionId: options.businessConnectionId || undefined,
      withoutUpdates: Boolean(options.withoutUpdates),
    });
    const elapsedMs = Date.now() - started;
    appendBotLog(botId, 'info', `RPC ${cleanMethod} OK (${elapsedMs}ms)`);
    return { protocol: 'mtproto', method: cleanMethod, elapsedMs, result: toJsonSafe(result) };
  }

  const started = Date.now();
  const result = await rt.botApiClient.call(cleanMethod, rawParams || {});
  const elapsedMs = Date.now() - started;
  appendBotLog(botId, 'info', `Bot API ${cleanMethod} OK (${elapsedMs}ms)`);
  return { protocol: 'bot-api', method: cleanMethod, elapsedMs, result };
}

async function handleWebhookRequest(botId, secretHeader, updatePayload) {
  const id = Number(botId);
  const botRow = getRawBotById(id);
  if (!botRow) {
    const err = new Error('Bot webhook tidak ditemukan.');
    err.status = 404;
    throw err;
  }
  if (botRow.webhook_secret && secretHeader !== botRow.webhook_secret) {
    const err = new Error('Webhook secret token tidak valid.');
    err.status = 403;
    throw err;
  }

  let runtime = activeBots.get(id);
  if (!runtime) {
    // Allow stateless webhook processing for Bot API bots even if polling isn't active
    const apiClient = new TelegramBotApiClient({
      botToken: botRow.bot_token,
      apiBaseUrl: botRow.api_base_url || 'https://api.telegram.org',
      testMode: Boolean(botRow.test_mode),
    });
    runtime = {
      botRecord: botRow,
      protocol: 'bot-api',
      botApiClient: apiClient,
      peerStore: createPeerStoreForBot(id),
      logs: [],
    };
  }
  await handleBotApiUpdate(runtime, updatePayload);
  return { ok: true };
}

function listBotUpdates(botId, limit = 60) {
  const db = getDb();
  return db
    .prepare('SELECT * FROM telegram_updates WHERE bot_id = ? ORDER BY id DESC LIMIT ?')
    .all(Number(botId), Math.max(1, Math.min(200, Number(limit) || 60)))
    .map((u) => ({
      ...u,
      payload: (() => {
        try {
          return JSON.parse(u.payload_json || '{}');
        } catch (_) {
          return {};
        }
      })(),
    }));
}

function clearBotUpdates(botId) {
  const db = getDb();
  db.prepare('DELETE FROM telegram_updates WHERE bot_id = ?').run(Number(botId));
  return true;
}

function listBotPeers(botId, limit = 100) {
  return createPeerStoreForBot(botId).list(limit);
}

// =========================================================================
// AUTOMATED SERVER ALERT ENGINE
// =========================================================================

function getAlertConfig() {
  const raw = getSetting('telegram_alert_config', '');
  if (!raw) return { ...DEFAULT_ALERT_CONFIG };
  try {
    return { ...DEFAULT_ALERT_CONFIG, ...JSON.parse(raw) };
  } catch (_) {
    return { ...DEFAULT_ALERT_CONFIG };
  }
}

function updateAlertConfig(payload = {}) {
  const current = getAlertConfig();
  const next = {
    enabled: payload.enabled !== undefined ? Boolean(payload.enabled) : current.enabled,
    botId: payload.botId !== undefined && payload.botId !== '' ? Number(payload.botId) : current.botId,
    chatIds: payload.chatIds !== undefined ? String(payload.chatIds).trim() : current.chatIds,
    cpuThreshold: Math.max(10, Math.min(100, Number(payload.cpuThreshold ?? current.cpuThreshold) || 85)),
    ramThreshold: Math.max(10, Math.min(100, Number(payload.ramThreshold ?? current.ramThreshold) || 85)),
    storageThreshold: Math.max(10, Math.min(100, Number(payload.storageThreshold ?? current.storageThreshold) || 90)),
    alertOnInstanceCrash: payload.alertOnInstanceCrash !== undefined ? Boolean(payload.alertOnInstanceCrash) : current.alertOnInstanceCrash,
    alertOnTunnelUrl: payload.alertOnTunnelUrl !== undefined ? Boolean(payload.alertOnTunnelUrl) : current.alertOnTunnelUrl,
    alertOnLoginFail: payload.alertOnLoginFail !== undefined ? Boolean(payload.alertOnLoginFail) : current.alertOnLoginFail,
    cooldownSeconds: Math.max(15, Math.min(86400, Number(payload.cooldownSeconds ?? current.cooldownSeconds) || 300)),
  };
  setSetting('telegram_alert_config', JSON.stringify(next));
  logActivity('telegram', `Konfigurasi alert server Telegram diperbarui (${next.enabled ? 'Aktif' : 'Nonaktif'})`);
  return next;
}

async function dispatchAlertMessage(alertKey, htmlMessage, { bypassCooldown = false } = {}) {
  const cfg = getAlertConfig();
  if (!cfg.enabled && !bypassCooldown) return { sent: 0, skipped: true };
  if (!cfg.botId) return { sent: 0, error: 'Belum ada bot alert yang dipilih.' };

  const runtime = activeBots.get(Number(cfg.botId));
  if (!runtime) return { sent: 0, error: 'Bot alert sedang tidak berjalan.' };

  const now = Date.now();
  const cooldownMs = Number(cfg.cooldownSeconds || 300) * 1000;
  if (!bypassCooldown) {
    const last = alertCooldowns.get(alertKey) || 0;
    if (now - last < cooldownMs) return { sent: 0, throttled: true };
    alertCooldowns.set(alertKey, now);
  }

  const chatIds = parseAllowedChatIds(cfg.chatIds || runtime.botRecord.allowed_chat_ids);
  if (chatIds.length === 0) return { sent: 0, error: 'Belum ada Chat ID tujuan alert.' };

  const sender = getUnifiedSender(runtime);
  let sent = 0;
  for (const cid of chatIds) {
    if (cid === '*') continue;
    try {
      await sender.sendMessage(cid, htmlMessage, { parseMode: 'HTML' });
      sent += 1;
    } catch (err) {
      appendBotLog(cfg.botId, 'warning', `Gagal kirim alert ke ${cid}: ${err.message}`);
    }
  }
  emitSocket('telegram:alert', { key: alertKey, sent, time: new Date().toISOString() });
  return { sent };
}

function checkMetricsAlerts(snapshot) {
  if (!snapshot) return;
  const currentOnline = new Set(
    (snapshot.instances?.processes || [])
      .filter((p) => p && (p.status === 'online' || p.normalizedStatus === 'running'))
      .map((p) => p.instanceName)
  );
  const dropped = [...lastOnlineInstances].filter((name) => !currentOnline.has(name));
  lastOnlineInstances = currentOnline;

  const cfg = getAlertConfig();
  if (!cfg.enabled || !cfg.botId || !activeBots.has(Number(cfg.botId))) return;

  for (const droppedName of dropped) {
    notifyInstanceStopped(droppedName, 'Terdeteksi keluar dari status online pada PM2 monitor');
  }

  if (snapshot.cpu && snapshot.cpu.percent >= cfg.cpuThreshold) {
    dispatchAlertMessage(
      'cpu_high',
      `🚨 <b>Alert CPU Tinggi — NusaServer</b>\nCPU mencapai <code>${snapshot.cpu.percent}%</code> (batas: ${cfg.cpuThreshold}%)\nLoad: <code>${snapshot.cpu.loadAvg.join(' / ')}</code>`
    ).catch(() => {});
  }
  if (snapshot.ram && snapshot.ram.percent >= cfg.ramThreshold) {
    dispatchAlertMessage(
      'ram_high',
      `🚨 <b>Alert Memori Tinggi — NusaServer</b>\nRAM mencapai <code>${snapshot.ram.percent}%</code> (${snapshot.ram.usedText} / ${snapshot.ram.totalText}, batas: ${cfg.ramThreshold}%)`
    ).catch(() => {});
  }
  if (snapshot.storage && snapshot.storage.percent >= cfg.storageThreshold) {
    dispatchAlertMessage(
      'storage_high',
      `🚨 <b>Alert Penyimpanan Hampir Penuh — NusaServer</b>\nDisk <code>${snapshot.storage.percent}%</code> (${snapshot.storage.usedText} / ${snapshot.storage.totalText})`
    ).catch(() => {});
  }
}

function notifyTunnelUrl(tunnelName, publicUrl) {
  const cfg = getAlertConfig();
  if (!cfg.enabled || !cfg.alertOnTunnelUrl || !cfg.botId) return;
  dispatchAlertMessage(
    `tunnel_url_${tunnelName}`,
    `🌐 <b>Public Tunnel Aktif — NusaServer</b>\nTunnel: <code>${tunnelName}</code>\nURL: ${publicUrl}`,
    { bypassCooldown: true }
  ).catch(() => {});
}

function notifyLoginFailure(username, ip = '') {
  const cfg = getAlertConfig();
  if (!cfg.enabled || !cfg.alertOnLoginFail || !cfg.botId) return;
  dispatchAlertMessage(
    `login_fail_${username}`,
    `⚠️ <b>Percobaan Login Gagal — NusaServer</b>\nUsername: <code>${username || '(kosong)'}</code>${ip ? `\nIP: <code>${ip}</code>` : ''}`
  ).catch(() => {});
}

function notifyInstanceStopped(instanceName, reason = '') {
  const cfg = getAlertConfig();
  if (!cfg.enabled || !cfg.alertOnInstanceCrash || !cfg.botId) return;
  dispatchAlertMessage(
    `inst_stop_${instanceName}`,
    `🔴 <b>Instance Berhenti — NusaServer</b>\nInstance: <code>${instanceName}</code>${reason ? `\nCatatan: ${reason}` : ''}`
  ).catch(() => {});
}

async function autoStartBots() {
  const db = getDb();
  const rows = db.prepare('SELECT id, name FROM telegram_bots WHERE auto_start = 1').all();
  for (const row of rows) {
    startBot(row.id).catch((err) => {
      logActivity('telegram', `Auto-start bot ${row.name} gagal: ${err.message}`);
    });
  }
}

async function stopAllBots() {
  const ids = [...activeBots.keys()];
  for (const id of ids) {
    await stopBot(id).catch(() => {});
  }
}

module.exports = {
  setIo,
  listBots,
  getBotById,
  createBot,
  updateBot,
  deleteBot,
  startBot,
  stopBot,
  restartBot,
  clearBotSession,
  getActiveRuntime,
  requireMtprotoSdk,
  getUnifiedSender,
  invokeBotRpc,
  handleWebhookRequest,
  listBotUpdates,
  clearBotUpdates,
  listBotPeers,
  listRules,
  createRule,
  updateRule,
  deleteRule,
  getAlertConfig,
  updateAlertConfig,
  dispatchAlertMessage,
  checkMetricsAlerts,
  notifyTunnelUrl,
  notifyLoginFailure,
  notifyInstanceStopped,
  autoStartBots,
  stopAllBots,
  NUSASERVER_BOT_COMMANDS,
  buildInlineKeyboard,
};
