// Actual Atlas + HTTP/auth/Agora signing. Does not join RTC or access media.
require('dotenv').config();
const assert = require('assert/strict');
const { randomUUID, randomBytes } = require('crypto');
const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const User = require('../src/models/User');
const StudySession = require('../src/models/StudySession');

async function run() {
  for (const name of ['AGORA_APP_ID', 'AGORA_APP_CERTIFICATE']) {
    if (!/^[a-f0-9]{32}$/i.test(process.env[name] || '')) throw new Error('Missing or invalid ' + name);
  }
  const userIds = [];
  let sessionId, server;
  try {
    await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
    const marker = 'agoracheck_' + randomUUID().replace(/-/g, '');
    const password = await bcrypt.hash(randomBytes(24).toString('hex'), 10);
    const users = [];
    for (let i = 0; i < 3; i++) {
      const user = await User.create({ name: 'Agora test fixture', username: marker + i, email: marker + i + '@example.invalid', password });
      users.push(user);
      userIds.push(user._id);
    }
    const session = await StudySession.create({
      title: marker, description: 'Temporary Agora endpoint test', subject: 'Test', courseCode: 'TEST',
      creator: users[0]._id, dateTime: new Date(Date.now() + 600000), duration: 30,
      currentParticipants: 2, interestedUsers: [{ user: users[1]._id, status: 'accepted' }],
    });
    sessionId = session._id;
    const app = express();
    app.use(express.json());
    app.use('/api/sessions', require('../src/routes/studySessionRoutes'));
    app.use(require('../src/utils/apiHelpers').errorHandler);
    server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
    const url = 'http://127.0.0.1:' + server.address().port + '/api/sessions/sessions/' + session.id + '/agora-token';
    async function request(user) {
      return fetch(url, { headers: user ? { Authorization: 'Bearer ' + user.generateAuthToken() } : {}, signal: AbortSignal.timeout(10000) });
    }
    assert.equal((await request()).status, 401);
    assert.equal((await request(users[2])).status, 403);
    for (const user of users.slice(0, 2)) {
      const response = await request(user);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.json();
      assert.equal(body.appId, process.env.AGORA_APP_ID);
      assert.equal(body.userAccount, user.id);
      assert.equal(body.uid, user.id);
      assert.equal(body.channelName, session.id);
      assert.equal(body.expiresIn, 3600);
      assert.equal(typeof body.token, 'string');
      assert(body.token.length > 100);
      assert(!JSON.stringify(body).includes(process.env.AGORA_APP_CERTIFICATE));
    }
    await StudySession.updateOne({ _id: sessionId }, { $set: { status: 'cancelled' } });
    assert.equal((await request(users[0])).status, 409);
    console.log('PASS: actual Atlas/HTTP authentication, creator and accepted-member token issuance, stranger/anonymous denial, inactive-session denial, private responses and one-hour expiry metadata.');
    console.log('This verifies local token issuance with configured credentials; Agora acceptance and actual audio/video still need client join tests.');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (sessionId) await StudySession.deleteOne({ _id: sessionId });
      if (userIds.length) await User.deleteMany({ _id: { $in: userIds } });
      if (sessionId || userIds.length) console.log('Temporary Agora test accounts/session removed.');
    } finally {
      await mongoose.disconnect();
    }
  }
}
if (require.main === module) run().catch(error => {
  console.error('Agora check failed:', error.name);
  process.exitCode = 1;
});
module.exports = run;
