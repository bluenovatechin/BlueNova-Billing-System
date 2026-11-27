// Store images for <img> tags (logo, signature, stamp). Public on purpose: an <img> cannot send the
// session header, and these images are printed on every bill anyway.
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const { StoreAsset } = require('../models');
const { handle } = require('../utils/http');

router.get('/:storeId/:kind', handle(async (req, res) => {
  const { storeId, kind } = req.params;
  if (!mongoose.isValidObjectId(storeId) || !['logo', 'signature', 'stamp'].includes(kind)) return res.status(404).end();
  const a = await StoreAsset.findOne({ storeId, kind });
  if (!a) return res.status(404).end();
  res.setHeader('Content-Type', a.mime);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // the URL carries ?v=<time of upload>
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(Buffer.from(a.base64, 'base64'));
}));

module.exports = router;
