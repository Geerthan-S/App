# Implementation brief: doctor-only first launch

You are working in the HealthForce repository (duty marketplace for doctors in India).
You have no prior context, so read this whole brief before writing code.

## The product decision

The first launch has **no hospitals**. Every user is a doctor. A doctor can:
- **post** a relief duty (someone to cover their shift at the place they work), and
- **apply** for duties other doctors posted.

Hospitals come back in the second update. So **hide** every hospital surface behind one switch rather than deleting the code.

New user flow:
1. Sign in with phone OTP → accept terms (unchanged).
2. **Complete the profile.** Every required detail is collected before the user can enter the app. There is no role selection.
3. **Enter the app normally.** Home, search, the posting area, My Duties and Profile are all visible and browsable.
4. **Posting and applying stay locked until verification.** Verification is done from **Settings › Verification** (the existing verification centre). Every locked action shows "Get verified to post / apply" with a button to that page.

## 0. Ground rules

- Read `AGENTS.md`, `CONSTITUTION.md`, `IMPLEMENTATION_STATUS.md` and `docs/business/README.md` first.
- Work on branch `feature/next-phase-trust-safety`: pull it first; it contains WP1 (solo practice). Do this brief **before** WP2–WP7 of `docs/business/next-phase-implementation-prompt.md`. When you continue with those, read "poster" wherever that brief says hospital (see section 5).
- Get this brief from GitHub if it is not on your branch: `git fetch origin && git show origin/claude/epic-dirac-dsr4u5:docs/business/doctor-only-launch-plan.md`. Copy it into `docs/business/` on your branch in the first commit.
- Stack: Flutter Android app (`lib/`, Riverpod, GoRouter); Cloud Functions v2 in strict TypeScript (`functions/src/`); Firestore/Storage rules and indexes; admin portal in vanilla ES modules (`admin/js/`).
- Match the existing style: single quotes, 2-space indent, same comment density. Never deploy. Never commit secrets.
- One commit per step below, each with green checks. Push after each commit.

### Checks before every commit

```
cd functions && npm ci && npm run build
firebase emulators:exec --only auth,firestore,storage --project demo-healthforce "npx jest --runInBand"
cd .. && flutter pub get && flutter analyze --no-fatal-infos --no-fatal-warnings   # 0 errors
flutter test
```

- Keep `pubspec.lock` resolvable on Flutter 3.38 (`sdks: flutter: ">=3.38.0"`).
- Existing tests must keep passing. Where a test asserts hospital behaviour, keep it running with `hospitals_enabled` switched on in that test, rather than deleting it.

## 1. How the code works today (what you will change)

- **Duties belong to organizations.** `duties/{id}.organizationId`; members live under `organizations/{orgId}/members/{uid}` with roles. Branch locations are in `organizations/{orgId}/facilities/{id}.geo`.
  - Notifications to the poster use `enqueueNotification({ targetOrganizationId })`, which reaches the org's owner/admin members.
  - Selection, QR attendance, contacts, payments and last-minute all check org membership (`isActiveOrgMemberInTx`, `requireOrgPermission`).
- **Keep that model.** Every doctor gets one hidden personal workspace: an organization of type `solo_practice` (added in WP1, `functions/src/hospitals/hospitalFunctions.ts`). The doctor is its owner, and their workplace is its facility. All existing selection, attendance, payment, last-minute and chat code then works unchanged, because the poster is simply the workspace owner.
- **Routing:**
  - `lib/core/navigation/onboarding_gate.dart › landingFor` sends users to `/hospital-dashboard`, `/home` or `/role-selection`.
  - Routes are in `lib/core/navigation/app_router.dart`. Bottom nav (`MainScaffold`): Home / Search / Post (`/add-post`) / Duties (`/messages`) / Profile.
- **Doctor profile:**
  - `lib/features/doctor_profile/presentation/doctor_onboarding_screen.dart` (current short form) → callable `submitDoctorProfile` (`functions/src/doctors/doctorFunctions.ts`, schema `SubmitDoctorProfileSchema` in `functions/src/shared/schemas.ts`: fullName, council, registrationNo, qualification, specialties, primarySpecialty, yearsOfExperience, preferredCities, bio).
  - `doctors/{uid}.isVerified` is the verification truth, set only by the server.
  - Verification UI: `lib/features/verification/presentation/verification_center_screen.dart`.
- **Posting:** `lib/features/add_post/presentation/add_post_screen.dart` loads `getMyOrganizations` and calls `DutyRepository.createAndPublish` (`createDuty` + `publishDuty`).
- **Hospital surfaces:**
  - App: `lib/features/hospital/**` (dashboard with applicants, selection, edit duty, active shifts, payments, last-minute button, team, invitations), plus the role selection screen.
  - Admin: Hospital Verification, Hospitals directory and hospital tiles on the dashboard (`admin/js/app.js` `NAV`, `admin/js/views/*`).
- **Callable boundary:** `domainCall` (`functions/src/shared/callable.ts`). Errors: `DomainError`. Flags: `FEATURE_FLAG_KEYS` (`functions/src/shared/platformConfig.ts`), checked with `isFlagEnabled`. The app reads flags via the `getBusinessFeatures` callable and `BusinessFeatures.load()`.
- **Tests:** `functions/tests/*.emulator.test.ts` with helpers in `functions/tests/helpers/emulator.ts`.

## 2. Steps

### Step 1 — One switch for everything hospital

- Add flag `hospitals_enabled` (default **off**) to `FEATURE_FLAG_KEYS`, `FLAG_LABELS` in `admin/js/views/config.js`, and `getBusinessFeatures`.
- Backend, when off:
  - `createOrganizationDraft` refuses every type except `solo_practice` (`FEATURE_DISABLED`, "Hospital accounts open in the next update").
  - Team invitations (`inviteOrgMember` etc.) refuse for non-solo orgs.
  - Organization verification cases cannot be created.
- Remove the separate `solo_posting_enabled` flag from WP1. Personal workspaces are core in this launch and always on. Delete the key, its label and the test cases that switch it off.
- Tests: hospital creation is refused with the flag off and still works with it on.

### Step 2 — Complete profile before entering the app

- Extend `SubmitDoctorProfileSchema` and `submitDoctorProfile`. Required:
  - full name as on registration
  - medical council
  - registration number and registration year
  - highest qualification
  - specialties and primary specialty
  - years of experience
  - **current workplace**: name, city, address, map pin (latitude/longitude)
  - preferred cities

  Optional: bio, profile photo (Storage `profilePhotos/{uid}/…`, image ≤ 2 MB, owner write, any signed-in user read), preferred shift types (morning / evening / night / full_day).

  Collect only what the product uses (DPDP data minimisation): no date of birth, Aadhaar or home address.
- On success, set `doctors/{uid}.profileComplete = true` and `users/{uid}.activeRole = 'doctor'`.
- **Create or update the personal workspace** in the same call: one `solo_practice` organization owned by the doctor (`organizations/{id}` with `soloDoctorId`, `displayName` = doctor's workplace name, `verificationState` mirroring the doctor's verification), and one facility from the workplace fields. Store the ids on `doctors/{uid}.workspaceOrganizationId` / `workspaceFacilityId`. Never create a second workspace for the same doctor.
- When the doctor's workplace changes, update the facility. Duties already posted keep their snapshot.
- App:
  - Replace `doctor_onboarding_screen.dart` with a 4-step **Profile setup**: About you → Registration → Workplace (map pin using `lib/core/utils/device_location.dart` from WP1, editable address) → Preferences.
  - Progress bar; saved per step locally; validation messages; submit on the last step.
- Router:
  - Signed-in + consented + `profileComplete != true` → always `/profile-setup`. No way into the app shell until it's done.
  - `landingFor` returns `/home` for complete profiles and `/profile-setup` otherwise. Delete the `/role-selection` route (redirect it to `/profile-setup`) and the hospital landing branch while `hospitals_enabled` is off.
- Existing users without `profileComplete`: route to `/profile-setup` prefilled from their current `doctors/{uid}` data.
- Tests:
  - backend: required fields enforced; workspace and facility created once; re-submit updates rather than duplicating; `profileComplete` set.
  - Flutter: a widget test that the router sends an incomplete profile to setup.

### Step 3 — Verification gates posting and applying (server first)

- Add `requireVerifiedDoctor(uid, correlationId)` in `functions/src/security/guards.ts` (`DOCTOR_NOT_VERIFIED`, "Get verified in Settings to continue").
- Enforce it in: `createDuty`, `publishDuty`, `updateDuty`, `applyToDuty` (already checks), `atomicSelectDoctor` (poster side), `requestLastMinuteConfirmation`, `setStandbyAvailability` (already checks), `issueAttendanceCode`, `requestSubscription`, and every channel write that already checks verification.
- Reading (home feed, search, duty details, channels list) stays open to unverified, profile-complete doctors.
- When verification is approved (`recordVerificationDecision` / auto-verification path), set the personal workspace `verificationState: 'approved'` in the same transaction. On rejection or revocation, set it back and pause the doctor's open duties (`status: 'paused'`, reason `POSTER_UNVERIFIED`), with a notification.
- Tests: unverified doctor refused on post / apply / select; verified allowed; revocation pauses open duties.

### Step 4 — Posting as a doctor

- `add_post_screen.dart`: drop the organization picker. Post into the doctor's workspace and facility (from `doctors/{uid}`). Show "Posting for: <workplace name>, <city>" with "Change workplace" → Profile edit. Unverified: the form is visible but disabled, with a banner and button "Get verified to post" → `/verification`.
- `createDuty`: store poster details on the duty so feeds don't need extra reads: `posterType: 'doctor'`, `posterDoctorId`, `posterName`, `posterVerified`, plus facility name, city and `geo`.
- Duty cards and duty details: show "Posted by Dr. <name> · <workplace>" and a verified-doctor mark instead of "Verified facility". Remove hospital wording across the app (search for "hospital"/"Hospital" in `lib/`, keep it only inside hospital-only screens).
- `getAssignmentContact`: when the org is a `solo_practice`, return the poster doctor's name and phone (from `users/{posterUid}.phoneNumber`), not organization fields.
- Reviews: after a completed duty, each doctor reviews the other ("Review Dr. X"). Map the existing feedback target types so a poster is reviewed as a doctor.
- Tests: post with no organization argument; duty carries poster fields; contact returns the poster doctor.

### Step 5 — "My Duties" gets a Posted tab (replaces the hospital dashboard)

- `/messages` (My Duties) gets two tabs: **Working** (today's content: offers, upcoming, past) and **Posted** (duties I posted).
- The Posted tab reuses the hospital dashboard pieces, with "hospital" removed from labels:
  - duty cards with status, edit (`EditDutySheet`), Review applicants sheet → Shortlist / Select;
  - `LastMinuteButton`;
  - `HospitalShiftsSection` (rename to `PostedShiftsSection`: show QR code, acknowledge, mark complete);
  - Payments (`HospitalPaymentsScreen` → `PaymentsScreen`).
- Each action uses the doctor's `workspaceOrganizationId`.
- Hide `/hospital-dashboard`, `/hospital-profile`, `/hospital-team`, `/invitations`, `/create-duty` (hospital version) and the role-selection screen while `hospitals_enabled` is off. Their routes redirect to `/home`. Settings rows for team, invitations and hospital setup are hidden. WP1's separate "solo practice" screen and Settings entry are removed: the workplace is now part of the profile.
- Home: a verification status banner while unverified ("Verify your registration to post and apply" → `/verification`). The feed shows duties from other doctors; the user's own posts never appear in their own feed.
- Tests: Flutter widget tests for the tab switch and the unverified banner; backend tests unchanged.

### Step 6 — Admin portal without hospitals

- While `hospitals_enabled` is off, hide Hospital Verification, Hospitals directory, hospital counts on the dashboard and attention items about organizations. `getPlatformConfig` already returns the flags; read them at boot in `admin/js/app.js` and filter `NAV`.
- The Doctors directory and doctor profile show the doctor's workplace, posted-duty count, applied-duty count and verification state.
- The Duties directory shows "Posted by Dr. X" instead of the organization name for solo practices.

### Step 7 — Sample data and existing data

- `functions/src/demo/demoData.ts` / `demoFunctions.ts`: change the sample workspace to sample doctors posting duties (with workplaces) instead of sample hospitals. Keep the "Sample" labelling and one-step removal.
- One staff callable `pauseHospitalDuties` (super admin, step-up): when hospitals are off, pause open duties whose organization is not a `solo_practice` (`status: 'paused'`, reason `HOSPITALS_DISABLED`), audited. Do not delete any hospital data.

### Step 8 — Docs and status

- Update `docs/business/README.md`: doctor-only launch, the `hospitals_enabled` switch, the new onboarding flow, and which screens return in update 2.
- `IMPLEMENTATION_STATUS.md`: new top entry with IMPLEMENTED / TESTED / UNVERIFIED (anything not run on a device) / BLOCKED_EXTERNAL.
- `docs/business/next-phase-implementation-prompt.md`: add a short note at the top that "hospital" in WP2–WP7 means the poster doctor (workspace owner), and that hospital-specific UI goes into the Posted tab.

## 3. Acceptance checklist

- A new user cannot reach Home without finishing the profile; there is no role selection.
- An unverified doctor can browse everything but cannot post, apply, select, show attendance codes or buy plans. Each attempt points to Settings › Verification. The server refuses with `DOCTOR_NOT_VERIFIED` even if the app is bypassed.
- A verified doctor posts a duty in two taps from the Post tab, sees applicants in My Duties › Posted, selects one, shows the QR code at the shift, and both doctors review each other.
- No hospital wording or screen is reachable in the app or admin portal while `hospitals_enabled` is off. Switching it on restores today's hospital flows (their tests still pass with the flag on).
- All checks green; every step committed and pushed separately on `feature/next-phase-trust-safety`.

## 4. Report back

Summarise what changed per step, the test counts, anything you could not verify, and any decision you had to make that this brief did not cover. Do not open a pull request unless asked.

## 5. Substitutions for WP2–WP7 afterwards

| WP brief says | Read as |
| --- | --- |
| hospital / poster / organization | the posting doctor's personal workspace (owner = poster doctor) |
| hospital dashboard UI | My Duties › Posted tab |
| hospital profile disclosure (cancellation rate) | poster doctor's public profile |
| hospital duty desk alerted (SOS) | the poster doctor |
| solo practice flag (`solo_posting_enabled`) | removed; workspaces are always on |
