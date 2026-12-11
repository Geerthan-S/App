# Security review, 12 Dec (overnight)

Scope: Flutter app, Cloud Functions, Firestore and Storage rules, admin panel,
dependencies and the public repo. Targeted manual review, not a pen test.

## Fixed tonight
- **Two critical npm advisories** (cross-spawn, websocket-driver) in
  `functions/` patched with a lockfile-only `npm audit fix`. 363/363 backend
  tests pass afterwards.
- **Doctor verification**: a doctor case can no longer be sent for review with
  no uploaded certificate (server-side, inside the submit transaction).
- **Profile photos** go through a new `setProfilePhoto` callable: own folder
  only, random file name, JPEG/PNG/WebP, 2 MB cap, bytes screened against the
  declared type, audit entry, rate limited. Storage rules match.

## Checked and fine
- Every callable goes through `domainCall` (rate limit, account checks) and
  calls `requireAuth`/role checks; payment callables check auth in `withBooking`.
- Firestore: credential, duty and assignment writes are server-only; reads are
  scoped to owner, org member or staff role.
- Storage: default deny; evidence is write-only for the case owner while the
  case is draft or needs_information, read only through signed server URLs.
- Admin panel: no `innerHTML`/`eval`; all data rendered with `textContent`;
  strict CSP with `frame-ancestors 'none'` and no inline styles or scripts.
- No private keys, service accounts or keystores in the repo.

## Needs you before launch (config, not code)
1. `functions/.env.doctor-c7c29` has `ENFORCE_APP_CHECK=false`. Register the
   Android (Play Integrity) and iOS (App Attest/DeviceCheck) apps in Firebase
   App Check, then set it to `true` and deploy functions.
2. Same file has `REQUIRE_STAFF_MFA=false`. Enable TOTP in Identity Platform,
   enrol each admin, then set it to `true`. Without it, an admin password alone
   opens the panel.
3. The Firebase web/Android/iOS API keys are in the public repo. That is normal
   for Firebase, but restrict them in Google Cloud Console (Credentials) to the
   app's package name, iOS bundle id and the admin site's domain.
4. Six moderate npm advisories remain in the google-gax/rimraf chain; they
   need a firebase-admin major upgrade. Low risk (build-time file globbing).
