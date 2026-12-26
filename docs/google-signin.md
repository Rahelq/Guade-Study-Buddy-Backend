# Google sign-in backend

Flutter is not required to configure or manually test this backend. The local
`.env` contains the server/web OAuth client ID as `GOOGLE_CLIENT_ID`. No client
secret is required for ID-token verification.

## API contract

`POST /api/auth/google-login`, JSON `{ "token": "<Google ID token>" }`:

- Verifies Google's signature, configured audience, issuer and expiry using
  `google-auth-library`. Requires a verified email and a nonempty Google subject.
- Creates a student account for a new identity, with a unique username and a
  hashed random password. Never accepts a role or identity supplied separately
  by the caller.
- Returning users are found by Google's permanent `sub`, stored privately as
  `googleSubject`. Later Google email/profile changes do not replace local data.
- Returns `{ result, token }`, preserving the existing response contract. The
  token is the normal one-hour application JWT, compatible with protected
  routes, token-version revocation and logout.
- Returns 400 for missing/invalid input, 401 for failed Google verification,
  503 for missing configuration and 409 with `code: GOOGLE_LINK_REQUIRED` when
  an existing email account needs explicit linking. Responses are not cached.

`POST /api/auth/google-link`, same JSON body, requires the existing account's
`Authorization: Bearer <application JWT>`. Sign in through the normal password
login first. The verified Google email must match the signed-in account's email.
Linking is idempotent for the same identity and rejects a different identity.
A unique sparse subject index and conditional updates prevent conflicting links.
Existing accounts created by older Google code without a subject also require
this one-time linking step; there is no silent email-only merge.

Both endpoints omit password/reset fields, storage keys and Google subject from
the user response. Local password login and custom profile pictures are preserved.

## Real manual check without Flutter

1. In the existing Google Cloud project, open **Google Auth Platform → Clients
   → Guade Backend** (the web application client).
2. Add `http://localhost:5051` under **Authorized JavaScript origins** and save.
   No redirect URI is needed for this JavaScript callback test.
3. Run `npm run google:test-live` in this backend folder.
4. Open `http://localhost:5051` and click Google's sign-in button. This is an
   optional developer check page, not the mobile frontend. It mounts the actual
   backend controllers against the actual configured Atlas database.
5. If the account already exists, the page asks you to sign in with its password
   and explicitly link Google. Enter credentials only on the local page.
6. A PASS means Google verification succeeded, the account was created/linked
   in Atlas and the issued application JWT authenticated through the shared auth
   middleware. Sign in again to check returning-account login.
7. Close the tab and press Ctrl+C in the terminal when finished.

This is a real sign-in: the account/link persists. The helper keeps credentials
and JWTs in memory, does not print tokens, listens only on IPv4 loopback, rejects
foreign POST origins and requires a per-run request nonce. It creates only the
Google subject index, without dropping or synchronizing unrelated indexes.
Do not deploy this helper as a public service.

## Verification status (2026-11-19)

All 67 automated tests passed. Google controller tests use supplied provider
payloads with a real temporary MongoDB replica set; they verify identity
creation, subject continuity after an email change, explicit authenticated
linking, prevention of subject replacement/duplicates, JWT compatibility and
invalid input/identity rejection. These are not a real Google account login.
Live checks confirmed the Atlas-connected helper serves successfully, rejects
missing/invalid tokens and foreign-origin requests, and can fetch Google's
signing certificates over verified TLS. The user completed the interactive
Google sign-in and reported the helper's PASS on 2026-11-19: the actual Google
identity was verified, the account saved/linked in Atlas, and the issued JWT
accepted by the shared authentication middleware. A subsequent read-only Atlas
check confirmed a linked Google account exists and the unique sparse subject
index is present. Real Google backend sign-in is verified locally. Flutter
integration and deployed-environment acceptance remain separate future checks.

For Flutter later, register the actual Android package name and signing SHA-1
as an Android OAuth client in the same Cloud project, and use this web client
ID as `serverClientId`. No Flutter project or Android OAuth client was created
as part of this backend work.

References: [Google server verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token),
[Flutter Android integration](https://pub.dev/packages/google_sign_in_android).


## Android integration diagnostics (2026-12-27)

The Android app uses com.guade.studybuddy and the existing web client ID as serverClientId; the Android OAuth client is registered separately by package and signing certificate. A native token/configuration check confirmed the expected audience, issuer, verified-email flag and valid lifetime, but deployed Google verification still returned 401 while runtime configuration was being checked. Verification failures now log only a bounded reason category and allow-listed error type, never token/payload/email/raw provider errors. Categories distinguish audience, timing, issuer, signature and certificate-fetch/trust failures. The public response remains the same generic 401. A regression test ensures a provider error containing a synthetic secret cannot leak into diagnostics. This logging change needs deployment before Render can show the classification.
