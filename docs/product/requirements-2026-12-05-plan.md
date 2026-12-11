# Requirements from the 5 Dec 2026 meeting: what exists, what is missing, the plan

Status: **waiting for approval.** No code has been written for this plan.
Checked against branch `phase1-completion` (with its uncommitted changes) on 2026-12-11.

## Stack

| Part | Technology |
|---|---|
| App | Flutter (Android, `com.geerthan.healthcareworkforce`), Riverpod, go_router, clean-architecture folders under `lib/features/*` |
| Backend | Firebase Cloud Functions v2 in TypeScript (asia-south1), Firestore, Auth, Storage, FCM, Remote Config feature flags |
| Admin | Browser portal in `admin/` (ES modules, vanilla CSS), Firebase Auth with staff custom claims and step-up re-authentication |
| Payments | Razorpay Checkout plus direct merchant UPI confirmed by bank-alert email; `razorpayWebhook` checks the signature |
| Security | Deny-by-default Firestore and Storage rules; all contested writes run in server transactions; App Check; audit log |

## Current data model (main Firestore collections)

- `users`, `doctors`: account, consent, doctor profile, verification state.
- `organizations` (`organizationType`: hospital, clinic, nursing_home, solo_practice), `facilities` (with a GPS pin), `organizationMembers`.
- `duties`: posted shift with `amount`, specialty, times, headcount, status.
- `applications`: a doctor applying to a duty.
- `assignments`: the booking. Statuses are selected, confirmed, in_progress, completed, cancelled, expired, replaced, disputed and closed. Holds `termsSnapshot` (agreed amount and times) and `cancellationReason`.
- `attendance`: QR and GPS check-in and check-out, with discrepancies such as `LATE_CHECK_IN`.
- `feedback`: one review per side per assignment (`rating`, `comment`, `lowRatingReason`).
- `cancellationRequests`: mutual cancellation with a reason code and a compensation offer.
- `paymentOrders`: booking-fee orders and manual payment records.
- `subscriptions`: premium and AI plans.
- `conversations`: duty chat, open until a day after the shift.
- `moderationReports`, `supportCases`, `auditLogs`, `configuration/*` (admin-editable policies).

## Each requirement against the code

Key: ✅ built · 🟡 partly built · ❌ missing

### 1. Profile review before accepting
| Item | State | Notes |
|---|---|---|
| Tap the poster's name to open a profile | 🟡 | Duty details opens the hospital profile. A solo doctor who posted a duty shows as an organization, not as a doctor profile. |
| Member since | ❌ | Not returned by `getDoctorPublicProfile` / `getHospitalProfile` |
| Counts: posted, completed, cancelled | 🟡 | Completed, upcoming and cancelled counts plus a cancellation rate exist. **Posted** is missing on both sides. |
| Average rating and recent reviews | ✅ | |
| Payment track record | ❌ | Depends on section 4 |
| Per-duty history with status lines | 🟡 | The profile shows the last 3 duties with late check-in minutes. There is no full list, no "delayed by N days", no payment status, and **cancellation reasons are hidden on purpose** ("reasons stay private"). |
| Accept / Call from the profile | ❌ | The phone number is shown only after the booking is confirmed (`getAssignmentContact`). |

### 2. Reviews and ratings
| Item | State | Notes |
|---|---|---|
| 1–5 stars, only between the two parties, only after completion, one each | ✅ | `submitFeedback` |
| Reason required for 1–3 stars | ✅ | Added 2026-12-11 |
| Short questions (punctuality, professionalism, payment on time) | ❌ | |
| Optional comment | 🟡 | The comment is **required** today |
| Prompt both sides when the duty is completed | 🟡 | There is a "Leave a review" button, but no notification |
| Rating used in search ranking and filters | ❌ | |
| Known bug | ❌ | From the security audit: a hospital with several staff can post several reviews for one duty |

### 3. Cancellation rules
| Item | State | Notes |
|---|---|---|
| Reason when cancelling after accepting | 🟡 | Mutual cancellation uses a reason picked from a list. Direct `cancelAssignment` falls back to `CANCELLATION_REQUESTED`. There is **no written reason with a minimum length**. |
| Cancelled count on the profile | ✅ | |
| Lower standing | ❌ | No standing score |
| Penalty within a window, as a percentage | 🟡 | `cancellation_policy.compensationTiers` gives a percentage by hours before start, but **only the poster owes it**, and the money is paid outside the app |
| The same rules for both sides | ❌ | Doctor side has no penalty |

### 4. Payments
| Item | State | Notes |
|---|---|---|
| Agreed rate shown | ✅ | |
| Overtime pay agreed by both sides | ❌ | |
| Duty pay status: pending, paid on time, paid late | ❌ | Duty pay goes directly between the parties and is not tracked |
| ₹49 per booking from each side through Razorpay | ✅ | Struck to ₹0 at launch; admin can switch it on |
| Webhook signature check | ✅ | |

### 5. Prime and Assured duties
| Item | State | Notes |
|---|---|---|
| Subscription plan | 🟡 | `subscriptions` with plans in config, sold by manual UPI. **Flag off for v1**, because Play policy requires Google Play Billing for app perks. |
| 1-hour early access | ✅ | `earlyAccessMinutes`, configurable |
| Location filtering perk | 🟡 | Radius alerts exist; the search filter doesn't |
| Deposit | ❌ | |
| Assured badge | ❌ | |
| Pay held by the platform and released after both confirm | ❌ | **Deliberately not built.** Holding a doctor's pay is payment aggregation and needs an RBI-licensed partner (see question Q3). |
| Compensation from the canceller's deposit | ❌ | |

### 6. GPS check-in, timing and search
| Item | State | Notes |
|---|---|---|
| GPS check-in within 10 m, plus QR | ✅ | Built and tested on 2026-12-11 |
| Check-out and timing report | 🟡 | Check-in and check-out are recorded and late check-in shows on the profile. There is no per-duty timing report screen. |
| Search filters | 🟡 | Specialty and shift time only, filtered in the app. Distance, hospital, place and minimum rating are missing. |

### 7. Misconduct reports
| Item | State | Notes |
|---|---|---|
| Private report to admin | 🟡 | `submitModerationReport` takes a duty or user with free text and goes to the admin queue. It isn't tied to a completed duty and has no categories (substance use, misconduct). |
| Admin acts on the account | ✅ | `setAccountStatus` |

### 8. Admin panel
| Item | State | Notes |
|---|---|---|
| Export users, duties, payments, cancellations, reviews, reports | 🟡 | CSV export exists only for the audit log |
| Colleges and coaching centres as organizations or leads | ❌ | |
| Staff and roles | ✅ | Verifier, support and super-admin roles |
| Configurable values | 🟡 | Fees, cancellation tiers and subscription plans are configurable. Deposit, minimum reason length and overtime are not. |
| Leave room for a marketplace | ✅ | Feature-flag modules allow it; nothing to build now |

### 9. Security and UI
| Item | State | Notes |
|---|---|---|
| Auth, roles, server checks, webhook check, no secrets in the app | ✅ | Each new endpoint keeps the same pattern |
| New colour palette | ❌ | To be proposed before any change |

## Plan

Each phase ends with tests (unit and emulator tests for the backend, widget tests and an emulator run for the app), a short "what changed" note and screenshots. Phases follow your order. Days are working-day estimates.

**Phase A: profile review (section 1), about 2 days**
- Add `memberSince` and `posted` counts to both public profiles, and a `getProfileHistory` callable that pages the full per-duty history with these status lines:
  - Completed on time.
  - Completed, delayed by N days.
  - Cancelled, with the reason (depends on Q6).
  - Payment pending (once phase D lands).
- Show a solo doctor who posts a duty with the doctor profile.
- Add Accept / Call buttons on the profile screen when it is opened from a duty (Call depends on Q8).

**Phase B: reviews (section 2), about 1.5 days**
- Add 3 question scores to `submitFeedback`: punctuality, professionalism, and payment on time (doctor side) or clinical work (hospital side). Make the comment optional. Keep the reason for 1–3 stars.
- Fix the multi-staff duplicate-review bug: one review per organization per duty.
- Send a "Rate your duty" notification to both sides when a duty is completed.
- Keep a rating average on the org and doctor stats docs, for search.

**Phase C: cancellation (section 3), about 2 days**
- Require a written reason of at least N characters (admin-configurable) on every cancellation after acceptance, by either side.
- Make the penalty window and percentage the same for both sides and configurable.
- Penalty and fee collection depend on Q4. They will be recorded as a **due** amount that must be paid before the next booking.
- Add a standing score: a simple formula from the cancellation rate and the rating, shown as a label on profiles and used in search ranking.

**Phase D: payments (section 4), about 2 days**
- Overtime: one side proposes extra hours and pay, the other accepts, and the agreed total updates in the booking's terms. This needs both sides' consent and is checked on the server.
- Duty pay status:
  - The hospital marks the duty "paid" and the doctor confirms "received".
  - The due date is completion + X days (configurable).
  - The status is computed as paid on time or paid late by N days, and it feeds the profile.

**Phase E: GPS timing and search (section 6), about 1.5 days**
- Add a timing report on each completed duty: scheduled time against actual check-in and check-out, and hours worked.
- Move search to a server callable with filters for distance (from the facility pin), hospital, city and minimum rating, ranked by standing and distance.

**Phase F: misconduct reports (section 7), about 1 day**
- Add a "Report privately" action on a completed duty with categories: substance use on duty, harassment, unsafe practice, fraud, other.
- Only the two parties of that duty can file. The report goes to the admin queue only, with account actions from there.

**Phase G: Prime and Assured (section 5), about 4–6 days, depends on Q2 and Q3**
- Prime sold through Google Play Billing, with server-side purchase verification.
- Perks driven by config: Assured badge, early access, location filter.
- A deposit held through a licensed provider (Razorpay Route on-hold transfers, or an escrow product).
- Assured duties: the pay is collected up front and released when both sides confirm completion. A cancellation compensates the other side from the canceller's deposit.

**Phase H: admin (section 8), about 2 days**
- CSV export for users, duties, payments, cancellations, reviews and reports, server-generated, super-admin only and audit-logged.
- New organization types `college` and `coaching_centre`, plus a simple leads list (name, contact, stage, notes).
- Config editors for all new values: reason length, penalty, overtime, deposit and Prime price.

**Phase I: UI pass (section 9), about 2 days**
- Propose 2–3 palettes with sample screens, then apply the one you pick through the existing design tokens (`AppColors` and the admin CSS variables).

Total: **about 18–21 working days**, with phase G the largest and most uncertain.

## Open questions (answers needed before starting)

1. **Name:** the brief says "Helpforce", but the app and store listing say "HealthForce". Should the app be renamed?
2. **Prime and launch scope:**
   - On 9 Dec we agreed that v1.0 ships without premium plans, and that perks sold in the app must go through Google Play Billing.
   - Your note says all of this "must be there for the first phase". Should Prime and Assured block the first Play Store launch, or come in the first update?
3. **Holding money (Assured, deposit, escrow):**
   - Holding a doctor's pay or a deposit needs an RBI-licensed partner. The options are Razorpay Route with on-hold transfers, or a bank escrow.
   - This needs your Razorpay account approved for Route and a CA's check. Should I build on Razorpay Route?
4. **Cancellation penalty:**
   - 50% of what: the duty pay or the booking fee?
   - Who receives it: the other party or the platform?
   - Without a deposit there's no money to take it from. Is "a due amount that blocks the next booking until paid" acceptable?
5. **Cancellation reason:** what is the minimum length? (I suggest 30 characters.) Should we keep the reason list as well?
6. **Showing cancellation reasons publicly:** the current design hides them, because some are medical ("illness", "family emergency"). Should the written reason be public, or only a category ("personal", "schedule", "hospital cancelled")?
7. **Review comment:** should it become optional now that the question scores carry the detail?
8. **Call before accepting:** phone numbers are shared only after confirmation, to stop spam and poaching. Should "Call" before accepting be in-app chat instead, with the number after confirmation?
9. **Payment due date:** how many days after the duty counts as "on time"?
10. **Colleges and coaching centres:** are they organizations that post duties, or only sales leads the admin tracks?
11. **Admin roles:** are the current verifier, support and super-admin roles enough, or do you need a finance role for payments and exports?

## Build result (2026-12-11)

All phases A–H built locally; see `IMPLEMENTATION_STATUS.md`. The open questions were answered with the
plan's defaults (listed in the hand-over). Phase I is a proposal only:

## Palette proposals (phase I, not applied)

The current palette is ink `#15171B`, lime `#D6F25E` highlight, warm canvas `#F4F4F1`. Each option keeps the
same status colours (emerald, amber, rose) so badges stay readable.

| | A. Keep, calmer accent | B. Clinical teal | C. Deep navy |
|---|---|---|---|
| Primary / hero | `#15171B` ink | `#0F3D3E` deep teal | `#14213D` navy |
| Accent / highlight | `#B9E4C9` mint (replaces lime) | `#2BB3A3` teal | `#F2B84B` saffron |
| Canvas | `#F4F4F1` | `#F3F7F6` | `#F5F6FA` |
| Surface | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` |
| Secondary text | `#6B6E75` | `#5B6B6A` | `#5C6475` |
| Feel | Same app, softer | Healthcare, trustworthy | Professional, high contrast |

Applying one is a change to `lib/core/design_system/app_colors.dart` (light and dark sets) and the admin CSS
variables; check contrast (WCAG AA, 4.5:1 for text) on the accent before choosing.
