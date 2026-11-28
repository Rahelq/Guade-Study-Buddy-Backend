const multer = require('multer');
const os = require('os');
const path = require('path');
const fs = require('fs/promises');
const { randomUUID } = require('crypto');
const { fail, positiveEnv } = require('../utils/resourceValidation');
const formats = {
  documents: { '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.txt': 'text/plain' },
  videos: { '.mp4': 'video/mp4', '.webm': 'video/webm' },
  profiles: { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' },
};
async function verify(file) {
  const handle = await fs.open(file.path, 'r');
  let head;
  try { const buffer = Buffer.alloc(8192); const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0); head = buffer.subarray(0, bytesRead); }
  finally { await handle.close(); }
  const ext = file.extension;
  let valid = head.length > 0;
  if (ext === '.pdf') valid = head.subarray(0, 5).toString() === '%PDF-';
  else if (ext === '.png') valid = head.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
  else if (['.jpg','.jpeg'].includes(ext)) valid = head.subarray(0,3).equals(Buffer.from('ffd8ff','hex'));
  else if (ext === '.webp') valid = head.subarray(0,4).toString() === 'RIFF' && head.subarray(8,12).toString() === 'WEBP';
  else if (['.doc', '.xls', '.ppt'].includes(ext)) valid = head.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
  else if (['.docx', '.xlsx', '.pptx'].includes(ext)) {
    // Inspect ZIP central-directory names without decompressing untrusted data.
    const archive = await fs.open(file.path, 'r');
    try {
      const { size } = await archive.stat();
      const tail = Buffer.alloc(Math.min(size, 65557));
      await archive.read(tail, 0, tail.length, size - tail.length);
      const end = tail.lastIndexOf(Buffer.from('504b0506', 'hex'));
      valid = end >= 0 && end + 22 <= tail.length;
      if (valid) {
        const directorySize = tail.readUInt32LE(end + 12);
        const directoryOffset = tail.readUInt32LE(end + 16);
        valid = directorySize <= 1024 * 1024 && directoryOffset + directorySize <= size;
        if (valid) {
          const directory = Buffer.alloc(directorySize);
          await archive.read(directory, 0, directorySize, directoryOffset);
          const names = [];
          let offset = 0;
          while (offset + 46 <= directory.length && directory.readUInt32LE(offset) === 0x02014b50) {
            const length = directory.readUInt16LE(offset + 28);
            const extra = directory.readUInt16LE(offset + 30);
            const comment = directory.readUInt16LE(offset + 32);
            if (offset + 46 + length + extra + comment > directory.length) break;
            names.push(directory.subarray(offset + 46, offset + 46 + length).toString('utf8'));
            offset += 46 + length + extra + comment;
          }
          const expected = { '.docx': 'word/document.xml', '.xlsx': 'xl/workbook.xml', '.pptx': 'ppt/presentation.xml' }[ext];
          valid = names.includes('[Content_Types].xml') && names.includes(expected);
        }
      }
    } finally { await archive.close(); }
  }
  else if (ext === '.mp4') valid = head.subarray(4, 8).toString() === 'ftyp';
  else if (ext === '.webm') valid = head.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'));
  else if (ext === '.txt') valid = !head.includes(0) && !head.toString('utf8').includes('\ufffd');
  if (!valid) throw fail(415, 'File content does not match the selected format');
}
module.exports = category => (req, res, next) => {
  let limit;
  try { const options = {documents:['RESOURCE_DOCUMENT_MAX_BYTES',20],videos:['RESOURCE_VIDEO_MAX_BYTES',200],profiles:['RESOURCE_PROFILE_MAX_BYTES',5]}[category]; limit = positiveEnv(options[0],options[1]*1024*1024); }
  catch (error) { return next(error); }
  const upload = multer({
    storage: multer.diskStorage({ destination: os.tmpdir(), filename: (req, file, cb) => cb(null, `guade-resource-${randomUUID()}`) }),
    limits: { fileSize: limit, files: 1, fields: 10, fieldSize: 10000, parts: 11 },
    fileFilter: (req, file, cb) => {
      const extension = path.extname(file.originalname).toLowerCase();
      if (formats[category][extension] !== file.mimetype) return cb(fail(415, 'Unsupported file extension or MIME type'));
      file.extension = extension;
      cb(null, true);
    },
  }).single({documents:'fileUrl',videos:'videoFile',profiles:'profilePic'}[category]);
  upload(req, res, async error => {
    const cleanup = async () => {
      if (req.file) await fs.unlink(req.file.path).catch(() => console.warn('Resource temporary file cleanup failed'));
    };
    req.cleanupUpload = cleanup;
    if (error) { await cleanup(); return next(error); }
    try { if (req.file) await verify(req.file); next(); }
    catch (error) { await cleanup(); next(error); }
  });
};
