const nodemailer = require('nodemailer');

function address(value) {
  if (typeof value !== 'string' || value.length > 254 ||
      !/^[^\s@<>(),;:\\"]+@[^\s@<>(),;:\\"]+\.[^\s@<>(),;:\\"]+$/.test(value)) {
    throw new Error('Invalid email configuration or recipient');
  }
  return value;
}

const escapeHtml = value => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

async function brevoRequest(path, options = {}) {
  if (!process.env.BREVO_API_KEY) throw new Error('Email service is not configured');
  const response = await fetch('https://api.brevo.com/v3/' + path, {
    ...options,
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Email provider rejected the request');
  return response.json();
}

async function sendEmail({ to, subject, text, html }) {
  const sender = address(process.env.EMAIL_FROM || process.env.EMAIL_USER);
  address(to);
  const provider = process.env.EMAIL_PROVIDER || 'gmail-smtp';
  try {
    if (provider === 'brevo') {
      const result = await brevoRequest('smtp/email', {
        method: 'POST',
        body: JSON.stringify({
          sender: { email: sender, name: process.env.EMAIL_FROM_NAME || 'Guade Study Buddy' },
          to: [{ email: to }], subject, textContent: text, htmlContent: html,
        }),
      });
      if (typeof result.messageId !== 'string' || !result.messageId) throw new Error('Email acknowledgement missing');
      return { provider, accepted: true };
    }
    if (provider !== 'gmail-smtp') throw new Error('Unsupported email provider');
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) throw new Error('Email service is not configured');
    const transporter = nodemailer.createTransport({
      service: 'Gmail',
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS.replace(/\s/g, '') },
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
    });
    const result = await transporter.sendMail({ from: sender, to, subject, text, html });
    if (!result.accepted?.length || result.rejected?.length) throw new Error('Email was not accepted');
    return { provider, accepted: true };
  } catch (_) {
    // Do not expose API keys, message bodies, reset tokens or provider responses.
    throw new Error('Email delivery failed');
  }
}

async function sendResetPasswordEmail(email, resetLink) {
  const link = new URL(resetLink);
  if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password) {
    throw new Error('Invalid password reset URL');
  }
  const url = link.href;
  const text = 'We received a request to reset your Guade Study Buddy password.\n\n' +
    'Reset your password: ' + url + '\n\nThis link expires in 1 hour. ' +
    'If you did not request this, ignore this email; your password will stay unchanged.';
  return sendEmail({
    to: email,
    subject: 'Reset your Guade Study Buddy password',
    text,
    html: '<p>We received a request to reset your Guade Study Buddy password.</p>' +
      '<p><a href="' + escapeHtml(url) + '">Reset your password</a></p>' +
      '<p>This link expires in 1 hour.</p><p>If you did not request this, ignore this email; your password will stay unchanged.</p>',
  });
}

async function sendDeliveryCheckEmail(email) {
  return sendEmail({
    to: email,
    subject: 'Guade Study Buddy email delivery check',
    text: 'This is the email delivery check you requested for Guade Study Buddy. No password or account settings were changed.',
    html: '<p>This is the email delivery check you requested for Guade Study Buddy.</p><p>No password or account settings were changed.</p>',
  });
}

async function verifyEmailConfiguration() {
  if (process.env.EMAIL_PROVIDER !== 'brevo') throw new Error('Select the Brevo HTTPS provider for this configuration check');
  const sender = address(process.env.EMAIL_FROM || process.env.EMAIL_USER);
  const result = await brevoRequest('senders');
  const verified = result.senders?.some(item => item.email?.toLowerCase() === sender.toLowerCase() && item.active === true);
  if (!verified) throw new Error('Verify the configured sender in Brevo first');
  return { provider: 'brevo', verifiedSender: true };
}

module.exports = { sendResetPasswordEmail, sendDeliveryCheckEmail, verifyEmailConfiguration };
