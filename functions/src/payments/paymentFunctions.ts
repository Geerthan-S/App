/**
 * Payment recording for staff, and duty-booking orders.
 *
 * With the `manual` provider, money moves outside the app (UPI / bank transfer)
 * and staff record each payment, payout and refund here; every action writes a
 * ledger entry and an audit record. The `gateway` provider is reserved for a
 * licensed payment aggregator and refuses to run until one is integrated
 * (docs/business/payments.md).
 *
 * Recording a payment also triggers its effect: a subscription activates, a
 * last-minute search starts.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import type { DocumentData, DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { getBusinessConfig, isFlagEnabled, type LastMinutePolicy } from '../shared/businessConfig';
import { requireAdmin, requireStepUpAuth } from '../security/guards';
import { stageAudit } from '../audit/auditLogger';
import { enqueueNotification } from '../notifications/outbox';
import { applyExtension, subscriptionRef } from '../subscriptions/subscriptionCore';
import { searchDeadlineIso, startSearch } from '../lastMinute/lastMinuteCore';
import { dutyBookingCharges, platformFeeCharges } from './charges';
import { MoneyRecord, OrderStatus, orderRef, stageOrder, transitionOrder } from './orders';

const RecordSchema = z.object({
  orderId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/),
  action: z.enum(['payment_received', 'payout_sent', 'refund_sent', 'compensation_sent', 'cancel']),
  reference: z.string().trim().min(2).max(120),
  method: z.enum(['upi', 'bank_transfer', 'cash', 'card', 'other']).default('upi'),
});

const ALLOWED_FROM: Record<string, OrderStatus[]> = {
  payment_received: ['awaiting_payment'],
  payout_sent: ['payout_due'],
  refund_sent: ['refund_due', 'paid'],
  compensation_sent: ['refund_due', 'refunded'],
  cancel: ['awaiting_payment'],
};

export interface PaymentEffects {
  subSnap: DocumentSnapshot | null;
  dutySnap: DocumentSnapshot | null;
  /** A duty can hold a newer request than this order's; only touch the request this order paid for. */
  ownsRequest: boolean;
}

/** Reads what a payment, payout or refund on this order affects. Call before any write in the transaction. */
export const readPaymentEffects = async (
  tx: Transaction, orderId: string, order: DocumentData, receiving: boolean
): Promise<PaymentEffects> => {
  const subSnap = receiving && order.type === 'subscription' ? await tx.get(subscriptionRef(order.payerUid)) : null;
  const dutySnap = order.type === 'last_minute' && order.dutyId ? await tx.get(db().collection('duties').doc(order.dutyId)) : null;
  const lastMinute = dutySnap?.data()?.lastMinute;
  return { subSnap, dutySnap, ownsRequest: lastMinute?.orderId === orderId && lastMinute?.status !== 'withdrawn' };
};

/**
 * Marks an order paid and applies its effect: a subscription activates, a
 * last-minute search starts (or the money is marked for refund if it came too late).
 * Shared by staff recording (manual) and verified gateway payments.
 */
export const applyPaymentReceived = (
  tx: Transaction, orderId: string, order: DocumentData, record: MoneyRecord, actorId: string,
  effects: PaymentEffects, lastMinutePolicy: LastMinutePolicy, lateMoney: boolean
): { to: OrderStatus; note: string } => {
  const { subSnap, dutySnap, ownsRequest } = effects;
  const lastMinute = dutySnap?.data()?.lastMinute;
  let to: OrderStatus = 'paid';
  let note = '';
  transitionOrder(tx, orderId, to, { kind: 'payment_received', amountPaise: order.totalPaise, actorId, details: { reference: record.reference, method: record.method } }, { payment: record, paidAt: nowTimestamp() });
  if (subSnap) {
    const until = applyExtension(tx, order.payerUid, subSnap, order.plan.kind, order.plan.durationMonths, `order:${orderId}`, order.plan.planId);
    note = `Plan active until ${until}`;
  }
  if (dutySnap?.exists) {
    const stillOpen = ownsRequest && lastMinute?.status === 'awaiting_payment' &&
      new Date(searchDeadlineIso(dutySnap.data()!.schedule.startAt, lastMinutePolicy)).getTime() > Date.now() &&
      (dutySnap.data()!.remainingHeadcount ?? 0) > 0;
    if (stillOpen) {
      startSearch(tx, dutySnap, lastMinutePolicy);
      note = 'Search started';
    } else {
      // Paid too late to search: refund straight away.
      if (ownsRequest) tx.update(dutySnap.ref, { 'lastMinute.status': 'refund_due', updatedAt: nowTimestamp() });
      transitionOrder(tx, orderId, 'refund_due', {
        kind: 'refund_due', amountPaise: order.totalPaise, actorId,
        details: { reason: lateMoney ? 'PAID_AFTER_WITHDRAWAL' : 'PAID_AFTER_SEARCH_WINDOW' },
      });
      to = 'refund_due';
      note = lateMoney ? 'The request was withdrawn: marked for refund' : 'Paid after the search window: marked for refund';
    }
  }
  return { to, note };
};

/** Staff record money that moved outside the app. */
export const recordPaymentAction = domainCall('recordPaymentAction', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const staffUid = requireAdmin(request, correlationId);
  requireStepUpAuth(request, correlationId, 600);
  const parsed = RecordSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Invalid payment record', correlationId);
  const { orderId, action, reference, method } = parsed.data;
  const lastMinutePolicy = await getBusinessConfig('last_minute_policy');

  const result = await db().runTransaction(async tx => {
    const snap = await tx.get(orderRef(orderId));
    if (!snap.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Order not found', correlationId);
    const order = snap.data()!;
    // UPI orders too: a payment the bank alert could not match is recorded by staff.
    if (order.provider !== 'manual' && order.provider !== 'upi') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'Only manual and UPI orders are recorded by staff', correlationId);
    }
    // Money can arrive for a last-minute request that was withdrawn unpaid: record it, then refund it.
    const lateMoney = action === 'payment_received' && order.type === 'last_minute' && order.status === 'cancelled';
    if (!ALLOWED_FROM[action].includes(order.status) && !lateMoney) {
      throw new DomainError('INVALID_STATE_TRANSITION', `Cannot record ${action} on an order that is ${order.status}`, correlationId);
    }
    if (action === 'compensation_sent' && (!(order.compensationPaise > 0) || order.compensation)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'No compensation is owed on this order', correlationId);
    }

    // Effect reads happen before any write.
    const effects = await readPaymentEffects(tx, orderId, order, action === 'payment_received');
    const { dutySnap, ownsRequest } = effects;

    const record: MoneyRecord = {
      reference, method, recordedBy: staffUid, amountPaise: order.totalPaise, atIso: new Date().toISOString(),
    };
    let to: OrderStatus;
    let note = '';
    switch (action) {
      case 'payment_received': {
        ({ to, note } = applyPaymentReceived(tx, orderId, order, record, staffUid, effects, lastMinutePolicy, lateMoney));
        break;
      }
      case 'payout_sent':
        to = 'paid_out';
        transitionOrder(tx, orderId, to, { kind: 'payout_sent', amountPaise: order.breakdown.passThroughPaise, actorId: staffUid, details: { reference, method } }, { payout: { ...record, amountPaise: order.breakdown.passThroughPaise } });
        break;
      case 'refund_sent': {
        to = 'refunded';
        const amount = order.refundAmountPaise ?? order.totalPaise;
        transitionOrder(tx, orderId, to, { kind: 'refund_sent', amountPaise: amount, actorId: staffUid, details: { reference, method } }, { refund: { ...record, amountPaise: amount } });
        if (dutySnap?.exists && ownsRequest) {
          tx.update(dutySnap.ref, { 'lastMinute.status': 'refunded', updatedAt: nowTimestamp() });
        }
        break;
      }
      case 'compensation_sent':
        // Separate from the refund, so either can be recorded first; the order status follows the refund.
        to = order.status;
        transitionOrder(tx, orderId, to, {
          kind: 'compensation_sent', amountPaise: order.compensationPaise, actorId: staffUid, details: { reference, method, doctorId: order.doctorId ?? null },
        }, { compensation: { ...record, amountPaise: order.compensationPaise } });
        break;
      default:
        to = 'cancelled';
        transitionOrder(tx, orderId, to, { kind: 'order_cancelled', amountPaise: 0, actorId: staffUid, details: { reference } });
    }

    if (order.payerUid || order.organizationId) {
      const message = {
        payment_received: ['Payment received', `We received ${order.description ? `your payment for ${order.description}` : 'your payment'}.`],
        payout_sent: ['Payout sent', 'Your duty payment has been sent.'],
        refund_sent: ['Refund sent', `Your refund for ${order.description ?? 'your order'} has been sent.`],
        compensation_sent: ['Compensation sent', 'Your compensation for a cancelled booking has been sent.'],
        cancel: ['Order cancelled', `${order.description ?? 'Your order'} was cancelled.`],
      }[action];
      const payoutToDoctor = (action === 'payout_sent' || action === 'compensation_sent') && order.doctorId;
      enqueueNotification(tx, {
        dedupeKey: `payment_${action}_${orderId}`,
        eventType: `payment.${action}`,
        ...(payoutToDoctor ? { targetUserId: order.doctorId } :
          order.organizationId ? { targetOrganizationId: order.organizationId } : { targetUserId: order.payerUid }),
        title: message[0],
        body: message[1],
        payload: { orderId },
      });
    }
    stageAudit(tx, {
      actorId: staffUid, actorRole: 'admin', action: `PAYMENT_${action.toUpperCase()}`, targetType: 'paymentOrders',
      targetId: orderId, reasonCode: method.toUpperCase(), correlationId, result: 'SUCCESS',
      beforeSummary: { status: order.status }, afterSummary: { status: to, reference },
    });
    return { status: to, note };
  });

  return { success: true, orderId, ...result };
}, { audience: 'staff' });

export const listPaymentOrders = domainCall('listPaymentOrders', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const status = z.enum(['all', 'awaiting_payment', 'paid', 'payout_due', 'paid_out', 'refund_due', 'refunded', 'cancelled'])
    .catch('all').parse(request.data?.status);
  let query = db().collection('paymentOrders').orderBy('createdAt', 'desc').limit(100);
  if (status !== 'all') query = db().collection('paymentOrders').where('status', '==', status).orderBy('createdAt', 'desc').limit(100);
  const snap = await query.get();
  const totals = { paidPaise: 0, platformRevenuePaise: 0, gstPaise: 0 };
  const orders = snap.docs.map(d => {
    const o = d.data();
    if (['paid', 'payout_due', 'paid_out'].includes(o.status)) {
      totals.paidPaise += o.totalPaise ?? 0;
      totals.platformRevenuePaise += o.breakdown?.platformRevenuePaise ?? 0;
      totals.gstPaise += o.breakdown?.gstPaise ?? 0;
    }
    return {
      orderId: d.id, type: o.type, status: o.status, description: o.description, totalPaise: o.totalPaise,
      breakdown: o.breakdown, payerUid: o.payerUid, organizationId: o.organizationId, doctorId: o.doctorId,
      provider: o.provider, payment: o.payment, payout: o.payout, refund: o.refund,
      refundAmountPaise: o.refundAmountPaise ?? null, compensationPaise: o.compensationPaise ?? null, compensation: o.compensation ?? null,
      createdAt: o.createdAt?.toDate?.().toISOString() ?? null,
    };
  });
  return { status, orders, totals };
}, { audience: 'staff' });

/**
 * Duty bookings follow the assignment: an order is created when the doctor
 * confirms (if payments are on), becomes payout_due when the shift completes,
 * and is refunded or cancelled when the assignment is cancelled.
 */
export const syncDutyBookingOrder = onDocumentWritten('assignments/{assignmentId}', async event => {
  // Last-minute bookings are created already confirmed, so creates count too.
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  if (!after || before?.status === after.status) return;
  const assignmentId = event.params.assignmentId;
  const ref = orderRef(`duty_${assignmentId}`);
  const doctorRef = orderRef(`dutydoc_${assignmentId}`);

  if (after.status === 'confirmed' && before?.status !== 'confirmed') {
    if (!(await isFlagEnabled('payments_enabled'))) return;
    const policy = await getBusinessConfig('payment_policy');
    // Only manual mode holds the doctor's pay; razorpay and upi take the fee alone.
    const hospital = policy.provider === 'manual'
      ? dutyBookingCharges(Number(after.termsSnapshot?.amount ?? 0), policy.platformFeeInr, policy.gstRatePercent)
      : platformFeeCharges(policy.platformFeeInr, policy.gstRatePercent);
    const doctor = platformFeeCharges(policy.doctorFeeInr, policy.gstRatePercent);
    const description = `${after.specialtyName ?? 'Duty'} at ${after.facilityName ?? 'hospital'}`;
    await db().runTransaction(async tx => {
      const [hospitalSnap, doctorSnap] = await Promise.all([tx.get(ref), tx.get(doctorRef)]);
      // A zero total (free launch period) creates no order: there is nothing to pay.
      if (!hospitalSnap.exists && hospital.totalPaise > 0) {
        stageOrder(tx, {
          orderId: ref.id, type: 'duty_booking', payerUid: null, organizationId: after.organizationId,
          doctorId: after.doctorId, assignmentId, dutyId: after.dutyId, description, breakdown: hospital,
        }, policy, 'system:payments');
        enqueueNotification(tx, {
          dedupeKey: `payment_due_${assignmentId}`,
          eventType: 'payment.due',
          targetOrganizationId: after.organizationId,
          title: 'Payment due for confirmed duty',
          body: hospital.passThroughPaise > 0
            ? `Pay ₹${(hospital.totalPaise / 100).toFixed(2)} for ${after.doctorName ?? 'the doctor'}'s shift. The doctor is paid after check-out.`
            : `Pay the ₹${(hospital.totalPaise / 100).toFixed(2)} booking fee for ${after.doctorName ?? 'the doctor'}'s shift.`,
          payload: { orderId: ref.id, assignmentId },
        });
      }
      if (!doctorSnap.exists && doctor.totalPaise > 0 && after.doctorId) {
        // The doctor pays their own fee: payerUid, not the hospital's organizationId.
        stageOrder(tx, {
          orderId: doctorRef.id, type: 'duty_booking', payerUid: after.doctorId, organizationId: null,
          doctorId: after.doctorId, assignmentId, dutyId: after.dutyId, description, breakdown: doctor,
        }, policy, 'system:payments');
        enqueueNotification(tx, {
          dedupeKey: `payment_due_doctor_${assignmentId}`,
          eventType: 'payment.due',
          targetUserId: after.doctorId,
          title: 'Booking fee due',
          body: `Pay the ₹${(doctor.totalPaise / 100).toFixed(2)} booking fee for your shift at ${after.facilityName ?? 'the hospital'}.`,
          payload: { orderId: doctorRef.id, assignmentId },
        });
      }
    });
    return;
  }

  const terminal = after.status === 'completed' ? 'completed' : ['cancelled', 'expired'].includes(after.status) ? 'released' : null;
  if (!terminal) return;
  await db().runTransaction(async tx => {
    const snaps = await Promise.all([tx.get(ref), tx.get(doctorRef)]);
    for (const snap of snaps) {
      if (!snap.exists) continue;
      const order = snap.data()!;
      // A fee-only order (no doctor pay held) is finished once paid.
      if (terminal === 'completed' && order.status === 'paid' && order.breakdown.passThroughPaise > 0) {
        transitionOrder(tx, snap.id, 'payout_due', { kind: 'payout_due', amountPaise: order.breakdown.passThroughPaise, actorId: 'system:payments' });
      } else if (terminal === 'released' && order.status === 'paid') {
        transitionOrder(tx, snap.id, 'refund_due', { kind: 'refund_due', amountPaise: order.totalPaise, actorId: 'system:payments', details: { reason: `ASSIGNMENT_${String(after.status).toUpperCase()}` } }, { refundAmountPaise: order.totalPaise });
      } else if (terminal === 'released' && order.status === 'awaiting_payment') {
        transitionOrder(tx, snap.id, 'cancelled', { kind: 'order_cancelled', amountPaise: 0, actorId: 'system:payments' });
      }
    }
  });
});
