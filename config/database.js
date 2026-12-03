const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const { DATA_DIR } = require('./env');

let db = null;
let currentDbPath = null;

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function initDatabase(dbPath = path.join(DATA_DIR, 'nusaserver.db')) {
  if (db && currentDbPath === dbPath) {
    return db;
  }
  if (db) {
    try {
      db.close();
    } catch (_) {
      // ignore close errors during re-init
    }
  }

  ensureDir(path.dirname(dbPath));
  db = new DatabaseSync(dbPath);
  currentDbPath = dbPath;

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      must_change_password INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS instances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      description TEXT DEFAULT '',
      runtime TEXT NOT NULL DEFAULT 'node',
      entry_script TEXT NOT NULL DEFAULT 'index.js',
      args TEXT DEFAULT '',
      port INTEGER,
      auto_restart INTEGER NOT NULL DEFAULT 1,
      max_memory_mb INTEGER NOT NULL DEFAULT 256,
      status TEXT NOT NULL DEFAULT 'stopped',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tunnels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL DEFAULT 'cloudflared',
      mode TEXT NOT NULL DEFAULT 'quick',
      local_port INTEGER NOT NULL,
      instance_name TEXT DEFAULT '',
      token TEXT DEFAULT '',
      public_url TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'stopped',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      sess TEXT NOT NULL,
      expired INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL DEFAULT 'system',
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS telegram_bots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      protocol TEXT NOT NULL DEFAULT 'mtproto',
      api_id INTEGER NOT NULL DEFAULT 0,
      api_hash TEXT DEFAULT '',
      bot_token TEXT NOT NULL,
      dc_id INTEGER NOT NULL DEFAULT 2,
      test_mode INTEGER NOT NULL DEFAULT 0,
      transport_mode TEXT NOT NULL DEFAULT 'intermediate',
      proxy_secret TEXT DEFAULT '',
      api_base_url TEXT NOT NULL DEFAULT 'https://api.telegram.org',
      webhook_url TEXT DEFAULT '',
      webhook_secret TEXT DEFAULT '',
      auto_start INTEGER NOT NULL DEFAULT 0,
      control_enabled INTEGER NOT NULL DEFAULT 1,
      allow_shell_exec INTEGER NOT NULL DEFAULT 0,
      allowed_chat_ids TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'stopped',
      bot_user_id TEXT DEFAULT '',
      bot_username TEXT DEFAULT '',
      bot_first_name TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS telegram_sessions (
      bot_id INTEGER NOT NULL,
      dc_id INTEGER NOT NULL,
      test_mode INTEGER NOT NULL DEFAULT 0,
      auth_key_hex TEXT NOT NULL,
      auth_key_id_hex TEXT DEFAULT '',
      server_salt TEXT DEFAULT '0',
      time_offset INTEGER NOT NULL DEFAULT 0,
      pts INTEGER NOT NULL DEFAULT 0,
      qts INTEGER NOT NULL DEFAULT 0,
      date INTEGER NOT NULL DEFAULT 0,
      seq INTEGER NOT NULL DEFAULT 0,
      authorized INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (bot_id, dc_id, test_mode)
    );

    CREATE TABLE IF NOT EXISTS telegram_peers (
      bot_id INTEGER NOT NULL,
      bot_api_id TEXT NOT NULL,
      peer_type TEXT NOT NULL,
      mtproto_id TEXT NOT NULL,
      access_hash TEXT DEFAULT '0',
      username TEXT DEFAULT '',
      title TEXT DEFAULT '',
      first_name TEXT DEFAULT '',
      last_name TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      is_bot INTEGER NOT NULL DEFAULT 0,
      is_min INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (bot_id, bot_api_id)
    );

    CREATE TABLE IF NOT EXISTS telegram_updates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id INTEGER NOT NULL,
      update_type TEXT NOT NULL,
      chat_id TEXT DEFAULT '',
      from_id TEXT DEFAULT '',
      summary TEXT DEFAULT '',
      payload_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS telegram_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bot_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      trigger_type TEXT NOT NULL DEFAULT 'keyword',
      pattern TEXT DEFAULT '',
      action_type TEXT NOT NULL DEFAULT 'reply_text',
      action_payload_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  seedDefaultAdmin();
  return db;
}

function getDb() {
  if (!db) {
    return initDatabase();
  }
  return db;
}

function seedDefaultAdmin() {
  const database = getDb();
  const row = database.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (row && row.count === 0) {
    const username = process.env.NUSASERVER_DEFAULT_USER || 'admin';
    const password = process.env.NUSASERVER_DEFAULT_PASS || 'nusaserver123';
    const hash = bcrypt.hashSync(password, 10);
    database
      .prepare(
        'INSERT INTO users (username, password_hash, role, must_change_password) VALUES (?, ?, ?, ?)'
      )
      .run(username, hash, 'admin', 1);
  }
}

function logActivity(category, message) {
  try {
    const database = getDb();
    database
      .prepare('INSERT INTO activity_logs (category, message) VALUES (?, ?)')
      .run(category, message);
    // Keep log table bounded cleanly
    database.exec(
      'DELETE FROM activity_logs WHERE id NOT IN (SELECT id FROM activity_logs ORDER BY id DESC LIMIT 200)'
    );
  } catch (_) {
    // Non-critical logging should never crash request flow
  }
}

function getRecentActivity(limit = 20) {
  const database = getDb();
  return database
    .prepare('SELECT id, category, message, created_at FROM activity_logs ORDER BY id DESC LIMIT ?')
    .all(limit);
}

function getSetting(key, fallback = null) {
  const database = getDb();
  const row = database.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  const database = getDb();
  database
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .run(key, String(value));
}

function closeDatabase() {
  if (db) {
    try {
      db.close();
    } catch (_) {
      // ignore
    }
    db = null;
    currentDbPath = null;
  }
}

module.exports = {
  initDatabase,
  getDb,
  closeDatabase,
  logActivity,
  getRecentActivity,
  getSetting,
  setSetting,
};
