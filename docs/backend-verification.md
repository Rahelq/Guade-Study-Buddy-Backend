# Whole-backend verification and integration notes

No branch, commit, push or deployment was performed. A separate branch is optional: it provides a review point before merging; Render can deploy a chosen repository branch.

## What the collections actually represent

| Collection | Purpose in this code |
| --- | --- |
| users | Accounts, profile metadata, saved post IDs and token version |
| blacklists | Revoked login tokens, automatically expired by a TTL index |
| buddygroups | Public/private groups, members, invitation tokens and pending group requests |
| studysessions | Session plans, type-specific metadata, capacity and a compatibility interest projection |
| interests | Students' requests to join study sessions, their status and notifications |
| messages | Direct messages between authenticated accounts |
| posts | Feed posts, likes, comments and share counts |
| articles, documents, videos | Shared educational resources; files are private Tigris objects |

The Interest model is a session-join request, not the list of academic subjects in a profile. Profile interests/subjects live on User. BuddyRequest is an unused model; the current routes use Interest and BuddyGroup.pendingRequests.

## Problems found and fixed

- Buddy routes were anonymous and accepted client-selected creators/member IDs. Group joins now use the authenticated identity; invitation and approval actions check the creator. Private group members and invitations are protected.
- /api/buddies/requests was shadowed by /:userId. Specific routes now precede that dynamic route.
- userMiddleware and authMiddleware disagreed on identity shape, invalid-token statuses, blacklist errors and deleted users. Both now use one verification implementation, retaining req.user.id, req.user._id and a compatibility req.user.userId alias.
- Interest approval had no creator check, counted repeated approvals repeatedly, and could persist the invalid session status full. MongoDB transactions now keep the Interest record, StudySession interest projection, capacity and status notifications consistent. Fullness is isFull; session status stays active/completed/cancelled.
- Both session-interest endpoint families now call the same service. Cancellation frees accepted capacity; repeated approval does not count twice; concurrent approvals cannot exceed capacity.
- Session updates now whitelist fields and validate partial updates. Client values cannot transfer ownership or set accepted users/counts. Topics and group details enforce ownership. Base, GroupSession, OneOnOneSession and QuickSession data are validated and persisted.
- Optional StudySession.group links a session to an actual BuddyGroup. Private group sessions require membership and are excluded from outsider lists/search. Legacy group endpoints still accept a session ID when no BuddyGroup matches.
- Session search used different filters for rows/counts, ignored filters, and referenced an undefined mongoose variable for available spots. Rows and counts now use one validated query; available spots compares the two fields with $expr. Location is now a supported optional field.
- Session deletion hides/cancels the row using deletedAt and preserves notification history. Notifications tolerate missing legacy session references.
- Saved posts used a missing User.savedPosts field. Save/unsave now persists; deleting a post removes its saved references. Likes, comments and shares validate targets and permissions.
- Chat history read a missing identity property. Socket connections accepted arbitrary senders/rooms without authentication. HTTP history and socket messages now use the same authenticated identity; messages are saved with a server-selected sender and delivered only to participants' user rooms.
- Logout disconnects sockets for the revoked token immediately. Resetting a password increments tokenVersion, rejects old HTTP tokens and disconnects that account's sockets. Socket connections also close at JWT expiry.
- Profile images only produced a fake URL before. Uploads now validate actual image types/signatures, use private Tigris storage and support replacement/removal. Internal object keys are not returned.
- Google-created accounts lacked a required username. Verified payload handling now creates a unique username and rejects unverified email identities. Actual Google sign-in is still blocked by the empty client ID.
- Agora used parseInt on a MongoDB ObjectId, producing an unsuitable UID. Tokens now use the authenticated account string and are restricted to session creators/accepted participants.
- Reset emails previously returned success after the mail utility swallowed delivery errors. Failures now return 503 and clear the unusable reset token. New reset tokens are hashed in MongoDB, are single-use, and revoke prior login tokens. Existing raw reset tokens remain accepted during transition.
- Password and other request values are validated before hashing/querying. Validation errors no longer echo submitted passwords. Reset-token paths are excluded from request logging.
- Runtime dependency patches were applied; deprecated npm crypto/path packages were removed because Node provides those built-ins.

## Tests and commands

Final verification passed on 13 November 2026. Tests are repeatable:

~~~powershell
npm.cmd test -- --runInBand
# Running backend, real Atlas/Tigris, three temporary accounts:
npm.cmd run backend:test-live
# Same real providers, separate local HTTP/socket test server:
npm.cmd run backend:test-live -- --isolated-server
# Existing resource acceptance against the running server:
$env:RESOURCE_LIVE_BASE_URL='http://localhost:5050'
npm.cmd run resources:test-live
Remove-Item Env:RESOURCE_LIVE_BASE_URL
npm.cmd audit --omit=dev
~~~

backend:test-live covers 19 connected workflows including actual WebSocket delivery, private history, concurrent capacity, profile-image byte comparisons and reset-token revocation. Its temporary usernames/resources use a unique backendcheck marker. Cleanup deletes only the IDs created by that run, plus their linked messages/interests/blacklist records. Cleanup failures report IDs for recovery. Do not edit JavaScript/package files during the running-server test because nodemon can restart it; use --isolated-server while developing.

The Jest backend suite uses a real temporary MongoDB replica set and real HTTP/socket clients. It does not mock those interactions. Google payload handling and mail-delivery failure have separate provider-mocked tests: those are not proof of live Google login or inbox delivery. Live Atlas/Tigris acceptance is a separate command.

No test emails were sent. No existing personal account, message or post was edited or removed.

## Environment audit

Names are shown; secrets are not printed.

| Setting | Inspected state |
| --- | --- |
| PORT | Configured, backend listens on 5050 |
| MONGO_URI | Actual Atlas connection, ping and collection/index inspection passed |
| JWT_SECRET | Configured, at least 32 characters; value preserved |
| FRONTEND_URL | A valid HTTP(S) URL; value preserved |
| AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / TIGRIS_BUCKET_NAME | Configured; real private uploads, downloads and deletion passed |
| GOOGLE_CLIENT_ID | Configured; real Google sign-in and application JWT authentication passed locally on 2026-11-19; Android integration deferred |
| AGORA_APP_ID / AGORA_APP_CERTIFICATE | Configured locally; actual Atlas/HTTP token issuance passed on 2026-11-19; Agora client join/media still unverified |
| EMAIL_USER / EMAIL_PASS | Configured; Gmail SMTP certificate verification failed before delivery |
| RESOURCE_PROFILE_MAX_BYTES | Optional, 5 MiB default; added to .env.example and render.yaml |

Email app-password display spaces are stripped for Gmail. Certificate validation remains enabled. Supplying a correct password does not fix a TLS trust-chain failure.

The JWT secret and existing external credentials were not rotated during module testing. Keys/passwords shared in chat should be replaced with values stored only in the ignored .env and deployment secret settings.

## Client/API changes to integrate

All paths below are relative to the existing /api mounts. Original routes remain unless noted.

### Identity, privacy and errors

- Send Authorization: Bearer <token> for buddies, sessions, interests, profile, chat and resources.
- Post list/single reads retain their original public behavior; post writes require authentication.
- Old userId parameters on self-only endpoints may be omitted; a supplied ID must match the authenticated account. A target userId for group/interest approval is intentionally the student being approved, not the requester.
- Common errors use safe error/message fields; Resources keeps its message format. Validation/IDs: 400; missing/invalid/revoked JWT: 401; permission: 403; missing record: 404; duplicate/capacity: 409; unavailable integration: 503.
- Session search/list responses retain sessions (or results for text search), totalPages and currentPage, now with accurate totalResults. Arrays in posts/buddies/chat are bounded with page/limit. Max limit is 100.

### Buddy groups and sessions

- New PUT/DELETE /api/buddies/groups/:groupId are creator-only. Delete associated active/nondeleted sessions before deleting a group.
- POST group/join/request use the logged-in identity and ignore/deny forged ownership values.
- POST /api/sessions accepts existing required title, description, subject, courseCode, dateTime and duration, plus optional group, location, maxParticipants, tags, topics, groupDetails and studyMaterials.
- sessionType accepts GroupSession, OneOnOneSession or QuickSession; omit it for a base StudySession. Group sessions require groupName/groupSize; quick sessions require topicFocus/studyType. Capacity for one-on-one sessions is 2.
- Group fields include studyFormat, prerequisites, materials, agenda and recurring metadata. One-on-one preferences and quick-session urgency are retained. Recurring metadata does not generate calendar occurrences automatically; no scheduling worker exists.
- Client-owned fields such as creator/currentParticipants/interestedUsers are never accepted as authority.
- Existing /sessions/:sessionId/topics, /sessions/:sessionId/group-details and /sessions/:sessionId/agora-token paths remain under /api/sessions. The repeated sessions path segment is retained for compatibility.
- Both /api/sessions/:id/interest and /api/interests/:id use one transactional workflow.
- DELETE session is a logical cancellation: subsequent normal GET/list/search hide it, while notification history remains readable.

### Profile pictures

- PUT /api/profile accepts JSON metadata or a multipart image using the existing profilePic field.
- Supported image formats: PNG, JPEG, WebP; maximum 5 MiB by default. SVG and mismatched extensions/MIME/signatures are rejected.
- GET /api/profile returns the authenticated profile and a fresh signed picture URL when present.
- GET /api/profile/:userId/picture returns {url, expiresIn} for an authenticated viewer.
- GET/PUT current-profile responses contain a usable temporary profilePic URL and profilePictureAccessPath. Other user metadata may carry the stable access path: fetch it with Authorization, then use the returned url as the image source. Refresh signed URLs after expiry. No temporary URLs are stored in MongoDB.
- PUT JSON {profilePic:null} removes the picture. Legacy placeholder image URLs cannot recover files that were never stored; reupload those pictures.

### Chat

~~~javascript
const socket = io(backendUrl, { auth: { token: loginToken } });
socket.on('message', message => { /* Render as text */ });
socket.emit('sendMessage', {
  recipientId: otherStudentId,
  message: 'Hello'
}, acknowledgement => { /* Check acknowledgement.ok */ });
~~~

No joinRoom is required to receive your own direct messages: the server assigns a private user room. Legacy room_between_<id>_<id> joins work only for a participant. Arbitrary rooms are rejected. The sender field in old payloads is ignored.

GET /api/chat/messages?recipientId=<id>&page=1&limit=20 returns a bounded chronological slice of the most recent conversation. POST /api/chat/messages is an authenticated HTTP fallback and also broadcasts to connected participants. Existing socket connections must send a token; the old anonymous example was replaced in socketClientTest.js. That manual helper never sends a message unless SOCKET_TEST_MESSAGE is explicitly set.

### Google and Agora

Real Google authentication needs a Google Cloud OAuth client ID and an actual user-authorized ID token from the frontend. Provider-payload unit tests are not an external login test.

Update 2026-11-19: Backend-first Google integration now stores the permanent Google subject with a unique sparse index and supports explicit authenticated account linking. The server client ID is configured locally. All 67 tests passed. The user completed a real Google login through the loopback helper and reported its PASS: Google verification, Atlas account persistence and application JWT authentication succeeded. A follow-up read-only Atlas check confirmed a linked account and the unique sparse subject index. Flutter and deployed-environment testing remain deferred. See [Google backend setup and live check](google-signin.md) for the API and test without Flutter.

On 2026-11-19 the server/web OAuth client ID was saved in the ignored local `.env`; dotenv loading and the Google verification module loaded successfully. The client secret is not required for the current ID-token verification flow and was not saved. Flutter for Android is deferred until the backend is finished. The local browser check described above can verify a real Google login now. Later, register the Flutter project's exact Android application ID and signing SHA-1 in the same Google Cloud project and use the web client ID as Flutter's `serverClientId`.

Real Agora calls need the application ID/certificate and two authorized clients. The token response includes token, appId, channelName, userAccount/uid and expiresIn. Join the Agora channel using the returned string userAccount, not a numeric parse of the MongoDB ID. Merely generating an RTC token is not proof that audio/video connected.

Update 2026-11-19: The user created an active Guade Study Buddy Agora project with the primary certificate enabled and token authentication required. Credentials were stored only in ignored local `.env`; both passed the 32-hex format check. `npm run agora:check` passed against actual Atlas with real loopback HTTP requests through the session router and shared authentication middleware. Creator and accepted member received account-bound tokens; anonymous users (401), strangers (403), and inactive sessions (409) were denied. Responses had no-store headers, correct channel/account metadata and one-hour expiry metadata, without certificate disclosure. Only the generated test accounts/session were removed. This is local signing and endpoint verification, not remote credential acceptance or audio/video verification. The certificate shared in chat should be replaced privately before production. Render secret placeholders are prepared; nothing was deployed.

## Email and Render

Update 2026-11-19: The user selected Brevo's HTTPS API. Backend support and a read-only sender check plus an explicit-send test command are prepared. The local provider is set to Brevo; a verified sender, private API key and authorized delivery test are still pending. No email has been sent. See [email delivery setup](email-delivery.md). The reset link destination remains the future local frontend; actual Flutter reset-link integration is deferred.

Later on 2026-11-19, the actual Brevo credentials and active sender passed the read-only HTTPS configuration check. The key is stored only in ignored local `.env`. No email was sent; an authorized test and recipient inbox confirmation are next.

After explicit user authorization, one real delivery-check email was submitted through Brevo HTTPS and accepted on 2026-11-19. Inbox confirmation is pending. No password or account was changed by that test.

The user subsequently confirmed receipt of that message in Gmail on 2026-11-19. Real inbox delivery is verified. Brevo rewrote the Gmail sender to its managed sending domain. The actual forgot-password email and eventual Flutter reset-link screen remain separate checks.

After further explicit authorization, the real forgot-password route returned 200 using actual Atlas/Brevo and submitted one reset email. The password hash and token version were verified unchanged. The generated hashed reset token and one-hour expiry were verified, then only that test token was conditionally cleared so its link cannot reset the user's password. No password-reset endpoint was called. Receipt of this specific reset email is pending confirmation; Flutter link handling remains deferred.

The user subsequently confirmed that the actual password-reset email arrived in Gmail. Local backend reset-email delivery is verified end to end through the real route, Atlas and Brevo. The password remained unchanged, and the test link was disabled. Flutter reset-link handling and deployed-environment acceptance remain future checks.

Gmail app-password credentials are for SMTP. The local connection currently fails certificate validation, and Render's free services block SMTP ports 25/465/587. This affects reset emails, not ordinary registration/login, MongoDB, Resources or chat.

A Render-compatible option is an HTTPS email API. Keeping Gmail is possible through Google's Gmail API, but it requires Google Cloud OAuth authorization, not the existing app password alone. Alternatively use an email provider with an HTTPS API and a verified sender. No provider migration or external sending is claimed until the account/configuration and an authorized test recipient are supplied.

Sources:
- [Render free-service restrictions](https://render.com/docs/free#other-limitations)
- [Nodemailer SMTP verification](https://nodemailer.com/smtp)
- [Google Gmail API sending](https://developers.google.com/workspace/gmail/api/guides/sending)

## Database compatibility

Schema changes are additive: savedPosts, tokenVersion, profileFile/cleanup metadata, optional session group/location/deletedAt and useful indexes. Existing user data is not bulk rewritten. Old login tokens without tokenVersion remain valid at version zero until password reset/logout/expiry. Authentication uses the existing User model and existing blacklist collection.

The original non-resource collections had one existing user and no session/group/post/message/interest/blacklist records. Their existing indexes were inspected. New safe indexes include revoked-token lookup/TTL, conversation lookup and session group/deletion filters. No indexes were blindly dropped.

Session-interest transactions require a replica set, which the configured Atlas deployment supports and the automated test replica set provides. They must not silently fall back to nontransactional writes on a standalone server.

## Remaining launch gates

Group-chat implementation and verification (2026-11-19): BuddyGroups now have shared text messages using the existing Message collection and Socket.IO server. Added owner-only registered-user adding/removal, stored in-app user invitations with accept/decline, joined-group lists and member leave. Existing invitation links/join requests remain supported; removal/leave rotates the private invite token. History/sending require current membership even for public groups. Group message creation and group deletion use transactions; group deletion clears its messages. Delivery reads current members and uses their authenticated user rooms, so old socket group-room subscriptions cannot preserve access. Existing direct chat remains compatible. All 77 existing automated tests and the new connected group-chat test passed across validation runs. The dedicated live Atlas/HTTP/Socket.IO runner passed all scenarios, including invitation privacy, spoofed sender/room rejection, owner permissions, persistence/pagination, removed/left users on existing sockets, stale invitation links and group deletion. Only generated test fixtures were removed; no email or Agora call was initiated. See [group-chat API and user flow](group-chat.md). Flutter UI and deployed multi-device acceptance remain pending.

Chat re-verification on 2026-11-19: the live backend workflow runner passed all 18 checks with actual Atlas and real loopback HTTP/WebSocket clients (`ephemeral: true`, `realStorage: false`; storage was not part of this rerun). Socket.IO delivered a direct message to its intended recipient, persisted it in private history, ignored spoofed sender/room fields, rejected unauthenticated connections and unauthorized rooms, kept a third user out of delivery/history, and disconnected expired/revoked tokens. HTTP message sending also passed. Only the run's generated records were removed. This verifies one-to-one text chat; the Message model has a recipient user, not a group-chat destination. Flutter chat screens and deployed connections remain to be integrated/tested.

RTC follow-up conclusion: after the test-client adjustments, the user said the call was good for now. This records user-accepted local audio/video behavior, following their report of hearing audio and seeing video. It does not establish an independently measured latency threshold, a confirmed two-device bidirectional call, or production/mobile quality. The temporary helper is stopped and its specifically marked generated fixtures are cleaned up at the end of this check. Flutter and deployed-environment verification remain pending.

RTC interactive follow-up: the user reported seeing their face and hearing their voice, then reported glitches/freezing and audio/video mismatch. Remote-panel confirmation and stable reverse-direction media remain unresolved, so stable calling is not marked verified. The local helper was adjusted to 320x240 at 15 fps with bounded bitrate, motion optimization, explicit echo cancellation/noise suppression and a poor-network warning; the updated served browser script passed syntax checks. This is a test-client adjustment, not evidence that the quality issue is resolved. Retest with headphones and only one tab publishing at a time.

Manual RTC helper prepared on 2026-11-19: `npm run agora:test-call` starts a loopback-only page at `http://localhost:5052/?participant=1` and `?participant=2`. Two generated Atlas accounts and a shared study session use the real session token route and authentication middleware. Browser JavaScript uses the official Agora Web SDK 4.24.10 with string user accounts. Users explicitly join and start their own camera/microphone; remote audio playback is also explicit. Use headphones, publish from one tab at a time, and stop its media before reversing direction. The helper records no media, exposes no certificate, requires per-run headers for APIs, rejects foreign origins/hosts, and cleans up only its generated records on Ctrl+C or after 30 minutes. Browser logs distinguish provider join acceptance, subscription and decoded video; audible media still needs user confirmation. It is a developer helper, not deployed product code. Actual RTC join and media are pending interactive verification.

1. Confirm whether Google sign-in and Agora calls are included in this launch, then configure and test their real projects.
2. Choose/configure HTTPS email sending for free Render and authorize a test email to an address you own.
3. Integrate the documented token/picture/session semantics in the frontend and test the actual UI; this repository contains the backend only.
4. Retain the previous browser-playback limitation: media range/expiry checks passed, while visual playback automation stopped because it could not determine Chrome's current URL reliably.
5. Review the dependency audit results and keep development tooling current. A clean production audit is not a security guarantee.
6. After these checks, review/publish code and create/verify Render. Publishing/deployment remains on hold as requested.

## Final results

- npm.cmd test -- --runInBand: 66 tests passed in 3 suites after all runtime dependency updates.
- npm.cmd run backend:test-live against the running server on port 5050: 19 connected workflows passed, including real private profile images, actual sockets, immediate logout/reset disconnection and timed socket expiry.
- resources:test-live against port 5050: real Atlas/Tigris CRUD, search, private signed file access, replacements, ownership and deletion passed.
- npm audit --omit=dev: 0 reported production vulnerabilities. Development-only tooling findings remain and should be reviewed separately. This audit is not a security certification.
- Syntax checks passed for 58 JavaScript files. Render YAML parsed, and no configured secret values were found in changed/new files. .env is ignored and untracked.
- Atlas final counts match the initial inspected state: 1 existing user; 0 sessions, interests, groups, messages, posts, blacklist entries or resources. The Tigris bucket listing contained 0 objects and was not truncated. Temporary data was cleaned up.
- /api/health returned HTTP 200 with database:connected.
- Real Gmail SMTP verification failed at certificate validation. No email was sent. Google/Agora configuration remains empty and real provider login/calls remain unverified.
- No branch, commit, push, Render service or deployment was created.


## Mobile integration privacy correction (2026-12-27)

Personal request history now applies the same active-session/private-group visibility check as normal session reads, and strips the nested interestedUsers list. An inaccessible/deleted session is null while the user's own request/status remains paginated. Session notifications exclude private-group updates after membership is lost; historical notifications for deleted or missing sessions remain readable when not hidden by a current private-group policy. The regression test verifies member access, participant-list redaction, removal, re-addition, logical deletion and legacy missing references with an actual temporary MongoDB replica set. This is a backend code change and must be deployed to Render before the production API has this protection.


## Deployment dependency update (2026-12-27)

Publishing Google verification diagnostics exposed a failing production dependency audit in GitHub Actions; Render correctly held the prior deployment. Updated Mongoose from 7.8.13 to 9.13.6 (MongoDB driver 7.9.1), Engine.IO to 6.6.13, its client to 6.6.9, the Socket.IO adapter to 2.5.9, ws to 8.23.4 and compatible semver dependencies. The MongoDB SRV-validation advisory requires driver 7.8.0 or later; the older Mongoose 7 line still depends on driver 5. Changes follow the [Mongoose 8 migration guide](https://mongoosejs.com/docs/migrating_to_8.html) and [Mongoose 9 migration guide](https://mongoosejs.com/docs/migrating_to_9.html): remove the callback parameter from the message validation pre-hook and use returnDocument: 'after' for updated-document queries. No database migration or index synchronization is performed.

The newer driver dynamically imports its OS adapter. Jest's VM requires --experimental-vm-modules for that import, so npm test now enables this test-runner option. Without it, driver metadata generation fails inside Jest and the test MongoDB rejects the handshake; ordinary Node and real Atlas connections were unaffected. The full unchanged suite then passed: 83 tests in six suites. A separate isolated local server using the actual configured Atlas/Tigris integrations passed all 19 connected backend workflow checks, including transaction capacity, real authenticated Socket.IO delivery, profile uploads, test-account password-reset validation and logout revocation. Only uniquely generated fixtures were used and cleanup completed. npm audit --omit=dev reported zero production vulnerabilities. This does not establish that Android Google sign-in works; the new deployed diagnostic category is still needed for the actual rejection.

Advisories: [MongoDB driver](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c), [Engine.IO](https://github.com/advisories/GHSA-v775-f652-7rv6), [ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr).
