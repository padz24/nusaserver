const express = require('express');
const terminalController = require('../controllers/terminalController');
const { requireAuth } = require('../middleware/authMiddleware');
const { asyncHandler } = require('../middleware/validateMiddleware');

const router = express.Router();
router.use(requireAuth);

router.get('/terminal', asyncHandler(terminalController.showTerminalPage));

module.exports = router;
