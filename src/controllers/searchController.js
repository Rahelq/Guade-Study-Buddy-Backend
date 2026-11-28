const StudySession = require('../models/StudySession');
const service = require('../services/sessionService');
const { wrap, fail, string, id, paging } = require('../utils/apiHelpers');
async function queryFor(req, defaults = {}) {
  const input = { ...defaults, ...req.query };
  const filter = await service.visibility(req.user.id);
  for (const key of ['subject', 'courseCode'])
    if (input[key] !== undefined) filter[key] = string(input[key], key, 200);
  if (input.status !== undefined) {
    if (!['active', 'completed', 'cancelled'].includes(input.status))
      throw fail(400, 'Invalid status');
    filter.status = input.status;
  }
  if (input.creator !== undefined)
    filter.creator = id(input.creator, 'creator ID');
  if (input.sessionType !== undefined) {
    if (
      ![
        'StudySession',
        'GroupSession',
        'OneOnOneSession',
        'QuickSession',
      ].includes(input.sessionType)
    )
      throw fail(400, 'Invalid sessionType');
    filter.__t =
      input.sessionType === 'StudySession'
        ? { $exists: false }
        : input.sessionType;
  }
  if (input.search !== undefined)
    filter.$text = { $search: string(input.search, 'search', 200) };
  if (input.startDate !== undefined || input.endDate !== undefined) {
    filter.dateTime = {};
    for (const [key, operator] of [
      ['startDate', '$gte'],
      ['endDate', '$lte'],
    ])
      if (input[key] !== undefined) {
        if (
          typeof input[key] !== 'string' ||
          !Number.isFinite(Date.parse(input[key]))
        )
          throw fail(400, 'Invalid date range');
        filter.dateTime[operator] = new Date(input[key]);
      }
    if (
      filter.dateTime.$gte &&
      filter.dateTime.$lte &&
      filter.dateTime.$gte > filter.dateTime.$lte
    )
      throw fail(400, 'Invalid date range');
  }
  if (input.minDuration !== undefined || input.maxDuration !== undefined) {
    filter.duration = {};
    if (input.minDuration !== undefined)
      filter.duration.$gte = service.positive(
        input.minDuration,
        'minDuration',
        1440
      );
    if (input.maxDuration !== undefined)
      filter.duration.$lte = service.positive(
        input.maxDuration,
        'maxDuration',
        1440
      );
    if (
      filter.duration.$gte &&
      filter.duration.$lte &&
      filter.duration.$gte > filter.duration.$lte
    )
      throw fail(400, 'Invalid duration range');
  }
  if (input.hasSpots !== undefined) {
    if (!['true', 'false'].includes(input.hasSpots))
      throw fail(400, 'Invalid hasSpots');
    if (input.hasSpots === 'true')
      filter.$expr = { $lt: ['$currentParticipants', '$maxParticipants'] };
  }
  if (input.location !== undefined)
    filter.location = string(input.location, 'location', 200);
  return filter;
}
async function list(req, res, options = {}) {
  const { page, limit, skip } = paging(req.query);
  const filter = await queryFor(req, options.defaults);
  const key = req.query.sortBy || 'dateTime';
  if (!['dateTime', 'createdAt', 'duration', 'title'].includes(key))
    throw fail(400, 'Invalid sortBy');
  if (
    req.query.sortOrder !== undefined &&
    !['asc', 'desc'].includes(req.query.sortOrder)
  )
    throw fail(400, 'Invalid sortOrder');
  const sort = options.text
    ? { score: { $meta: 'textScore' }, _id: 1 }
    : { [key]: req.query.sortOrder === 'desc' ? -1 : 1, _id: 1 };
  const [rows, totalResults] = await Promise.all([
    StudySession.find(
      filter,
      options.text ? { score: { $meta: 'textScore' } } : undefined
    )
      .select('-interestedUsers')
      .populate('creator', 'name email')
      .sort(sort)
      .skip(skip)
      .limit(limit),
    StudySession.countDocuments(filter),
  ]);
  res.json({
    [options.text ? 'results' : 'sessions']: rows,
    totalPages: Math.ceil(totalResults / limit),
    currentPage: page,
    totalResults,
  });
}
exports.listSessions = wrap((req, res) => list(req, res));
exports.advancedSearch = wrap((req, res) =>
  list(req, res, { defaults: { status: 'active' } })
);
exports.textSearch = wrap((req, res) => {
  req.query.search = string(req.query.query, 'query', 200);
  return list(req, res, { text: true });
});
exports.getSessionsBySubject = wrap((req, res) => {
  req.query.subject = req.params.subject;
  return list(req, res);
});
exports.getSessionsByCourse = wrap((req, res) => {
  req.query.courseCode = req.params.courseCode;
  return list(req, res);
});
exports.getSessionsByDateRange = wrap((req, res) => {
  if (!req.query.startDate || !req.query.endDate)
    throw fail(400, 'Both startDate and endDate are required');
  return list(req, res);
});
exports.getSessionsWithSpots = wrap((req, res) =>
  list(req, res, { defaults: { hasSpots: 'true', status: 'active' } })
);
