/**
 * Razorpay Checkout for the platform's own charges (`payment_policy.provider: 'razorpay'`).
 *
 *  - startRazorpayPayment (payer): creates the Razorpay order for one of our
 *    orders, once, and returns what the app's Checkout needs.
 *  - confirmRazorpayPayment (payer): the app sends Checkout's result; the
 *    signature is verified before the order is marked paid.
 *  - razorpayWebhook (HTTP): `payment.captured` marks the order paid even if the
 *    app closed before confirming. Both paths are idempotent.
 *  - refundRazorpayOrder (staff): refunds through Razorpay, then records it.
 *
 * Only real-world services are sold here (duty bookings, last-minute
 * confirmation). App features (plans) are digital goods: on Google Play they
 * must use Play Billing, so they are refused.
 *
 * Configuration: RAZORPAY_KEY_ID in functions/.env.<project>; RAZORPAY_KEY_SECRET
 * and RAZORPAY_WEBHOOK_SECRET in Secret Manager. Turn on automatic capture in
 * the Razorpay dashboard and point a webhook for `payment.captured` at
 * razorpayWebhook (docs/runbooks/razorpay.md).
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { onRequest } from 'firebase-functions/v2/https';
import type { DocumentData } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { getBusinessConfig } from '../shared/businessConfig';
import { isActiveOrgMemberInTx, requireAdmin, requireAuth, requireStepUpAuth } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification } from '../notifications/outbox';
import { MoneyRecord, orderRef, transitionOrder } from './orders';
import { applyPaymentReceived, readPaymentEffects } from './paymentFunctions';

const API = 'https://api.razorpay.com/v1';
const SECRETS = ['RAZORPAY_KEY_SECRET'];
const GATEWAY_ORDER_TYPES = new Set(['duty_booking', 'last_minute']);

/** Calls the Razorpay REST API. Replaced in tests. */
export let razorpayApi = async (path: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<DocumentData> => {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const response = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Basic ${auth}`, ...headers },
    body: JSON.stringify(body),
  });
  const json = await response.json() as DocumentData;
  if (!response.ok) throw new Error(`Razorpay ${path} failed (${response.status}): ${json?.error?.description ?? 'unknown error'}`);
  return json;
};
export const setRazorpayApiForTests = (fn: typeof razorpayApi) => { razorpayApi = fn; };

/** HMAC-SHA256 hex of `payload`, compared in constant time. */
export const hmacMatches = (payload: string, signature: unknown, secret: string): boolean => {
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(payload).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
};

const requireConfigured = (correlationId: string) => {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    throw new DomainError('PAYMENT_PROVIDER_NOT_CONFIGURED', 'Online payment is not set up yet', correlationId);
  }
};

/** The caller pays this order: its payer, or an active member of the paying organization. */
export const loadPayableOrder = async (uid: string, orderId: string, correlationId: string, provider: 'razorpay' | 'upi' = 'razorpay') =>
  db().runTransaction(async tx => {
    const snap = await tx.get(orderRef(orderId));
    const order = snap.data();
    if (!order) throw new DomainError('RESOURCE_NOT_FOUND', 'Order not found', correlationId);
    const isPayer = order.payerUid === uid || (order.organizationId && await isActiveOrgMemberInTx(tx, uid, order.organizationId));
    if (!isPayer) throw new DomainError('PERMISSION_DENIED', 'This order is not yours to pay', correlationId);
    if (order.provider !== provider || !GATEWAY_ORDER_TYPES.has(order.type)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'This order is not paid online', correlationId);
    }
    return order;
  });

/**
 * Marks an order paid from a verified Razorpay payment. Idempotent: a payment
 * already recorded, or an order no longer awaiting payment, changes nothing.
 */
const recordGatewayPayment = async (
  orderId: string, payment: { paymentId: string; razorpayOrderId: string; amountPaise?: number }, actorId: string, correlationId: string
): Promise<{ status: string; replayed: boolean }> => {
  const lastMinutePolicy = await getBusinessConfig('last_minute_policy');
  return db().runTransaction(async tx => {
    const snap = await tx.get(orderRef(orderId));
    const order = snap.data();
    if (!order) throw new DomainError('RESOURCE_NOT_FOUND', 'Order not found', correlationId);
    if (order.razorpay?.orderId !== payment.razorpayOrderId) {
      throw new DomainError('VALIDATION_FAILED', 'Payment does not belong to this order', correlationId);
    }
    if (payment.amountPaise !== undefined && payment.amountPaise !== order.totalPaise) {
      throw new DomainError('VALIDATION_FAILED', 'Paid amount does not match the order', correlationId);
    }
    if (order.payment?.reference === payment.paymentId) return { status: order.status, replayed: true };
    // Money that arrives after a withdrawal is recorded, then marked for refund.
    const lateMoney = order.type === 'last_minute' && order.status === 'cancelled';
    if (order.status !== 'awaiting_payment' && !lateMoney) {
      console.error('Razorpay payment for an order that is not awaiting payment', { orderId, status: order.status, paymentId: payment.paymentId });
      return { status: order.status, replayed: true };
    }
    const effects = await readPaymentEffects(tx, orderId, order, true);
    const record: MoneyRecord = {
      reference: payment.paymentId, method: 'razorpay', recordedBy: actorId, amountPaise: order.totalPaise, atIso: new Date().toISOString(),
    };
    const { to } = applyPaymentReceived(tx, orderId, order, record, actorId, effects, lastMinutePolicy, lateMoney);
    enqueueNotification(tx, {
      dedupeKey: `payment_payment_received_${orderId}`,
      eventType: 'payment.payment_received',
      ...(order.organizationId ? { targetOrganizationId: order.organizationId } : { targetUserId: order.payerUid }),
      title: 'Payment received',
      body: `We received your payment for ${order.description ?? 'your order'}.`,
      payload: { orderId },
    });
    stageAudit(tx, {
      actorId, actorRole: 'payment_gateway', action: 'PAYMENT_PAYMENT_RECEIVED', targetType: 'paymentOrders',
      targetId: orderId, reasonCode: 'RAZORPAY', correlationId, result: 'SUCCESS',
      beforeSummary: { status: order.status }, afterSummary: { status: to, reference: payment.paymentId },
    });
    return { status: to, replayed: false };
  });
};

const OrderIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);

export const startRazorpayPayment = domainCall('startRazorpayPayment', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const orderId = OrderIdSchema.safeParse(request.data?.orderId);
  if (!orderId.success) throw new DomainError('VALIDATION_FAILED', 'orderId is required', correlationId);
  requireConfigured(correlationId);
  const order = await loadPayableOrder(uid, orderId.data, correlationId);
  if (order.status !== 'awaiting_payment') {
    throw new DomainError('INVALID_STATE_TRANSITION', `This order is ${order.status}`, correlationId);
  }

  let razorpayOrderId: string | undefined = order.razorpay?.orderId;
  if (!razorpayOrderId) {
    const created = await razorpayApi('/orders', {
      amount: order.totalPaise, currency: 'INR', receipt: orderId.data.slice(0, 40), notes: { orderId: orderId.data },
    });
    razorpayOrderId = String(created.id);
    // Two taps at once can each create a Razorpay order; the first one stored wins.
    razorpayOrderId = await db().runTransaction(async tx => {
      const fresh = (await tx.get(orderRef(orderId.data))).data()!;
      if (fresh.razorpay?.orderId) return fresh.razorpay.orderId as string;
      tx.update(orderRef(orderId.data), { razorpay: { orderId: razorpayOrderId } });
      return razorpayOrderId!;
    });
  }
  return {
    keyId: process.env.RAZORPAY_KEY_ID,
    razorpayOrderId,
    amountPaise: order.totalPaise,
    description: order.description ?? 'HealthForce',
  };
}, { requireConsent: true, secrets: SECRETS, rateLimit: { limit: 30, windowSeconds: 3600 } });

const ConfirmSchema = z.object({
  orderId: OrderIdSchema,
  razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
  razorpaySignature: z.string(),
}).passthrough();

export const confirmRazorpayPayment = domainCall('confirmRazorpayPayment', async (request: CallableRequest) => {
  const uid = requireAuth(request);
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const parsed = ConfirmSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid payment confirmation', correlationId);
  requireConfigured(correlationId);
  const { orderId, razorpayPaymentId, razorpaySignature } = parsed.data;
  const order = await loadPayableOrder(uid, orderId, correlationId);
  const razorpayOrderId = order.razorpay?.orderId;
  // Signed by Razorpay over our stored order id, never the one the app sends.
  if (!razorpayOrderId || !hmacMatches(`${razorpayOrderId}|${razorpayPaymentId}`, razorpaySignature, process.env.RAZORPAY_KEY_SECRET!)) {
    throw new DomainError('VALIDATION_FAILED', 'Payment could not be verified', correlationId);
  }
  const result = await recordGatewayPayment(orderId, { paymentId: razorpayPaymentId, razorpayOrderId }, uid, correlationId);
  return { success: true, orderId, ...result };
}, { requireConsent: true, secrets: SECRETS, rateLimit: { limit: 30, windowSeconds: 3600 } });

/** Razorpay webhook: verified against the raw body, idempotent, always 200 once verified. */
export const razorpayWebhook = onRequest({ secrets: ['RAZORPAY_WEBHOOK_SECRET'] }, async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const raw = req.rawBody?.toString('utf8') ?? '';
  if (req.method !== 'POST' || !secret || !hmacMatches(raw, req.get('X-Razorpay-Signature'), secret)) {
    res.status(400).send('invalid');
    return;
  }
  const event = JSON.parse(raw) as DocumentData;
  const payment = event?.payload?.payment?.entity;
  const orderId = payment?.notes?.orderId;
  if (event.event === 'payment.captured' && typeof orderId === 'string' && OrderIdSchema.safeParse(orderId).success) {
    try {
      await recordGatewayPayment(orderId, {
        paymentId: String(payment.id), razorpayOrderId: String(payment.order_id), amountPaise: Number(payment.amount),
      }, 'system:razorpay', `rzp_${String(req.get('x-razorpay-event-id') ?? payment.id).slice(0, 60)}`);
    } catch (error) {
      // A mismatched payment needs a person, not a retry loop.
      console.error('Razorpay webhook could not record a payment', { orderId, paymentId: payment.id, error: String(error) });
    }
  }
  res.status(200).send('ok');
});

/** Staff refund a Razorpay-paid order through Razorpay, then record it. */
export const refundRazorpayOrder = domainCall('refundRazorpayOrder', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  requireStepUpAuth(request, correlationId, 600);
  const orderId = OrderIdSchema.safeParse(request.data?.orderId);
  if (!orderId.success) throw new DomainError('VALIDATION_FAILED', 'orderId is required', correlationId);
  requireConfigured(correlationId);
  const order = (await orderRef(orderId.data).get()).data();
  if (!order) throw new DomainError('RESOURCE_NOT_FOUND', 'Order not found', correlationId);
  if (order.provider !== 'razorpay' || !order.payment?.reference || !['refund_due', 'paid'].includes(order.status)) {
    throw new DomainError('INVALID_STATE_TRANSITION', 'This order has no Razorpay payment to refund', correlationId);
  }
  const amountPaise = Number(order.refundAmountPaise ?? order.totalPaise);
  // The idempotency key makes a repeated click return the same refund instead of a second one.
  const refund = await razorpayApi(`/payments/${order.payment.reference}/refund`,
    { amount: amountPaise, notes: { orderId: orderId.data } }, { 'X-Refund-Idempotency': `refund_${orderId.data}`.slice(0, 64) });

  await db().runTransaction(async tx => {
    const fresh = (await tx.get(orderRef(orderId.data))).data()!;
    if (fresh.status === 'refunded') return;
    const record: MoneyRecord = { reference: String(refund.id), method: 'razorpay', recordedBy: staffUid, amountPaise, atIso: new Date().toISOString() };
    transitionOrder(tx, orderId.data, 'refunded', { kind: 'refund_sent', amountPaise, actorId: staffUid, details: { reference: record.reference, method: 'razorpay' } }, { refund: record });
    enqueueNotification(tx, {
      dedupeKey: `payment_refund_sent_${orderId.data}`,
      eventType: 'payment.refund_sent',
      ...(fresh.organizationId ? { targetOrganizationId: fresh.organizationId } : { targetUserId: fresh.payerUid }),
      title: 'Refund sent',
      body: `Your refund for ${fresh.description ?? 'your order'} has been sent.`,
      payload: { orderId: orderId.data },
    });
    stageAudit(tx, {
      actorId: staffUid, actorRole: 'admin', action: 'PAYMENT_REFUND_SENT', targetType: 'paymentOrders',
      targetId: orderId.data, reasonCode: 'RAZORPAY', correlationId, result: 'SUCCESS',
      beforeSummary: { status: fresh.status }, afterSummary: { status: 'refunded', reference: record.reference },
    });
  });
  return { success: true, orderId: orderId.data, status: 'refunded', refundId: refund.id };
}, { audience: 'staff', secrets: SECRETS });
