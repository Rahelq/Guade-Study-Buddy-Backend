const path = require('path');
const ejs = require('ejs');
const { Script } = require('vm');
const routes = require('../src/routes/apiRoutes');
const { entries, registeredRoutes, buildReference } = require('../src/docs/apiReference');
const view = path.join(__dirname, '../src/views/home.ejs');

test('every mounted HTTP route has documentation and no removed route is advertised', () => {
  const registered = registeredRoutes(routes).map(row => row.method + ' ' + row.path);
  expect(Object.keys(entries).sort()).toEqual([...registered].sort());
  expect(new Set(registered).size).toBe(registered.length);
  for (const key of registered) {
    for (const field of ['summary', 'request', 'response', 'access']) expect(entries[key][field]).toEqual(expect.any(String));
  }
  expect(registered).toContain('POST /api/auth/google-login');
  expect(registered).toContain('POST /api/chat/groups/:groupId/messages');
  expect(registered).toContain('GET /api/sessions/sessions/:sessionId/agora-token');
  expect(entries['GET /api/posts'].access).toBe('Public');
  expect(entries['POST /api/auth/google-link'].access).toBe('Bearer JWT');
});

test('public reference renders all modules with current contracts and valid filter JavaScript', async () => {
  const html = await ejs.renderFile(view, { reference: buildReference(routes) });
  expect(html).toContain('<title>Guade Study Buddy API Reference</title>');
  expect((html.match(/class="endpoint"/g) || []).length).toBe(registeredRoutes(routes).length);
  for (const old of ['/api/google/google-login', '/api/study-sessions', '/api/interest/', '/api/post/', 'GOOGLE_CLIENT_SECRET', 'Node.js (v14', 'rebiraolin']) expect(html).not.toContain(old);
  for (const current of ['fileUrl', 'videoFile', 'profilePic', 'groupMessage', 'GOOGLE_LINK_REQUIRED', 'Brevo', 'Tigris']) expect(html).toContain(current);
  expect(html).toContain('window.location.origin');
  new Script(/<script>([\s\S]*?)<\/script>/.exec(html)[1]);
});

test('EJS escapes reference content instead of inserting executable HTML', async () => {
  const reference = buildReference(routes);
  reference[0].routes[0].request = '</pre><script>alert("untrusted")</script>';
  const html = await ejs.renderFile(view, { reference });
  expect(html).not.toContain('<script>alert(');
  expect(html).toContain('&lt;/pre&gt;&lt;script&gt;');
});
