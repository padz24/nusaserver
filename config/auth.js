const crypto = require('crypto');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { getDb, getSetting, setSetting } = require('./database');

class SQLiteSessionStore extends session.Store {
  constructor(ttlMs = 7 * 24 * 60 * 60 * 1000) {
    super();
    this.ttlMs = ttlMs;
  }

  get(sid, callback) {
    try {
      const db = getDb();
      const now = Date.now();
      db.prepare('DELETE FROM sessions WHERE expired < ?').run(now);
      const row = db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expired >= ?').get(sid, now);
      if (!row) return callback(null, null);
      return callback(null, JSON.parse(row.sess));
    } catch (err) {
      return callback(err);
    }
  }

  set(sid, sess, callback) {
    try {
      const db = getDb();
      const maxAge = sess?.cookie?.maxAge || this.ttlMs;
      const expired = Date.now() + maxAge;
      const serialized = JSON.stringify(sess);
      db.prepare(
        `INSERT INTO sessions (sid, sess, expired)
         VALUES (?, ?, ?)
         ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expired = excluded.expired`
      ).run(sid, serialized, expired);
      return callback(null);
    } catch (err) {
      return callback(err);
    }
  }

  destroy(sid, callback) {
    try {
      const db = getDb();
      db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      return callback(null);
    } catch (err) {
      return callback(err);
    }
  }

  touch(sid, sess, callback) {
    this.set(sid, sess, callback);
  }
}

function getOrCreateSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET !== 'change-this-nusaserver-session-secret') {
    return process.env.SESSION_SECRET;
  }
  const saved = getSetting('session_secret');
  if (saved) return saved;
  const generated = crypto.randomBytes(32).toString('hex');
  setSetting('session_secret', generated);
  return generated;
}

function createSessionMiddleware() {
  return session({
    name: 'nusaserver.sid',
    secret: getOrCreateSessionSecret(),
    resave: false,
    saveUninitialized: false,
    store: new SQLiteSessionStore(),
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  });
}

function authenticateUser(username, password) {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) return null;
  const valid = bcrypt.compareSync(password, user.password_hash);
  if (!valid) return null;
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    mustChangePassword: Boolean(user.must_change_password),
  };
}

function getUserById(id) {
  const db = getDb();
  const user = db
    .prepare('SELECT id, username, role, must_change_password, created_at, updated_at FROM users WHERE id = ?')
    .get(id);
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    mustChangePassword: Boolean(user.must_change_password),
    createdAt: user.created_at,
    updatedAt: user.updated_at,
  };
}

function updateUserCredentials(userId, { newUsername, currentPassword, newPassword }) {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) {
    throw new Error('Pengguna tidak ditemukan.');
  }
  if (!bcrypt.compareSync(currentPassword || '', user.password_hash)) {
    throw new Error('Password saat ini salah.');
  }

  const targetUsername = (newUsername || user.username).trim();
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(targetUsername)) {
    throw new Error('Username harus 3-32 karakter (huruf, angka, _, ., -).');
  }

  let nextHash = user.password_hash;
  let mustChange = user.must_change_password;
  if (newPassword) {
    if (newPassword.length < 6) {
      throw new Error('Password baru minimal 6 karakter.');
    }
    nextHash = bcrypt.hashSync(newPassword, 10);
    mustChange = 0;
  }

  db.prepare(
    `UPDATE users SET username = ?, password_hash = ?, must_change_password = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(targetUsername, nextHash, mustChange, userId);

  return getUserById(userId);
}

module.exports = {
  SQLiteSessionStore,
  createSessionMiddleware,
  authenticateUser,
  getUserById,
  updateUserCredentials,
};
