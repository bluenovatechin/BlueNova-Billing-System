const express = require('express');
const cors = require('cors');
const compression = require('compression');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');

const storeRoutes = require('./routes/stores');
const customerRoutes = require('./routes/customers');
const productRoutes = require('./routes/products');
const invoiceRoutes = require('./routes/invoices');
const ledgerMapRoutes = require('./routes/ledgerMap');
const caRoutes = require('./routes/ca');
const agentRoutes = require('./routes/agent');
const stockRegisterRoutes = require('./routes/stockRegister');
const purchaseRoutes = require('./routes/purchases');
const returnRoutes = require('./routes/returns');
const voucherRoutes = require('./routes/vouchers');
const reportRoutes = require('./routes/reports');
const tallyExportRoutes = require('./routes/tallyExport');
const systemRoutes = require('./routes/audit');
const supplierRoutes = require('./routes/suppliers');
const dataRoutes = require('./routes/data');
const accountRoutes = require('./routes/accounts');
const assetRoutes = require('./routes/assets');
const authRoutes = require('./routes/auth');
const teamRoutes = require('./routes/team');
const adminRoutes = require('./routes/admin');
const { attachActor } = require('./middleware/rbac');
const { addStream, broadcastChange, keyFor } = require('./events');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Render / Vercel sit in front: real client IP for sign-in limits

// Gzip/Brotli response compression for JSON & static assets
app.use(compression());

// Security headers & CSP (keeps inline styles, data/blob images for logos/QR/print, and local HTTP working)
app.use(helmet({
  frameguard: { action: 'deny' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null
    }
  }
}));

// Rate limiters (disabled during automated tests)
const isTest = process.env.NODE_ENV === 'test';
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 400,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: 'Too many requests, please slow down a moment.' }
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => isTest,
  message: { error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' }
});

// Strip MongoDB operator keys ($gt, $where, etc.) from incoming payloads
function stripMongoOps(obj) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const item of obj) stripMongoOps(item);
    return;
  }
  for (const key of Object.keys(obj)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete obj[key];
    } else {
      stripMongoOps(obj[key]);
    }
  }
}

// Allow Vercel / cross-origin frontend when CORS_ORIGIN is set (strict in production when configured)
const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.length === 0) return cb(null, true);
    if (allowedOrigins.includes(origin)) return cb(null, true);
    return cb(new Error('Not allowed by CORS'));
  },
  allowedHeaders: ['Content-Type', 'Authorization', 'x-user-role', 'x-user-name', 'x-session'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  exposedHeaders: ['Content-Disposition', 'X-Auth-Token']
}));

// Tight default JSON limit (2 MB); larger only where images, imports, or full backups are uploaded
app.use('/api/system/backup/restore', express.json({ limit: '300mb' }));
app.use('/api/stores', express.json({ limit: '20mb' }));
app.use('/api/data', express.json({ limit: '20mb' }));
app.use(express.json({ limit: '2mb' }));

app.use((req, res, next) => {
  stripMongoOps(req.body);
  stripMongoOps(req.query);
  stripMongoOps(req.params);
  next();
});

app.use('/api', apiLimiter);
app.use('/api/auth', authLimiter);
app.use('/api/accounts/pin', authLimiter);

// The Tally agent authenticates with its own token; it doesn't need a user role.
app.use('/api/agent', agentRoutes);

// Store images for <img> tags (no session header possible there)
app.use('/api/assets', assetRoutes);

app.use('/api', attachActor);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'BlueNova Billing Server' });
});

// Live SSE stream for multi-counter / multi-tab real-time updates
app.get('/api/events', (req, res) => {
  if (!req.actor) return res.status(401).json({ error: 'Authentication required' });
  addStream(req, res);
});

// Broadcast store changes to connected counters on any successful write
app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.path.startsWith('/auth') && !req.path.startsWith('/agent')) {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400 && req.actor) {
        broadcastChange(keyFor(req), { type: 'store:changed', path: req.path, ts: Date.now() });
      }
    });
  }
  next();
});

app.use('/api/auth', authRoutes);
app.use('/api/team', teamRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/stores', storeRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/products', productRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/ledger-map', ledgerMapRoutes);
app.use('/api/ca', caRoutes);
app.use('/api/stock-register', stockRegisterRoutes);
app.use('/api/purchases', purchaseRoutes);
app.use('/api/returns', returnRoutes);
app.use('/api/vouchers', voucherRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/tally-export', tallyExportRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/data', dataRoutes);
app.use('/api/accounts', accountRoutes);

// Unknown API path -> JSON 404 (never the HTML page)
app.use('/api', (req, res) => {
  res.status(404).json({ error: `Unknown API route: ${req.method} ${req.originalUrl}` });
});

// Serve the built React app (long-cache hashed /assets, never cache index.html)
const clientDist = path.join(__dirname, '../client/dist');
app.use('/assets', express.static(path.join(clientDist, 'assets'), { maxAge: '1y', immutable: true }));
app.use(express.static(clientDist, { maxAge: 0 }));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  const index = path.join(clientDist, 'index.html');
  if (!fs.existsSync(index)) {
    return res.status(503).send('The app screens are not built yet. Run "npm run setup" (or "npm run build:client") in the BlueNova folder.');
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(index);
});

// Generic error handler (mask internal 500 details in production)
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The data sent is too large' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request' });
  }
  console.error('Server Error:', err);
  const status = err.status || 500;
  const msg = status >= 500 && process.env.NODE_ENV === 'production' ? 'Internal Server Error' : (err.message || 'Internal Server Error');
  res.status(status).json({ error: msg });
});

module.exports = app;
