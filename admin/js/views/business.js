/**
 * Business modules: payments, premium plans, the last-minute confirmation
 * service, channel reports and their settings. Every action calls an audited,
 * server-authorized callable; nothing here changes data directly.
 */

import { h, icon, badge, fmtDate, fmtDateTime, fmtRelative, humanize, add, put } from '../core/dom.js';
import { actionDialog, card, cellMain, dl, errorBox, loading, openModal, pageHead, table, tabs, toast, errorMessage } from '../core/ui.js';
import { invoke, roles } from '../core/session.js';

const inr = paise => `₹${((paise ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ── Payments ──────────────────────────────────────────────
const PAYMENT_TABS = [
  ['awaiting_payment', 'Awaiting payment'], ['paid', 'Paid'], ['payout_due', 'Payout due'], ['refund_due', 'Refund due'],
  ['paid_out', 'Paid out'], ['refunded', 'Refunded'], ['all', 'All'],
];

const NEXT_ACTIONS = {
  awaiting_payment: [['payment_received', 'Record payment received'], ['cancel', 'Cancel order']],
  payout_due: [['payout_sent', 'Record payout to doctor']],
  refund_due: [['refund_sent', 'Record refund sent']],
  paid: [['refund_sent', 'Refund this order']],
};

/** Compensation from a booking cancelled by agreement is paid to the doctor separately from the refund. */
const actionsFor = order => {
  // Money can still arrive for a last-minute request that was withdrawn unpaid.
  if (order.status === 'cancelled' && order.type === 'last_minute') return [['payment_received', 'Record late payment (refunds it)']];
  return [
    ...(NEXT_ACTIONS[order.status] || []),
    ...(order.compensationPaise > 0 && !order.compensation && ['refund_due', 'refunded'].includes(order.status) ?
      [['compensation_sent', 'Record compensation to doctor']] : []),
  ];
};

const amountFor = (order, action) => ({
  payout_sent: order.breakdown?.passThroughPaise, refund_sent: order.refundAmountPaise ?? order.totalPaise, compensation_sent: order.compensationPaise,
}[action] ?? order.totalPaise);

/** Reference + method form for money that moved outside the app. */
function recordMoney(order, action, label, onDone) {
  const modal = openModal({ title: label, subtitle: `${order.description} · ${inr(order.totalPaise)}` });
  const reference = h('input', { class: 'input', maxlength: 120, placeholder: 'UPI / bank reference number', autocomplete: 'off' });
  const method = h('select', { class: 'select' }, ['upi', 'bank_transfer', 'cash', 'card', 'other'].map(m => h('option', { value: m }, humanize(m))));
  const err = h('div', { class: 'alert alert-error', hidden: true });
  const submit = h('button', { class: `btn ${action === 'cancel' ? 'btn-danger' : 'btn-primary'}`, type: 'submit' }, 'Save');
  const amount = amountFor(order, action);
  const toDoctor = action === 'payout_sent' || action === 'compensation_sent';
  const form = h('form', { novalidate: true },
    dl([['Order', order.orderId], ['Type', humanize(order.type)], [toDoctor ? 'Pay the doctor' : 'Amount', inr(amount)]]),
    h('div', { class: 'field section-gap' }, h('label', {}, action === 'cancel' ? 'Reason' : 'Reference'), reference),
    action === 'cancel' ? null : h('div', { class: 'field' }, h('label', {}, 'Method'), method),
    err,
    h('div', { class: 'btn-row end' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => modal.close() }, 'Close'), submit));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (reference.value.trim().length < 2) { err.textContent = 'Enter the reference.'; err.hidden = false; return; }
    submit.disabled = true;
    try {
      const result = await invoke('recordPaymentAction', { orderId: order.orderId, action, reference: reference.value.trim(), method: method.value });
      modal.close();
      toast(result.note ? `Saved. ${result.note}.` : 'Saved and recorded in the ledger.');
      onDone();
    } catch (error) {
      err.textContent = errorMessage(error); err.hidden = false; submit.disabled = false;
    }
  });
  modal.body.append(form);
}

function openOrder(order, onDone) {
  const modal = openModal({ title: order.description || 'Payment order', subtitle: order.orderId, wide: true });
  const actions = actionsFor(order);
  modal.body.append(
    dl([
      ['Status', badge(order.status)], ['Type', humanize(order.type)], ['Provider', humanize(order.provider)],
      ['Created', fmtDateTime(order.createdAt)], ['Payer', order.payerUid || order.organizationId || '—'], ['Doctor', order.doctorId || '—'],
    ]),
    h('div', { class: 'section-gap' }),
    table([
      { label: 'Line', render: l => l.label },
      { label: 'Amount', render: l => h('span', { class: 'mono' }, inr(l.amountPaise)) },
    ], order.breakdown?.lines ?? []),
    h('div', { class: 'dl section-gap' }, h('div', { class: 'dl-item' }, h('div', { class: 'dl-label' }, 'Total'), h('div', { class: 'dl-value' }, inr(order.totalPaise)))),
    order.payment ? h('p', { class: 'muted section-gap' }, `Payment: ${order.payment.reference} (${humanize(order.payment.method)}) on ${fmtDateTime(order.payment.atIso)}`) : null,
    order.payout ? h('p', { class: 'muted' }, `Payout: ${order.payout.reference} · ${inr(order.payout.amountPaise)}`) : null,
    order.compensationPaise > 0 ? h('p', { class: 'muted' }, order.compensation ?
      `Compensation: ${order.compensation.reference} · ${inr(order.compensation.amountPaise)}` : `Compensation owed to the doctor: ${inr(order.compensationPaise)}`) : null,
    order.refundAmountPaise != null && !order.refund ? h('p', { class: 'muted' }, `Refund owed: ${inr(order.refundAmountPaise)}`) : null,
    order.refund ? h('p', { class: 'muted' }, `Refund: ${order.refund.reference} · ${inr(order.refund.amountPaise)}`) : null,
  );
  if (order.provider === 'razorpay' && order.payment && ['refund_due', 'paid'].includes(order.status)) {
    modal.showFoot(h('button', {
      class: 'btn btn-secondary', type: 'button',
      onclick: async () => {
        const ok = await actionDialog({
          title: `Refund ${inr(order.refundAmountPaise ?? order.totalPaise)} through Razorpay?`,
          message: 'The money goes back to the payer\'s original payment method. This cannot be undone.',
          reason: false, notes: false, confirmLabel: 'Refund',
          onConfirm: () => invoke('refundRazorpayOrder', { orderId: order.orderId }),
        });
        if (ok) { modal.close(); toast('Refund sent and recorded in the ledger.'); onDone(); }
      },
    }, 'Refund via Razorpay'));
  } else if (actions.length && (order.provider === 'manual' || order.provider === 'upi')) {
    modal.showFoot(...actions.map(([action, label]) => h('button', {
      class: `btn ${action === 'cancel' || action === 'refund_sent' ? 'btn-secondary' : 'btn-primary'}`, type: 'button',
      onclick: () => { modal.close(); recordMoney(order, action, label, onDone); },
    }, label)));
  }
}

/** Bank-verified UPI credits that matched no order (paid late, paid twice, wrong amount). */
async function unmatchedCreditsCard(ctx) {
  const { credits } = await invoke('listUnmatchedUpiCredits');
  const settle = async credit => {
    const ok = await actionDialog({
      title: `Settle UPI credit ${credit.reference}?`,
      message: `${inr(credit.amountPaise)} reached the bank but matched no order${credit.candidateOrderId ? ` (closest: ${credit.candidateOrderId})` : ''}. Record it on the right order with this UTR, or refund it, then note what you did.`,
      reason: false, confirmLabel: 'Mark settled',
      onConfirm: ({ notes }) => invoke('resolveUpiCredit', { reference: credit.reference, note: notes || '' }),
    });
    if (ok) { toast('Settled.'); ctx.rerender(); }
  };
  return card('UPI credits to check', 'Verified by the bank, but no order matched them automatically.', table([
    { label: 'UTR', render: c => h('span', { class: 'mono' }, c.reference) },
    { label: 'Amount', render: c => h('span', { class: 'mono' }, inr(c.amountPaise)) },
    { label: 'Received', render: c => fmtRelative(c.receivedAt) },
    { label: '', render: c => h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => settle(c) }, 'Settle') },
  ], credits, { emptyTitle: 'Nothing to check' }));
}

export async function renderPayments(root, ctx) {
  const status = ctx.state?.paymentTab || 'awaiting_payment';
  const data = await invoke('listPaymentOrders', { status });
  const config = await invoke('getPlatformConfig');
  const provider = config.business.payment_policy.value.provider;
  const paymentsOn = config.featureFlags.find(f => f.key === 'payments_enabled')?.enabled;
  add(root,
    pageHead('Payments', 'Duty bookings, plan purchases and last-minute charges. Every movement of money is written to the ledger.',
      h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => ctx.rerender() }, icon('refresh'), 'Refresh')),
    h('div', { class: 'alert alert-info' }, {
      manual: 'Manual mode: payers pay by UPI or bank transfer using your instructions, and staff record each payment, payout and refund here.',
      razorpay: 'Razorpay mode: hospitals pay the booking fee in the app; payments are confirmed by Razorpay automatically. Refund paid orders from the order.',
      upi: 'UPI mode: hospitals and doctors pay the booking fee to your UPI ID; the bank\'s alert email marks each order paid. Refund by UPI and record it on the order.',
    }[provider]),
    provider === 'upi' ? await unmatchedCreditsCard(ctx) : null,
    paymentsOn ? null : h('div', { class: 'alert alert-warn' }, 'Duty-booking payments are off (Feature Flags → payments_enabled). Plan and last-minute orders still appear here.'),
    h('div', { class: 'grid grid-3' },
      card('Collected', 'Paid orders in this list', h('div', { class: 'stat' }, inr(data.totals.paidPaise))),
      card('Platform revenue', 'Before GST', h('div', { class: 'stat' }, inr(data.totals.platformRevenuePaise))),
      card('GST collected', 'On platform charges', h('div', { class: 'stat' }, inr(data.totals.gstPaise)))),
    h('div', { class: 'section-gap' }, tabs(PAYMENT_TABS.map(([value, label]) => ({ value, label })), status, value => { ctx.state.paymentTab = value; ctx.rerender(); })),
    card(null, null, table([
      { label: 'Order', render: o => cellMain(o.description, humanize(o.type)) },
      { label: 'Total', render: o => h('span', { class: 'mono' }, inr(o.totalPaise)) },
      { label: 'Status', render: o => badge(o.status) },
      { label: 'Created', render: o => fmtRelative(o.createdAt) },
      { label: '', render: o => (actionsFor(o).length ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => openOrder(o, () => ctx.rerender()) }, 'Open') : null) },
    ], data.orders, { onRow: o => openOrder(o, () => ctx.rerender()), emptyTitle: 'No orders here' })));
}

// ── Premium plans ─────────────────────────────────────────
export async function renderPlans(root, ctx) {
  const [{ subscribers }, config] = await Promise.all([invoke('listSubscribers'), invoke('getPlatformConfig')]);
  const plans = config.business.subscription_policy.value.plans;
  const grant = () => {
    const uid = h('input', { class: 'input', placeholder: 'Doctor user ID', spellcheck: false });
    const kind = h('select', { class: 'select' }, h('option', { value: 'premium' }, 'Premium'), h('option', { value: 'ai' }, 'AI assistant'));
    const months = h('input', { class: 'input', type: 'number', min: 1, max: 36, value: '6' });
    const reason = h('input', { class: 'input', maxlength: 300, placeholder: 'e.g. Pilot partner hospital doctor' });
    actionDialog({
      title: 'Grant a plan without payment', reason: false, notes: false, confirmLabel: 'Grant',
      message: 'Adds months to the doctor’s plan. Recorded in the audit trail with your reason.',
      extra: h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('label', {}, 'Doctor'), uid), h('div', { class: 'field' }, h('label', {}, 'Plan'), kind),
        h('div', { class: 'field' }, h('label', {}, 'Months'), months), h('div', { class: 'field' }, h('label', {}, 'Reason'), reason)),
      onConfirm: () => invoke('grantSubscription', { uid: uid.value.trim(), kind: kind.value, months: Number(months.value), reason: reason.value.trim() }),
    }).then(ok => { if (ok) { toast('Plan granted.'); ctx.rerender(); } });
  };
  add(root,
    pageHead('Premium & AI Plans', 'Active subscribers. Prices and durations are set in Business Settings.',
      roles.admin() ? h('button', { class: 'btn btn-primary', type: 'button', onclick: grant }, icon('plus'), 'Grant plan') : null),
    h('div', { class: 'grid grid-2' }, plans.map(p => card(p.name, p.active ? 'On sale' : 'Hidden', dl([
      ['Price', `₹${p.priceInr} + GST`], ['Duration', `${p.durationMonths} month(s)`], ['Kind', humanize(p.kind)],
    ])))),
    h('div', { class: 'section-gap' }, card('Subscribers', `${subscribers.length} active`, table([
      { label: 'Doctor', render: s => cellMain(s.name || 'Doctor', s.uid) },
      { label: 'Premium until', render: s => (s.premiumUntil ? fmtDate(s.premiumUntil) : '—') },
      { label: 'AI plan until', render: s => (s.aiUntil ? fmtDate(s.aiUntil) : '—') },
    ], subscribers, { emptyTitle: 'No active subscribers yet' }))));
}

// ── Last-minute service ───────────────────────────────────
export async function renderLastMinute(root, ctx) {
  const date = ctx.state?.standbyDate || new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const [{ requests }, pool] = await Promise.all([invoke('listLastMinuteRequests'), invoke('listStandbyPool', { date })]);
  const dateInput = h('input', { class: 'input', type: 'date', value: date });
  dateInput.addEventListener('change', () => { ctx.state.standbyDate = dateInput.value; ctx.rerender(); });
  add(root,
    pageHead('Last-Minute Service', 'Paid confirmation requests and the private standby list. The standby list is visible only here.'),
    card('Confirmation requests', 'Open, matched and awaiting refund', table([
      { label: 'Duty', render: r => cellMain(`${r.specialtyName ?? 'Duty'} · ${r.facilityName ?? ''}`, r.startAt ? fmtDateTime(r.startAt) : null) },
      { label: 'Status', render: r => badge(r.status) },
      { label: 'Search closes', render: r => (r.deadlineAt ? fmtDateTime(r.deadlineAt) : '—') },
      { label: 'Matched', render: r => String((r.matchedDoctorIds ?? []).length) },
      { label: 'Charge', render: r => inr(r.totalPaise) },
    ], requests, { emptyTitle: 'No confirmation requests', emptyDetail: 'Hospitals request the service from a duty that starts soon.' })),
    h('div', { class: 'section-gap' }, card('Standby doctors', `${pool.doctors.length} ready on ${fmtDate(date)}`, h('div', {},
      h('div', { class: 'field' }, h('label', {}, 'Date'), dateInput),
      table([
        { label: 'Doctor', render: d => cellMain(d.name || 'Doctor', d.primarySpecialty) },
        { label: 'Cities', render: d => (d.preferredCities ?? []).join(', ') || '—' },
        { label: 'Other dates', render: d => (d.dates ?? []).filter(x => x !== date).slice(0, 4).join(', ') || '—' },
        { label: 'Note', render: d => d.note || '—' },
      ], pool.doctors, { emptyTitle: 'Nobody on standby for this date' })))));
}

// ── Channel reports ───────────────────────────────────────
const CHANNEL_ACTIONS = [
  ['remove_message', 'Remove message'], ['remove_and_ban_sender', 'Remove message and ban sender'],
  ['close_channel', 'Close the whole channel'], ['dismiss', 'Dismiss report'],
];

export async function renderChannelReports(root, ctx) {
  const { reports } = await invoke('listChannelReports');
  const resolve = report => {
    const select = h('select', { class: 'select' }, CHANNEL_ACTIONS
      .filter(([v]) => report.channelId || v === 'remove_message' || v === 'dismiss').map(([v, l]) => h('option', { value: v }, l)));
    actionDialog({
      title: report.channelId ? `Report in ${report.channelName}` : 'Reported direct message', reason: false, notes: false, confirmLabel: 'Apply',
      extra: h('div', {}, dl([['Reason', humanize(report.reason)], ['Message', report.messageText || `(${report.messageType})`],
        ['Sender', report.senderId], ['Reported by', report.reporterId], ['Filed', fmtDateTime(report.createdAt)]]),
      report.details ? h('p', { class: 'muted section-gap' }, report.details) : null,
      h('div', { class: 'field section-gap' }, h('label', {}, 'Action'), select)),
      danger: true,
      onConfirm: () => invoke('moderateChannelReport', { reportId: report.reportId, action: select.value }),
    }).then(ok => { if (ok) { toast('Done and recorded.'); ctx.rerender(); } });
  };
  add(root,
    pageHead('Channel Reports', 'Messages reported in community channels and direct chats.'),
    card(null, null, table([
      { label: 'Channel', render: r => cellMain(r.channelName, humanize(r.reason)) },
      { label: 'Message', render: r => (r.messageText ? `${r.messageText.slice(0, 90)}${r.messageText.length > 90 ? '…' : ''}` : `(${r.messageType})`) },
      { label: 'Filed', render: r => fmtRelative(r.createdAt) },
      { label: '', render: r => h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => resolve(r) }, 'Review') },
    ], reports, { onRow: resolve, emptyTitle: 'No open channel reports' })));
}

// ── Business settings ─────────────────────────────────────
const FIELDS = {
  attendance_policy: ['QR attendance', 'Check-in and check-out rules', [
    ['radiusMeters', 'On-site radius', 'metres', 'A doctor can start the duty only within this distance of the branch pin. Phone GPS is often 5–20 m off indoors.'],
    ['lateToleranceMinutes', 'Late check-in tolerance', 'minutes', 'After this, the hospital is asked to acknowledge.'],
    ['earlyLeaveToleranceMinutes', 'Early check-out tolerance', 'minutes', 'Leaving earlier than this is flagged.'],
    ['codeTtlSeconds', 'QR code lifetime', 'seconds', 'A shown code stops working after this.'],
    ['checkInOpensMinutesBefore', 'Check-in opens', 'minutes before start', 'Earliest time a check-in code can be shown.'],
  ]],
  payment_policy: ['Payments', 'Fees, GST and payment instructions', [
    ['provider', 'How payers pay', ['manual', 'razorpay', 'upi'], 'manual: UPI or bank transfer, recorded by staff. razorpay: Razorpay Checkout for the fee only. upi: the fee is paid to your UPI ID and confirmed from the bank\'s alert email. In razorpay and upi mode the hospital pays the doctor directly.'],
    ['listFeeInr', 'Usual booking fee', '₹', 'Shown struck out while the fees charged are lower, e.g. ₹49 → ₹0.'],
    ['platformFeeInr', 'Hospital fee per booking (charged)', '₹', 'Charged to the hospital for each confirmed duty. 0 = free.'],
    ['doctorFeeInr', 'Doctor fee per booking (charged)', '₹', 'Charged to the doctor for each confirmed duty. 0 = free.'],
    ['gstRatePercent', 'GST rate', '%', 'Applied to platform charges only, never to the doctor’s pay.'],
    ['manualInstructions', 'Payment instructions', 'text', 'Shown to payers in manual mode, e.g. your UPI ID.'],
    ['upiId', 'Merchant UPI ID', 'text', 'upi mode: the current account\'s UPI ID, e.g. healthforce@icici.'],
    ['upiPayeeName', 'Payee name', 'text', 'Shown in the payer\'s UPI app.'],
    ['bankAlertDomains', 'Bank alert email domains', 'list', 'upi mode: the bank\'s signing domain, e.g. icicibank.com. Comma-separated.'],
    ['bankAccountLast4', 'Account number, last 4 digits', 'text', 'upi mode: an alert must mention this account, so alerts for other accounts never count.'],
    ['dutyPaymentDueDays', 'Duty pay due after completion', 'days', 'Paid later than this shows as "Paid N days late" on the poster\'s profile.'],
  ]],
  last_minute_policy: ['Last-minute service', 'Confirmation charge and search window', [
    ['windowHours', 'Qualifies when starting within', 'hours', 'Only duties starting this soon can request the service.'],
    ['confirmationChargeInr', 'Confirmation charge', '₹ + GST', 'Refunded in full when nobody accepts.'],
    ['searchCloseMinutesBeforeStart', 'Search closes', 'minutes before start', 'Unmatched requests move to refund then.'],
  ]],
  sos_policy: ['SOS', 'Staff response and emergency contacts. Automatic text messages need a DLT-registered provider.', [
    ['opsResponseMinutes', 'Acknowledge within', 'minutes', 'After this an SOS is marked overdue.'],
    ['maxEmergencyContacts', 'Emergency contacts per doctor', 'contacts', ''],
    ['locationRetentionDays', 'Keep positions after closing', 'days', 'Then positions, phone number and contact results are erased.'],
  ]],
  channel_policy: ['Community channels', 'Limits', [
    ['maxMessageLength', 'Max message length', 'characters', ''],
    ['maxVoiceSeconds', 'Max voice note', 'seconds', ''],
    ['maxOwnedChannels', 'Channels per doctor', 'channels', ''],
    ['deleteForEveryoneMinutes', 'Delete for everyone within', 'minutes', 'Owners and moderators can always remove messages.'],
    ['maxForwardTargets', 'Chats per forward', 'chats', ''],
  ]],
  assured_policy: ['Assured badge', 'Security deposit behind the badge', [
    ['doctorDepositInr', 'Doctor deposit', '₹', 'Held outside the app until an escrow partner is connected. Record deposits under Deposits.'],
    ['posterDepositInr', 'Hospital deposit', '₹', 'A side shows Assured while its balance covers this.'],
  ]],
  ai_policy: ['AI assistant', 'OpenAI model and free quota', [
    ['model', 'Model', 'text', 'OpenAI model name.'],
    ['freeQuestions', 'Free questions per account', 'questions', 'After these, the AI plan is needed.'],
    ['maxOutputTokens', 'Max answer length', 'tokens', ''],
  ]],
};

function policyCard(key, entry, canEdit, ctx) {
  const [title, subtitle, fields] = FIELDS[key];
  const inputs = {};
  const err = h('div', { class: 'alert alert-error', hidden: true });
  const form = h('form', { novalidate: true },
    h('div', { class: 'form-grid' }, fields.map(([field, label, unit, hint]) => {
      const value = entry.value[field];
      const input = Array.isArray(unit)
        ? h('select', { class: 'select', disabled: !canEdit }, unit.map(o => h('option', { value: o, selected: o === value }, humanize(o))))
        : unit === 'text' || unit === 'list'
        ? h('input', { class: 'input', value: Array.isArray(value) ? value.join(', ') : value ?? '', disabled: !canEdit, maxlength: 500 })
        : h('input', { class: 'input', type: 'number', step: 'any', value: String(value ?? ''), disabled: !canEdit });
      inputs[field] = [input, unit];
      return h('div', { class: 'field' }, h('label', {}, `${label}${unit && unit !== 'text' && !Array.isArray(unit) ? ` (${unit})` : ''}`), input,
        hint ? h('span', { class: 'hint' }, hint) : null);
    })),
    err,
    h('div', { class: 'btn-row end' }, h('button', { class: 'btn btn-primary', type: 'submit', disabled: !canEdit }, 'Save')));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.hidden = true;
    const value = { ...entry.value };
    for (const [field, [input, unit]] of Object.entries(inputs)) {
      const isText = unit === 'text' || Array.isArray(unit);
      value[field] = unit === 'list' ? input.value.split(',').map(v => v.trim()).filter(Boolean)
        : isText ? input.value.trim() : Number(input.value);
      if (!isText && unit !== 'list' && !Number.isFinite(value[field])) { err.textContent = 'Enter numbers only.'; err.hidden = false; return; }
    }
    const ok = await actionDialog({
      title: `Save ${title.toLowerCase()} settings?`, message: 'Applies immediately and is recorded in the audit trail.',
      reason: false, notes: false, confirmLabel: 'Save',
      onConfirm: () => invoke('updatePlatformConfig', { configKey: key, configValue: value }),
    });
    if (ok) { toast('Saved.'); ctx.rerender(); }
  });
  return card(title, subtitle, form);
}

function plansCard(entry, canEdit, ctx) {
  const policy = structuredClone(entry.value);
  const rows = policy.plans.map(plan => {
    const name = h('input', { class: 'input', value: plan.name, disabled: !canEdit, maxlength: 60 });
    const price = h('input', { class: 'input', type: 'number', min: 0, value: String(plan.priceInr), disabled: !canEdit });
    const months = h('input', { class: 'input', type: 'number', min: 1, max: 36, value: String(plan.durationMonths), disabled: !canEdit });
    const active = h('input', { type: 'checkbox', checked: plan.active, disabled: !canEdit });
    const lead = plan.kind === 'premium' ? h('input', { class: 'input', type: 'number', min: 0, max: 240, value: String(plan.alertLeadMinutes ?? 0), disabled: !canEdit }) : null;
    return { plan, name, price, months, active, lead, node: h('div', { class: 'form-grid section-gap' },
      h('div', { class: 'field' }, h('label', {}, `${humanize(plan.kind)} plan name`), name),
      h('div', { class: 'field' }, h('label', {}, 'Price (₹, before GST)'), price),
      h('div', { class: 'field' }, h('label', {}, 'Duration (months)'), months),
      lead ? h('div', { class: 'field' }, h('label', {}, 'Alert head start (minutes)'), lead,
        h('span', { class: 'hint' }, 'Plans with less head start get duty alerts later by the difference. 0 for all: everyone at once.')) : null,
      h('label', { class: 'check' }, active, 'On sale')) };
  });
  const early = h('input', { class: 'input', type: 'number', min: 0, max: 1440, value: String(policy.earlyAccessMinutes), disabled: !canEdit });
  const err = h('div', { class: 'alert alert-error', hidden: true });
  const form = h('form', { novalidate: true },
    h('div', { class: 'field' }, h('label', {}, 'Premium early access (minutes)'), early,
      h('span', { class: 'hint' }, 'New duties are shown only to premium doctors for this long. 0 turns early access off.')),
    ...rows.map(r => r.node), err,
    h('div', { class: 'btn-row end' }, h('button', { class: 'btn btn-primary', type: 'submit', disabled: !canEdit }, 'Save')));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const value = {
      earlyAccessMinutes: Number(early.value),
      plans: rows.map(r => ({ ...r.plan, name: r.name.value.trim(), priceInr: Number(r.price.value), durationMonths: Number(r.months.value), active: r.active.checked,
        ...(r.lead ? { alertLeadMinutes: Number(r.lead.value) } : {}) })),
    };
    const ok = await actionDialog({
      title: 'Save plans and early access?', message: 'New prices apply to new purchases; existing subscribers keep their end dates.',
      reason: false, notes: false, confirmLabel: 'Save',
      onConfirm: () => invoke('updatePlatformConfig', { configKey: 'subscription_policy', configValue: value }),
    });
    if (ok) { toast('Saved.'); ctx.rerender(); }
  });
  return card('Plans & early access', 'Prices are changeable any time', form);
}

/** Saves one settings block after confirmation. */
async function saveSettings(key, title, value, ctx) {
  const ok = await actionDialog({
    title: `Save ${title.toLowerCase()} settings?`, message: 'Applies immediately and is recorded in the audit trail.',
    reason: false, notes: false, confirmLabel: 'Save',
    onConfirm: () => invoke('updatePlatformConfig', { configKey: key, configValue: value }),
  });
  if (ok) { toast('Saved.'); ctx.rerender(); }
}

const numberInput = (value, canEdit, min, max) =>
  h('input', { class: 'input', type: 'number', min, max, step: 'any', value: String(value ?? ''), disabled: !canEdit });

/** Editable rows with add and remove; `build` returns { node, read }. */
function rowsEditor(items, canEdit, build, makeNew, addLabel) {
  const list = h('div', {});
  const rows = new Set();
  const addRow = item => {
    const row = build(item);
    rows.add(row);
    const wrap = h('div', { class: 'form-grid section-gap' }, row.node,
      canEdit ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { rows.delete(row); wrap.remove(); } }, icon('x'), 'Remove') : null);
    list.append(wrap);
  };
  items.forEach(addRow);
  const node = h('div', {}, list,
    canEdit ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => addRow(makeNew()) }, icon('plus'), addLabel) : null);
  return { node, read: () => [...rows].map(r => r.read()) };
}

function withdrawalCard(entry, canEdit, ctx) {
  const { reasons, approvalThreshold } = entry.value;
  const count = numberInput(approvalThreshold.count, canEdit, 1, 50);
  const days = numberInput(approvalThreshold.windowDays, canEdit, 1, 365);
  const editor = rowsEditor(reasons, canEdit, reason => {
    const label = h('input', { class: 'input', value: reason.label, maxlength: 80, disabled: !canEdit });
    const details = h('input', { type: 'checkbox', checked: reason.requiresDetails, disabled: !canEdit });
    const check = h('select', { class: 'select', disabled: !canEdit },
      h('option', { value: 'manual', selected: reason.verification === 'manual' }, 'Staff review'),
      h('option', { value: 'repost_check', selected: reason.verification === 'repost_check' }, 'Staff review + repost check'));
    return {
      node: [h('div', { class: 'field' }, h('label', {}, 'Reason'), label), h('div', { class: 'field' }, h('label', {}, 'Verification'), check),
        h('label', { class: 'check' }, details, 'Needs an explanation')],
      read: () => ({
        code: reason.code || label.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40),
        label: label.value.trim(), requiresDetails: details.checked, verification: check.value,
      }),
    };
  }, () => ({ code: '', label: '', requiresDetails: false, verification: 'manual' }), 'Add reason');
  const form = h('form', { novalidate: true },
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', {}, 'Approval needed after (withdrawals)'), count),
      h('div', { class: 'field' }, h('label', {}, 'Within (days)'), days)),
    editor.node,
    h('div', { class: 'btn-row end' }, h('button', { class: 'btn btn-primary', type: 'submit', disabled: !canEdit }, 'Save')));
  form.addEventListener('submit', e => {
    e.preventDefault();
    saveSettings('withdrawal_policy', 'Withdrawals', {
      reasons: editor.read(), approvalThreshold: { count: Number(count.value), windowDays: Number(days.value) },
    }, ctx);
  });
  return card('Last-minute withdrawals', 'Reasons shown to posters and the approval threshold', form);
}

function lendingCard(entry, canEdit, ctx) {
  const { provider, partnerName, model, grievanceOfficer } = entry.value;
  const partner = h('input', { class: 'input', value: partnerName, maxlength: 120, disabled: !canEdit });
  const modelSelect = h('select', { class: 'select', disabled: !canEdit },
    h('option', { value: 'poster_credit_line', selected: model === 'poster_credit_line' }, 'Credit line for the poster'),
    h('option', { value: 'receivable_purchase', selected: model === 'receivable_purchase' }, 'Receivable purchase'));
  const name = h('input', { class: 'input', value: grievanceOfficer.name, maxlength: 120, disabled: !canEdit });
  const email = h('input', { class: 'input', type: 'email', value: grievanceOfficer.email, maxlength: 200, disabled: !canEdit });
  const phone = h('input', { class: 'input', value: grievanceOfficer.phone, maxlength: 30, disabled: !canEdit });
  const form = h('form', { novalidate: true },
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', {}, 'Lender name'), partner),
      h('div', { class: 'field' }, h('label', {}, 'Model'), modelSelect),
      h('div', { class: 'field' }, h('label', {}, 'Grievance officer'), name),
      h('div', { class: 'field' }, h('label', {}, 'Grievance email'), email),
      h('div', { class: 'field' }, h('label', {}, 'Grievance phone'), phone)),
    h('span', { class: 'hint' }, 'No lending provider is connected, so requests are refused whatever is entered here.'),
    h('div', { class: 'btn-row end' }, h('button', { class: 'btn btn-primary', type: 'submit', disabled: !canEdit }, 'Save')));
  form.addEventListener('submit', e => {
    e.preventDefault();
    saveSettings('lending_policy', 'Instant payout', {
      provider, partnerName: partner.value.trim(), model: modelSelect.value,
      grievanceOfficer: { name: name.value.trim(), email: email.value.trim(), phone: phone.value.trim() },
    }, ctx);
  });
  return card('Instant payout (lending partner)', 'Partner and grievance officer', form);
}

function radiusCard(entry, canEdit, ctx) {
  const choices = h('input', { class: 'input', value: entry.value.radiusChoicesKm.join(', '), disabled: !canEdit, maxlength: 60 });
  const fallback = numberInput(entry.value.defaultRadiusKm, canEdit, 1, 100);
  const form = h('form', { novalidate: true },
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', {}, 'Radius choices (km, comma separated)'), choices),
      h('div', { class: 'field' }, h('label', {}, 'Default radius (km)'), fallback)),
    h('div', { class: 'btn-row end' }, h('button', { class: 'btn btn-primary', type: 'submit', disabled: !canEdit }, 'Save')));
  form.addEventListener('submit', e => {
    e.preventDefault();
    saveSettings('radius_alert_policy', 'Duty alerts', {
      radiusChoicesKm: choices.value.split(',').map(v => Number(v.trim())).filter(v => v > 0), defaultRadiusKm: Number(fallback.value),
    }, ctx);
  });
  return card('Duty alerts near me', 'Distances premium doctors can choose', form);
}

function cancellationCard(entry, canEdit, ctx) {
  const { compensationTiers, responseWindowMinutes, closeMinutesBeforeStart, minReasonLength } = entry.value;
  const reasonInput = numberInput(minReasonLength, canEdit, 10, 500);
  const windowInput = numberInput(responseWindowMinutes, canEdit, 10, 2880);
  const closeInput = numberInput(closeMinutesBeforeStart, canEdit, 0, 1440);
  const editor = rowsEditor(compensationTiers, canEdit, tier => {
    const hours = numberInput(tier.minHoursBeforeStart, canEdit, 0, 720);
    const percent = numberInput(tier.percent, canEdit, 0, 100);
    return {
      node: [h('div', { class: 'field' }, h('label', {}, 'At least (hours before start)'), hours),
        h('div', { class: 'field' }, h('label', {}, 'Compensation (% of duty amount)'), percent)],
      read: () => ({ minHoursBeforeStart: Number(hours.value), percent: Number(percent.value) }),
    };
  }, () => ({ minHoursBeforeStart: 48, percent: 0 }), 'Add tier');
  const form = h('form', { novalidate: true },
    h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', {}, 'Time to answer (minutes)'), windowInput),
      h('div', { class: 'field' }, h('label', {}, 'Answers close (minutes before start)'), closeInput),
      h('div', { class: 'field' }, h('label', {}, 'Written reason, at least (characters)'), reasonInput)),
    h('span', { class: 'hint' }, 'What the cancelling side owes the other, either side. One tier must start at 0 hours.'),
    editor.node,
    h('div', { class: 'btn-row end' }, h('button', { class: 'btn btn-primary', type: 'submit', disabled: !canEdit }, 'Save')));
  form.addEventListener('submit', e => {
    e.preventDefault();
    saveSettings('cancellation_policy', 'Cancellations', {
      compensationTiers: editor.read(), responseWindowMinutes: Number(windowInput.value), closeMinutesBeforeStart: Number(closeInput.value),
      minReasonLength: Number(reasonInput.value),
    }, ctx);
  });
  return card('Booking cancellations', 'Compensation tiers and answer window', form);
}

export async function renderBusinessSettings(root, ctx) {
  const body = h('div', {}, loading());
  add(root, pageHead('Business Settings', 'Attendance, payments, plans, last-minute service, cancellations, alerts, SOS, chat, lending and AI. Validated on the server and audited.'), body);
  let config;
  try { config = await invoke('getPlatformConfig'); } catch (error) { put(body, errorBox(error, () => ctx.rerender())); return; }
  const { business, canEdit } = config;
  put(body,
    canEdit ? null : h('div', { class: 'alert alert-info' }, 'Read only. Only super admins can change these settings.'),
    h('div', { class: 'grid grid-2' },
      policyCard('attendance_policy', business.attendance_policy, canEdit, ctx),
      policyCard('payment_policy', business.payment_policy, canEdit, ctx),
      plansCard(business.subscription_policy, canEdit, ctx),
      radiusCard(business.radius_alert_policy, canEdit, ctx),
      policyCard('last_minute_policy', business.last_minute_policy, canEdit, ctx),
      withdrawalCard(business.withdrawal_policy, canEdit, ctx),
      cancellationCard(business.cancellation_policy, canEdit, ctx),
      policyCard('sos_policy', business.sos_policy, canEdit, ctx),
      policyCard('channel_policy', business.channel_policy, canEdit, ctx),
      lendingCard(business.lending_policy, canEdit, ctx),
      policyCard('ai_policy', business.ai_policy, canEdit, ctx),
      policyCard('assured_policy', business.assured_policy, canEdit, ctx)),
    h('div', { class: 'section-gap' }, card('Turning modules on', null, h('p', { class: 'muted' },
      'Each module is switched on separately in Feature Flags. Attendance is always on.'))));
}
