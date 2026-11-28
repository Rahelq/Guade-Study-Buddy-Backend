const mongoose = require('mongoose');
const { common, options } = require('./resourceFields');
const schema = new mongoose.Schema({
  ...common,
  content: { type: String, required: true, maxlength: 100000 },
  tags: { type: [String], validate: value => value.length <= 20 && value.every(tag => tag.length <= 50) },
  author: String, // Untrusted legacy attribution; retained for reviewed migration.
}, options);
schema.index({ title: 'text', content: 'text', subject: 'text', tags: 'text' });
module.exports = mongoose.model('Article', schema);
