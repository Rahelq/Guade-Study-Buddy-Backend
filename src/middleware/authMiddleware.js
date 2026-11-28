const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const Blacklist = require('../models/Blacklist');
const { fail } = require('../utils/resourceValidation');
async function authenticateToken(token) {
  let id, tokenVersion, expiresAt;
  try {
    if (typeof token !== 'string' || !token) throw new Error('Missing token');
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'],
    });
    id = decoded.userId || decoded.id || decoded._id || decoded.sub;
    tokenVersion = decoded.tokenVersion ?? 0;
    expiresAt =
      typeof decoded.exp === 'number' ? decoded.exp * 1000 : undefined;
    if (typeof id !== 'string' || !mongoose.isObjectIdOrHexString(id))
      throw new Error('Invalid identity');
  } catch (_) {
    throw fail(401, 'Token is invalid or expired');
  }
  try {
    if (await Blacklist.findOne({ token }))
      throw fail(401, 'Token has been revoked');
    const user = await User.findById(id).select(
      '-password -resetPasswordToken -resetPasswordExpires'
    );
    if (!user) throw fail(401, 'User no longer exists');
    if (tokenVersion !== (user.tokenVersion || 0))
      throw fail(401, 'Token has been revoked');
    // Compatibility alias for older controllers; id and _id remain available.
    user.userId = user.id;
    user.authExpiresAt = expiresAt;
    return user;
  } catch (error) {
    if (error.status) throw error;
    throw fail(503, 'Authentication service unavailable');
  }
}
const middleware = async (req, res, next) => {
  const match = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization || '');
  if (!match)
    return res.status(401).json({ message: 'Authentication required' });
  try {
    req.user = await authenticateToken(match[1]);
    next();
  } catch (error) {
    res.status(error.status || 503).json({ message: error.message });
  }
};
middleware.authenticateToken = authenticateToken;
module.exports = middleware;
