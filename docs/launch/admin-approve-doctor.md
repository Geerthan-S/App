# How to review and approve a doctor in the admin panel

Checked against the code on `overnight-cloud` (admin/js/views/verification.js and
functions/src/verification/verificationFunctions.ts). The flow is complete: claim, review,
approve / reject / ask for more, escalate, appeals.

## Before the first approval (once)

- **Your login.** The admin panel uses a username and password. If you don't have one yet, run
  in your own terminal: `gcloud auth application-default login`, then
  `node scripts/set-admin-login.mjs --confirm doctor-c7c29`. It makes you super admin + verifier.
- **Trusted registers.** Approval only works with a page from a trusted register. By default that is
  the NMC Indian Medical Register (`nmc.org.in`) for doctors and `clinicalestablishments.gov.in` for
  hospitals. If you also want to approve from a state council site (for example the Tamil Nadu
  Medical Council), add its domain in **Medical Councils** first.

## Approve a doctor

1. Open the admin panel (`https://doctor-c7c29.web.app`) and sign in.
2. In the sidebar, open **Doctor Verification**. The count beside it is the number of waiting cases.
   The tabs filter by All, Unassigned, My cases, Overdue and Waiting on applicant.
3. Click **Review** on the doctor's row. The case opens (you may be asked for your password again;
   opening a case is logged).
4. Click **Claim** at the top so nobody else works the same case.
5. Read the doctor's details: name, council, registration number, qualification, specialty.
   Under **Evidence**, click **Open** on each document (only documents that passed the virus scan open).
6. In a new tab, search the doctor on the official register
   (NMC Indian Medical Register, or the trusted state council site) by registration number and name.
7. Back in the case, under **Decision**:
   - Decision: **Approve: official source verified**
   - Reason code: e.g. `DOCS_VERIFIED`
   - Reviewer notes: what you checked
   - Registry page (HTTPS): paste the register page you checked
   - Checked at: leave as now (it must be within the last 24 hours)
   - Status on the register: **Active**
   - Tick all four boxes: registration number, name, council and qualification match
8. Click **Record decision**.

**What changes for the doctor:** their profile is marked verified, they get a "Verification Status
Update" notification, and they can now apply for duties and message other verified doctors.
Before this, the app blocks both.

## Ask for more information

Same steps, but choose **Request more information**, give a reason code (e.g. `DOC_UNCLEAR`) and say
what's missing in the notes. The doctor gets a notification, can edit their profile and documents in
the app's Verification screen and send it again. The case moves to **Waiting on applicant**.

## Reject

Choose **Reject**, give a reason code (e.g. `NOT_ON_REGISTER`) and notes. The doctor is notified and
stays unverified. They can appeal; appeals show under **Appeals** and must be decided by a different
staff member from the one who rejected. Decisions are final; a new review starts a new case.

## When it won't let you approve

- **"Profile changed"**: the doctor edited their profile after submitting. Choose Request more
  information so they submit the current version.
- **"Official source domain is not trusted"**: the page you pasted isn't on a trusted register. Use NMC
  or add the state council's domain in Medical Councils.
- **"Approval requires scanned, clean evidence"**: a document is missing or still being scanned. Wait
  for the scan or ask for the document.
- **Escalated case**: only a super admin can decide it. Use **Escalate** yourself when you're unsure.
- You can't decide your own doctor profile.
