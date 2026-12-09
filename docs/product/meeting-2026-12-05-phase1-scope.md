# Meeting notes: Phase 1 scope (2026-12-05)

Source: 4 WhatsApp voice notes (13:28, 13:41, 13:46, 13:52), about 19 min, Tamil/English.
Machine-transcribed with whisper-small and translated to English. Quality is rough, so **confirm the items marked (?) with the team**.

Direction: Phase 1 ships a limited set of features, but the foundation must let new modules switch on one at a time (the Remote Config feature flags in `FEATURE_FLAG_KEYS` / `phase2_*` already do this).

## 1. Duty post → accept flow
- Hospital posts a duty; a doctor accepts it.
- From a post, tapping the poster's or doctor's name opens their **profile with a track record**.

## 2. Profile track record (both sides)
- Counts: duties **posted**, **accepted**, **completed**, **cancelled**, over a window (about **6 months**).
- Per duty, a status line:
  - Completed **on time**, or completed **with a delay** (e.g. "delayed 2 days"). (?) This may mean late payment rather than late work.
  - Cancelled, shown in **red**.
  - **Payment status**: pending or paid.
- Show the **top 3** recent items on the profile, with a link to the full history.

## 3. Reviews and star ratings
- After a duty is completed, each side gives a **star rating and a review**.
- A review is only possible for a **completed duty between those two parties**. No fake reviews: you cannot review someone you never worked with.
- A low rating (1–3) should carry a **reason**.

## 4. Cancellation rules
- A doctor who accepted can cancel only inside a **time window** (e.g. not after X hours before the shift starts). The window is configurable.
- A **cancellation reason is required**, and the other side and the profile history can see it.
- The hospital can also cancel a post, and that counts on the hospital's record.
- Example that came up: a doctor cancels at 7–8 am on the day of the shift. That is what the window and the visible record are meant to discourage.
- Possibly a cancellation-rate threshold (around 50%) that flags a user as unreliable. (?)

## 5. Assured duty / deposit (likely **later phase**)
- Problem: ratings alone do not stop no-shows.
- Idea: a **deposit or subscription** ("prime") model. A hospital pays a deposit (about 30% of the duty fee, or a flat ₹1000) and the duty is **"assured"**. If the doctor cancels, the platform finds a replacement or compensates the hospital.
- The profile and status show "payment assured".
- This needs payments and legal review, so it is not Phase 1. It maps to the existing `phase2_entitlements_enabled` and `phase2_replacement_enabled` modules.

## 6. Attendance: check-in / check-out
- The doctor **checks in** at the hospital with **GPS location** and/or by **scanning a QR code** at the hospital. Timing is recorded as in and out.
- Late arrival or early leave is recorded, and the **actual hours worked** are shown.
- Attendance data feeds the review and feedback, and it appears on the profile ("on time" / "delayed 30 min").

## 7. Admin panel
- Shows all data: doctors, hospitals, duties, and the reports above, with **download/export**.
- Future verticals were mentioned: colleges, coaching centres, and a **marketplace for medical equipment**. Not Phase 1. Keep the data model and navigation open for them.

## 8. Cross-cutting
- **High-level security** is a priority.
- Clean, good-looking UI.
- Pitch Phase 1 first, then add updates.

## Gap vs current codebase (as of branch `phase1-completion`)

Verified by reading the code on 2026-12-05.

| Requirement | Today | Gap |
|---|---|---|
| Post / accept duty | `duties/`, `applications/`, `assignments/` | Exists |
| Star rating + review | `submitFeedback` exists: 1–5 stars, completed duty only, the two parties only, one review each; app calls it | Low ratings do not require a reason. Reviews are readable only by author, target and support, so **a hospital cannot see a doctor's reviews before selecting them** |
| Profile track-record counts | Nothing. The `phase2_reliability_enabled` flag and `reliabilitySnapshots` exist only as a rules entry, with no code | New: server-maintained public profile stats, updated inside the existing complete/cancel/feedback transactions |
| Cancellation window + reason | `cancelAssignment`: either side, any time; reason optional (defaults to `CANCELLATION_REQUESTED`) | Add a configurable cutoff before shift start, a required reason from a fixed list, and count late cancellations |
| Completed on time / delayed, payment status | `completeAssignment` (hospital only) records `SUCCESSFUL` or `PARTIAL`; payment ack is only a type | Add a lateness field and payment status |
| GPS / QR check-in | `in_progress` status exists, but nothing sets it; duties have no coordinates (fixed Chennai pin) | New: check-in/out callable, hospital QR, facility coordinates |
| Deposit / assured duty | Nothing (entitlements has no code) | Later phase; needs a payment provider |
| Admin export | Partial (`export`/`csv` in admin) | Confirm it covers doctors, hospitals, duties and reviews |
| Marketplace / colleges | none | Later |
