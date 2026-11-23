# Business modules

Modules added on top of Phase 1. Each is switched on separately in
**Admin › Configuration › Feature Flags** (all start off), and its settings live
in **Admin › Configuration › Business Settings** (`configuration/{key}`,
validated by `updatePlatformConfig`, audited). Attendance is always on.

| Module | Flag | Settings key | Server code | App |
| --- | --- | --- | --- | --- |
| QR attendance | — (always on) | `attendance_policy` | `functions/src/attendance/` | My Duties › Check in / Check out; Hospital dashboard › Active Shifts |
| Payments | `payments_enabled` (duty bookings) | `payment_policy` | `functions/src/payments/` | Hospital › Active Shifts › Payments; plan payments in Premium |
| Premium plans & early access | `premium_enabled` | `subscription_policy` | `functions/src/subscriptions/` | Settings › Premium & standby |
| Last-minute confirmation | `last_minute_enabled` | `last_minute_policy` | `functions/src/lastMinute/` | Hospital duty card › Need a doctor fast?; Premium & standby › standby dates and offers |
| Community channels | `channels_enabled`, `channels_media_enabled` | `channel_policy` | `functions/src/channels/` | Settings › Community |
| AI assistant | `ai_assistant_enabled` | `ai_policy` | `functions/src/ai/` | Settings › Community › HealthForce AI |
| Solo practitioners post duties | `solo_posting_enabled` | — | `functions/src/hospitals/soloPractice.ts` | Role selection, hospital onboarding and Settings › "I'm a doctor posting a relief duty for my own shift" |
| Withdraw a last-minute request | `last_minute_withdrawal_enabled` (with `last_minute_enabled`) | `withdrawal_policy` | `functions/src/lastMinute/withdrawalFunctions.ts` | Hospital duty card › Withdraw request |
| Mutual cancellation | `mutual_cancellation_enabled` | `cancellation_policy` | `functions/src/cancellations/` | My Duties and Active Shifts › Request cancellation |
| Duty alerts near me | `radius_alerts_enabled` (with `premium_enabled`) | `radius_alert_policy`; `alertLeadMinutes` per plan in `subscription_policy` | `functions/src/subscriptions/radiusAlerts.ts`, `earlyAccess.ts` | Premium & standby › Duty alerts near me |
| SOS | `sos_enabled` | `sos_policy` | `functions/src/sos/` | My Duties (shift in progress) and Settings › Safety |
| Direct messages & chat features | `channels_enabled`; files need `channels_media_enabled` | `channel_policy` | `functions/src/channels/` | Community › Chats |
| Instant payout (lending partner) | `lending_enabled` | `lending_policy` | `functions/src/lending/` | Active Shifts, My Duties |

Admin pages: SOS (top of the menu); Business › Payments, Premium & AI Plans,
Last-Minute Service, Cancellations, Withdrawals, Financing, Channel Reports;
Configuration › Business Settings.

## QR attendance

1. The doctor arrives. Hospital staff open **Active Shifts** and tap **Show check-in code**.
2. The app shows a one-time QR code (`HFATT1:…`) that expires after `codeTtlSeconds` (default 90 s) and renews itself.
3. The doctor taps **Check in (scan QR)** in My Duties. The phone reads its location at that moment and sends it with the code.
4. The server records time, location and distance to the branch (`organizations/{org}/facilities/{id}.geo`), moves the assignment to `in_progress`, and flags: late check-in, early check-out, outside the radius, mock location, no location, or a branch with no map location.
5. Flagged scans are still recorded. The hospital sees **Needs your acknowledgement** and taps **Acknowledge** (optional note). Check-out works the same way.

Location is asked for at the moment of scanning (Play policy friendly), not at app launch.

## Payments

Charges are computed in paise. GST applies only to the platform's own charges
(platform fee, confirmation charge, plan price), never to the doctor's pay:
a ₹5,000 duty with a ₹100 fee costs ₹5,000 + ₹100 + ₹18 = **₹5,118**.

Orders (`paymentOrders`) move `awaiting_payment → paid → payout_due → paid_out`
(or `refund_due → refunded`, or `cancelled`). Every money movement is an
append-only `ledgerEntries` document.

**Provider `manual` (default).** Payers pay by UPI or bank transfer using
`payment_policy.manualInstructions` (e.g. your UPI ID) and quote the order
reference. Staff record each payment, payout and refund in Admin › Payments.
Recording a payment also activates a plan or starts a last-minute search.

**Provider `gateway`: `BLOCKED_EXTERNAL`.** Collecting a hospital's money and
paying it to a doctor is payment aggregation, which in India needs an
RBI-authorised payment aggregator or bank escrow; the platform cannot pool it
in its own account. Open-source orchestration (e.g. Juspay Hyperswitch) still
needs a licensed provider underneath. Choose a provider's marketplace / split
settlement product, then implement it behind `payment_policy.provider`.

Confirm with a CA before going live: whether the platform acts as an
intermediary (turnover = fees) or supplies the doctor (GST may apply to the full
duty value), and GST/TCS obligations.

## Premium plans and early access

Plans (price, months, on sale) are edited in Business Settings. A doctor taps
**Get**, sees the amount with GST and the payment instructions, and the plan
starts when staff record the payment. Staff can also **Grant plan** without
payment (audited). With early access on, a newly published duty is
`early_access` for `earlyAccessMinutes` (default 60): only premium doctors can
read it (Firestore rules) or apply (server), and matching premium doctors get a
push alert. `releaseEarlyAccessDuties` opens it to everyone each minute.

## Last-minute confirmation

Doctors choose dates in **Premium & standby › Last-minute standby**. The list is
private (`standbyPool/{uid}`: only the doctor and staff, through callables).
For a duty starting within `windowHours`, the hospital taps **Need a doctor
fast?** and pays the confirmation charge + GST. Once paid, standby doctors for
that date are alerted; the first to accept is confirmed directly with contacts
shared. If nobody accepts before `searchCloseMinutesBeforeStart`, the order
moves to `refund_due` and the full charge is refunded (staff record the refund
in manual mode). Terms shown to hospitals: best effort, full refund if unfilled.

## Community channels

Verified doctors create public channels or private ones (invite code). Members
read messages live; posting goes through `sendChannelMessage`. Owners remove or
ban members and remove messages; anyone can report a message to Admin ›
Channel Reports (remove, remove and ban, close channel, dismiss).
Recommendations score tag and keyword matches with the doctor's specialties and
qualification, then activity. Voice notes (≤ 3 MB) and images (≤ 5 MB) need
`channels_media_enabled`; they are stored under `channels/{id}/{uid}/` and read
only by members (no public links). Cost is Storage plus download traffic.

## AI assistant

See [ai-assistant.md](ai-assistant.md).

## Solo practitioners

A verified doctor can post a relief duty for their own shift. The organization
type is `solo_practice`, one per doctor (`organizations/solo_{uid}`), approved on
the doctor's own verification (`verificationBasis: 'verified_doctor'`, audited).
Its name and registration number come from the verified doctor record, so an
automatically approved practice cannot pose as a hospital; duties show "Posted
by an individual doctor". Publishing and selecting re-check the flag and the
doctor's verification. Members cannot apply to their own duties, as before.
Deleting the account closes the practice (refused while a doctor is booked).

The place is set with a map pin. Map tiles come from `MAP_TILE_URL`
(`--dart-define`; default: the public OpenStreetMap server, fine for testing).
**Choose a tile provider with a contract before launch** and set
`MAP_ATTRIBUTION` to match; the visible map area is sent to that provider.

## Withdrawing a last-minute request

While a request is `awaiting_payment` or `searching` and nobody has matched, the
poster can withdraw it with a reason from settings.

- A paid order moves to `refund_due` in full in the same transaction. The refund never waits for the review. An unpaid order is cancelled; money that still arrives is recorded and refunded (Payments › the cancelled order › Record late payment).
- The reason goes to Admin › Withdrawals. Free-text details stay in the private review: duty documents are readable by doctors.
- `repost_check` reasons are compared every 30 minutes with the poster's duties: same specialty, overlapping time, published within 48 h → flagged for staff.
- After `approvalThreshold` withdrawals in the window, the next request waits as `pending_approval`. Nothing is charged until staff approve; it lapses at the search deadline.

## Mutual cancellation

With the flag **off**, `cancelAssignment` works as before. With it **on**, a
`confirmed` booking is cancelled only when both sides agree or staff decide.
Offers that are not accepted yet can still be cancelled at once, and staff can
cancel anything (Cancellations › Cancel a booking).

- A cancelling poster owes at least the tier that fits the time left (share of the duty amount the payment order uses) and may offer more. A cancelling doctor owes nothing.
- The other side has `responseWindowMinutes`, or until `closeMinutesBeforeStart` before the shift. Closer than that, or declined, or unanswered: staff decide (policy fee, no fee, or keep the booking).
- Agreeing releases the seat, calendar and contacts. A paid order keeps `compensationPaise` for the doctor and refunds the rest; staff record the refund and the compensation as two payments. If no money was collected through the platform, the compensation is recorded as `not_collected`: the two sides settle it.
- Doctors see counts and a rate on duty details and the hospital profile, never reasons. Counting starts when this version is deployed.

## Duty alerts near me

Duties copy their facility's position when created or edited. Premium doctors
save a private place and radius (`doctorAlertPrefs/{uid}`: not even staff read
it). When a duty opens for early access, those in range are told nearest first
with the distance; premium doctors without a saved place keep the specialty
alert. With `alertLeadMinutes` on plans, lower tiers are told later by the
difference: the outbox delivers a new message at once, so waiting alerts sit in
`delayedAlerts` and `releaseDelayedAlerts` sends them each minute. Hospitals place
a pin for each facility; ones registered earlier show "Location is approximate"
until someone taps **Place pin** (`setFacilityLocation`), which also moves their
open duties. QR attendance measures from the same pin.

## SOS

Press, five-second countdown, then: the hospital of the shift in progress is
alerted (past mutes and quiet hours), emergency contacts are texted, staff get a
sound and badge, and the app sends the position every 30 seconds. An Android
foreground service with a visible notification keeps this going with the screen
off; swiping the app away ends it. Background-location permission is not used.
Every active member of the hospital is alerted, whatever their role, on the
high-importance "Safety alerts" channel, and an open app shows a dialog.
Incidents are readable by the doctor and support admins only.

- **Play Console:** declare the location foreground service (`FOREGROUND_SERVICE_LOCATION`) with a short video of the SOS flow.

- **Text messages: `BLOCKED_EXTERNAL`.** The `none` provider records `SMS_PROVIDER_NOT_CONFIGURED` per contact. To connect one: register the entity, sender header and message template on a DLT portal, sign with a gateway, implement `SmsProvider` (`functions/src/sos/smsProvider.ts`) with its key in Secret Manager, and add it to `sos_policy.smsProvider`. Until then the app offers "Text my emergency contacts" from the phone.
- The tracking page (`sosTrack?t=…`) shows first name, hospital, last position and time, nothing else. It is gone when the incident closes or after 24 hours.
- **Do not turn it on without staff watching the SOS page**; `opsResponseMinutes` marks late responses. SOS does not replace 112, and the app says so.

## Chat

Direct threads (`directThreads/{a_b}`) are for two verified doctors and readable
by those two only; staff see a message when one of them reports it. Direct and
channel messages share one shape and one write path (`messageCore.ts`).

- **Blocks** stop messages, reactions, new threads and forwards in both directions, and hide the thread for the blocker. The other person is not told.
- **Unread** = `messageCount − lastReadCount`. Ticks and "seen by" come from `lastReadAtMs`. There is no separate "delivered" state: it would need a write per device per message.
- **Push** goes through the outbox without an inbox entry, to members who have not muted. At most 1,000 people per message; in larger channels only members active in the last 7 days.
- `mutedUntil` on a member is their own notification mute (private for direct threads). A moderation mute, which stops posting, is `postingMutedUntil`.
- **Search** matches whole words of three letters or more in messages sent since this version (`keywords`).
- **Delete for everyone**: the sender within `deleteForEveryoneMinutes`; owners and moderators at any time. "Delete for me" is always available.
- **Forwarding** copies the file into the target chat, so its members can read it, and does not say where it came from. Limit: `maxForwardTargets`.

**Typing indicators and online presence are left out on purpose.** Each needs a
write every few seconds per active person, and every one of those writes is a
read for each person watching the chat. Ten people typing in a 200-member
channel for a minute is about 120 writes and 24,000 reads for something nobody
keeps. If wanted later, use the Realtime Database (presence, billed by
bandwidth) instead of Firestore.

## Lending

See [lending.md](lending.md). `BLOCKED_EXTERNAL`: no partner is connected.
