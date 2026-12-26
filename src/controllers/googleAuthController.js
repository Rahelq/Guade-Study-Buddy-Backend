const User = require('../models/User');
const bcrypt = require('bcryptjs');
const { verifyGoogleToken } = require('../utils/googleAuth');
const { randomBytes } = require('crypto');

async function identity(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!process.env.GOOGLE_CLIENT_ID) {
    res.status(503).json({ message: 'Google sign-in is not configured' });
    return;
  }
  const token = req.body?.token;
  if (typeof token !== 'string' || !token.trim() || token.length > 16384) {
    res.status(400).json({ message: 'Google ID token is required' });
    return;
  }
  try {
    // The Google library verifies signature, audience, issuer and expiry.
    const payload = await verifyGoogleToken(token);
    if (!payload || payload.email_verified !== true ||
        typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 255 ||
        typeof payload.email !== 'string' || payload.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      throw new Error('Invalid Google identity');
    }
    return { ...payload, email: payload.email.trim().toLowerCase() };
  } catch (error) {
    // Classify the failure without logging the ID token, payload, email or raw
    // provider error (which can contain credential material).
    const detail = typeof error?.message === 'string' ? error.message : '';
    const reason = /audience|recipient/i.test(detail) ? 'audience_mismatch'
      : /expired|used too late|used too early/i.test(detail) ? 'token_time'
      : /issuer/i.test(detail) ? 'issuer_mismatch'
      : /signature/i.test(detail) ? 'signature_verification'
      : /certificate|certs|pem|fetch|socket|network|ENOTFOUND|ECONN|TLS|SSL/i.test(detail) ? 'certificate_fetch_or_trust'
      : detail === 'Invalid Google identity' ? 'invalid_identity_fields'
      : 'verification_failed';
    const errorType = ['Error', 'GaxiosError', 'FetchError', 'TypeError', 'AggregateError'].includes(error?.name) ? error.name : 'Error';
    console.warn('Google identity verification rejected', { reason, errorType });
    res.status(401).json({ message: 'Google authentication failed' });
  }
}

function complete(res, user) {
  res.json({ result: user, token: user.generateAuthToken() });
}

function failure(res, error) {
  if (error.code === 11000) {
    return res.status(409).json({ message: 'Account already exists or Google account is already linked. Please sign in again.' });
  }
  res.status(500).json({ message: 'Unable to complete Google sign-in' });
}

exports.googleLogin = async (req, res) => {
  const payload = await identity(req, res);
  if (!payload) return;
  try {
    // Google email addresses can change. Subject is the persistent identity.
    let user = await User.findOne({ googleSubject: payload.sub });
    if (!user) {
      if (await User.exists({ email: payload.email })) {
        return res.status(409).json({
          code: 'GOOGLE_LINK_REQUIRED',
          message: 'Sign in to your existing account, then link Google.',
        });
      }
      const username = payload.email.split('@')[0].replace(/[^a-z0-9_]/g, '').slice(0, 30) + '_' + randomBytes(6).toString('hex');
      user = await User.create({
        username,
        name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 200) : username,
        email: payload.email,
        password: await bcrypt.hash(randomBytes(32).toString('hex'), 10),
        profilePic: typeof payload.picture === 'string' && payload.picture.startsWith('https://') ? payload.picture : undefined,
        googleSubject: payload.sub,
        isGoogleUser: true,
      });
    }
    // Preserve the user's local email and profile on subsequent Google logins.
    complete(res, user);
  } catch (error) {
    failure(res, error);
  }
};

exports.googleLink = async (req, res) => {
  const payload = await identity(req, res);
  if (!payload) return;
  try {
    if (req.user.email !== payload.email) {
      return res.status(409).json({ message: 'Choose the Google account with the same email as your signed-in account.' });
    }
    // Conditional update and unique index prevent concurrent conflicting links.
    const user = await User.findOneAndUpdate({
      _id: req.user._id,
      $or: [{ googleSubject: { $exists: false } }, { googleSubject: payload.sub }],
    }, { $set: { googleSubject: payload.sub, isGoogleUser: true } }, { returnDocument: 'after', runValidators: true });
    if (!user) return res.status(409).json({ message: 'A different Google account is already linked.' });
    complete(res, user);
  } catch (error) {
    failure(res, error);
  }
};
