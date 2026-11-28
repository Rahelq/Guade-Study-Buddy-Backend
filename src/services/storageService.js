const { S3Client, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { createReadStream } = require('fs');
const { randomUUID } = require('crypto');
const { fail, positiveEnv } = require('../utils/resourceValidation');
let client;
function config() {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3 || process.env.AWS_ENDPOINT_URL || process.env.TIGRIS_STORAGE_ENDPOINT || 'https://t3.storage.dev';
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID || process.env.TIGRIS_STORAGE_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY || process.env.TIGRIS_STORAGE_SECRET_ACCESS_KEY;
  const bucket = process.env.TIGRIS_BUCKET_NAME || process.env.TIGRIS_STORAGE_BUCKET || process.env.BUCKET_NAME;
  if (!accessKeyId || !secretAccessKey || !bucket) throw fail(503, 'Tigris storage is not configured');
  if (!client) client = new S3Client({
    region: process.env.AWS_REGION || 'auto', endpoint, forcePathStyle: false,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return { client, bucket };
}
function checkKey(key) {
  if (typeof key !== 'string' || !/^(documents|videos|profiles)\/[a-f0-9-]{36}\.[a-z0-9]+$/.test(key)) throw fail(409, 'File requires storage migration');
}
exports.upload = async (file, category) => {
  const { client, bucket } = config();
  const objectKey = `${category}/${randomUUID()}${file.extension}`;
  const body = createReadStream(file.path);
  try {
    await new Upload({ client, params: { Bucket: bucket, Key: objectKey, Body: body, ContentType: file.mimetype }, queueSize: 2, partSize: 5 * 1024 * 1024, leavePartsOnError: false }).done();
    return { objectKey, originalFilename: file.originalname.replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 255), mimeType: file.mimetype, fileType: file.extension.slice(1), fileSize: file.size };
  } catch (error) {
    console.warn('Storage upload failed', { type: error.name, status: error.$metadata?.httpStatusCode, code: error.code });
    throw fail(502, 'File upload failed');
  }
  finally { body.destroy(); }
};
exports.remove = async key => {
  checkKey(key);
  const { client, bucket } = config();
  try { await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); }
  catch (_) { throw fail(502, 'File deletion failed'); }
};
exports.signedUrl = async (resource, category) => {
  checkKey(resource.objectKey);
  const { client, bucket } = config();
  const expiresIn = positiveEnv('STORAGE_SIGNED_URL_TTL_SECONDS', 900, 3600);
  try {
    const filename = encodeURIComponent(resource.originalFilename || 'download');
    const command = new GetObjectCommand({ Bucket: bucket, Key: resource.objectKey, ResponseContentType: resource.mimeType, ResponseContentDisposition: `${category === 'documents' ? 'attachment' : 'inline'}; filename*=UTF-8''${filename}` });
    return { url: await getSignedUrl(client, command, { expiresIn }), expiresIn };
  } catch (_) { throw fail(502, 'File access could not be generated'); }
};
