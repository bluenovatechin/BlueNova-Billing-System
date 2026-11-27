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
  const parts = [
    `<NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST>`,
    `<PARENT>${esc(parent)}</PARENT>`,
    '<ISBILLWISEON>No</ISBILLWISEON>'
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

function stockItemXml({ name, unit, hsn, gstRate }) {
  const half = round2(gstRate / 2);
  const rate = (head, r) =>
    `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>${head}</GSTRATEDUTYHEAD><GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE><GSTRATE>${r}</GSTRATE></RATEDETAILS.LIST>`;
  return `<STOCKITEM NAME="${esc(name)}" ACTION="Create">` +
    `<NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST>` +
    '<PARENT></PARENT>' +
    `<BASEUNITS>${esc(unit)}</BASEUNITS>` +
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

function cashOrBankLedger(ledgerMap, mode) {
  return mode === 'cash' ? (ledgerMap.cashLedger || 'Cash') : (ledgerMap.bankLedger || 'Bank Account');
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
  const addBank = () => add('L:' + bank, ledgerXml({ name: bank, parent: 'Bank Accounts' }));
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
    if (party === bank) addBank();
    if (party !== cash && party !== bank) {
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
      add('L:' + sales, ledgerXml({ name: sales, parent: 'Sales Accounts', affectsStock: store.tallyMode !== 'accounting' }));
      if (store.tallyMode !== 'accounting') {
        add('U:' + unitOf(line), unitXml(unitOf(line)));
        add('S:' + line.name, stockItemXml({ name: line.name, unit: unitOf(line), hsn: line.hsn, gstRate: line.gstRate }));
      }
    }
  }

  if (purchaseBills.length) {
    const pl = ledgerMap.purchaseLedger || 'Purchase Account';
    add('L:' + pl, ledgerXml({ name: pl, parent: 'Purchase Accounts' }));
  }
  for (const bill of purchaseBills) {
    addParty(bill.supplierName, 'Sundry Creditors', { address: bill.supplierAddress, state: bill.supplierState, gstin: bill.supplierGstin });
  }

  for (const note of returnNotes) {
    if (note.noteType === 'credit_note') {
      const srl = ledgerMap.salesReturnLedger || 'Sales Return';
      add('L:' + srl, ledgerXml({ name: srl, parent: 'Sales Accounts' }));
      addParty(note.partyName, 'Sundry Debtors', { state: note.partyState, gstin: note.partyGstin });
    } else {
      const prl = ledgerMap.purchaseReturnLedger || 'Purchase Return';
      add('L:' + prl, ledgerXml({ name: prl, parent: 'Purchase Accounts' }));
      addParty(note.partyName, 'Sundry Creditors', { state: note.partyState, gstin: note.partyGstin });
    }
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

  // Party: debit grand total
  parts.push(
    '<LEDGERENTRIES.LIST>' +
      `<LEDGERNAME>${esc(party)}</LEDGERNAME>` +
      '<ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>' +
      '<ISPARTYLEDGER>Yes</ISPARTYLEDGER>' +
      `<AMOUNT>-${amt(t.grandTotal)}</AMOUNT>` +
    '</LEDGERENTRIES.LIST>'
  );

  if (isItem) {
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
  const voucher =
    `<VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="${esc(vchType)}" ACTION="Cancel">` +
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
  const purchaseLedger = ledgerMap.purchaseLedger || 'Purchase Account';

  const parts = [
    `<DATE>${date}</DATE>`,
    `<EFFECTIVEDATE>${date}</EFFECTIVEDATE>`,
    '<VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>',
    `<VOUCHERNUMBER>${esc(bill.billNo)}</VOUCHERNUMBER>`,
    `<REFERENCE>${esc(bill.supplierBillNo)}</REFERENCE>`,
    `<PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME>`,
    `<PARTYNAME>${esc(party)}</PARTYNAME>`,
    `<STATENAME>${esc(bill.supplierState || store.state)}</STATENAME>`,
    `<PLACEOFSUPPLY>${esc(bill.supplierState || store.state)}</PLACEOFSUPPLY>`,
    bill.supplierGstin ? `<PARTYGSTIN>${esc(bill.supplierGstin)}</PARTYGSTIN>` : '',
    `<NARRATION>${esc(`Purchase Bill ${bill.supplierBillNo} | Ref ${bill.billNo}`)}</NARRATION>`,
    '<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>',
    '<ISINVOICE>No</ISINVOICE>',
    // Supplier credited
    '<LEDGERENTRIES.LIST>' +
      `<LEDGERNAME>${esc(party)}</LEDGERNAME>` +
      '<ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>' +
      '<ISPARTYLEDGER>Yes</ISPARTYLEDGER>' +
      `<AMOUNT>${amt(t.grandTotal)}</AMOUNT>` +
    '</LEDGERENTRIES.LIST>',
    // Purchase account debited
    debitEntry(purchaseLedger, t.taxable)
  ];

  if (t.cgst > 0) parts.push(debitEntry(ledgerMap.cgstLedger || 'CGST', t.cgst));
  if (t.sgst > 0) parts.push(debitEntry(ledgerMap.sgstLedger || 'SGST', t.sgst));
  if (t.igst > 0) parts.push(debitEntry(ledgerMap.igstLedger || 'IGST', t.igst));
  if (t.roundOff) {
    const ro = ledgerMap.roundOffLedger || 'Round Off';
    parts.push(t.roundOff > 0 ? debitEntry(ro, t.roundOff) : creditEntry(ro, Math.abs(t.roundOff)));
  }

  const remoteId = bill.tally?.remoteId || `crm-pur-${bill._id}`;
  const voucher = `<VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="Purchase" ACTION="${action}" OBJVIEW="Accounting Voucher View">${parts.filter(Boolean).join('')}</VOUCHER>`;
  return importEnvelope(store.tallyCompanyName || store.name, 'Vouchers', [voucher]);
}

/**
 * Builds a Credit Note (Sales Return) or Debit Note (Purchase/Expiry Return) XML envelope.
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
    '<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>',
    '<ISINVOICE>No</ISINVOICE>'
  ];

  if (isCreditNote) {
    // Credit Note: Party is CREDITED (+), Sales Return & Output GST are DEBITED (-)
    parts.push(creditEntry(party, t.grandTotal));
    parts.push(debitEntry(baseLedger, t.taxable));
    if (t.cgst > 0) parts.push(debitEntry(ledgerMap.cgstLedger || 'CGST', t.cgst));
    if (t.sgst > 0) parts.push(debitEntry(ledgerMap.sgstLedger || 'SGST', t.sgst));
    if (t.igst > 0) parts.push(debitEntry(ledgerMap.igstLedger || 'IGST', t.igst));
    if (t.roundOff) {
      const ro = ledgerMap.roundOffLedger || 'Round Off';
      parts.push(t.roundOff > 0 ? debitEntry(ro, t.roundOff) : creditEntry(ro, Math.abs(t.roundOff)));
    }
  } else {
    // Debit Note: Party is DEBITED (-), Purchase Return & Input GST are CREDITED (+)
    parts.push(debitEntry(party, t.grandTotal));
    parts.push(creditEntry(baseLedger, t.taxable));
    if (t.cgst > 0) parts.push(creditEntry(ledgerMap.cgstLedger || 'CGST', t.cgst));
    if (t.sgst > 0) parts.push(creditEntry(ledgerMap.sgstLedger || 'SGST', t.sgst));
    if (t.igst > 0) parts.push(creditEntry(ledgerMap.igstLedger || 'IGST', t.igst));
    if (t.roundOff) {
      const ro = ledgerMap.roundOffLedger || 'Round Off';
      parts.push(t.roundOff > 0 ? creditEntry(ro, t.roundOff) : debitEntry(ro, Math.abs(t.roundOff)));
    }
  }

  const remoteId = note.tally?.remoteId || `crm-ret-${note._id}`;
  const voucher = `<VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="${vchType}" ACTION="${action}" OBJVIEW="Accounting Voucher View">${parts.filter(Boolean).join('')}</VOUCHER>`;
  return importEnvelope(store.tallyCompanyName || store.name, 'Vouchers', [voucher]);
}

/**
 * Builds a Receipt (from customer), Payment (to supplier), or Expense voucher XML envelope.
 */
function buildPaymentReceiptXml({ store, ledgerMap = {}, entry, action = 'Create' }) {
  if (action === 'Cancel') return cancelOf(store, entry, entry.voucherNo, entry.voucherType === 'Receipt' ? 'Receipt' : 'Payment');
  const date = tallyDate(entry.date);
  const vchType = entry.voucherType === 'Receipt' ? 'Receipt' : 'Payment';
  const cashOrBank = cashOrBankLedger(ledgerMap, entry.paymentMode);
  const counterLedger = entry.voucherType === 'Expense' ? (entry.ledgerName || 'Indirect Expenses') : entry.partyName;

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
    parts.push(creditEntry(counterLedger, entry.amount));
  } else {
    // Payment / Expense: Supplier or Expense DEBITED (-), Cash/Bank CREDITED (+)
    parts.push(debitEntry(counterLedger, entry.amount));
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
  salesLedgerName
};
