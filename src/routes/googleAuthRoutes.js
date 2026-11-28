const express = require('express');
const router = express.Router();
const googleAuthController = require('../controllers/googleAuthController');

// Google login/signup route
router.post('/google-login', googleAuthController.googleLogin);
router.post('/google-link', require('../middleware/authMiddleware'), googleAuthController.googleLink);

module.exports = router;
