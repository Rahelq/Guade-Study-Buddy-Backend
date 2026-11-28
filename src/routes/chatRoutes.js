const router = require('express').Router();
const controller = require('../controllers/chatController');
router.use(require('../middleware/authMiddleware'));
router.get('/messages', controller.getMessages);
router.post('/messages', controller.sendMessage);
router.get('/groups/:groupId/messages', controller.getGroupMessages);
router.post('/groups/:groupId/messages', controller.sendGroupMessage);
router.use(require('../utils/apiHelpers').errorHandler);
module.exports = router;
