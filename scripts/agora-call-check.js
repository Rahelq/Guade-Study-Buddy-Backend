// Optional manual acceptance helper. Actual Atlas, auth middleware and Agora RTC.
require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { randomUUID, randomBytes } = require('crypto');
const User = require('../src/models/User');
const StudySession = require('../src/models/StudySession');
const app = express();
const origin = 'http://localhost:5052';
const nonce = randomBytes(24).toString('hex');
const userIds = [];
let users = [], sessionId, server, timer, stopping;
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Content-Type-Options', 'nosniff');
  if (req.headers.host !== 'localhost:5052') return res.sendStatus(403);
  if (req.path !== '/' && req.headers['x-guade-check'] !== nonce) return res.sendStatus(403);
  if (req.method !== 'GET' && req.headers.origin !== origin) return res.sendStatus(403);
  next();
});
app.use(express.json({ limit: '2kb' }));
app.post('/identity', (req, res) => {
  const user = users[Number(req.body.participant) - 1];
  if (!user) return res.sendStatus(400);
  res.json({ token: user.generateAuthToken(), sessionId: String(sessionId) });
});
app.use('/api/sessions', require('../src/routes/studySessionRoutes'));
app.get('/', (_req, res) => res.type('html').send(`<!doctype html><html lang="en">
<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Guade real call check</title>
<style>body{font:16px system-ui;max-width:900px;margin:30px auto;padding:16px}button{padding:10px;margin:5px}#videos{display:flex;gap:15px;flex-wrap:wrap}.video{width:380px;height:260px;background:#222}pre{white-space:pre-wrap;max-height:230px;overflow:auto}</style>
<h1>Guade real call check — participant <span id="participant"></span></h1>
<p>This sends media through Agora using temporary study-session accounts in your real database. Nothing is recorded by this helper. Microphone/camera start only when you click their button. Use headphones to prevent feedback.</p>
<p>Open participant 1 in one tab and participant 2 in another. Join both, then start the camera/microphone in participant 1. Participant 2 receives the video; click Play remote audio there to listen. To test the reverse direction, stop media in participant 1 before starting it in participant 2.</p>
<a href="/?participant=1" target="_blank" rel="noopener">Open participant 1</a> · <a href="/?participant=2" target="_blank" rel="noopener">Open participant 2</a>
<p><button id="join" disabled>Join call</button><button id="publish" disabled>Start microphone + camera</button><button id="stop" disabled>Stop microphone + camera</button><button id="audio" disabled>Play remote audio</button><button id="leave" disabled>Leave call</button></p>
<div id="videos"><section>Local preview<div class="video" id="local"></div></section><section>Remote video<div class="video" id="remote"></div></section></div>
<pre id="status" role="status">Loading Agora SDK…</pre>
<script>
const nonce=${JSON.stringify(nonce)};
const participant=new URLSearchParams(location.search).get('participant')==='2'?2:1;
document.getElementById('participant').textContent=participant;
let client, identity, tracks=[], remoteAudio=[], busy=false;
const buttons=['join','publish','stop','audio','leave'];
function log(message){const out=document.getElementById('status');out.textContent=(out.textContent+'\\n'+message).split('\\n').slice(-35).join('\\n');out.scrollTop=out.scrollHeight;}
function controls(){const joined=client?.connectionState==='CONNECTED';for(const id of buttons)document.getElementById(id).disabled=busy||(id==='join'?joined:id==='stop'?!tracks.length:!joined);}
function action(fn){return async()=>{busy=true;controls();try{await fn();}catch(error){log('ERROR: '+(error.code||error.name||'Call failed')+'. '+(error.message||''));}finally{busy=false;controls();}};}
async function api(path,body,token){const response=await fetch(path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Guade-Check':nonce,...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});const value=await response.json();if(!response.ok)throw new Error(value.message||'Backend request failed');return value;}
async function credentials(){return api('/api/sessions/sessions/'+identity.sessionId+'/agora-token',null,identity.token);}
async function stopMedia(){if(tracks.length){try{await client.unpublish(tracks);}finally{for(const track of tracks){track.stop();track.close();}tracks=[];}}log('Local microphone and camera stopped.');}
async function leave(){try{await stopMedia();}finally{await client.leave();remoteAudio=[];document.getElementById('remote').replaceChildren();log('Left call.');}}
function ready(){
  AgoraRTC.setLogLevel(4);
  client=AgoraRTC.createClient({mode:'rtc',codec:'vp8'});
  let previousQuality;
  client.on('network-quality',quality=>{const poor=Math.max(quality.uplinkNetworkQuality,quality.downlinkNetworkQuality)>=4;if(poor!==previousQuality){previousQuality=poor;if(poor)log('Network quality is poor. Audio/video may pause or fall out of sync.');}});
  client.on('connection-state-change',(state)=>{log('Agora connection: '+state);controls();});
  client.on('user-joined',()=>log('Other participant joined Agora.'));
  client.on('user-published',async(user,type)=>{try{
    await client.subscribe(user,type);
    if(type==='video'){
      user.videoTrack.play('remote');log('Subscribed to remote video. Confirm you see live motion in the Remote video panel.');
      const video=document.querySelector('#remote video');
      if(video?.requestVideoFrameCallback)video.requestVideoFrameCallback(()=>log('PASS: a remote video frame was decoded and displayed.'));
    }
    if(type==='audio'){remoteAudio.push(user.audioTrack);log('Subscribed to remote audio. Click Play remote audio to listen using headphones.');}
  }catch(error){log('Subscription failed: '+(error.code||error.name));}});
  client.on('user-unpublished',(user,type)=>{if(type==='video')document.getElementById('remote').replaceChildren();if(type==='audio')remoteAudio=[];log('Other participant stopped '+type+'.');});
  client.on('user-left',()=>log('Other participant left.'));
  client.on('token-privilege-will-expire',async()=>{try{await client.renewToken((await credentials()).token);log('Backend token renewed.');}catch(_){log('Token renewal failed. Leave and rejoin.');}});
  document.getElementById('join').onclick=action(async()=>{identity=await api('/identity',{participant});const info=await credentials();await client.join(info.appId,info.channelName,info.token,info.userAccount);log('PASS: Agora accepted the backend token for participant '+participant+'.');});
  document.getElementById('publish').onclick=action(async()=>{if(tracks.length)return;try{tracks=await AgoraRTC.createMicrophoneAndCameraTracks({AEC:true,ANS:true,AGC:true},{encoderConfig:{width:320,height:240,frameRate:15,bitrateMin:80,bitrateMax:250},optimizationMode:'motion'});tracks[1].play('local');await client.publish(tracks);log('Microphone and camera published through Agora.');}catch(error){for(const track of tracks){track.stop();track.close();}tracks=[];throw error;}});
  document.getElementById('stop').onclick=action(stopMedia);
  document.getElementById('audio').onclick=action(async()=>{for(const track of remoteAudio)track.play();log(remoteAudio.length?'Remote audio playback requested. Confirm you can hear it.':'No remote audio track yet.');});
  document.getElementById('leave').onclick=action(leave);
  window.addEventListener('pagehide',()=>{for(const track of tracks)track.close();client.leave();});
  log('Ready. Start by clicking Join call.');controls();
}
</script><script src="https://download.agora.io/sdk/release/AgoraRTC_N-4.24.10.js" onload="ready()" onerror="document.getElementById('status').textContent='Agora SDK could not load. Check your connection.'"></script></html>`));
app.use(require('../src/utils/apiHelpers').errorHandler);

async function stop() {
  if (stopping) return stopping;
  stopping = (async () => {
    clearTimeout(timer);
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (sessionId) await StudySession.deleteOne({ _id: sessionId });
      if (userIds.length) await User.deleteMany({ _id: { $in: userIds } });
      console.log('Temporary call-check accounts/session removed.');
    } finally { await mongoose.disconnect(); }
  })();
  return stopping;
}
async function start() {
  for (const key of ['AGORA_APP_ID','AGORA_APP_CERTIFICATE']) if (!/^[a-f0-9]{32}$/i.test(process.env[key] || '')) throw new Error('Missing Agora configuration');
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
  const marker = 'agoracall_' + randomUUID().replace(/-/g, '');
  const password = await bcrypt.hash(randomBytes(24).toString('hex'), 10);
  for (let i=0; i<2; i++) {
    const user = await User.create({name:'Temporary Agora call participant',username:marker+i,email:marker+i+'@example.invalid',password});
    users.push(user);userIds.push(user._id);
  }
  const session = await StudySession.create({title:marker,description:'Temporary real RTC acceptance check',subject:'Test',courseCode:'TEST',creator:users[0]._id,dateTime:new Date(Date.now()+600000),duration:30,currentParticipants:2,interestedUsers:[{user:users[1]._id,status:'accepted'}]});
  sessionId=session._id;
  server=await new Promise((resolve,reject)=>{const listener=app.listen(5052,'127.0.0.1',()=>resolve(listener));listener.once('error',reject);});
  console.log('Real Agora call check: '+origin+'/?participant=1 and '+origin+'/?participant=2');
  console.log('Only the user starts microphone/camera. Press Ctrl+C to clean up. Helper automatically stops in 30 minutes.');
  timer=setTimeout(()=>stop().catch(()=>{process.exitCode=1;}),30*60*1000);
}
if(require.main===module){
  start().catch(async error=>{console.error('Call check startup failed:',error.name);await stop();process.exitCode=1;});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>stop().then(()=>process.exit()));
}
module.exports={app,start,stop};
