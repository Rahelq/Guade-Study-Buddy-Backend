const mongoose = require('mongoose');

const blacklistSchema = new mongoose.Schema({
  token: { type: String, required: true },
  expires: { type: Date, required: true },
  userId: { type: String },
  ipAddress: { type: String },
});
blacklistSchema.index({ token: 1 });
blacklistSchema.index({ expires: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('Blacklist', blacklistSchema);
