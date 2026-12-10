/**
 * Direct UPI for the platform's own charges (`payment_policy.provider: 'upi'`):
 * no gateway and no per-payment fee. Money goes straight to the platform's
 * merchant UPI ID; the bank's credit-alert email confirms it.
 *
 *  - startUpiPayment (payer): gives the order a unique amount (the total plus
 *    0–99 paise) and returns a `upi://pay` link that opens Google Pay, PhonePe etc.
 *  - bankAlertInbound (HTTP): receives the bank's alert email as raw MIME
 *    (forwarded by an email worker, see docs/runbooks/upi.md). It counts only when
 *    the bank's DKIM signature verifies, the From domain is the bank's, and the
 *    alert names the platform's account. The amount picks the order; the UPI
 *    reference (UTR) stops the same alert from counting twice.
 *  - Anything that does not match waits in a staff queue (listUnmatchedUpiCredits).
 *
 * The UPI app's own "success" result is never trusted: it can be faked on the device.
 */

import { timingSafeEqual } from 'node:crypto';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { onRequest } from 'firebase-functions/v2/https';
import type { DocumentData } from 'firebase-admin/firestore';
import { dkimVerify } from 'mailauth';
import { simpleParser } from 'mailparser';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { getBusinessConfig, isFlagEnabled, type PaymentPolicy } from '../shared/businessConfig';
import { requireAdmin, requireAuth } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification } from '../notifications/outbox';
import { MoneyRecord, orderRef } from './orders';
import { applyPaymentReceived, readPaymentEffects } from './paymentFunctions';
import { loadPayableOrder } from './razorpay';

/** How long the payer has to pay a given amount. */
export const PAY_WINDOW_MS = 30 * 60 * 1000;
/** After the pay window, an amount is not handed to another order for this long, so a late payment can't land on the wrong order. */
export const QUARANTINE_MS = 24 * 60 * 60 * 1000;
// shortcut: 100 distinct amounts per base total, so at most 100 unpaid UPI orders of the same total per ~day; widen the range when volume nears that.
const MAX_EXTRA_PAISE = 99;
const MAX_EMAIL_BYTES = 256 * 1024;

const holdRef = (amountPaise: number) => db().collection('upiAmountHolds').doc(String(amountPaise));
const creditRef = (reference: string) => db().collection('upiCredits').doc(reference);

/** The deep link UPI apps open: payee, amount, and our order id as note and reference. */
export const upiLink = (policy: Pick<PaymentPolicy, 'upiId' | 'upiPayeeName'>, amountPaise: number, orderId: string): string => {
  const params = new URLSearchParams({
    pa: policy.upiId,
    pn: policy.upiPayeeName || 'HealthForce',
    am: (amountPaise / 100).toFixed(2),
    cu: 'INR',
    tn: `HealthForce ${orderId}`.slice(0, 50),
    tr: orderId.slice(0, 35),
  });
  return `upi://pay?${params.toString()}`;
};

/**
 * Reads a bank credit alert. Returns null unless it is a credit to the account
 * ending `last4` with an amount and a 12-digit UPI reference.
 * shortcut: generic Indian bank wording; check one real alert from your bank (docs/runbooks/upi.md) before going live.
 */
export const parseCreditAlert = (text: string, last4: string): { amountPaise: number; reference: string } | null => {
  const flat = text.replace(/\s+/g, ' ');
  if (!/\bcredit(ed)?\b/i.test(flat) || /\bdebit(ed)?\b/i.test(flat)) return null;
  if (!/^\d{4}$/.test(last4) || !new RegExp(`(?:[Xx*]{2,}\\s?|ending(?: with)?\\s*|a/c\\s*(?:no\\.?)?\\s*[Xx*]*)${last4}\\b`, 'i').test(flat)) return null;
  const amount = flat.match(/(?:INR|Rs\.?|₹)\s?([\d,]+(?:\.\d{1,2})?)/i);
  const reference = flat.match(/(?<!\d)(\d{12})(?!\d)/);
  if (!amount || !reference) return null;
  const amountPaise = Math.round(Number(amount[1].replace(/,/g, '')) * 100);
  if (!Number.isFinite(amountPaise) || amountPaise <= 0) return null;
  return { amountPaise, reference: reference[1] };
};

type Resolver = (name: string, rrtype: string) => Promise<string[][] | string[]>;
let dnsResolver: Resolver | undefined;
/** Tests sign alerts with their own key and answer its DNS lookup here. */
export const setDkimResolverForTests = (fn: Resolver | undefined) => { dnsResolver = fn; };

const trustedDomain = (domain: string | undefined, trusted: string[]): boolean =>
  !!domain && trusted.some(t => domain === t || domain.endsWith(`.${t}`));

/** True only for a whole-message DKIM pass by the bank, with the From address on the bank's domain. */
export const isGenuineBankEmail = async (raw: Buffer, trusted: string[]): Promise<boolean> => {
  if (!trusted.length) return false;
  const result = await dkimVerify(raw, dnsResolver ? { resolver: dnsResolver } : {});
  const from = result.headerFrom ?? [];
  const fromDomain = from.length === 1 ? from[0].split('@').pop()?.toLowerCase() : undefined;
  if (!trustedDomain(fromDomain, trusted)) return false;
  // An l= limit would let someone append text after the signed part.
  return result.results.some(r => r.status?.result === 'pass' && !r.canonBodyLengthLimited &&
    trustedDomain(r.signingDomain?.toLowerCase(), trusted));
};

const OrderIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);

export const startUpiPayment = domainCall('startUpiPayment', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const orderId = OrderIdSchema.safeParse(request.data?.orderId);
  if (!orderId.success) throw new DomainError('VALIDATION_FAILED', 'orderId is required', correlationId);
  const policy = await getBusinessConfig('payment_policy');
  if (!policy.upiId || !policy.bankAlertDomains.length || !policy.bankAccountLast4) {
    throw new DomainError('PAYMENT_PROVIDER_NOT_CONFIGURED', 'UPI payment is not set up yet', correlationId);
  }
  await loadPayableOrder(uid, orderId.data, correlationId, 'upi');

  const now = Date.now();
  const amountPaise = await db().runTransaction(async tx => {
    const order = (await tx.get(orderRef(orderId.data))).data()!;
    if (order.status !== 'awaiting_payment') {
      throw new DomainError('INVALID_STATE_TRANSITION', `This order is ${order.status}`, correlationId);
    }
    const take = (amount: number) => {
      tx.set(holdRef(amount), { orderId: orderId.data, amountPaise: amount, heldAtMs: now, payByMs: now + PAY_WINDOW_MS });
      tx.update(orderRef(orderId.data), { upi: { amountPaise: amount, payByMs: now + PAY_WINDOW_MS }, updatedAt: nowTimestamp() });
      return amount;
    };
    // Keep the amount already given to this order while it is still ours, so a retry pays the same amount.
    if (order.upi?.amountPaise) {
      const current = (await tx.get(holdRef(order.upi.amountPaise))).data();
      if (current?.orderId === orderId.data) return take(order.upi.amountPaise);
    }
    for (let extra = 0; extra <= MAX_EXTRA_PAISE; extra++) {
      const amount = order.totalPaise + extra;
      const hold = (await tx.get(holdRef(amount))).data();
      if (!hold || hold.payByMs + QUARANTINE_MS < now) return take(amount);
    }
    throw new DomainError('RATE_LIMITED', 'Too many payments in progress. Try again in a few minutes.', correlationId);
  });

  return {
    upiLink: upiLink(policy, amountPaise, orderId.data),
    amountPaise,
    payee: policy.upiPayeeName,
    upiId: policy.upiId,
    payBy: new Date(now + PAY_WINDOW_MS).toISOString(),
  };
}, { requireConsent: true, rateLimit: { limit: 30, windowSeconds: 3600 } });

/** Records one verified credit: marks its order paid, or queues it for staff. Idempotent on the UPI reference. */
export const recordUpiCredit = async (
  credit: { amountPaise: number; reference: string }, correlationId: string
): Promise<'paid' | 'unmatched' | 'duplicate'> => {
  const lastMinutePolicy = await getBusinessConfig('last_minute_policy');
  return db().runTransaction(async tx => {
    const now = Date.now();
    const [creditSnap, holdSnap] = await Promise.all([tx.get(creditRef(credit.reference)), tx.get(holdRef(credit.amountPaise))]);
    if (creditSnap.exists) return 'duplicate';
    const hold = holdSnap.data();
    const holdValid = hold && now >= hold.heldAtMs && now <= hold.payByMs + QUARANTINE_MS;
    const orderSnap = holdValid ? await tx.get(orderRef(hold.orderId)) : null;
    const order = orderSnap?.data();
    const lateMoney = order?.type === 'last_minute' && order?.status === 'cancelled';
    const matches = order && order.upi?.amountPaise === credit.amountPaise && (order.status === 'awaiting_payment' || lateMoney);

    if (!matches) {
      tx.set(creditRef(credit.reference), {
        ...credit, matched: false, needsReview: true, candidateOrderId: hold?.orderId ?? null, receivedAt: nowTimestamp(),
      });
      return 'unmatched';
    }
    const orderId = orderSnap!.id;
    const effects = await readPaymentEffects(tx, orderId, order, true);
    const record: MoneyRecord = {
      reference: credit.reference, method: 'upi', recordedBy: 'system:upi', amountPaise: credit.amountPaise, atIso: new Date(now).toISOString(),
    };
    const { to } = applyPaymentReceived(tx, orderId, order, record, 'system:upi', effects, lastMinutePolicy, lateMoney);
    tx.set(creditRef(credit.reference), { ...credit, matched: true, needsReview: false, orderId, receivedAt: nowTimestamp() });
    enqueueNotification(tx, {
      dedupeKey: `payment_payment_received_${orderId}`,
      eventType: 'payment.payment_received',
      ...(order.organizationId ? { targetOrganizationId: order.organizationId } : { targetUserId: order.payerUid }),
      title: 'Payment received',
      body: `We received your payment for ${order.description ?? 'your order'}.`,
      payload: { orderId },
    });
    stageAudit(tx, {
      actorId: 'system:upi', actorRole: 'payment_gateway', action: 'PAYMENT_PAYMENT_RECEIVED', targetType: 'paymentOrders',
      targetId: orderId, reasonCode: 'UPI_BANK_ALERT', correlationId, result: 'SUCCESS',
      beforeSummary: { status: order.status }, afterSummary: { status: to, reference: credit.reference },
    });
    return 'paid';
  });
};

const secretMatches = (given: unknown, secret: string | undefined): boolean => {
  if (!secret || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** The email worker posts each alert's raw MIME here with the shared secret. Always 200 once authenticated, so nothing retries forever. */
export const bankAlertInbound = onRequest({ secrets: ['UPI_INBOUND_SECRET'] }, async (req, res) => {
  const raw = req.rawBody;
  if (req.method !== 'POST' || !secretMatches(req.get('X-Inbound-Secret'), process.env.UPI_INBOUND_SECRET)) {
    res.status(401).send('unauthorized');
    return;
  }
  if (!raw?.length || raw.length > MAX_EMAIL_BYTES) {
    res.status(400).send('invalid');
    return;
  }
  const correlationId = `upi_${Date.now()}`;
  try {
    const policy = await getBusinessConfig('payment_policy');
    if (!(await isGenuineBankEmail(raw, policy.bankAlertDomains))) {
      console.warn('Bank alert rejected: DKIM or sender check failed');
      res.status(200).send('ignored');
      return;
    }
    const mail = await simpleParser(raw);
    const text = mail.text || (typeof mail.html === 'string' ? mail.html.replace(/<[^>]+>/g, ' ') : '');
    const credit = parseCreditAlert(text, policy.bankAccountLast4);
    if (!credit) {
      console.warn('Bank alert ignored: not a credit to the platform account');
      res.status(200).send('ignored');
      return;
    }
    const outcome = await recordUpiCredit(credit, correlationId);
    console.info('Bank alert processed', { outcome, amountPaise: credit.amountPaise, reference: credit.reference });
    res.status(200).send(outcome);
  } catch (error) {
    // A server error is worth a retry by the worker; the UTR makes the retry safe.
    console.error('Bank alert failed', { error: String(error) });
    res.status(500).send('error');
  }
});

/** Fees the app shows: the usual fee struck out next to what is charged now. */
export const getBookingFees = domainCall('getBookingFees', async (request: CallableRequest) => {
  requireAuth(request);
  const [policy, enabled] = await Promise.all([getBusinessConfig('payment_policy'), isFlagEnabled('payments_enabled')]);
  return {
    listFeeInr: policy.listFeeInr,
    hospitalFeeInr: enabled ? policy.platformFeeInr : 0,
    doctorFeeInr: enabled ? policy.doctorFeeInr : 0,
    gstRatePercent: policy.gstRatePercent,
  };
});

/** Verified credits that matched no order: paid late, paid twice, or a wrong amount. */
export const listUnmatchedUpiCredits = domainCall('listUnmatchedUpiCredits', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const snap = await db().collection('upiCredits').where('needsReview', '==', true).limit(100).get();
  const credits = snap.docs.map(d => {
    const c = d.data() as DocumentData;
    return {
      reference: d.id, amountPaise: c.amountPaise, candidateOrderId: c.candidateOrderId ?? null,
      receivedAt: c.receivedAt?.toDate?.().toISOString() ?? null,
    };
  }).sort((a, b) => String(b.receivedAt).localeCompare(String(a.receivedAt)));
  return { credits };
}, { audience: 'staff' });

const ResolveSchema = z.object({
  reference: z.string().regex(/^\d{12}$/),
  note: z.string().trim().min(2).max(300),
});

/** Staff close a queued credit after recording it on an order or refunding it. */
export const resolveUpiCredit = domainCall('resolveUpiCredit', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  const parsed = ResolveSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Add a note on how this was settled', correlationId);
  await db().runTransaction(async tx => {
    const snap = await tx.get(creditRef(parsed.data.reference));
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Credit not found', correlationId);
    tx.update(snap.ref, { needsReview: false, resolvedBy: staffUid, resolutionNote: parsed.data.note, resolvedAt: nowTimestamp() });
    stageAudit(tx, {
      actorId: staffUid, actorRole: 'admin', action: 'UPI_CREDIT_RESOLVED', targetType: 'upiCredits',
      targetId: parsed.data.reference, reasonCode: 'MANUAL_RECONCILIATION', correlationId, result: 'SUCCESS',
      beforeSummary: { needsReview: true }, afterSummary: { needsReview: false, note: parsed.data.note },
    });
  });
  return { success: true };
}, { audience: 'staff' });
