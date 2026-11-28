# Resources module: implementation, migration and deployment

## Findings and compatibility

The old endpoints allowed anonymous writes and deletion, accepted spoofed ownership, performed unrestricted updates, lacked pagination and file limits, and stored files on an ephemeral filesystem. Replacement could delete the original before database success. File paths were built from database strings. Authentication differed: normal login signs userId, Google login signs id. authMiddleware previously accepted a missing user and ignored the signout blacklist. Search lacked category labels and model text indexes were not explicitly consolidated.

The implementation follows the existing CommonJS Express/Mongoose MVC structure. It keeps /api/resources, every original collection route, and multipart fields fileUrl (documents) and videoFile (videos). It uses authMiddleware, also used by posts/profiles. Its req.user remains a Mongoose User and req.user.id remains available. Changes to that shared middleware: support normal/Google tokens, reject deleted users and revoked tokens, fail closed with 503 on authentication DB errors, and return 401 for invalid/expired tokens. userMiddleware now delegates to the same verifier and keeps a compatibility userId alias. See backend-verification.md for the whole-backend work.

**Frontend response change:** lists and search now return {data: [...], pagination: {page, limit, total}}; individual/create/update return {data: resource}. DELETE returns {message}. Error bodies use {message}. Responses omit legacy local paths, internal Tigris keys and cleanup state. Ownership comes only from the authenticated identity, never a body field. Every signed-in role can create/read; only the creator can modify/delete. There is no group filtering.

## Architecture and files

Express authenticates first, then validates IDs and ownership before parsing replacement uploads. Multer spools bounded files to the OS temporary directory, validates extension/MIME and content signatures, and cleans up after requests. AWS lib-storage reads a stream and uses multipart transfers with a 5 MiB part size and two-part concurrency (roughly 10 MiB payload buffers per upload, plus SDK overhead). Files never use uploads/ as permanent storage. MongoDB stores metadata, verified createdBy and a generated Tigris objectKey; Tigris stores bytes. Signed GET URLs are generated on demand and never stored in MongoDB.

Modified files:
- src/controllers/resourceController.js
- src/routes/resourceRoutes.js
- src/models/article.js, document.js, video.js
- src/middleware/authMiddleware.js
- server.js (resource-specific JSON parser error handling)
- package.json and package-lock.json
- .gitignore (allow safe .env.example)
- README.md (link to this guide)

New files:
- src/models/resourceFields.js
- src/middleware/resourceUpload.js
- src/services/storageService.js
- src/utils/resourceValidation.js
- scripts/resources-maintenance.js
- scripts/resources-storage-smoke.js
- scripts/resources-live-check.js
- tests/resources.test.js and tests/storageService.test.js
- jest.config.js
- .env.example
- docs/resources.md

Dependencies added: @aws-sdk/client-s3, @aws-sdk/s3-request-presigner, @aws-sdk/lib-storage. Express and Mongoose received same-major security patches (4.22.3 and 7.8.13). Multer upgraded from 1.x to current 2.x; the profile upload configuration uses supported memoryStorage/single APIs and is smoke-tested. Test dependencies: supertest and mongodb-memory-server. Use Node 22.19+ or another currently supported Node release satisfying installed package engine requirements.

## API reference

All paths below start with /api/resources and require Authorization: Bearer <token>.

| Method | Path | Request / response |
| --- | --- | --- |
| GET | /articles, /documents, /videos | page=1&limit=20; max limit 100; max page 10000 |
| POST | /articles | JSON title, content, optional subject and tags (array) |
| GET | /articles/:id | Single article |
| PUT | /articles/:id | Owner; any supported article fields |
| DELETE | /articles/:id | Owner |
| POST | /documents | multipart title, optional subject, fileUrl binary |
| POST | /videos | multipart title, optional subject and duration string, videoFile binary |
| GET | /documents/:id, /videos/:id | Metadata only |
| GET | /documents/:id/access | Metadata + url and expiresIn; attachment GET |
| GET | /videos/:id/access | Metadata + url and expiresIn; inline GET |
| PUT | /documents/:id | Owner; JSON metadata or multipart metadata/replacement fileUrl |
| PUT | /videos/:id | Owner; JSON metadata or multipart metadata/replacement videoFile |
| DELETE | /documents/:id, /videos/:id | Owner; retry same DELETE if cleanup fails |
| GET | /search?query=algebra | Global page across articles, documents, videos |

Title is required, nonblank and at most 200 characters. Article content is required, nonblank, at most 100000 characters. Subject max 200. Tags: up to 20 nonblank strings, max 50 characters each. Video duration max 100 characters and is always labeled durationVerified:false. Metadata requests ignore noneditable ownership/storage fields, and reject a request with no editable fields. Updates run Mongoose validation and update timestamps.

Documents: PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, TXT. Videos: MP4, WebM. The extension and exact standard MIME type must agree. Magic header checks reject obvious mismatches; OOXML additionally requires expected ZIP central-directory entries. TXT must begin with valid UTF-8 without NUL. These checks are not antivirus scanning or full media/document decoding. Some nonstandard encodings, unusual ZIP layouts and mislabeled clients may require conversion before upload.

Search uses one compound MongoDB text index per collection, subject/title plus article content/tags. Native MongoDB text search uses language stemming, not substring search. Ordering is category (articles, documents, videos), then newest and _id within category. One global pagination window, no signed URLs. Empty results return data:[] and total:0. A concurrent write can change totals between pages.

Status codes: 400 validation/ID/multipart errors; 401 missing/invalid/expired/revoked token; 403 nonowner or legacy unverified owner; 404 missing/hidden resource; 409 stale concurrent edit, pending deletion or file migration needed; 413 oversized file; 415 unsupported/mismatched content; 500 database/unexpected failure; 502 Tigris failure; 503 unconfigured storage/authentication DB unavailable. Responses never include raw DB/provider errors.

Replacement sequence: new unique object uploaded, optimistic-concurrency database save changes active key and records old key, then old key deleted. DB save failure attempts deletion of the newly uploaded object only after confirming MongoDB does not reference that key. An acknowledged-state check that fails or finds a committed key returns 503 with outcomeUnknown:true and preserves bytes; reload before retrying. Cleanup failure returns 502 with committed:true and cleanupPending:true; the new file is already active. Retry a metadata PUT to run pending cleanup (and its metadata change). Do not blindly resend a replacement file.

Deletion sequence: save deletionPending and pending keys first, making resource invisible to readers/search; delete objects; then remove DB tombstone. Storage/DB failure returns error and owner can retry the same DELETE. This avoids a visible DB record referencing a deleted file. Do not delete tombstones manually. Database and Tigris cannot share a transaction.

## Environment and local commands

For a new installation only, copy .env.example to .env and set actual values locally. Do not overwrite an existing configured .env. .env remains ignored. No credentials belong in git or chat.

| Variable | Meaning / default |
| --- | --- |
| PORT | Set 5050 locally; server's existing fallback remains 5000 |
| MONGODB_URI | Atlas connection URI; existing MONGO_URI takes precedence if both set |
| JWT_SECRET | Existing long random signing secret |
| AWS_REGION | auto |
| AWS_ENDPOINT_URL_S3 | Tigris S3 endpoint; default https://t3.storage.dev |
| AWS_ACCESS_KEY_ID | Bucket-scoped Tigris S3 access key |
| AWS_SECRET_ACCESS_KEY | Corresponding secret |
| TIGRIS_BUCKET_NAME | Private bucket |
| STORAGE_SIGNED_URL_TTL_SECONDS | Default 900; integer 1 to 3600 |
| RESOURCE_DOCUMENT_MAX_BYTES | Default 20971520 (20 MiB) |
| RESOURCE_VIDEO_MAX_BYTES | Default 209715200 (200 MiB) |

Keep the existing unrelated module environment variables, including GOOGLE_CLIENT_ID, EMAIL_USER, EMAIL_PASS, FRONTEND_URL and Agora variables if those features are used. This example does not replace their configuration.

PowerShell (npm.cmd avoids execution-policy restrictions):

~~~powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd ci
npm.cmd test -- --runInBand
npm.cmd run resources:inspect
# After reviewing indexes/backing up, on the intended database:
node --use-system-ca scripts/resources-maintenance.js --indexes
npm.cmd run dev
~~~

Tests use an isolated temporary MongoDB, not your .env Atlas URI. The first test run downloads a MongoDB binary and needs network access. If your trusted enterprise CA is in the Windows store, Node 22 supports $env:NODE_OPTIONS='--use-system-ca'; keep TLS verification enabled. Alternatively configure MONGOMS_SYSTEM_BINARY to an approved compatible local mongod executable.

## Safe migration and index procedure

**Earlier Atlas attempts failed because of the local Node certificate store. Atlas connectivity is now confirmed with --use-system-ca; the three empty resource collections had their exact legacy title_text indexes upgraded to the declared compound indexes. Existing user data was preserved.** Inspect in the target environment before deployment.

1. Back up the three resource collections, their indexes and any recoverable old uploads. Run npm.cmd run resources:inspect for read-only counts of missing owners/keys and actual index definitions.
2. createdBy is additive. Legacy author/uploadedBy/fileUrl/videoUrl/uploadDate fields are retained; existing data is not silently removed. New resources require verified ObjectId User references. Never infer verified ownership just because old text looks like an ObjectId: old clients could forge it.
3. Independently review historical evidence of ownership. For confirmed entries prepare a private JSON array such as [{"category":"articles","id":"<24-hex resource id>","createdBy":"<24-hex user id>"}]. Run npm.cmd run resources:inspect --owners <private-map.json>. It validates all mapping shapes/users before writes, only sets missing createdBy, and preserves old fields. Back up and store the private map outside git. This is an explicit administrative migration, never an HTTP claiming endpoint. Entries without sufficient evidence remain read-only to students.
4. For documents/videos with confirmed ownership, recover any local files and use authenticated owner PUT with the original multipart file field to replace them. This creates Tigris metadata under a generated key and preserves legacy attribution/path fields without serving or deleting arbitrary local paths. Legacy rows without objectKey return 409 for access. Metadata-only changes/deletion may fail schema validation until required file metadata is migrated. Missing historical files cannot be recovered by code.
5. Inspect text indexes. Models use autoIndex:false so the server does not silently rebuild indexes. node scripts/resources-maintenance.js --indexes uses createIndexes only; it never drops any indexes. Existing equivalent text indexes may be reused. A conflicting text index must be reviewed explicitly: save its exact specification, pause resource search in a maintenance window, drop only that named conflicting text index in mongosh, then rerun --indexes. Preserve _id and all useful non-text indexes. Do not use dropIndexes or syncIndexes.
6. Verify counts and sample resources after migration; keep backups until verification is complete. New createdBy indexes improve owner lookup.

## Tigris setup

The backend now uses Tigris S3-compatible object storage. Cloudflare/R2 configuration is no longer used. The existing AWS SDK dependencies support Tigris directly.

1. Use your private bucket (configured locally as guade-resources).
2. In the Tigris dashboard, grant the backend access key ReadWrite for that bucket. A key can list bucket names without permission to upload objects; a successful ListBuckets request does not prove write access. Do not make the bucket public to fix an authorization failure.
3. Store AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_ENDPOINT_URL_S3=https://t3.storage.dev, AWS_REGION=auto and TIGRIS_BUCKET_NAME in the ignored local .env and separately in Render.
4. STORAGE_SIGNED_URL_TTL_SECONDS defaults to 900. Optional native Tigris aliases are TIGRIS_STORAGE_ACCESS_KEY_ID, TIGRIS_STORAGE_SECRET_ACCESS_KEY, TIGRIS_STORAGE_ENDPOINT and TIGRIS_STORAGE_BUCKET. AWS variables take precedence.
5. The IAM endpoint is for key/policy administration, not file uploads. It is not required by the backend.
6. If browser JavaScript fetches signed links, configure bucket CORS for the exact frontend origin, GET/HEAD and required range headers. Keep unsigned object access denied.
7. Rotate credentials that were pasted into chat. Do not put keys or signed URLs in logs, source files or public pages.

See the official [Tigris AWS JavaScript SDK guide](https://www.tigrisdata.com/docs/sdks/s3/aws-js-sdk/) and [access key permission guide](https://www.tigrisdata.com/docs/iam/manage-access-key/).

## Live Tigris smoke check

After configuring local Tigris variables, run npm.cmd run resources:test-storage. It creates its own generated document/video test keys, signs and downloads them, compares bytes, checks unsigned GET is denied, and deletes only those objects. It does not use Atlas or prove media playback. This command passed against guade-resources with the replacement key: document/video upload, signed GET byte comparison, unsigned-access denial and deletion of test objects.

## Manual Postman acceptance checks (two test accounts)

Use a dedicated test database/bucket or resources you create yourself. Set baseUrl=http://localhost:5050/api/resources. Obtain tokens A and B using the existing login endpoint. Add collection-level Bearer auth. Never modify unrelated users or resources.

1. Auth: GET /articles without token, invalid token, expired token -> 401; valid A/B -> 200. Sign out a disposable token -> 401 on reuse. Existing deleted user tokens -> 401.
2. Article: A POST JSON {"title":"Algebra test","content":"Matrices and linear algebra","subject":"Math","tags":["matrix"]} -> 201; save id. B GET list/single -> 200. B PUT and DELETE -> 403. A PUT title -> 200 and updatedAt changes. Search query=matrix -> category articles. A DELETE -> 200, next GET -> 404.
3. Document: A POST form-data title and fileUrl (type File, real PDF) -> 201. GET list/single as B -> 200. B GET /documents/:id/access -> 200; GET returned url without API token -> file bytes with attachment disposition. Unsigned Tigris URL -> denied. After configured TTL, reuse old signed URL -> denied; obtain new URL -> works.
4. Document validation: unsupported EXE, PDF extension with incorrect MIME, renamed non-PDF -> 415; wrong field -> 400; missing file -> 400; real file larger than configured limit -> 413. Check no DB record or permanent object is created for rejected input.
5. Document lifecycle: A PUT JSON title/subject -> 200. B replacement -> 403. A PUT multipart fileUrl replacement -> 200; new access link downloads new bytes; old Tigris object removed. B DELETE -> 403; A DELETE -> 200 and object gone.
6. Video: repeat upload/access/metadata/replacement/delete/ownership cases using videoFile and genuine MP4/WebM. Video URL is inline; verify browser playback and range seeking. Optional duration is a string and durationVerified:false. Repeat invalid format and oversized checks.
7. Search: create one resource of each category containing a unique word. GET /search?query=<word>&limit=1&page=1,2,3 -> distinct category rows, total 3. Missing/blank/object query -> 400. No match -> data:[], total:0. Check no URL/objectKey in output. Repeat list pagination.
8. IDs and errors: malformed id -> 400; valid nonexistent id -> 404; empty title/incorrect tags -> 400. Send forged createdBy/uploadedBy/author/objectKey; ownership and storage fields must not change.
9. In a disposable environment, interrupt Tigris credentials/availability to test upload/access failure -> 502 (missing config -> 503). Restore credentials. Induce old-key deletion failure during replacement -> 502 committed:true cleanupPending:true, replacement remains accessible; retry owner metadata PUT after recovery. Induce deletion failure -> error and hidden tombstone; retry owner DELETE after recovery.
10. Record results, remove only your test resources, and verify temporary files are cleaned up. Automated provider mocks do not replace real Tigris acceptance checks.

## Automated verification

Run npm.cmd test -- --runInBand. The HTTP suite uses two real Mongoose User documents in isolated MongoDB and real JWT verification. It exercises CRUD, authorization, MongoDB text indexes/search, validation, pagination, rollback/tombstones and error responses; Tigris network calls are mocked. The storage suite uses the real AWS signer with test-only credentials and mocks provider operations to verify keys, bounded streaming configuration and safe errors.

These tests do not certify live Atlas connectivity, Tigris credentials, cloud deletion, actual signed URL downloads/expiry or Render networking. Latest automated run: **63 tests passed in 2 suites** (isolated MongoDB, including post/profile image compatibility and lost DB acknowledgements). Complete the manual acceptance checks in the target environment before calling deployment verified.

## Render and Atlas

Current deployment instructions: [Docker, CI and Render](deployment.md).
The notes below include historical native Node rehearsals. The current
Blueprint uses the production Dockerfile and deploys after GitHub checks pass.

1. Use a supported Node release (22.19+). Production build: npm ci --omit=dev; start: npm start. Omitting development packages avoids downloading a test MongoDB binary during deployment. Run the full test suite in development/CI before deployment. Configure environment variables in Render's dashboard separately from local .env. Render supplies PORT; keep server binding as existing.
2. Set Atlas URI, JWT secret and all Tigris settings. Retain existing module settings. Do not upload .env or put secrets in build commands.
3. Create a least-privilege Atlas database user, configure the Atlas network access list for the deployment's outbound addresses, and verify TLS connectivity from Render. Run the read-only maintenance command there, review/migrate records and prepare text indexes before enabling Resources traffic.
4. Keep Tigris private. No persistent Render disk/uploads directory is required; allow adequate temporary disk for simultaneous bounded uploads. Decide whether the 200 MiB video limit and concurrent traffic fit your instance and request timeouts. Adjust limits downward initially if needed.
5. Run the Postman acceptance checklist against the Render URL, including signed GET download and video seeking. Inspect sanitized errors and pending cleanup behavior.
6. Do not claim production readiness until these live checks pass. The server now connects to MongoDB before listening and exits on initial connection failure. GET /api/health returns 200 only when the shared MongoDB connection is active (503 when disconnected). Startup/dev/maintenance scripts enable the OS trusted certificate store without disabling TLS verification.

## Remaining limits and recommendations

- Real Atlas/auth/article and Tigris file acceptance checks passed locally. Render deployment, complete media playback and signed-URL expiry timing remain separate acceptance checks.
- Add per-user upload quotas/rate limits and malware scanning before opening uploads broadly. File signatures do not prove files are safe; Office/PDF can contain active content. Render temporary storage/concurrency must be capacity-planned.
- If a process crashes after Tigris upload but before MongoDB save, an orphan can remain. Failed rollback cleanup logs only the generated object key for administrator reconciliation. Schedule a bucket/DB reconciliation job with a grace period; never delete arbitrary bucket objects solely because a single query failed. Durable pending cleanup is retried by owner PUT/DELETE; a background retry worker is recommended.
- Consider direct-to-private-Tigris multipart uploads for substantially larger videos; that requires a separately validated finalize flow and frontend changes. Current bounded server upload preserves the existing frontend fields.
- Legacy owners cannot be automatically trusted or missing local files recovered. Complete the reviewed migration first.
- Authentication has now been consolidated: userMiddleware delegates to authMiddleware, including blacklist/deleted-user checks. See backend-verification.md.
- Review the dependency audit separately; avoid npm audit fix --force across this project. Shared Multer's profile upload route retains its API, but the Resources restrictions do not add file validation to unrelated profile uploads.


## Current live verification

On 13 November 2026, the replacement backend key resolved the original Tigris HTTP 403 upload error. Credentials are stored only in the ignored .env; no key values are included in this guide.

The real storage smoke check passed for both documents and videos: upload to guade-resources, signed GET with byte-for-byte comparison, unsigned access denial, and cleanup of the generated test objects.

The full unmocked API acceptance check passed with configured Atlas and Tigris: two real registrations/logins, article CRUD/search, cross-user edit/delete/replacement denial, document/video upload, metadata update, signed/private download, byte comparison, file replacement, resource search and deletion. The script removed its temporary accounts and resources. The running backend on port 5050 restarted to load the replacement credentials and /api/health returned 200 with database:connected. The full unmocked acceptance suite also passed against that actual running server using RESOURCE_LIVE_BASE_URL=http://localhost:5050, including both file categories; its test accounts/resources were cleaned up.

Run npm.cmd run resources:test-live to use a temporary local HTTP server with the real database/storage. To test the existing local backend instead, use:

~~~powershell
$env:RESOURCE_LIVE_BASE_URL='http://localhost:5050'
npm.cmd run resources:test-live
Remove-Item Env:RESOURCE_LIVE_BASE_URL
~~~

The optional live target accepts only a local HTTP origin. The target must use the same configured Atlas database so scoped cleanup can verify its test accounts/resources. -- --articles-only tests the live database/auth/article path without storage. Failed resource cleanup retains its test account and prints the exact resource IDs for recovery.

The isolated regression suite passes 63 tests. Media fixtures verify actual byte transport and access control, not full video decoding/playback. Browser playback, signed URL expiry timing and Render deployment still need their specific live acceptance checks. Rotate/revoke keys pasted into chat; replace local/Render environment values with the rotated credentials.

## Playback, expiry and first Render deployment

A genuine MDN MP4 (not the small header fixture used for basic transport checks) was uploaded through the authenticated Resources API. Tigris returned HTTP 206 and the correct bytes for a range request. A real signed URL configured for 10 seconds worked initially, then returned HTTP 403 after expiry; a freshly requested signed URL worked. The production 900-second default was not shortened.

Browser decoder/playback confirmation remains pending: the Windows Computer Use helper stopped because it could not determine Chrome's current URL with sufficient confidence to enforce its policy. No playback pass is claimed. The media-check runner provides a local page to run decoded-frame and seeking checks manually:

~~~powershell
npm.cmd run resources:test-media
# Open the printed localhost verification URL and click Run playback and seeking check.
# Complete it within four minutes; the runner then cleans up its test account/video.
# Automated expiry/range verification without opening a browser:
npm.cmd run resources:test-media -- --expiry-only
~~~

The sample is fetched from https://developer.mozilla.org/shared-assets/videos/flower.mp4 unless RESOURCE_TEST_VIDEO_PATH names a local test file. Signed URLs, JWTs and access keys are not printed. Ctrl+C requests scoped test cleanup.

Render has not been created for this project yet. render.yaml prepares a free Node web service, npm ci --omit=dev, npm start and /api/health readiness checks. Its YAML syntax, required fields and secret placeholders were checked locally. Actual Render build/networking cannot be verified before a service exists.

1. Review and push the local code changes, including render.yaml, to the GitHub repository you intend to deploy. Render cannot deploy uncommitted local files. Do not add .env or .tmp.
2. Sign into https://dashboard.render.com and select New ? Blueprint; connect that GitHub repository and branch. Review the proposed free web service.
3. Supply the existing MONGO_URI and JWT_SECRET, plus an unshared bucket-scoped Tigris AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY. The bucket, endpoint, region, limits and default TTL are already specified in render.yaml. Do not paste secret values in chat.
4. Keep the Free compute plan for this test deployment. Render provides PORT. Review its current free-service limits: https://render.com/docs/free (sleep after inactivity, usage caps, no persistent disk).
5. Add any existing Google/Agora/frontend/email environment variables needed by the other modules separately. Free Render services block SMTP ports, so the existing Gmail SMTP reset-email feature requires a separate HTTP-email integration or compatible hosting; this does not affect the Resources API.
6. Create the service and send only its public onrender.com URL. Check /api/health for HTTP 200 and database:connected, then run the API acceptance checks on that deployment. No Render service has been created or deployment claimed by this session.

Key rotation means revoking keys whose secrets were shared in chat and replacing them with a fresh ReadWrite key restricted to guade-resources. Generate/store the final secret directly in the ignored .env and Render dashboard; do not paste it here. Test the new key before revoking the old one to avoid an outage.

## Production install rehearsal

The Render build command npm ci --omit=dev completed successfully in an isolated copy of the runtime files. No .env file was copied; production environment values were supplied in memory to a short-lived local process. That process is checked for Atlas-backed /api/health readiness and HTTP 401 on unauthenticated resource reads. The development server is left running. The production dependency audit reported 16 findings (1 low, 6 moderate, 9 high); these existing package risks need separate review before a public production launch. This local rehearsal does not claim a Render deploy.


The later whole-backend verification and current integration status are recorded in [backend-verification.md](backend-verification.md). Profile picture uploads now use private Tigris storage; the previous placeholder route was replaced.
