const Article = require('../models/article');
const Document = require('../models/document');
const Video = require('../models/video');
const mongoose = require('mongoose');
const storage = require('../services/storageService');
const { fail, metadata, pagination, text } = require('../utils/resourceValidation');
const models = { articles: Article, documents: Document, videos: Video };
const visible = { deletionPending: { $ne: true } };
const serialize = (doc, category) => {
  const value = doc.toObject ? doc.toObject() : { ...doc };
  for (const field of ['objectKey', 'pendingDeleteKeys', 'deletionPending', 'fileUrl', 'videoUrl', 'author', 'uploadedBy', '__v']) delete value[field];
  return { ...value, category, ...(category === 'videos' ? { durationVerified: false } : {}) };
};
exports.serialize = serialize;
exports.wrap = fn => async (req, res, next) => {
  try { await fn(req, res, next); } catch (error) { next(error); }
  finally { if (req.cleanupUpload) await req.cleanupUpload(); }
};
exports.requireResource = (category, owner = false) => exports.wrap(async (req, res, next) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) throw fail(400, 'Invalid resource ID');
  const resource = await models[category].findById(req.params.id).select('+pendingDeleteKeys +deletionPending');
  if (!resource || (!owner && resource.deletionPending)) throw fail(404, 'Resource not found');
  if (owner && (!resource.createdBy || String(resource.createdBy) !== req.user.id)) throw fail(403, 'Only the creator can change this resource');
  req.resource = resource;
  next();
});
async function cleanup(resource) {
  const remaining = [];
  for (const key of resource.pendingDeleteKeys || []) {
    try { await storage.remove(key); } catch (_) { remaining.push(key); }
  }
  resource.pendingDeleteKeys = remaining;
  await resource.save();
  if (remaining.length) throw fail(502, 'Change saved, but old-file cleanup is pending; retry the operation', { committed: true, cleanupPending: true });
}
async function rollbackUpload(Model, uploaded) {
  // A lost database acknowledgement does not prove the write failed. Preserve
  // bytes if the new key is referenced, or if the DB cannot confirm its state.
  try {
    if (await Model.exists({ objectKey: uploaded.objectKey })) {
      throw fail(503, 'Database acknowledgement failed; reload resources before retrying', { outcomeUnknown: true });
    }
  } catch (error) {
    if (error.status) throw error;
    console.warn('Resource upload requires reconciliation', { objectKey: uploaded.objectKey });
    throw fail(503, 'Database outcome could not be confirmed; reload resources before retrying', { outcomeUnknown: true });
  }
  try { await storage.remove(uploaded.objectKey); }
  catch (_) { console.warn('Resource rollback cleanup failed', { objectKey: uploaded.objectKey }); }
}
exports.list = category => exports.wrap(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const [rows, total] = await Promise.all([models[category].find(visible).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit), models[category].countDocuments(visible)]);
  res.json({ data: rows.map(row => serialize(row, category)), pagination: { page, limit, total } });
});
exports.get = category => exports.wrap(async (req, res) => {
  res.json({ data: serialize(req.resource, category) });
});
exports.access = category => exports.wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ data: { ...serialize(req.resource, category), ...await storage.signedUrl(req.resource, category) } });
});
exports.create = category => exports.wrap(async (req, res) => {
  const fields = metadata(req.body, category, true);
  if (category !== 'articles' && !req.file) throw fail(400, 'A file is required');
  let uploaded;
  if (req.file) uploaded = await storage.upload(req.file, category);
  try {
    const resource = await models[category].create({ ...fields, ...uploaded, createdBy: req.user.id });
    res.status(201).json({ data: serialize(resource, category) });
  } catch (error) {
    if (uploaded) await rollbackUpload(models[category], uploaded);
    throw error;
  }
});
exports.update = category => exports.wrap(async (req, res) => {
  const resource = req.resource;
  if (resource.deletionPending) throw fail(409, 'Deletion is pending; retry DELETE');
  if (resource.pendingDeleteKeys?.length) await cleanup(resource);
  const fields = metadata(req.body, category);
  if (!Object.keys(fields).length && !req.file) throw fail(400, 'Supply at least one editable field');
  const oldKey = resource.objectKey;
  let uploaded;
  if (req.file) uploaded = await storage.upload(req.file, category);
  Object.assign(resource, fields, uploaded);
  if (uploaded && oldKey) resource.pendingDeleteKeys.push(oldKey);
  try { await resource.save(); }
  catch (error) {
    if (uploaded) await rollbackUpload(models[category], uploaded);
    throw error;
  }
  if (resource.pendingDeleteKeys?.length) await cleanup(resource);
  res.json({ data: serialize(resource, category) });
});
exports.remove = category => exports.wrap(async (req, res) => {
  const resource = req.resource;
  if (category === 'articles') {
    await resource.deleteOne();
  } else {
    // Commit a hidden tombstone before deleting objects. Retries remain owner-only.
    if (!resource.deletionPending) {
      resource.deletionPending = true;
      if (resource.objectKey) resource.pendingDeleteKeys.push(resource.objectKey);
      await resource.save();
    }
    await cleanup(resource);
    await resource.deleteOne();
  }
  res.json({ message: 'Resource deleted successfully' });
});
exports.searchResources = exports.wrap(async (req, res) => {
  const query = text(req.query.query, 'Search query', 200, true).normalize('NFKC');
  const { page, limit, skip } = pagination(req.query);
  const filter = { ...visible, $text: { $search: query } };
  // One global page, ordered by category then newest. Fetch only the overlapping slice.
  const counts = await Promise.all(Object.values(models).map(Model => Model.countDocuments(filter)));
  const data = [];
  let offset = skip;
  let remaining = limit;
  for (const [i, category] of Object.keys(models).entries()) {
    if (offset >= counts[i]) { offset -= counts[i]; continue; }
    const rows = await models[category].find(filter).sort({ createdAt: -1, _id: -1 }).skip(offset).limit(remaining);
    data.push(...rows.map(row => serialize(row, category)));
    remaining -= rows.length;
    offset = 0;
    if (!remaining) break;
  }
  res.json({ data, pagination: { page, limit, total: counts.reduce((a, b) => a + b, 0) } });
});
exports.errorHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON' });
  if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: 'File exceeds the configured size limit' });
  if (error.name === 'MulterError') return res.status(400).json({ message: 'Invalid multipart upload' });
  if (['ValidationError', 'CastError'].includes(error.name)) return res.status(400).json({ message: 'Invalid resource data' });
  if (error.name === 'VersionError') return res.status(409).json({ message: 'Resource changed; reload and retry' });
  res.status(error.status || 500).json({ message: error.status ? error.message : 'Resource operation failed', ...(error.details || {}) });
};
