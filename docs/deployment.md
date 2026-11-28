# Docker, GitHub Actions and Render

This is the current deployment path for the backend. Older verification notes
describe earlier native Node rehearsals; the Render Blueprint now uses Docker.
Flutter is not needed to deploy or test the API. The first Render deployment is
a free-plan preview; public-launch reliability and Flutter integration remain
separate work.

## 1. Local checks

Docker Desktop must be running with Linux containers. In the repository:

```sh
npm ci
npm test -- --runInBand
npm run docker:build
npm run docker:check
```

The production image uses Node 22 on Debian, installs production dependencies
with the lockfile, includes OS CA certificates, and runs as the non-root `node`
user. Its command launches Node directly and uses Render's supplied `PORT`.
Its health check requests `/api/health`, which requires a connected database.
Temporary uploads go to the writable OS temporary directory; persistent files
remain in Tigris. No persistent filesystem is required on Render.

The Docker context allowlist includes only runtime source, server and package
files. `.env`, Git metadata, test artifacts and workstation dependencies are
excluded. The image contains neither deployment credentials nor Jest.

`docker:check` starts a unique disposable Docker network, MongoDB replica set
and application container using generated test credentials. It checks image
contents/non-root configuration, readiness, unauthenticated rejection,
registration, transactional group messaging and authenticated WebSockets. Its
containers/network are removed afterward. It never loads `.env` and does not
contact Atlas, Tigris, Brevo or Agora. The downloaded images remain cached.

### Workstation TLS interception

If your network uses a CA trusted by Windows but not standard Linux images,
export only the public trusted CA certificates into an ignored temporary PEM
file, then supply it as a BuildKit secret:

```sh
docker build --secret id=npm_ca,src=.tmp/docker-build-ca.pem -t guade-backend:local .
```

The optional secret is available only during dependency installation. It is
not copied into a layer or the final image. GitHub/Render normally build without
that workstation-specific secret. Never disable TLS verification to build.

## 2. Publish and check GitHub Actions

The workflow `.github/workflows/backend-ci.yml` runs on pushes to `main`, pull
requests and manual dispatch. Its official checkout/setup-node actions are
pinned to verified commit hashes. Permissions are read-only. No production
secrets or deployment hooks are needed in GitHub.

1. `Backend tests`: install dependencies, run all Jest suites with temporary
   MongoDB instances and audit production dependencies for high/critical issues.
2. `Docker build and smoke test`: after tests pass, build the runtime image and
   run the disposable container acceptance check.

After pushing, open the GitHub repository's **Actions → Backend CI**. Confirm
both jobs pass for the exact commit you intend to deploy. No image registry or
Docker Hub account is required: Render builds the same Dockerfile from Git.

## 3. Connect Render to GitHub

Sign into Render. Connect GitHub through **New → Web Service** and grant the
Render GitHub App access to `Rahelq/Guade-Study-Buddy-Backend`. If necessary,
complete GitHub sign-in and repository authorization yourself. Do not create a
second service accidentally while using the Blueprint path below.

## 4. Create the Render service

After CI is green, choose **New → Blueprint**, select the repository and `main`,
and let Render read `render.yaml`. Review:

- Type: web service; runtime: Docker; Dockerfile: `./Dockerfile`; context: `.`.
- Plan: Free for this preview. Review any billing prompt before proceeding.
- Auto-deploy: **After CI Checks Pass** (`checksPass`).
- Health check: `/api/health`.
- One instance; Socket.IO shares the Express HTTP server.

Do not enter native Node build/start commands: Docker handles those. The first
Blueprint creation may initiate its initial deployment; create it only after
the intended commit's CI has passed. Future pushes wait for checks.

## 5. Set deployment environment values privately

Render does not receive your local `.env`. Enter values directly in Render's
secret environment settings. The Blueprint prompts for:

| Setting | Source |
| --- | --- |
| `MONGO_URI` | Atlas database URI for the intended deployment database |
| `JWT_SECRET` | Strong random deployment secret; changing it invalidates existing JWTs |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Tigris key restricted to the private resources bucket |
| `BREVO_API_KEY` | Backend key with transactional sending and account read permissions |
| `EMAIL_FROM` | Verified sender |
| `GOOGLE_CLIENT_ID` | Existing server/web OAuth client ID |
| `AGORA_APP_ID`, `AGORA_APP_CERTIFICATE` | Active token-required Agora project |
| `FRONTEND_URL` | Intended frontend/reset-link destination and browser origin configuration |

The Blueprint already sets the non-secret endpoint, region, bucket name, limits,
email provider and sender name. Use replacements for secrets disclosed in chat;
store them only locally and in Render. No Gmail SMTP password is needed for
Brevo. Keep the Tigris bucket private. If Brevo has an API IP allowlist, authorize
the Render outbound ranges as appropriate.

`FRONTEND_URL=http://localhost:3000` is a development placeholder. It will not
provide a working reset screen for other users. Backend preview testing can
precede Flutter, but user-facing reset links require the eventual app/link flow.

## 6. Allow database access

In the Render service, open **Connect → Outbound** and copy its outbound IP
ranges. Add those ranges to the Atlas Network Access list. Use the intended
database account with the needed database permissions. Preserve TLS validation.
A missing allowlist entry can cause the initial health check to fail; after
adding it, retry the deployment. Avoid opening Atlas to every IP unnecessarily.
Review collection/text indexes before enabling resource search for real users.

## 7. Verify the actual deployment

Once Render reports the service live, use its public HTTPS `onrender.com` URL:

1. Confirm `/api/health` returns 200 and `database: connected`.
2. Confirm unauthenticated private endpoints return 401.
3. Run authorized acceptance checks against that URL for accounts, resources,
   private signed files, direct/group chat and session permissions.
4. Check cloud email and Agora integration with explicit test users/recipients;
   automated CI does not send emails or join real calls.
5. Confirm socket clients reconnect after restart; use secure public URLs.

Do not point the current temporary-server test commands at production by
guessing options. Some live runners deliberately create local servers. Review
their target options first and scope any cleanup to generated records.

## Status

Prepared on 2026-11-28. Local build, container smoke results and remote Actions
status are recorded as they are observed. Preparing these files alone does not
mean the application has been deployed.

References: [Docker on Render](https://render.com/docs/docker),
[deploy after CI](https://render.com/docs/deploys#integrating-with-ci),
[Blueprint specification](https://render.com/docs/blueprint-spec),
[outbound addresses](https://render.com/docs/outbound-ip-addresses).
