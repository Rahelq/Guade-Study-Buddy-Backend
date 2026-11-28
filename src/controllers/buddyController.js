const StudySession = require('../models/StudySession');
const User = require('../models/User');
const Interest = require('../models/Interest');
const BuddyGroup = require('../models/BuddyGroup');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Message = require('../models/Message');
const {
  wrap,
  fail,
  id,
  string,
  self,
  paging,
  escape,
  owner,
} = require('../utils/apiHelpers');
const member = (group, userId) =>
  group.members.some((value) => String(value._id || value) === userId);
async function groupFor(req, creatorOnly = false) {
  const group = await BuddyGroup.findById(id(req.params.groupId, 'group ID'));
  if (!group) throw fail(404, 'Group not found');
  if (creatorOnly) owner(group.creator, req.user);
  return group;
}
function groupFields(body, creating = false) {
  const fields = {};
  if (creating || body.name !== undefined)
    fields.name = string(body.name, 'name', 200);
  if (body.description !== undefined)
    fields.description = string(body.description, 'description', 5000, false);
  if (body.privacy !== undefined) {
    if (!['public', 'private'].includes(body.privacy))
      throw fail(400, 'Invalid group privacy');
    fields.privacy = body.privacy;
  }
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags) || body.tags.length > 20)
      throw fail(400, 'Invalid group tags');
    fields.tags = body.tags.map((value) => string(value, 'tag', 50));
  }
  return fields;
}
exports.getPopularBuddies = wrap(async (req, res) => {
  const { limit } = paging(req.query);
  const popular = await StudySession.aggregate([
    { $match: { deletedAt: null } },
    { $group: { _id: '$creator', sessionCount: { $sum: 1 } } },
    { $sort: { sessionCount: -1, _id: 1 } },
    { $limit: limit },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'userInfo',
      },
    },
    { $unwind: '$userInfo' },
    {
      $project: {
        userId: '$_id',
        name: '$userInfo.name',
        subjects: '$userInfo.subjects',
        profileImage: '$userInfo.profileImage',
        sessionCount: 1,
      },
    },
  ]);
  res.json(popular);
});
exports.getMyBuddies = wrap(async (req, res) => {
  const userId = self(req, req.query.userId);
  const { limit, skip } = paging(req.query);
  const hosted = await StudySession.find({
    creator: userId,
    deletedAt: null,
  }).select('_id');
  const hostedMembers = await Interest.find({
    session: { $in: hosted.map((s) => s._id) },
    status: 'accepted',
  }).select('user');
  const joined = await Interest.find({
    user: userId,
    status: 'accepted',
  }).select('session');
  const joinedSessions = await StudySession.find({
    _id: { $in: joined.map((i) => i.session) },
    deletedAt: null,
  }).select('creator');
  const peers = await Interest.find({
    session: { $in: joinedSessions.map((s) => s._id) },
    status: 'accepted',
  }).select('user');
  const ids = [
    ...hostedMembers.map((i) => i.user),
    ...joinedSessions.map((s) => s.creator),
    ...peers.map((i) => i.user),
  ].filter((value) => String(value) !== userId);
  res.json(
    await User.find({ _id: { $in: ids } })
      .select('name subjects profileImage profilePic')
      .sort({ _id: 1 })
      .skip(skip)
      .limit(limit)
  );
});
exports.searchBuddies = wrap(async (req, res) => {
  const regex = new RegExp(escape(string(req.query.query, 'query', 100)), 'i');
  const { limit, skip } = paging(req.query);
  res.json(
    await User.find({ $or: [{ name: regex }, { subjects: regex }] })
      .select('name subjects profileImage profilePic')
      .sort({ _id: 1 })
      .skip(skip)
      .limit(limit)
  );
});
exports.getBuddyProfile = wrap(async (req, res) => {
  const userId = id(req.params.userId, 'user ID');
  const user = await User.findById(userId).select(
    'name subjects profileImage profilePic academicLevel institution'
  );
  if (!user) throw fail(404, 'User not found');
  const { limit, skip } = paging(req.query);
  const sessions = await StudySession.find({
    creator: userId,
    deletedAt: null,
    $or: [
      { group: null },
      {
        group: {
          $in: (
            await BuddyGroup.find({
              $or: [{ privacy: 'public' }, { members: req.user.id }],
            }).select('_id')
          ).map((g) => g._id),
        },
      },
    ],
  })
    .select('title subject courseCode dateTime duration location language')
    .sort({ dateTime: 1 })
    .skip(skip)
    .limit(limit);
  res.json({ user, sessions });
});
exports.getBuddyRequests = wrap(async (req, res) => {
  const userId = self(req, req.query.userId);
  const sessions = await StudySession.find({
    creator: userId,
    deletedAt: null,
  }).select('_id');
  const { limit, skip } = paging(req.query);
  const rows = await Interest.find({
    session: { $in: sessions.map((s) => s._id) },
    status: 'pending',
  })
    .populate('user', 'name subjects profileImage')
    .populate('session', 'title subject')
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit);
  res.json(
    rows.map((row) => ({
      interestId: row._id,
      user: row.user,
      session: row.session,
      message: row.message,
      createdAt: row.createdAt,
    }))
  );
});
exports.createBuddyGroup = wrap(async (req, res) => {
  const group = await BuddyGroup.create({
    ...groupFields(req.body, true),
    creator: req.user.id,
    members: [req.user.id],
    invitationLink: crypto.randomBytes(24).toString('hex'),
  });
  res.status(201).json(group);
});
exports.listBuddyGroups = wrap(async (req, res) => {
  const { privacy } = req.query;
  if (privacy !== undefined && !['public', 'private'].includes(privacy))
    throw fail(400, 'Invalid privacy filter');
  const { limit, skip } = paging(req.query);
  res.json(
    await BuddyGroup.find(privacy ? { privacy } : {})
      .populate('creator', 'name')
      .select('-members -invitationLink -pendingRequests -pendingInvitations')
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
  );
});
exports.getBuddyGroupDetails = wrap(async (req, res) => {
  const group = await groupFor(req);
  if (group.privacy === 'private' && !member(group, req.user.id))
    throw fail(403, 'Private group membership required');
  await group.populate([
    { path: 'creator', select: 'name' },
    { path: 'members', select: 'name profileImage profilePic' },
  ]);
  const value = group.toObject();
  if (String(group.creator._id) !== req.user.id) {
    delete value.invitationLink;
    delete value.pendingRequests;
    delete value.pendingInvitations;
  }
  res.json(value);
});
exports.joinBuddyGroup = wrap(async (req, res) => {
  self(req, req.body.userId);
  const group = await groupFor(req);
  if (
    group.privacy === 'private' &&
    !member(group, req.user.id) &&
    group.invitationLink !== req.body.invitationLink
  )
    throw fail(403, 'Valid invitation required');
  const allowed = group.privacy === 'private'
    ? { $or: [{ members: req.user.id }, ...(typeof req.body.invitationLink === 'string' ? [{ invitationLink: req.body.invitationLink }] : [])] }
    : { privacy: 'public' };
  const joined = await BuddyGroup.updateOne(
    { _id: group._id, ...allowed },
    {
      $addToSet: { members: req.user.id },
      $pull: { pendingRequests: { user: req.user.id }, pendingInvitations: req.user.id },
    }
  );
  if (!joined.matchedCount) throw fail(403, 'Group access changed; request a current invitation');
  res.json({
    message: 'Joined group successfully',
    group: await BuddyGroup.findById(group._id).select(
      '-invitationLink -pendingRequests -pendingInvitations'
    ),
  });
});
exports.inviteToBuddyGroup = wrap(async (req, res) => {
  const group = await groupFor(req, true);
  if (group.privacy !== 'private')
    throw fail(400, 'Invitations only for private groups');
  if (req.body.rotate === true) {
    group.invitationLink = crypto.randomBytes(24).toString('hex');
    await group.save();
  }
  res.json({ invitationLink: group.invitationLink });
});
exports.requestToJoinBuddyGroup = wrap(async (req, res) => {
  self(req, req.body.userId);
  const group = await groupFor(req);
  if (member(group, req.user.id)) throw fail(409, 'Already a member');
  if (group.pendingRequests.some((row) => String(row.user) === req.user.id))
    throw fail(409, 'Request already pending');
  const message =
    req.body.message === undefined
      ? undefined
      : string(req.body.message, 'message', 500, false);
  const result = await BuddyGroup.updateOne(
    {
      _id: group._id,
      members: { $ne: req.user.id },
      'pendingRequests.user': { $ne: req.user.id },
    },
    { $push: { pendingRequests: { user: req.user.id, message } } }
  );
  if (!result.modifiedCount)
    throw fail(409, 'Already a member or request pending');
  res.json({ message: 'Join request submitted' });
});
exports.listBuddyGroupRequests = wrap(async (req, res) => {
  const group = await groupFor(req, true);
  await group.populate('pendingRequests.user', 'name profileImage profilePic');
  res.json(group.pendingRequests);
});
exports.approveBuddyGroupRequest = wrap(async (req, res) => {
  const group = await groupFor(req, true);
  const userId = id(req.body.userId, 'user ID');
  const result = await BuddyGroup.updateOne(
    { _id: group._id, 'pendingRequests.user': userId },
    {
      $addToSet: { members: userId },
      $pull: { pendingRequests: { user: userId } },
    }
  );
  if (!result.modifiedCount) throw fail(404, 'Request not found');
  res.json({ message: 'Request approved' });
});
exports.declineBuddyGroupRequest = wrap(async (req, res) => {
  const group = await groupFor(req, true);
  const userId = id(req.body.userId, 'user ID');
  const result = await BuddyGroup.updateOne(
    { _id: group._id, 'pendingRequests.user': userId },
    { $pull: { pendingRequests: { user: userId } } }
  );
  if (!result.modifiedCount) throw fail(404, 'Request not found');
  res.json({ message: 'Request declined' });
});
exports.updateBuddyGroup = wrap(async (req, res) => {
  const group = await groupFor(req, true);
  const fields = groupFields(req.body);
  if (!Object.keys(fields).length)
    throw fail(400, 'No editable fields supplied');
  Object.assign(group, fields);
  await group.save();
  res.json(group);
});
exports.deleteBuddyGroup = wrap(async (req, res) => {
  await mongoose.connection.transaction(async session => {
    const group = await BuddyGroup.findById(id(req.params.groupId, 'group ID')).session(session);
    if (!group) throw fail(404, 'Group not found');
    owner(group.creator, req.user);
    if (await StudySession.exists({ group: group._id, deletedAt: null }).session(session))
      throw fail(409, 'Delete associated sessions before deleting this group');
    await BuddyGroup.deleteOne({ _id: group._id }, { session });
    await Message.deleteMany({ group: group._id }, { session });
  });
  res.json({ message: 'Group deleted successfully' });
});
