const Interest = require('../models/Interest');
const service = require('../services/sessionService');
const { wrap, fail, id, self, paging, owner } = require('../utils/apiHelpers');
exports.expressInterest = wrap(async (req, res) =>
  res
    .status(201)
    .json(
      await service.expressInterest(req.params.sessionId, req.user.id, req.body)
    )
);
exports.updateInterestStatus = wrap(async (req, res) =>
  res.json(
    await service.changeInterest(
      req.params.sessionId,
      req.params.userId,
      req.user,
      req.body.status,
      req.body.message
    )
  )
);
exports.cancelInterest = wrap(async (req, res) => {
  const userId = self(req, req.body.userId);
  await service.changeInterest(
    req.params.sessionId,
    userId,
    req.user,
    'cancelled',
    undefined,
    true
  );
  res.json({ message: 'Interest cancelled successfully' });
});
function filterStatus(status) {
  if (
    status !== undefined &&
    !['pending', 'accepted', 'rejected', 'cancelled'].includes(status)
  )
    throw fail(400, 'Invalid interest status');
  return status === undefined ? {} : { status };
}
async function page(req, res, query, who) {
  const { page, limit, skip } = paging(req.query);
  const filter = { ...query, ...filterStatus(req.query.status) };
  const population = who === 'session'
    ? {
        path: 'session',
        match: await service.visibility(req.user.id),
        select: '-interestedUsers',
      }
    : { path: 'user', select: 'name email' };
  const [interests, totalResults] = await Promise.all([
    Interest.find(filter)
      .populate(population)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit),
    Interest.countDocuments(filter),
  ]);
  res.json({
    interests,
    totalPages: Math.ceil(totalResults / limit),
    currentPage: page,
    totalResults,
  });
}
exports.getUserInterests = wrap(async (req, res) =>
  page(req, res, { user: self(req, req.query.userId) }, 'session')
);
exports.getSessionInterests = wrap(async (req, res) => {
  const session = await service.load(req.params.sessionId, req.user.id);
  owner(session.creator, req.user);
  await page(req, res, { session: session._id }, 'user');
});
exports.getUserNotifications = wrap(async (req, res) => {
  const { page, limit, skip } = paging(req.query);
  if (
    req.query.unreadOnly !== undefined &&
    !['true', 'false'].includes(req.query.unreadOnly)
  )
    throw fail(400, 'Invalid unreadOnly');
  const visibility = await service.visibility(req.user.id);
  const hiddenGroups = new Set(visibility.group.$nin.map(String));
  const rows = await Interest.find({ user: req.user.id })
    .populate('session', 'title deletedAt group')
    .select('session notifications');
  // Keep the user's historical notifications for deleted/missing sessions, but
  // never expose updates from a private group they can no longer access.
  const visibleRows = rows.filter(
    row => !row.session?.group || !hiddenGroups.has(String(row.session.group))
  );
  let notifications = visibleRows.flatMap((row) =>
    row.notifications.map((item) => ({
      ...item.toObject(),
      sessionTitle: row.session?.title || 'Deleted session',
      sessionId: row.session?._id || null,
      interestId: row._id,
    }))
  );
  const unreadCount = notifications.filter((row) => !row.read).length;
  if (req.query.unreadOnly === 'true')
    notifications = notifications.filter((row) => !row.read);
  notifications.sort((a, b) => b.createdAt - a.createdAt);
  res.json({
    notifications: notifications.slice(skip, skip + limit),
    totalPages: Math.ceil(notifications.length / limit),
    currentPage: page,
    totalResults: notifications.length,
    unreadCount,
  });
});
exports.markNotificationsAsRead = wrap(async (req, res) => {
  const ids = req.body.notificationIds;
  if (!Array.isArray(ids) || ids.length > 100)
    throw fail(400, 'notificationIds must contain at most 100 IDs');
  ids.forEach((value) => id(value, 'notification ID'));
  const rows = await Interest.find({
    user: req.user.id,
    'notifications._id': { $in: ids },
  });
  let updatedCount = 0;
  for (const row of rows) {
    for (const notification of row.notifications) {
      if (ids.includes(String(notification._id)) && !notification.read) {
        notification.read = true;
        updatedCount++;
      }
    }
    await row.save();
  }
  res.json({
    message: 'Notifications marked as read successfully',
    updatedCount,
  });
});
