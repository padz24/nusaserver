const { getUserById } = require('../config/auth');
const { getHostPlatformInfo } = require('../config/platform');

function attachUserLocals(req, res, next) {
  res.locals.user = null;
  res.locals.currentPath = req.path;
  res.locals.appName = 'NusaServer';
  res.locals.hostPlatform = getHostPlatformInfo();

  if (req.session && req.session.userId) {
    const user = getUserById(req.session.userId);
    if (user) {
      req.user = user;
      res.locals.user = user;
    } else {
      req.session.destroy(() => {});
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (req.user) {
    return next();
  }
  if (req.originalUrl.startsWith('/api/') || req.xhr || req.headers.accept?.includes('application/json')) {
    return res.status(401).json({ error: 'Sesi berakhir. Silakan login kembali.' });
  }
  return res.redirect('/login');
}

function redirectIfAuthenticated(req, res, next) {
  if (req.user) {
    return res.redirect('/');
  }
  return next();
}

function socketAuthMiddleware(sessionMiddleware) {
  return (socket, next) => {
    sessionMiddleware(socket.request, {}, (err) => {
      if (err) return next(err);
      const userId = socket.request.session?.userId;
      if (!userId) {
        return next(new Error('Unauthorized'));
      }
      const user = getUserById(userId);
      if (!user) {
        return next(new Error('Unauthorized'));
      }
      socket.user = user;
      return next();
    });
  };
}

module.exports = {
  attachUserLocals,
  requireAuth,
  redirectIfAuthenticated,
  socketAuthMiddleware,
};
