const mongoose = require('mongoose');
exports.common = {
  title: { type: String, required: true, trim: true, maxlength: 200 },
  subject: { type: String, trim: true, maxlength: 200 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true, immutable: true },
};
exports.file = {
  objectKey: { type: String, required: true },
  originalFilename: { type: String, required: true, maxlength: 255 },
  mimeType: { type: String, required: true },
  fileSize: { type: Number, required: true, min: 1 },
  fileType: String,
  pendingDeleteKeys: { type: [String], default: [], select: false },
  deletionPending: { type: Boolean, default: false, select: false },
};
exports.options = { timestamps: true, autoIndex: false, autoCreate: false, optimisticConcurrency: true };
