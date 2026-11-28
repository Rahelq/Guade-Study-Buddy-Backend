require('dotenv').config();
const { io } = require('socket.io-client');
// Manual opt-in only. No message is sent unless SOCKET_TEST_MESSAGE is set.
const token = process.env.SOCKET_TEST_TOKEN;
const recipientId = process.env.SOCKET_TEST_RECIPIENT_ID;
if (!token) {
  console.error(
    'Set SOCKET_TEST_TOKEN in your ignored .env to a logged-in test account token.'
  );
  process.exitCode = 1;
} else {
  const socket = io(process.env.BACKEND_URL || 'http://localhost:5050', {
    auth: { token },
    reconnection: false,
  });
  socket.on('connect', async () => {
    console.log('Authenticated chat connection established');
    try {
      if (recipientId) {
        const joined = await socket
          .timeout(10000)
          .emitWithAck('joinRoom', { recipientId });
        console.log('Conversation access:', joined.ok ? 'allowed' : 'denied');
      }
      if (recipientId && process.env.SOCKET_TEST_MESSAGE) {
        const result = await socket
          .timeout(10000)
          .emitWithAck('sendMessage', {
            recipientId,
            message: process.env.SOCKET_TEST_MESSAGE,
          });
        console.log('Send acknowledgement:', {
          ok: result.ok,
          status: result.status,
          messageId: result.message?._id,
        });
      }
    } catch (_) {
      console.error('Chat operation timed out');
    }
  });
  socket.on('message', (value) =>
    console.log('New chat message', { id: value._id, sender: value.sender })
  );
  socket.on('messageError', (value) =>
    console.error('Chat request failed', {
      status: value.status,
      message: value.message,
    })
  );
  socket.on('connect_error', (value) => {
    console.error('Connection rejected', {
      status: value.data?.status,
      message: value.message,
    });
    socket.disconnect();
    process.exitCode = 1;
  });
}
