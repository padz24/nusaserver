const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const telegramController = require('../controllers/telegramController');
const { DATA_DIR } = require('../config/env');
const { requireAuth } = require('../middleware/authMiddleware');
const { asyncHandler } = require('../middleware/validateMiddleware');

const uploadTmpDir = path.join(DATA_DIR, 'tmp-uploads');
fs.mkdirSync(uploadTmpDir, { recursive: true });

const mediaUpload = multer({
  dest: uploadTmpDir,
  limits: {
    fileSize: 2 * 1024 * 1024 * 1024, // 2 GB MTProto limit!
    files: 1,
  },
});

const router = express.Router();

// Public Webhook receiver (authenticated via X-Telegram-Bot-Api-Secret-Token per bot)
router.post('/api/telegram/webhook/:id', asyncHandler(telegramController.receiveWebhookApi));

// All panel UI & management APIs require authenticated NusaServer admin session
router.use(requireAuth);

router.get('/telegram', asyncHandler(telegramController.showTelegramPage));

// Bots CRUD & Lifecycle
router.get('/api/telegram/bots', asyncHandler(telegramController.listBotsApi));
router.post('/api/telegram/bots', asyncHandler(telegramController.createBotApi));
router.get('/api/telegram/bots/:id', asyncHandler(telegramController.getBotApi));
router.put('/api/telegram/bots/:id', asyncHandler(telegramController.updateBotApi));
router.delete('/api/telegram/bots/:id', asyncHandler(telegramController.deleteBotApi));
router.post('/api/telegram/bots/:id/start', asyncHandler(telegramController.startBotApi));
router.post('/api/telegram/bots/:id/stop', asyncHandler(telegramController.stopBotApi));
router.post('/api/telegram/bots/:id/restart', asyncHandler(telegramController.restartBotApi));
router.post('/api/telegram/bots/:id/clear-session', asyncHandler(telegramController.clearSessionApi));

// Universal Layer 225 TL RPC Console
router.post('/api/telegram/bots/:id/rpc', asyncHandler(telegramController.invokeRpcApi));

// Messaging, Media, Polls, Checklists, Invoices, Reactions, Typing/AI Draft
router.post('/api/telegram/bots/:id/send-message', asyncHandler(telegramController.sendMessageApi));
router.post(
  '/api/telegram/bots/:id/send-media',
  mediaUpload.single('file'),
  asyncHandler(telegramController.sendMediaApi)
);
router.post('/api/telegram/bots/:id/interactive', asyncHandler(telegramController.sendInteractiveApi));

// Bot Commands, Menu Button & Profile Info
router.get('/api/telegram/bots/:id/commands', asyncHandler(telegramController.getBotCommandsApi));
router.post('/api/telegram/bots/:id/commands', asyncHandler(telegramController.setBotCommandsApi));
router.delete('/api/telegram/bots/:id/commands', asyncHandler(telegramController.resetBotCommandsApi));
router.get('/api/telegram/bots/:id/bot-info', asyncHandler(telegramController.getBotInfoApi));
router.post('/api/telegram/bots/:id/bot-info', asyncHandler(telegramController.setBotInfoApi));

// Groups, Channels, Forums, Verification, Stars & Webhook Management
router.post('/api/telegram/bots/:id/chat-admin', asyncHandler(telegramController.chatAdminApi));
router.get('/api/telegram/bots/:id/stars', asyncHandler(telegramController.starsApi));
router.post('/api/telegram/bots/:id/stars', asyncHandler(telegramController.starsApi));
router.post('/api/telegram/bots/:id/webhook', asyncHandler(telegramController.webhookControlApi));

// Peers DB, Live Updates & Custom Automation Rules
router.get('/api/telegram/bots/:id/peers', asyncHandler(telegramController.listPeersApi));
router.post('/api/telegram/bots/:id/peers/resolve', asyncHandler(telegramController.resolvePeerApi));
router.get('/api/telegram/bots/:id/updates', asyncHandler(telegramController.listUpdatesApi));
router.delete('/api/telegram/bots/:id/updates', asyncHandler(telegramController.clearUpdatesApi));
router.get('/api/telegram/bots/:id/rules', asyncHandler(telegramController.listRulesApi));
router.post('/api/telegram/bots/:id/rules', asyncHandler(telegramController.createRuleApi));
router.put('/api/telegram/bots/:id/rules/:ruleId', asyncHandler(telegramController.updateRuleApi));
router.delete('/api/telegram/bots/:id/rules/:ruleId', asyncHandler(telegramController.deleteRuleApi));

// Server Alerts Config
router.get('/api/telegram/alerts', asyncHandler(telegramController.getAlertsConfigApi));
router.put('/api/telegram/alerts', asyncHandler(telegramController.updateAlertsConfigApi));
router.post('/api/telegram/alerts/test', asyncHandler(telegramController.testAlertApi));

// Official TL-Schema Explorer & Sync
router.get('/api/telegram/schema/stats', asyncHandler(telegramController.schemaStatsApi));
router.get('/api/telegram/schema', asyncHandler(telegramController.searchSchemaApi));
router.get('/api/telegram/schema/item/:name', asyncHandler(telegramController.getSchemaItemApi));
router.post('/api/telegram/schema/sync', asyncHandler(telegramController.syncSchemaApi));

// Developer Utility Tools (Dialog ID Converter, Entity Parser, Mini App / Login HMAC Verifier)
router.post('/api/telegram/tools/convert-id', asyncHandler(telegramController.convertDialogIdToolApi));
router.post('/api/telegram/tools/parse-entities', asyncHandler(telegramController.parseEntitiesToolApi));
router.post('/api/telegram/tools/verify-webapp', asyncHandler(telegramController.verifyWebAppToolApi));

module.exports = router;
