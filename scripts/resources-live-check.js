require('dotenv').config();
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const { randomUUID } = require('crypto');
const User = require('../src/models/User');
const models = { articles: require('../src/models/article'), documents: require('../src/models/document'), videos: require('../src/models/video') };
const app = express();
app.use(express.json());
app.use('/api/users', require('../src/routes/userRoutes'));
app.use('/api/resources', require('../src/routes/resourceRoutes'));
app.use('/api/resources', require('../src/controllers/resourceController').errorHandler);
const accounts = [];
const resources = [];
let server, base, phase = 'database', failed = false;
// Explicit live acceptance test: real Atlas, real authentication, real Tigris.
// Touches ONLY freshly registered accounts and resources recorded in this run.
async function api(method, path, token, body, expected = 200) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + path, { method, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  const json = await response.json();
  assert.equal(response.status, expected, method + ' ' + path + ' returned ' + response.status + '; ' + (json.message || ''));
  return json;
}
function multipart(category, bytes, title) {
  const form = new FormData();
  if (title) form.set('title', title);
  form.set('subject', 'Live acceptance test');
  form.set(category === 'documents' ? 'fileUrl' : 'videoFile', new Blob([bytes], { type: category === 'documents' ? 'application/pdf' : 'video/mp4' }), category === 'documents' ? 'live-test.pdf' : 'live-test.mp4');
  return form;
}
async function download(path, token, bytes) {
  const result = await api('GET', path + '/access', token);
  const response = await fetch(result.data.url, { signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, 'Signed download failed');
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(bytes), 'Downloaded bytes differ');
  const unsigned = new URL(result.data.url); unsigned.search = '';
  const denied = await fetch(unsigned, { signal: AbortSignal.timeout(30000) });
  assert.ok([401, 403, 404].includes(denied.status), 'Unsigned file access must be denied');
}
(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    await mongoose.connection.db.admin().ping();
    console.log('PASS: real Atlas connection and ping');
    if (process.env.RESOURCE_LIVE_BASE_URL) {
      const target = new URL(process.env.RESOURCE_LIVE_BASE_URL);
      assert.ok(target.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(target.hostname) && target.pathname === '/' && !target.username && !target.password && !target.search && !target.hash, 'Live target must be a local backend origin');
      base = target.origin;
      const health = await api('GET', '/api/health');
      assert.equal(health.database, 'connected');
      console.log('PASS: running backend health and database readiness');
    } else {
      server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
      base = 'http://127.0.0.1:' + server.address().port;
    }
    const marker = 'livecheck' + randomUUID().replaceAll('-', '');
    phase = 'registration and login';
    for (let i = 0; i < 2; i++) {
      const email = marker + i + '@example.com';
      const password = randomUUID() + '!Aa1';
      const registration = await api('POST', '/api/users/register', undefined, { name: 'Resource live check', username: marker + i, email, password }, 201);
      accounts.push({ id: registration.user.id, token: registration.token });
      const login = await api('POST', '/api/users/login', undefined, { email, password });
      accounts[i].token = login.token;
    }
    const [alice, bob] = accounts;
    console.log('PASS: two real test registrations and logins');
    phase = 'article CRUD and ownership';
    await api('GET', '/api/resources/articles', undefined, undefined, 401);
    const article = await api('POST', '/api/resources/articles', alice.token, { title: marker, content: marker + ' mathematics', subject: 'Algebra', tags: [marker], createdBy: bob.id }, 201);
    const articlePath = '/api/resources/articles/' + article.data._id;
    resources.push({ category: 'articles', id: article.data._id, token: alice.token });
    assert.equal(article.data.createdBy, alice.id);
    await api('GET', articlePath, bob.token);
    await api('PUT', articlePath, bob.token, { title: 'Denied' }, 403);
    await api('DELETE', articlePath, bob.token, undefined, 403);
    await api('PUT', articlePath, alice.token, { title: marker + ' updated' });
    const search = await api('GET', '/api/resources/search?query=' + marker, bob.token);
    assert.ok(search.data.some(row => row._id === article.data._id), 'Live article search failed');
    console.log('PASS: real article CRUD, text search and two-user ownership');
    if (!process.argv.includes('--articles-only')) {
      for (const category of ['documents', 'videos']) {
        phase = category + ' upload and file access';
        const bytes = category === 'documents' ? Buffer.from('%PDF-1.7\nLive transport acceptance test\n') : Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypisom'), Buffer.alloc(16)]);
        const replacement = Buffer.concat([bytes, Buffer.from('\nreplacement')]);
        const result = await api('POST', '/api/resources/' + category, alice.token, multipart(category, bytes, marker), 201);
        const path = '/api/resources/' + category + '/' + result.data._id;
        resources.push({ category, id: result.data._id, token: alice.token });
        assert.equal(result.data.createdBy, alice.id);
        await api('GET', path, bob.token);
        await download(path, bob.token, bytes);
        await api('PUT', path, bob.token, multipart(category, replacement), 403);
        await api('DELETE', path, bob.token, undefined, 403);
        await api('PUT', path, alice.token, { title: marker + ' metadata updated' });
        await api('PUT', path, alice.token, multipart(category, replacement));
        await download(path, bob.token, replacement);
        const matches = await api('GET', '/api/resources/search?query=' + marker, bob.token);
        assert.ok(matches.data.some(row => row._id === result.data._id && row.category === category), 'Live file metadata search failed');
        await api('DELETE', path, alice.token);
        await api('GET', path, alice.token, undefined, 404);
        resources[resources.length - 1].deleted = true;
        console.log('PASS: real ' + category + ' upload, private/signed download, metadata, replacement, ownership, search and deletion');
      }
    }
    await api('DELETE', articlePath, alice.token);
    await api('GET', articlePath, bob.token, undefined, 404);
    resources[0].deleted = true;
    console.log('PASS: real article deletion');
  } catch (error) {
    failed = true;
    // Custom assertions contain only API paths/statuses, never token/URL/secret.
    console.error('Live acceptance failed', { phase, type: error.name, message: error.name === 'AssertionError' ? error.message : undefined });
  } finally {
    for (const resource of resources.filter(row => !row.deleted)) {
      try { await api('DELETE', '/api/resources/' + resource.category + '/' + resource.id, resource.token); resource.deleted = true; }
      catch (_) { failed = true; console.error('Test resource requires cleanup', { category: resource.category, id: resource.id }); }
    }
    if (mongoose.connection.readyState === 1) {
      for (const account of accounts) {
        const remaining = await Promise.all(Object.values(models).map(Model => Model.exists({ createdBy: account.id })));
        if (remaining.some(Boolean)) {
          failed = true;
          console.error('Test account retained for resource cleanup', { id: account.id });
        } else await User.deleteOne({ _id: account.id });
      }
    }
    if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
    if (failed) process.exitCode = 1;
    else console.log('PASS: this run\'s test accounts/resources removed; existing data untouched');
  }
})();
