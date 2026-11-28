/**
 * @file server/services/accountService.js
 * Party accounts for credit business: what a buyer owes / what we owe a supplier.
 *
 *  - Lump-sum receipts / payments and notes without a bill are adjusted against the party's
 *    OLDEST dues first (opening balance from the old software, then bills by date).
 *    Whatever is left stays "on account" (an advance) until applyAdvances() uses it.
 *  - Every adjustment is recorded on the voucher / note (`allocations`) so a cancel undoes
 *    exactly what was done.
 *  - Balances and statements are worked out from the documents themselves.
 */
const { Invoice, PurchaseBill, Customer, Supplier, VoucherEntry, ReturnNote } = require('../models');
const { round2 } = require('../../shared/gst');
const { httpError } = require('../utils/http');

const CFG = {
  customer: {
    Party: Customer, Doc: Invoice, docType: 'invoice', partyField: 'customerId', noField: 'invoiceNo',
    noteField: 'creditedAmount', voucherType: 'Receipt', noteType: 'credit_note', linkField: 'linkedInvoiceId'
  },
  supplier: {
    Party: Supplier, Doc: PurchaseBill, docType: 'purchase', partyField: 'supplierId', noField: 'billNo',
    noteField: 'debitedAmount', voucherType: 'Payment', noteType: 'debit_note', linkField: 'linkedPurchaseId'
  }
};

function cfgOf(partyType) {
  const c = CFG[partyType];
  if (!c) throw httpError(400, 'partyType must be customer or supplier');
  return c;
}

/** Amount paid on a bill. Old instant-mode invoices (before paidAmount existed) count as fully paid. */
function paidOf(doc) {
  if (Number(doc.paidAmount || 0) > 0) return Number(doc.paidAmount);
  if (doc.invoiceNo && ['cash', 'upi', 'card'].includes(doc.paymentMode)) return Number(doc.totals?.grandTotal || 0);
  return 0;
}

function docBalance(doc, c) {
  return round2(Number(doc.totals?.grandTotal || 0) - paidOf(doc) - Number(doc[c.noteField] || 0));
}

function setStatus(doc, c) {
  const settled = paidOf(doc) + Number(doc[c.noteField] || 0);
  const total = Number(doc.totals?.grandTotal || 0);
  doc.paymentStatus = settled >= total - 0.5 ? 'paid' : (settled > 0.005 ? 'partial' : 'unpaid');
}

async function findParty(storeId, partyType, partyId) {
  const c = cfgOf(partyType);
  const party = partyId && await c.Party.findOne({ _id: partyId, storeId });
  if (!party) throw httpError(404, partyType === 'customer' ? 'Customer not found' : 'Supplier not found');
  return party;
}

async function openDocs(storeId, partyType, partyId) {
  const c = cfgOf(partyType);
  const docs = await c.Doc.find({ storeId, [c.partyField]: partyId, isCancelled: { $ne: true } }).sort({ date: 1, createdAt: 1 });
  return docs.filter(d => docBalance(d, c) > 0.005);
}

/**
 * Spreads `amount` over the party's dues: `firstDoc` (if given), then the opening balance,
 * then open bills oldest first. Changes are saved immediately.
 * @param {'pay'|'note'} kind  pay -> bill.paidAmount; note -> bill.creditedAmount / debitedAmount
 * @returns {Promise<{allocations: Array, onAccount: number}>}
 */
async function allocateAmount({ storeId, partyType, party, amount, kind, firstDoc = null }) {
  const c = cfgOf(partyType);
  const field = kind === 'pay' ? 'paidAmount' : c.noteField;
  const allocations = [];
  let left = round2(amount);
  const applied = [];

  const takeFromDoc = async (d) => {
    const bal = docBalance(d, c);
    if (bal <= 0.005 || left <= 0.005) return;
    const take = round2(Math.min(left, bal));
    // An old instant-mode bill with paidAmount 0 has no balance, so it is never reached here
    d[field] = round2(Number(d[field] || 0) + take);
    setStatus(d, c);
    await d.save();
    applied.push({ docType: c.docType, docId: d._id, amount: take });
    allocations.push({ docType: c.docType, docId: d._id, docNo: d[c.noField], amount: take });
    left = round2(left - take);
  };

  try {
    if (firstDoc) await takeFromDoc(firstDoc);
    if (party && left > 0.005) {
      const openingDue = round2(Number(party.openingBalance || 0) - Number(party.openingPaid || 0));
      if (openingDue > 0.005) {
        const take = round2(Math.min(left, openingDue));
        party.openingPaid = round2(Number(party.openingPaid || 0) + take);
        await party.save();
        applied.push({ docType: 'opening', amount: take });
        allocations.push({ docType: 'opening', docNo: 'Opening balance', amount: take });
        left = round2(left - take);
      }
    }
    if (party && left > 0.005) {
      for (const d of await openDocs(storeId, partyType, party._id)) {
        if (firstDoc && String(d._id) === String(firstDoc._id)) continue;
        await takeFromDoc(d);
        if (left <= 0.005) break;
      }
    }
  } catch (err) {
    await undoAllocations({ partyType, partyId: party?._id, allocations: applied, kind }).catch(() => {});
    throw err;
  }
  return { allocations, onAccount: Math.max(0, left) };
}

/** Reverses allocations made by allocateAmount (used when a voucher / note is cancelled). */
async function undoAllocations({ partyType, partyId, allocations, kind }) {
  const c = cfgOf(partyType);
  const field = kind === 'pay' ? 'paidAmount' : c.noteField;
  for (const a of allocations || []) {
    if (a.docType === 'opening') {
      const party = partyId && await c.Party.findById(partyId);
      if (!party) continue;
      party.openingPaid = round2(Math.max(0, Number(party.openingPaid || 0) - Number(a.amount)));
      await party.save();
    } else {
      const d = a.docId && await c.Doc.findById(a.docId);
      if (!d) continue;
      d[field] = round2(Math.max(0, Number(d[field] || 0) - Number(a.amount)));
      setStatus(d, c);
      await d.save();
    }
  }
}

/**
 * A bill was cancelled or its total went down: money that receipts / payments had put on it
 * beyond `keep` goes back to those vouchers as advance (newest receipt first). Caller saves `doc`.
 * @returns {Promise<number>} amount released
 */
async function releaseFromDoc(partyType, doc, keep) {
  const c = cfgOf(partyType);
  let excess = round2(Number(doc.paidAmount || 0) - Math.max(0, Number(keep || 0)));
  if (excess <= 0.005) return 0;
  const vouchers = await VoucherEntry.find({ 'allocations.docId': doc._id, isCancelled: { $ne: true } }).sort({ date: -1, createdAt: -1 });
  let released = 0;
  for (const v of vouchers) {
    if (excess <= 0.005) break;
    for (const a of v.allocations) {
      if (String(a.docId) !== String(doc._id) || excess <= 0.005) continue;
      const take = round2(Math.min(excess, Number(a.amount)));
      a.amount = round2(Number(a.amount) - take);
      v.onAccount = round2(Number(v.onAccount || 0) + take);
      excess = round2(excess - take);
      released = round2(released + take);
    }
    v.allocations = v.allocations.filter(a => Number(a.amount) > 0.005);
    resync(v);
    await v.save();
  }
  doc.paidAmount = round2(Math.max(0, Number(doc.paidAmount || 0) - released));
  setStatus(doc, c);
  return released;
}


/** A voucher / note already in Tally whose bill adjustments changed is sent again (Alter). */
function resync(doc) {
  if (doc?.tally && (doc.tally.syncedAt || doc.tally.status === 'synced') && !doc.isCancelled) {
    doc.tally.status = 'pending';
    doc.tally.action = 'Alter';
    doc.tally.error = '';
  }
}

/**
 * Uses the party's advances (unadjusted receipts / payments and notes) against its open dues, oldest first.
 * @returns {Promise<{applied: number}>}
 */
async function applyAdvances(storeId, partyType, partyId) {
  const c = cfgOf(partyType);
  const party = await findParty(storeId, partyType, partyId);
  const base = { storeId, partyType, partyId: party._id, isCancelled: { $ne: true }, onAccount: { $gt: 0.005 } };
  const sources = [
    ...(await VoucherEntry.find({ ...base, voucherType: c.voucherType })).map(doc => ({ doc, kind: 'pay' })),
    ...(await ReturnNote.find({ ...base, noteType: c.noteType })).map(doc => ({ doc, kind: 'note' }))
  ].sort((a, b) => new Date(a.doc.date) - new Date(b.doc.date));

  let applied = 0;
  for (const { doc, kind } of sources) {
    const before = Number(doc.onAccount || 0);
    const r = await allocateAmount({ storeId, partyType, party, amount: before, kind });
    if (!r.allocations.length) break; // nothing left to adjust against
    doc.allocations.push(...r.allocations);
    doc.onAccount = r.onAccount;
    resync(doc);
    await doc.save();
    applied = round2(applied + before - r.onAccount);
  }
  return { applied };
}

/**
 * Balance of one party or of every party of a type.
 * @returns {Promise<Map<string, object>>} partyId -> { openingDue, billsDue, advance, balance, openBills, overdueAmount, oldestDueDays, creditLimit }
 */
async function computeBalances(storeId, partyType, partyId = null) {
  const c = cfgOf(partyType);
  const partyFilter = partyId ? { _id: partyId, storeId } : { storeId };
  const parties = await c.Party.find(partyFilter);
  const ids = parties.map(p => p._id);
  const [docs, vouchers, notes] = await Promise.all([
    c.Doc.find({ storeId, [c.partyField]: { $in: ids }, isCancelled: { $ne: true } }),
    VoucherEntry.find({ storeId, partyType, partyId: { $in: ids }, voucherType: c.voucherType, isCancelled: { $ne: true }, onAccount: { $gt: 0.005 } }),
    ReturnNote.find({ storeId, partyType, partyId: { $in: ids }, noteType: c.noteType, isCancelled: { $ne: true }, onAccount: { $gt: 0.005 } })
  ]);
  const now = Date.now();
  const out = new Map();
  for (const p of parties) {
    out.set(String(p._id), {
      partyId: p._id,
      name: p.name,
      openingDue: round2(Number(p.openingBalance || 0) - Number(p.openingPaid || 0)),
      billsDue: 0,
      advance: 0,
      balance: 0,
      openBills: 0,
      overdueAmount: 0,
      oldestDueDays: 0,
      creditLimit: Number(p.creditLimit || 0)
    });
  }
  for (const d of docs) {
    const row = out.get(String(d[c.partyField]));
    if (!row) continue;
    const bal = docBalance(d, c);
    if (bal <= 0.005) continue;
    row.billsDue = round2(row.billsDue + bal);
    row.openBills += 1;
    const due = d.dueDate ? new Date(d.dueDate).getTime() : new Date(d.date).getTime();
    const late = Math.floor((now - due) / 86400000);
    if (late > 0) {
      row.overdueAmount = round2(row.overdueAmount + bal);
      row.oldestDueDays = Math.max(row.oldestDueDays, late);
    }
  }
  for (const v of [...vouchers, ...notes]) {
    const row = out.get(String(v.partyId));
    if (row) row.advance = round2(row.advance + Number(v.onAccount || 0));
  }
  for (const row of out.values()) row.balance = round2(row.openingDue + row.billsDue - row.advance);
  return out;
}

/**
 * Account statement (ledger) for one party.
 * Customer: debit = they owe more (bills), credit = they paid / returned. Balance = receivable.
 * Supplier: credit = we owe more (purchases), debit = we paid / returned. Balance = payable.
 */
async function statement(storeId, partyType, partyId, from, to) {
  const c = cfgOf(partyType);
  const party = await findParty(storeId, partyType, partyId);
  const isCust = partyType === 'customer';
  const docs = await c.Doc.find({ storeId, [c.partyField]: party._id, isCancelled: { $ne: true } });
  const docIds = docs.map(d => d._id);
  const [vouchers, notes] = await Promise.all([
    VoucherEntry.find({ storeId, voucherType: c.voucherType, isCancelled: { $ne: true }, $or: [{ partyType, partyId: party._id }, { [c.linkField]: { $in: docIds } }] }),
    ReturnNote.find({ storeId, noteType: c.noteType, isCancelled: { $ne: true }, $or: [{ partyType, partyId: party._id }, { [c.linkField]: { $in: docIds } }] })
  ]);

  // Money received with the bill itself (cash / UPI at the counter) that has no separate voucher
  const voucherPaid = new Map();
  for (const v of vouchers) {
    if (v.allocations?.length) {
      for (const a of v.allocations) if (a.docId) voucherPaid.set(String(a.docId), (voucherPaid.get(String(a.docId)) || 0) + Number(a.amount));
    } else if (v[c.linkField]) {
      voucherPaid.set(String(v[c.linkField]), (voucherPaid.get(String(v[c.linkField])) || 0) + Number(v.amount));
    }
  }

  // amount > 0 raises the balance (buyer owes more / we owe the supplier more)
  const entries = [];
  if (Number(party.openingBalance || 0) > 0) {
    entries.push({ date: party.createdAt || new Date(0), sort: 0, type: 'Opening', ref: '', detail: 'Opening balance (brought forward)', amount: Number(party.openingBalance) });
  }
  for (const d of docs) {
    const detail = isCust ? `Sale bill${d.dueDate ? ` · due ${new Date(d.dueDate).toLocaleDateString('en-GB')}` : ''}` : `Purchase · supplier bill ${d.supplierBillNo || ''}`;
    entries.push({ date: d.date, sort: 1, type: isCust ? 'Invoice' : 'Purchase', ref: d[c.noField], detail, amount: Number(d.totals?.grandTotal || 0), createdAt: d.createdAt });
    const atBill = round2(paidOf(d) - (voucherPaid.get(String(d._id)) || 0));
    if (atBill > 0.005) {
      entries.push({ date: d.date, sort: 2, type: isCust ? 'Paid at billing' : 'Paid with bill', ref: d[c.noField], detail: String(d.paymentMode || '').toUpperCase(), amount: -atBill, createdAt: d.createdAt });
    }
  }
  for (const v of vouchers) {
    entries.push({
      date: v.date, sort: 3, type: v.voucherType, ref: v.voucherNo,
      detail: [String(v.paymentMode || '').toUpperCase(), v.referenceNo, v.allocations?.length ? `for ${v.allocations.map(a => a.docNo).join(', ')}` : '', v.onAccount > 0.005 ? `advance ₹${round2(v.onAccount)}` : ''].filter(Boolean).join(' · '),
      amount: -Number(v.amount), createdAt: v.createdAt
    });
  }
  for (const n of notes) {
    entries.push({
      date: n.date, sort: 4, type: isCust ? 'Credit Note' : 'Debit Note', ref: n.noteNo,
      detail: [n.reason, n.originalInvoiceNo && `against ${n.originalInvoiceNo}`].filter(Boolean).join(' · '),
      amount: -Number(n.totals?.grandTotal || 0), createdAt: n.createdAt
    });
  }
  entries.sort((a, b) => (new Date(a.date) - new Date(b.date)) || (a.sort - b.sort) || (new Date(a.createdAt || 0) - new Date(b.createdAt || 0)));

  const fromD = from ? new Date(`${from}T00:00:00`) : null;
  const toD = to ? new Date(`${to}T23:59:59.999`) : null;
  let opening = 0;
  let running = 0;
  const rows = [];
  let totalUp = 0;
  let totalDown = 0;
  for (const e of entries) {
    const when = new Date(e.date);
    if (toD && when > toD) continue;
    if (fromD && when < fromD) {
      opening = round2(opening + e.amount); // everything before the period becomes its opening balance
      continue;
    }
    if (!rows.length) running = opening;
    running = round2(running + e.amount);
    if (e.amount > 0) totalUp = round2(totalUp + e.amount);
    else totalDown = round2(totalDown - e.amount);
    // customer: up = debit; supplier: up = credit
    rows.push({
      date: e.date, type: e.type, ref: e.ref, detail: e.detail,
      debit: isCust ? (e.amount > 0 ? round2(e.amount) : 0) : (e.amount < 0 ? round2(-e.amount) : 0),
      credit: isCust ? (e.amount < 0 ? round2(-e.amount) : 0) : (e.amount > 0 ? round2(e.amount) : 0),
      balance: running
    });
  }
  const closing = rows.length ? running : opening;
  const bal = (await computeBalances(storeId, partyType, party._id)).get(String(party._id));
  return {
    party: {
      _id: party._id, name: party.name, phone: party.phone, address: party.address, gstin: party.gstin,
      area: party.area || '', state: party.state, dlNumber: party.dlNumber, creditLimit: party.creditLimit || 0
    },
    partyType,
    from: from || '',
    to: to || '',
    opening,
    totalDebit: isCust ? totalUp : totalDown,
    totalCredit: isCust ? totalDown : totalUp,
    closing,
    balance: bal,
    rows
  };
}

module.exports = {
  paidOf,
  docBalance: (doc, partyType) => docBalance(doc, cfgOf(partyType)),
  findParty,
  openDocs,
  allocateAmount,
  undoAllocations,
  releaseFromDoc,
  applyAdvances,
  computeBalances,
  statement
};
