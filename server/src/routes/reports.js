const express = require('express');
const { stringify } = require('csv-stringify/sync');
const { pool } = require('../db/pool');
const { wrap } = require('./http');
const { parseFlexibleDate, addDays } = require('../lib/dates');
const { csvSafe, safeFilename, customerDisplayName } = require('../lib/validate');
const { effectiveEstimateStatus } = require('../lib/calc');

const router = express.Router();

function range(req, todayIso) {
  const from = parseFlexibleDate(req.query.from) || `${todayIso.slice(0, 4)}-01-01`;
  const to = parseFlexibleDate(req.query.to) || todayIso;
  return from <= to ? { from, to } : { from: to, to: from };
}

async function reportData(from, to, todayIso) {
  const [invoices, payments, customers, services, estimates, tax, openInvoices] = await Promise.all([
    pool.query(`SELECT COALESCE(SUM(total_cents),0)::int AS invoiced, COUNT(*)::int AS count FROM invoices WHERE status NOT IN ('draft','void') AND invoice_date BETWEEN $1 AND $2`, [from, to]),
    pool.query(`SELECT COALESCE(SUM(p.amount_cents),0)::int AS collected FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.status <> 'void' AND p.paid_on BETWEEN $1 AND $2`, [from, to]),
    pool.query(
      `SELECT c.*, COALESCE(SUM(i.total_cents) FILTER (WHERE i.status NOT IN ('draft','void')),0)::int AS invoiced,
              COALESCE(SUM(i.amount_paid_cents) FILTER (WHERE i.status <> 'void'),0)::int AS collected
       FROM customers c JOIN invoices i ON i.customer_id = c.id
       WHERE i.invoice_date BETWEEN $1 AND $2
       GROUP BY c.id ORDER BY invoiced DESC`,
      [from, to],
    ),
    pool.query(
      `SELECT ii.name, COALESCE(SUM(ii.line_total_cents),0)::int AS invoiced
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
       WHERE i.status NOT IN ('draft','void') AND i.invoice_date BETWEEN $1 AND $2
       GROUP BY ii.name ORDER BY invoiced DESC`,
      [from, to],
    ),
    pool.query('SELECT status, expiration_date FROM estimates WHERE estimate_date BETWEEN $1 AND $2', [from, to]),
    pool.query(`SELECT COALESCE(SUM(tax_cents),0)::int AS tax FROM invoices WHERE status NOT IN ('draft','void') AND invoice_date BETWEEN $1 AND $2`, [from, to]),
    pool.query(`SELECT * FROM invoices WHERE status NOT IN ('draft','void','paid') AND balance_cents > 0 ORDER BY due_date NULLS LAST`),
  ]);
  const estimateRows = estimates.rows;
  const decided = estimateRows.filter((row) => ['sent', 'viewed', 'accepted', 'declined', 'converted'].includes(row.status) || effectiveEstimateStatus(row, todayIso) === 'expired');
  const won = estimateRows.filter((row) => ['accepted', 'converted'].includes(row.status)).length;
  const aging = { current: 0, d30: 0, d60: 0, d90: 0, d90plus: 0 };
  openInvoices.rows.forEach((invoice) => {
    if (!invoice.due_date || invoice.due_date >= todayIso) aging.current += invoice.balance_cents;
    else if (invoice.due_date >= addDays(todayIso, -30, 'UTC')) aging.d30 += invoice.balance_cents;
    else if (invoice.due_date >= addDays(todayIso, -60, 'UTC')) aging.d60 += invoice.balance_cents;
    else if (invoice.due_date >= addDays(todayIso, -90, 'UTC')) aging.d90 += invoice.balance_cents;
    else aging.d90plus += invoice.balance_cents;
  });
  return {
    invoiced: invoices.rows[0],
    collected: payments.rows[0].collected,
    customers: customers.rows,
    services: services.rows,
    conversion: decided.length ? Math.round((won / decided.length) * 1000) / 10 : null,
    sentEstimates: decided.length,
    wonEstimates: won,
    tax: tax.rows[0].tax,
    aging,
    openInvoices: openInvoices.rows,
  };
}

function sendCsv(res, filename, columns, rows) {
  const body = stringify(rows.map((row) => {
    const copy = {};
    columns.forEach((column) => { copy[column] = csvSafe(row[column]); });
    return copy;
  }), { header: true, columns });
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${safeFilename(filename)}"`);
  res.set('Cache-Control', 'no-store');
  res.send(body);
}

router.get('/', wrap(async (req, res) => {
  const { from, to } = range(req, res.locals.today);
  const data = await reportData(from, to, res.locals.today);
  res.locals.nav = 'reports';
  res.render('reports', { title: 'Reports', from, to, ...data });
}));

router.get('/export.csv', wrap(async (req, res) => {
  const { from, to } = range(req, res.locals.today);
  const report = req.query.report || 'invoices';
  if (report === 'payments') {
    const { rows } = await pool.query(
      `SELECT p.paid_on, p.amount_cents, p.method, p.reference, i.number AS invoice_number
       FROM payments p JOIN invoices i ON i.id = p.invoice_id
       WHERE i.status <> 'void' AND p.paid_on BETWEEN $1 AND $2 ORDER BY p.paid_on, p.id`,
      [from, to],
    );
    return sendCsv(res, 'payments.csv', ['paid_on', 'amount_cents', 'method', 'reference', 'invoice_number'], rows);
  }
  if (report === 'customers') {
    const data = await reportData(from, to, res.locals.today);
    return sendCsv(res, 'sales-by-customer.csv', ['name', 'invoiced', 'collected'], data.customers.map((row) => ({
      name: customerDisplayName(row), invoiced: row.invoiced, collected: row.collected,
    })));
  }
  if (report === 'services') {
    const data = await reportData(from, to, res.locals.today);
    return sendCsv(res, 'sales-by-service.csv', ['name', 'invoiced'], data.services);
  }
  const { rows } = await pool.query(
    `SELECT number, invoice_date, due_date, status, total_cents, amount_paid_cents, balance_cents, tax_cents
     FROM invoices WHERE status NOT IN ('draft','void') AND invoice_date BETWEEN $1 AND $2 ORDER BY invoice_date, id`,
    [from, to],
  );
  return sendCsv(res, 'invoices.csv', ['number', 'invoice_date', 'due_date', 'status', 'total_cents', 'amount_paid_cents', 'balance_cents', 'tax_cents'], rows);
}));

module.exports = router;
