const express = require('express');
const instanceController = require('../controllers/instanceController');
const { requireAuth } = require('../middleware/authMiddleware');
const { asyncHandler } = require('../middleware/validateMiddleware');

const router = express.Router();

router.use(requireAuth);

router.get('/instances', asyncHandler(instanceController.showInstancesPage));
router.get('/instances/:name', asyncHandler(instanceController.showInstanceDetailPage));

router.get('/api/instances', asyncHandler(instanceController.listInstancesApi));
router.post('/api/instances', asyncHandler(instanceController.createInstanceApi));
router.get('/api/instances/:name', asyncHandler(instanceController.getInstanceApi));
router.put('/api/instances/:name', asyncHandler(instanceController.updateInstanceApi));
router.post('/api/instances/:name/start', asyncHandler(instanceController.startInstanceApi));
router.post('/api/instances/:name/stop', asyncHandler(instanceController.stopInstanceApi));
router.post('/api/instances/:name/restart', asyncHandler(instanceController.restartInstanceApi));
router.delete('/api/instances/:name', asyncHandler(instanceController.deleteInstanceApi));
router.get('/api/instances/:name/logs', asyncHandler(instanceController.getLogsApi));
router.delete('/api/instances/:name/logs', asyncHandler(instanceController.clearLogsApi));

module.exports = router;
