const express = require('express');
const { pool } = require('../db/pool');
const { wrap, redirectWith, pageNumber } = require('./http');
const { clip } = require('../lib/validate');
const { dollarsToCents, PAYMENT_METHODS } = require('../lib/calc');
const { recordPayment } = require('../lib/docs');
const { actorFrom } = require('../lib/docs');

const router = express.Router();

router.get('/', wrap(async (req, res) => {
  const page = pageNumber(req.query.page);
  const { rows } = await pool.query(
    `SELECT p.*, i.number, i.id AS invoice_id, c.first_name, c.last_name, c.company_name
     FROM payments p
     JOIN invoices i ON i.id = p.invoice_id
     JOIN customers c ON c.id = i.customer_id
     WHERE i.status <> 'void'
     ORDER BY p.paid_on DESC, p.id DESC
     LIMIT 26 OFFSET $1`,
    [(page - 1) * 25],
  );
  res.locals.nav = 'payments';
  res.render('payments/list', { title: 'Payments', rows: rows.slice(0, 25), hasNext: rows.length > 25, page });
}));

router.get('/new', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT i.id, i.number, i.balance_cents, c.company_name, c.first_name, c.last_name
     FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.status NOT IN ('draft','void','paid') AND i.balance_cents > 0
     ORDER BY i.due_date NULLS LAST, i.id DESC`,
  );
  res.locals.nav = 'payments';
  res.render('payments/form', { title: 'Record payment', invoices: rows, methods: PAYMENT_METHODS, error: '', form: { invoice_id: req.query.invoice || '', paid_on: res.locals.today } });
}));

router.post('/', wrap(async (req, res, next) => {
  try {
    let amount = dollarsToCents(req.body.amount);
    if (req.body.entry_type === 'refund') amount = -Math.abs(amount);
    await recordPayment({
      invoiceId: Number(req.body.invoice_id),
      amountCents: amount,
      method: req.body.method,
      reference: req.body.reference,
      notes: req.body.notes,
      paidOn: req.body.paid_on,
      actor: actorFrom(req),
    });
    redirectWith(req, res, `/admin/invoices/${req.body.invoice_id}`, 'Payment recorded.');
  } catch (error) {
    if (!error.status) return next(error);
    const { rows } = await pool.query(
      `SELECT i.id, i.number, i.balance_cents, c.company_name, c.first_name, c.last_name
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       WHERE i.status NOT IN ('draft','void','paid') AND i.balance_cents > 0
       ORDER BY i.id DESC`,
    );
    res.locals.nav = 'payments';
    res.status(error.status).render('payments/form', { title: 'Record payment', invoices: rows, methods: PAYMENT_METHODS, error: error.message, form: req.body });
  }
}));

module.exports = router;
