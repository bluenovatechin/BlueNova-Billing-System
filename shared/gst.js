/**
 * @file /shared/gst.js
 * Pure GST calculation engine & Indian taxation utility functions.
 * Used across the Express server, React frontend, and Tally Agent.
 */

const { GST_RATES } = require('./industry');

// Official 2-digit Indian State and Union Territory GST codes (shared with the React app)
const STATE_GST_CODES = require('./states.json');

// GSTIN format: 2 digits (state) + 10 chars (PAN) + 1 entity digit (1-9/A-Z) + 'Z' + 1 checksum digit
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

/**
 * Validates a GSTIN string.
 * @param {string} gstin 
 * @returns {{ valid: boolean, stateCode?: string, stateName?: string, pan?: string, error?: string }}
 */
function validateGSTIN(gstin) {
  if (!gstin || typeof gstin !== 'string') {
    return { valid: false, error: 'GSTIN is required' };
  }
  const cleanGstin = gstin.trim().toUpperCase();
  if (cleanGstin.length !== 15) {
    return { valid: false, error: 'GSTIN must be exactly 15 characters long' };
  }
  if (!GSTIN_REGEX.test(cleanGstin)) {
    return { valid: false, error: 'Invalid GSTIN structure or checksum pattern' };
  }
  const stateCode = cleanGstin.substring(0, 2);
  const stateName = STATE_GST_CODES[stateCode];
  if (!stateName) {
    return { valid: false, error: `Invalid state code '${stateCode}' in GSTIN` };
  }
  const pan = cleanGstin.substring(2, 12);
  return { valid: true, stateCode, stateName, pan };
}

/**
 * Normalizes state identifier to 2-digit state code.
 * Accepts either state code ("24") or state name ("Gujarat").
 * @param {string} stateInput 
 * @returns {string|null} 2-digit code or null
 */
function resolveStateCode(stateInput) {
  if (!stateInput) return null;
  const clean = stateInput.trim();
  if (STATE_GST_CODES[clean]) {
    return clean;
  }
  const lower = clean.toLowerCase();
  for (const [code, name] of Object.entries(STATE_GST_CODES)) {
    if (name.toLowerCase() === lower) {
      return code;
    }
  }
  return null;
}

/**
 * Calculates Indian Financial Year string for an invoice date.
 * Financial Year in India begins on April 1 and ends on March 31.
 * e.g., 2026-05-10 -> "2026-27"
 * e.g., 2027-02-15 -> "2026-27"
 * @param {Date|string} dateInput 
 * @returns {string} e.g. "2026-27"
 */
function getFinancialYear(dateInput) {
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) {
    throw new Error('Invalid date provided to getFinancialYear');
  }
  const year = d.getFullYear();
  const month = d.getMonth(); // 0-indexed: 0 = Jan, 3 = Apr, 11 = Dec
  
  if (month >= 3) {
    // April to December: Current Year - Next Year
    const nextYearTwoDigits = String(year + 1).slice(-2);
    return `${year}-${nextYearTwoDigits}`;
  } else {
    // January to March: Previous Year - Current Year
    const currentYearTwoDigits = String(year).slice(-2);
    return `${year - 1}-${currentYearTwoDigits}`;
  }
}

/**
 * Formats standard invoice sequence number.
 * e.g. ("ST1", "2026-27", 1) -> "ST1/2026-27/0001"
 * @param {string} prefix 
 * @param {string} fy 
 * @param {number} seq 
 * @returns {string}
 */
function formatInvoiceNumber(prefix, fy, seq) {
  const paddedSeq = String(seq).padStart(4, '0');
  const cleanPrefix = (prefix || 'INV').trim().toUpperCase();
  return `${cleanPrefix}/${fy}/${paddedSeq}`;
}

/**
 * Invoice number in the store's chosen style:
 *   'prefix' (default): TP/2026-27/0001
 *   'seq_fy':           0001/2026-27   (no prefix, as used by many pharma distributors)
 */
function formatStoreInvoiceNumber(store, fy, seq) {
  if (store && store.invoiceNumberFormat === 'seq_fy') {
    return `${String(seq).padStart(4, '0')}/${fy}`;
  }
  return formatInvoiceNumber(store && store.invoicePrefix, fy, seq);
}

/** Running number inside an invoice / voucher number ("TP/2026-27/0044" or "0044/2026-27" -> 44). */
function parseDocumentSeq(no) {
  const parts = String(no || '').split('/');
  for (let i = parts.length - 1; i >= 0; i--) {
    if (/^\d+$/.test(parts[i])) return Number(parts[i]);
  }
  return 0;
}

/**
 * Rounds a number to specified decimal places (default: 2).
 * @param {number} val 
 * @param {number} decimals 
 * @returns {number}
 */
function round2(val, decimals = 2) {
  const factor = Math.pow(10, decimals);
  return Math.round((Number(val) + Number.EPSILON) * factor) / factor;
}

/**
 * Pure GST Invoice Calculator.
 * Implements standard Indian GST accounting rules:
 * 
 * 1. Intra-State Supply (Store State == Customer State, or B2C Walk-in):
 *    - Central Goods and Services Tax (CGST) = 50% of the GST rate
 *    - State Goods and Services Tax (SGST) = 50% of the GST rate
 * 2. Inter-State Supply (Store State != Customer State):
 *    - Integrated Goods and Services Tax (IGST) = 100% of the GST rate
 * 3. Tax Inclusive Pricing:
 *    - Base Taxable = Gross / (1 + Rate / 100)
 * 4. Tally Accounting Balancing:
 *    - Grand Total is rounded to the nearest rupee.
 *    - Round-off = GrandTotal - TotalBeforeRoundOff (can be positive or negative).
 * 
 * @param {Object} params
 * @param {Object} params.store { state, stateCode, gstin }
 * @param {Object} [params.customer] { state, stateCode, gstin, walkIn }
 * @param {Array} params.lines Array of { qty, rate, discount, gstRate, taxInclusive }
 * @returns {Object} Complete invoice breakdown with lines and totals
 */
function calculateGstInvoice({ store, customer = {}, lines = [], supplyType = 'auto' }) {
  if (!store || (!store.state && !store.stateCode)) {
    throw new Error('Store state or stateCode is required for GST determination');
  }

  const storeStateCode = store.stateCode || resolveStateCode(store.state);
  if (!storeStateCode) {
    throw new Error(`Invalid or unrecognized store state: ${store.state || store.stateCode}`);
  }

  // Determine Customer state and Intra vs Inter state supply
  const isWalkIn = Boolean(customer.walkIn || (!customer.gstin && !customer.state && !customer.stateCode));
  let isInterState = false;
  let customerStateCode = null;

  if (customer.gstin) {
    const gstinValidation = validateGSTIN(customer.gstin);
    if (!gstinValidation.valid) {
      throw new Error(`Invalid Customer GSTIN: ${gstinValidation.error}`);
    }
    customerStateCode = gstinValidation.stateCode;
  } else if (customer.stateCode || customer.state) {
    customerStateCode = customer.stateCode || resolveStateCode(customer.state);
  }

  // Accounting Rule: B2C Walk-in is always treated as Intra-state (store location)
  // B2B or specified out-of-state customer triggers Inter-state (IGST)
  if (!isWalkIn && customerStateCode && customerStateCode !== storeStateCode) {
    isInterState = true;
  }
  // Explicit override chosen on the bill ("Tax System" selector)
  if (supplyType === 'inter') isInterState = true;
  if (supplyType === 'intra') isInterState = false;

  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error('At least one line item is required');
  }

  let totalTaxable = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  let totalDiscount = 0;

  const calculatedLines = lines.map((line, index) => {
    const qty = Number(line.qty || 0);
    const rate = Number(line.rate || 0);
    const discount = Number(line.discount || 0);
    const gstRate = Number(line.gstRate || 0); // e.g. 0, 5, 12, 18, 28
    const taxInclusive = Boolean(line.taxInclusive);

    if (qty <= 0) {
      throw new Error(`Line ${index + 1}: Quantity must be greater than 0`);
    }
    if (rate < 0) {
      throw new Error(`Line ${index + 1}: Rate cannot be negative`);
    }
    if (discount < 0) {
      throw new Error(`Line ${index + 1}: Discount cannot be negative`);
    }
    if (!GST_RATES.includes(gstRate)) {
      throw new Error(`Line ${index + 1}: GST rate ${gstRate}% is not a valid GST slab (${GST_RATES.join(', ')})`);
    }
    if (discount > qty * rate + 0.001) {
      throw new Error(`Line ${index + 1}: Discount cannot exceed the line amount`);
    }

    let taxable = 0;
    const grossAmount = qty * rate;

    if (taxInclusive) {
      // Accounting Rule: In tax-inclusive MRP pricing, the sticker amount already includes GST.
      // Net gross after line discount = grossAmount - discount.
      // Taxable = (Net gross) / (1 + (gstRate / 100)) = (Net gross * 100) / (100 + gstRate).
      const netGross = grossAmount - discount;
      if (gstRate === 0) {
        taxable = round2(netGross);
      } else {
        taxable = round2((netGross * 100) / (100 + gstRate));
      }
    } else {
      // Standard exclusive pricing: Taxable = (Qty * Rate) - Discount
      taxable = round2(grossAmount - discount);
    }

    let cgst = 0;
    let sgst = 0;
    let igst = 0;

    if (gstRate > 0) {
      if (isInterState) {
        // Accounting Rule: Inter-state transactions attract 100% IGST
        igst = round2((taxable * gstRate) / 100);
      } else {
        // Accounting Rule: Intra-state transactions split tax equally into CGST & SGST
        const halfRate = gstRate / 2; // e.g. 0.25% -> 0.125% each
        cgst = round2((taxable * halfRate) / 100);
        sgst = round2((taxable * halfRate) / 100);
      }
    }

    const lineTotal = round2(taxable + cgst + sgst + igst);

    totalTaxable = round2(totalTaxable + taxable);
    totalCgst = round2(totalCgst + cgst);
    totalSgst = round2(totalSgst + sgst);
    totalIgst = round2(totalIgst + igst);
    totalDiscount = round2(totalDiscount + discount);

    return {
      ...line,
      qty,
      rate,
      discount,
      gstRate,
      taxInclusive,
      taxable,
      cgst,
      sgst,
      igst,
      lineTotal
    };
  });

  // Calculate voucher totals
  const totalBeforeRoundOff = round2(totalTaxable + totalCgst + totalSgst + totalIgst);
  // Accounting Rule: Sales vouchers are rounded to the nearest integer rupee
  const grandTotal = Math.round(totalBeforeRoundOff);
  const roundOff = round2(grandTotal - totalBeforeRoundOff);

  return {
    isInterState,
    lines: calculatedLines,
    totals: {
      taxable: totalTaxable,
      cgst: totalCgst,
      sgst: totalSgst,
      igst: totalIgst,
      discount: totalDiscount,
      totalBeforeRoundOff,
      roundOff,
      grandTotal: round2(grandTotal)
    }
  };
}

/**
 * Converts a positive number to Indian Currency words (Rupees and Paise).
 * Essential for the GST Tax Invoice print view.
 * @param {number} amount 
 * @returns {string} e.g. "One Thousand Two Hundred Thirty Four Rupees and Fifty Paise Only"
 */
function numberToWordsINR(amount) {
  if (amount === 0) return 'Zero Rupees Only';
  
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen'
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convertTwoDigits(num) {
    if (num < 20) return ones[num];
    const unit = num % 10;
    const ten = Math.floor(num / 10);
    return tens[ten] + (unit ? ' ' + ones[unit] : '');
  }

  function convertThreeDigits(num) {
    const hundred = Math.floor(num / 100);
    const rest = num % 100;
    let res = '';
    if (hundred > 0) {
      res += ones[hundred] + ' Hundred';
      if (rest > 0) res += ' ';
    }
    if (rest > 0) {
      res += convertTwoDigits(rest);
    }
    return res;
  }

  const absAmount = Math.abs(amount);
  const rupees = Math.floor(absAmount);
  const paise = Math.round((absAmount - rupees) * 100);

  let words = '';
  const crore = Math.floor(rupees / 10000000);
  let rem = rupees % 10000000;

  const lakh = Math.floor(rem / 100000);
  rem = rem % 100000;

  const thousand = Math.floor(rem / 1000);
  rem = rem % 1000;

  const hundreds = rem;

  if (crore > 0) words += convertThreeDigits(crore) + ' Crore ';
  if (lakh > 0) words += convertThreeDigits(lakh) + ' Lakh ';
  if (thousand > 0) words += convertThreeDigits(thousand) + ' Thousand ';
  if (hundreds > 0) words += convertThreeDigits(hundreds) + ' ';

  words = words.trim();
  if (words) words += ' Rupees';
  else words = 'Zero Rupees';

  if (paise > 0) {
    words += ' and ' + convertTwoDigits(paise) + ' Paise';
  }

  return words + ' Only';
}

/**
 * Maps the bill screen "Tax System" label to the calculator supplyType (auto | intra | inter).
 */
function supplyTypeFromTaxSystem(taxSystem) {
  const t = String(taxSystem || '').toLowerCase();
  if (t.includes('inter')) return 'inter';
  if (t.includes('intra')) return 'intra';
  return 'auto';
}

module.exports = {
  GST_RATES,
  supplyTypeFromTaxSystem,
  STATE_GST_CODES,
  GSTIN_REGEX,
  validateGSTIN,
  resolveStateCode,
  getFinancialYear,
  formatInvoiceNumber,
  formatStoreInvoiceNumber,
  parseDocumentSeq,
  round2,
  calculateGstInvoice,
  numberToWordsINR
};
