// File: src/models/Message.js
const mongoose = require('mongoose');
const { Schema } = mongoose;

const messageSchema = new Schema(
  {
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'BuddyGroup' },
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: function () { return !this.group; },
    },
    message: { type: String, required: true, trim: true, maxlength: 5000 },
    timestamp: { type: Date, default: Date.now },
  },
  {
    timestamps: true, // Optional: adds createdAt and updatedAt fields
  }
);

messageSchema.index({ sender: 1, recipient: 1, timestamp: -1 });
messageSchema.index({ group: 1, timestamp: -1, _id: -1 });
messageSchema.pre('validate', function (next) {
  if (Boolean(this.recipient) === Boolean(this.group)) this.invalidate('recipient', 'Choose either a recipient or a group');
  next();
});
const Message = mongoose.model('Message', messageSchema);

module.exports = Message; // Export the Message model
