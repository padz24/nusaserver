const express = require('express');
const authController = require('../controllers/authController');
const { redirectIfAuthenticated, requireAuth } = require('../middleware/authMiddleware');
const { asyncHandler } = require('../middleware/validateMiddleware');

const router = express.Router();

router.get('/login', redirectIfAuthenticated, authController.showLoginPage);
router.post('/login', redirectIfAuthenticated, authController.handleLogin);
router.post('/logout', requireAuth, authController.handleLogout);
router.get('/logout', requireAuth, authController.handleLogout);
router.post('/api/auth/credentials', requireAuth, asyncHandler(authController.updateCredentials));

module.exports = router;
