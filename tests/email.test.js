const { sendResetPasswordEmail, sendDeliveryCheckEmail, verifyEmailConfiguration } = require('../src/utils/email');
const originalEnvironment = { ...process.env };
const originalFetch = global.fetch;
beforeEach(() => {
  process.env.EMAIL_PROVIDER = 'brevo';
  process.env.EMAIL_FROM = 'sender@example.test';
  process.env.BREVO_API_KEY = 'test-only-provider-key';
  global.fetch = jest.fn();
});
afterEach(() => {
  process.env = { ...originalEnvironment };
  global.fetch = originalFetch;
});

test('reset email uses HTTPS and sends the token only in the body to the configured provider', async () => {
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({ messageId: 'test-message' }) });
  const result = await sendResetPasswordEmail('recipient@example.test', 'https://app.example.test/reset-password/test-token?x=1&next=2');
  expect(result).toEqual({ provider: 'brevo', accepted: true });
  const [url, options] = global.fetch.mock.calls[0];
  expect(url).toBe('https://api.brevo.com/v3/smtp/email');
  expect(options.method).toBe('POST');
  expect(options.redirect).toBe('error');
  const mail = JSON.parse(options.body);
  expect(mail.to).toEqual([{ email: 'recipient@example.test' }]);
  expect(mail.sender.email).toBe('sender@example.test');
  expect(mail.textContent).toContain('/reset-password/test-token?x=1&next=2');
  expect(mail.htmlContent).toContain('x=1&amp;next=2');
  expect(mail.subject).not.toContain('test-token');
});

test.each([400, 401, 403, 429, 500])('provider HTTP %i fails safely without automatic resend or false success', async status => {
  global.fetch.mockResolvedValue({ ok: false, status });
  await expect(sendDeliveryCheckEmail('recipient@example.test')).rejects.toThrow('Email delivery failed');
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('network timeout or missing acknowledgement fails safely', async () => {
  global.fetch.mockRejectedValueOnce(new Error('sensitive provider response with key'));
  await expect(sendDeliveryCheckEmail('recipient@example.test')).rejects.toThrow('Email delivery failed');
  global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
  await expect(sendDeliveryCheckEmail('recipient@example.test')).rejects.toThrow('Email delivery failed');
});

test('rejects injected recipient headers and executable links before contacting the provider', async () => {
  await expect(sendResetPasswordEmail('recipient@example.test\r\nBcc:other@example.test', 'https://app.example.test/reset')).rejects.toThrow();
  await expect(sendResetPasswordEmail('recipient@example.test', 'javascript:alert(1)')).rejects.toThrow();
  await expect(sendResetPasswordEmail('recipient@example.test', 'https://user:password@app.example.test/reset')).rejects.toThrow();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('configuration verification is read-only and checks sender activation', async () => {
  global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ senders: [{ email: 'sender@example.test', active: true }] }) });
  expect(await verifyEmailConfiguration()).toEqual({ provider: 'brevo', verifiedSender: true });
  expect(global.fetch.mock.calls[0][0]).toBe('https://api.brevo.com/v3/senders');
  expect(global.fetch.mock.calls[0][1].method).toBeUndefined();
  global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ senders: [{ email: 'sender@example.test', active: false }] }) });
  await expect(verifyEmailConfiguration()).rejects.toThrow('Verify the configured sender');
});

test('missing key fails without contacting a provider', async () => {
  delete process.env.BREVO_API_KEY;
  await expect(sendDeliveryCheckEmail('recipient@example.test')).rejects.toThrow('Email delivery failed');
  expect(global.fetch).not.toHaveBeenCalled();
});
