// Store images (logo, signature, stamp).
// The logo is public (it appears on shared bills and the app header).
// Signature and stamp are PRIVATE: only a signed-in member of that business gets them
// (the browser fetches them with the sign-in token), so nobody can copy them from a link to forge a bill.
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const { StoreAsset } = require('../models');
const { handle } = require('../utils/http');
const { authenticate } = require('../services/authService');
const { unscoped } = require('../tenant');

router.get('/:storeId/:kind', handle(async (req, res) => {
  const { storeId, kind } = req.params;
  if (!mongoose.isValidObjectId(storeId) || !['logo', 'signature', 'stamp'].includes(kind)) return res.status(404).end();
  const privateKind = kind !== 'logo';
  if (privateKind) {
    const auth = await authenticate(req.headers.authorization);
    if (!auth || !auth.storeIds.map(String).includes(String(storeId))) return res.status(404).end();
  }
  const a = await unscoped(() => StoreAsset.findOne({ storeId, kind }));
  if (!a) return res.status(404).end();
  res.setHeader('Content-Type', a.mime);
  // the URL carries ?v=<time of upload>, so it can be cached; private images only in this browser
  res.setHeader('Cache-Control', privateKind ? 'private, max-age=86400' : 'public, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(Buffer.from(a.base64, 'base64'));
}));

module.exports = router;
