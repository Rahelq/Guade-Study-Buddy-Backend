process.env.JWT_SECRET='inbox-isolated-test-only';
const mongoose=require('mongoose');
const {MongoMemoryServer}=require('mongodb-memory-server');
const request=require('supertest');
const User=require('../src/models/User');
const Message=require('../src/models/Message');
let mongo,users,app;
beforeAll(async()=>{
  const installed='C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe';
  if(require('fs').existsSync(installed)){process.env.MONGOMS_SYSTEM_BINARY=installed;process.env.MONGOMS_SYSTEM_BINARY_VERSION_CHECK='false';}
  mongo=await MongoMemoryServer.create();await mongoose.connect(mongo.getUri(),{autoIndex:false});
  users=await User.create(['Alice','Bob','Carol','Outside'].map(name=>({name,username:name.toLowerCase(),email:name.toLowerCase()+'@example.test',password:'test-password-hash'})));
  app=require('express')();app.use(require('express').json());app.use('/api/chat',require('../src/routes/chatRoutes'));
  app.use('/api/posts',require('../src/routes/postRoutes'));
},120000);
afterAll(async()=>{await mongoose.disconnect();await mongo?.stop();});
const auth=(req,i=0)=>req.set('Authorization','Bearer '+users[i].generateAuthToken());
test('inbox shows only own direct conversations, newest message per peer, no group/private user fields',async()=>{
  const [a,b,c,o]=users;
  await Message.create([
    {sender:a._id,recipient:b._id,message:'older',timestamp:new Date('2026-01-01')},
    {sender:b._id,recipient:a._id,message:'newest Bob',timestamp:new Date('2026-01-03')},
    {sender:a._id,recipient:c._id,message:'Carol',timestamp:new Date('2026-01-02')},
    {sender:b._id,recipient:o._id,message:'outside secret',timestamp:new Date('2026-01-05')},
    {sender:a._id,group:new mongoose.Types.ObjectId(),message:'group secret',timestamp:new Date('2026-01-06')},
  ]);
  expect((await request(app).get('/api/chat/conversations')).status).toBe(401);
  const response=await auth(request(app).get('/api/chat/conversations?limit=1'));
  expect(response.status).toBe(200);expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toHaveLength(1);expect(response.body[0].peer.name).toBe('Bob');expect(response.body[0].lastMessage.message).toBe('newest Bob');
  expect(response.body[0].peer).not.toHaveProperty('email');expect(response.body[0].peer).not.toHaveProperty('password');
  const second=await auth(request(app).get('/api/chat/conversations?page=2&limit=1'));
  expect(second.body[0].peer.name).toBe('Carol');
  const spoof=await auth(request(app).get('/api/chat/conversations?userId='+o.id));
  expect(spoof.body).toHaveLength(2);expect(JSON.stringify(spoof.body)).not.toContain('secret');
  expect((await auth(request(app).get('/api/chat/conversations?page=0'))).status).toBe(400);
  await User.deleteOne({_id:b._id});
  expect((await auth(request(app).get('/api/chat/conversations'))).body.map(r=>r.peer.name)).toEqual(['Carol']);
});
test('discussion details resolve commenter names without leaking profile credentials',async()=>{
  const Post=require('../src/models/Post');
  const post=await Post.create({user:users[0]._id,content:'A question',comments:[{user:users[2]._id,text:'An explanation'}]});
  const result=await request(app).get('/api/posts/'+post.id);
  expect(result.status).toBe(200);expect(result.body.comments[0].user.name).toBe('Carol');
  expect(result.body.comments[0].user).not.toHaveProperty('email');expect(result.body.comments[0].user).not.toHaveProperty('password');
});
