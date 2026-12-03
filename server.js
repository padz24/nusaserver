const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const expressLayouts = require('express-ejs-layouts');
const { Server } = require('socket.io');

const { ROOT_DIR, DATA_DIR, INSTANCES_DIR, LOGS_DIR, loadEnvFile } = require('./config/env');
loadEnvFile();

const { initDatabase, closeDatabase } = require('./config/database');
const { createSessionMiddleware } = require('./config/auth');
const { attachUserLocals, socketAuthMiddleware } = require('./middleware/authMiddleware');
const { sanitizeInstanceName } = require('./middleware/validateMiddleware');
const routes = require('./routes');

const systemMonitorService = require('./services/systemMonitorService');
const androidService = require('./services/androidService');
const terminalService = require('./services/terminalService');
const logStreamService = require('./services/logStreamService');
const tunnelService = require('./services/tunnelService');
const telegramService = require('./services/telegram/telegramService');
const pm2Service = require('./services/pm2Service');

function ensureDirectories() {
  for (const dir of [DATA_DIR, INSTANCES_DIR, LOGS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function createApp(options = {}) {
  ensureDirectories();
  initDatabase(options.dbPath);

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: false },
  });

  const sessionMiddleware = createSessionMiddleware();

  app.set('view engine', 'ejs');
  app.set('views', path.join(ROOT_DIR, 'views'));
  app.use(expressLayouts);
  app.set('layout', 'layout');

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use(sessionMiddleware);
  app.use(attachUserLocals);

  // Serve static assets + local offline-ready vendor assets
  app.use(express.static(path.join(ROOT_DIR, 'public')));
  app.use('/vendor/xterm', express.static(path.join(ROOT_DIR, 'node_modules', '@xterm', 'xterm')));
  app.use('/vendor/xterm-fit', express.static(path.join(ROOT_DIR, 'node_modules', '@xterm', 'addon-fit')));
  app.use('/vendor/chartjs', express.static(path.join(ROOT_DIR, 'node_modules', 'chart.js', 'dist')));

  app.use(routes);

  // 404 handler
  app.use((req, res) => {
    if (req.originalUrl.startsWith('/api/')) {
      return res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
    }
    if (!req.user) {
      return res.redirect('/login');
    }
    return res.status(404).render('pages/error', {
      title: 'Halaman Tidak Ditemukan',
      pageId: 'error',
      message: 'Halaman yang Anda cari tidak tersedia di NusaServer.',
    });
  });

  // Central error handler
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const statusCode = err.status || (err.message?.includes('tidak ditemukan') ? 404 : 400);
    if (req.originalUrl.startsWith('/api/') || req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(statusCode).json({
        error: err.message || 'Terjadi kesalahan pada server.',
      });
    }
    return res.status(statusCode).render('pages/error', {
      title: 'Terjadi Kesalahan',
      pageId: 'error',
      layout: req.user ? 'layout' : false,
      message: err.message || 'Terjadi kesalahan internal.',
    });
  });

  // Socket.io auth & real-time channels
  io.use(socketAuthMiddleware(sessionMiddleware));
  tunnelService.setIo(io);
  telegramService.setIo(io);

  io.on('connection', (socket) => {
    let ptySession = null;

    // Live instance log streaming
    socket.on('instance:subscribeLogs', ({ name } = {}) => {
      try {
        const safeName = sanitizeInstanceName(name);
        const room = `logs:${safeName}`;
        socket.join(room);
        logStreamService.ensureWatcher(io, safeName);
      } catch (_) {
        // ignore invalid instance name
      }
    });

    socket.on('instance:unsubscribeLogs', ({ name } = {}) => {
      try {
        const safeName = sanitizeInstanceName(name);
        socket.leave(`logs:${safeName}`);
      } catch (_) {
        // ignore
      }
    });

    // Interactive Web Terminal (Debian PTY / Windows ConPTY)
    socket.on('terminal:open', ({ instanceName = '', cols = 100, rows = 28, shell = '' } = {}) => {
      if (ptySession) {
        ptySession.kill();
        ptySession = null;
      }

      ptySession = terminalService.createTerminalSession({
        instanceName,
        cols,
        rows,
        shell,
        onData: (data) => {
          socket.emit('terminal:output', data);
        },
        onExit: (code) => {
          socket.emit('terminal:exit', { code });
          ptySession = null;
        },
      });

      socket.emit('terminal:ready', {
        mode: ptySession.mode,
        shell: ptySession.shell || '',
        cwd: ptySession.cwd,
      });
    });

    socket.on('terminal:input', (data) => {
      if (ptySession) {
        ptySession.write(data);
      }
    });

    socket.on('terminal:resize', ({ cols, rows } = {}) => {
      if (ptySession && cols && rows) {
        ptySession.resize(cols, rows);
      }
    });

    socket.on('terminal:close', () => {
      if (ptySession) {
        ptySession.kill();
        ptySession = null;
      }
    });

    socket.on('disconnect', () => {
      if (ptySession) {
        ptySession.kill();
        ptySession = null;
      }
    });
  });

  return { app, server, io };
}

function startServer(port = Number(process.env.PORT || 3000), host = process.env.HOST || '0.0.0.0') {
  const { app, server, io } = createApp();
  systemMonitorService.setMetricsListener((snapshot) => {
    telegramService.checkMetricsAlerts(snapshot);
  });
  systemMonitorService.startSystemMonitor(io, 2000);
  telegramService.autoStartBots().catch(() => {});

  server.listen(port, host, () => {
    console.log(`[NusaServer] Panel berjalan di http://${host}:${port}`);
    console.log(`[NusaServer] Direktori Instances: ${INSTANCES_DIR}`);
  });

  const shutdown = () => {
    console.log('\n[NusaServer] Menutup panel dengan aman...');
    systemMonitorService.stopSystemMonitor();
    androidService.stopWindowsWakeLock();
    logStreamService.stopAllLogWatchers();
    tunnelService.stopAllTunnels();
    telegramService.stopAllBots().catch(() => {});
    pm2Service.disconnectPm2();
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  if (process.platform === 'win32') {
    process.on('SIGBREAK', shutdown);
  }

  return { app, server, io, shutdown };
}

if (require.main === module) {
  startServer();
}

module.exports = {
  createApp,
  startServer,
};
