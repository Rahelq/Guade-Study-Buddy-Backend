require('dotenv').config();
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { randomUUID } = require('crypto');
const storage = require('../src/services/storageService');
// Explicit live check. Creates and deletes ONLY its own generated test objects.
(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'guade-storage-smoke-'));
  let failed = false;
  try {
    for (const category of ['documents', 'videos']) {
      const extension = category === 'documents' ? '.pdf' : '.mp4';
      const mimetype = category === 'documents' ? 'application/pdf' : 'video/mp4';
      const bytes = category === 'documents' ? Buffer.from('%PDF-1.7\nTigris smoke check\n') : Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypisom'), Buffer.alloc(16)]);
      const filename = path.join(directory, randomUUID());
      await fs.writeFile(filename, bytes);
      let uploaded;
      try {
        uploaded = await storage.upload({ path: filename, extension, originalname: 'smoke-check' + extension, mimetype, size: bytes.length }, category);
        const { url } = await storage.signedUrl(uploaded, category);
        const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
        if (!response.ok || !Buffer.from(await response.arrayBuffer()).equals(bytes)) throw new Error('Signed GET did not return original bytes');
        const unsigned = new URL(url); unsigned.search = '';
        const publicResponse = await fetch(unsigned, { signal: AbortSignal.timeout(30000) });
        if (publicResponse.ok) throw new Error('Bucket object is publicly accessible');
        console.log(category + ': upload, signed GET byte comparison and private access check passed');
      } finally {
        if (uploaded) {
          try { await storage.remove(uploaded.objectKey); console.log(category + ': test object removed'); }
          catch (_) { failed = true; console.error('Remove this test object after storage recovers:', uploaded.objectKey); }
        }
      }
    }
  } catch (error) {
    failed = true;
    console.error('Tigris smoke check failed', { type: error.name, status: error.status });
  } finally {
    // Remove only files generated inside this newly created temporary directory.
    for (const name of await fs.readdir(directory)) await fs.unlink(path.join(directory, name));
    await fs.rmdir(directory);
    if (failed) process.exitCode = 1;
  }
})();
