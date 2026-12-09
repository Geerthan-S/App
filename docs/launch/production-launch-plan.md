# Production launch plan: first Play Store release

Written 2026-12-09 from a review of all local work. Goal: put a **limited** first
version on the Play Store, safely, with everything else switched off behind
feature flags and turned on in later updates.

## 1. Where the code is today

The work is split across two places. Neither is deployed.

| Where | What | State |
|---|---|---|
| `phase1-completion` (main checkout), **uncommitted** | Demo workspace locked to emulator unless `ENABLE_DEMO_WORKSPACE=true`; `configuration` reads limited to staff; `REQUIRE_VERIFICATION_EVIDENCE=true`; no-cache header on hosting; graphify ignored. **Also:** admin portal MFA switched off in the client, and a hard-coded "billing is disabled" error message. | Mixed: keep the hardening, undo the two admin changes (step A2) |
| `feature/next-phase-trust-safety` (`.claude/worktrees/next-phase`), 16 commits, ~17k lines, **not merged** | QR attendance (always on), payments ledger, premium plans, last-minute service, channels, AI assistant, solo-doctor posting, withdrawals, mutual cancellation, radius alerts, SOS, lending scaffold, facility map pins | 304 emulator tests pass (per its status entry); no screen tested on a device; every module except attendance is behind a flag that defaults to off |

## 2. What ships in v1.0

Chosen from the 2026-12-05 meeting (`docs/product/meeting-2026-12-05-phase1-scope.md`).

| Module | Flag | v1.0 | Why |
|---|---|---|---|
| Sign-in, onboarding, doctor and hospital verification | core | **On** | Core |
| Post, apply, select, confirm, complete duties | core | **On** | Core |
| Reviews and star ratings | core | **On** | Meeting item |
| Duty chat (doctor ↔ hospital) and notifications | core | **On** | Core |
| QR attendance with location | always on | **On** | Meeting item (GPS/QR check-in) |
| Solo doctor posts a relief duty | `solo_posting_enabled` | **On** | This is how the Telegram group works today: doctors post their own relief duties |
| Mutual cancellation with counts and rates on profiles | `mutual_cancellation_enabled` | **On** | Meeting item. Needs someone to watch Admin › Cancellations |
| Track record (posted, completed, cancelled, top 3) | not built | **Build (B1)** | Meeting item; missing everywhere |
| Payments: ₹49 booking fee via Razorpay | `payments_enabled` | **On after B2** | Agreed fee model; 0% to Google |
| Premium plans, radius alerts, last-minute, withdrawals | several | **Off** | Doctor plans are digital features: selling them in-app outside Google Play Billing breaks Play policy |
| Channels, direct messages, AI assistant | several | **Off** | Moderation load; AI needs an API key and a privacy review |
| SOS | `sos_enabled` | **Off** | Needs staff on watch, an SMS provider (DLT) and a Play foreground-service declaration |
| Lending | `lending_enabled` | **Off** | No regulated partner |
| Availability, replacement, disputes | `phase2_*` | **Off** | Unfinished |

## 2a. Removed from v1.0, kept for the next phase

"Removed" means the user cannot reach it and Play does not see it:
- **Flag off**: the server refuses the feature's calls, and the app hides its screens and buttons (every module checks its flag on the server, not only in the app).
- **Android permissions stripped** in the manifest with `tools:node="remove"`: `RECORD_AUDIO` (voice notes), `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_LOCATION` (SOS). Play asks you to justify every declared permission even if the feature is off.
- **Full code kept** on the branch `backup/full-features-2026-12-09` and the tag `full-features-2026-12-09`. To bring a feature back: turn its flag on, put its permissions back, and test it.

| Removed in v1.0 | Next phase |
|---|---|
| Doctor premium plans, early access, radius alerts | Phase 2. Needs Google Play Billing, or hospital-only plans sold on the web |
| Last-minute confirmation and withdrawals | Phase 2, after Razorpay is live |
| Community channels, direct messages, voice notes and images | Phase 2. Needs moderation staff |
| AI assistant | Phase 2. Needs an API key and a privacy review |
| SOS with live tracking | Phase 2. Needs an SMS provider (DLT), staff on watch, a Play foreground-service declaration |
| Instant payout (lending) | Later. Needs a regulated partner |
| Availability calendar, replacement engine, disputes | Later. Unfinished |
| "Assured duty" deposit, equipment marketplace, colleges | Later. From the meeting |

## 2b. Backups

- **Code**: the backup branch and tag above, made before any merge or removal.
- **Data**: Firestore point-in-time recovery plus a daily export to a backup bucket (step C8), and one restore drill before launch.

## 3. Work, in order

### A. Bring the code together (day 1)
0. Back up: create the backup branch and tag from the full-feature branch, and a branch holding the main checkout's uncommitted work exactly as it was.
1. Commit the main checkout's hardening changes, **except** the two items in A2.
2. Undo in `admin/js/core/session.js`: `needsEnrollment = () => false` and the `mfaRequired = false` fallback. MFA must come from the server policy and fail safe. Undo in `admin/js/core/ui.js`: the hard-coded "billing is disabled" text; show the real error.
3. Merge `feature/next-phase-trust-safety` into `phase1-completion`. Expected conflicts: `firestore.rules`, `admin/js/app.js`, `IMPLEMENTATION_STATUS.md`.
4. Run the full checks: functions typecheck, `npm run test:emulator`, `flutter analyze`, `flutter test`.

### B. Build what is missing (days 2–5) — **done 2026-12-09** (track record, Razorpay, scanner)
1. **Track record.** A server-kept public stats document per doctor and per organization: duties posted, accepted, completed, cancelled (and late-cancelled), average rating, last 3 duties with status. Update it inside the existing transactions (publish, select, complete, cancel, feedback). Make reviews of a doctor readable to hospitals through this projection, since today only the author, target and support can read them. Show it on the profile and from the poster's name on a duty.
2. **Razorpay for platform charges.** Add a `razorpay` provider next to `manual` in `payment_policy`:
   - Server creates a Razorpay order for the platform's own charge only (₹49 + GST). The doctor's pay still goes hospital → doctor directly, so the platform never holds other people's money (no payment-aggregator licence needed).
   - App opens Razorpay Checkout; UPI apps (Google Pay, PhonePe), cards and netbanking work inside it.
   - A webhook verifies Razorpay's signature, then marks the order `paid` and writes the ledger entry. Payment is never trusted from the app alone.
   - Refunds through the Razorpay API; keys in Secret Manager.
   - Tests: signature check, replayed webhook, amount mismatch, refund.
3. **Reason required on low ratings** (1–3 stars) in `submitFeedback`.
4. **Strip the permissions of removed features from the Android manifest** (section 2a).

### C. Production setup (days 3–7, parallel; mostly console work for you)
1. **Firebase Blaze billing**: confirm it is on. Cloud Functions do not run without it.
2. **Verification evidence**: `REQUIRE_VERIFICATION_EVIDENCE=true` with no malware scanner means **no doctor can be approved**. The scanner is built (`scanner/`, ClamAV on Cloud Run, tested against a real ClamAV); deploy it with the steps in `docs/evidence-scanning.md` before inviting doctors. This is the most urgent console step.
3. **Identity Platform + TOTP** for staff, then `REQUIRE_STAFF_MFA=true`.
4. **Play Integrity / App Check**, then `ENFORCE_APP_CHECK=true`.
5. **Map tiles**: the public OpenStreetMap server is not for production apps. Pick a provider (Google Maps, MapTiler or similar) and set `MAP_TILE_URL` and `MAP_ATTRIBUTION`.
6. **Razorpay account**: KYC (PAN, bank account), live keys, webhook URL.
7. **Demo data**: clear it from the live project and confirm zero counts.
8. **Backups**: PITR and the backup bucket (`BACKUP_BUCKET`).
9. **Feature flags**: set them in Admin to the v1.0 table above.

### D. Release build (days 6–8)
1. Upload key (`android/key.properties`, kept out of git), `version: 1.0.0+1` or higher.
2. Build the release AAB and install it on a real phone against production: sign up, verify, post, apply, select, check in by QR, complete, review, cancel, pay ₹49.
3. Deploy rules, indexes, functions and the admin portal.

### E. Play Console (days 6–10)
1. **Account type.** Personal accounts created after Nov 2023 need a closed test with **12+ testers for 14 days in a row** before production. Start this as soon as an AAB exists; doctors from the Telegram group are the testers.
2. Store listing, screenshots, privacy policy URL, **account-deletion web link** (Play requires one), Data safety form (location at check-in, camera for QR, phone number, verification documents, payments via Razorpay), health app declaration, content rating, target audience 18+.
3. Privacy notice updated for location, attendance and payments (DPDP).

## 4. Decisions needed from you
1. Play Console: personal or organization account?
2. Verification: scanner built; deploy it (`docs/evidence-scanning.md`).
3. Is Firebase billing (Blaze) on for `doctor-c7c29`?
4. Map provider choice.
5. Is ₹49 charged at launch, or switched on in update 1?

## 5. Realistic date
Code ready for a closed test: about **8–10 working days**. Public on the Play
Store: closed-test start + 14 days on a personal account; sooner on an
organization account once Play review passes.
