const BuddyGroup = require('../models/BuddyGroup');
const User = require('../models/User');
const crypto = require('crypto');
const { wrap, fail, id, owner, paging } = require('../utils/apiHelpers');
async function owned(req) {
  const group = await BuddyGroup.findById(id(req.params.groupId, 'group ID'));
  if (!group) throw fail(404, 'Group not found');
  owner(group.creator, req.user);
  return group;
}
async function target(req) {
  const userId = id(req.body.userId, 'user ID');
  if (!await User.exists({ _id: userId })) throw fail(404, 'User not found');
  return userId;
}
exports.mine = wrap(async (req, res) => {
  const { limit, skip } = paging(req.query);
  res.json(await BuddyGroup.find({ members: req.user.id }).select('-invitationLink -pendingRequests -pendingInvitations')
    .sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(limit));
});
exports.invitations = wrap(async (req, res) => {
  const { limit, skip } = paging(req.query);
  res.json(await BuddyGroup.find({ pendingInvitations: req.user.id, members: { $ne: req.user.id } })
    .select('name description creator privacy createdAt').populate('creator', 'name')
    .sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit));
});
exports.invite = wrap(async (req, res) => {
  const group = await owned(req), userId = await target(req);
  const result = await BuddyGroup.updateOne({ _id: group._id, members: { $ne: userId } }, { $addToSet: { pendingInvitations: userId } });
  if (!result.matchedCount) throw fail(409, 'User is already a member');
  res.json({ message: 'Group invitation saved' });
});
exports.accept = wrap(async (req, res) => {
  const groupId = id(req.params.groupId, 'group ID');
  const result = await BuddyGroup.updateOne({ _id: groupId, pendingInvitations: req.user.id }, {
    $addToSet: { members: req.user.id },
    $pull: { pendingInvitations: req.user.id, pendingRequests: { user: req.user.id } },
  });
  if (!result.modifiedCount) throw fail(404, 'Invitation not found');
  res.json({ message: 'Group invitation accepted' });
});
exports.decline = wrap(async (req, res) => {
  const result = await BuddyGroup.updateOne({ _id: id(req.params.groupId, 'group ID'), pendingInvitations: req.user.id }, { $pull: { pendingInvitations: req.user.id } });
  if (!result.modifiedCount) throw fail(404, 'Invitation not found');
  res.json({ message: 'Group invitation declined' });
});
exports.add = wrap(async (req, res) => {
  const group = await owned(req), userId = await target(req);
  const result = await BuddyGroup.updateOne({ _id: group._id }, {
    $addToSet: { members: userId }, $pull: { pendingInvitations: userId, pendingRequests: { user: userId } },
  });
  if (!result.matchedCount) throw fail(404, 'Group not found');
  res.json({ message: 'Group member added' });
});
async function remove(group, userId) {
  if (String(group.creator) === userId) throw fail(409, 'The owner cannot leave or be removed; delete the group instead');
  const result = await BuddyGroup.updateOne({ _id: group._id, members: userId }, {
    $pull: { members: userId },
    // A removed member must not re-use a previously shared private invite link.
    $set: { invitationLink: crypto.randomBytes(24).toString('hex') },
  });
  if (!result.modifiedCount) throw fail(404, 'Member not found');
}
exports.remove = wrap(async (req, res) => {
  const group = await owned(req);
  await remove(group, id(req.params.userId, 'user ID'));
  res.json({ message: 'Group member removed' });
});
exports.leave = wrap(async (req, res) => {
  const group = await BuddyGroup.findById(id(req.params.groupId, 'group ID'));
  if (!group) throw fail(404, 'Group not found');
  await remove(group, req.user.id);
  res.json({ message: 'Left group' });
});
