/** Data exports, sales leads, and the cancellation-fee queue with Assured deposits. */

import { h, icon, badge, fmtRelative, humanize, add } from '../core/dom.js';
import { actionDialog, card, cellMain, openModal, pageHead, table, toast, toastError } from '../core/ui.js';
import { invoke } from '../core/session.js';

const inr = paise => `₹${((paise ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ── Exports ───────────────────────────────────────────────
const DATASETS = [
  ['users', 'Users', 'Account role, status and sign-up date. No phone numbers or IDs.'],
  ['duties', 'Duties', 'Every posted duty with schedule and pay.'],
  ['payments', 'Platform payments', 'Booking fees, plans and last-minute charges.'],
  ['dutyPayments', 'Duty pay', 'Agreed pay, overtime and whether it was paid on time.'],
  ['cancellations', 'Cancellation fees', 'Who owed whom, and whether it was settled.'],
  ['reviews', 'Reviews', 'Ratings, low-rating reasons and comments.'],
  ['reports', 'Reports', 'Community and private misconduct reports.'],
  ['leads', 'Leads', 'Colleges and coaching centres.'],
];

/** RFC 4180 quoting; a leading = + - @ is prefixed so spreadsheets never run it as a formula. */
export const csvCell = v => {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function downloadCsv(dataset, button) {
  button.disabled = true;
  try {
    const rows = [];
    let cursor;
    do {
      const page = await invoke('exportAdminData', { dataset, cursor });
      rows.push(...page.rows);
      cursor = page.nextCursor;
      button.textContent = `Exporting… ${rows.length}`;
    } while (cursor);
    const columns = rows.length ? Object.keys(rows[0]) : [];
    const csv = [columns.join(','), ...rows.map(r => columns.map(c => csvCell(r[c])).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    h('a', { href: url, download: `healthforce-${dataset}-${new Date().toISOString().slice(0, 10)}.csv` }).click();
    URL.revokeObjectURL(url);
    toast(`Exported ${rows.length} ${rows.length === 1 ? 'row' : 'rows'}.`);
  } catch (error) {
    toastError(error);
  } finally {
    button.disabled = false;
    button.textContent = 'Download CSV';
  }
}

export function renderExports(root) {
  add(root,
    pageHead('Data Exports', 'Super admins only. Each export is recorded in the audit trail. Store the files securely: they contain personal data.'),
    card(null, null, table([
      { label: 'Dataset', render: ([, label, about]) => cellMain(label, about) },
      { label: '', render: ([key]) => { const b = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, 'Download CSV'); b.addEventListener('click', () => downloadCsv(key, b)); return b; } },
    ], DATASETS)));
}

// ── Leads ─────────────────────────────────────────────────
const LEAD_KINDS = ['college', 'coaching_centre', 'hospital', 'other'];
const LEAD_STATUSES = ['new', 'contacted', 'interested', 'onboarded', 'not_interested'];

function editLead(lead, onDone) {
  const modal = openModal({ title: lead ? 'Edit lead' : 'Add lead' });
  const select = (options, value) => h('select', { class: 'select' }, options.map(o => h('option', { value: o, selected: o === value }, humanize(o))));
  const f = {
    kind: select(LEAD_KINDS, lead?.kind ?? 'college'),
    name: h('input', { class: 'input', value: lead?.name ?? '', maxlength: 120 }),
    city: h('input', { class: 'input', value: lead?.city ?? '', maxlength: 80 }),
    contactName: h('input', { class: 'input', value: lead?.contactName ?? '', maxlength: 80 }),
    contactEmail: h('input', { class: 'input', type: 'email', value: lead?.contactEmail ?? '', maxlength: 120 }),
    status: select(LEAD_STATUSES, lead?.status ?? 'new'),
    notes: h('textarea', { class: 'textarea', maxlength: 1000 }, lead?.notes ?? ''),
  };
  const err = h('div', { class: 'alert alert-error', hidden: true });
  const save = h('button', { class: 'btn btn-primary', type: 'button' }, 'Save');
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const data = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()]));
      for (const k of ['city', 'contactName', 'notes']) if (!data[k]) delete data[k];
      await invoke('saveLead', { ...(lead ? { leadId: lead.leadId } : {}), ...data });
      modal.close();
      toast('Lead saved.');
      onDone();
    } catch (error) {
      err.textContent = error.message;
      err.hidden = false;
      save.disabled = false;
    }
  });
  add(modal.body, h('div', { class: 'form-grid' },
    Object.entries({ kind: 'Type', name: 'Name', city: 'City', contactName: 'Contact person', contactEmail: 'Contact email', status: 'Status', notes: 'Notes' })
      .map(([k, label]) => h('div', { class: 'field' }, h('label', {}, label), f[k]))), err);
  modal.showFoot(save);
}

export async function renderLeads(root, ctx) {
  const { leads } = await invoke('listLeads');
  add(root,
    pageHead('Leads', 'Colleges, coaching centres and other organizations to onboard.',
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => editLead(null, () => ctx.rerender()) }, icon('plus'), 'Add lead')),
    card(null, null, table([
      { label: 'Name', render: l => cellMain(l.name, humanize(l.kind)) },
      { label: 'City', render: l => l.city || '—' },
      { label: 'Contact', render: l => cellMain(l.contactName || '—', l.contactEmail) },
      { label: 'Status', render: l => badge(l.status) },
      { label: 'Added', render: l => fmtRelative(l.createdAt) },
    ], leads, { onRow: l => editLead(l, () => ctx.rerender()), emptyTitle: 'No leads yet' })));
}

// ── Cancellation fees and Assured deposits ────────────────
function recordDeposit(onDone) {
  const side = h('select', { class: 'select' }, h('option', { value: 'doctor' }, 'Doctor'), h('option', { value: 'poster' }, 'Hospital / poster'));
  const id = h('input', { class: 'input', placeholder: 'Doctor uid or organization id', maxlength: 128 });
  const amount = h('input', { class: 'input', type: 'number', min: 1, step: 'any' });
  const reference = h('input', { class: 'input', placeholder: 'Bank transfer UTR', maxlength: 120 });
  return actionDialog({
    title: 'Record a deposit received',
    message: 'Only after the money has reached the bank account. The side shows Assured while its balance covers the policy amount.',
    reason: false, notes: false, confirmLabel: 'Record deposit',
    extra: h('div', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', {}, 'Side'), side),
      h('div', { class: 'field' }, h('label', {}, 'Id'), id),
      h('div', { class: 'field' }, h('label', {}, 'Amount (₹)'), amount),
      h('div', { class: 'field' }, h('label', {}, 'Payment reference'), reference)),
    onConfirm: () => invoke('recordAssuredDeposit', { side: side.value, id: id.value.trim(), amountInr: Number(amount.value), reference: reference.value.trim() }),
  }).then(ok => { if (ok) { toast('Deposit recorded.'); onDone(); } });
}

function resolveDue(due, onDone) {
  const how = h('select', { class: 'select' },
    h('option', { value: 'waive' }, 'Waive the fee'),
    due.depositPaise >= due.amountPaise ? h('option', { value: 'deposit' }, 'Pay from the debtor\'s deposit') : null);
  const text = h('input', { class: 'input', maxlength: 500, placeholder: 'Waive: why. Deposit: the payout reference.' });
  return actionDialog({
    title: `Fee of ${inr(due.amountPaise)}`,
    message: `Owed by the ${due.debtorSide === 'poster' ? 'hospital' : 'doctor'} (${due.debtorId}) to ${due.creditorId}.`
      + (due.depositPaise >= due.amountPaise
        ? ` Deposit balance ${inr(due.depositPaise)}. Paying from the deposit means you have paid the other side by hand.`
        : ' No deposit covers it.'),
    reason: false, notes: false, confirmLabel: 'Apply',
    extra: h('div', { class: 'form-grid' }, h('div', { class: 'field' }, h('label', {}, 'Action'), how), h('div', { class: 'field' }, h('label', {}, 'Note'), text)),
    onConfirm: () => (how.value === 'deposit'
      ? invoke('settleDueFromDeposit', { assignmentId: due.assignmentId, payoutReference: text.value.trim() })
      : invoke('waiveCancellationDue', { assignmentId: due.assignmentId, note: text.value.trim() })),
  }).then(ok => { if (ok) { toast('Done and recorded.'); onDone(); } });
}

export async function renderDues(root, ctx) {
  const { dues } = await invoke('listCancellationDuesAdmin');
  add(root,
    pageHead('Fees & Deposits', 'Unpaid cancellation fees block the debtor\'s next booking. Deposits are held outside the app until an escrow partner is connected.',
      h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => recordDeposit(() => ctx.rerender()) }, icon('plus'), 'Record deposit')),
    card(null, null, table([
      { label: 'Booking', render: d => cellMain(d.facilityName || d.assignmentId, d.doctorName) },
      { label: 'Owed by', render: d => cellMain(d.debtorSide === 'poster' ? 'Hospital' : 'Doctor', d.debtorId) },
      { label: 'Amount', render: d => inr(d.amountPaise) },
      { label: 'Deposit', render: d => (d.depositPaise ? inr(d.depositPaise) : '—') },
      { label: 'Since', render: d => fmtRelative(d.createdAt) },
    ], dues, { onRow: d => resolveDue(d, () => ctx.rerender()), emptyTitle: 'No unpaid fees' })));
}
