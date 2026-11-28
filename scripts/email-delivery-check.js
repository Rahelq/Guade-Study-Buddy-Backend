require('dotenv').config();
const { verifyEmailConfiguration, sendDeliveryCheckEmail } = require('../src/utils/email');

async function run() {
  const configuration = await verifyEmailConfiguration();
  console.log('Email HTTPS credentials accepted and configured sender verified. No email sent by this check.');
  if (!process.argv.includes('--send')) return configuration;
  if (!process.env.EMAIL_TEST_RECIPIENT) throw new Error('Set EMAIL_TEST_RECIPIENT to an authorized address before sending');
  await sendDeliveryCheckEmail(process.env.EMAIL_TEST_RECIPIENT);
  console.log('Provider accepted the requested delivery-check email. Confirm arrival in the recipient inbox/spam folder. No account or password was changed.');
}

if (require.main === module) run().catch(error => {
  // All utility errors are sanitized; never print provider responses or secrets.
  console.error('Email check failed:', error.message);
  process.exitCode = 1;
});
module.exports = run;
