/**
 * Trust and safety: last-minute withdrawals. Every decision goes through an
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
