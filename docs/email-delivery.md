# Password-reset email delivery

Brevo's HTTPS API is the selected provider. It works over HTTPS port 443;
Render's free-service restrictions on SMTP ports do not apply to this API.
No new runtime dependency is needed. The existing Gmail SMTP option remains
available explicitly as `EMAIL_PROVIDER=gmail-smtp` for environments supporting
SMTP, but there is no automatic fallback or resend after a provider error.

## Account setup

1. Create a free account at https://www.brevo.com/ and complete the account
   onboarding with accurate information. The documented free plan currently
   includes 300 daily emails and does not require a credit card.
2. In Settings, open **Senders, Domains & IPs → Senders**, add a sender named
   **Guade Study Buddy**, enter an email address you own and complete its email
   verification. Check whether Brevo also requires account/transactional-email
   activation before sending.
3. A Gmail sender can be used during setup, but Brevo may rewrite free-domain
   sender addresses. A domain you control with Brevo's prescribed DNS records
   is recommended before launch for stable branding and deliverability. No
   domain ownership or DNS changes have been assumed.
4. Open **Settings → SMTP & API → API Keys & MCP** and generate an API key named
   **guade-backend**. Use a standard API key, not an SMTP password or MCP key.
   If restricting permissions, allow transactional-email sending and sender
   reading for the configuration check. Complete any identity verification
   directly in Brevo. Keep the key private and save it directly in local `.env`.
5. Configure these values in the ignored local `.env`:

   ```dotenv
   EMAIL_PROVIDER=brevo
   BREVO_API_KEY=your-private-api-key
   EMAIL_FROM=your-verified-sender@example.com
   EMAIL_FROM_NAME=Guade Study Buddy
   ```

   Do not paste the real API key into chat or commit it. When deployment is
   authorized later, supply the same values in Render's secret environment
   settings. The Blueprint has been prepared; nothing has been deployed.

## Verification

`npm run email:check` makes a read-only HTTPS request to verify credentials and
check that the configured sender is active. It sends no email.

After the user identifies a recipient they own and explicitly authorizes the
test, set `EMAIL_TEST_RECIPIENT` locally and run:

```sh
npm run email:check -- --send
```

This sends one delivery-check message and does not change any account/password.
A successful API acknowledgement means provider acceptance, not inbox arrival;
the recipient must check inbox/spam and confirm receipt. Only after this is
verified should an authorized password-reset request be checked end to end.

## Reset endpoint and links

`POST /api/users/forgot-password` takes `{ "email": "address@example.com" }`.
It generates a random, expiring reset token, stores its hash in MongoDB, and
calls the shared email service. Sending failure returns 503 and clears the
unusable reset state. Successful email submission keeps the existing generic
success response. Provider details, message bodies and secrets are not logged.

The email includes both text and HTML. Recipient/header injection and executable
reset URL schemes are rejected, and links are escaped in HTML. The email states
the one-hour lifetime and that unsolicited requests can be ignored.

`FRONTEND_URL` currently points to a future local frontend on port 3000. That
address does not provide a working reset screen yet. Delivery can be verified
independently, and the reset API already has live token/revocation coverage.
When Flutter is built, choose and implement the actual app/universal-link reset
flow, then update the link configuration and verify it on a device. Do not call
the complete user-facing password-reset flow finished until that check passes.

## Current status

On 2026-11-19 the user selected Brevo and verified the sender. The supplied API
key was saved only in ignored local `.env`. The real read-only HTTPS check
passed: Brevo accepted the credentials and confirmed the configured sender is
active. The user then authorized one delivery-check email to their own address.
The actual HTTPS send succeeded and Brevo acknowledged the message on
2026-11-19. The user subsequently confirmed receipt by sharing the delivered
message content. Its sender address was rewritten to a Brevo-managed domain
because the configured sender uses Gmail. Real inbox delivery is verified;
the password-reset email workflow remains a separate acceptance check. This check did
not change any password or account. The key shared in chat should be replaced
privately before production use.

References:

Additional acceptance check on 2026-11-19: after explicit authorization to send
one reset email without changing the password, the actual user router's
forgot-password endpoint ran on a temporary loopback HTTP server with actual
Atlas and Brevo. It returned 200. Read-only comparisons verified the password
hash and token version were unchanged; the reset hash and one-hour expiry were
present. Only this newly generated reset token was conditionally cleared after
verification, disabling the test email's link. No reset-password endpoint was
called. The user confirmed receipt of this specific reset email in Gmail.
Actual backend reset-email submission and inbox delivery are verified locally;
Flutter reset-link handling and deployed-environment checks remain deferred.

- [Render free-service limitations](https://render.com/docs/free)
- [Brevo free plan](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans)
- [Brevo sending API](https://developers.brevo.com/reference/send-transac-email)
- [Create a sender](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email)
- [Create API keys](https://help.brevo.com/hc/en-us/articles/209467485-Create-and-manage-your-API-keys)
- [Sender requirements](https://help.brevo.com/hc/en-us/articles/14925263522578-Comply-with-Gmail-Yahoo-and-Microsoft-s-requirements-for-email-senders)
