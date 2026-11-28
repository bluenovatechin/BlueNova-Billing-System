const express = require('express');
const cors = require('cors');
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

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Render / Vercel sit in front: real client IP for sign-in limits

// Basic security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
});

// Allow Vercel / cross-origin frontend when CORS_ORIGIN is set (or allow all in cloud deployment)
const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({
  origin: allowedOrigins.length > 0 ? allowedOrigins : true,
  allowedHeaders: ['Content-Type', 'Authorization', 'x-user-role', 'x-user-name', 'x-session'],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  exposedHeaders: ['Content-Disposition', 'X-Auth-Token']
}));

// Backup restore files can be large; every other request is limited to 20 MB.
app.use('/api/system/backup/restore', express.json({ limit: '300mb' }));
app.use(express.json({ limit: '20mb' }));

// The Tally agent authenticates with its own token; it doesn't need a user role.
app.use('/api/agent', agentRoutes);

// Store images for <img> tags (no session header possible there)
app.use('/api/assets', assetRoutes);

app.use('/api', attachActor);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'BlueNova Billing Server' });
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

// Serve the built React app
const clientDist = path.join(__dirname, '../client/dist');
app.use(express.static(clientDist));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  const index = path.join(clientDist, 'index.html');
  if (!fs.existsSync(index)) {
    return res.status(503).send('The app screens are not built yet. Run "npm run setup" (or "npm run build:client") in the BlueNova folder.');
  }
  res.sendFile(index);
});

// Generic error handler
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The data sent is too large' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request' });
  }
  console.error('Server Error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
});

module.exports = app;
