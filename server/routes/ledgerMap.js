const express = require('express');
const router = express.Router();
const { TallyLedgerMap } = require('../models');
const { requireRole } = require('../middleware/rbac');
const { handle, pick } = require('../utils/http');

const FIELDS = [
  'cgstLedger', 'sgstLedger', 'igstLedger', 'roundOffLedger', 'discountLedger', 'cashLedger',
  'bankLedger', 'purchaseLedger', 'salesReturnLedger', 'purchaseReturnLedger'
];
// may be cleared (blank = use the main ledger)
const OPTIONAL = ['inputCgstLedger', 'inputSgstLedger', 'inputIgstLedger', 'upiLedger', 'cardLedger', 'chequeLedger'];

async function getOrCreate(storeId) {
  let map = await TallyLedgerMap.findOne({ storeId });
  if (!map) map = await TallyLedgerMap.create({ storeId });
  return map;
}

// GET ledger map for a store
router.get('/:storeId', handle(async (req, res) => {
  res.json(await getOrCreate(req.params.storeId));
}));

// UPDATE ledger map for a store (Owner / CA)
router.put('/:storeId', requireRole('owner', 'ca'), handle(async (req, res) => {
  const map = await getOrCreate(req.params.storeId);
  const d = pick(req.body, FIELDS);
  for (const [k, v] of Object.entries(d)) {
    const name = String(v || '').trim();
    if (name) map[k] = name; // blank keeps the existing ledger name
  }
  if (req.body.salesLedgers && typeof req.body.salesLedgers === 'object') {
    for (const [rate, name] of Object.entries(req.body.salesLedgers)) {
      if (String(name || '').trim()) map.salesLedgers.set(String(rate), String(name).trim());
    }
  }
  for (const k of OPTIONAL) {
    if (req.body[k] !== undefined) map[k] = String(req.body[k] || '').trim().slice(0, 120);
  }
  if (req.body.purchaseLedgers && typeof req.body.purchaseLedgers === 'object') {
    for (const [rate, name] of Object.entries(req.body.purchaseLedgers)) {
      const v = String(name || '').trim();
      if (v) map.purchaseLedgers.set(String(rate), v); else map.purchaseLedgers.delete(String(rate));
    }
  }
  if (req.body.perRateTaxLedgers && typeof req.body.perRateTaxLedgers === 'object') {
    map.perRateTaxLedgers = req.body.perRateTaxLedgers;
  }
  await map.save();
  res.json(map);
}));

module.exports = router;
