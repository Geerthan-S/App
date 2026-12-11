/**
 * Business settings for attendance, payments, subscriptions, last-minute
 * confirmation, community channels and the AI assistant.
 *
 * Each block lives in `configuration/{key}`, is edited by super admins through
 * `updatePlatformConfig` (schemas below), and falls back field by field to the
 * defaults here, so a missing or partial document never breaks a workflow.
 */

import { z } from 'zod';
import { db } from './firestoreHelpers';

export const AttendancePolicySchema = z.object({
  /** How far from the facility a scan may be and still count as on site. */
  radiusMeters: z.number().int().min(10).max(5000),
  /** Minutes after the shift start before a check-in counts as late. */
  lateToleranceMinutes: z.number().int().min(0).max(240),
  /** Minutes before the shift end before a check-out counts as early. */
  earlyLeaveToleranceMinutes: z.number().int().min(0).max(240),
  /** How long a displayed QR code stays valid. */
  codeTtlSeconds: z.number().int().min(30).max(600),
  /** Check-in opens this many minutes before the shift start. */
  checkInOpensMinutesBefore: z.number().int().min(0).max(720),
}).strict();
export type AttendancePolicy = z.infer<typeof AttendancePolicySchema>;

export const PaymentPolicySchema = z.object({
  /**
   * `manual`: money moves outside the app (UPI / bank transfer) and staff record
   * each payment, payout and refund in the admin portal.
   * `razorpay`: the payer pays the platform's own charges (fee + GST) through
   * Razorpay Checkout. The doctor's pay never passes through the platform in this
   * mode: holding it would be payment aggregation, which needs an RBI licence.
   * `upi`: the payer pays the platform's own charges straight to the platform's
   * merchant UPI ID; the bank's DKIM-signed credit alert email confirms it
   * (payments/upi.ts). Like `razorpay`, the doctor's pay never passes through.
   */
  provider: z.enum(['manual', 'razorpay', 'upi']),
  /** Booking fee the hospital is charged per confirmed duty, in rupees. 0 while bookings are free. */
  platformFeeInr: z.number().min(0).max(10000),
  /** Booking fee the doctor is charged per confirmed duty, in rupees. 0 while bookings are free. */
  doctorFeeInr: z.number().min(0).max(10000),
  /** The usual fee, shown struck out next to the fee charged while it is lower (e.g. ~~₹49~~ ₹0). */
  listFeeInr: z.number().min(0).max(10000),
  /** GST rate applied to the platform's own charges only. */
  gstRatePercent: z.number().min(0).max(28),
  /** Shown to payers when the provider is `manual` (e.g. the platform's UPI ID). */
  manualInstructions: z.string().trim().max(500),
  /** The platform's merchant UPI ID payers pay to in `upi` mode, e.g. healthforce@icici. */
  upiId: z.union([z.literal(''), z.string().trim().regex(/^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9]{2,64}$/)]),
  /** Payee name shown in the UPI app. */
  upiPayeeName: z.string().trim().max(60),
  /** DKIM domains whose credit alerts are trusted, e.g. icicibank.com. */
  bankAlertDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)).max(5),
  /** Last 4 digits of the merchant account; an alert must name it, so another account's alert never counts. */
  bankAccountLast4: z.union([z.literal(''), z.string().regex(/^\d{4}$/)]),
  /** Days after completion the poster has to pay the doctor; later counts as paid late. */
  dutyPaymentDueDays: z.number().int().min(0).max(60),
}).strict();
export type PaymentPolicy = z.infer<typeof PaymentPolicySchema>;

export const SubscriptionPlanSchema = z.object({
  planId: z.string().regex(/^[a-z0-9_]{2,40}$/),
  kind: z.enum(['premium', 'ai']),
  name: z.string().trim().min(2).max(60),
  priceInr: z.number().min(0).max(100000),
  durationMonths: z.number().int().min(1).max(36),
  active: z.boolean(),
  /** Head start on radius alerts over plans with a smaller value. Missing or 0: no head start. */
  alertLeadMinutes: z.number().int().min(0).max(240).optional(),
}).strict();
export type SubscriptionPlan = z.infer<typeof SubscriptionPlanSchema>;

export const SubscriptionPolicySchema = z.object({
  plans: z.array(SubscriptionPlanSchema).min(1).max(10)
    .refine(plans => new Set(plans.map(p => p.planId)).size === plans.length, 'Duplicate planId'),
  /** New duties are shown only to premium doctors for this many minutes. 0 turns early access off. */
  earlyAccessMinutes: z.number().int().min(0).max(1440),
}).strict();
export type SubscriptionPolicy = z.infer<typeof SubscriptionPolicySchema>;

export const RadiusAlertPolicySchema = z.object({
  radiusChoicesKm: z.array(z.number().min(1).max(100)).min(1).max(8)
    .refine(list => new Set(list).size === list.length, 'Duplicate radius'),
  defaultRadiusKm: z.number().min(1).max(100),
}).strict();
export type RadiusAlertPolicy = z.infer<typeof RadiusAlertPolicySchema>;

export const LastMinutePolicySchema = z.object({
  /** A duty counts as last-minute when it starts within this many hours of the request. */
  windowHours: z.number().int().min(1).max(72),
  /** Confirmation charge in rupees, before GST. */
  confirmationChargeInr: z.number().min(0).max(10000),
  /** Stop searching this many minutes before the shift starts, then refund in full. */
  searchCloseMinutesBeforeStart: z.number().int().min(0).max(720),
}).strict();
export type LastMinutePolicy = z.infer<typeof LastMinutePolicySchema>;

export const WithdrawalReasonSchema = z.object({
  code: z.string().regex(/^[a-z0-9_]{2,40}$/),
  label: z.string().trim().min(2).max(80),
  requiresDetails: z.boolean(),
  /** `repost_check` is also checked automatically for a similar new duty. */
  verification: z.enum(['repost_check', 'manual']),
}).strict();
export type WithdrawalReason = z.infer<typeof WithdrawalReasonSchema>;

export const WithdrawalPolicySchema = z.object({
  reasons: z.array(WithdrawalReasonSchema).min(1).max(12)
    .refine(reasons => new Set(reasons.map(r => r.code)).size === reasons.length, 'Duplicate reason code'),
  /** After this many withdrawals in the window, the next request needs staff approval. */
  approvalThreshold: z.object({
    count: z.number().int().min(1).max(50),
    windowDays: z.number().int().min(1).max(365),
  }).strict(),
}).strict();
export type WithdrawalPolicy = z.infer<typeof WithdrawalPolicySchema>;

export const CompensationTierSchema = z.object({
  /** Applies when at least this many hours remain before the shift starts. */
  minHoursBeforeStart: z.number().min(0).max(720),
  /** Share of the duty amount the cancelling side owes the other side. */
  percent: z.number().min(0).max(100),
}).strict();
export type CompensationTier = z.infer<typeof CompensationTierSchema>;

export const CancellationPolicySchema = z.object({
  compensationTiers: z.array(CompensationTierSchema).min(1).max(8)
    .refine(tiers => new Set(tiers.map(t => t.minHoursBeforeStart)).size === tiers.length, 'Duplicate tier')
    .refine(tiers => tiers.some(t => t.minHoursBeforeStart === 0), 'One tier must start at 0 hours'),
  /** Time the other side has to answer before staff decide. */
  responseWindowMinutes: z.number().int().min(10).max(2880),
  /** The answer window never runs later than this before the shift start. */
  closeMinutesBeforeStart: z.number().int().min(0).max(1440),
  /** Characters the written reason for breaking a confirmed booking needs. */
  minReasonLength: z.number().int().min(10).max(500),
}).strict();
export type CancellationPolicy = z.infer<typeof CancellationPolicySchema>;

export const SosPolicySchema = z.object({
  /** Text messages to emergency contacts. `none` until a DLT-registered provider is connected. */
  smsProvider: z.enum(['none']),
  /** An SOS not acknowledged within this time is marked overdue for staff. */
  opsResponseMinutes: z.number().int().min(1).max(60),
  maxEmergencyContacts: z.number().int().min(1).max(10),
  /** Days after an SOS closes before its positions and phone number are erased. */
  locationRetentionDays: z.number().int().min(1).max(365),
}).strict();
export type SosPolicy = z.infer<typeof SosPolicySchema>;

export const LendingPolicySchema = z.object({
  /** `none` until a regulated lender is integrated (docs/business/lending.md). */
  provider: z.enum(['none']),
  partnerName: z.string().trim().max(120),
  model: z.enum(['poster_credit_line', 'receivable_purchase']),
  /** Shown to borrowers; the lender's and platform's contact for complaints. */
  grievanceOfficer: z.object({
    name: z.string().trim().max(120),
    email: z.union([z.literal(''), z.string().trim().email().max(200)]),
    phone: z.string().trim().max(30),
  }).strict(),
}).strict();
export type LendingPolicy = z.infer<typeof LendingPolicySchema>;

export const ChannelPolicySchema = z.object({
  maxMessageLength: z.number().int().min(100).max(4000),
  maxVoiceSeconds: z.number().int().min(10).max(600),
  /** Channels one user may own. */
  maxOwnedChannels: z.number().int().min(1).max(100),
  /** How long a sender may delete a message for everyone. */
  deleteForEveryoneMinutes: z.number().int().min(0).max(10080),
  /** Chats one forward may reach. */
  maxForwardTargets: z.number().int().min(1).max(20),
}).strict();
export type ChannelPolicy = z.infer<typeof ChannelPolicySchema>;

export const AiPolicySchema = z.object({
  /** OpenAI model name sent with each request. */
  model: z.string().trim().min(2).max(80),
  /** Questions each account may ask before an AI plan is needed. */
  freeQuestions: z.number().int().min(0).max(100),
  maxOutputTokens: z.number().int().min(100).max(4000),
}).strict();
export type AiPolicy = z.infer<typeof AiPolicySchema>;

/** Security deposit behind the Assured badge. Held outside the app until an escrow partner is live. */
export const AssuredPolicySchema = z.object({
  doctorDepositInr: z.number().min(0).max(100000),
  posterDepositInr: z.number().min(0).max(500000),
}).strict();
export type AssuredPolicy = z.infer<typeof AssuredPolicySchema>;

export const BUSINESS_DEFAULTS = {
  attendance_policy: {
    radiusMeters: 10,
    lateToleranceMinutes: 15,
    earlyLeaveToleranceMinutes: 15,
    codeTtlSeconds: 90,
    checkInOpensMinutesBefore: 120,
  } as AttendancePolicy,
  payment_policy: {
    provider: 'manual',
    platformFeeInr: 0,
    doctorFeeInr: 0,
    listFeeInr: 49,
    gstRatePercent: 18,
    manualInstructions: '',
    upiId: '',
    upiPayeeName: 'HealthForce',
    bankAlertDomains: [],
    bankAccountLast4: '',
    dutyPaymentDueDays: 3,
  } as PaymentPolicy,
  subscription_policy: {
    plans: [
      { planId: 'premium_6m', kind: 'premium', name: 'Premium (6 months)', priceInr: 1000, durationMonths: 6, active: true },
      { planId: 'ai_1m', kind: 'ai', name: 'AI Assistant (1 month)', priceInr: 299, durationMonths: 1, active: true },
    ],
    earlyAccessMinutes: 60,
  } as SubscriptionPolicy,
  radius_alert_policy: {
    radiusChoicesKm: [5, 10, 20, 50],
    defaultRadiusKm: 10,
  } as RadiusAlertPolicy,
  last_minute_policy: {
    windowHours: 18,
    confirmationChargeInr: 100,
    searchCloseMinutesBeforeStart: 60,
  } as LastMinutePolicy,
  withdrawal_policy: {
    reasons: [
      { code: 'found_doctor_elsewhere', label: 'Found a doctor elsewhere', requiresDetails: true, verification: 'manual' },
      { code: 'no_longer_needed', label: 'No longer needed', requiresDetails: false, verification: 'manual' },
      { code: 'posted_by_mistake', label: 'Posted by mistake', requiresDetails: false, verification: 'repost_check' },
      { code: 'management_cancelled', label: 'Management cancelled the shift', requiresDetails: false, verification: 'manual' },
      { code: 'other', label: 'Other', requiresDetails: true, verification: 'manual' },
    ],
    approvalThreshold: { count: 3, windowDays: 30 },
  } as WithdrawalPolicy,
  cancellation_policy: {
    compensationTiers: [
      // Meeting 2026-12-05: half the duty pay when cancelling within a day of the start.
      { minHoursBeforeStart: 24, percent: 0 },
      { minHoursBeforeStart: 0, percent: 50 },
    ],
    responseWindowMinutes: 120,
    closeMinutesBeforeStart: 60,
    minReasonLength: 30,
  } as CancellationPolicy,
  sos_policy: {
    smsProvider: 'none',
    opsResponseMinutes: 5,
    maxEmergencyContacts: 3,
    locationRetentionDays: 90,
  } as SosPolicy,
  channel_policy: {
    maxMessageLength: 2000,
    maxVoiceSeconds: 120,
    maxOwnedChannels: 10,
    deleteForEveryoneMinutes: 60,
    maxForwardTargets: 5,
  } as ChannelPolicy,
  lending_policy: {
    provider: 'none',
    partnerName: '',
    model: 'poster_credit_line',
    grievanceOfficer: { name: '', email: '', phone: '' },
  } as LendingPolicy,
  assured_policy: { doctorDepositInr: 2000, posterDepositInr: 10000 } as AssuredPolicy,
  ai_policy: {
    model: 'gpt-4o-mini',
    freeQuestions: 1,
    maxOutputTokens: 800,
  } as AiPolicy,
};

export type BusinessConfigKey = keyof typeof BUSINESS_DEFAULTS;

export const BUSINESS_CONFIG_SCHEMAS: Record<BusinessConfigKey, z.ZodObject> = {
  attendance_policy: AttendancePolicySchema,
  payment_policy: PaymentPolicySchema,
  subscription_policy: SubscriptionPolicySchema,
  radius_alert_policy: RadiusAlertPolicySchema,
  last_minute_policy: LastMinutePolicySchema,
  withdrawal_policy: WithdrawalPolicySchema,
  cancellation_policy: CancellationPolicySchema,
  sos_policy: SosPolicySchema,
  channel_policy: ChannelPolicySchema,
  lending_policy: LendingPolicySchema,
  ai_policy: AiPolicySchema,
  assured_policy: AssuredPolicySchema,
};

/** Merges stored fields over the defaults, keeping a default wherever a stored field is invalid. */
export const mergeWithDefaults = <K extends BusinessConfigKey>(
  key: K, stored: Record<string, unknown> | undefined
): typeof BUSINESS_DEFAULTS[K] => {
  const defaults = BUSINESS_DEFAULTS[key] as Record<string, unknown>;
  const schema = BUSINESS_CONFIG_SCHEMAS[key];
  const merged: Record<string, unknown> = { ...defaults };
  for (const field of Object.keys(defaults)) {
    if (stored && field in stored) {
      const fieldSchema = schema.shape[field] as z.ZodTypeAny;
      if (fieldSchema.safeParse(stored[field]).success) merged[field] = stored[field];
    }
  }
  return merged as typeof BUSINESS_DEFAULTS[K];
};

export async function getBusinessConfig<K extends BusinessConfigKey>(key: K): Promise<typeof BUSINESS_DEFAULTS[K]> {
  try {
    const data = (await db().collection('configuration').doc(key).get()).data();
    return mergeWithDefaults(key, data);
  } catch (_) {
    return { ...BUSINESS_DEFAULTS[key] };
  }
}

export async function isFlagEnabled(flagKey: string): Promise<boolean> {
  const snap = await db().collection('featureFlags').doc(flagKey).get();
  return Boolean(snap.exists && snap.data()?.enabled);
}
