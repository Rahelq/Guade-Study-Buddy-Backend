const router = require('express').Router();
const controller = require('../controllers/profileController');
router.use(require('../middleware/authMiddleware'));
router.get('/', controller.getProfile);
router.get('/:userId/picture', controller.picture);
router.put(
  '/',
  require('../middleware/resourceUpload')('profiles'),
  controller.editProfile
);
router.use(require('../utils/apiHelpers').errorHandler);
module.exports = router;
