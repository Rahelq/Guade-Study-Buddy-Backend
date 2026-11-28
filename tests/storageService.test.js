jest.mock('@aws-sdk/lib-storage', () => ({ Upload: jest.fn() }));
const { Upload } = require('@aws-sdk/lib-storage');
const { S3Client } = require('@aws-sdk/client-s3');
const fs = require('fs');
const os = require('os');
const path = require('path');
let storage;
beforeEach(() => {
  process.env.AWS_ACCESS_KEY_ID = 'TEST_ONLY_ACCESS';
  process.env.AWS_SECRET_ACCESS_KEY = 'test-only-secret';
  process.env.TIGRIS_BUCKET_NAME = 'test-bucket';
  process.env.AWS_ENDPOINT_URL_S3 = 'https://t3.storage.dev';
  delete process.env.AWS_ENDPOINT_URL;
  delete process.env.TIGRIS_STORAGE_ACCESS_KEY_ID;
  delete process.env.TIGRIS_STORAGE_SECRET_ACCESS_KEY;
  delete process.env.TIGRIS_STORAGE_BUCKET;
  delete process.env.STORAGE_SIGNED_URL_TTL_SECONDS;
  jest.resetModules();
  storage = require('../src/services/storageService');
});
afterEach(() => jest.restoreAllMocks());
test('real AWS signer produces a short-lived private GET URL with attachment headers', async () => {
  const result = await storage.signedUrl({ objectKey: 'documents/12345678-1234-1234-1234-123456789abc.pdf', originalFilename: 'notes.pdf', mimeType: 'application/pdf' }, 'documents');
  const url = new URL(result.url);
  expect(url.hostname).toContain('t3.storage.dev');
  expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
  expect(url.searchParams.get('response-content-disposition')).toContain('attachment');
  expect(url.searchParams.has('X-Amz-Signature')).toBe(true);
  expect(result.expiresIn).toBe(900);
  expect(result.url).not.toContain('test-only-secret');
});
test('inline video URL and configurable TTL', async () => {
  process.env.STORAGE_SIGNED_URL_TTL_SECONDS = '60';
  const result = await storage.signedUrl({ objectKey: 'videos/12345678-1234-1234-1234-123456789abc.mp4', originalFilename: 'lesson.mp4', mimeType: 'video/mp4' }, 'videos');
  expect(new URL(result.url).searchParams.get('response-content-disposition')).toContain('inline');
  expect(result.expiresIn).toBe(60);
});
test('missing credentials and arbitrary deletion keys fail safely', async () => {
  delete process.env.AWS_SECRET_ACCESS_KEY;
  await expect(storage.signedUrl({ objectKey: 'documents/12345678-1234-1234-1234-123456789abc.pdf' }, 'documents')).rejects.toHaveProperty('status', 503);
  await expect(storage.remove('../unrelated')).rejects.toHaveProperty('status', 409);
});
test('invalid TTL is rejected', async () => {
  process.env.STORAGE_SIGNED_URL_TTL_SECONDS = '99999';
  await expect(storage.signedUrl({ objectKey: 'documents/12345678-1234-1234-1234-123456789abc.pdf' }, 'documents')).rejects.toThrow('Invalid configuration');
});
test('multipart upload uses a file stream, bounded buffers and a generated key', async () => {
  const file = path.join(os.tmpdir(), 'guade-test-' + require('crypto').randomUUID());
  fs.writeFileSync(file, '%PDF-1.7 test');
  const mock = require('@aws-sdk/lib-storage').Upload;
  let params;
  mock.mockImplementation(options => { params = options; return { done: async () => { for await (const chunk of options.params.Body) { expect(chunk.length).toBeGreaterThan(0); } } }; });
  try {
    const result = await storage.upload({ path: file, extension: '.pdf', originalname: '../../notes.pdf', mimetype: 'application/pdf', size: 13 }, 'documents');
    expect(result.objectKey).toMatch(/^documents\/[a-f0-9-]{36}\.pdf$/);
    expect(params.queueSize * params.partSize).toBe(10 * 1024 * 1024);
    expect(params.leavePartsOnError).toBe(false);
    expect(result.originalFilename).not.toContain('/');
  } finally { fs.unlinkSync(file); }
});
test('delete issues correct bucket/key command and hides SDK failures', async () => {
  const Client = require('@aws-sdk/client-s3').S3Client;
  const spy = jest.spyOn(Client.prototype, 'send').mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('secret-provider-response'));
  const key = 'documents/12345678-1234-1234-1234-123456789abc.pdf';
  await storage.remove(key);
  expect(spy.mock.calls[0][0].input).toEqual({ Bucket: 'test-bucket', Key: key });
  await expect(storage.remove(key)).rejects.toMatchObject({ status: 502, message: 'File deletion failed' });
});
test('failed multipart upload closes its input stream and hides provider errors', async () => {
  const file = path.join(os.tmpdir(), 'guade-test-' + require('crypto').randomUUID());
  fs.writeFileSync(file, '%PDF-1.7 test');
  let input;
  require('@aws-sdk/lib-storage').Upload.mockImplementation(options => {
    input = options.params.Body;
    return { done: async () => { throw new Error('private-provider-error'); } };
  });
  try {
    await expect(storage.upload({ path: file, extension: '.pdf', originalname: 'notes.pdf', mimetype: 'application/pdf', size: 13 }, 'documents')).rejects.toMatchObject({ status: 502, message: 'File upload failed' });
    expect(input.destroyed).toBe(true);
    await new Promise(resolve => input.closed ? resolve() : input.once('close', resolve));
  } finally { fs.unlinkSync(file); }
});
