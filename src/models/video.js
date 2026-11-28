const mongoose = require('mongoose');
const { common, file, options } = require('./resourceFields');
const schema = new mongoose.Schema({ ...common, ...file, videoUrl: String, uploadedBy: String, uploadDate: { type: Date, default: Date.now }, duration: { type: String, maxlength: 100 } }, options);
schema.index({ title: 'text', subject: 'text' });
module.exports = mongoose.model('Video', schema);
