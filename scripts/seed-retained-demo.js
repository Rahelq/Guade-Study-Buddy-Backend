// Explicitly retained demo content. Idempotent; no personal accounts are changed.
require('dotenv').config();
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../src/models/User');
const BuddyGroup = require('../src/models/BuddyGroup');
const Session = require('../src/models/StudySession');
const Article = require('../src/models/article');
const Document = require('../src/models/document');
const Video = require('../src/models/video');
const Post = require('../src/models/Post');
const Message = require('../src/models/Message');
const root = path.resolve(__dirname, '..', '.tmp', 'retained-demo');
const base = process.env.DEMO_BASE_URL || 'https://guade-study-buddy-backend.onrender.com';
function pdf(lines) {
  const escape = s => s.replace(/[\\()]/g, '\\$&');
  const content = 'BT /F1 14 Tf 50 780 Td ' + lines.map((s,i) => `${i ? '0 -24 Td ' : ''}(${escape(s)}) Tj`).join('\n') + '\nET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`];
  let result='%PDF-1.4\n'; const offsets=[0];
  objects.forEach((s,i)=>{ offsets.push(Buffer.byteLength(result)); result+=`${i+1} 0 obj\n${s}\nendobj\n`; });
  const xref=Buffer.byteLength(result); result+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(result);
}
async function main() {
  await fs.mkdir(root,{recursive:true});
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI,{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:15000});
  try {
    const users=[];
    const names=['Alex Rivera','Maya Lin','Samira Khan','Marcus Chen'];
    const subjects=['Computer Science','Biology','Mathematics','Chemistry'];
    for(let i=0;i<names.length;i++) {
      const username='guade_demo_'+names[i].split(' ')[0].toLowerCase();
      const email=username+'@example.test';
      let user=await User.findOne({username,email});
      if(!user) user=await User.create({username,email,name:'[Demo] '+names[i],password:await bcrypt.hash(randomBytes(32).toString('hex'),10),subjects:[subjects[i]],major:subjects[i],institution:'Guade Demo Campus',bio:'Sample profile for exploring Guade. This is a demo account, not a real student.'});
      users.push(user);
    }
    const api=async(method,url,body,who=users[0])=>{
      const multipart=body instanceof FormData;
      const response=await fetch(base+url,{method,headers:{Authorization:'Bearer '+who.generateAuthToken(),...(!multipart&&body?{'Content-Type':'application/json'}:{})},body:body?(multipart?body:JSON.stringify(body)):undefined,signal:AbortSignal.timeout(90000),redirect:'error'});
      if(!response.ok)throw new Error(method+' '+url+' status '+response.status);
      return response.json();
    };
    const profile=await api('GET','/api/profile');
    if(String(profile.result._id)!==users[0].id)throw new Error('The live API and configured database do not match');
    const groups=[],sessions=[];
    for(const [i,title] of ['CS180 Algorithms Cohort','Biology Exam Circle','Weekend Math Lab'].entries()) {
      const name='[Demo] '+title;
      let group=await BuddyGroup.findOne({name,creator:users[i]._id});
      if(!group)group=await BuddyGroup.create({name,creator:users[i]._id,members:users.map(u=>u._id),privacy:'public',description:'Demo study group: join to explore group chat and session pages. Demo members are sample accounts and do not respond.',tags:[subjects[i],'demo']});
      groups.push(group);
      const title2='[Demo] '+['Binary Search Trees Practice','Genetics Study Sprint','Calculus Problem Clinic'][i];
      let session=await Session.findOne({title:title2,creator:users[i]._id});
      if(!session)session=await Session.create({title:title2,creator:users[i]._id,group:group._id,description:'Sample session for exploring Guade. Review the notes, discuss practice questions and try the session workflow. Demo hosts do not respond to requests.',subject:subjects[i],courseCode:['CS180','BIO201','MATH54'][i],dateTime:new Date(Date.now()+(i+1)*86400000),duration:45,maxParticipants:8,currentParticipants:1,location:'Online',tags:['demo']});
      sessions.push(session);
      for(const [j,text] of ['Welcome to our demo study space! Join this public group to try sending a message.','What topic would you like to practise next?','I shared a study note in Learning Resources. Try the search feature!'].entries()) {
        const exists=await Message.exists({group:group._id,sender:users[j]._id,message:text});
        if(!exists)await Message.create({group:group._id,sender:users[j]._id,message:text});
      }
    }
    const notes=[
      ['Binary Search Trees: A Quick Review','Computer Science','A binary search tree stores smaller keys on the left and larger keys on the right.\n\nTry inserting 15, 8, 20, 4, 12. In-order traversal visits 4, 8, 12, 15, 20.\n\nPractice: draw the tree, search for 12, then explain why a balanced tree has logarithmic height. A single rotation preserves key ordering while changing local parent-child relationships.\n\nThis is original sample learning material for Guade.'],
      ['Active Recall for Biology','Biology','Close your notes and explain a concept in your own words. Write three questions, answer them from memory, then check what you missed.\n\nFor genetics practice, distinguish genotype from phenotype and explain an example of dominant and recessive inheritance. Use short sessions with breaks.\n\nDemo content: adapt this plan to your actual course.'],
      ['Planning a Focused Study Session','Study Skills','Choose one specific outcome before a session. Spend five minutes recalling what you already know, twenty minutes solving problems, and five minutes checking errors.\n\nEnd by writing one question for the next meeting. Invite a buddy and explain your reasoning aloud.\n\nOriginal sample learning material for Guade.']
    ];
    const articles=[];
    for(const [i,note] of notes.entries()) {
      const title='[Demo] '+note[0];
      let item=await Article.findOne({title,createdBy:users[i]._id});
      if(!item)item=await Article.create({title,subject:note[1],content:note[2],tags:['demo','study-notes'],createdBy:users[i]._id});
      articles.push(item);
    }
    const title='[Demo] Study Session Checklist.pdf';
    let document=await Document.findOne({title,createdBy:users[0]._id});
    const pdfBytes=pdf(['Guade Study Buddy - Demo Study Checklist','Original sample material','1. Choose one topic and a clear outcome.','2. Gather your notes and a few practice problems.','3. Invite a buddy or join a public study group.','4. Explain your reasoning, then compare approaches.','5. End with a recap and a question for next time.','This sample file is stored privately in Tigris.']);
    await fs.writeFile(path.join(root,'study-checklist.pdf'),pdfBytes);
    if(!document){const form=new FormData();form.set('title',title);form.set('subject','Study Skills');form.set('fileUrl',new Blob([pdfBytes],{type:'application/pdf'}),'study-checklist.pdf');document=(await api('POST','/api/resources/documents',form)).data;}
    const videoTitle='[Demo] A Short Focus Break';
    let video=await Video.findOne({title:videoTitle,createdBy:users[0]._id});
    const videoFile=path.join(root,'focus-break.mp4');
    try{await fs.access(videoFile);}catch{execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=0xF4F2FE:s=640x360:d=6','-vf',"drawbox=x=60:y=130:w=520:h=100:color=0x5B21B6:t=fill,drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='Take a breath. Ready to study?':fontsize=28:fontcolor=white:x=(w-tw)/2:y=(h-th)/2",'-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',videoFile],{stdio:'ignore',timeout:30000});}
    if(!video){const form=new FormData();form.set('title',videoTitle);form.set('subject','Study Skills');form.set('videoFile',new Blob([await fs.readFile(videoFile)],{type:'video/mp4'}),'focus-break.mp4');video=(await api('POST','/api/resources/videos',form)).data;}
    const posts=[];
    for(const [i,content] of ['[Demo] What helps you remember binary search tree rotations? Share a drawing method or explain the ordering rule.','[Demo] How do you plan a productive 45-minute study session? My plan is recall, practice, then a short recap.','[Demo] Welcome to the Guade community! Explore the demo resources, join a public demo group, or share your own study question.'].entries()){
      let post=await Post.findOne({user:users[i]._id,content});
      if(!post)post=await Post.create({user:users[i]._id,content,likes:[users[(i+1)%4]._id],comments:[{user:users[(i+1)%4]._id,text:'Demo reply: explain the idea aloud, then try a fresh practice problem.'},{user:users[(i+2)%4]._id,text:'Demo reply: a small sketch and a short recap help me notice mistakes.'}]});
      posts.push(post);
    }
    for(const text of ['Demo direct message: ready to review our study notes?','Demo reply: yes, let us start with one practice question.']){
      if(!await Message.exists({sender:users[0]._id,recipient:users[1]._id,message:text}))await Message.create({sender:users[0]._id,recipient:users[1]._id,message:text});
    }
    const manifest={version:1,retained:true,createdAt:new Date().toISOString(),users:users.map(u=>({id:u.id,name:u.name})),groups:groups.map(g=>({id:g.id,name:g.name})),sessions:sessions.map(s=>({id:s.id,title:s.title})),articles:articles.map(a=>({id:a.id,title:a.title})),document:{id:String(document._id),title:document.title},video:{id:String(video._id),title:video.title},posts:posts.map(p=>({id:p.id})),assetsDirectory:root};
    await fs.writeFile(path.join(root,'manifest.json'),JSON.stringify(manifest,null,2));
    const access=(await api('GET','/api/resources/documents/'+document._id+'/access')).data;
    const fetched=await fetch(access.url,{signal:AbortSignal.timeout(30000)});if(!fetched.ok||!(Buffer.from(await fetched.arrayBuffer())).subarray(0,5).equals(Buffer.from('%PDF-')))throw new Error('Stored demo PDF check failed');
    console.log('PASS: retained 4 demo students, 3 public groups, 3 sessions, 3 study notes, a real private PDF, a silent MP4, 3 discussions and demo chats. No demo or personal data was removed.');
    console.log('Manifest (record IDs only): .tmp/retained-demo/manifest.json');
  } finally {await mongoose.disconnect();}
}
main().catch(error=>{console.error('Retained demo setup failed:',error.name, /^([A-Z]+ \/api\/|The live API|Stored demo)/.test(error.message)?error.message:'No credentials or provider details printed.');process.exitCode=1;});
