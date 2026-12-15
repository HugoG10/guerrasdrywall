const path = require('path');
const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const { pool } = require('./db/pool');
const { migrate } = require('./db/migrate');
const { ensureCsrf, verifyCsrf } = require('./middleware/csrf');
const { HttpError } = require('./lib/httpError');
const { getSettings } = require('./lib/docs');
const { DateTime } = require('luxon');
const { today } = require('./lib/dates');
const {
  formatMoney, formatQty, UNIT_LABELS, ESTIMATE_LABELS, INVOICE_LABELS, METHOD_LABELS, BILLING_LABELS, UNITS,
} = require('./lib/calc');
const { customerDisplayName, addressLines } = require('./lib/validate');
const { formatDate } = require('./lib/dates');
const authRouter = require('./routes/auth');
const customersRouter = require('./routes/customers');
const servicesRouter = require('./routes/services');
const { documentRouter } = require('./routes/documents');
const paymentsRouter = require('./routes/payments');
const dashboardRouter = require('./routes/dashboard');
const reportsRouter = require('./routes/reports');
const settingsRouter = require('./routes/settings');
const importRouter = require('./routes/importExport');
const publicRouter = require('./routes/publicDocs');

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.locals.formatMoney = formatMoney;
app.locals.formatQty = formatQty;
app.locals.formatDate = formatDate;
app.locals.unitLabel = (unit) => UNIT_LABELS[unit] || unit;
app.locals.estimateLabel = (status) => ESTIMATE_LABELS[status] || status;
app.locals.invoiceLabel = (status) => INVOICE_LABELS[status] || status;
app.locals.methodLabel = (method) => METHOD_LABELS[method] || method;
app.locals.billingLabel = (type) => BILLING_LABELS[type] || type;
app.locals.customerName = customerDisplayName;
app.locals.addressLines = addressLines;
app.locals.formatWhen = (value, zone) => {
  if (!value) return '';
  const parsed = value instanceof Date ? DateTime.fromJSDate(value) : DateTime.fromISO(String(value));
  if (!parsed.isValid) return '';
  return parsed.setZone(zone || 'America/Los_Angeles').toFormat('LLL d, yyyy, h:mm a');
};
app.locals.units = UNITS;
app.locals.unitLabels = UNIT_LABELS;

app.use(helmet({
  contentSecurityPolicy: false,
  referrerPolicy: { policy: 'no-referrer' },
}));
app.use((req, res, next) => {
  const admin = req.path.startsWith('/admin') || req.path.startsWith('/d');
  const policy = admin
    ? "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'"
    : "default-src 'self'; style-src 'self' https://fonts.googleapis.com https://cdn.jsdelivr.net; font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net; img-src 'self' data:; script-src 'self' https://cdn.jsdelivr.net; frame-ancestors 'none'; base-uri 'self'";
  res.set('Content-Security-Policy', policy);
  next();
});
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(session({
  store: new pgSession({ pool, createTableIfMissing: true }),
  name: 'gdi.sid',
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
}));
app.use((req, res, next) => {
  res.locals.toast = req.session.toast || null;
  if (req.session.toast) delete req.session.toast;
  next();
});
app.use(ensureCsrf);
app.use(verifyCsrf);
app.use(['/admin', '/d'], (req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
app.use('/admin/login', loginLimit);
app.use('/admin/setup', loginLimit);
app.use('/d', publicRouter);
app.use('/admin', authRouter);

async function requireUser(req, res, next) {
  if (!req.session.userId) return res.redirect('/admin/login');
  try {
    const { rows } = await pool.query('SELECT id, email, name, role FROM users WHERE id = $1', [req.session.userId]);
    if (!rows[0]) return req.session.destroy(() => res.redirect('/admin/login'));
    req.user = rows[0];
    res.locals.currentUser = rows[0];
    res.locals.settings = await getSettings();
    res.locals.today = today(res.locals.settings.timezone);
    return next();
  } catch (error) {
    return next(error);
  }
}

app.use('/admin', requireUser);
app.use('/admin-assets', express.static(path.join(__dirname, '../public')));
app.use('/admin', dashboardRouter);
app.use('/admin/customers', customersRouter);
app.use('/admin/services', servicesRouter);
app.use('/admin/estimates', documentRouter('estimate'));
app.use('/admin/invoices', documentRouter('invoice'));
app.use('/admin/payments', paymentsRouter);
app.use('/admin/reports', reportsRouter);
app.use('/admin/settings', settingsRouter);
app.use('/admin/import', importRouter);

app.use('/styles', express.static(path.join(config.repoRoot, 'styles')));
app.use('/js', express.static(path.join(config.repoRoot, 'js')));
app.use('/images', express.static(path.join(config.repoRoot, 'images')));
app.use('/Video', express.static(path.join(config.repoRoot, 'Video')));
app.get('/', (req, res) => res.sendFile(path.join(config.repoRoot, 'index.html')));
['index.html', 'about.html', 'contact.html', 'projects.html', 'robots.txt', 'sitemap.xml'].forEach((file) => {
  app.get(`/${file}`, (req, res) => res.sendFile(path.join(config.repoRoot, file)));
});

app.use((req, res) => {
  if (req.path.startsWith('/admin')) {
    return res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.', status: 404 });
  }
  return res.status(404).type('text').send('Not found');
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error instanceof HttpError ? error.status : 500;
  const message = error instanceof HttpError
    ? error.message
    : (error.code === '23505' ? 'That record already exists. Check the document number in Settings.' : (config.isProd ? 'Something went wrong.' : error.message));
  if (status === 500) console.error(error);
  if (req.path.startsWith('/admin') || req.path.startsWith('/d')) {
    return res.status(status).render('error', { title: 'Something went wrong', message, status });
  }
  return res.status(status).type('text').send(message);
});

async function start() {
  await migrate();
  app.listen(config.port, () => {
    console.log(`Guerras Drywall app listening on ${config.appBaseUrl}`);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { app, start };
