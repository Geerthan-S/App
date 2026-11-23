/**
 * Trust and safety: last-minute withdrawals and booking cancellations. Every decision goes through an
 * audited, server-authorized callable.
 */

import { h, icon, badge, fmtDateTime, fmtRelative, humanize, add } from '../core/dom.js';
import { actionDialog, card, cellMain, dl, openModal, pageHead, table, tabs, toast } from '../core/ui.js';
import { invoke } from '../core/session.js';

const inr = paise => `₹${((paise ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const refreshButton = ctx => h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => ctx.rerender() }, icon('refresh'), 'Refresh');

// ── Withdrawals ───────────────────────────────────────────
const WITHDRAWAL_TABS = [['open', 'Open'], ['verified', 'Verified'], ['suspicious', 'Suspicious'], ['dismissed', 'Dismissed']];

const historyTable = history => h('div', {},
  dl([['Poster', history?.organizationName], ['All withdrawals', history?.withdrawals], ['In the current window', history?.recentWithdrawals]]),
  h('div', { class: 'section-gap' }, table([
    { label: 'Reason', render: p => p.reasonLabel },
    { label: 'When', render: p => fmtRelative(p.withdrawnAtIso) },
    { label: 'Review', render: p => badge(p.status) },
    { label: 'Flag', render: p => (p.autoFlag ? badge('high', 'Reposted') : '—') },
  ], history?.past ?? [], { emptyTitle: 'No earlier withdrawals' })));

function openReview(review, onDone) {
  const modal = openModal({ title: `${review.specialtyName || 'Duty'} · ${review.facilityName || ''}`, subtitle: review.reviewId, wide: true });
  add(modal.body,
    review.autoFlag ? h('div', { class: 'alert alert-warn' },
      `A similar duty (${review.autoFlagDutyId}) was published within 48 hours of this withdrawal.`) : null,
    dl([['Reason', review.reasonLabel], ['Details', review.details], ['Withdrawn', fmtDateTime(review.withdrawnAtIso)],
      ['Shift', fmtDateTime(review.shift?.startAt)], ['Refund', inr(review.refundPaise)], ['Order', review.orderId],
      ['Check', humanize(review.repostCheck)], ['Review', badge(review.status)], ['Note', review.decisionNote]]),
    h('h4', {}, 'Poster’s history'), historyTable(review.history));
  if (review.status !== 'open') return;
  const decide = (outcome, title, danger) => {
    const note = h('textarea', { class: 'textarea', maxlength: 500, placeholder: 'Saved with the decision' });
    actionDialog({
      title, reason: false, notes: false, confirmLabel: 'Save', danger,
      message: outcome === 'suspicious' ? 'Adds a staff-only note to the poster. The refund is not affected.' : 'The refund is not affected.',
      extra: h('div', { class: 'field section-gap' }, h('label', {}, 'Note'), note),
      onConfirm: () => invoke('decideWithdrawalReview', { reviewId: review.reviewId, outcome, note: note.value.trim() || undefined }),
    }).then(ok => { if (ok) { modal.close(); toast('Saved.'); onDone(); } });
  };
  modal.showFoot(
    h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => decide('dismiss', 'Dismiss this review?', false) }, 'Dismiss'),
    h('button', { class: 'btn btn-danger', type: 'button', onclick: () => decide('suspicious', 'Mark as suspicious?', true) }, 'Suspicious'),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => decide('verified', 'Mark the reason as verified?', false) }, 'Verified'));
}

function decideApproval(request, approve, onDone) {
  const note = h('textarea', { class: 'textarea', maxlength: 500, placeholder: 'Saved to the audit trail' });
  actionDialog({
    title: approve ? 'Approve this last-minute request?' : 'Reject this last-minute request?', reason: false, notes: false,
    confirmLabel: approve ? 'Approve' : 'Reject', danger: !approve,
    message: approve ? 'The poster is asked to pay the confirmation charge.' : 'Nothing is charged. The duty stays open for regular applications.',
    extra: h('div', {}, historyTable(request.history), h('div', { class: 'field section-gap' }, h('label', {}, 'Note'), note)),
    onConfirm: () => invoke('decideLastMinuteApproval', { dutyId: request.dutyId, approve, note: note.value.trim() || undefined }),
  }).then(ok => { if (ok) { toast(approve ? 'Approved.' : 'Rejected.'); onDone(); } });
}

export async function renderWithdrawals(root, ctx) {
  const status = ctx.state?.withdrawalTab || 'open';
  const data = await invoke('listWithdrawalReviews', { status });
  add(root,
    pageHead('Withdrawals', 'Last-minute requests posters withdrew before a doctor matched. Refunds are already on their way; this is only about the reason.', refreshButton(ctx)),
    data.approvals.length ? card('Waiting for approval', 'These posters passed the withdrawal threshold', table([
      { label: 'Duty', render: a => cellMain(`${a.specialtyName ?? 'Duty'} · ${a.facilityName ?? ''}`, fmtDateTime(a.startAt)) },
      { label: 'Poster', render: a => cellMain(a.history?.organizationName, `${a.history?.recentWithdrawals ?? 0} recent withdrawals`) },
      { label: 'Decide before', render: a => fmtRelative(a.deadlineAt) },
      { label: '', render: a => h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => decideApproval(a, false, () => ctx.rerender()) }, 'Reject'),
        h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => decideApproval(a, true, () => ctx.rerender()) }, 'Approve')) },
    ], data.approvals)) : null,
    h('div', { class: 'section-gap' }, tabs(WITHDRAWAL_TABS.map(([value, label]) => ({ value, label })), status,
      value => { ctx.state.withdrawalTab = value; ctx.rerender(); })),
    card(null, null, table([
      { label: 'Duty', render: r => cellMain(`${r.specialtyName || 'Duty'} · ${r.facilityName || ''}`, r.history?.organizationName) },
      { label: 'Reason', render: r => cellMain(r.reasonLabel, r.details) },
      { label: 'Flag', render: r => (r.autoFlag ? badge('high', 'Reposted') : '—') },
      { label: 'Refund', render: r => inr(r.refundPaise) },
      { label: 'Withdrawn', render: r => fmtRelative(r.withdrawnAtIso) },
    ], data.reviews, { onRow: r => openReview(r, () => ctx.rerender()), emptyTitle: 'No reviews here' })));
}

// ── Cancellations ─────────────────────────────────────────
const CANCELLATION_TABS = [['attention', 'Needs a decision'], ['open', 'Waiting for the other side'], ['closed', 'Closed']];
const SIDE = { poster: 'Poster', doctor: 'Doctor' };

function openCancellation(request, onDone) {
  const modal = openModal({ title: `${request.specialtyName || 'Booking'} · ${request.facilityName || ''}`, subtitle: request.requestId, wide: true });
  const p = request.poster || {};
  add(modal.body,
    dl([['Asked by', SIDE[request.requestedBy]], ['Reason', humanize(request.reasonCode)], ['Details', request.details], ['Status', badge(request.status)],
      ['Doctor', request.doctorName || request.doctorId], ['Poster', p.organizationName], ['Shift', fmtDateTime(request.shift?.startAt)],
      ['Answer by', fmtDateTime(request.respondBy)], ['Duty amount', inr(request.dutyAmountPaise)], ['Policy compensation', inr(request.policyCompensationPaise)],
      ['Offered', inr(request.offeredCompensationPaise)], ['Compensation', request.compensationStatus ? humanize(request.compensationStatus) : null],
      ['Poster cancellations', `${p.cancellationsByPoster ?? 0} of ${p.confirmedBookings ?? 0} bookings`],
      ['Decision', request.decision ? humanize(request.decision) : null], ['Decision note', request.decisionNote]]),
    h('h4', {}, 'Timeline'),
    table([
      { label: 'When', render: t => fmtDateTime(t.atIso) },
      { label: 'Who', render: t => humanize(t.actor) },
      { label: 'What', render: t => cellMain(humanize(t.action), t.note) },
    ], request.timeline ?? []));
  if (!['open', 'declined', 'escalated'].includes(request.status)) return;
  const decide = (decision, label, danger) => {
    const note = h('textarea', { class: 'textarea', maxlength: 500, placeholder: 'Shown to both sides' });
    actionDialog({
      title: label, reason: false, notes: false, confirmLabel: label, danger,
      message: decision === 'keep_booking' ? 'The booking stands and both sides are told.' :
        'The seat, the doctor’s calendar and shared contacts are released, and any payment moves to refund.',
      extra: h('div', { class: 'field section-gap' }, h('label', {}, 'Note'), note),
      onConfirm: () => invoke('resolveCancellationRequest', { requestId: request.requestId, decision, note: note.value.trim() }),
    }).then(ok => { if (ok) { modal.close(); toast('Decided and recorded.'); onDone(); } });
  };
  modal.showFoot(
    h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => decide('keep_booking', 'Keep the booking', false) }, 'Keep booking'),
    h('button', { class: 'btn btn-danger', type: 'button', onclick: () => decide('cancel_without_fee', 'Cancel without a fee', true) }, 'Cancel without fee'),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: () => decide('cancel_with_policy_fee', 'Cancel with the policy fee', false) },
      `Cancel with ${inr(request.policyCompensationPaise)}`));
}

function cancelDirectly(onDone) {
  const id = h('input', { class: 'input', placeholder: 'Assignment ID', spellcheck: false, autocomplete: 'off' });
  actionDialog({
    title: 'Cancel a booking directly', danger: true, notes: false, confirmLabel: 'Cancel booking', reasonPlaceholder: 'e.g. SAFETY',
    message: 'Ends an offer or a confirmed booking at once, without either side agreeing. Any payment is refunded in full.',
    extra: h('div', { class: 'field section-gap' }, h('label', {}, 'Booking'), id),
    onConfirm: ({ reasonCode }) => invoke('staffCancelAssignment', { assignmentId: id.value.trim(), reason: reasonCode }),
  }).then(ok => { if (ok) { toast('Booking cancelled.'); onDone(); } });
}

export async function renderCancellations(root, ctx) {
  const tab = ctx.state?.cancellationTab || 'attention';
  const data = await invoke('listCancellationRequests', { tab });
  add(root,
    pageHead('Cancellations', 'Requests to cancel a confirmed booking. Staff decide when the other side declines or does not answer.',
      h('div', { class: 'btn-row' }, refreshButton(ctx),
        h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => cancelDirectly(() => ctx.rerender()) }, icon('x'), 'Cancel a booking'))),
    h('div', { class: 'section-gap' }, tabs(CANCELLATION_TABS.map(([value, label]) => ({ value, label })), tab,
      value => { ctx.state.cancellationTab = value; ctx.rerender(); })),
    card(null, null, table([
      { label: 'Booking', render: r => cellMain(`${r.specialtyName || 'Duty'} · ${r.facilityName || ''}`, r.doctorName) },
      { label: 'Asked by', render: r => cellMain(SIDE[r.requestedBy], humanize(r.reasonCode)) },
      { label: 'Compensation', render: r => cellMain(inr(r.offeredCompensationPaise), `policy ${inr(r.policyCompensationPaise)}`) },
      { label: 'Shift', render: r => fmtRelative(r.shift?.startAt) },
      { label: 'Status', render: r => badge(r.status) },
    ], data.requests, { onRow: r => openCancellation(r, () => ctx.rerender()), emptyTitle: 'Nothing here' })));
}
