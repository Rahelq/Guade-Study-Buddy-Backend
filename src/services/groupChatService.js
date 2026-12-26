const BuddyGroup = require('../models/BuddyGroup');
const Message = require('../models/Message');
const mongoose = require('mongoose');
const { fail, id, string } = require('../utils/apiHelpers');

async function membership(groupId, userId) {
  const group = await BuddyGroup.findById(id(groupId, 'group ID')).select('members');
  if (!group) throw fail(404, 'Group not found');
  if (!group.members.some(value => String(value) === userId)) throw fail(403, 'Group membership required');
  return group;
}
async function create(groupId, sender, payload) {
  const text = string(payload?.message, 'message', 5000);
  let message;
  // Serialize with membership changes and group deletion using the group document.
  await mongoose.connection.transaction(async session => {
    const group = await BuddyGroup.findOneAndUpdate(
      { _id: id(groupId, 'group ID'), members: sender },
      { $set: { updatedAt: new Date() } }, { returnDocument: 'after', session }
    );
    if (!group) throw fail(403, 'Group membership required');
    [message] = await Message.create([{ group: group._id, sender, message: text }], { session });
  });
  return message;
}
async function broadcast(io, message) {
  if (!io) return;
  // Deliver to current member user rooms, never to a cached group-room list.
  const group = await BuddyGroup.findById(message.group).select('members');
  if (!group?.members.length) return;
  io.to(group.members.map(value => 'user:' + String(value))).emit('groupMessage', message.toObject());
}
module.exports = { membership, create, broadcast };
