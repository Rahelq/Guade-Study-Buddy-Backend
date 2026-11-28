const express = require('express');
const router = express.Router();
const controller = require('../controllers/resourceController');
const authenticate = require('../middleware/authMiddleware');
const upload = require('../middleware/resourceUpload');
router.use(authenticate);
router.get('/search', controller.searchResources);
for (const category of ['articles', 'documents', 'videos']) {
  router.get('/' + category, controller.list(category));
  router.get('/' + category + '/:id', controller.requireResource(category), controller.get(category));
  if (category !== 'articles') router.get('/' + category + '/:id/access', controller.requireResource(category), controller.access(category));
  const parse = category === 'articles' ? [] : [upload(category)];
  router.post('/' + category, ...parse, controller.create(category));
  router.put('/' + category + '/:id', controller.requireResource(category, true), ...parse, controller.update(category));
  router.delete('/' + category + '/:id', controller.requireResource(category, true), controller.remove(category));
}
router.use(controller.errorHandler);
module.exports = router;
