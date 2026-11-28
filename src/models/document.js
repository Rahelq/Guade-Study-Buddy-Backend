const mongoose = require('mongoose');
const { common, file, options } = require('./resourceFields');
const schema = new mongoose.Schema({ ...common, ...file, fileUrl: String, uploadedBy: String, uploadDate: { type: Date, default: Date.now } }, options);
schema.index({ title: 'text', subject: 'text' });
module.exports = mongoose.model('Document', schema);
