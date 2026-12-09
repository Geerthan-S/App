# Admin portal v2 and security hardening: setup before deploying

These changes enforce controls that depend on Firebase console configuration.
Deploying before these steps are done locks staff out of the portal and makes
the Android app's calls fail. Do them in this order.

## 1. Identity Platform and TOTP (staff MFA + blocking function)

1. Firebase console → Authentication → Settings → upgrade to **Firebase Authentication with Identity Platform**.
2. Enable TOTP multi-factor for the project:
   ```bash
   gcloud auth application-default login
   curl -X PATCH "https://identitytoolkit.googleapis.com/admin/v2/projects/doctor-c7c29/config?updateMask=mfa" \
     -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "Content-Type: application/json" \
     -d '{"mfa":{"providerConfigs":[{"state":"ENABLED","totpProviderConfig":{"adjacentIntervals":5}}]}}'
   ```
3. Staff accounts must have a verified email to enroll (the portal's `createStaffAccount` and `scripts/set-admin-login.mjs` set it).
4. Each staff member signs in once: the portal shows a QR code to enroll an authenticator app, then asks them to sign in again with a code. Until then every staff callable returns `MFA_REQUIRED`.

The `restrictSignUpProviders` blocking function also needs Identity Platform. It allows self-service sign-up only with phone or Google; staff accounts are created with the Admin SDK and are not affected.

## 2. App Check for the Android app

Callables used by the app now set `enforceAppCheck` in production. Before deploying:

1. Firebase console → App Check → register `com.geerthan.healthcareworkforce` with **Play Integrity** (add the app's SHA-256 signing certificate).
2. Release builds already activate Play Integrity (`lib/main.dart`); debug builds use the debug provider. Register debug tokens for test devices.

## 3. Firestore indexes and TTL

```bash
firebase deploy --only firestore:indexes,firestore:rules
```
This also creates the TTL policy on `rateLimits.expireAt`. Wait for the indexes to finish building before deploying functions.

## 4. Deploy

```bash
firebase deploy --only functions,hosting
```

## 5. Local development

- Emulators exempt staff MFA and App Check (`FUNCTIONS_EMULATOR`). Seed staff with `node scripts/seed-emulator-staff.mjs`, then open `http://localhost:5050/?emulator` (`authPort` / `functionsPort` query parameters select a non-default emulator stack).
- `serve_admin.js` sends the same security headers as Hosting, so CSP problems show up locally.
- Tests: `cd functions && npm run test:emulator` (now starts the Auth emulator too).

## 6. Current enforcement and demo-data policy

The checked-in project environment now sets `REQUIRE_STAFF_MFA=true`,
`ENFORCE_APP_CHECK=true`, and `REQUIRE_VERIFICATION_EVIDENCE=true`. Do not deploy
functions until Identity Platform TOTP and Android Play Integrity setup above is
complete. With enforcement active, staff without a second factor are denied and
app calls without valid App Check tokens fail. Approval remains fail-closed
until uploaded evidence is marked clean by the trusted scanner.

`ENABLE_DEMO_WORKSPACE=false` keeps demo seeding disabled for the project. The
backend permits demo seeding in the emulator, or in a deployment that explicitly
sets `ENABLE_DEMO_WORKSPACE=true`. Before any production deployment, query the
Admin Portal's demo-workspace status, turn off the remote demo setting, and use
its audited clear action to remove sample records. Confirm zero sample counts
after clearing. The source guard prevents new records on deployments without
the explicit opt-in; it does not delete records already in Firestore.

After external setup and status/cleanup verification, deploy functions and
rules, then complete the acceptance steps in `docs/production-readiness.md`.

## 7. Deploy notes

- Billing: the project was moved from the closed "Firebase Payment" account to
  "My Billing Account" on 2026-10-16. Functions, TTL policies and Identity
  Platform all stop working if the linked billing account closes, even though
  the Firebase console still shows the Blaze plan.
- A full functions deploy (66 services) briefly exhausts the 100-instance
  Cloud Run quota in asia-south1 with rollout instances, so every function
  returns `429 Rate exceeded / no available instance` for roughly 10 minutes
  until idle instances scale down. This clears by itself. To avoid it, deploy
  in smaller groups (`--only functions:a,functions:b,...`) or request a higher
  "Instances per region" quota.
