# Implementation Status Matrix

## iOS target (2026-12-12, branch `ios-target`)

Detail and the owner checklist: `docs/launch/ios-setup.md`. Not built, not deployed, not submitted.

- `IMPLEMENTED LOCALLY`: `ios/` project (bundle ID `com.geerthan.healthcareworkforce`, name meDiAC, iOS 15.0), purpose strings, push and App Attest entitlements, `PrivacyInfo.xcprivacy`, app icon, iOS `FirebaseOptions`, App Check `appleProvider`, Google sign-in hidden on iOS (Guideline 4.8), iOS-only update link in the release gate.
- `IMPLEMENTED` externally: Firebase iOS app `1:415742364224:ios:199de280973a5690132da5` registered in `doctor-c7c29`.
- `TESTED`: `flutter analyze` adds no issues; Flutter 32 tests pass. No iOS build: Xcode and CocoaPods are not installed.
- `BLOCKED_EXTERNAL`: Xcode, Apple Developer Program (organization, D-U-N-S), App ID capabilities, APNs key in FCM, App Attest in App Check, device testing, TestFlight, App Store Connect listing.

## 5 Dec 2026 requirements build (2026-12-11)

Plan and per-requirement detail: `docs/product/requirements-2026-12-05-plan.md`. Not committed, not deployed.
Tests: backend 40 suites / 354 tests pass on the emulator; Flutter 32 pass; `flutter analyze` adds no new warnings.

- `IMPLEMENTED LOCALLY`: profile review screen: member since, posted / completed / cancelled counts, standing,
  per-duty history (`getProfileHistory`), payment outcome per duty, Accept / Call bar (phone shared only after confirmation).
- `IMPLEMENTED LOCALLY`: reviews: stars, three short questions per side, low-rating reason, optional comment,
  one review per booking and side, `ratingStats/{id}`; poster average copied onto open duties (`posterRating`).
- `IMPLEMENTED LOCALLY`: cancellations: written reason of `minReasonLength` (default 30) characters, the same
  penalty tiers for both sides (default 50% inside 24 h), unpaid fee blocks applying and publishing
  (`cancellationDues`), creditor confirms, staff waive or settle from a deposit.
- `IMPLEMENTED LOCALLY`: duty pay: due `dutyPaymentDueDays` (default 3) after completion, poster marks paid,
  doctor confirms, "Paid N days late"; overtime proposed by one side and agreed by the other.
- `IMPLEMENTED LOCALLY`: timing report per booking (check-in / check-out vs the shift, hours worked); search filters
  for minimum rating and distance, sort by soonest / nearest / top rated.
- `IMPLEMENTED LOCALLY`: private misconduct reports (`reportDutyMisconduct`), only the two parties of a confirmed booking,
  staff queue only, safety categories marked high priority.
- `IMPLEMENTED LOCALLY` behind `assured_enabled` (off): Assured badge from a staff-recorded deposit
  (`recordAssuredDeposit`, `settleDueFromDeposit`, `assured_policy`).
- `BLOCKED_EXTERNAL`: holding deposits or duty pay in escrow needs a Razorpay Route (or similar) agreement and legal
  sign-off. Prime is bought through the existing Razorpay / UPI orders; Google Play may require Play Billing for an
  in-app digital subscription: check before switching `premium_enabled` on in the Play build.
- `IMPLEMENTED LOCALLY`: admin: Data Exports (super admin, step-up, audited, fixed columns, formula-safe CSV), Leads,
  Fees & Deposits, college and coaching-centre organization types, new settings fields.
- `PROPOSED`: three UI palettes in the plan doc; none applied.

## Safeguard and documentation remediation (2026-11-22)

- `IMPLEMENTED LOCALLY`: production environment now enables staff MFA, App Check,
  and evidence-required verification. The deploy runbook marks the required
  Identity Platform, Play Integrity, and malware-scanner setup as release gates.
- `IMPLEMENTED LOCALLY`: demo workspace is emulator-only by default and requires
  `ENABLE_DEMO_WORKSPACE=true` for a production deployment. The project env sets
  it to false. The remote demo flag and records were not inspected or cleared;
  query the admin status and perform the audited cleanup before launch.
- `IMPLEMENTED LOCALLY`: direct reads of internal `configuration` documents are
  restricted to staff claims; clients must use approved callable/public
  projections. The security matrix and existing rules assertion were updated.
- `DOCUMENTED`: README setup commands now match the repository, and the client
  architecture docs describe the current Firebase/Riverpod coupling and a
  gradual migration direction instead of claiming completed Clean Architecture.
- `DEPLOYED`: Firestore rules were compiled and released to `doctor-c7c29` on
  2026-11-22, restricting direct reads of `configuration` to staff claims.
- `NOT DEPLOYED`: Functions changes and enforcement environment settings remain
  local. The live project still has all three safeguards disabled. The
  authenticated admin page reports TOTP is not enabled; deploying the new
  enforcement values now would block staff and application calls. Live demo
  status/counts and cleanup remain unverified.
- `NOT VERIFIED`: no build, tests, or rules emulator were run for this
  remediation. Firebase CLI access was through `npx`; no active `gcloud`
  identity is available.
- `BLOCKED_EXTERNAL`: TOTP, App Check registration, malware scanner provisioning,
  and production demo-record cleanup/zero-count verification must be completed
  before release. Do not deploy the stricter enforcement settings until the
  corresponding Firebase setup is complete.
## v1.0 launch build (2026-12-09, branch `phase1-completion`)

Plan: `docs/launch/production-launch-plan.md`. Full feature set kept on `backup/full-features-2026-12-09` (tag `full-features-2026-12-09`).
- `IMPLEMENTED` `TESTED`: launch hardening (demo content opt-in only, `configuration` read limited to staff, production env values), Android mic/SOS foreground-service permissions removed for v1.0.
- `IMPLEMENTED` `TESTED`: track record on doctor and hospital profiles (`getDoctorPublicProfile`, `getHospitalProfile.trackRecord`, counted with aggregation queries; `cancelledConfirmedBy` on cancellations).
- `IMPLEMENTED` `TESTED`: Razorpay Checkout for the platform's own charges (`startRazorpayPayment`, `confirmRazorpayPayment`, `razorpayWebhook`, `refundRazorpayOrder`); fee-only booking orders; plans refused. Setup: `docs/runbooks/razorpay.md`.
- `IMPLEMENTED` `PARTLY TESTED`: direct UPI for booking fees, no gateway (`payment_policy.provider: 'upi'`; `startUpiPayment`, `bankAlertInbound`, `getBookingFees`, `listUnmatchedUpiCredits`, `resolveUpiCredit`). Bank alert emails confirm payments only after DKIM, sender-domain and account checks; each order gets a unique paise amount; UTR dedupe. Doctors pay their own fee (`dutydoc_<assignmentId>`). Fees default to ₹0 with the usual ₹49 shown struck out, editable in admin. Admin queue for unmatched credits; doctor Payments screen in Settings. DKIM/parsing tests pass; the emulator tests in `tests/upi.emulator.test.ts` and `flutter analyze` were NOT run (no Java or Flutter on the build machine). Setup: `docs/runbooks/upi.md`.
- `BLOCKED_EXTERNAL`: UPI mode needs the merchant current account, an alert mailbox with Cloudflare Email Routing, `UPI_INBOUND_SECRET`, and one real bank alert checked against `parseCreditAlert`.
- `IMPLEMENTED` `TESTED`: evidence malware scanner `scanner/` (ClamAV + Node on Cloud Run via Eventarc); verified in Docker against real ClamAV with the EICAR file. Deploy: `docs/evidence-scanning.md`.
- Checks: functions build, 316/316 emulator tests, `flutter analyze` (no errors; 125 existing infos/warnings), `flutter test` all pass.
- `NOT DEPLOYED` / owner console work: Blaze, scanner deploy, Razorpay KYC and keys, TOTP, App Check, map tile provider, demo cleanup, backups, flags per the v1 table, signing key, Play Console.

## Trust & safety phase: solo posting, withdrawals, cancellations, radius alerts, SOS, chat parity, lending scaffold (2026-11-23, branch `feature/next-phase-trust-safety`)

- Brief: `docs/business/next-phase-implementation-prompt.md`. Guide: `docs/business/README.md`, `docs/business/lending.md`. Every module behind a flag that starts off; every default an editable setting in Admin › Business Settings.
- `IMPLEMENTED` backend: solo practices approved on the doctor's verification; withdrawal of last-minute requests with an immediate full refund, reviewed reasons, repost check and approval threshold; mutual cancellation with tiered compensation, refund/compensation split, escalation and staff decisions, cancellation counts for doctors; duty geohash, private alert preferences, distance-ordered premium alerts and per-plan head start; SOS incidents, emergency contacts, live location, staff response and token-only tracking page; direct messages, blocks, unread/receipts, push fan-out with mutes, replies, reactions, group admin, PDFs, forwarding, search, pins, delete for everyone/for me; lending provider interface, financing requests, consent log and attendance proof. Rules, Storage rules and indexes for every new collection and query.
- `IMPLEMENTED` admin portal: SOS (badge, sound, 15 s polling), Cancellations, Withdrawals, Financing (read only), compensation recording in Payments, settings cards for every new policy, flag labels.
- `IMPLEMENTED` Flutter: solo practice onboarding with a map pin, withdraw sheet, cancellation request/answer on both sides and disclosure, Duty alerts near me, SOS button/countdown/active screen and emergency contacts, one chat screen for channels and direct messages with a Chats tab, instant-payout card. New packages (flutter_map, latlong2, open_filex, path_provider) pinned for Flutter 3.38; open_filex's media permissions removed in the manifest.
- Behaviour notes: with `mutual_cancellation_enabled` off, `cancelAssignment` is unchanged. `mutedUntil` on channel members is now the member's own notification mute; a moderation mute is `postingMutedUntil` (nothing set the old field). Senders can delete channel messages for everyone only within 60 minutes (setting). "Open in maps" on duty details appears only when the duty has a position (it used to open a fixed point in Chennai).
- Follow-up (2026-11-24): SOS opens a dialog in an open app (there was no foreground push handler), reaches every active hospital member on a high-importance channel, and keeps sharing location with the screen locked (foreground service). Closed SOS incidents lose positions and phone numbers after `sos_policy.locationRetentionDays` (90). Export and account deletion cover chat, SOS, cancellation and financing data. Hospital facilities need a real map pin; existing ones can be corrected (`setFacilityLocation`). zod 3 → 4.6 and lockfile updates: `npm audit --omit=dev --audit-level=high` passes.
- `TESTED`: functions typecheck; emulator suite 31 suites, 304 tests (201 before this phase). Flutter analyze: 0 errors, 125 issues (unchanged baseline); Flutter tests: 29 passed, 2 skipped (13 before). The lending journey is tested against a stand-in lender; Storage calls in chat tests use an in-memory bucket (the real Storage rules are tested on the emulator). A debug APK compiles with Flutter 3.47; a build on Flutter 3.38 itself was not run (the lock file stays resolvable there).
- `UNVERIFIED`: every new Flutter screen and admin page, on a device or browser; map tiles, location, SOS foreground service and push dialog, dialer/SMS intents, PDF opening, camera and microphone flows on hardware; push fan-out and 1-minute schedules under real load; the tracking page over a deployed URL. Nothing is deployed.
- `BLOCKED_EXTERNAL`: Play Console declaration for the SOS location foreground service; SMS provider with DLT sender and template registration; regulated lending partner, legal review and webhook; map tile provider contract; payment gateway (unchanged: refunds and compensation are recorded by staff); DPDP notice update for saved locations, SOS tracking, emergency contacts and lending.

## Business modules: attendance, payments, plans, last-minute, channels, AI (2026-11-22, branch `claude/epic-dirac-dsr4u5`)

- Guide: `docs/business/README.md`. All modules behind feature flags that start off; settings in Admin › Business Settings.
- `IMPLEMENTED` backend: QR check-in/check-out with GPS radius, late/early/mock-location flags and hospital acknowledgement; paise-accurate charges (GST on platform charges only), payment orders and append-only ledger, staff recording for the manual provider, duty-booking orders that follow the assignment; premium/AI plans, staff grants, premium-only early access (rules + server) with alerts; private standby pool, paid last-minute confirmation, first-to-accept direct confirmation, automatic close with full refund; community channels (public / invite code, text, optional voice and images, owner and platform moderation, specialty-based recommendations); OpenAI-backed AI assistant with free quota, AI plan and photo-consent gate. Firestore and Storage rules and indexes for every new collection.
- `IMPLEMENTED` admin portal: Payments (record payment / payout / refund), Premium & AI Plans (grant), Last-Minute Service (requests, standby list by date), Channel Reports, Business Settings; flag labels for the new modules.
- `IMPLEMENTED` Flutter: QR scanner with location (My Duties), Active Shifts with self-renewing QR and acknowledgement (hospital dashboard), hospital Payments, Need a doctor fast?, Premium & standby (plans, early-access duties, standby dates, last-minute offers, plan payments), Community (channels, recommendations, create, join by code), channel chat with voice notes and images, HealthForce AI. New packages pinned so Flutter 3.38 still builds.
- `TESTED`: functions typecheck; emulator suite 21 suites, 201 tests (19 new workflow tests, 5 new rules tests, 17 new unit tests). Flutter analyze: 0 errors; Flutter tests pass incl. new formatting tests.
- `UNVERIFIED`: new Flutter screens and admin pages not exercised on a device or browser; camera, location, microphone and media flows untested on hardware; nothing deployed.
- `BLOCKED_EXTERNAL`: payment gateway (needs an RBI-authorised aggregator and a CA decision on intermediary vs principal); OpenAI key; DPDP privacy-notice update for AI and location.

## Client review: chat, sample data, hospital onboarding (2026-10-23, branch `phase1-completion`)

- `DEPLOYED` to doctor-c7c29: rules, indexes, 98 functions, admin portal. Sample data turned on (4 sample hospitals, 4 sample doctors, 8 open duties, 5 reviews; audited as `DEMO_WORKSPACE_SEEDED`).
- Chat between doctors and hospitals (threads opened around an application; unread counts; `messages` push category). Every user gets 4 sample chats that reply automatically, a pending offer, a completed duty with a review and inbox items; a hospital gets 4 sample chats and, once approved, a private sample duty with 3 applicants. Remove everything from Admin › Master Config › Client review sample data.
- Hospital onboarding fixed: guided steps (details, licence, submit) with live status; main facility created automatically; signing in lands hospital staff on the hospital dashboard (was always the doctor home).
- `TESTING MODE` (`REQUIRE_VERIFICATION_EVIDENCE=false` in functions/.env.doctor-c7c29): approvals rest on the registry check because no virus scanner exists; app and portal show a Testing mode notice. Revert after the client review: delete the line and redeploy functions.
- `TESTED`: 18 suites, 159 emulator tests; full walkthrough in the browser against the emulators (register hospital → admin queue → approve → re-login lands on dashboard → chats, auto-reply, applicants, selection; doctor offers, notifications).
- `UNVERIFIED`: the APK on a physical phone against production.

## Phase 1 completion — blueprint v1.1 gaps (2026-10-16, branch `phase1-completion`)

- Spec: `docs/phase1/phase1-completion-spec.md`. Launch operations: `docs/runbooks/launch-readiness.md`.
- `IMPLEMENTED` backend (Cloud Functions, all audited, rate-limited, Zod-validated):
  - Hospital roles owner / admin / recruiter / operations (`orgRoleCan`, `requireOrgPermission`); invitations by phone or verified email (7-day expiry), accept/decline, role changes (only owners touch owner/admin; last owner protected), offboarding and leaving.
  - Doctor data rights: JSON export, correction/restriction requests (high-priority `privacy` support cases), account deletion (step-up sign-in; refused with an active duty or as a sole owner; legal-hold records kept with the name removed).
  - Devices list and sign-out everywhere (refresh-token revocation); notification preferences (muted categories, quiet hours in IST; critical events always delivered; inbox always written).
  - Verification appeals: once, within 30 days, decided by a different verifier; overturning opens a new case reusing the scanned evidence.
  - Duty edits with optimistic versioning (`versions` subcollection), pay/schedule frozen once a seat is held, open applicants notified of material changes.
  - Saved searches (max 10) with one-time alerts on first publish.
  - Server-set minimum app version and maintenance mode (`appVersions/current`, edited in Master Config).
  - Daily Firestore export job (`scheduledFirestoreExport`, `BLOCKED_EXTERNAL` until `BACKUP_BUCKET` is set).
- `IMPLEMENTED` Flutter: release gate (maintenance / update-required screens), Crashlytics in release builds only with PII scrubbing, Settings › Notification preferences / Devices / Hospital invitations / Your data, hospital Team screen, duty edit sheet, appeal card in the verification centre, saved searches in the marketplace.
- `IMPLEMENTED` admin portal: Appeals queue (uphold / overturn), App release editor in Master Config, privacy category and DPDP guidance on support cases, appeal history on the case view.
- `IMPLEMENTED` CI: `.github/workflows/security.yml` (Gitleaks blocking, CodeQL, Semgrep, OSV-Scanner, ZAP baseline against the hosting emulator) and `mobsf.yml` (weekly mobsfscan + MobSF APK scan); `.gitleaks.toml`, optional `.pre-commit-config.yaml`.
- `TESTED`: Functions typecheck; emulator suite 17 suites, 146 tests passing; `phase1_completion.emulator.test.ts` covers roles, invitations, privacy, deletion, devices, preferences, appeals, duty edits and saved searches. Flutter analyze: 0 errors, 126 issues (unchanged baseline); Flutter tests pass incl. new version-compare / PII-scrub / preference tests.
- `UNVERIFIED`: the new Flutter screens have not been exercised on a device or emulator; the security workflows have not run on GitHub yet; nothing in this entry is deployed.
- `BLOCKED_EXTERNAL`: PITR, backup bucket and restore drill; incident contacts; counsel sign-off on privacy notice and retention; Play listing and data safety form (see the launch-readiness runbook).

## Security checklist hardening + admin portal v2 (2026-10-15, branch `feature/admin-rebuild-sections`)

- Spec: `docs/admin/admin-portal-v2-spec.md` (feature analysis of the reference portal, need assessment, data sources). Setup: `docs/runbooks/admin-v2-security-setup.md`.
- `TESTED` (Auth/Firestore/Storage emulators, `npm run test:emulator`): 16 suites, 125 tests (96 existing + 29 new in `admin_v2.emulator.test.ts` and rules tests). HTTP smoke test of every portal callable through the Functions emulator as super/support/verifier: 35/36 checks pass; the remaining one (caller IP in audit metadata) cannot be produced by the emulator.
- Security: staff callables require a TOTP second factor (`MFA_REQUIRED`; emulator exempt); app callables enforce App Check in production; per-user rate limiting at the callable boundary (`rateLimits`, TTL declared in `firestore.indexes.json`); `maxInstances: 20`; staff callables accept only the portal origins (CORS); denied staff calls and request IP / forwarded chain / user agent / callable are recorded in `auditLogs`; `setCustomClaims` needs a fresh sign-in, validates the reason code, refuses self-edits and audits before and after the change; public password sign-up blocked by `restrictSignUpProviders` (phone and Google only); reports filed through the rate-limited `submitModerationReport` (direct writes denied); public logos byte-checked; evidence indexer requires an active org admin; CSP/HSTS/COOP/noindex on hosting; firebase-admin 12 → 14.5 (shipped deps: 0 known vulnerabilities); CI runs `npm audit --omit=dev --audit-level=high`; Dependabot; Android release R8 shrinking.
- Admin portal rebuilt (app theme: warm canvas, ink, lime) with live-data sections: Dashboard, Attention Center, Doctor/Hospital Verification (SLA, flags, claim/release), Escalated Cases (super admin decides), Credential Renewals, Doctors, Hospitals, Duties, Reports, Duty Moderation, Audit & Compliance, Admin Activity, Admins & Roles (create staff, edit roles), System Health, Notifications (requeue), Support Cases, Master Config (verification policy), Medical Councils (trusted registries), Feature Flags, Ctrl K search, My account (password, authenticator).
- Browser-verified on the emulators (Auth/Firestore/Functions) at 1440px, 1280px and 375px, light and dark: every section renders from live data; claim, re-authentication, report resolution, duty hide and support notes exercised end to end. Fixed during verification: null/array children rendered as text, `undefined` optional fields sent as `null` (rejected by the server), unlabeled form controls, mobile horizontal overflow, CSP missing `apis.google.com` for Firebase Auth. Mobile: drawer with scrim, stacked table rows, bottom-sheet dialogs, 2×2 KPIs, 40px touch targets, safe areas, reduced motion. Note: Chrome blocks ports 5060/5061 (SIP); serve the portal on another port.
- `UNVERIFIED`: TOTP enrollment and sign-in screens against a real Identity Platform project (the emulator has no TOTP); the Android release build with R8 (no Android SDK locally).
- `BLOCKED_EXTERNAL`: Identity Platform upgrade + TOTP enablement (required before deploying: staff tools and the blocking function depend on it); App Check registration for the Android app (required before deploying the enforcing callables); malware scanner; live medical-council registry sync (no authorised API).

## Release-blocker remediation (2026-10-08, branch `fix/production-blockers-2026-10-08`)

- `TESTED` (Firestore/Storage emulator, `npm run test:emulator`): 12 Jest suites, 71 tests, 0 skipped. New suites `production_workflows.emulator.test.ts` (29 tests driving the real callables through the shared boundary) and `firestore_rules.emulator.test.ts` (5 tests). Mutation checks confirmed the new tests fail when the credential-revision, capacity-restore or membership-status fixes are reverted.
- Fixed: material credential changes revoke verification and start a new profile revision; cases are bound to the reviewed revision, and a new case opens after a decision or credential change (old decisions kept as history); cancellation reads before writing and restores capacity exactly once; an offer-expiry worker releases overdue reservations and races safely with confirmation; suspension and membership status are enforced at every callable and inside contested transactions; selection re-checks doctor verification and organization approval.
- Fixed: domain errors reach clients with their code (`details.code`); audit and outbox records commit atomically with state changes; registration uniqueness uses an atomic reservation; applications, confirmation, completion and feedback are idempotent; hospital notifications fan out to organization members with retry/lease recovery and deterministic inbox IDs; device tokens are registered server-side; consent is persisted before onboarding advances and is required by business operations.
- Client: retired the local-only Applications/Assignments demo routes (redirect to My Duties); applicants are read from `duties/{id}/applications` with snapshots; confirmation sends a retry-stable idempotency key; marketplace indexes added. Flutter analyzer reports no errors (156 warnings/infos baseline); tests 4 passed / 2 skipped (emulator-only local-login tests). Local test login now passes through the consent screen, which needs the Functions emulator.
- `BLOCKED_EXTERNAL`: malware scanner provisioning (contract in `docs/evidence-scanning.md`; approval stays fail-closed), App Check server enforcement, live cloud configuration, signed release build and real-device acceptance. Not yet done: admin MFA, specialty/qualification eligibility rules, matching-doctor broadcast alerts.

## Mobile UI redesign v2 — warm neutral, ink and lime (2026-10-13, branch `claude/task-7hs0j6`)

- `IMPLEMENTED`: replaced the blue palette with warm neutrals (`#F4F4F1` canvas, white surfaces, `#15171B` ink for primary actions/selection, `#D6F25E` lime highlight used once per screen, muted emerald/amber/rose status). `AppColorsExtension` gains `highlight`/`onHighlight`; dark theme inverts the ink accent. Cards are flat by default (no border/shadow); shadows only on the floating nav. Removed `AppColors.primary*`/`teal`, `IconTile`, `StatTile`; `DutyPostCard` replaced by `DutyRow`/`DutyList` (`lib/core/widgets/duty_row.dart`). New kit primitives: `RowGroup`, `ListRow`, `GroupLabel`, `DateBlock`, `ShiftTimeline`, `HighlightTag`, `VerifiedMark`, `InitialsAvatar`, `SheetHeader`.
- `IMPLEMENTED`: Home (live-count headline, dark hero card for the soonest-expiring pending offer, else next confirmed/in-progress shift, from `DoctorRepository.watchAssignments`; divider-separated duty rows), Search, Duty Details (pay headline, timeline, terms rows, amber slot count + ink Apply bar; Apply hidden when opened from My Duties for a non-published duty), application sheet (stays open while submitting, inline errors, same consent checkboxes), My Duties grouped Offers/Upcoming/Past, Profile sections, Settings groups, Notifications rows. Bottom nav: Home / Search / Post / Duties / Profile — same five branches; "Messages" relabelled "Duties" because `/messages` hosts My Duties (chat is still a placeholder).
- Data: duty and assignment UI maps add raw `startAtIso`/`endAtIso` and `paymentTiming` (additive). `DutyRepository.toUiMap` is public so notification taps open Duty Details with the flattened map (previously the raw document). Shift-type labels now use local time (a 9 PM duty was labelled "Day Shift"). My Duties no longer passes a hardcoded `isVerifiedOrg: true` or `endAt = startAt` to Duty Details. Settings no longer shows a hardcoded "Play Integrity Active (Production Mode)" or a no-op alerts switch; it reports the App Check provider actually activated in `main.dart`. Profile shows the doctor's own council instead of a hardcoded "Tamil Nadu Medical Council".
- Limitations: no address, selection deadline or minimum-experience fields exist on duties, so they are not shown. "Open in Google Maps" still uses the existing fixed Chennai coordinates. Hospital reviews link still opens an empty list (no source).
- `TESTED`: `flutter analyze` 0 errors (125 issues, baseline 130); `flutter test` 4 passed / 2 skipped. Rendered at 390×844 in a debug web build against local auth/Firestore emulators with seeded data, light and dark (composite: `docs/ui_redesign_preview.png`; the Search, My Duties and Profile panels predate three small follow-up spacing/colour fixes). Application submit verified only on its failure path (Functions emulator not running). Not verified on a physical Android device; hospital screens only seen empty.

## Mobile UI redesign — light native minimalism (2026-10-12, branch `claude/task-7hs0j6`)

- `IMPLEMENTED`: centralized light palette (`#F7F8FA` canvas, white cards, `#202124`/`#747983` text, `#356AE6` accent, `#E8EBF0` borders, `#F0F3F8` icon tiles, success `#24A879`, warning `#E8A23A`, error `#D9534F`); light is now the default theme (Dark/System still selectable in Settings). Radii 10/14/18/24, soft diffuse card shadows, one type family (Plus Jakarta Sans) with a defined hierarchy, and one outline icon family app-wide (rating stars stay filled).
- `IMPLEMENTED`: fully specified `ThemeData` (app bars, inputs, chips, dialogs, sheets, snackbars, switches, checkboxes, tabs, menus) plus shared primitives in `lib/core/widgets/ui_kit.dart` (section header, icon tile, info/filter chips, detail rows, stat tiles, circle icon buttons, count badge, sticky bottom action bar) and `AppSecondaryButton`/`AppSearchField`. Floating frosted bottom navigation with labelled outline icons and a soft selected pill.
- `IMPLEMENTED`: rebuilt Home (greeting, live counts, specialty chips, recommended list), Search (same text matching plus client-side shift and specialty filters), both duty detail screens (hero, stat tiles, sectioned schedule/payment/requirements, sticky apply bar), My Duties, Profile, Notifications, Marketplace, Settings, Login and Role Selection; remaining screens restyled through tokens. Fixed in passing: unreadable upload button on Verification (white text on light fill), hardcoded `AS` profile initials, raw `per_shift` labels, login overflow on short screens.
- `TESTED`: Flutter analyzer 0 errors (127 issues, down from 151; the 3 warnings are pre-existing); tests 4 passed / 2 skipped. All main screens rendered at 390×844 in a web build against local auth/Firestore emulators with seeded data (composite: `docs/ui_redesign_preview.png`). Not verified on a physical Android device; hospital screens were only seen in their empty states (Functions emulator not running).

## Admin portal username/password login (2026-10-12)

- `IMPLEMENTED` (static checks only): the admin portal no longer offers Google sign-in, and the hardcoded `doctor`/`123` client-side gate is removed. The form signs in with Firebase email/password; a bare username maps to `<username>@admin.doctor-c7c29.web.app`. Only `password`-provider sessions holding `isVerifier` or `isSuperAdmin` enter the workspace; other persisted sessions are signed out. Step-up re-authentication re-prompts for the password in a dialog instead of a Google popup. The mobile app's Google and Phone providers are untouched.
- `IMPLEMENTED`: `scripts/set-admin-login.mjs --confirm doctor-c7c29` creates or resets the admin login from an interactive terminal (password typed with echo off, never stored), enables the Email/Password provider if needed, grants `isSuperAdmin` + `isVerifier`, revokes existing sessions and writes an `auditLogs` entry. Requires `gcloud auth application-default login`.
- `TESTED`: `node --check` on both scripts; every element ID used by `admin/js/app.js` exists in `admin/index.html`; the local server serves the page with no Google markup; a failed live sign-in probe confirmed Email/Password is enabled on `doctor-c7c29`. Hosting was not redeployed.
- Fixed: `#login-screen` and `.admin-layout` `display` rules overrode the `hidden` attribute, so a successful sign-in left the login screen on top. A global `[hidden] { display: none !important; }` rule restores the toggle. Found when the first real admin sign-in (Firebase recorded the login) did not open the workspace.

## Load testing (2026-10-10, `perf/`)

- `TESTED`: JMeter (API/backend) and Locust (user simulation) load testing, completed 2026-10-11; final report in `perf/REPORT.md` (1000 concurrent users on `doctor-c7c29`, cloud test data removed and verified). Open recommendations: retry-stable idempotency keys for apply/select in the app, limits on hospital dashboard queries, cold-start policy. Full log in `perf/PROGRESS.md`, how-to in `perf/README.md`. Built and checked on the local emulator (`demo-healthforce`); the 1000-user run on `doctor-c7c29` is planned before launch.
- `TESTED` (emulator, JMeter): seed/cleanup tooling (1,075 `loadtest_` accounts, 75 hospitals, 600 duties; cleanup leaves Firestore and Auth empty); functional plan 44/44 over the HTTP callable transport (lifecycle, idempotency replays, tenant/role checks, Firestore rules, validation); double-booking races (30 selections for one seat; 20 hospitals selecting one doctor) produced exactly one assignment in 4/4 runs, verified in the database; baseline load at 1/10/50 users with 0 errors in about 120k requests.
- `TESTED` (emulator, Locust): user simulation in `perf/locust/` with doctors (85%), hospital staff (13%) and admins (2%) doing what the app's screens do, with human pauses. 50 and 100 users for 5 minutes each: 0 failures in 5,958 requests; the apply → select → confirm → contact flow completed between simulated users; `npm run verify` (new) confirmed seats add up and no doctor is double-booked. Clean-up now also removes duties posted during a run (they have auto IDs).
- `IN_PROGRESS` cloud run: deployed the current backend (functions, rules, 20 indexes) and seeded `doctor-c7c29`; cloud smoke test passed 44/44. Finding: callables ran in `us-central1` while Firestore is in `asia-south1`, so database calls took 1.6–6.6 s. Fixed (functions, Flutter app via `BackendConfig.functions`, admin portal, load-test endpoints all on `asia-south1`) and deployed; cloud smoke test re-run 44/44 in 20 s instead of 91 s, warm calls 0.1–0.25 s.
- `TESTED` (cloud, Locust): 1000 concurrent users for 10 minutes on `doctor-c7c29`: 74,097 requests, p50 88 ms / p95 200 ms / p99 410 ms, 4 transport-level connection closes (0.005%), 0 application errors; integrity check passed (353 confirmed assignments, no double booking). Spike and soak runs not yet done.
- Fixed finding: under seat contention, Firestore `ABORTED` (transaction lock timeout) reached clients as generic `INTERNAL_ERROR`. `toCallableError` now maps it to `CONCURRENT_UPDATE` (callable `aborted`, HTTP 409). `TESTED`: unit test `callable_errors.test.ts`; emulator suite 13 suites / 75 tests; 4 re-run races (the timeout recurred once and all losers got 409 `CONCURRENT_UPDATE`). Production frequency to be confirmed on the cloud run.

## Deployment review (2026-10-08)

- `IN_PROGRESS`: deployment readiness review of the current local changes is recorded in `docs/deployment-review-2026-10-08.md`. This snapshot is not production ready; earlier `TESTED` labels do not certify live workflows.
- Current verification: Functions TypeScript build passes; Jest has 30 passing tests, 7 skipped tests and one suite that cannot compile because it imports the deleted verification service. A separate real Firestore/Storage emulator run passes all 7 rules tests.
- Flutter analysis exits nonzero with 162 findings. Widget tests have 2 passes, 1 skip and the obsolete counter smoke-test failure. No real-device or authenticated verifier acceptance run was performed.
- Open release blockers include applicant collection mismatch, missing assignment confirmation idempotency key, marketplace indexes, evidence approval race/scanner setup, notification recovery, and real callable/concurrency acceptance coverage. External production setup remains unverified.
- Published branch: `codex/deployment-readiness-2026-10-08` in `Geerthan-S/App`. Initial office-account access was rejected; the owner subsequently authorized personal `Geerthan-S` authentication, which was verified before pushing. This checkout's Git credential username is scoped to `Geerthan-S`.

**Legend:**
- `NOT_STARTED`: Feature is defined but implementation has not begun.
- `IN_PROGRESS`: Code is actively being authored and integrated.
- `BLOCKED_EXTERNAL`: Blocked by external third-party credential or manual Firebase Console configuration.
- `IMPLEMENTED`: Code, data models, functions, security rules, and error handling exist.
- `TESTED`: Verified with automated unit, widget, security rules, or integration tests.

---

## Phase 1 Milestones

| Milestone | Feature Domain | Status | Key Files / Collections | Functions & Rules | Tests | Limitations / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **M0** | Baseline Governance & ADR | `TESTED` | `CONSTITUTION.md`, `AGENTS.md`, `docs/`, `ADR-001` | N/A | Review complete | Comprehensive architectural mapping |
| **M1** | Flutter Scaffold & Design System | `TESTED` | `lib/core/`, `android/`, `firebase.json` | Baseline config | Flutter static check | Package `com.geerthan.healthcareworkforce` |
| **M2** | Phone OTP Auth & User Profile | `TESTED` | `lib/features/auth/`, `users/{uid}` | `onUserCreate`, `recordConsent` | Auth unit tests | Live SMS requires Firebase Phone Auth enabled in console |
| **M3** | Doctor & Hospital Onboarding | `IN_PROGRESS` | `lib/features/doctor_profile/`, `lib/features/hospital/`, `doctors/`, `organizations/` | `submitDoctorProfile`, `createOrganizationDraft`, `getMyOrganizations`, `addFacility` | Profile validation and local rules tests | Hospital profile now uses real organization/facility records; end-to-end authenticated hospital onboarding is not yet tested. |
| **M4** | Verification Engine & Storage | `IN_PROGRESS` | `lib/features/verification/`, `verificationCases/`, `verificationChecks/`, `verificationDocuments/` | Manual review, evidence index trigger, signed-read gate | Unit and local Storage emulator rules tests | Upload metadata/hash/signature checks are local; malware scanning and approved registry sources are external and approval remains fail-closed. Live Storage bucket is unconfirmed. |
| **M5** | Duty Marketplace & Requirements | `TESTED` | `lib/features/duty_marketplace/`, `duties/` | `createDuty`, `publishDuty` | Marketplace filter tests | Server-validated cursor pagination, Draft->Validate->Preview->Publish, geospatial |
| **M6** | Application Submission & Snapshots | `TESTED` | `lib/features/applications/`, `duties/{id}/applications` | `applyToDuty`, `shortlistApplication` | Application tests | Immutable review snapshots, terms acknowledgement, duplicate prevention |
| **M7** | Atomic Selection & Concurrency | `TESTED` | `assignments/`, `doctorSchedules/`, `configuration/offer_policy` | `atomicSelectDoctor`, `confirmAssignment`, `cancelAssignment` | `atomic_selection.test.ts` | 25-Client concurrency race & double-booking protected; centralized 12hr offer expiry |
| **M8** | Notification Outbox, Complete & Ack | `TESTED` | `notificationOutbox/`, `inboxNotifications/` | `processNotificationOutbox`, `completeAssignment` | Outbox worker tests | Leased outbox dispatcher & dead-letter queue; structured feedback & payment ack |
| **M9** | Admin Web Portal & Observability | `IN_PROGRESS` | `admin/`, `auditLogs/`, `configuration/` | Firebase Auth, live verifier callables and decision endpoint | Syntax/build checks; unauthenticated Hosting render | Demo records removed. Authenticated reviewer browser flow, MFA enrollment, full audit UI, and hospital evidence review remain unverified/incomplete. |
| **M10** | Security Hardening & End-to-End | `IN_PROGRESS` | `firestore.rules`, `storage.rules`, `functions/tests/` | Deny-by-default rules | Local Storage emulator rules tests and unit tests | Doctor evidence create is case-bound and client reads denied locally; deployment, production permissions, end-to-end evidence review, and penetration testing remain open. |

---

## Phase 2 Modules (Disabled by Default)

| Capability | Status | Flag Key | Firestore Collections | Notes |
| :--- | :--- | :--- | :--- | :--- |
Re-checked against the code on 2026-12-05. Earlier rows said `IMPLEMENTED` for every module, but four of them have no code at all.

| Capability | Status | Flag Key | Firestore Collections | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Availability Calendar** | `IN_PROGRESS` | `phase2_availability_enabled` | `availabilityRules`, `availabilityExceptions` | One callable (`createAvailabilityRule`); no app UI |
| **Last-Minute Alerts** | `NOT_STARTED` | none | `dutyMatchCandidates` | No code; saved-search alerts cover part of it |
| **Duty History & Wallet** | `NOT_STARTED` | none | `assignments`, `paymentAcknowledgements` | Rules entry and type only |
| **Reliability Dimensions** | `NOT_STARTED` | none | `reliabilitySnapshots`, `reliabilityDimensions` | Rules entry only. Needed for the Phase 1 profile track record (see `docs/product/meeting-2026-12-05-phase1-scope.md`) |
| **Replacement Engine** | `IN_PROGRESS` | `phase2_replacement_enabled` | `replacementRequests`, `replacementCandidates` | One callable (`requestDutyReplacement`); no candidate matching, no app UI |
| **Disputes & Appeals** | `IN_PROGRESS` | `phase2_disputes_enabled` | `disputes`, `disputeEvidence`, `appeals` | `openDispute` callable only; verification appeals are separate and done |
| **Entitlements Infrastructure** | `NOT_STARTED` | none | `plans`, `entitlements`, `entitlementEvents` | No code. Prerequisite for the "assured duty" deposit idea |

## Local Android Setup Verification (2026-10-02)

- `TESTED`: Remote branches fetched; active branch `feature/error-pages-and-connectivity-v2` at `4aa972d` already contains `main` and `feature/ui-redesign-and-verification-updates`. Both merge checks were already up to date. No changes pushed.
- `TESTED`: Android Studio opened A:\App with Flutter/Dart plugins and main.dart run configuration. SDK, AVD, IDE plugins/caches/logs, Pub cache, and Gradle cache configured on A:. Existing Flutter SDK and Java 17 reused.
- `TESTED`: Final debug APK built with Gradle 8.14.1, AGP 8.11.1, Kotlin 2.2.20, and NDK 28.2.13676358. APK installed on HealthForce_API36; MainActivity resumed and Firebase initialization confirmed in startup logs.
- Static analysis: no errors; 14 warnings and 162 informational findings remain. Existing starter-counter widget test fails due to missing Firebase test setup and obsolete expectations; it is not a valid application smoke test.
- Emulator 37.1 stalled during boot; updated to stable 37.2.12 (download SHA1 verified). First boot showed Android system/System UI not-responding dialogs. Application launch is verified; emulator stability and full end-to-end workflows are not certified.
- Live Phone OTP, Google sign-in, Play Integrity, and backend workflows were not tested in this setup run; existing external setup requirements remain applicable.
- Setup and restart instructions: docs/local-android-setup.md, launch_emulator.bat, run_app.bat.

- Final follow-up: Android Studio Run completed on HealthForce API36. Active debug session and hot reload controls were visibly verified; Firebase initialized in the IDE run console. After the higher-memory/DNS restart and clearing system dialogs, the unobstructed sign-in screen was verified. DNS lookup/ping to fonts.gstatic.com passed. Long-term emulator stability and real authentication are still untested.

## Firebase connection audit (2026-10-02)

- `TESTED` (console inspection only): Signed-in account initially opened doctor-c7c29; ownership was not verified. Subsequent reload and project-list navigation failed with an app-list permission/project existence error. Android app ID/package match local Firebase configuration. Google and Phone providers are enabled.
- `IMPLEMENTED`: User supplied a screenshot confirming debug SHA-1 registration and a fresh google-services.json. The file matches doctor-c7c29 / com.geerthan.healthcareworkforce and contains this computer's debug certificate plus a web OAuth client. Copied to android/app/google-services.json; Flutter Firebase options match. Debug APK rebuilt successfully and installed on emulator-5554. Actual Google account sign-in remains untested; SHA-256 / release and Play app-signing certificates remain separate setup steps.
- `BLOCKED_EXTERNAL`: Default Storage bucket is not provisioned. User delegated location choice; Mumbai is intended if available. Project access failure currently blocks setup; previous setup dialog offered US-EAST1 and other locations. Do not enable test-mode public access.
- `IMPLEMENTED` locally: Evidence uploads now use authenticated UID, existing doctor verificationCaseId, random object names, correct JPEG MIME type, and file-size validation. Failed uploads propagate errors instead of fabricated success. Offline registration verification no longer fabricates approved matches. Removed sample attached evidence and placeholder upload identities.
- `IMPLEMENTED` (static check only): Changed Dart files analyze without errors; 2 warnings and 12 informational findings remain. No live Google login or Storage write/read test yet. Firebase CLI has no authorized account.
- `BLOCKED_EXTERNAL`: Existing Storage rules allow cross-tenant evidence access and require hardening plus emulator verification before deployment. Existing verification Functions need authorization review and evidence metadata registration before calling uploads review-ready. Admin portal is still a demo; no production admin connection claimed.

- `BLOCKED_EXTERNAL` (2026-10-02 follow-up): Certificate Save failed; refreshed settings and reopening doctor through the signed-in project list both showed "The project does not exist or you do not have permission to list apps in the project". No certificate registration, bucket creation, rules deployment, or new config download is claimed. Evidence: A:/DevTools/firebase-access-error.jpg.

- `TESTED` (build/install only): Refreshed Firebase Android configuration passed project/package/certificate checks, flutter build apk --debug --no-pub succeeded, and adb install -r reported Success. Storage provisioning, real Google sign-in, and evidence access controls are not certified by these checks.

## Local automatic test login (2026-10-02)

- `IMPLEMENTED`: Debug-only LOCAL_TEST_LOGIN flag changes Get Verification OTP to authenticate a disposable local Firebase email/password tester account and navigate to Home without phone input or SMS.
- Isolation: test mode initializes demo-healthforce, maps Auth/Firestore/Storage/Functions to local emulator endpoints, and rejects the test login unless the Firebase app project is demo-healthforce. kDebugMode prevents release activation even if the flag is supplied. Default builds retain normal phone verification.
- `TESTED`: Widget tests verify blank-number test login navigation and emulator-failure error handling. Default-build widget test verifies phone validation still blocks blank input and never invokes test login. Auth Emulator account creation and repeat password sign-in passed via its API.
- Local Auth, Firestore, and Storage emulators are running. Cloud Functions are not running; features requiring them remain unavailable. No claims/admin access or real OTP verification is fabricated.
- Launch scripts: start_test_services.bat then run_test_app.bat. Details: docs/local-test-login.md.
- `TESTED` (build/install): Final debug test APK rebuilt and adb install -r returned Success on emulator-5554. Widget flow and local Auth API were verified; manual tapping on the Android device itself is not yet verified.

### Android test login startup repair

- User screenshot reproduced a local-login failure even with emulator services listening. Android process logs showed core/duplicate-app: FirebaseInitProvider had initialized the live default project before Flutter attempted demo-healthforce initialization.
- `IMPLEMENTED`: Debug manifest removes FirebaseInitProvider and allows cleartext only to local emulator addresses. Flutter Firebase service initialization is shared with the Android integration test. Release manifest is unaffected. compileSdk increased to 36 for the SDK integration_test plugin; targetSdk remains unchanged.
- `TESTED` on emulator-5554: integration_test/local_test_login_test.dart passed. It initializes the actual Firebase clients, signs out to start at Login, taps Get Verification OTP, verifies the Firebase app project is demo-healthforce and currentUser email is the local tester, and confirms Login is left. No mocked authentication is used in this test.
- `TESTED`: Final normal debug APK rebuilt and installed successfully after removing the integration test runner. Local emulator services remain running; release authentication behavior is unchanged.

## v1.1 blueprint adaptation (2026-10-02)

- Product direction: use `Healthcare_Workforce_Ecosystem_Master_Blueprint_v1.1_Final.pdf` for updated scope and flows, while retaining the Firebase architecture by explicit user choice. See `docs/blueprint-v1.1-gap-review.md`.
- `TESTED` locally: doctor evidence Storage rules now require an authenticated owner, a matching reviewable verification case, an approved file type and size, and create-only object paths. Direct client reads are denied. Four tests passed against the Auth/Firestore/Storage emulators; Cloud Functions build and 39 tests passed.
- `IMPLEMENTED` locally: manual source adapter no longer fabricates a successful council match; requesting a registration check leaves the case pending manual review. Case creation and submission require subject ownership, and verifier approval requires recorded official-source comparison fields. Doctor screen copy no longer promises an automatic official match or a fake appeal submission.
- `IN_PROGRESS`: verification still lacks evidence metadata registration, content screening, official-source reviewer workflow, second review for high-risk cases, persistent evidence list, and real end-to-end case decision testing. The screen now subscribes to persisted case status. Submission and decision revalidate state in transactions; the decision audit is atomic with the decision, while creation/submission audits remain separate.
- `IN_PROGRESS`: admin browser is explicitly labeled demo data. Firebase Auth, custom-claim routing, MFA, live verifier queue, audit view, and hospital verification UI remain unconnected.
- `BLOCKED_EXTERNAL`: production Storage bucket and rules deployment are still not confirmed. No production Firebase writes or deployment occurred in this update.

## Production-readiness continuation (2026-10-02)

- `IMPLEMENTED` locally: Storage finalize trigger indexes doctor evidence with deterministic document IDs, size/content-type/file-signature validation, SHA-256, and `pending`/`rejected` scan status. Evidence preview and approval require `clean`; no malware scanner is configured, so approval remains blocked rather than implying a scan occurred.
- `IMPLEMENTED` locally: Real verifier portal replaces all hardcoded sample cases. Firebase Auth/custom claims gate the queue; callable functions return case details and decisions; a recent reauthentication is requested on decision. Approval also requires a fresh official-source record and exact hostname in `configuration/approved_registry_domains.value`. A missing approved list denies approval.
- `IMPLEMENTED` locally: Android target API 36, App Check activation, and release signing fail-closed without `android/key.properties`. A debug APK built successfully using A: caches/temp. Release AAB build failed with the intended missing-key message.
- `TESTED` locally: Functions TypeScript build, 44 tests including Storage/Firestore emulator rules and file-signature checks; targeted Flutter analysis had no errors/warnings; verifier sign-in page rendered on local Hosting. No authenticated admin action or end-to-end evidence scan was verified.
- `IMPLEMENTED` locally: Hospital profile sample data and fake license-upload success were replaced with server-backed organization creation/listing, facility creation, case submission, private license upload and persisted case status. Organization evidence create is membership/case-bound in Storage rules and indexed as pending scan. Doctor/user/organization/facility/membership client writes are now denied by Firestore rules; server functions own these transitions.
- `BLOCKED_EXTERNAL`: Firebase CLI has no authorized account. The signed-in browser listed `doctor` but opening it showed “This project does not exist or you do not have permission to view it.” Production Storage bucket/billing is unconfirmed; no trusted malware scanner/MFA/official-source allowlist is configured; client-owned Play signing/account setup is pending. See `docs/production-readiness.md`.

## Verifier identity setup (2026-10-02)

- `IMPLEMENTED` externally: `geerthanl28@gmail.com` authorized the Firebase CLI for `doctor-c7c29`. The HealthForce Verifier Workspace web app was registered and its public web configuration added to `admin/firebase-config.json` for local preview. The account exists as an email-verified Google provider user in Firebase Authentication.
- `TESTED` live configuration: Cloud Firestore default database was created in Mumbai (`asia-south1`), and `firestore.rules` compiled and deployed to `doctor-c7c29`. The Google account's Firebase Authentication record has `isVerifier: true`; a separate read confirmed both `CUSTOM_CLAIMS_GRANT_REQUESTED` and `CUSTOM_CLAIMS_SET` records in `auditLogs`. Existing custom claims were preserved.
- `BLOCKED_EXTERNAL`: The local browser tool blocked further testing of the localhost verifier page, so a successful signed-in admin session is not claimed. Cloud Functions and Hosting are not deployed, Storage/MFA/malware scanning remain unconfigured, and the portal is not production ready.
