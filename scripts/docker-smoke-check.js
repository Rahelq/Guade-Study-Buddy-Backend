// Disposable local Docker database and credentials only. Never loads .env.
const { execFileSync } = require('child_process');
const { randomBytes, randomUUID } = require('crypto');
const assert = require('assert/strict');
const { io: connectSocket } = require('socket.io-client');
const image = process.env.DOCKER_TEST_IMAGE || 'guade-backend:local';
const name = 'guade-smoke-' + randomUUID().slice(0, 8);
const network = name + '-network';
const mongo = name + '-mongo';
const app = name + '-app';
const created = [];
let networkCreated = false, socket;
function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(fn, label) {
  for (let i = 0; i < 60; i++) {
    try { if (await fn()) return; } catch (_) {}
    await pause(1000);
  }
  throw new Error('Timed out: ' + label);
}
async function run() {
  try {
    const config = JSON.parse(docker('image', 'inspect', image))[0].Config;
    assert(config.User && !['root', '0', '0:0'].includes(config.User), 'Image must run as non-root');
    docker('run', '--rm', '--entrypoint', 'node', image, '-e',
      "const fs=require('fs'); if(fs.existsSync('/app/.env') || fs.existsSync('/app/.git') || fs.existsSync('/app/node_modules/jest'))process.exit(1)");
    docker('network', 'create', network); networkCreated = true;
    docker('run', '-d', '--name', mongo, '--network', network, '--network-alias', 'mongo',
      'mongo:8.0', '--replSet', 'rs0', '--bind_ip_all'); created.push(mongo);
    await waitFor(() => docker('exec', mongo, 'mongosh', '--quiet', '--eval', 'db.adminCommand({ping:1}).ok') === '1', 'MongoDB startup');
    docker('exec', mongo, 'mongosh', '--quiet', '--eval',
      'rs.initiate({_id:"rs0",members:[{_id:0,host:"mongo:27017"}]})');
    await waitFor(() => docker('exec', mongo, 'mongosh', '--quiet', '--eval', 'db.hello().isWritablePrimary') === 'true', 'replica-set primary');
    docker('run', '-d', '--name', app, '--network', network, '-p', '127.0.0.1::5050',
      '-e', 'PORT=5050', '-e', 'MONGO_URI=mongodb://mongo:27017/guade_smoke?replicaSet=rs0',
      '-e', 'JWT_SECRET=' + randomBytes(32).toString('hex'), image); created.push(app);
    const port = /127\.0\.0\.1:(\d+)/.exec(docker('port', app, '5050/tcp'))?.[1];
    assert(port, 'Published loopback port missing');
    const base = 'http://127.0.0.1:' + port;
    await waitFor(async () => (await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) })).ok, 'container readiness');
    const reference = await fetch(base + '/');
    assert.equal(reference.status, 200);
    const html = await reference.text();
    assert(html.includes('Guade Study Buddy API Reference'));
    assert(html.includes('/api/chat/groups/:groupId/messages'));
    assert(!html.includes('/api/study-sessions/'));
    assert.equal((await fetch(base + '/api/resources/articles')).status, 401);
    async function post(path, body, token, expected) {
      const response = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, expected, path + ' status');
      return response.json();
    }
    const login = await post('/api/users/register', { name: 'Container test', username: 'container_test', email: 'container@example.test', password: randomBytes(20).toString('hex') }, null, 201);
    const group = await post('/api/buddies/groups', { name: 'Container smoke test', privacy: 'private' }, login.token, 201);
    const message = await post('/api/chat/groups/' + group._id + '/messages', { message: 'Transaction works in production container' }, login.token, 201);
    assert.equal(message.group, group._id);
    socket = connectSocket(base, { auth: { token: login.token }, transports: ['websocket'], autoConnect: false, reconnection: false });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket connection timed out')), 10000);
      socket.once('connect', () => { clearTimeout(timer); resolve(); });
      socket.once('connect_error', error => { clearTimeout(timer); reject(error); });
      socket.connect();
    });
    const ack = await socket.timeout(10000).emitWithAck('sendGroupMessage', { groupId: group._id, message: 'Container socket test' });
    assert.equal(ack.ok, true);
    console.log('PASS: production image runs as non-root, excludes local secrets/dev dependencies, starts against a real disposable MongoDB replica set, serves health/auth, registers a user, commits group messages and accepts authenticated WebSockets.');
  } finally {
    socket?.disconnect();
    let cleanupFailed = false;
    for (const container of created.reverse()) {
      try { docker('rm', '-f', container); } catch (_) { cleanupFailed = true; console.error('Remove test container:', container); }
    }
    if (networkCreated) try { docker('network', 'rm', network); } catch (_) { cleanupFailed = true; console.error('Remove test network:', network); }
    if (cleanupFailed) process.exitCode = 1;
  }
}
run().catch(error => {
  // Never print command arguments, environment contents or captured provider data.
  console.error('Docker smoke check failed:', error instanceof assert.AssertionError ? error.message : error.name);
  process.exitCode = 1;
});
