process.env.JWT_SECRET = 'backend-isolated-test-secret';
jest.mock('../src/utils/email', () => ({ sendResetPasswordEmail: jest.fn() }));
jest.mock('../src/utils/googleAuth', () => ({ verifyGoogleToken: jest.fn() }));
const fs = require('fs');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
let replica;
beforeAll(async () => {
  const installed = 'C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe';
  if (!process.env.MONGOMS_SYSTEM_BINARY && fs.existsSync(installed)) {
    process.env.MONGOMS_SYSTEM_BINARY = installed;
    process.env.MONGOMS_SYSTEM_BINARY_VERSION_CHECK = 'false';
  }
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
}, 120000);
test('email delivery failure returns an error and clears the unusable reset token', async () => {
  await mongoose.connect(replica.getUri(), { autoIndex: false });
  const User = require('../src/models/User');
  const user = await User.create({
    name: 'Email failure test',
    username: 'email-failure-test',
    email: 'email-failure@example.test',
    password: 'test-password-hash',
  });
  const email = require('../src/utils/email');
  email.sendResetPasswordEmail.mockRejectedValueOnce(
    new Error('Provider unavailable')
  );
  const app = require('express')();
  app.use(require('express').json());
  app.use('/api/users', require('../src/routes/userRoutes'));
  const response = await require('supertest')(app)
    .post('/api/users/forgot-password')
    .send({ email: user.email });
  expect(response.status).toBe(503);
  const reloaded = await User.findById(user._id);
  expect(reloaded.resetPasswordToken).toBeUndefined();
  expect(reloaded.resetPasswordExpires).toBeUndefined();
  await user.deleteOne();
});
test('Google account creation fills username and rejects unverified identities', async () => {
  await mongoose.connect(replica.getUri(), { autoIndex: false });
  process.env.GOOGLE_CLIENT_ID =
    'isolated-test-client.apps.googleusercontent.com';
  const verify = require('../src/utils/googleAuth').verifyGoogleToken;
  const app = require('express')();
  app.use(require('express').json());
  app.use('/api/auth', require('../src/routes/googleAuthRoutes'));
  verify.mockResolvedValueOnce({
    email: 'google-test@example.test',
    email_verified: false,
  });
  expect(
    (
      await require('supertest')(app)
        .post('/api/auth/google-login')
        .send({ token: 'test-only-token' })
    ).status
  ).toBe(401);
  verify.mockResolvedValueOnce({
    email: 'google-test@example.test',
    email_verified: true,
    name: 'Google test',
    sub: 'test-only-google-id',
  });
  const response = await require('supertest')(app)
    .post('/api/auth/google-login')
    .send({ token: 'test-only-token' });
  expect(response.status).toBe(200);
  expect(response.body.result.username).toBeTruthy();
  expect(response.body.result).not.toHaveProperty('password');
  await require('../src/models/User').deleteOne({
    _id: response.body.result._id,
  });
  delete process.env.GOOGLE_CLIENT_ID;
});
test('Google uses stable subjects and requires authenticated linking without replacing existing identities', async () => {
  await mongoose.connect(replica.getUri(), { autoIndex: false });
  const User = require('../src/models/User');
  await User.createIndexes();
  process.env.GOOGLE_CLIENT_ID = 'isolated-test-client.apps.googleusercontent.com';
  const verify = require('../src/utils/googleAuth').verifyGoogleToken;
  const app = require('express')();
  app.use(require('express').json());
  app.use('/api/auth', require('../src/routes/googleAuthRoutes'));
  const request = require('supertest')(app);
  const account = await User.create({ name: 'Link test', username: 'google-link-test', email: 'link-test@example.test', password: 'test-password-hash' });
  const payload = { email: account.email, email_verified: true, sub: 'permanent-google-subject' };
  const call = (route, value = payload, bearer) => {
    verify.mockResolvedValueOnce(value);
    const req = request.post('/api/auth/' + route).send({ token: 'test-only-token' });
    return bearer ? req.set('Authorization', 'Bearer ' + bearer) : req;
  };
  try {
    const conflict = await call('google-login');
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('GOOGLE_LINK_REQUIRED');
    expect((await User.findById(account.id).select('+googleSubject')).googleSubject).toBeUndefined();
    expect((await request.post('/api/auth/google-link').send({ token: 'test-only-token' })).status).toBe(401);
    const wrongEmail = await call('google-link', { ...payload, email: 'other@example.test' }, account.generateAuthToken());
    expect(wrongEmail.status).toBe(409);
    const linked = await call('google-link', payload, account.generateAuthToken());
    expect(linked.status).toBe(200);
    expect(linked.headers['cache-control']).toBe('no-store');
    expect(linked.body.result).not.toHaveProperty('googleSubject');
    expect(linked.body.result).not.toHaveProperty('password');
    const authenticated = await require('../src/middleware/authMiddleware').authenticateToken(linked.body.token);
    expect(authenticated.id).toBe(account.id);
    const returning = await call('google-login', { ...payload, email: 'changed@example.test' });
    expect(returning.status).toBe(200);
    expect(returning.body.result._id).toBe(account.id);
    expect(returning.body.result.email).toBe(account.email);
    expect((await call('google-link', { ...payload, sub: 'different-google-subject' }, account.generateAuthToken())).status).toBe(409);
    expect((await User.findById(account.id).select('+googleSubject')).googleSubject).toBe(payload.sub);
    await expect(User.create({ name: 'Duplicate', username: 'duplicate-google-subject', email: 'duplicate@example.test', password: 'test-password-hash', googleSubject: payload.sub })).rejects.toHaveProperty('code', 11000);
    expect((await call('google-login', { email: account.email, email_verified: true })).status).toBe(401);
    verify.mockRejectedValueOnce(new Error('invalid signature or expired token'));
    expect((await request.post('/api/auth/google-login').send({ token: 'invalid' })).status).toBe(401);
    for (const token of [null, {}, '', ' '.repeat(3), 'x'.repeat(16385)]) {
      expect((await request.post('/api/auth/google-login').send({ token })).status).toBe(400);
    }
    delete process.env.GOOGLE_CLIENT_ID;
    expect((await request.post('/api/auth/google-login').send({ token: 'anything' })).status).toBe(503);
  } finally {
    delete process.env.GOOGLE_CLIENT_ID;
    verify.mockReset();
    await User.deleteOne({ _id: account.id });
  }
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replica) await replica.stop();
});
test('connected module workflows, authorization, concurrent capacity, actual sockets and password reset', async () => {
  const run = require('../scripts/backend-live-check');
  const uri = replica.getUri();
  await mongoose.connect(uri, { autoIndex: false });
  for (const name of [
    'User',
    'StudySession',
    'Interest',
    'BuddyGroup',
    'Post',
    'Message',
    'Blacklist',
  ]) {
    await mongoose.model(name).createCollection();
    await mongoose.model(name).createIndexes();
  }
  const result = await run({
    uri,
    ephemeral: true,
    quiet: true,
    realStorage: false,
  });
  expect(result.checks).toBe(18);
}, 120000);


test('request history and notifications respect private-group membership without exposing participant lists', async () => {
  await mongoose.connect(replica.getUri(), { autoIndex: false });
  const User = require('../src/models/User');
  const BuddyGroup = require('../src/models/BuddyGroup');
  const StudySession = require('../src/models/StudySession');
  const Interest = require('../src/models/Interest');
  const owner = await User.create({ name:'Privacy owner',username:'privacy-history-owner',email:'privacy-owner@example.test',password:'test-only-password' });
  const student = await User.create({ name:'Privacy member',username:'privacy-history-member',email:'privacy-member@example.test',password:'test-only-password' });
  let group, session, interest;
  try {
    group = await BuddyGroup.create({ name:'Private history test',privacy:'private',creator:owner.id,members:[owner.id,student.id] });
    session = await StudySession.create({ title:'Private session title',description:'Private description',subject:'Math',courseCode:'TEST101',dateTime:new Date(Date.now()+3600000),duration:30,creator:owner.id,group:group.id,currentParticipants:2,maxParticipants:4,interestedUsers:[{user:student.id,status:'accepted'}] });
    interest = await Interest.create({ user:student.id,session:session.id,status:'accepted',notifications:[{type:'session_update',message:'Private update after membership change'}] });
    const app = require('express')();app.use(require('express').json());app.use('/api/interests',require('../src/routes/interestRoutes'));
    const token = require('jsonwebtoken').sign({userId:student.id,tokenVersion:0},process.env.JWT_SECRET,{expiresIn:'1h'});
    const get = path => require('supertest')(app).get(path).set('Authorization','Bearer '+token);
    const before = await get('/api/interests/user');
    expect(before.status).toBe(200);expect(before.body.interests[0].session.title).toBe('Private session title');
    expect(before.body.interests[0].session.interestedUsers).toBeUndefined();
    await BuddyGroup.updateOne({_id:group.id},{$pull:{members:student._id}});
    const after = await get('/api/interests/user');
    expect(after.status).toBe(200);expect(after.body.interests[0].session).toBeNull();
    const hidden = await get('/api/interests/notifications');
    expect(hidden.status).toBe(200);expect(hidden.body.notifications).toHaveLength(0);expect(hidden.body.unreadCount).toBe(0);
    await BuddyGroup.updateOne({_id:group.id},{$addToSet:{members:student._id}});
    const restored = await get('/api/interests/notifications');expect(restored.body.notifications).toHaveLength(1);
    await StudySession.updateOne({_id:session.id},{$set:{deletedAt:new Date()}});
    expect((await get('/api/interests/user')).body.interests[0].session).toBeNull();
    expect((await get('/api/interests/notifications')).body.notifications).toHaveLength(1);
    await StudySession.deleteOne({_id:session.id});
    expect((await get('/api/interests/notifications')).body.notifications[0].sessionTitle).toBe('Deleted session');
  } finally {
    if(interest)await Interest.deleteOne({_id:interest.id});
    if(session)await StudySession.deleteOne({_id:session.id});
    if(group)await BuddyGroup.deleteOne({_id:group.id});
    await User.deleteMany({_id:{$in:[owner._id,student._id]}});
  }
}, 30000);


test('Google verification diagnostics classify failures without echoing provider credentials', async () => {
  process.env.GOOGLE_CLIENT_ID = 'isolated-test-client.apps.googleusercontent.com';
  const verify = require('../src/utils/googleAuth').verifyGoogleToken;
  const marker = 'PRIVATE_PROVIDER_TOKEN_MUST_NOT_BE_LOGGED';
  verify.mockRejectedValueOnce(new Error('Wrong recipient in token: ' + marker));
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const app = require('express')();
    app.use(require('express').json());
    app.use('/api/auth', require('../src/routes/googleAuthRoutes'));
    const response = await require('supertest')(app).post('/api/auth/google-login').send({token:'invalid-test-token'});
    expect(response.status).toBe(401);
    expect(response.body).toEqual({message:'Google authentication failed'});
    const logged = JSON.stringify(warning.mock.calls);
    expect(logged).toContain('audience_mismatch');
    expect(logged).not.toContain(marker);
    expect(logged).not.toContain('invalid-test-token');
  } finally {
    warning.mockRestore();
    verify.mockReset();
    delete process.env.GOOGLE_CLIENT_ID;
  }
});
