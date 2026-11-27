const mongoose = require('mongoose');

// Accounting Note: Tally Ledger Mapping defines the exact account ledger names
// configured in the CA's Tally chart of accounts.
// Defaults follow standard Indian accounting practice:
// Sales -> "Sales Accounts", CGST/SGST/IGST -> "Duties & Taxes", Round Off -> "Indirect Expenses"
const tallyLedgerMapSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, unique: true, index: true },
  salesLedgers: {
    type: Map,
    of: String,
    default: {
      "0": "Sales @0%",
      "5": "Sales @5%",
      "12": "Sales @12%",
      "18": "Sales @18%",
      "28": "Sales @28%",
      "40": "Sales @40%"
    }
  },
  cgstLedger: { type: String, default: "CGST", trim: true },
  sgstLedger: { type: String, default: "SGST", trim: true },
  igstLedger: { type: String, default: "IGST", trim: true },
  perRateTaxLedgers: {
    type: Map,
    of: String,
    default: {}
  },
  roundOffLedger: { type: String, default: "Round Off", trim: true },
  discountLedger: { type: String, default: "Discount Allowed", trim: true },
  cashLedger: { type: String, default: "Cash", trim: true }, // Party ledger for fully-paid walk-in cash sales
  bankLedger: { type: String, default: "Bank Account", trim: true }, // UPI / card / bank receipts & payments
  purchaseLedger: { type: String, default: "Purchase Account", trim: true },
  salesReturnLedger: { type: String, default: "Sales Return", trim: true },
  purchaseReturnLedger: { type: String, default: "Purchase Return", trim: true }
}, { timestamps: true });

module.exports = mongoose.model('TallyLedgerMap', tallyLedgerMapSchema);
