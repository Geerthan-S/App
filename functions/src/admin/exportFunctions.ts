/**
 * Staff data tools (meeting 2026-12-05): CSV exports, the leads list for
 * colleges and coaching centres, and the cancellation-dues queue.
 *
 * Exports are super-admin only, need a recent sign-in, return fixed columns
 * (never ID documents, phone numbers, evidence paths or tokens) and are
 * audited per page. The portal turns the rows into a CSV file.
 */

import type { CallableRequest } from 'firebase-functions/v2/https';
import { FieldPath } from 'firebase-admin/firestore';
import { z } from 'zod';
import { domainCall } from '../shared/callable';
import { DomainError } from '../shared/errors';
import { db, nowTimestamp, sanitizeCorrelationId } from '../shared/firestoreHelpers';
import { DocIdSchema } from '../shared/schemas';
import { requireAdmin, requireStepUpAuth, requireSuperAdmin } from '../security/guards';
import { stageAudit, logAudit } from '../audit/auditLogger';

const iso = (v: unknown): string | null => {
  const t = v as { toDate?: () => Date } | string | null | undefined;
  if (!t) return null;
  if (typeof t === 'string') return t;
  return t.toDate?.().toISOString() ?? null;
};
const inr = (paise: unknown) => (typeof paise === 'number' ? paise / 100 : null);

type Row = Record<string, string | number | boolean | null>;
type Dataset = { collection: string; columns: (id: string, d: FirebaseFirestore.DocumentData) => Row };

/** Each dataset's columns. Adding a column here is the only way it leaves the database. */
export const DATASETS: Record<string, Dataset> = {
  users: { collection: 'users', columns: (id, d) => ({
    uid: id, role: d.role ?? null, status: d.status ?? null, createdAt: iso(d.createdAt), consentVersion: d.consentVersion ?? null,
  }) },
  duties: { collection: 'duties', columns: (id, d) => ({
    dutyId: id, organizationId: d.organizationId ?? null, facilityName: d.facilityName ?? null, city: d.city ?? null,
    specialtyName: d.specialtyName ?? null, status: d.status ?? null, startAt: d.schedule?.startAt ?? null,
    endAt: d.schedule?.endAt ?? null, amountInr: d.paymentTerms?.amount ?? null, headcount: d.headcount ?? null, createdAt: iso(d.createdAt),
  }) },
  payments: { collection: 'paymentOrders', columns: (id, d) => ({
    orderId: id, type: d.type ?? null, status: d.status ?? null, payerUid: d.payerUid ?? null, provider: d.provider ?? null,
    totalInr: inr(d.breakdown?.totalPaise), createdAt: iso(d.createdAt), paidAt: iso(d.paidAt),
  }) },
  dutyPayments: { collection: 'assignments', columns: (id, d) => ({
    assignmentId: id, dutyId: d.dutyId ?? null, organizationId: d.organizationId ?? null, doctorId: d.doctorId ?? null,
    status: d.status ?? null, amountInr: d.termsSnapshot?.amount ?? null, agreedTotalInr: d.agreedTotalInr ?? null,
    payStatus: d.dutyPayment?.status ?? null, dueAt: d.dutyPayment?.dueAt ?? null, daysLate: d.dutyPayment?.daysLate ?? null,
  }) },
  cancellations: { collection: 'cancellationDues', columns: (id, d) => ({
    assignmentId: id, debtorSide: d.debtorSide ?? null, debtorId: d.debtorId ?? null, creditorId: d.creditorId ?? null,
    amountInr: inr(d.amountPaise), status: d.status ?? null, createdAt: iso(d.createdAt),
  }) },
  reviews: { collection: 'feedback', columns: (id, d) => ({
    feedbackId: id, assignmentId: d.assignmentId ?? null, targetType: d.targetType ?? null, targetId: d.targetId ?? null,
    authorId: d.authorId ?? null, rating: d.rating ?? null, lowRatingReason: d.lowRatingReason ?? null,
    comment: d.comment ?? null, createdAt: iso(d.createdAt),
  }) },
  reports: { collection: 'moderationReports', columns: (id, d) => ({
    reportId: id, kind: d.kind ?? 'community', targetType: d.targetType ?? null, targetId: d.targetId ?? null,
    reporterId: d.reporterId ?? null, reason: d.reason ?? null, priority: d.priority ?? null, status: d.status ?? null,
    createdAt: iso(d.createdAt),
  }) },
  leads: { collection: 'leads', columns: (id, d) => ({
    leadId: id, kind: d.kind ?? null, name: d.name ?? null, city: d.city ?? null, contactName: d.contactName ?? null,
    contactEmail: d.contactEmail ?? null, status: d.status ?? null, notes: d.notes ?? null, createdAt: iso(d.createdAt),
  }) },
};

const PAGE = 500;

export const exportAdminData = domainCall('exportAdminData', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const uid = requireSuperAdmin(request, correlationId);
  requireStepUpAuth(request, correlationId, 600);
  const parsed = z.object({
    dataset: z.enum(Object.keys(DATASETS) as [string, ...string[]]),
    cursor: DocIdSchema.optional(),
    correlationId: z.string().optional(),
  }).strict().safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Pick a dataset to export', correlationId);
  const { dataset, cursor } = parsed.data;
  const { collection, columns } = DATASETS[dataset];

  let q = db().collection(collection).orderBy(FieldPath.documentId()).limit(PAGE);
  if (cursor) q = q.startAfter(cursor);
  const snap = await q.get();
  const rows = snap.docs.map(doc => columns(doc.id, doc.data()));
  await logAudit({
    actorId: uid, actorRole: 'super_admin', action: 'DATA_EXPORTED', targetType: collection, targetId: dataset,
    reasonCode: 'ADMIN_EXPORT', correlationId, result: 'SUCCESS', afterSummary: { rows: rows.length, cursor: cursor ?? null },
  });
  return { rows, nextCursor: snap.size === PAGE ? snap.docs[snap.size - 1].id : null };
}, { audience: 'staff', rateLimit: { limit: 120, windowSeconds: 3600 } });

const LeadSchema = z.object({
  leadId: DocIdSchema.optional(),
  kind: z.enum(['college', 'coaching_centre', 'hospital', 'other']),
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().max(80).optional(),
  contactName: z.string().trim().max(80).optional(),
  contactEmail: z.string().trim().email().max(120).optional().or(z.literal('')),
  status: z.enum(['new', 'contacted', 'interested', 'onboarded', 'not_interested']),
  notes: z.string().trim().max(1000).optional(),
  correlationId: z.string().optional(),
}).strict();

/** Adds or updates a sales lead (colleges, coaching centres). */
export const saveLead = domainCall('saveLead', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  const uid = requireAdmin(request, correlationId);
  const parsed = LeadSchema.safeParse(request.data);
  if (!parsed.success) throw new DomainError('VALIDATION_FAILED', 'Check the lead details', correlationId, parsed.error.flatten().fieldErrors);
  const { leadId, correlationId: _c, ...fields } = parsed.data;
  const ref = leadId ? db().collection('leads').doc(leadId) : db().collection('leads').doc();
  await db().runTransaction(async tx => {
    const existing = await tx.get(ref);
    if (leadId && !existing.exists) throw new DomainError('RESOURCE_NOT_FOUND', 'Lead not found', correlationId);
    tx.set(ref, { ...fields, updatedAt: nowTimestamp(), updatedBy: uid, ...(existing.exists ? {} : { createdAt: nowTimestamp(), createdBy: uid }) }, { merge: true });
    stageAudit(tx, {
      actorId: uid, actorRole: 'admin', action: existing.exists ? 'LEAD_UPDATED' : 'LEAD_CREATED', targetType: 'leads', targetId: ref.id,
      reasonCode: fields.status.toUpperCase(), correlationId, result: 'SUCCESS',
    });
  });
  return { success: true, leadId: ref.id };
}, { audience: 'staff' });

export const listLeads = domainCall('listLeads', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const snap = await db().collection('leads').orderBy('updatedAt', 'desc').limit(200).get();
  return { leads: snap.docs.map(d => DATASETS.leads.columns(d.id, d.data())) };
}, { audience: 'staff' });

/** Unpaid cancellation fees, with the debtor's deposit balance, for the staff queue. */
export const listCancellationDuesAdmin = domainCall('listCancellationDuesAdmin', async (request: CallableRequest) => {
  const correlationId = sanitizeCorrelationId(request.data?.correlationId);
  requireAdmin(request, correlationId);
  const snap = await db().collection('cancellationDues').where('status', '==', 'owed').limit(100).get();
  const dues = await Promise.all(snap.docs.map(async d => {
    const due = d.data();
    const dep = await db().collection('assuredDeposits').doc(`${due.debtorSide}_${due.debtorId}`).get();
    return {
      assignmentId: d.id, debtorSide: due.debtorSide, debtorId: due.debtorId, creditorId: due.creditorId,
      facilityName: due.facilityName ?? null, doctorName: due.doctorName ?? null, amountPaise: due.amountPaise,
      depositPaise: dep.data()?.balancePaise ?? 0, createdAt: iso(due.createdAt),
    };
  }));
  return { dues };
}, { audience: 'staff' });
