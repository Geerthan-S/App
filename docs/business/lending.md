# Instant payout through a regulated lender

Status: **`BLOCKED_EXTERNAL`**. The platform side is built behind
`lending_enabled` (off). No lender is connected, so every request is refused
with `LENDING_NOT_CONFIGURED` and posters see "Coming soon". No money moves and
no credit decision is made anywhere in this code.

This page records how the module is meant to work and what must be settled
before it can be switched on. It is an engineering description, not legal
advice.

## The idea

After QR check-out the relieving doctor is paid at once by a partner lender (a
bank or NBFC). The poster repays the lender later, for example at the start of
the month.

## Two models

| | `poster_credit_line` | `receivable_purchase` |
| --- | --- | --- |
| Who owes the lender | The poster (hospital, clinic or solo practitioner) borrows | The lender buys the doctor's right to be paid for the shift |
| Who signs | The poster | The doctor sells the receivable; the poster acknowledges the debt |
| If the poster does not repay | The lender recovers from the poster | Depends on recourse: to be agreed |
| Fits when | Posters want to choose it per booking | Posters will not borrow, or the lender prefers trade receivables |

The scaffold implements the `poster_credit_line` journey. `receivable_purchase`
is a setting so the choice can be recorded, but the consent and document steps
for a selling doctor are not built: they depend on the partner's documents.

## Constraints to design around (RBI Digital Lending Directions)

Confirm each point, and its current wording, with the partner's compliance team
and a lawyer before building further:

1. HealthForce may act only as a **Lending Service Provider**. The lender lends and takes the credit decision.
2. Money moves **only between the lender and bank accounts** (disbursal to the agreed account, repayment to the lender). It never passes through HealthForce or a pool account. Whether disbursal directly to the doctor, as a third party, is allowed for the chosen model is an open question for the partner.
3. The borrower sees a **Key Fact Statement** before accepting, including the APR and all charges. The scaffold shows the lender's statement as received and never edits it.
4. A **cooling-off period** lets the borrower exit without penalty.
5. The **lender pays HealthForce's fee**; the borrower is not charged by HealthForce.
6. **Consent is explicit, specific and logged**. Nothing is pre-ticked. Data collection is limited to what is needed, stored in India, and revocable.
7. A **grievance officer** is named and shown (Business Settings › Instant payout).
8. The lender must list HealthForce as an LSP and disclose the arrangement; default-loss guarantees, if any, have their own limits.
9. If several lenders are offered, matching and display must follow the directions on multi-lender arrangements.

Also to settle: DPDP notice and purpose for sharing attendance with the lender;
GST on the lender's fee; stamp duty and documents for receivable purchase;
collections conduct; who handles disputes about the shift itself.

## Flow

| Step | Who | Code | Request status |
| --- | --- | --- | --- |
| 1. "See the offer" on a confirmed booking, before the shift | Poster (`manageDuties`) | `requestInstantPayout` → `checkEligibility`, `createApplication`, `getKfs` | `draft` → `kfs_shown` |
| 2. Reads the KFS, ticks each consent, accepts | The same person | `acceptKfs` → consents logged, then `acceptOffer` | `accepted` |
| 3. Shift completed | System | `onAssignmentFinancing` → `notifyWorkCompleted` with the attendance proof | `work_completed` |
| 4. Disbursal, repayment, default | **Lender only** | Future webhook | `disbursed_by_lender`, `repaid`, `defaulted` |
| Booking ends without work | System | `cancelFinancing` | `cancelled` |

The attendance proof is `attendance/{assignmentId}`: check-in and check-out
times, distances from the branch, and any discrepancies. It is recorded on the
request even when it cannot be sent, with the reason (`LENDING_NOT_CONFIGURED`,
`OFFER_NOT_ACCEPTED`, `LENDER_UNREACHABLE`).

## Data and access

- `financingRequests/{assignmentId}`: borrower and payee read it.
- `financingRequests/{assignmentId}/private/kfs`: loan terms, **borrower only**.
- Staff read a summary through `listFinancingRequests` (Admin › Business › Financing); there are no staff actions.
- Account deletion is refused while a financing is open.

## Integration points for the partner

1. Add the provider name to `LendingPolicySchema.provider` (`functions/src/shared/businessConfig.ts`).
2. Implement `LendingProvider` (`functions/src/lending/lendingProvider.ts`) and register it in `PROVIDERS`. Keep API keys in Secret Manager.
3. Add a webhook (HTTPS function, signature verified, replays rejected) that maps the lender's events to `disbursed_by_lender`, `repaid` and `defaulted`. Only that webhook may set them.
4. Retry `notifyWorkCompleted` after an outage: requests in `accepted` with `workNotification.sent == false`. No retry job exists yet because nothing can be sent.
5. Tell the lender when an accepted request is cancelled; the interface has no call for that until the partner's API is known.
6. Decide the repayment date rule (for example the 1st of the month) with the lender; it comes from the KFS.

## Before switching on

- [ ] Signed LSP agreement and lender's outsourcing due diligence
- [ ] Legal review of the model, documents and consent wording
- [ ] Grievance officer named in settings and on the website
- [ ] Privacy notice updated (DPDP)
- [ ] Provider and webhook implemented, security reviewed, tested in the lender's sandbox
- [ ] Play Store: the financial-features declaration reviewed for a lending feature
