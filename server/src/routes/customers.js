const express = require('express');
const { pool } = require('../db/pool');
const { wrap, redirectWith, pageNumber } = require('./http');
const { HttpError } = require('../lib/httpError');
const { clip, optionalEmail, likePattern, customerDisplayName } = require('../lib/validate');
const { audit, actorFrom } = require('../lib/docs');

const router = express.Router();

function customerFrom(body) {
  const customer = {
    firstName: clip(body.first_name, 80, 'First name'),
    lastName: clip(body.last_name, 80, 'Last name'),
    company: clip(body.company_name, 160, 'Company'),
    email: optionalEmail(body.email),
    phone: clip(body.phone, 40, 'Phone'),
    line1: clip(body.billing_line1, 160, 'Billing address'),
    line2: clip(body.billing_line2, 160, 'Billing address'),
    city: clip(body.billing_city, 80, 'City'),
    state: clip(body.billing_state, 40, 'State'),
    postal: clip(body.billing_postal, 20, 'Postal code'),
    country: clip(body.billing_country, 2, 'Country') || 'US',
    notes: clip(body.notes, 10000, 'Notes'),
  };
  if (!customer.firstName && !customer.lastName && !customer.company) {
    throw new HttpError(400, 'Enter a name or company.');
  }
  return customer;
}

async function outstanding(customerId) {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(balance_cents), 0)::int AS balance
     FROM invoices WHERE customer_id = $1 AND status NOT IN ('draft', 'void')`,
    [customerId],
  );
  return rows[0].balance;
}

router.get('/', wrap(async (req, res) => {
  const q = clip(req.query.q || '', 80, 'Search');
  const showArchived = req.query.archived === '1';
  const page = pageNumber(req.query.page);
  const { rows } = await pool.query(
    `SELECT c.*, COALESCE(b.outstanding, 0)::int AS outstanding_cents
     FROM customers c
     LEFT JOIN (
       SELECT customer_id, SUM(balance_cents) AS outstanding
       FROM invoices WHERE status NOT IN ('draft', 'void') GROUP BY customer_id
     ) b ON b.customer_id = c.id
     WHERE ($1::boolean OR c.archived_at IS NULL)
       AND (c.first_name ILIKE $2 ESCAPE '\\' OR c.last_name ILIKE $2 ESCAPE '\\'
         OR c.company_name ILIKE $2 ESCAPE '\\' OR c.email ILIKE $2 ESCAPE '\\' OR c.phone ILIKE $2 ESCAPE '\\')
     ORDER BY c.archived_at NULLS FIRST, c.company_name, c.last_name, c.first_name
     LIMIT 26 OFFSET $3`,
    [showArchived, q ? likePattern(q) : '%', (page - 1) * 25],
  );
  res.locals.nav = 'customers';
  res.render('customers/list', {
    title: 'Customers',
    rows: rows.slice(0, 25),
    hasNext: rows.length > 25,
    page,
    q,
    showArchived,
  });
}));

router.get('/new', (req, res) => {
  res.locals.nav = 'customers';
  res.render('customers/form', { title: 'New customer', customer: {}, error: '' });
});

router.post('/', wrap(async (req, res) => {
  try {
    const customer = customerFrom(req.body);
    const { rows } = await pool.query(
      `INSERT INTO customers (
        first_name, last_name, company_name, email, phone, billing_line1, billing_line2, billing_city,
        billing_state, billing_postal, billing_country, notes
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [
        customer.firstName, customer.lastName, customer.company, customer.email, customer.phone,
        customer.line1, customer.line2, customer.city, customer.state, customer.postal, customer.country, customer.notes,
      ],
    );
    await audit(pool, { ...actorFrom(req), action: 'customer.create', entityType: 'customer', entityId: rows[0].id });
    redirectWith(req, res, `/admin/customers/${rows[0].id}`, 'Customer saved.');
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    res.locals.nav = 'customers';
    res.status(400).render('customers/form', { title: 'New customer', customer: req.body, error: error.message });
  }
}));

router.get('/:id/job-sites', wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ jobSites: [], estimates: [], invoices: [] });
  const [sites, estimates, invoices] = await Promise.all([
    pool.query('SELECT id, label, line1, city FROM job_sites WHERE customer_id = $1 AND archived_at IS NULL ORDER BY id', [req.params.id]),
    pool.query('SELECT id, number, project_name FROM estimates WHERE customer_id = $1 ORDER BY id DESC LIMIT 100', [req.params.id]),
    pool.query('SELECT id, number, project_name FROM invoices WHERE customer_id = $1 ORDER BY id DESC LIMIT 100', [req.params.id]),
  ]);
  res.json({ jobSites: sites.rows, estimates: estimates.rows, invoices: invoices.rows });
}));

router.get('/:id', wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(404).render('error', { title: 'Not found', message: 'Customer not found.', status: 404 });
  const { rows } = await pool.query('SELECT * FROM customers WHERE id = $1', [req.params.id]);
  if (!rows[0]) return res.status(404).render('error', { title: 'Not found', message: 'Customer not found.', status: 404 });
  const [sites, estimates, invoices, payments] = await Promise.all([
    pool.query('SELECT * FROM job_sites WHERE customer_id = $1 AND archived_at IS NULL ORDER BY id', [req.params.id]),
    pool.query('SELECT id, number, status, total_cents, estimate_date, project_name, expiration_date FROM estimates WHERE customer_id = $1 ORDER BY estimate_date DESC, id DESC', [req.params.id]),
    pool.query('SELECT id, number, status, total_cents, balance_cents, invoice_date, due_date, project_name FROM invoices WHERE customer_id = $1 ORDER BY invoice_date DESC, id DESC', [req.params.id]),
    pool.query(
      `SELECT p.*, i.number FROM payments p JOIN invoices i ON i.id = p.invoice_id
       WHERE i.customer_id = $1 ORDER BY p.paid_on DESC, p.id DESC LIMIT 50`,
      [req.params.id],
    ),
  ]);
  res.locals.nav = 'customers';
  res.render('customers/show', {
    title: customerDisplayName(rows[0]),
    customer: rows[0],
    sites: sites.rows,
    estimates: estimates.rows,
    invoices: invoices.rows,
    payments: payments.rows,
    outstanding: await outstanding(req.params.id),
  });
}));

router.get('/:id/edit', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM customers WHERE id = $1', [req.params.id]);
  if (!rows[0]) return res.status(404).render('error', { title: 'Not found', message: 'Customer not found.', status: 404 });
  res.locals.nav = 'customers';
  res.render('customers/form', { title: 'Edit customer', customer: rows[0], error: '' });
}));

router.post('/:id', wrap(async (req, res) => {
  try {
    const customer = customerFrom(req.body);
    const result = await pool.query(
      `UPDATE customers SET first_name=$1, last_name=$2, company_name=$3, email=$4, phone=$5, billing_line1=$6,
        billing_line2=$7, billing_city=$8, billing_state=$9, billing_postal=$10, billing_country=$11, notes=$12, updated_at=now()
       WHERE id = $13 RETURNING id`,
      [
        customer.firstName, customer.lastName, customer.company, customer.email, customer.phone, customer.line1,
        customer.line2, customer.city, customer.state, customer.postal, customer.country, customer.notes, req.params.id,
      ],
    );
    if (!result.rowCount) return res.status(404).render('error', { title: 'Not found', message: 'Customer not found.', status: 404 });
    await audit(pool, { ...actorFrom(req), action: 'customer.update', entityType: 'customer', entityId: Number(req.params.id) });
    redirectWith(req, res, `/admin/customers/${req.params.id}`, 'Customer updated. Sent documents keep their original customer details.');
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    res.locals.nav = 'customers';
    res.status(400).render('customers/form', { title: 'Edit customer', customer: { ...req.body, id: req.params.id }, error: error.message });
  }
}));

router.post('/:id/archive', wrap(async (req, res) => {
  await pool.query('UPDATE customers SET archived_at = COALESCE(archived_at, now()), updated_at = now() WHERE id = $1', [req.params.id]);
  await audit(pool, { ...actorFrom(req), action: 'customer.archive', entityType: 'customer', entityId: Number(req.params.id) });
  redirectWith(req, res, '/admin/customers', 'Customer archived.');
}));

router.post('/:id/restore', wrap(async (req, res) => {
  await pool.query('UPDATE customers SET archived_at = NULL, updated_at = now() WHERE id = $1', [req.params.id]);
  redirectWith(req, res, `/admin/customers/${req.params.id}`, 'Customer restored.');
}));

router.post('/:id/job-sites', wrap(async (req, res) => {
  const line1 = clip(req.body.line1, 160, 'Job site address');
  if (!line1) throw new HttpError(400, 'Enter the job site address.');
  await pool.query(
    `INSERT INTO job_sites (customer_id, label, line1, line2, city, state, postal_code, country, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      req.params.id,
      clip(req.body.label, 80, 'Label'),
      line1,
      clip(req.body.line2, 160, 'Address'),
      clip(req.body.city, 80, 'City'),
      clip(req.body.state, 40, 'State'),
      clip(req.body.postal_code, 20, 'Postal code'),
      clip(req.body.country, 2, 'Country') || 'US',
      clip(req.body.notes, 2000, 'Notes'),
    ],
  );
  redirectWith(req, res, `/admin/customers/${req.params.id}`, 'Job site added.');
}));

router.post('/:id/job-sites/:siteId/archive', wrap(async (req, res) => {
  await pool.query(
    'UPDATE job_sites SET archived_at = now(), updated_at = now() WHERE id = $1 AND customer_id = $2',
    [req.params.siteId, req.params.id],
  );
  redirectWith(req, res, `/admin/customers/${req.params.id}`, 'Job site archived. Existing documents keep the saved address.');
}));

module.exports = router;
