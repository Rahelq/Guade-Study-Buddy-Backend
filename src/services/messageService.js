const User = require('../models/User');
const Message = require('../models/Message');
const { fail, id, string } = require('../utils/apiHelpers');
async function create(sender, payload) {
  if (!payload || typeof payload !== 'object')
    throw fail(400, 'Message payload required');
  const recipient = id(
    payload.recipientId || payload.recipient,
    'recipient ID'
  );
  if (recipient === sender) throw fail(400, 'Select another recipient');
  if (!(await User.exists({ _id: recipient })))
    throw fail(404, 'Recipient not found');
  return Message.create({
    sender,
    recipient,
    message: string(payload.message, 'message', 5000),
  });
}
function broadcast(io, message) {
  if (io)
    io.to('user:' + String(message.sender))
      .to('user:' + String(message.recipient))
      .emit('message', message.toObject ? message.toObject() : message);
}
module.exports = { create, broadcast };
