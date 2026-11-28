process.env.JWT_SECRET = 'group-chat-isolated-test-secret';
const fs = require('fs');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
let replica;
beforeAll(async () => {
  const installed = 'C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe';
  if (fs.existsSync(installed)) {
    process.env.MONGOMS_SYSTEM_BINARY = installed;
    process.env.MONGOMS_SYSTEM_BINARY_VERSION_CHECK = 'false';
  }
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
}, 120000);
afterAll(async () => { if (replica) await replica.stop(); });
test('group management, invitations and real Socket.IO privacy across membership changes', async () => {
  expect(await require('../scripts/group-chat-live-check')({ uri: replica.getUri(), quiet: true })).toEqual({ passed: true });
}, 120000);
