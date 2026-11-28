const mongoose = require('mongoose');
const { fail, text, pagination } = require('./resourceValidation');
const wrap = (fn) => (req, res, next) =>
  Promise.resolve()
    .then(() => fn(req, res, next))
    .catch(next);
const id = (value, name = 'ID') => {
  if (typeof value !== 'string' || !mongoose.isObjectIdOrHexString(value))
    throw fail(400, 'Invalid ' + name);
  return value;
};
const string = (value, name, max = 200, required = true) =>
  text(value, name, max, required);
function self(req, value) {
  if (value !== undefined && id(value, 'user ID') !== req.user.id)
    throw fail(403, 'Use your authenticated account');
  return req.user.id;
}
const paging = (query) => pagination(query);
const escape = (value) => value.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
const owner = (creator, user) => {
  if (String(creator) !== user.id)
    throw fail(403, 'Only the creator can perform this action');
};
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed')
    return res
      .status(400)
      .json({ error: 'Invalid JSON', message: 'Invalid JSON' });
  if (error.code === 'LIMIT_FILE_SIZE')
    return res
      .status(413)
      .json({
        error: 'File exceeds the configured size limit',
        message: 'File exceeds the configured size limit',
      });
  if (error.name === 'MulterError')
    return res
      .status(400)
      .json({
        error: 'Invalid multipart upload',
        message: 'Invalid multipart upload',
      });
  const status =
    error.status ||
    (error.code === 11000
      ? 409
      : error.name === 'VersionError'
        ? 409
        : ['ValidationError', 'CastError'].includes(error.name)
          ? 400
          : 500);
  const message = error.status
    ? error.message
    : status === 409
      ? 'Conflicting or duplicate change; reload and retry'
      : status === 400
        ? 'Invalid request data'
        : 'Request failed';
  res.status(status).json({ error: message, message });
}
module.exports = {
  fail,
  wrap,
  id,
  string,
  self,
  paging,
  escape,
  owner,
  errorHandler,
};
