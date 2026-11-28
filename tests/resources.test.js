process.env.JWT_SECRET = 'resource-test-secret-only';
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
jest.mock('../src/services/storageService', () => ({ upload: jest.fn(), remove: jest.fn(), signedUrl: jest.fn() }));
const storage = require('../src/services/storageService');
const User = require('../src/models/User');
const Blacklist = require('../src/models/Blacklist');
const Article = require('../src/models/article');
const Document = require('../src/models/document');
const Video = require('../src/models/video');
const models = { articles: Article, documents: Document, videos: Video };
const app = express();
app.use(express.json());
app.use('/api/resources', require('../src/routes/resourceRoutes'));
app.use('/api/profile', require('../src/routes/profileRoutes'));
app.use('/api/posts', require('../src/routes/postRoutes'));
const base = '/api/resources';
let mongo, alice, bob, token, other;
const sign = id => jwt.sign({ userId: String(id) }, process.env.JWT_SECRET);
const auth = req => req.set('Authorization', 'Bearer ' + token);
const pdf = Buffer.from('%PDF-1.7\nTest educational content');
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(16)]);
const fileConfig = category => category === 'documents' ? ['fileUrl', pdf, 'notes.pdf', 'application/pdf'] : ['videoFile', mp4, 'lesson.mp4', 'video/mp4'];
const sendFile = (req, category) => {
  const [field, data, filename, contentType] = fileConfig(category);
  return req.attach(field, data, { filename, contentType });
};
beforeAll(async () => {
  const installedMongo = 'C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe';
  if (!process.env.MONGOMS_SYSTEM_BINARY && require('fs').existsSync(installedMongo)) {
    process.env.MONGOMS_SYSTEM_BINARY = installedMongo;
    process.env.MONGOMS_SYSTEM_BINARY_VERSION_CHECK = 'false';
  }
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { autoIndex: false });
  await Promise.all(Object.values(models).map(Model => Model.createIndexes()));
  alice = await User.create({ name: 'Alice', username: 'alice', email: 'alice@example.test', password: 'test-only-password' });
  bob = await User.create({ name: 'Bob', username: 'bob', email: 'bob@example.test', password: 'test-only-password' });
  token = sign(alice._id); other = sign(bob._id);
}, 120000);
afterAll(async () => { await mongoose.disconnect(); if (mongo) await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([...Object.values(models).map(Model => Model.deleteMany({})), Blacklist.deleteMany({})]);
  jest.clearAllMocks();
  storage.upload.mockImplementation(async (file, category) => ({ objectKey: category + '/' + require('crypto').randomUUID() + file.extension, originalFilename: file.originalname, mimeType: file.mimetype, fileSize: file.size, fileType: file.extension.slice(1) }));
  storage.remove.mockResolvedValue();
  storage.signedUrl.mockResolvedValue({ url: 'https://storage.example.test/signed', expiresIn: 900 });
});
describe('authentication', () => {
  test.each(['articles', 'documents', 'videos', 'search?query=math'])('%s requires a token', async path => {
    expect((await request(app).get(base + '/' + path)).status).toBe(401);
  });
  test.each(['bad-token', jwt.sign({ userId: '000000000000000000000001' }, 'wrong'), jwt.sign({ userId: '000000000000000000000001' }, process.env.JWT_SECRET, { expiresIn: -1 })])('rejects invalid or expired JWT', async value => {
    expect((await request(app).get(base + '/articles').set('Authorization', 'Bearer ' + value)).status).toBe(401);
  });
  test('accepts Google id claim and existing user', async () => {
    const google = jwt.sign({ id: String(alice._id) }, process.env.JWT_SECRET);
    expect((await request(app).get(base + '/articles').set('Authorization', 'Bearer ' + google)).status).toBe(200);
  });
  test('rejects revoked and deleted users', async () => {
    await Blacklist.create({ token, expires: new Date(Date.now() + 100000) });
    expect((await auth(request(app).get(base + '/articles'))).status).toBe(401);
    const missing = sign(new mongoose.Types.ObjectId());
    expect((await request(app).get(base + '/articles').set('Authorization', 'Bearer ' + missing)).status).toBe(401);
  });
  test('fails closed on blacklist DB failure', async () => {
    const spy = jest.spyOn(Blacklist, 'findOne').mockRejectedValueOnce(new Error('secret'));
    const response = await auth(request(app).get(base + '/articles'));
    spy.mockRestore();
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain('secret');
  });
});
async function create(category, title = 'Algebra resource') {
  let req = auth(request(app).post(base + '/' + category));
  if (category === 'articles') return req.send({ title, content: 'Linear algebra content', subject: 'Math', tags: ['matrix'], createdBy: String(bob._id), author: 'spoofed' });
  return sendFile(req.field('title', title).field('subject', 'Math').field('uploadedBy', String(bob._id)), category);
}
describe.each(['articles', 'documents', 'videos'])('%s CRUD and access', category => {
  test('creates with authenticated ownership, lists and reads', async () => {
    const response = await create(category);
    expect(response.status).toBe(201);
    expect(response.body.data.createdBy).toBe(String(alice._id));
    expect(response.body.data).not.toHaveProperty('objectKey');
    const id = response.body.data._id;
    const list = await request(app).get(base + '/' + category).set('Authorization', 'Bearer ' + other);
    expect(list.status).toBe(200); expect(list.body.data).toHaveLength(1);
    expect((await auth(request(app).get(base + '/' + category + '/' + id))).status).toBe(200);
  });
  test('owner updates, another student cannot update or delete', async () => {
    const { body } = await create(category); const url = base + '/' + category + '/' + body.data._id;
    expect((await request(app).put(url).set('Authorization', 'Bearer ' + other).send({ title: 'Stolen' })).status).toBe(403);
    expect((await request(app).delete(url).set('Authorization', 'Bearer ' + other)).status).toBe(403);
    const update = await auth(request(app).put(url)).send({ title: 'Updated', createdBy: String(bob._id), objectKey: 'arbitrary' });
    expect(update.status).toBe(200); expect(update.body.data.title).toBe('Updated');
    expect(update.body.data.createdBy).toBe(String(alice._id));
    expect((await auth(request(app).delete(url))).status).toBe(200);
    expect((await auth(request(app).get(url))).status).toBe(404);
  });
  test('validates IDs, missing records and metadata', async () => {
    expect((await auth(request(app).get(base + '/' + category + '/bad'))).status).toBe(400);
    expect((await auth(request(app).delete(base + '/' + category + '/' + new mongoose.Types.ObjectId()))).status).toBe(404);
    expect((await auth(request(app).post(base + '/' + category)).send({ title: '' })).status).toBe(400);
  });
  test('finds text and paginates', async () => {
    await create(category);
    const response = await auth(request(app).get(base + '/search?query=algebra&limit=1'));
    expect(response.status).toBe(200); expect(response.body.data[0].category).toBe(category);
    expect(response.body.pagination.total).toBe(1);
    expect((await auth(request(app).get(base + '/' + category + '?page=2&limit=1'))).body.data).toHaveLength(0);
  });
});
describe.each(['documents', 'videos'])('%s files', category => {
  test('requires a file; rejects format, spoofed contents, oversized and unexpected fields', async () => {
    expect((await auth(request(app).post(base + '/' + category)).send({ title: 'Missing' })).status).toBe(400);
    const [field] = fileConfig(category);
    expect((await auth(request(app).post(base + '/' + category)).field('title', 'Bad').attach(field, Buffer.from('bad'), { filename: 'bad.exe', contentType: 'application/octet-stream' })).status).toBe(415);
    const [, , filename, contentType] = fileConfig(category);
    expect((await auth(request(app).post(base + '/' + category)).field('title', 'Spoof').attach(field, Buffer.from('bad'), { filename, contentType })).status).toBe(415);
    const env = category === 'documents' ? 'RESOURCE_DOCUMENT_MAX_BYTES' : 'RESOURCE_VIDEO_MAX_BYTES';
    process.env[env] = '4';
    try { expect((await sendFile(auth(request(app).post(base + '/' + category)).field('title', 'Big'), category)).status).toBe(413); }
    finally { delete process.env[env]; }
    expect((await auth(request(app).post(base + '/' + category)).attach('unexpected', pdf, 'notes.pdf')).status).toBe(400);
  });
  test('signed access available to other students without exposing object key', async () => {
    const { body } = await create(category);
    const response = await request(app).get(base + '/' + category + '/' + body.data._id + '/access').set('Authorization', 'Bearer ' + other);
    expect(response.status).toBe(200); expect(response.body.data.url).toContain('signed');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.data).not.toHaveProperty('objectKey');
    storage.signedUrl.mockRejectedValueOnce(Object.assign(new Error('File access could not be generated'), { status: 502 }));
    expect((await auth(request(app).get(base + '/' + category + '/' + body.data._id + '/access'))).status).toBe(502);
  });
  test('replaces file after ownership verification and removes old object', async () => {
    const { body } = await create(category); const id = body.data._id;
    const old = await models[category].findById(id);
    storage.upload.mockClear();
    const url = base + '/' + category + '/' + id;
    expect((await sendFile(request(app).put(url).set('Authorization', 'Bearer ' + other), category)).status).toBe(403);
    expect(storage.upload).not.toHaveBeenCalled();
    expect((await sendFile(auth(request(app).put(url)), category)).status).toBe(200);
    expect(storage.remove).toHaveBeenCalledWith(old.objectKey);
    expect((await models[category].findById(id)).objectKey).not.toBe(old.objectKey);
  });
  test('upload failure preserves old file and DB failure cleans new upload', async () => {
    const { body } = await create(category); const id = body.data._id;
    const old = await models[category].findById(id);
    storage.upload.mockRejectedValueOnce(Object.assign(new Error('Upload failed'), { status: 502 }));
    expect((await sendFile(auth(request(app).put(base + '/' + category + '/' + id)), category)).status).toBe(502);
    expect(storage.remove).not.toHaveBeenCalled();
    const spy = jest.spyOn(models[category].prototype, 'save').mockRejectedValueOnce(new Error('private DB error'));
    const response = await sendFile(auth(request(app).put(base + '/' + category + '/' + id)), category);
    spy.mockRestore();
    expect(response.status).toBe(500); expect(JSON.stringify(response.body)).not.toContain('private');
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove.mock.calls[0][0]).not.toBe(old.objectKey);
    expect((await models[category].findById(id)).objectKey).toBe(old.objectKey);
  });
  test('replacement cleanup failure is persisted and retryable', async () => {
    const { body } = await create(category); const id = body.data._id;
    const old = await models[category].findById(id);
    storage.remove.mockRejectedValueOnce(new Error('storage offline'));
    const response = await sendFile(auth(request(app).put(base + '/' + category + '/' + id)), category);
    expect(response.status).toBe(502); expect(response.body.committed).toBe(true);
    expect((await models[category].findById(id).select('+pendingDeleteKeys')).pendingDeleteKeys).toContain(old.objectKey);
    expect((await auth(request(app).put(base + '/' + category + '/' + id)).send({ title: 'Retry' })).status).toBe(200);
  });
  test('deletion failure hides tombstone and owner can retry', async () => {
    const { body } = await create(category); const url = base + '/' + category + '/' + body.data._id;
    storage.remove.mockRejectedValueOnce(new Error('storage offline'));
    expect((await auth(request(app).delete(url))).status).toBe(502);
    expect((await auth(request(app).get(url))).status).toBe(404);
    expect((await auth(request(app).get(base + '/' + category))).body.data).toHaveLength(0);
    expect((await request(app).delete(url).set('Authorization', 'Bearer ' + other)).status).toBe(403);
    expect((await auth(request(app).delete(url))).status).toBe(200);
  });
});
test('search validates query and pagination and returns empty results', async () => {
  for (const query of ['', '?query=%20', '?query[x]=math', '?query=math&page=0', '?query=math&limit=101']) {
    expect((await auth(request(app).get(base + '/search' + query))).status).toBe(400);
  }
  expect((await auth(request(app).get(base + '/search?query=notfound'))).body.data).toEqual([]);
});
test('search pagination spans all three collections once', async () => {
  await Promise.all(Object.keys(models).map(category => create(category)));
  const results = [];
  for (let page = 1; page <= 3; page++) {
    const response = await auth(request(app).get(base + '/search?query=algebra&limit=1&page=' + page));
    expect(response.body.pagination.total).toBe(3);
    results.push(response.body.data[0].category);
  }
  expect(results).toEqual(['articles', 'documents', 'videos']);
});
test('legacy client-supplied owner never grants write access', async () => {
  const result = await Article.collection.insertOne({ title: 'Legacy', content: 'Legacy', author: String(alice._id) });
  expect((await auth(request(app).put(base + '/articles/' + result.insertedId)).send({ title: 'Claimed' })).status).toBe(403);
});
test('model timestamps change and optimistic concurrency prevents stale replacement', async () => {
  const { body } = await create('articles');
  const first = await Article.findById(body.data._id);
  const stale = await Article.findById(body.data._id);
  first.title = 'Changed'; await first.save();
  stale.title = 'Stale'; await expect(stale.save()).rejects.toHaveProperty('name', 'VersionError');
  expect(first.updatedAt.getTime()).toBeGreaterThanOrEqual(first.createdAt.getTime());
});
test('shared authentication retains post and profile req.user.id compatibility', async () => {
  const response = await auth(request(app).post('/api/posts')).send({ content: 'Resource compatibility smoke test' });
  expect(response.status).toBe(201);
  expect(response.body.user).toBe(String(alice._id));
  const profile = await auth(request(app).put('/api/profile')).field('bio', 'Updated test biography');
  expect(profile.status).toBe(200);
  expect(profile.body.result.bio).toBe('Updated test biography');
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const picture = await auth(request(app).put('/api/profile')).attach('profilePic', Buffer.from('89504e470d0a1a0a','hex'), { filename: 'avatar.png', contentType: 'image/png' });
    expect(picture.status).toBe(200);
    expect(picture.body.result.profilePictureAccessPath).toContain('/picture');
    expect(picture.body.result).not.toHaveProperty('profileFile');
  } finally { log.mockRestore(); }
});
test('malformed JSON produces a resource validation error', async () => {
  const isolated = express();
  isolated.use(express.json());
  isolated.use('/api/resources', require('../src/routes/resourceRoutes'));
  isolated.use('/api/resources', require('../src/controllers/resourceController').errorHandler);
  const response = await auth(request(isolated).post(base + '/articles')).set('Content-Type', 'application/json').send('{broken');
  expect(response.status).toBe(400);
  expect(response.body).toEqual({ message: 'Invalid JSON' });
});

function officeZip(main) {
  const names = ['[Content_Types].xml', main];
  const locals = [], entries = []; let offset = 0;
  for (const name of names) {
    const filename = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(filename.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(filename.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(local, filename); entries.push(entry, filename); offset += local.length + filename.length;
  }
  const directory = Buffer.concat(entries); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(2, 8); end.writeUInt16LE(2, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
test.each([
  ['txt', 'text/plain', Buffer.from('Educational text')],
  ['doc', 'application/msword', Buffer.from('d0cf11e0a1b11ae1', 'hex')],
  ['ppt', 'application/vnd.ms-powerpoint', Buffer.from('d0cf11e0a1b11ae1', 'hex')],
  ['xls', 'application/vnd.ms-excel', Buffer.from('d0cf11e0a1b11ae1', 'hex')],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', officeZip('word/document.xml')],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', officeZip('ppt/presentation.xml')],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', officeZip('xl/workbook.xml')],
])('accepts supported document header/container: %s', async (ext, contentType, bytes) => {
  const response = await auth(request(app).post(base + '/documents')).field('title', 'Study notes').attach('fileUrl', bytes, { filename: 'study.' + ext, contentType });
  expect(response.status).toBe(201);
});
test('accepts WebM header and rejects extension/MIME mismatch and unrelated ZIP', async () => {
  const response = await auth(request(app).post(base + '/videos')).field('title', 'Lecture').attach('videoFile', Buffer.from('1a45dfa3', 'hex'), { filename: 'lecture.webm', contentType: 'video/webm' });
  expect(response.status).toBe(201);
  const mismatch = await auth(request(app).post(base + '/documents')).field('title', 'Bad').attach('fileUrl', pdf, { filename: 'study.pdf', contentType: 'text/plain' });
  expect(mismatch.status).toBe(415);
  const zip = await auth(request(app).post(base + '/documents')).field('title', 'Bad zip').attach('fileUrl', officeZip('xl/workbook.xml'), { filename: 'study.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  expect(zip.status).toBe(415);
});
test.each(['documents', 'videos'])('%s: create database failure rolls back storage upload', async category => {
  const spy = jest.spyOn(models[category], 'create').mockRejectedValueOnce(new Error('DB unavailable'));
  const response = await create(category);
  spy.mockRestore();
  expect(response.status).toBe(500);
  expect(storage.remove).toHaveBeenCalledTimes(1);
  expect(await models[category].countDocuments()).toBe(0);
});
test.each(['documents', 'videos'])('%s: failed tombstone save never deletes active bytes', async category => {
  const { body } = await create(category);
  const spy = jest.spyOn(models[category].prototype, 'save').mockRejectedValueOnce(new Error('DB unavailable'));
  const response = await auth(request(app).delete(base + '/' + category + '/' + body.data._id));
  spy.mockRestore();
  expect(response.status).toBe(500); expect(storage.remove).not.toHaveBeenCalled();
  expect((await auth(request(app).get(base + '/' + category + '/' + body.data._id))).status).toBe(200);
});
test.each(['documents', 'videos'])('%s: failed DB delete leaves hidden tombstone for retry', async category => {
  const { body } = await create(category);
  const spy = jest.spyOn(models[category].prototype, 'deleteOne').mockRejectedValueOnce(new Error('DB unavailable'));
  const url = base + '/' + category + '/' + body.data._id;
  const response = await auth(request(app).delete(url));
  spy.mockRestore();
  expect(response.status).toBe(500);
  expect((await auth(request(app).get(url))).status).toBe(404);
  expect((await auth(request(app).delete(url))).status).toBe(200);
});

test.each(['documents', 'videos'])('%s: lost save acknowledgement never removes a committed replacement', async category => {
  const { body } = await create(category);
  const save = models[category].prototype.save;
  const spy = jest.spyOn(models[category].prototype, 'save').mockImplementationOnce(async function (...args) { await save.apply(this, args); throw new Error('Lost acknowledgement'); });
  const response = await sendFile(auth(request(app).put(base + '/' + category + '/' + body.data._id)), category);
  spy.mockRestore();
  expect(response.status).toBe(503); expect(response.body.outcomeUnknown).toBe(true);
  expect(storage.remove).not.toHaveBeenCalled();
  expect((await auth(request(app).get(base + '/' + category + '/' + body.data._id))).status).toBe(200);
});
