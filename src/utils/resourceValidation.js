const fail = (status, message, details) => Object.assign(new Error(message), { status, details });
const text = (value, name, max, required = false) => {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw fail(400, `${name} must be ${required ? 'a non-empty' : 'a'} string of at most ${max} characters`);
  }
  return value.trim();
};
function metadata(body, category, creating = false) {
  const result = {};
  for (const [name, max] of [['title', 200], ['subject', 200], ...(category === 'articles' ? [['content', 100000]] : [])]) {
    if (body[name] !== undefined || (creating && ['title', 'content'].includes(name))) {
      result[name] = text(body[name], name, max, name !== 'subject');
    }
  }
  if (category === 'articles' && body.tags !== undefined) {
    if (!Array.isArray(body.tags) || body.tags.length > 20) throw fail(400, 'tags must be an array of at most 20 strings');
    result.tags = [...new Set(body.tags.map(t => text(t, 'tag', 50, true)))];
  }
  if (category === 'videos' && body.duration !== undefined) {
    result.duration = text(body.duration, 'duration (unverified)', 100);
  }
  return result;
}
function pagination(query) {
  const number = (value, fallback, max) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max) throw fail(400, 'Invalid pagination');
    return Number(value);
  };
  const page = number(query.page, 1, 10000);
  const limit = number(query.limit, 20, 100);
  return { page, limit, skip: (page - 1) * limit };
}
function positiveEnv(name, fallback, max = Number.MAX_SAFE_INTEGER) {
  const value = process.env[name] === undefined ? fallback : Number(process.env[name]);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error(`Invalid configuration: ${name}`);
  return value;
}
module.exports = { fail, text, metadata, pagination, positiveEnv };
