# Razorpay setup

The app takes the platform's own charges (the ₹49 booking fee + GST, and the
last-minute confirmation charge) through Razorpay Checkout. The doctor's pay
never goes through the platform: the hospital pays the doctor directly.
Holding the doctor's pay would make the platform a payment aggregator, which
needs an RBI licence.

App features (doctor plans) are never sold through Razorpay. On Google Play
they would need Play Billing, so the server refuses them.

## One-time setup

1. **Account**: sign up at razorpay.com and finish KYC (PAN, bank account). Payments only settle after KYC.
2. **Automatic capture**: Dashboard › Account & Settings › Payment capture → automatic. Payments that are only authorized are refunded by Razorpay after a few days.
3. **API keys**: Dashboard › API Keys. Use **Test mode** keys first.
   - Key ID (public) goes in `functions/.env.doctor-c7c29`: `RAZORPAY_KEY_ID=rzp_test_...`
   - Key secret goes in Secret Manager, never in a file:
     ```sh
     npx firebase-tools functions:secrets:set RAZORPAY_KEY_SECRET --project doctor-c7c29
     ```
4. **Webhook**: Dashboard › Webhooks › Add.
   - URL: `https://asia-south1-doctor-c7c29.cloudfunctions.net/razorpayWebhook`
   - Event: `payment.captured`
   - Choose a secret, then store the same value:
     ```sh
     npx firebase-tools functions:secrets:set RAZORPAY_WEBHOOK_SECRET --project doctor-c7c29
     ```
5. **Deploy functions**, then in Admin › Configuration › Business Settings › Payments set
   *How payers pay* to `razorpay` and the fee to 49. Turn on `payments_enabled` in Feature Flags
   when you want hospitals to be charged.

## Test before going live

With test keys: confirm a booking, open Hospital › Payments, tap **Pay**, use Razorpay's
test UPI ID or test card, and check the order turns **Paid** and appears in Admin › Payments.
Cancel a paid booking and use **Refund via Razorpay** in the admin order.

Then swap in the live Key ID and secret and redeploy.

## How it works

- `startRazorpayPayment`: creates one Razorpay order per order (amount from our order, never from the app).
- `confirmRazorpayPayment`: verifies Razorpay's signature (`order_id|payment_id`, HMAC-SHA256 with the key secret) before marking paid.
- `razorpayWebhook`: verifies `X-Razorpay-Signature` over the raw body; checks the Razorpay order and amount match; idempotent. Covers the app closing mid-payment.
- `refundRazorpayOrder` (staff): refunds through Razorpay with an idempotency key, then records the refund in the ledger.
