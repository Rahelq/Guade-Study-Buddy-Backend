const User = require('../models/User');
const { authenticateToken } = require('../middleware/authMiddleware');
const messages = require('../services/messageService');
const groupChat = require('../services/groupChatService');
const { fail, id } = require('../utils/apiHelpers');
module.exports = (io) => {
  io.use(async (socket, next) => {
    const header = /^Bearer ([^\s]+)$/i.exec(
      socket.handshake.headers.authorization || ''
    );
    const token = socket.handshake.auth?.token || header?.[1];
    try {
      socket.data.user = await authenticateToken(token);
      socket.data.token = token;
      next();
    } catch (error) {
      const safe = new Error(
        error.status ? error.message : 'Authentication failed'
      );
      safe.data = { status: error.status || 401 };
      next(safe);
    }
  });
  io.on('connection', (socket) => {
    socket.join('user:' + socket.data.user.id);
    const expiry = socket.data.user.authExpiresAt;
    const timer = expiry
      ? setTimeout(
          () => socket.disconnect(true),
          Math.min(2147483647, Math.max(0, expiry - Date.now()))
        )
      : undefined;
    socket.once('disconnect', () => clearTimeout(timer));
    const handle = (fn) => async (payload, ack) => {
      try {
        const user = await authenticateToken(socket.data.token);
        const value = await fn(payload, user);
        if (typeof ack === 'function') ack({ ok: true, ...value });
      } catch (error) {
        const value = {
          ok: false,
          status: error.status || 500,
          message: error.status ? error.message : 'Message operation failed',
        };
        if (typeof ack === 'function') ack(value);
        else socket.emit('messageError', value);
        if (error.status === 401) socket.disconnect(true);
      }
    };
    socket.on(
      'joinRoom',
      handle(async (payload, user) => {
        let recipient;
        if (payload && typeof payload === 'object')
          recipient = id(
            payload.recipientId || payload.recipient,
            'recipient ID'
          );
        else if (typeof payload === 'string') {
          if (payload === 'user:' + user.id) return { room: payload };
          const match = /^room_between_([a-f0-9]{24})_([a-f0-9]{24})$/i.exec(
            payload
          );
          if (!match || !match.slice(1).includes(user.id))
            throw fail(403, 'Only your own conversations may be joined');
          recipient = match[1] === user.id ? match[2] : match[1];
        } else throw fail(400, 'Recipient required');
        if (!(await User.exists({ _id: recipient })))
          throw fail(404, 'Recipient not found');
        const room = 'room_between_' + [user.id, recipient].sort().join('_');
        await socket.join(room);
        return { room };
      })
    );
    socket.on(
      'sendMessage',
      handle(async (payload, user) => {
        const message = await messages.create(user.id, payload);
        messages.broadcast(io, message);
        return { message: message.toObject() };
      })
    );
    socket.on('sendGroupMessage', handle(async (payload, user) => {
      const message = await groupChat.create(payload?.groupId, user.id, payload);
      await groupChat.broadcast(io, message);
      return { message: message.toObject() };
    }));
  });
};
