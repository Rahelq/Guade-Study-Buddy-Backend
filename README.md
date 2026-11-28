# Guade Study Buddy Backend

Node.js/Express backend for the Guade Android study app. It provides accounts,
profiles, study sessions, buddy groups, private resources, posts, direct/group
text chat and authorized Agora call tokens. The Flutter app is a separate project.

## Current API reference

Open the [deployed API reference](https://guade-study-buddy-backend.onrender.com/)
for all implemented HTTP endpoints, access rules, request examples, response
shapes, Socket.IO events, upload limits and integration notes. The page includes
an endpoint filter. Health: [GET /api/health](https://guade-study-buddy-backend.onrender.com/api/health).

The server and documentation share their mount prefixes in
src/routes/apiRoutes.js. Endpoint explanations live in src/docs/apiReference.js;
tests fail if a registered route lacks documentation or an obsolete route is
advertised. Update both a route and its contract documentation together.

## Stack and behavior

- Node.js 22 (minimum 22.19), Express, MongoDB Atlas/Mongoose and JWT.
- Google ID-token verification and explicit authenticated Google account linking.
- Tigris private S3-compatible file storage; temporary signed access URLs.
- Brevo HTTPS password-reset emails; no SMTP required for Render.
- Socket.IO authenticated direct/group text messaging and MongoDB history.
- BuddyGroup creation, membership, user/link invitations and join approvals.
- Agora account-bound tokens for authorized active study-session participants.
- Docker runtime and GitHub Actions tests/container checks before Render deploys.

MongoDB transactions require Atlas or a replica set. Group chat uses BuddyGroup
membership; merely creating a GroupSession does not create/join a BuddyGroup.
Push notifications, typing/read receipts, chat attachments, automatic recurring
sessions and the Flutter reset-link screen are not implemented yet.

## Local setup

1. Install a compatible Node release and dependencies with npm ci.
2. For a new checkout, copy .env.example to .env. Preserve any existing .env.
3. Set your database, JWT, storage and integration values privately.
4. Start development with npm run dev or production with npm start.

The server reads PORT (use 5050 locally; fallback 5000). MONGO_URI takes
precedence over the supported MONGODB_URI alias. Never commit .env or paste
credentials into chat. The example contains placeholders only.

Core configuration: MONGO_URI, JWT_SECRET, AWS_ENDPOINT_URL_S3, AWS_REGION,
AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, TIGRIS_BUCKET_NAME, GOOGLE_CLIENT_ID,
EMAIL_PROVIDER=brevo, BREVO_API_KEY, EMAIL_FROM, EMAIL_FROM_NAME, AGORA_APP_ID,
AGORA_APP_CERTIFICATE and FRONTEND_URL. See the deployment guide for details.
FRONTEND_URL controls browser origins and the reset-link destination; localhost
is a development placeholder, not a working reset screen for deployed users.

## Checks

~~~sh
npm test -- --runInBand
npm run docker:build
npm run docker:check
~~~

The Jest suite uses temporary MongoDB instances and real HTTP/Socket.IO clients.
Specific provider behavior is mocked where appropriate; it does not certify
live cloud integrations. Docker checks use disposable test containers and
credentials, never the real Atlas database or local .env. Windows users may use
npm.cmd when PowerShell blocks npm.ps1.

Separate live-provider commands include resources:test-storage,
resources:test-live, resources:test-media, backend:test-live, chat:test-live,
agora:check, agora:test-call, google:test-live and email:check. Read the guides
before running them: they may create scoped fixture data. The email check is
read-only by default; --send requires an explicitly authorized recipient.

## Deployment and module guides

- [Docker, GitHub Actions and Render](docs/deployment.md)
- [Resources, private uploads and migration](docs/resources.md)
- [Backend verification history and remaining integration checks](docs/backend-verification.md)
- [Google backend sign-in](docs/google-signin.md)
- [Email setup and verification](docs/email-delivery.md)
- [Group-chat API and membership flow](docs/group-chat.md)

Render uses render.yaml and the Dockerfile. Deployment secrets are entered
separately in Render. GitHub Actions checks must pass before automatic deploys.
The public health endpoint checks database readiness; external providers and
mobile UI flows require their own acceptance checks.
