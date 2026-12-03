const { authenticateUser, updateUserCredentials } = require('../config/auth');
const { logActivity } = require('../config/database');

function showLoginPage(req, res) {
  res.render('pages/login', {
    title: 'Masuk ke NusaServer',
    layout: false,
    error: req.query.error || null,
  });
}

function handleLogin(req, res) {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');

  const user = authenticateUser(username, password);
  if (!user) {
    try {
      require('../services/telegram/telegramService').notifyLoginFailure(username, req.ip || '');
    } catch (_) {
      // non-critical alert hook
    }
    return res.status(401).render('pages/login', {
      title: 'Masuk ke NusaServer',
      layout: false,
      error: 'Username atau password tidak sesuai.',
      lastUsername: username,
    });
  }

  return req.session.regenerate((err) => {
    if (err) {
      return res.status(500).render('pages/login', {
        title: 'Masuk ke NusaServer',
        layout: false,
        error: 'Gagal memulai sesi login.',
      });
    }
    req.session.userId = user.id;
    logActivity('auth', `Pengguna "${user.username}" masuk ke panel.`);
    return req.session.save(() => res.redirect('/'));
  });
}

function handleLogout(req, res) {
  const username = req.user?.username || 'unknown';
  req.session.destroy(() => {
    logActivity('auth', `Pengguna "${username}" keluar dari panel.`);
    res.clearCookie('nusaserver.sid');
    res.redirect('/login');
  });
}

function updateCredentials(req, res) {
  const { newUsername, currentPassword, newPassword } = req.body;
  const updated = updateUserCredentials(req.user.id, {
    newUsername,
    currentPassword,
    newPassword,
  });
  logActivity('auth', `Kredensial akun diperbarui (${updated.username}).`);
  return res.json({
    ok: true,
    user: updated,
    message: 'Kredensial akun berhasil diperbarui.',
  });
}

module.exports = {
  showLoginPage,
  handleLogin,
  handleLogout,
  updateCredentials,
};
