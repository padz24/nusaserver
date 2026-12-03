const express = require('express');
const tunnelController = require('../controllers/tunnelController');
const { requireAuth } = require('../middleware/authMiddleware');
const { asyncHandler } = require('../middleware/validateMiddleware');

const router = express.Router();
router.use(requireAuth);

router.get('/tunnels', asyncHandler(tunnelController.showTunnelsPage));
router.get('/api/tunnels', asyncHandler(tunnelController.listTunnelsApi));
router.post('/api/tunnels', asyncHandler(tunnelController.createTunnelApi));
router.post('/api/tunnels/install-cloudflared', asyncHandler(tunnelController.installCloudflaredApi));
router.post('/api/tunnels/:id/start', asyncHandler(tunnelController.startTunnelApi));
router.post('/api/tunnels/:id/stop', asyncHandler(tunnelController.stopTunnelApi));
router.delete('/api/tunnels/:id', asyncHandler(tunnelController.deleteTunnelApi));

module.exports = router;
