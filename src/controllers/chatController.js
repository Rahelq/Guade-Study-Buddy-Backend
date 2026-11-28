const Message = require('../models/Message');
const User = require('../models/User');
const service = require('../services/messageService');
const groups = require('../services/groupChatService');
const { wrap, fail, id, paging } = require('../utils/apiHelpers');
exports.getMessages = wrap(async (req, res) => {
  const recipient = id(req.query.recipientId, 'recipient ID');
  if (!(await User.exists({ _id: recipient })))
    throw fail(404, 'Recipient not found');
  const { limit, skip } = paging(req.query);
  const rows = await Message.find({
    $or: [
      { sender: req.user.id, recipient },
      { sender: recipient, recipient: req.user.id },
    ],
  })
    .sort({ timestamp: -1, _id: -1 })
    .skip(skip)
    .limit(limit)
    .populate('sender', 'name profilePic')
    .populate('recipient', 'name profilePic');
  res.json(rows.reverse());
});
exports.sendMessage = wrap(async (req, res) => {
  const message = await service.create(req.user.id, req.body);
  service.broadcast(req.app.get('io'), message);
  res.status(201).json(message);
});
exports.getGroupMessages = wrap(async (req, res) => {
  const group = await groups.membership(req.params.groupId, req.user.id);
  const { limit, skip } = paging(req.query);
  const rows = await Message.find({ group: group._id })
    .sort({ timestamp: -1, _id: -1 }).skip(skip).limit(limit)
    .populate('sender', 'name profilePic');
  res.set('Cache-Control', 'no-store').json(rows.reverse());
});
exports.sendGroupMessage = wrap(async (req, res) => {
  const message = await groups.create(req.params.groupId, req.user.id, req.body);
  await groups.broadcast(req.app.get('io'), message);
  res.status(201).json(message);
});
