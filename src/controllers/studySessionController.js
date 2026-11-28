const mongoose = require('mongoose');
const StudySession = require('../models/StudySession');
const BuddyGroup = require('../models/BuddyGroup');
const Interest = require('../models/Interest');
const service = require('../services/sessionService');
const { wrap, fail, id, string, owner } = require('../utils/apiHelpers');
const types = {
  GroupSession: require('../models/GroupSession'),
  OneOnOneSession: require('../models/OneOnOneSession'),
  QuickSession: require('../models/QuickSession'),
};
exports.createSession = wrap(async (req, res) => {
  const data = service.fields(req.body, true);
  const kind = req.body.sessionType || req.body.__t;
  if (kind !== undefined && !Object.hasOwn(types, kind))
    throw fail(400, 'Invalid sessionType');
  Object.assign(data, service.typeFields(kind, req.body));
  if (req.body.group !== undefined) {
    const group = await BuddyGroup.findById(id(req.body.group, 'group ID'));
    if (!group) throw fail(404, 'Group not found');
    if (!group.members.some((value) => String(value) === req.user.id))
      throw fail(403, 'Join the group before creating a session in it');
    data.group = group._id;
  }
  if (kind === 'GroupSession') {
    data.groupName = string(req.body.groupName, 'groupName', 200);
    data.groupSize = service.positive(req.body.groupSize, 'groupSize', 100);
    if (data.groupSize < 2) throw fail(400, 'groupSize must be at least 2');
    data.maxParticipants ??= data.groupSize;
  }
  if (kind === 'OneOnOneSession') {
    if (data.maxParticipants !== undefined && data.maxParticipants !== 2)
      throw fail(400, 'One-on-one capacity must be 2');
    data.maxParticipants = 2;
    if (req.body.preferredStudyPartner !== undefined)
      data.preferredStudyPartner = id(
        req.body.preferredStudyPartner,
        'partner ID'
      );
  }
  if (kind === 'QuickSession') {
    data.topicFocus = string(req.body.topicFocus, 'topicFocus', 200);
    if (
      !['question', 'concept', 'problem-solving', 'review'].includes(
        req.body.studyType
      )
    )
      throw fail(400, 'Invalid studyType');
    data.studyType = req.body.studyType;
    data.maxDuration = service.positive(
      req.body.maxDuration ?? 60,
      'maxDuration',
      1440
    );
    if (data.duration > data.maxDuration)
      throw fail(400, 'duration exceeds maxDuration');
  }
  const Model = kind ? types[kind] : StudySession;
  res.status(201).json(
    await Model.create({
      ...data,
      creator: req.user.id,
      currentParticipants: 1,
      interestedUsers: [],
    })
  );
});
exports.getSessions = require('./searchController').listSessions;
exports.getSessionById = wrap(async (req, res) => {
  const session = await service.load(req.params.id, req.user.id);
  await session.populate('creator', 'name email');
  // Student identities in the interest list are visible to the creator only.
  const value = session.toObject();
  if (String(session.creator._id) !== req.user.id) delete value.interestedUsers;
  else await session.populate('interestedUsers.user', 'name email');
  res.json(String(session.creator._id) === req.user.id ? session : value);
});
async function update(req, res, only) {
  let result;
  await mongoose.connection.transaction(async (transaction) => {
    const session = await service.load(
      req.params.id || req.params.sessionId,
      req.user.id,
      transaction
    );
    owner(session.creator, req.user);
    const input = only ? { [only]: req.body[only] } : req.body;
    const data = {
      ...service.fields(input),
      ...service.typeFields(session.__t, input),
    };
    if (!Object.keys(data).length)
      throw fail(400, 'Supply editable session fields');
    if (
      data.maxParticipants !== undefined &&
      data.maxParticipants < session.currentParticipants
    )
      throw fail(409, 'Capacity is below current participants');
    if (
      session.__t === 'OneOnOneSession' &&
      data.maxParticipants !== undefined &&
      data.maxParticipants !== 2
    )
      throw fail(400, 'One-on-one capacity must be 2');
    if (data.groupDetails)
      data.groupDetails = {
        ...session.groupDetails.toObject(),
        ...data.groupDetails,
      };
    Object.assign(session, data);
    if (
      session.__t === 'QuickSession' &&
      session.duration > session.maxDuration
    )
      throw fail(400, 'duration exceeds maxDuration');
    await session.save({ session: transaction });
    await Interest.updateMany(
      { session: session._id },
      {
        $push: {
          notifications: {
            type: 'session_update',
            message: 'The study session "' + session.title + '" was updated',
          },
        },
      },
      { session: transaction, runValidators: true }
    );
    result = session;
  });
  res.json(result);
}
exports.updateSession = wrap((req, res) => update(req, res));
exports.updateSessionTopics = wrap((req, res) => update(req, res, 'topics'));
exports.updateGroupDetails = wrap((req, res) =>
  update(req, res, 'groupDetails')
);
exports.deleteSession = wrap(async (req, res) => {
  await mongoose.connection.transaction(async (transaction) => {
    const session = await service.load(req.params.id, req.user.id, transaction);
    owner(session.creator, req.user);
    session.deletedAt = new Date();
    session.status = 'cancelled';
    session.interestedUsers = [];
    session.currentParticipants = 1;
    await session.save({ session: transaction });
    await Interest.updateMany(
      { session: session._id },
      {
        $set: { status: 'cancelled' },
        $push: {
          notifications: {
            type: 'session_update',
            message: 'The study session "' + session.title + '" was cancelled',
          },
        },
      },
      { session: transaction }
    );
  });
  res.json({ message: 'Session deleted successfully' });
});
exports.getUpcomingSessions = wrap(async (req, res) => {
  const filter = await service.visibility(req.user.id);
  const now = new Date();
  const sessions = await StudySession.find({
    ...filter,
    status: 'active',
    dateTime: { $gte: now, $lte: new Date(now.getTime() + 3600000) },
    $or: [
      { creator: req.user.id },
      {
        interestedUsers: {
          $elemMatch: { user: req.user.id, status: 'accepted' },
        },
      },
    ],
  })
    .populate('creator', 'name email')
    .sort({ dateTime: 1 })
    .limit(100);
  res.json({ sessions });
});
async function groupSessions(req) {
  const groupId = id(req.params.groupId, 'group ID');
  const group = await BuddyGroup.findById(groupId);
  if (
    group?.privacy === 'private' &&
    !group.members.some((value) => String(value) === req.user.id)
  )
    throw fail(403, 'Private group membership required');
  return StudySession.find({
    ...(await service.visibility(req.user.id)),
    ...(group ? { group: groupId } : { _id: groupId }),
    dateTime: { $gt: new Date() },
    status: 'active',
  })
    .sort({ dateTime: 1 })
    .limit(100);
}
exports.getNextSessionDetails = wrap(async (req, res) => {
  const rows = await groupSessions(req);
  if (!rows.length) throw fail(404, 'No upcoming sessions found');
  res.json(rows[0]);
});
exports.getGroupUpcomingSessions = wrap(async (req, res) =>
  res.json(await groupSessions(req))
);
exports.getSessionInterests =
  require('./interestController').getSessionInterests;
exports.getUserInterests = wrap(async (req, res) => {
  const rows = await Interest.find({
    user: req.user.id,
    status: { $ne: 'cancelled' },
  }).select('session');
  res.json(
    await StudySession.find({
      ...(await service.visibility(req.user.id)),
      _id: { $in: rows.map((row) => row.session) },
    })
      .populate('creator', 'name email')
      .sort({ dateTime: 1 })
      .limit(100)
  );
});
exports.expressInterest = require('./interestController').expressInterest;
exports.updateInterestStatus =
  require('./interestController').updateInterestStatus;
exports.generateAgoraToken = wrap(async (req, res) => {
  const session = await service.load(req.params.sessionId, req.user.id);
  if (
    String(session.creator) !== req.user.id &&
    !session.interestedUsers.some(
      (row) => String(row.user) === req.user.id && row.status === 'accepted'
    )
  )
    throw fail(403, 'Accepted session membership required');
  if (session.status !== 'active') throw fail(409, 'Session is not active');
  if (!process.env.AGORA_APP_ID || !process.env.AGORA_APP_CERTIFICATE)
    throw fail(503, 'Voice/video service is not configured');
  const { RtcTokenBuilder, RtcRole } = require('agora-access-token');
  const expiresIn = 3600,
    channelName = String(session._id),
    userAccount = req.user.id;
  const token = RtcTokenBuilder.buildTokenWithAccount(
    process.env.AGORA_APP_ID,
    process.env.AGORA_APP_CERTIFICATE,
    channelName,
    userAccount,
    RtcRole.PUBLISHER,
    Math.floor(Date.now() / 1000) + expiresIn
  );
  res.set('Cache-Control', 'no-store').json({
    token,
    channelName,
    userAccount,
    uid: userAccount,
    expiresIn,
    appId: process.env.AGORA_APP_ID,
  });
});
