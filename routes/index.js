const express = require('express');
const dashboardController = require('../controllers/dashboardController');
const telegramController = require('../controllers/telegramController');
const authRoutes = require('./authRoutes');
const instanceRoutes = require('./instanceRoutes');
const fileRoutes = require('./fileRoutes');
const terminalRoutes = require('./terminalRoutes');
const tunnelRoutes = require('./tunnelRoutes');
const telegramRoutes = require('./telegramRoutes');
const systemRoutes = require('./systemRoutes');
const { requireAuth } = require('../middleware/authMiddleware');
const { asyncHandler } = require('../middleware/validateMiddleware');

const router = express.Router();

// Public routes (login/logout + secret-token-verified Telegram Webhook receiver)
router.use(authRoutes);
router.post('/api/telegram/webhook/:id', asyncHandler(telegramController.receiveWebhookApi));

router.get('/', requireAuth, asyncHandler(dashboardController.showDashboard));
router.get('/api/system/metrics', requireAuth, asyncHandler(dashboardController.getMetricsApi));

router.use(instanceRoutes);
router.use(fileRoutes);
router.use(terminalRoutes);
router.use(tunnelRoutes);
router.use(telegramRoutes);
router.use(systemRoutes);

module.exports = router;
