require('dotenv').config();
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const express = require('express');
const mongoose = require('mongoose');
const { randomUUID } = require('crypto');
const storage = require('../src/services/storageService');
const User = require('../src/models/User');
const Video = require('../src/models/video');
const app = express();
app.use(express.json());
app.use('/api/users', require('../src/routes/userRoutes'));
app.use('/api/resources', require('../src/routes/resourceRoutes'));
let server, base, account, resource, playbackResolve;
const nonce = randomUUID();
const pagePath = '/verify/' + nonce;
const playback = new Promise(resolve => { playbackResolve = resolve; });
process.once('SIGINT', () => playbackResolve({ passed: false, error: 'Test cancelled' }));
let playbackResult;
async function api(method, route, token, body, expected = 200) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(base + route, { method, headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  assert.equal(response.status, expected, method + ' ' + route + ' failed with HTTP ' + response.status);
  return response.json();
}
app.get(pagePath, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Guade video playback verification</title></head>
<body><h1>Guade video playback verification</h1><p>Private Tigris video via the Resources API.</p>
<video id="video" width="640" controls muted playsinline preload="auto" src="${pagePath}/video"></video>
<p><button id="run">Run playback and seeking check</button></p><pre id="status" role="status">Ready. Click Run playback and seeking check.</pre>
<script>
const video=document.querySelector('#video'), status=document.querySelector('#status');
let started=false, sought=false, complete=false;
function show(message){status.textContent=message;}
function report(value){if(complete)return;complete=true;fetch(location.pathname+'/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});}
document.querySelector('#run').onclick=async()=>{
 started=true;
 try {await video.play();show('Checking decoded playback frames...');}
 catch(error){show('FAIL: browser could not start playback: '+error.name);report({passed:false,error:error.name});}
};
video.addEventListener('timeupdate',()=>{
 if(!started||complete)return;
 if(!sought&&video.currentTime>0.3){
   sought=true;video.pause();video.currentTime=video.duration*0.6;show('Checking seeking...');
 }else if(sought&&!video.seeking&&!video.paused&&video.currentTime>video.duration*0.6+0.25){
   const frames=video.getVideoPlaybackQuality().totalVideoFrames;
   const result={passed:Number.isFinite(video.duration)&&video.duration>0&&video.videoWidth>0&&frames>0,duration:video.duration,width:video.videoWidth,height:video.videoHeight,decodedFrames:frames,seeked:true};
   video.pause();show((result.passed?'PASS':'FAIL')+': decoded playback and seeking '+JSON.stringify(result,null,2));report(result);
 }
});
video.addEventListener('seeked',()=>{if(started&&sought&&!complete)video.play().catch(error=>{show('FAIL: seeking playback '+error.name);report({passed:false,error:error.name});});});
video.addEventListener('error',()=>{show('FAIL: video decoder/network error '+video.error?.code);report({passed:false,mediaError:video.error?.code});});
</script></body></html>`);
});
app.get(pagePath + '/video', async (req, res) => {
  try {
    const row = await Video.findById(resource);
    const { url } = await storage.signedUrl(row, 'videos');
    res.set('Cache-Control', 'no-store').redirect(302, url);
  } catch (_) { res.status(502).send('Video access failed'); }
});
app.post(pagePath + '/result', (req, res) => {
  if (!playbackResult) { playbackResult = req.body; playbackResolve(playbackResult); }
  res.sendStatus(204);
});
(async () => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'guade-media-check-'));
  let failed = false;
  try {
    process.env.STORAGE_SIGNED_URL_TTL_SECONDS = '120';
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    const samplePath = process.env.RESOURCE_TEST_VIDEO_PATH;
    let bytes;
    if (samplePath) bytes = await fs.readFile(samplePath);
    else {
      const response = await fetch('https://developer.mozilla.org/shared-assets/videos/flower.mp4', { signal: AbortSignal.timeout(30000) });
      assert.equal(response.status, 200, 'MDN sample download failed');
      bytes = Buffer.from(await response.arrayBuffer());
    }
    assert.equal(bytes.subarray(4, 8).toString(), 'ftyp', 'Expected a valid MP4 sample');
    server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
    base = 'http://127.0.0.1:' + server.address().port;
    const marker = 'mediacheck' + randomUUID().replaceAll('-', '');
    const result = await api('POST', '/api/users/register', undefined, { name: 'Media acceptance test', username: marker, email: marker + '@example.com', password: randomUUID() + '!Aa1' }, 201);
    account = { id: result.user.id, token: result.token };
    const form = new FormData();
    form.set('title', marker);
    form.set('subject', 'Playback and expiry test');
    form.set('videoFile', new Blob([bytes], { type: 'video/mp4' }), 'flower.mp4');
    const video = await api('POST', '/api/resources/videos', account.token, form, 201);
    resource = video.data._id;
    const row = await Video.findById(resource);
    process.env.STORAGE_SIGNED_URL_TTL_SECONDS = '10';
    const short = await api('GET', '/api/resources/videos/' + resource + '/access', account.token);
    process.env.STORAGE_SIGNED_URL_TTL_SECONDS = '120';
    assert.equal(short.data.expiresIn, 10);
    const initial = await fetch(short.data.url, { headers: { Range: 'bytes=0-31', 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(10000) });
    assert.equal(initial.status, 206, 'Fresh URL/range access failed');
    assert.ok(Buffer.from(await initial.arrayBuffer()).equals(bytes.subarray(0, 32)), 'Range response bytes differ');
    console.log('PASS: genuine MP4 uploaded through authenticated Resources API; byte-range GET returned 206');
    console.log('Playback verification page: ' + base + pagePath);
    const expiryCheck = (async () => {
      const signed = new URL(short.data.url);
      const stamp = signed.searchParams.get('X-Amz-Date');
      const expiry = Number(signed.searchParams.get('X-Amz-Expires'));
      const issued = Date.UTC(+stamp.slice(0,4), +stamp.slice(4,6)-1, +stamp.slice(6,8), +stamp.slice(9,11), +stamp.slice(11,13), +stamp.slice(13,15));
      const wait = Math.max(0, issued + expiry * 1000 + 4000 - Date.now());
      await new Promise(resolve => setTimeout(resolve, wait));
      const expired = await fetch(short.data.url, { headers: { Range: 'bytes=0-31', 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(10000) });
      assert.ok([401,403].includes(expired.status), 'Expired URL remains accessible: HTTP ' + expired.status);
      const fresh = await api('GET', '/api/resources/videos/' + resource + '/access', account.token);
      const refreshed = await fetch(fresh.data.url, { headers: { Range: 'bytes=0-31' }, signal: AbortSignal.timeout(10000) });
      assert.equal(refreshed.status, 206, 'Fresh URL after expiration failed');
      await refreshed.arrayBuffer();
      console.log('PASS: actual 10-second signed URL expired with HTTP ' + expired.status + '; newly requested URL works');
    })();
    let timeout;
    try {
      if (process.argv.includes('--expiry-only')) {
        await expiryCheck;
      } else {
        const [result] = await Promise.all([Promise.race([playback, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Browser playback result timed out')), 240000); })]), expiryCheck]);
        assert.equal(result.passed, true, 'Browser playback or seeking failed');
        console.log('PASS: browser decoded MP4 and sought successfully', { duration: result.duration, width: result.width, height: result.height, decodedFrames: result.decodedFrames });
      }

    } finally { clearTimeout(timeout); }
  } catch (error) {
    failed = true;
    console.error('Media acceptance failed', { type: error.name, message: error.message?.includes('http') ? 'Network assertion failed' : error.message });
  } finally {
    let removed = !resource;
    if (resource && account) {
      try { await api('DELETE', '/api/resources/videos/' + resource, account.token); removed = true; }
      catch (_) { failed = true; console.error('Test video requires cleanup', { id: resource }); }
    }
    if (account && removed) await User.deleteOne({ _id: account.id });
    if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
    await fs.rmdir(temporary);
    if (failed) process.exitCode = 1;
    else console.log('PASS: media test account, database record and Tigris object removed');
  }
})();
