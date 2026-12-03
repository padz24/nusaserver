const express = require('express');
const systemController = require('../controllers/systemController');
const { requireAuth } = require('../middleware/authMiddleware');
const { asyncHandler } = require('../middleware/validateMiddleware');

const router = express.Router();
router.use(requireAuth);

router.get('/system', asyncHandler(systemController.showSystemPage));
router.get('/api/system/android', asyncHandler(systemController.getAndroidStatusApi));
router.post('/api/system/wakelock', asyncHandler(systemController.toggleWakeLockApi));
router.post('/api/system/battery-confirm', asyncHandler(systemController.confirmBatteryApi));

module.exports = router;
