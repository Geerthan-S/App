# Direct UPI setup (no gateway, no per-payment fee)

Hospitals and doctors pay the booking fee straight to the platform's merchant
UPI ID. No gateway sits in between, so there is no 2% fee. The bank's credit-alert
email confirms each payment automatically (`functions/src/payments/upi.ts`).
The doctor's pay never goes through the platform, the same as in Razorpay mode.

## How it works

1. A booking is confirmed. If the fees are above ₹0 and `payments_enabled` is on, the
   hospital gets an order (`duty_<assignmentId>`) and the doctor gets their own
   (`dutydoc_<assignmentId>`).
2. The payer taps **Pay by UPI**. The server gives the order a unique amount (the
   total plus 0–99 paise, e.g. ₹57.83) and returns a `upi://pay` link. The link
   opens Google Pay, PhonePe or any other UPI app with the payee and amount filled in.
3. The bank emails its credit alert to the platform's address. An email worker
   posts the raw email to `bankAlertInbound`.
4. The server accepts the alert only if all of these hold:
   - the bank's DKIM signature verifies over the whole message;
   - the From address is on the bank's domain;
   - the alert names the account ending in `bankAccountLast4`.

   The amount finds the order and the UPI reference (UTR) stops the alert counting twice.
5. Alerts that are genuine but match no order (paid late, paid twice, wrong amount)
   appear under **Admin › Payments › UPI credits to check**.

The UPI app's own "success" result is never used: it can be faked on the phone.

## One-time setup

1. **Current account with a merchant UPI ID**, under the business's GST registration
   (e.g. `healthforce@icici`). Ask the bank to turn on email alerts for every credit.
2. **A mailbox only for alerts**, on your own domain, e.g. `payments@yourdomain.in`.
   Register it with the bank as the account's alert email.
3. **Forward each alert to the function** with a Cloudflare Email Routing rule that
   sends `payments@` to an Email Worker:
   ```js
   export default {
     async email(message, env) {
       const raw = await new Response(message.raw).arrayBuffer();
       const res = await fetch(env.INBOUND_URL, {
         method: 'POST',
         headers: { 'Content-Type': 'message/rfc822', 'X-Inbound-Secret': env.INBOUND_SECRET },
         body: raw,
       });
       if (res.status >= 500) throw new Error('retry'); // Cloudflare retries; the UTR makes retries safe
     },
   };
   ```
   - `INBOUND_URL`: `https://asia-south1-doctor-c7c29.cloudfunctions.net/bankAlertInbound`
   - `INBOUND_SECRET`: a long random value, stored in both places:
     ```sh
     npx firebase-tools functions:secrets:set UPI_INBOUND_SECRET --project doctor-c7c29
     ```
   Forward the email unchanged: an edited body breaks the bank's signature and the alert is ignored.
4. **Check one real alert before going live.** Pay ₹1 to the UPI ID, open the alert, and confirm:
   - the `DKIM-Signature` header has `d=` set to the bank's domain (e.g. `icicibank.com`);
   - the text says "credited", shows the amount as `INR`, `Rs.` or `₹`, shows the account as
     `XX1234`, `**1234` or "ending 1234", and includes the 12-digit UPI reference.

   If your bank words it differently, adjust `parseCreditAlert` and its test.
5. **Admin › Configuration › Business Settings › Payments**:
   - How payers pay: `upi`
   - Merchant UPI ID, Payee name
   - Bank alert email domains: the `d=` domain from step 4
   - Account number, last 4 digits
   - Usual booking fee: 49. Hospital fee and Doctor fee: 0 for the free launch.
6. **Deploy functions.**

## Launch free, charge later

While the hospital and doctor fees are 0, no orders are created, and the app shows
~~₹49~~ **₹0 for now** before someone applies or selects a doctor. To start charging,
set the fees (e.g. 49 each) and turn on `payments_enabled`. No app update is needed.

## Refunds

There is no gateway to refund through. Send the refund by UPI from the bank app,
then record it on the order (**Refund sent**, with the UPI reference).

## Limits

- Up to 100 unpaid UPI orders with the same total can be open within about a day,
  because each needs its own paise amount. Widen `MAX_EXTRA_PAISE` in `upi.ts` when volume nears that.
- Email alerts can arrive late or not at all. Reconcile against the bank statement
  every month, and settle anything left in **UPI credits to check**.
- Ask the bank whether it offers a UPI collection API or webhook for current
  accounts. If it does, that is more reliable than email and can replace step 3.
