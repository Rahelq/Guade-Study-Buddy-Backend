// Optional, local-only manual acceptance check. Uses actual Google and MongoDB.
// No Flutter project, client secret, saved browser tokens or provider mocks.
require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const { randomBytes } = require('crypto');
const User = require('../src/models/User');
const auth = require('../src/middleware/authMiddleware');
const nonce = randomBytes(24).toString('hex');
const origin = 'http://localhost:5051';
const app = express();
let server;

app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Content-Type-Options', 'nosniff');
  if (req.headers.host !== 'localhost:5051') return res.sendStatus(403);
  if (req.method !== 'GET' && (req.headers.origin !== origin || req.headers['x-guade-check'] !== nonce)) return res.sendStatus(403);
  next();
});
app.use(express.json({ limit: '24kb' }));
app.get('/', (_req, res) => res.type('html').send(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Guade Google backend check</title>
<style>body{font:17px system-ui;max-width:680px;margin:48px auto;padding:20px;line-height:1.6}label,input,button{display:block;margin:12px 0}input{padding:10px;width:90%}button{padding:10px}pre{white-space:pre-wrap}</style>
<h1>Google backend sign-in check</h1>
<p>This local tool uses real Google sign-in and your configured MongoDB database. Signing in creates a real account, or signs in to an account you already linked.</p>
<p>Tokens stay in memory for this page. Close the tab when finished.</p>
<div id="google"></div><pre id="status" role="status">Loading Google sign-in…</pre>
<form id="link" hidden>
<p>An account with this email already exists. Sign in with its existing password to link Google. This permanently enables Google sign-in for that account.</p>
<label>Email <input id="email" type="email" autocomplete="username" required></label>
<label>Password <input id="password" type="password" autocomplete="current-password" required></label>
<button>Sign in and link Google</button></form>
<script>
const clientId = ${JSON.stringify(process.env.GOOGLE_CLIENT_ID || '')};
const nonce = ${JSON.stringify(nonce)};
let credential;
const statusElement = document.getElementById('status');
async function post(path, body, token) {
  const response = await fetch(path, {method:'POST', headers:{'Content-Type':'application/json','X-Guade-Check':nonce,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
  return {status:response.status, body:await response.json()};
}
async function confirmSession(result) {
  if(result.status!==200) throw new Error(result.body.message || 'Sign-in failed');
  const checked = await post('/check-session', {}, result.body.token);
  if(checked.status!==200) throw new Error('Application token was rejected');
  statusElement.textContent='PASS: Google identity verified, account saved in MongoDB, and the application JWT authenticated. You can close this page.';
  credential=undefined;
  document.getElementById('link').hidden=true;
}
async function receiveGoogle(response) {
  try {
    credential=response.credential;
    statusElement.textContent='Verifying Google identity with the backend…';
    const result=await post('/api/auth/google-login',{token:credential});
    if(result.body.code==='GOOGLE_LINK_REQUIRED') {
      statusElement.textContent=result.body.message;
      document.getElementById('link').hidden=false;
      return;
    }
    await confirmSession(result);
  } catch(error) {statusElement.textContent=error.message;}
}
document.getElementById('link').addEventListener('submit',async event=>{
  event.preventDefault();
  const passwordElement=document.getElementById('password');
  try {
    const login=await post('/api/users/login',{email:document.getElementById('email').value,password:passwordElement.value});
    passwordElement.value='';
    if(login.status!==200) throw new Error(login.body.message || 'Password login failed');
    await confirmSession(await post('/api/auth/google-link',{token:credential},login.body.token));
  } catch(error) {statusElement.textContent=error.message;} finally {passwordElement.value='';}
});
function initializeGoogle() {
  google.accounts.id.initialize({client_id:clientId,callback:receiveGoogle});
  google.accounts.id.renderButton(document.getElementById('google'),{theme:'outline',size:'large'});
  statusElement.textContent='Choose your Google account to test the backend.';
}
</script><script src="https://accounts.google.com/gsi/client" async onload="initializeGoogle()" onerror="document.getElementById('status').textContent='Unable to load Google sign-in. Check your internet connection.'"></script></html>`));
app.post('/api/users/login', require('../src/controllers/userController').loginUser);
app.use('/api/auth', require('../src/routes/googleAuthRoutes'));
app.post('/check-session', auth, (req, res) => {
  console.log('PASS: real Google sign-in/link completed and application JWT authenticated.');
  res.json({ authenticated: true });
});
app.use(require('../src/utils/apiHelpers').errorHandler);

async function stop() {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
}
async function start() {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.JWT_SECRET || !process.env.MONGO_URI) throw new Error('Missing configuration');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000, autoIndex: false });
  // Add only this index; never drop or synchronize unrelated indexes.
  await User.collection.createIndex({ googleSubject: 1 }, { unique: true, sparse: true });
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(5051, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  console.log('Google backend check: ' + origin);
  console.log('Add that exact URL to the web OAuth client Authorized JavaScript origins before opening it.');
  console.log('Actual sign-in creates or links a real account. Press Ctrl+C to stop.');
}
if (require.main === module) {
  start().catch(async error => {
    console.error('Google check could not start:', error.name, error.code || 'Check local configuration/connectivity');
    await stop();
    process.exitCode = 1;
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop().then(() => process.exit()));
}
module.exports = { app, start, stop };
