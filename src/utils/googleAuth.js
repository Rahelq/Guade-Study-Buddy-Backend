const { OAuth2Client } = require('google-auth-library');
const client = new OAuth2Client();
const verifyGoogleToken = async (token) => {
  if (!process.env.GOOGLE_CLIENT_ID) throw new Error('Google client ID missing');
  const ticket = await client.verifyIdToken({
    idToken: token,
    audience: process.env.GOOGLE_CLIENT_ID,
  });
  return ticket.getPayload();
};
module.exports = { verifyGoogleToken };
