/**
 * Print settings shared by every printed document: date / number format, font, print language,
 * UPI payment link and WhatsApp message templates. All come from the store's design settings.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

export const DATE_FORMATS = [
  ['dd/mm/yyyy', '27/11/2026'], ['dd-mm-yyyy', '27-11-2026'], ['dd-mmm-yyyy', '27-Nov-2026'], ['yyyy-mm-dd', '2026-11-27']
];
export const NUMBER_FORMATS = [['indian', '1,23,456.00'], ['plain', '123456.00']];
export const FONTS = ['Arial', 'Segoe UI', 'Calibri', 'Verdana', 'Tahoma', 'Times New Roman', 'Georgia', 'Nirmala UI'];

export function formatDate(d, format = 'dd/mm/yyyy') {
  if (!d) return '';
  const x = new Date(d);
  if (isNaN(x)) return '';
  const dd = pad(x.getDate()), mm = pad(x.getMonth() + 1), yyyy = x.getFullYear();
  switch (format) {
    case 'dd-mm-yyyy': return `${dd}-${mm}-${yyyy}`;
    case 'dd-mmm-yyyy': return `${dd}-${MONTHS[x.getMonth()]}-${yyyy}`;
    case 'yyyy-mm-dd': return `${yyyy}-${mm}-${dd}`;
    default: return `${dd}/${mm}/${yyyy}`;
  }
}

export function formatMoney(n, format = 'indian') {
  const v = Number(n || 0);
  if (format === 'plain') return v.toFixed(2);
  return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Font for printed documents; Gujarati needs a font that has its letters (Nirmala UI ships with Windows). */
export function fontStack(cfg = {}) {
  const f = cfg.fontFamily || 'Arial';
  return cfg.printLanguage === 'gu' ? `"Nirmala UI", "Shruti", "${f}", sans-serif` : `"${f}", "Segoe UI", Arial, sans-serif`;
}

// Words printed on documents. Key = the English text; Gujarati when the store prints in Gujarati.
const GU = {
  'Tax Invoice': 'ટેક્સ ઇન્વૉઇસ', 'Bill of Supply': 'બિલ ઑફ સપ્લાય', 'Invoice No.': 'બિલ નં.', 'Invoice No': 'બિલ નં.', 'Date': 'તારીખ',
  'Due Date': 'ચુકવણી તારીખ', 'Due': 'નિયત', 'Transporter': 'ટ્રાન્સપોર્ટર', 'LR No. / Date': 'LR નં. / તારીખ', 'GST No.': 'GST નં.', 'Time': 'સમય',
  'To,': 'પ્રતિ,', 'State': 'રાજ્ય', 'Area': 'વિસ્તાર', 'Phone': 'ફોન', 'DL No.': 'DL નં.', 'Bill To': 'ખરીદનાર',
  'Place of supply': 'પુરવઠાનું સ્થળ', 'Supply type': 'પુરવઠાનો પ્રકાર', 'Payment': 'ચુકવણી',
  'HSN Code': 'HSN કોડ', 'Item Name': 'વસ્તુનું નામ', 'Description': 'વિગત', 'MFG': 'કંપની', 'Pack': 'પૅક', 'Batch No': 'બેચ નં.', 'Batch': 'બેચ',
  'Exp': 'એક્સપાયરી', 'Qty': 'જથ્થો', 'Free': 'ફ્રી', 'Sch %': 'સ્કીમ %', 'MRP': 'MRP', 'S.Rate': 'ભાવ', 'Rate': 'ભાવ', 'Disc %': 'વળતર %',
  'Disc': 'વળતર', 'Net Rate': 'ચોખ્ખો ભાવ', 'Taxable Amt': 'કરપાત્ર રકમ', 'Taxable': 'કરપાત્ર', 'GST Amt': 'GST રકમ', 'GST': 'GST',
  'Amount': 'રકમ', 'Size/Colour': 'સાઇઝ/રંગ', '#': '#',
  'Tax Slab': 'કર દર', 'CGST Amt': 'CGST રકમ', 'SGST Amt': 'SGST રકમ', 'IGST Amt': 'IGST રકમ',
  'Gross Amount': 'કુલ રકમ', 'Discount': 'વળતર', 'Net Taxable Amt': 'ચોખ્ખી કરપાત્ર રકમ', 'Other Adj. / Rounding': 'રાઉન્ડ ઑફ',
  'Net Payable': 'ચૂકવવાપાત્ર રકમ', 'Grand Total': 'કુલ રકમ', 'Round off': 'રાઉન્ડ ઑફ', 'Taxable value': 'કરપાત્ર કિંમત', 'Gross': 'કુલ',
  'Message': 'સંદેશ', 'Words': 'શબ્દોમાં', 'Amount in words': 'શબ્દોમાં રકમ', 'Note': 'નોંધ', 'Bank': 'બેંક', 'Bank details': 'બેંક વિગતો',
  'Terms': 'શરતો', 'For': 'વતી', 'Authorised Signatory': 'અધિકૃત સહી', "Customer's signature": 'ગ્રાહકની સહી', 'Received': 'મળ્યા', 'Balance': 'બાકી',
  'Scan to pay': 'ચૂકવવા સ્કેન કરો', 'Pharmacist': 'ફાર્માસિસ્ટ', 'Registered Pharmacist': 'રજિસ્ટર્ડ ફાર્માસિસ્ટ',
  'Credit Note': 'ક્રેડિટ નોટ', 'Debit Note': 'ડેબિટ નોટ', 'Receipt': 'રસીદ', 'Payment Voucher': 'ચુકવણી વાઉચર', 'Expense Voucher': 'ખર્ચ વાઉચર',
  'Purchase Bill': 'ખરીદી બિલ', 'Write-Off': 'માંડવાળ', 'Account Statement': 'ખાતાવહી', 'No.': 'નં.', 'Against': 'સામે', 'Reason': 'કારણ',
  'Received with thanks from': 'આભાર સહિત મળ્યા', 'Paid to': 'ચૂકવ્યા', 'Mode': 'રીત', 'Ref': 'સંદર્ભ', 'Narration': 'વિગત',
  'Adjusted against': 'આના સામે સરભર', 'Advance': 'એડવાન્સ', 'Supplier': 'સપ્લાયર', 'Supplier bill': 'સપ્લાયર બિલ', 'Party': 'પક્ષ',
  'Total': 'કુલ', 'Opening balance': 'ઓપનિંગ બાકી', 'Debit': 'ઉધાર', 'Credit': 'જમા', 'Type': 'પ્રકાર', 'Details': 'વિગત', 'Ref No': 'સંદર્ભ નં.',
  'Total / Closing balance': 'કુલ / બંધ બાકી', "Payer's signature": 'ચૂકવનારની સહી', "Receiver's signature": 'મેળવનારની સહી', 'Total tax': 'કુલ કર', 'GST %': 'GST %', 'Printed': 'છાપ્યું', 'to': 'થી', 'Cash': 'રોકડ', 'Original Copy': 'અસલ નકલ', 'Duplicate Copy': 'બીજી નકલ', 'Triplicate Copy': 'ત્રીજી નકલ'
};

/** Formatters + translator for one store's print settings. */
export function printKit(cfg = {}) {
  const gu = cfg.printLanguage === 'gu';
  return {
    fmt: (d) => formatDate(d, cfg.dateFormat),
    n2: (n) => formatMoney(n, cfg.numberFormat),
    L: (text) => (gu && GU[text]) || text,
    font: fontStack(cfg),
    gu
  };
}

/** upi://pay link that any UPI app opens with the payee and amount filled in. */
export function upiLink(store, amount, note) {
  if (!store?.upiId) return '';
  const p = new URLSearchParams({ pa: store.upiId, pn: String(store.name || '').slice(0, 40), cu: 'INR' });
  if (Number(amount) > 0) p.set('am', Number(amount).toFixed(2));
  if (note) p.set('tn', String(note).slice(0, 60));
  return `upi://pay?${p.toString()}`;
}

// ------------------------------------------------------------------ WhatsApp templates
export const TEMPLATE_FIELDS = {
  invoice: ['store', 'customer', 'invoiceNo', 'date', 'amount', 'words', 'paid', 'balance', 'dueDate', 'upi', 'phone'],
  statement: ['store', 'customer', 'from', 'to', 'balance', 'overdue', 'upi', 'phone'],
  reminder: ['store', 'customer', 'invoiceNo', 'date', 'balance', 'dueDate', 'days', 'upi', 'phone']
};
export const DEFAULT_TEMPLATES = {
  invoice: '*{store}*\nInvoice: {invoiceNo}\nDate: {date}\nAmount: ₹{amount}\n{words}\nBalance due: ₹{balance}\nThank you!',
  statement: '{store}\nAccount statement: {customer}\n{from} – {to}\n\nBalance due: ₹{balance}\nUPI: {upi}\nThank you',
  reminder: 'Dear {customer},\nA friendly reminder from {store}: ₹{balance} is due on bill {invoiceNo} dated {date} ({days} days).\nUPI: {upi}\nThank you'
};

/** Fills {placeholders}; lines whose placeholders are all empty (e.g. "UPI: " with no UPI id) are dropped. */
export function fillTemplate(template, vars) {
  return String(template || '').split('\n').map(line => {
    let hadField = false;
    let empty = true;
    const out = line.replace(/\{(\w+)\}/g, (m, k) => {
      if (!(k in vars)) return m;
      hadField = true;
      const v = vars[k];
      if (v !== undefined && v !== null && String(v) !== '' && String(v) !== '0.00') empty = false;
      return v === undefined || v === null ? '' : String(v);
    });
    return hadField && empty ? null : out;
  }).filter(l => l !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function templateOf(store, kind) {
  const own = store?.messageTemplates?.[kind];
  return own && own.trim() ? own : DEFAULT_TEMPLATES[kind];
}

export function whatsappUrl(phone, text) {
  const digits = String(phone || '').replace(/\D/g, '').slice(-10);
  return `https://wa.me/${digits.length === 10 ? `91${digits}` : ''}?text=${encodeURIComponent(text)}`;
}

export const DEFAULT_INVOICE_CONFIG = {
  accentColor: '#0f172a',
  headerBgColor: '#f8fafc',
  tagline: '',
  footerNote: 'Thank you for your business!',
  termsText: 'Goods once sold will not be taken back.',
  nonBillFooterNote: '',
  showLogo: true,
  showGstTable: true,
  showAmountInWords: true,
  showSignature: true,
  showLicenseNumbers: true,
  showBank: true,
  showTerms: true,
  showFooterNote: true,
  showTime: true,
  showCustomerSignature: true,
  showPharmacist: true,
  showUpiQr: true,
  showWatermark: false,
  showPaidStamp: false,
  showItemCount: true,
  showMrpSavings: false,
  thermalCompact: false,
  titleText: '',
  extraFooter: '',
  marginMm: 8,
  fontFamily: 'Arial',
  fontSize: 'normal',
  layoutPreset: 'classic',
  logoSize: 'md',
  logoAlign: 'left',
  printLanguage: 'en',
  dateFormat: 'dd/mm/yyyy',
  numberFormat: 'indian',
  copyLabels: { original: 'Original Copy', duplicate: 'Duplicate Copy', triplicate: 'Triplicate Copy' },
  docTitles: { credit_note: '', debit_note: '', receipt: '', payment: '', purchase: '', statement: '' },
  columns: {}
};

export const PRINT_PRESETS = [
  {
    id: 'classic_gst',
    name: 'Classic GST',
    desc: 'Boxed grid & crisp dark ink',
    patch: { layoutPreset: 'classic', accentColor: '#0f172a', headerBgColor: '#f8fafc', fontFamily: 'Arial', fontSize: 'normal', logoAlign: 'left' }
  },
  {
    id: 'modern_minimal',
    name: 'Modern Minimal',
    desc: 'Cobalt accent & clean lines',
    patch: { layoutPreset: 'modern', accentColor: '#2a56c6', headerBgColor: '#eef2ff', fontFamily: 'Segoe UI', fontSize: 'normal', logoAlign: 'left' }
  },
  {
    id: 'compact_pharma',
    name: 'Compact Pharma',
    desc: 'Tight rows for 20+ items',
    printFormat: 'pharma_a4',
    patch: { layoutPreset: 'compact', accentColor: '#0f766e', headerBgColor: '#f0fdfa', fontFamily: 'Arial', fontSize: 'compact', logoAlign: 'left', marginMm: 6 }
  },
  {
    id: 'bold_retail',
    name: 'Bold Retail',
    desc: 'Centered logo & strong header',
    patch: { layoutPreset: 'bold', accentColor: '#1e1e1b', headerBgColor: '#eceae4', fontFamily: 'Segoe UI', fontSize: 'normal', logoAlign: 'center', logoSize: 'lg' }
  },
  {
    id: 'thermal_clean',
    name: 'Thermal Clean',
    desc: 'Fast 80mm counter receipt',
    printFormat: 'thermal_80mm',
    patch: { layoutPreset: 'compact', accentColor: '#0f172a', headerBgColor: '#ffffff', fontFamily: 'Arial', fontSize: 'compact', thermalCompact: true }
  }
];
