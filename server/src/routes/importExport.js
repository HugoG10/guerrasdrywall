const fs = require('fs');
const express = require('express');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');
const { pool, withTx } = require('../db/pool');
const { wrap, redirectWith } = require('./http');
const { HttpError } = require('../lib/httpError');
const { csvSafe, safeFilename, newToken, snapshotFrom } = require('../lib/validate');
const { planCustomerImport, planInvoiceImport, planPaymentImport } = require('../lib/importPlan');
const { normalizeMethod } = require('../lib/calc');
const { getSettings, audit, actorFrom, unlinkUpload } = require('../lib/docs');
const { csvUpload } = require('../middleware/upload');
const { verifyMultipartCsrf } = require('../middleware/csrf');
const { today } = require('../lib/dates');

const router = express.Router();
const TYPES = ['customers', 'invoices', 'payments'];

function readCsv(file) {
  const records = parse(fs.readFileSync(file), {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count: true,
  });
  if (records.length > 5000) throw new HttpError(400, 'CSV files are limited to 5,000 rows.');
  return records;
}

function mappingFrom(body) {
  const mapping = {};
  Object.entries(body).forEach(([key, value]) => {
    if (key.startsWith('map_') && value) mapping[key.slice(4)] = String(value);
  });
  return mapping;
}

router.get('/', (req, res) => {
  res.locals.nav = 'import';
  res.render('import', { title: 'Import and export', step: 'upload', error: '' });
});

router.post('/upload', csvUpload, verifyMultipartCsrf, wrap(async (req, res) => {
  if (!TYPES.includes(req.body.type)) throw new HttpError(400, 'Choose what you are importing.');
  if (!req.file) throw new HttpError(400, 'Choose a CSV file.');
  if (req.session.importJob && req.session.importJob.file) unlinkUpload(require('path').basename(req.session.importJob.file));
  const records = readCsv(req.file.path);
  const headers = records[0] ? Object.keys(records[0]) : [];
  req.session.importJob = { file: req.file.filename, type: req.body.type, headers, userId: req.user.id };
  req.session.save(() => res.redirect('/admin/import/map'));
}));

router.get('/map', (req, res) => {
  const job = req.session.importJob;
  if (!job || job.userId !== req.user.id) return res.redirect('/admin/import');
  res.locals.nav = 'import';
  res.render('import', { title: 'Match columns', step: 'map', job, error: '' });
});

router.post('/preview', wrap(async (req, res) => {
  const job = req.session.importJob;
  if (!job || job.userId !== req.user.id) return res.redirect('/admin/import');
  const mapping = mappingFrom(req.body);
  req.session.importMapping = mapping;
  const records = readCsv(require('path').join(require('../config').uploadsDir, job.file));
  const plan = await buildPlan(job.type, records, mapping);
  req.session.save(() => {
    res.locals.nav = 'import';
    res.render('import', { title: 'Preview import', step: 'preview', job, plan, error: plan.errors.length ? 'Fix the errors below before importing.' : '' });
  });
}));

router.post('/commit', wrap(async (req, res) => {
  const job = req.session.importJob;
  const mapping = req.session.importMapping;
  if (!job || !mapping || job.userId !== req.user.id) return res.redirect('/admin/import');
  const records = readCsv(require('path').join(require('../config').uploadsDir, job.file));
  const plan = await buildPlan(job.type, records, mapping);
  if (plan.errors.length) throw new HttpError(400, 'The file still has errors. Preview it again.');
  await withTx(async (client) => {
    if (job.type === 'customers') {
      for (const row of plan.creates) {
        await client.query(
          `INSERT INTO customers (first_name, last_name, company_name, email, phone, billing_line1, billing_city, billing_state, billing_postal, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [row.firstName, row.lastName, row.company, row.email, row.phone, row.billingLine1, row.billingCity, row.billingState, row.billingPostal, row.notes || 'Imported from CSV'],
        );
      }
    }
    if (job.type === 'invoices') {
      const settings = await getSettings(client);
      const numbers = [];
      for (const row of plan.creates) {
        let customerId = row.customerId;
        if (!customerId) {
          const parts = row.customerName.split(/\s+/);
          const inserted = await client.query(
            `INSERT INTO customers (first_name, last_name, company_name, notes) VALUES ($1,$2,$3,$4) RETURNING *`,
            [parts.length > 1 ? parts[0] : '', parts.length > 1 ? parts.slice(1).join(' ') : '', parts.length === 1 ? parts[0] : '', 'Created during CSV import'],
          );
          customerId = inserted.rows[0].id;
          row.customer = inserted.rows[0];
        } else {
          row.customer = (await client.query('SELECT * FROM customers WHERE id = $1', [customerId])).rows[0];
        }
        const status = row.status === 'void' ? 'void' : (row.status === 'draft' ? 'draft' : 'sent');
        const balance = status === 'void' ? 0 : row.totalCents - row.amountPaidCents;
        const invoice = await client.query(
          `INSERT INTO invoices (
            number, customer_id, project_name, description, invoice_date, due_date, customer_notes, internal_notes,
            terms, payment_instructions, total_cents, subtotal_cents, balance_cents, amount_paid_cents, currency,
            status, public_token, customer_snapshot, created_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12,$13,$14,$15,$16,$17::jsonb,$18) RETURNING id`,
          [
            row.number, customerId, row.projectName, 'Imported from CSV', row.invoiceDate, row.dueDate, row.notes,
            'Imported from CSV. Line items were not in the source file.', settings.default_terms, settings.payment_instructions,
            row.totalCents, balance, row.amountPaidCents, settings.currency, status, newToken(),
            JSON.stringify(snapshotFrom(row.customer, null)), req.user.id,
          ],
        );
        await client.query(
          `INSERT INTO invoice_items (invoice_id, sort_order, name, description, quantity, unit, unit_price_cents, line_total_cents, taxable)
           VALUES ($1,0,'Imported from Wave','Historical invoice total imported from CSV.',1,'flat',$2,$2,false)`,
          [invoice.rows[0].id, row.totalCents],
        );
        if (row.amountPaidCents > 0 && status !== 'void' && status !== 'draft') {
          await client.query(
            `INSERT INTO payments (invoice_id, amount_cents, method, reference, notes, paid_on, created_by)
             VALUES ($1,$2,'other','wave-import','Imported from CSV',$3,$4)`,
            [invoice.rows[0].id, row.amountPaidCents, row.invoiceDate, req.user.id],
          );
          const paidStatus = row.amountPaidCents === row.totalCents ? 'paid' : 'partially_paid';
          await client.query('UPDATE invoices SET status = $1, amount_paid_cents = $2 WHERE id = $3', [paidStatus, row.amountPaidCents, invoice.rows[0].id]);
        }
        numbers.push(row.number);
      }
      await bumpNumbers(client, 'invoice', numbers);
    }
    if (job.type === 'payments') {
      const touched = new Set();
      for (const row of plan.creates) {
        await client.query(
          `INSERT INTO payments (invoice_id, amount_cents, method, reference, notes, paid_on, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [row.invoiceId, row.amountCents, normalizeMethod(row.method), row.reference, row.notes || 'Imported from CSV', row.paidOn, req.user.id],
        );
        touched.add(row.invoiceId);
      }
      for (const invoiceId of touched) {
        const paid = await client.query('SELECT COALESCE(SUM(amount_cents),0)::int AS paid FROM payments WHERE invoice_id = $1', [invoiceId]);
        const invoice = await client.query('SELECT total_cents, viewed_at, sent_at FROM invoices WHERE id = $1', [invoiceId]);
        const amount = paid.rows[0].paid;
        const total = invoice.rows[0].total_cents;
        const status = amount === total ? 'paid' : (amount > 0 ? 'partially_paid' : (invoice.rows[0].viewed_at ? 'viewed' : 'sent'));
        await client.query(
          'UPDATE invoices SET amount_paid_cents = $1, balance_cents = $2, status = $3, updated_at = now() WHERE id = $4',
          [amount, total - amount, status, invoiceId],
        );
      }
    }
    await audit(client, { ...actorFrom(req), action: 'import.commit', entityType: 'import', details: { type: job.type, created: plan.creates.length, skipped: plan.duplicates.length } });
  });
  unlinkUpload(job.file);
  delete req.session.importJob;
  delete req.session.importMapping;
  redirectWith(req, res, '/admin/import', `Imported ${plan.creates.length} rows. Skipped ${plan.duplicates.length} duplicates.`);
}));

async function buildPlan(type, records, mapping) {
  if (type === 'customers') {
    const existing = await pool.query(`SELECT email FROM customers WHERE email <> ''`);
    return planCustomerImport(records, mapping, existing.rows.map((row) => row.email));
  }
  if (type === 'invoices') {
    const [numbers, customers] = await Promise.all([
      pool.query('SELECT number FROM invoices'),
      pool.query(`SELECT id, email FROM customers WHERE email <> ''`),
    ]);
    const byEmail = new Map(customers.rows.map((row) => [row.email.toLowerCase(), row]));
    return planInvoiceImport(records, mapping, numbers.rows.map((row) => row.number), byEmail);
  }
  const invoices = await pool.query(`SELECT i.id, i.number, i.total_cents, i.amount_paid_cents, i.status, p.amount_cents, p.paid_on, p.reference
    FROM invoices i LEFT JOIN payments p ON p.invoice_id = i.id`);
  const byNumber = new Map();
  invoices.rows.forEach((row) => {
    const key = row.number.toLowerCase();
    if (!byNumber.has(key)) {
      byNumber.set(key, { id: row.id, number: row.number, total_cents: row.total_cents, amount_paid_cents: row.amount_paid_cents, status: row.status, payments: [] });
    }
    if (row.amount_cents != null) byNumber.get(key).payments.push(row);
  });
  return planPaymentImport(records, mapping, byNumber);
}

async function bumpNumbers(client, kind, numbers) {
  const settings = await getSettings(client);
  const prefix = settings.invoice_prefix;
  let next = settings.next_invoice_seq;
  numbers.forEach((number) => {
    if (String(number).startsWith(prefix) && /^\d+$/.test(String(number).slice(prefix.length))) {
      next = Math.max(next, Number(String(number).slice(prefix.length)) + 1);
    }
  });
  if (next > settings.next_invoice_seq) {
    await client.query('UPDATE business_settings SET next_invoice_seq = $1 WHERE id = 1 AND next_invoice_seq < $1', [next]);
  }
}

router.get('/export.json', wrap(async (req, res) => {
  const tables = ['customers', 'job_sites', 'services', 'estimates', 'estimate_items', 'estimate_schedules', 'invoices', 'invoice_items', 'payments', 'attachments', 'document_versions', 'email_messages'];
  const data = { exportedAt: new Date().toISOString() };
  for (const table of tables) {
    const result = await pool.query(`SELECT * FROM ${table}`);
    data[table] = result.rows;
  }
  const settings = await getSettings();
  data.business_settings = settings;
  res.set('Content-Type', 'application/json');
  res.set('Content-Disposition', 'attachment; filename="guerras-drywall-export.json"');
  res.set('Cache-Control', 'no-store');
  res.send(JSON.stringify(data));
}));

router.get('/export.csv', wrap(async (req, res) => {
  const type = TYPES.includes(req.query.type) ? req.query.type : 'customers';
  let rows = [];
  let columns = [];
  if (type === 'customers') {
    rows = (await pool.query('SELECT first_name, last_name, company_name, email, phone, billing_line1, billing_city, billing_state, billing_postal, notes FROM customers ORDER BY id')).rows;
    columns = ['first_name', 'last_name', 'company_name', 'email', 'phone', 'billing_line1', 'billing_city', 'billing_state', 'billing_postal', 'notes'];
  } else if (type === 'invoices') {
    rows = (await pool.query('SELECT number, invoice_date, due_date, status, total_cents, amount_paid_cents, balance_cents, project_name FROM invoices ORDER BY id')).rows;
    columns = ['number', 'invoice_date', 'due_date', 'status', 'total_cents', 'amount_paid_cents', 'balance_cents', 'project_name'];
  } else {
    rows = (await pool.query(`SELECT i.number AS invoice_number, p.paid_on, p.amount_cents, p.method, p.reference, p.notes FROM payments p JOIN invoices i ON i.id = p.invoice_id ORDER BY p.id`)).rows;
    columns = ['invoice_number', 'paid_on', 'amount_cents', 'method', 'reference', 'notes'];
  }
  const body = stringify(rows.map((row) => {
    const copy = {};
    columns.forEach((column) => { copy[column] = csvSafe(row[column]); });
    return copy;
  }), { header: true, columns });
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${safeFilename(type)}.csv"`);
  res.set('Cache-Control', 'no-store');
  res.send(body);
}));

module.exports = router;
