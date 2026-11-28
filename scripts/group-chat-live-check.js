const assert = require('assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const { randomUUID, randomBytes } = require('crypto');
const bcrypt = require('bcryptjs');
const { io: connect } = require('socket.io-client');
const User = require('../src/models/User');
const Group = require('../src/models/BuddyGroup');
const Message = require('../src/models/Message');

async function run(options = {}) {
  let server, io;
  const accounts = [], sockets = [], groups = [];
  const log = options.quiet ? () => {} : console.log;
  try {
    await mongoose.connect(options.uri || process.env.MONGO_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
    await Message.collection.createIndex({ group: 1, timestamp: -1, _id: -1 });
    const marker = 'groupchatcheck_' + randomUUID().replace(/-/g, '');
    const password = await bcrypt.hash(randomBytes(24).toString('hex'), 10);
    for (let i = 0; i < 4; i++) {
      const user = await User.create({ name: 'Group chat test', username: marker + i, email: marker + i + '@example.invalid', password });
      accounts.push(user);
    }
    const [a, b, c, d] = accounts;
    const app = express();
    app.use(express.json());
    server = require('http').createServer(app);
    io = new (require('socket.io').Server)(server);
    app.set('io', io);
    require('../src/socket/chatSocket')(io);
    app.use('/api/buddies', require('../src/routes/buddyRoutes'));
    app.use('/api/chat', require('../src/routes/chatRoutes'));
    app.use(require('../src/utils/apiHelpers').errorHandler);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    async function api(method, path, user, body, expected = 200) {
      const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer ' + user.generateAuthToken() } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) });
      assert.equal(response.status, expected, method + ' ' + path + ' status');
      return response.json();
    }
    async function socket(user) {
      const client = connect(base, { auth: { token: user.generateAuthToken() }, transports: ['websocket'], forceNew: true, reconnection: false, autoConnect: false });
      sockets.push(client);
      await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('connect_error', reject); client.connect(); });
      return client;
    }
    const group = await api('POST', '/api/buddies/groups', a, { name: marker, privacy: 'private', members: [d.id] }, 201);
    groups.push(group._id);
    assert.equal(group.members.length, 1);
    assert.equal(group.members[0], a.id);
    const path = '/api/buddies/groups/' + group._id;
    const chat = '/api/chat/groups/' + group._id + '/messages';
    await api('GET', chat, undefined, undefined, 401);
    await api('GET', chat, d, undefined, 403);
    await api('POST', path + '/members', b, { userId: d.id }, 403);
    await api('POST', path + '/members', a, { userId: b.id });
    await api('POST', path + '/invitations', a, { userId: c.id });
    const invites = await api('GET', '/api/buddies/groups/invitations', c);
    assert(invites.some(row => row._id === group._id));
    assert(!JSON.stringify(invites).includes(group.invitationLink));
    await api('POST', path + '/invitations/accept', d, {}, 404);
    await api('GET', chat, c, undefined, 403);
    await api('POST', path + '/invitations/decline', c, {});
    await api('POST', path + '/invitations/accept', c, {}, 404);
    await api('POST', path + '/invitations', a, { userId: c.id });
    await api('POST', path + '/invitations/accept', c, {});
    assert((await api('GET', '/api/buddies/groups/mine', c)).some(row => row._id === group._id));
    log('PASS: real group creation, owner-only adding, user invitations/decline/accept, member listing and invitation privacy');

    const clients = await Promise.all(accounts.map(socket));
    const received = clients.map(() => []);
    clients.forEach((client, index) => client.on('groupMessage', row => received[index].push(row)));
    const send = (index, payload) => clients[index].timeout(30000).emitWithAck('sendGroupMessage', payload);
    const first = await send(0, { groupId: group._id, message: 'Real group message', sender: d.id, recipient: d.id, room: 'user:' + d.id });
    assert.equal(first.ok, true);
    assert.equal(first.message.sender, a.id);
    assert.equal(first.message.group, group._id);
    assert.equal(first.message.recipient, undefined);
    await new Promise(resolve => setTimeout(resolve, 250));
    for (let i = 0; i < 3; i++) assert(received[i].some(row => row._id === first.message._id));
    assert.equal(received[3].length, 0);
    assert.equal((await send(3, { groupId: group._id, message: 'Forbidden' })).status, 403);
    assert.equal((await send(0, { groupId: group._id, message: ' ' })).status, 400);
    assert.equal((await send(0, { groupId: 'invalid', message: 'Invalid' })).status, 400);
    const reply = await api('POST', chat, b, { message: 'HTTP group reply', sender: d.id }, 201);
    assert.equal(reply.sender, b.id);
    const history = await api('GET', chat + '?limit=1', c);
    assert.equal(history.length, 1);
    assert.equal(history[0]._id, reply._id);
    log('PASS: real group Socket.IO delivery to members only, sender spoof protection, HTTP sending, MongoDB history and pagination');

    await api('PUT', path, a, { privacy: 'public' });
    await api('GET', chat, d, undefined, 403);
    await api('PUT', path, a, { privacy: 'private' });
    await api('DELETE', path + '/members/' + b.id, c, undefined, 403);
    await api('DELETE', path + '/members/' + b.id, a);
    await api('POST', path + '/join', b, { invitationLink: group.invitationLink }, 403);
    await api('GET', chat, b, undefined, 403);
    assert.equal((await send(1, { groupId: group._id, message: 'Removed member' })).status, 403);
    const latest = await send(0, { groupId: group._id, message: 'After removal' });
    assert.equal(latest.ok, true);
    await new Promise(resolve => setTimeout(resolve, 250));
    assert(!received[1].some(row => row._id === latest.message._id));
    await api('POST', path + '/leave', c, {});
    await api('GET', chat, c, undefined, 403);
    await api('POST', path + '/leave', a, {}, 409);
    await api('DELETE', path, a);
    assert.equal(await Message.countDocuments({ group: group._id }), 0);
    await api('GET', chat, a, undefined, 404);
    log('PASS: removed/left members lose existing-socket delivery and history, public groups still require chat membership, group deletion clears messages');
    return { passed: true };
  } finally {
    for (const client of sockets) client.disconnect();
    try {
      if (mongoose.connection.readyState === 1) {
        await Message.deleteMany({ group: { $in: groups } });
        await Group.deleteMany({ _id: { $in: groups } });
        await User.deleteMany({ _id: { $in: accounts.map(user => user._id) } });
        log('Temporary group-chat accounts, groups and messages removed.');
      }
    } finally {
      if (io) await new Promise(resolve => io.close(resolve));
      await mongoose.disconnect();
    }
  }
}
if (require.main === module) {
  require('dotenv').config();
  run().catch(error => { console.error('Group-chat live check failed:', error.name, error.message); process.exitCode = 1; });
}
module.exports = run;
