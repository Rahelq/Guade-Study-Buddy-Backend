require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');
const models = { articles: require('../src/models/article'), documents: require('../src/models/document'), videos: require('../src/models/video') };
require('../src/models/User');
// Default is read-only. Run --indexes only after reviewing output and taking a backup.
// Ownership mappings MUST be independently verified; legacy body-supplied owners are untrusted.
(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    for (const [category, Model] of Object.entries(models)) {
      const collection = Model.collection;
      let indexes = [];
      try { indexes = await collection.indexes(); } catch (error) { if (error.code !== 26) throw error; }
      console.log(JSON.stringify({ category, indexes, count: await Model.countDocuments(), withoutVerifiedOwner: await Model.countDocuments({ createdBy: { $exists: false } }), withoutStorageKey: category === 'articles' ? undefined : await Model.countDocuments({ objectKey: { $exists: false } }) }));
      if (process.argv.includes('--upgrade-text-indexes')) {
        const textIndex = indexes.find(index => index.key?._fts === 'text');
        if (textIndex && Object.keys(textIndex.weights || {}).length === 1 && textIndex.weights.title === 1 && textIndex.name === 'title_text') {
          // Only replace the exact legacy title-only index inspected above.
          // Preserve _id and every non-text index. Never drop unknown indexes.
          await collection.dropIndex(textIndex.name);
          console.log(category + ': replaced legacy title-only text index');
        }
        await Model.createIndexes();
      }
      if (process.argv.includes('--indexes')) {
        // createIndexes never drops an existing index. A conflicting text index fails safely.
        await Model.createIndexes();
        console.log(category + ': indexes created or already present');
      }
    }
    const mapIndex = process.argv.indexOf('--owners');
    if (mapIndex !== -1) {
      const rows = JSON.parse(fs.readFileSync(process.argv[mapIndex + 1], 'utf8'));
      if (!Array.isArray(rows)) throw new Error('Expected array of reviewed owner mappings');
      for (const row of rows) {
        if (!models[row.category] || !mongoose.isObjectIdOrHexString(row.id) || !mongoose.isObjectIdOrHexString(row.createdBy)) throw new Error('Invalid mapping');
        if (!await mongoose.model('User').exists({ _id: row.createdBy })) throw new Error('Mapped user not found');
      }
      for (const row of rows) {
        const result = await models[row.category].collection.updateOne({ _id: new mongoose.Types.ObjectId(row.id), createdBy: { $exists: false } }, { $set: { createdBy: new mongoose.Types.ObjectId(row.createdBy) } });
        console.log(JSON.stringify({ category: row.category, id: row.id, modified: result.modifiedCount }));
      }
    }
  } catch (error) {
    console.error('Resource maintenance failed', { type: error.name, code: error.code });
    process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
})();
