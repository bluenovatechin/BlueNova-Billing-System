/**
 * @file agent/tallyXml.js
 * Pure builders for Tally.ERP 9 / TallyPrime XML import envelopes, plus a response parser.
 * No I/O here so everything is unit-testable.
 *
 * Accounting sign conventions for a Sales voucher in Tally XML:
 *   - Party (debtor / cash) is DEBITED:  ISDEEMEDPOSITIVE=Yes, AMOUNT negative
 *   - Sales & output GST are CREDITED:   ISDEEMEDPOSITIVE=No,  AMOUNT positive
 *   - Round off: positive round-off is a credit, negative is a debit.
 * The voucher must balance: grandTotal = taxable + cgst + sgst + igst + roundOff.
 */

const { XMLParser } = require('fast-xml-parser');
const { round2 } = require('../shared/gst');

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function amt(n) {
  return round2(n).toFixed(2);
}

function tallyDate(d) {
  const date = new Date(d);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function qtyStr(qty, unit) {
  return ` ${Number(qty)} ${unit}`;
}

function importEnvelope(companyName, reportName, messages) {
  return `<ENVELOPE>
 <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>${reportName}</REPORTNAME>
    <STATICVARIABLES><SVCURRENTCOMPANY>${esc(companyName)}</SVCURRENTCOMPANY></STATICVARIABLES>
   </REQUESTDESC>
   <REQUESTDATA>
${messages.map((m) => `    <TALLYMESSAGE xmlns:UDF="TallyUDF">${m}</TALLYMESSAGE>`).join('\n')}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>`;
}

// ---------------------------------------------------------------- Masters

function unitXml(symbol) {
  const decimals = /^(kg|kgs|ltr|l|mtr|m|g|gm)$/i.test(symbol) ? 3 : 2;
  return `<UNIT NAME="${esc(symbol)}" ACTION="Create"><NAME>${esc(symbol)}</NAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><DECIMALPLACES>${decimals}</DECIMALPLACES></UNIT>`;
}

function ledgerXml({ name, parent, gstDutyHead, affectsStock, partyGstin, stateName, registrationType, address }) {
  // Customers / suppliers keep bill-by-bill balances in Tally (outstanding & ageing per bill)
  const billWise = parent === 'Sundry Debtors' || parent === 'Sundry Creditors';
  const parts = [
    `<NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST>`,
    `<PARENT>${esc(parent)}</PARENT>`,
    `<ISBILLWISEON>${billWise ? 'Yes' : 'No'}</ISBILLWISEON>`
  ];
  if (gstDutyHead) {
    parts.push('<TAXTYPE>GST</TAXTYPE>', `<GSTDUTYHEAD>${esc(gstDutyHead)}</GSTDUTYHEAD>`);
  }
  if (affectsStock) {
    parts.push('<AFFECTSSTOCK>Yes</AFFECTSSTOCK>', '<GSTAPPLICABLE>&#4; Applicable</GSTAPPLICABLE>');
  }
  if (address) {
    parts.push(`<ADDRESS.LIST TYPE="String"><ADDRESS>${esc(address)}</ADDRESS></ADDRESS.LIST>`);
  }
  if (stateName) parts.push(`<LEDSTATENAME>${esc(stateName)}</LEDSTATENAME>`, '<COUNTRYNAME>India</COUNTRYNAME>');
  if (registrationType) parts.push(`<GSTREGISTRATIONTYPE>${esc(registrationType)}</GSTREGISTRATIONTYPE>`);
  if (partyGstin) parts.push(`<PARTYGSTIN>${esc(partyGstin)}</PARTYGSTIN>`);
  return `<LEDGER NAME="${esc(name)}" ACTION="Create">${parts.join('')}</LEDGER>`;
}

function stockItemXml({ name, unit, hsn, gstRate, batches = false }) {
  const half = round2(gstRate / 2);
  const rate = (head, r) =>
    `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>${head}</GSTRATEDUTYHEAD><GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE><GSTRATE>${r}</GSTRATE></RATEDETAILS.LIST>`;
  return `<STOCKITEM NAME="${esc(name)}" ACTION="Create">` +
    `<NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST>` +
    '<PARENT></PARENT>' +
    `<BASEUNITS>${esc(unit)}</BASEUNITS>` +
    (batches ? '<ISBATCHWISEON>Yes</ISBATCHWISEON><ISPERISHABLEON>Yes</ISPERISHABLEON><HASMFGDATE>No</HASMFGDATE>' : '') +
    '<GSTAPPLICABLE>&#4; Applicable</GSTAPPLICABLE>' +
    '<GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY>' +
    '<GSTDETAILS.LIST>' +
    '<APPLICABLEFROM>20170701</APPLICABLEFROM>' +
    '<CALCULATIONTYPE>On Value</CALCULATIONTYPE>' +
    `<HSNCODE>${esc(hsn)}</HSNCODE>` +
    `<TAXABILITY>${gstRate > 0 ? 'Taxable' : 'Exempt'}</TAXABILITY>` +
    '<STATEWISEDETAILS.LIST><STATENAME>&#4; Any</STATENAME>' +
    rate('Central Tax', half) + rate('State Tax', half) + rate('Integrated Tax', gstRate) +
    '</STATEWISEDETAILS.LIST>' +
    '</GSTDETAILS.LIST>' +
    '</STOCKITEM>';
}

function partyLedgerName(invoice, ledgerMap) {
  // Set by the billing server: cash/bank ledger for fully-paid walk-in sales, otherwise the customer
  if (invoice.tallyPartyLedger) return invoice.tallyPartyLedger;
  if (invoice.walkIn || !invoice.customerName) return ledgerMap.cashLedger || 'Cash';
  return invoice.customerName;
}

function unitOf(line) {
  return (line && line.unit) || 'Nos';
}

/** Cash, or the bank ledger of that payment mode (UPI / card / cheque-NEFT may each have their own). */
function cashOrBankLedger(ledgerMap, mode) {
  if (mode === 'cash') return ledgerMap.cashLedger || 'Cash';
  const bank = ledgerMap.bankLedger || 'Bank Account';
  if (mode === 'upi') return ledgerMap.upiLedger || bank;
  if (mode === 'card') return ledgerMap.cardLedger || bank;
  if (mode === 'cheque' || mode === 'bank') return ledgerMap.chequeLedger || bank;
  return bank;
}

/** Every bank-type ledger in use (for masters). */
function bankLedgers(ledgerMap) {
  const bank = ledgerMap.bankLedger || 'Bank Account';
  return [...new Set([bank, ledgerMap.upiLedger, ledgerMap.cardLedger, ledgerMap.chequeLedger].filter(Boolean))];
}

const mapGet = (map, k) => (map ? (map instanceof Map ? map.get(k) : map[k]) : undefined);

/** Purchase ledger for a GST rate ("Purchase @12%" if the CA set one), else the single purchase ledger. */
function purchaseLedgerName(ledgerMap, gstRate) {
  return mapGet(ledgerMap.purchaseLedgers, String(gstRate)) || ledgerMap.purchaseLedger || 'Purchase Account';
}

/** GST on purchases: separate Input CGST/SGST/IGST ledgers when the CA wants them, else the same as sales. */
function inputTaxLedgerName(ledgerMap, head, gstRate) {
  const own = head === 'cgst' ? ledgerMap.inputCgstLedger : head === 'sgst' ? ledgerMap.inputSgstLedger : ledgerMap.inputIgstLedger;
  return own || taxLedgerName(ledgerMap, head, gstRate);
}

/** Tally bill reference inside a party ledger entry (amount has the same sign as the entry). */
function billRef(name, type, amount) {
  return '<BILLALLOCATIONS.LIST>' +
    (type === 'On Account' ? '' : `<NAME>${esc(name)}</NAME>`) +
    `<BILLTYPE>${type}</BILLTYPE>` +
    `<AMOUNT>${amount < 0 ? '-' : ''}${amt(Math.abs(amount))}</AMOUNT>` +
  '</BILLALLOCATIONS.LIST>';
}

/** Party entry with bill references. sign: +1 credit (ISDEEMEDPOSITIVE No), -1 debit. */
function partyEntry(name, total, sign, refs = []) {
  const value = sign > 0 ? total : -total;
  return '<LEDGERENTRIES.LIST>' +
    `<LEDGERNAME>${esc(name)}</LEDGERNAME>` +
    `<ISDEEMEDPOSITIVE>${sign > 0 ? 'No' : 'Yes'}</ISDEEMEDPOSITIVE>` +
    '<ISPARTYLEDGER>Yes</ISPARTYLEDGER>' +
    `<AMOUNT>${value < 0 ? '-' : ''}${amt(Math.abs(value))}</AMOUNT>` +
    refs.map(r => billRef(r.name, r.type, sign > 0 ? r.amount : -r.amount)).join('') +
  '</LEDGERENTRIES.LIST>';
}

/** Allocations stored on a receipt / payment / note → Tally references ("Agst Ref" per bill, rest "On Account"). */
function refsFromAllocations(doc, total, fallbackName) {
  const refs = [];
  let used = 0;
  for (const a of doc.allocations || []) {
    if (!(Number(a.amount) > 0)) continue;
    if (a.docType === 'opening' || !a.docNo) continue; // opening balance has no bill in Tally
    refs.push({ name: a.docNo, type: 'Agst Ref', amount: round2(a.amount) });
    used = round2(used + Number(a.amount));
  }
  if (!refs.length && fallbackName) return [{ name: fallbackName, type: 'Agst Ref', amount: round2(total) }];
  const rest = round2(total - used);
  if (rest > 0.005) refs.push({ name: '', type: 'On Account', amount: rest });
  return refs;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2027-04" or "04/27" → "30-Apr-2027" (Tally expiry text; last day of that month). */
function expiryText(exp) {
  const s = String(exp || '').trim();
  let y; let m;
  let r = /^(\d{4})-(\d{1,2})/.exec(s);
  if (r) { y = Number(r[1]); m = Number(r[2]); }
  else if ((r = /^(\d{1,2})[/-](\d{2,4})$/.exec(s))) { m = Number(r[1]); y = Number(r[2]); if (y < 100) y += 2000; }
  if (!y || !m || m > 12) return '';
  const last = new Date(y, m, 0).getDate();
  return `${last}-${MONTHS[m - 1]}-${y}`;
}

/**
 * Stock lines of a voucher (item-invoice mode).
 * inward = goods come in (purchase, sales return): ISDEEMEDPOSITIVE Yes, negative amounts.
 * ledgerOf(line) = the Sales / Purchase / Return ledger the value goes to.
 * withBatches = real batch number and expiry (only when the store turned it on and the CA keeps batches in Tally).
 */
function inventoryEntries(lines, { inward, ledgerOf, withBatches }) {
  const sign = inward ? '-' : '';
  const pos = inward ? 'Yes' : 'No';
  return (lines || []).filter(l => Number(l.qty) > 0).map((line) => {
    const unit = unitOf(line);
    const taxable = round2(line.taxable);
    const effRate = round2(taxable / Number(line.qty));
    const actual = Number(line.qty) + Number(line.free || 0);
    // batches: real ones when enabled (a sale may come from several batches), otherwise Tally's default batch
    let parts = [{ name: 'Primary Batch', qty: actual, billed: Number(line.qty), exp: '' }];
    if (withBatches) {
      const allocs = (line.batchAllocations || []).filter(a => Number(a.qty) > 0);
      if (allocs.length > 1) {
        const totalQ = allocs.reduce((s, a) => s + Number(a.qty), 0);
        parts = allocs.map(a => ({ name: a.batchNo || 'Primary Batch', qty: Number(a.qty), billed: round2(Number(line.qty) * Number(a.qty) / totalQ), exp: a.expiryDate }));
      } else if (line.batchNo || allocs[0]?.batchNo) {
        parts = [{ name: line.batchNo || allocs[0].batchNo, qty: actual, billed: Number(line.qty), exp: line.expiryDate || allocs[0]?.expiryDate }];
      }
    }
    let left = taxable;
    const batchXml = parts.map((b, i) => {
      const value = i === parts.length - 1 ? left : round2(taxable * b.qty / actual);
      left = round2(left - value);
      const exp = withBatches ? expiryText(b.exp) : '';
      return '<BATCHALLOCATIONS.LIST>' +
        '<GODOWNNAME>Main Location</GODOWNNAME>' +
        `<BATCHNAME>${esc(b.name)}</BATCHNAME>` +
        (exp ? `<EXPIRYPERIOD P="${exp}">${exp}</EXPIRYPERIOD>` : '') +
        `<AMOUNT>${sign}${amt(value)}</AMOUNT>` +
        `<ACTUALQTY>${esc(qtyStr(b.qty, unit))}</ACTUALQTY>` +
        `<BILLEDQTY>${esc(qtyStr(b.billed, unit))}</BILLEDQTY>` +
      '</BATCHALLOCATIONS.LIST>';
    }).join('');
    return '<ALLINVENTORYENTRIES.LIST>' +
      `<STOCKITEMNAME>${esc(line.name)}</STOCKITEMNAME>` +
      `<ISDEEMEDPOSITIVE>${pos}</ISDEEMEDPOSITIVE>` +
      `<RATE>${amt(effRate)}/${esc(unit)}</RATE>` +
      `<AMOUNT>${sign}${amt(taxable)}</AMOUNT>` +
      `<ACTUALQTY>${esc(qtyStr(actual, unit))}</ACTUALQTY>` +
      `<BILLEDQTY>${esc(qtyStr(line.qty, unit))}</BILLEDQTY>` +
      batchXml +
      '<ACCOUNTINGALLOCATIONS.LIST>' +
        `<LEDGERNAME>${esc(ledgerOf(line))}</LEDGERNAME>` +
        `<ISDEEMEDPOSITIVE>${pos}</ISDEEMEDPOSITIVE>` +
        `<AMOUNT>${sign}${amt(taxable)}</AMOUNT>` +
      '</ACCOUNTINGALLOCATIONS.LIST>' +
    '</ALLINVENTORYENTRIES.LIST>';
  }).join('');
}

/** GST entries grouped per ledger. debit = purchases / sales returns. */
function taxEntries(lines, ledgerFor, debit) {
  const totals = new Map();
  for (const line of lines || []) {
    for (const head of ['cgst', 'sgst', 'igst']) {
      if (Number(line[head]) > 0) {
        const name = ledgerFor(head, line.gstRate);
        totals.set(name, round2((totals.get(name) || 0) + Number(line[head])));
      }
    }
  }
  return [...totals].map(([name, v]) => (debit ? debitEntry(name, v) : creditEntry(name, v))).join('');
}

/** Value lines grouped per ledger (accounting mode). */
function valueEntries(lines, ledgerOf, debit) {
  const totals = new Map();
  for (const line of lines || []) {
    const name = ledgerOf(line);
    totals.set(name, round2((totals.get(name) || 0) + Number(line.taxable || 0)));
  }
  return [...totals].map(([name, v]) => (debit ? debitEntry(name, v) : creditEntry(name, v))).join('');
}

function roundOffEntry(ledgerMap, roundOff, creditWhenPositive) {
  if (!roundOff) return '';
  const ro = ledgerMap.roundOffLedger || 'Round Off';
  const positiveCredit = creditWhenPositive ? roundOff > 0 : roundOff < 0;
  return positiveCredit ? creditEntry(ro, Math.abs(roundOff)) : debitEntry(ro, Math.abs(roundOff));
}

function salesLedgerName(ledgerMap, gstRate) {
  const map = ledgerMap.salesLedgers || {};
  const get = (k) => (map instanceof Map ? map.get(k) : map[k]);
  return get(String(gstRate)) || `Sales @${gstRate}%`;
}

function taxLedgerName(ledgerMap, head, gstRate) {
  const per = ledgerMap.perRateTaxLedgers || {};
  const key = `${head}_${gstRate}`;
  const custom = per instanceof Map ? per.get(key) : per[key];
  if (custom) return custom;
  if (head === 'cgst') return ledgerMap.cgstLedger || 'CGST';
  if (head === 'sgst') return ledgerMap.sgstLedger || 'SGST';
  return ledgerMap.igstLedger || 'IGST';
}

/**
 * Builds every master the voucher depends on. Tally rejects a voucher that
 * references a ledger, stock item or unit that doesn't exist.
 */
function buildMastersEnvelope({ store, ledgerMap, invoices = [], purchaseBills = [], returnNotes = [], voucherEntries = [] }) {
  const msgs = [];
  const seen = new Set();
  const add = (key, xml) => {
    if (!seen.has(key)) {
      seen.add(key);
      msgs.push(xml);
    }
  };

  // Tax & round-off ledgers
  add('L:' + (ledgerMap.cgstLedger || 'CGST'), ledgerXml({ name: ledgerMap.cgstLedger || 'CGST', parent: 'Duties & Taxes', gstDutyHead: 'Central Tax' }));
  add('L:' + (ledgerMap.sgstLedger || 'SGST'), ledgerXml({ name: ledgerMap.sgstLedger || 'SGST', parent: 'Duties & Taxes', gstDutyHead: 'State Tax' }));
  add('L:' + (ledgerMap.igstLedger || 'IGST'), ledgerXml({ name: ledgerMap.igstLedger || 'IGST', parent: 'Duties & Taxes', gstDutyHead: 'Integrated Tax' }));
  add('L:' + (ledgerMap.roundOffLedger || 'Round Off'), ledgerXml({ name: ledgerMap.roundOffLedger || 'Round Off', parent: 'Indirect Expenses' }));

  const cash = ledgerMap.cashLedger || 'Cash';
  const bank = ledgerMap.bankLedger || 'Bank Account';
  const banks = bankLedgers(ledgerMap);
  const addBank = () => banks.forEach(b => add('L:' + b, ledgerXml({ name: b, parent: 'Bank Accounts' })));
  const itemMode = store.tallyMode !== 'accounting';
  const withBatches = Boolean(store.tallySendBatches) && itemMode;
  const addItem = (line) => {
    if (!itemMode || !line?.name) return;
    add('U:' + unitOf(line), unitXml(unitOf(line)));
    add('S:' + line.name, stockItemXml({ name: line.name, unit: unitOf(line), hsn: line.hsn, gstRate: Number(line.gstRate || 0), batches: withBatches }));
  };
  // separate Input GST ledgers (purchases) when set
  [['inputCgstLedger', 'Central Tax'], ['inputSgstLedger', 'State Tax'], ['inputIgstLedger', 'Integrated Tax']].forEach(([k, head]) => {
    if (ledgerMap[k] && (purchaseBills.length || returnNotes.length)) add('L:' + ledgerMap[k], ledgerXml({ name: ledgerMap[k], parent: 'Duties & Taxes', gstDutyHead: head }));
  });
  const addParty = (name, parent, extra = {}) => {
    if (!name || name === cash || name === bank) return;
    add('L:' + name, ledgerXml({
      name,
      parent,
      address: extra.address,
      stateName: extra.state,
      registrationType: extra.gstin ? 'Regular' : 'Unregistered',
      partyGstin: extra.gstin
    }));
  };

  for (const inv of invoices) {
    // Party ledger (Cash already exists in every Tally company)
    const party = partyLedgerName(inv, ledgerMap);
    if (banks.includes(party)) addBank();
    if (party !== cash && !banks.includes(party)) {
      add('L:' + party, ledgerXml({
        name: party,
        parent: 'Sundry Debtors',
        address: inv.customerAddress,
        stateName: inv.customerState,
        registrationType: inv.customerGstin ? 'Regular' : 'Unregistered',
        partyGstin: inv.customerGstin
      }));
    }

    for (const line of inv.lines) {
      const sales = salesLedgerName(ledgerMap, line.gstRate);
      add('L:' + sales, ledgerXml({ name: sales, parent: 'Sales Accounts', affectsStock: itemMode }));
      addItem(line);
    }
  }

  for (const bill of purchaseBills) {
    addParty(bill.supplierName, 'Sundry Creditors', { address: bill.supplierAddress, state: bill.supplierState, gstin: bill.supplierGstin });
    for (const line of bill.lines || []) {
      const pl = purchaseLedgerName(ledgerMap, line.gstRate);
      add('L:' + pl, ledgerXml({ name: pl, parent: 'Purchase Accounts', affectsStock: itemMode }));
      addItem(line);
    }
  }

  for (const note of returnNotes) {
    if (note.noteType === 'credit_note') {
      const srl = ledgerMap.salesReturnLedger || 'Sales Return';
      add('L:' + srl, ledgerXml({ name: srl, parent: 'Sales Accounts', affectsStock: itemMode }));
      addParty(note.partyName, 'Sundry Debtors', { state: note.partyState, gstin: note.partyGstin });
    } else {
      const prl = ledgerMap.purchaseReturnLedger || 'Purchase Return';
      add('L:' + prl, ledgerXml({ name: prl, parent: 'Purchase Accounts', affectsStock: itemMode }));
      addParty(note.partyName, 'Sundry Creditors', { state: note.partyState, gstin: note.partyGstin });
    }
    for (const line of note.lines || []) addItem(line);
  }

  for (const entry of voucherEntries) {
    if (entry.paymentMode !== 'cash') addBank();
    if (entry.voucherType === 'Receipt') addParty(entry.partyName, 'Sundry Debtors');
    else if (entry.voucherType === 'Payment') addParty(entry.partyName, 'Sundry Creditors');
    else {
      const exp = entry.ledgerName || 'Indirect Expenses';
      if (exp !== 'Indirect Expenses') add('L:' + exp, ledgerXml({ name: exp, parent: 'Indirect Expenses' }));
    }
  }

  // Units must exist before stock items; ledgers are independent.
  msgs.sort((a, b) => rank(a) - rank(b));
  return importEnvelope(store.tallyCompanyName, 'All Masters', msgs);
}

function rank(xml) {
  if (xml.startsWith('<UNIT')) return 0;
  if (xml.startsWith('<LEDGER')) return 1;
  return 2;
}

// ---------------------------------------------------------------- Voucher

/**
 * Builds a GST Sales voucher.
 * @param {object} p
 * @param {object} p.store       Store doc (tallyCompanyName, tallyMode, state)
 * @param {object} p.ledgerMap   TallyLedgerMap doc
 * @param {object} p.invoice     Invoice doc
 * @param {'Create'|'Alter'} p.action
 */
function buildVoucherXml({ store, ledgerMap, invoice, action = 'Create' }) {
  if (action === 'Cancel') return buildCancelVoucherXml({ store, invoice, vchType: 'Sales' });
  const isItem = store.tallyMode !== 'accounting';
  const party = partyLedgerName(invoice, ledgerMap);
  const date = tallyDate(invoice.date);
  const t = invoice.totals;

  // Sanity: the voucher must balance before Tally ever sees it.
  const credits = round2(t.taxable + t.cgst + t.sgst + t.igst + t.roundOff);
  if (Math.abs(credits - t.grandTotal) > 0.005) {
    throw new Error(`Invoice ${invoice.invoiceNo} does not balance: credits ${credits} vs total ${t.grandTotal}`);
  }

  const parts = [];
  parts.push(
    `<DATE>${date}</DATE>`,
    `<EFFECTIVEDATE>${date}</EFFECTIVEDATE>`,
    '<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>',
    `<VOUCHERNUMBER>${esc(invoice.invoiceNo)}</VOUCHERNUMBER>`,
    `<REFERENCE>${esc(invoice.invoiceNo)}</REFERENCE>`,
    `<PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME>`,
    `<PARTYNAME>${esc(invoice.customerName)}</PARTYNAME>`,
    `<BASICBASEPARTYNAME>${esc(invoice.customerName)}</BASICBASEPARTYNAME>`,
    `<STATENAME>${esc(invoice.customerState || store.state)}</STATENAME>`,
    `<PLACEOFSUPPLY>${esc(invoice.customerState || store.state)}</PLACEOFSUPPLY>`,
    '<COUNTRYOFRESIDENCE>India</COUNTRYOFRESIDENCE>',
    `<GSTREGISTRATIONTYPE>${invoice.customerGstin ? 'Regular' : 'Unregistered'}</GSTREGISTRATIONTYPE>`,
    invoice.customerGstin ? `<PARTYGSTIN>${esc(invoice.customerGstin)}</PARTYGSTIN>` : '',
    `<NARRATION>${esc(`Synced from billing app | ${invoice.invoiceNo} | ${invoice.paymentMode}`)}</NARRATION>`,
    `<PERSISTEDVIEW>${isItem ? 'Invoice Voucher View' : 'Accounting Voucher View'}</PERSISTEDVIEW>`,
    `<ISINVOICE>${isItem ? 'Yes' : 'No'}</ISINVOICE>`
  );

  // Party: debit grand total, as a new bill reference (customer ledgers are bill-wise; cash / bank are not)
  const isMoneyLedger = party === (ledgerMap.cashLedger || 'Cash') || bankLedgers(ledgerMap).includes(party);
  parts.push(partyEntry(party, t.grandTotal, -1, isMoneyLedger ? [] : [{ name: invoice.invoiceNo, type: 'New Ref', amount: t.grandTotal }]));

  if (isItem && store.tallySendBatches) {
    parts.push(inventoryEntries(invoice.lines, { inward: false, ledgerOf: (l) => salesLedgerName(ledgerMap, l.gstRate), withBatches: true }));
  } else if (isItem) {
    for (const line of invoice.lines) {
      // Rate shown in Tally = taxable / qty so qty × rate always equals the taxable amount,
      // including discounted and tax-inclusive lines.
      const effRate = round2(line.taxable / line.qty);
      const unit = unitOf(line);
      const actual = Number(line.qty) + Number(line.free || 0);
      parts.push(
        '<ALLINVENTORYENTRIES.LIST>' +
          `<STOCKITEMNAME>${esc(line.name)}</STOCKITEMNAME>` +
          '<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>' +
          `<RATE>${amt(effRate)}/${esc(unit)}</RATE>` +
          `<AMOUNT>${amt(line.taxable)}</AMOUNT>` +
          `<ACTUALQTY>${esc(qtyStr(actual, unit))}</ACTUALQTY>` +
          `<BILLEDQTY>${esc(qtyStr(line.qty, unit))}</BILLEDQTY>` +
          '<BATCHALLOCATIONS.LIST>' +
            '<GODOWNNAME>Main Location</GODOWNNAME>' +
            '<BATCHNAME>Primary Batch</BATCHNAME>' +
            `<AMOUNT>${amt(line.taxable)}</AMOUNT>` +
            `<ACTUALQTY>${esc(qtyStr(actual, unit))}</ACTUALQTY>` +
            `<BILLEDQTY>${esc(qtyStr(line.qty, unit))}</BILLEDQTY>` +
          '</BATCHALLOCATIONS.LIST>' +
          '<ACCOUNTINGALLOCATIONS.LIST>' +
            `<LEDGERNAME>${esc(salesLedgerName(ledgerMap, line.gstRate))}</LEDGERNAME>` +
            '<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>' +
            `<AMOUNT>${amt(line.taxable)}</AMOUNT>` +
          '</ACCOUNTINGALLOCATIONS.LIST>' +
        '</ALLINVENTORYENTRIES.LIST>'
      );
    }
  } else {
    // Accounting mode: one credit per sales ledger (grouped by GST rate)
    const byLedger = new Map();
    for (const line of invoice.lines) {
      const name = salesLedgerName(ledgerMap, line.gstRate);
      byLedger.set(name, round2((byLedger.get(name) || 0) + line.taxable));
    }
    for (const [name, value] of byLedger) {
      parts.push(creditEntry(name, value));
    }
  }

  // Output GST, grouped per ledger (supports per-rate tax ledgers)
  const taxTotals = new Map();
  for (const line of invoice.lines) {
    for (const head of ['cgst', 'sgst', 'igst']) {
      if (line[head]) {
        const name = taxLedgerName(ledgerMap, head, line.gstRate);
        taxTotals.set(name, round2((taxTotals.get(name) || 0) + line[head]));
      }
    }
  }
  for (const [name, value] of taxTotals) {
    parts.push(creditEntry(name, value));
  }

  if (t.roundOff) {
    const ro = ledgerMap.roundOffLedger || 'Round Off';
    if (t.roundOff > 0) {
      parts.push(creditEntry(ro, t.roundOff));
    } else {
      parts.push(
        '<LEDGERENTRIES.LIST>' +
          `<LEDGERNAME>${esc(ro)}</LEDGERNAME>` +
          '<ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>' +
          `<AMOUNT>${amt(t.roundOff)}</AMOUNT>` +
        '</LEDGERENTRIES.LIST>'
      );
    }
  }

  const remoteId = invoice.tally && invoice.tally.remoteId ? invoice.tally.remoteId : `crm-${invoice._id}`;
  const voucher =
    `<VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="Sales" ACTION="${action}" OBJVIEW="${isItem ? 'Invoice Voucher View' : 'Accounting Voucher View'}">` +
    parts.filter(Boolean).join('') +
    '</VOUCHER>';

  return importEnvelope(store.tallyCompanyName, 'Vouchers', [voucher]);
}

/**
 * Cancels a voucher that was already imported (identified by its REMOTEID).
 * Used when a synced invoice is cancelled in the billing app.
 */
function buildCancelVoucherXml({ store, invoice, vchType = 'Sales' }) {
  const date = tallyDate(invoice.date);
  const remoteId = invoice.tally && invoice.tally.remoteId ? invoice.tally.remoteId : `crm-${invoice._id}`;
  // Never reached Tally: create it directly as a CANCELLED voucher, so the number still shows in Tally's register (GST series)
  const neverSynced = !(invoice.tally && (invoice.tally.syncedAt || invoice.tally.status === 'synced'));
  const voucher =
    `<VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="${esc(vchType)}" ACTION="${neverSynced ? 'Create' : 'Cancel'}">` +
    (neverSynced ? '<ISCANCELLED>Yes</ISCANCELLED>' : '') +
    `<DATE>${date}</DATE>` +
    `<VOUCHERTYPENAME>${esc(vchType)}</VOUCHERTYPENAME>` +
    `<VOUCHERNUMBER>${esc(invoice.invoiceNo)}</VOUCHERNUMBER>` +
    `<NARRATION>${esc(`Cancelled in billing app: ${invoice.cancelReason || ''}`)}</NARRATION>` +
    '</VOUCHER>';
  return importEnvelope(store.tallyCompanyName || store.name, 'Vouchers', [voucher]);
}

function creditEntry(name, value) {
  return '<LEDGERENTRIES.LIST>' +
    `<LEDGERNAME>${esc(name)}</LEDGERNAME>` +
    '<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>' +
    `<AMOUNT>${amt(value)}</AMOUNT>` +
  '</LEDGERENTRIES.LIST>';
}

function debitEntry(name, value) {
  return '<LEDGERENTRIES.LIST>' +
    `<LEDGERNAME>${esc(name)}</LEDGERNAME>` +
    '<ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>' +
    `<AMOUNT>-${amt(Math.abs(value))}</AMOUNT>` +
  '</LEDGERENTRIES.LIST>';
}

/**
 * Builds a Purchase voucher XML envelope.
 * Accounting rule: Supplier is CREDITED (+grandTotal), Purchase & Input GST are DEBITED (-amounts).
 */
function cancelOf(store, doc, number, vchType) {
  return buildCancelVoucherXml({ store, invoice: { _id: doc._id, date: doc.date, invoiceNo: number, tally: doc.tally, cancelReason: doc.cancelReason }, vchType });
}

function buildPurchaseVoucherXml({ store, ledgerMap = {}, bill, action = 'Create' }) {
  if (action === 'Cancel') return cancelOf(store, bill, bill.billNo, 'Purchase');
  const date = tallyDate(bill.date);
  const t = bill.totals;
  const party = bill.supplierName;
  const isItem = store.tallyMode !== 'accounting' && (bill.lines || []).length > 0;
  const view = isItem ? 'Invoice Voucher View' : 'Accounting Voucher View';

  const parts = [
    `<DATE>${date}</DATE>`,
    `<EFFECTIVEDATE>${date}</EFFECTIVEDATE>`,
    '<VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>',
    `<VOUCHERNUMBER>${esc(bill.billNo)}</VOUCHERNUMBER>`,
    `<REFERENCE>${esc(bill.supplierBillNo)}</REFERENCE>`,
    `<REFERENCEDATE>${date}</REFERENCEDATE>`,
    `<PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME>`,
    `<PARTYNAME>${esc(party)}</PARTYNAME>`,
    `<STATENAME>${esc(bill.supplierState || store.state)}</STATENAME>`,
    `<PLACEOFSUPPLY>${esc(store.state || bill.supplierState)}</PLACEOFSUPPLY>`,
    `<GSTREGISTRATIONTYPE>${bill.supplierGstin ? 'Regular' : 'Unregistered'}</GSTREGISTRATIONTYPE>`,
    bill.supplierGstin ? `<PARTYGSTIN>${esc(bill.supplierGstin)}</PARTYGSTIN>` : '',
    `<NARRATION>${esc(`Purchase Bill ${bill.supplierBillNo} | Ref ${bill.billNo}`)}</NARRATION>`,
    `<PERSISTEDVIEW>${view}</PERSISTEDVIEW>`,
    `<ISINVOICE>${isItem ? 'Yes' : 'No'}</ISINVOICE>`,
    // Supplier credited, as a new bill reference (our purchase number; the supplier's bill no is in REFERENCE)
    partyEntry(party, t.grandTotal, +1, [{ name: bill.billNo, type: 'New Ref', amount: t.grandTotal }])
  ];
  const ledgerOf = (l) => purchaseLedgerName(ledgerMap, l.gstRate);
  if (isItem) parts.push(inventoryEntries(bill.lines, { inward: true, ledgerOf, withBatches: Boolean(store.tallySendBatches) }));
  else if ((bill.lines || []).length) parts.push(valueEntries(bill.lines, ledgerOf, true));
  else parts.push(debitEntry(ledgerMap.purchaseLedger || 'Purchase Account', t.taxable));

  if ((bill.lines || []).some(l => l.cgst || l.sgst || l.igst)) parts.push(taxEntries(bill.lines, (h, r) => inputTaxLedgerName(ledgerMap, h, r), true));
  else {
    if (t.cgst > 0) parts.push(debitEntry(inputTaxLedgerName(ledgerMap, 'cgst'), t.cgst));
    if (t.sgst > 0) parts.push(debitEntry(inputTaxLedgerName(ledgerMap, 'sgst'), t.sgst));
    if (t.igst > 0) parts.push(debitEntry(inputTaxLedgerName(ledgerMap, 'igst'), t.igst));
  }
  parts.push(roundOffEntry(ledgerMap, t.roundOff, false));

  const remoteId = bill.tally?.remoteId || `crm-pur-${bill._id}`;
  const voucher = `<VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="Purchase" ACTION="${action}" OBJVIEW="${view}">${parts.filter(Boolean).join('')}</VOUCHER>`;
  return importEnvelope(store.tallyCompanyName || store.name, 'Vouchers', [voucher]);
}

/**
 * Builds a Credit Note (Sales Return) or Debit Note (Purchase/Expiry Return) XML envelope.
 * Item mode: the goods move in Tally too (credit note = goods come back in, debit note = goods go out).
 */
function buildReturnVoucherXml({ store, ledgerMap = {}, note, action = 'Create' }) {
  if (action === 'Cancel') return cancelOf(store, note, note.noteNo, note.noteType === 'credit_note' ? 'Credit Note' : 'Debit Note');
  const date = tallyDate(note.date);
  const t = note.totals;
  const isCreditNote = note.noteType === 'credit_note';
  const vchType = isCreditNote ? 'Credit Note' : 'Debit Note';
  const party = note.partyName;
  const baseLedger = isCreditNote
    ? (ledgerMap.salesReturnLedger || 'Sales Return')
    : (ledgerMap.purchaseReturnLedger || 'Purchase Return');
  const isItem = store.tallyMode !== 'accounting' && (note.lines || []).some(l => l.name && Number(l.qty) > 0);
  const view = isItem ? 'Invoice Voucher View' : 'Accounting Voucher View';
  const refs = refsFromAllocations(note, t.grandTotal, note.originalInvoiceNo || note.originalBillNo || '');

  const parts = [
    `<DATE>${date}</DATE>`,
    `<EFFECTIVEDATE>${date}</EFFECTIVEDATE>`,
    `<VOUCHERTYPENAME>${vchType}</VOUCHERTYPENAME>`,
    `<VOUCHERNUMBER>${esc(note.noteNo)}</VOUCHERNUMBER>`,
    note.originalInvoiceNo ? `<REFERENCE>${esc(note.originalInvoiceNo)}</REFERENCE>` : '',
    `<PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME>`,
    `<PARTYNAME>${esc(party)}</PARTYNAME>`,
    `<STATENAME>${esc(note.partyState || store.state)}</STATENAME>`,
    note.partyGstin ? `<PARTYGSTIN>${esc(note.partyGstin)}</PARTYGSTIN>` : '',
    `<NARRATION>${esc(`${vchType} (${note.reason}) | ${note.noteNo}`)}</NARRATION>`,
    `<PERSISTEDVIEW>${view}</PERSISTEDVIEW>`,
    `<ISINVOICE>${isItem ? 'Yes' : 'No'}</ISINVOICE>`
  ];
  const withBatches = Boolean(store.tallySendBatches);
  if (isCreditNote) {
    // Credit Note: Party CREDITED (+); Sales Return & Output GST DEBITED (-); goods come back IN
    parts.push(partyEntry(party, t.grandTotal, +1, refs));
    if (isItem) parts.push(inventoryEntries(note.lines, { inward: true, ledgerOf: () => baseLedger, withBatches }));
    else parts.push(debitEntry(baseLedger, t.taxable));
    parts.push((note.lines || []).some(l => l.cgst || l.sgst || l.igst)
      ? taxEntries(note.lines, (h, r) => taxLedgerName(ledgerMap, h, r), true)
      : [t.cgst > 0 && debitEntry(ledgerMap.cgstLedger || 'CGST', t.cgst), t.sgst > 0 && debitEntry(ledgerMap.sgstLedger || 'SGST', t.sgst), t.igst > 0 && debitEntry(ledgerMap.igstLedger || 'IGST', t.igst)].filter(Boolean).join(''));
    parts.push(roundOffEntry(ledgerMap, t.roundOff, false));
  } else {
    // Debit Note: Party DEBITED (-); Purchase Return & Input GST CREDITED (+); goods go OUT to the supplier
    parts.push(partyEntry(party, t.grandTotal, -1, refs));
    if (isItem) parts.push(inventoryEntries(note.lines, { inward: false, ledgerOf: () => baseLedger, withBatches }));
    else parts.push(creditEntry(baseLedger, t.taxable));
    parts.push((note.lines || []).some(l => l.cgst || l.sgst || l.igst)
      ? taxEntries(note.lines, (h, r) => inputTaxLedgerName(ledgerMap, h, r), false)
      : [t.cgst > 0 && creditEntry(inputTaxLedgerName(ledgerMap, 'cgst'), t.cgst), t.sgst > 0 && creditEntry(inputTaxLedgerName(ledgerMap, 'sgst'), t.sgst), t.igst > 0 && creditEntry(inputTaxLedgerName(ledgerMap, 'igst'), t.igst)].filter(Boolean).join(''));
    parts.push(roundOffEntry(ledgerMap, t.roundOff, true));
  }

  const remoteId = note.tally?.remoteId || `crm-ret-${note._id}`;
  const voucher = `<VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="${vchType}" ACTION="${action}" OBJVIEW="${view}">${parts.filter(Boolean).join('')}</VOUCHER>`;
  return importEnvelope(store.tallyCompanyName || store.name, 'Vouchers', [voucher]);
}

/**
 * Builds a Receipt (from customer), Payment (to supplier), or Expense voucher XML envelope.
 * Receipts and payments carry bill references: "Agst Ref" for every bill they settled, the rest "On Account".
 */
function buildPaymentReceiptXml({ store, ledgerMap = {}, entry, action = 'Create' }) {
  if (action === 'Cancel') return cancelOf(store, entry, entry.voucherNo, entry.voucherType === 'Receipt' ? 'Receipt' : 'Payment');
  const date = tallyDate(entry.date);
  const vchType = entry.voucherType === 'Receipt' ? 'Receipt' : 'Payment';
  const cashOrBank = cashOrBankLedger(ledgerMap, entry.paymentMode);
  const isExpense = entry.voucherType === 'Expense';
  const counterLedger = isExpense ? (entry.ledgerName || 'Indirect Expenses') : entry.partyName;
  const refs = isExpense ? [] : refsFromAllocations(entry, entry.amount, entry.linkedDocNo || '');

  const parts = [
    `<DATE>${date}</DATE>`,
    `<EFFECTIVEDATE>${date}</EFFECTIVEDATE>`,
    `<VOUCHERTYPENAME>${vchType}</VOUCHERTYPENAME>`,
    `<VOUCHERNUMBER>${esc(entry.voucherNo)}</VOUCHERNUMBER>`,
    entry.referenceNo ? `<REFERENCE>${esc(entry.referenceNo)}</REFERENCE>` : '',
    `<PARTYLEDGERNAME>${esc(counterLedger)}</PARTYLEDGERNAME>`,
    `<NARRATION>${esc(`${entry.voucherType} | ${entry.paymentMode} | ${entry.narration || entry.voucherNo}`)}</NARRATION>`,
    '<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>'
  ];

  if (vchType === 'Receipt') {
    // Receipt: Cash/Bank DEBITED (-), Customer CREDITED (+)
    parts.push(debitEntry(cashOrBank, entry.amount));
    parts.push(refs.length ? partyEntry(counterLedger, entry.amount, +1, refs) : creditEntry(counterLedger, entry.amount));
  } else {
    // Payment / Expense: Supplier or Expense DEBITED (-), Cash/Bank CREDITED (+)
    parts.push(refs.length ? partyEntry(counterLedger, entry.amount, -1, refs) : debitEntry(counterLedger, entry.amount));
    parts.push(creditEntry(cashOrBank, entry.amount));
  }

  const remoteId = entry.tally?.remoteId || `crm-vch-${entry._id}`;
  const voucher = `<VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="${vchType}" ACTION="${action}" OBJVIEW="Accounting Voucher View">${parts.filter(Boolean).join('')}</VOUCHER>`;
  return importEnvelope(store.tallyCompanyName || store.name, 'Vouchers', [voucher]);
}

// ---------------------------------------------------------------- Response

const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false });

/**
 * Parses Tally's import response.
 * @returns {{ ok: boolean, created: number, altered: number, errors: number, exceptions: number, lastVchId: string, messages: string[] }}
 */
function parseImportResponse(xml) {
  const text = String(xml || '');
  let resp = {};
  try {
    const doc = parser.parse(text);
    resp = (doc.ENVELOPE && (doc.ENVELOPE.BODY?.DATA?.IMPORTRESULT || doc.ENVELOPE)) || doc.RESPONSE || {};
  } catch {
    resp = {};
  }
  const num = (tag) => {
    const m = text.match(new RegExp(`<${tag}>\\s*(-?\\d+)\\s*</${tag}>`));
    return m ? Number(m[1]) : Number(resp[tag] || 0);
  };
  const messages = [...text.matchAll(/<LINEERROR>([\s\S]*?)<\/LINEERROR>/g)].map((m) => m[1].trim());
  const lastVch = text.match(/<LASTVCHID>\s*(\d+)\s*<\/LASTVCHID>/);
  const result = {
    created: num('CREATED'),
    altered: num('ALTERED'),
    cancelled: num('CANCELLED'),
    errors: num('ERRORS'),
    exceptions: num('EXCEPTIONS'),
    lastVchId: lastVch ? lastVch[1] : '',
    messages
  };
  result.ok = result.errors === 0 && result.exceptions === 0 && (result.created + result.altered + result.cancelled) > 0;
  return result;
}

module.exports = {
  esc,
  tallyDate,
  importEnvelope,
  buildMastersEnvelope,
  buildVoucherXml,
  buildCancelVoucherXml,
  buildPurchaseVoucherXml,
  buildReturnVoucherXml,
  buildPaymentReceiptXml,
  parseImportResponse,
  partyLedgerName,
  salesLedgerName,
  purchaseLedgerName,
  inputTaxLedgerName,
  cashOrBankLedger,
  expiryText
};
