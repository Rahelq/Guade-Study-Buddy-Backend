require('dotenv').config({quiet:true});
const fs=require('node:fs/promises'),path=require('node:path'),readline=require('node:readline');
const {spawn,spawnSync}=require('node:child_process');
const mongoose=require('mongoose');
const User=require('../src/models/User');
const device=process.argv[2];if(!device||!/^[a-zA-Z0-9_.:-]+$/.test(device))throw new Error('Provide the Android device ID.');
const mobile=path.resolve(__dirname,'../../guade_study_buddy_mobile');
const config=path.join(mobile,'.dart_tool/next_live_config.json');
const adb=path.join(process.env.LOCALAPPDATA,'Android/Sdk/platform-tools/adb.exe');
const shell=(...args)=>spawnSync(adb,['-s',device,'shell',...args],{encoding:'utf8',timeout:10000,windowsHide:true});
let io,server,oldAwake;
async function run(){try{
  await mongoose.connect(process.env.MONGO_URI||process.env.MONGODB_URI,{autoIndex:false,autoCreate:false});
  const manifest=JSON.parse(await fs.readFile(path.join(__dirname,'../.tmp/retained-demo/manifest.json'),'utf8'));
  const owner=await User.findById(manifest.users[0].id),peer=await User.findById(manifest.users[1].id);
  const app=require('express')();app.use(require('express').json());
  for(const [,prefix,router]of require('../src/routes/apiRoutes'))app.use(prefix,router);
  app.use('/api/resources',require('../src/controllers/resourceController').errorHandler);app.use(require('../src/utils/apiHelpers').errorHandler);
  server=require('node:http').createServer(app);io=new(require('socket.io').Server)(server);app.set('io',io);require('../src/socket/chatSocket')(io);
  await new Promise(resolve=>server.listen(5054,'127.0.0.1',resolve));
  const reverse=spawnSync(adb,['-s',device,'reverse','tcp:5054','tcp:5054'],{encoding:'utf8',windowsHide:true});if(reverse.status!==0)throw new Error('USB loopback forwarding failed');
  const awake=shell('settings','get','global','stay_on_while_plugged_in');if(awake.status===0&&/^[0-7]$/.test(awake.stdout.trim())){oldAwake=awake.stdout.trim();shell('svc','power','stayon','usb');}
  const marker=String(Date.now());
  await fs.writeFile(config,JSON.stringify({LIVE_NEXT_RUN:true,LIVE_NEXT_BASE:'http://127.0.0.1:5054',LIVE_NEXT_TOKEN:owner.generateAuthToken(),LIVE_NEXT_PEER_TOKEN:peer.generateAuthToken(),LIVE_NEXT_PEER_ID:peer.id,LIVE_NEXT_VIDEO_ID:manifest.video.id,LIVE_NEXT_PDF_ID:manifest.document.id,LIVE_NEXT_MARKER:marker}));
  const command=String.raw`C:\flutter\src\flutter\bin\flutter.bat`+' drive --no-pub --no-dds --driver=test_driver/integration_test.dart --target=integration_test/connected_content_test.dart -d '+device+' --dart-define-from-file=.dart_tool/next_live_config.json';
  const exit=await new Promise((resolve,reject)=>{const child=spawn(process.env.ComSpec||'C:/Windows/System32/cmd.exe',['/d','/s','/c',command],{cwd:mobile,windowsHide:true,windowsVerbatimArguments:true,stdio:['inherit','pipe','pipe']});for(const stream of[child.stdout,child.stderr])readline.createInterface({input:stream}).on('line',line=>{if(!/^[DIWV]\/(?!flutter)/.test(line)&&!line.includes('dart-defines'))console.log(line);});child.once('error',reject);child.once('exit',resolve);});
  if(exit!==0)throw new Error('Android acceptance failed');
  const Message=require('../src/models/Message'),Article=require('../src/models/article'),Post=require('../src/models/Post');
  if(!await Article.exists({createdBy:owner._id,title:'[Demo] Android Note '+marker})||!await Post.exists({user:owner._id,content:{$regex:marker}})||!await Message.exists({sender:peer._id,recipient:owner._id,message:'[Demo] Android incoming '+marker}))throw new Error('Independent persistence check failed');
  console.log('PASS: independent Atlas checks confirmed the new demo note, discussion and messages; all content is retained.');
}finally{await fs.unlink(config).catch(()=>{});spawnSync(adb,['-s',device,'reverse','--remove','tcp:5054'],{windowsHide:true});if(oldAwake!==undefined)shell('settings','put','global','stay_on_while_plugged_in',oldAwake);if(io)await new Promise(resolve=>io.close(resolve));await mongoose.disconnect();}}
run().catch(error=>{console.error('Connected content check failed:',error.message==='Android acceptance failed'?error.message:error.name);process.exitCode=1;});
