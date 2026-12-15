const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { pool } = require('../db/pool');
const config = require('../config');
const { wrap, redirectWith, parseJson } = require('./http');
const { HttpError } = require('../lib/httpError');
const { jsonForScript, clip, optionalEmail, safeFilename } = require('../lib/validate');
const { bpsToPercent, dollarsToCents, BILLING_TYPES, BILLING_LABELS } = require('../lib/calc');
const { today, addDays } = require('../lib/dates');
const {
  actorFrom, load, saveDocument, listDocuments, duplicateEstimate, createInvoiceFromEstimate,
  deleteDraft, setLink, markSent, saveInternalNotes, effectiveEstimateStatus, effectiveInvoiceStatus,
  recordPayment, voidInvoice, getSettings, unlinkUpload, audit,
} = require('../lib/docs');
const { buildPdf } = require('../lib/pdf');
const { emailConfigured, deliverEmail, documentEmail } = require('../lib/email');
const { attachmentUpload } = require('../middleware/upload');
const { verifyMultipartCsrf } = require('../middleware/csrf');

function formatQtyInput(value) {
  return String(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

function editorItemsFromRows(items) {
  return items.map((item) => ({
    serviceId: item.service_id || '',
    name: item.name,
    description: item.description,
    quantity: formatQtyInput(item.quantity),
    unit: item.unit,
    unitPrice: (Math.abs(item.unit_price_cents) / 100).toFixed(2),
    taxable: item.taxable,
    laborCost: item.labor_cost_cents == null ? '' : (item.labor_cost_cents / 100).toFixed(2),
    materialCost: item.material_cost_cents == null ? '' : (item.material_cost_cents / 100).toFixed(2),
    showCosts: item.show_costs,
    kind: item.kind,
  }));
}

function documentRouter(kind) {
  const router = express.Router();
  const base = `/admin/${kind}s`;
  const noun = kind === 'estimate' ? 'Estimate' : 'Invoice';

  function effective(doc, todayIso) {
    return kind === 'estimate' ? effectiveEstimateStatus(doc, todayIso) : effectiveInvoiceStatus(doc, todayIso);
  }

  async function formData(form, error) {
    const customerId = form.customer_id || form.customerId || '';
    const [customers, services, sites, estimates, invoices] = await Promise.all([
      pool.query(`SELECT id, first_name, last_name, company_name FROM customers WHERE archived_at IS NULL ORDER BY company_name, last_name, first_name`),
      pool.query('SELECT id, name, description, unit, unit_price_cents, taxable FROM services WHERE active = TRUE ORDER BY sort_order, name'),
      customerId ? pool.query('SELECT id, label, line1, city FROM job_sites WHERE customer_id = $1 AND archived_at IS NULL ORDER BY id', [customerId]) : Promise.resolve({ rows: [] }),
      customerId ? pool.query('SELECT id, number, project_name FROM estimates WHERE customer_id = $1 ORDER BY id DESC LIMIT 100', [customerId]) : Promise.resolve({ rows: [] }),
      customerId ? pool.query('SELECT id, number FROM invoices WHERE customer_id = $1 ORDER BY id DESC LIMIT 100', [customerId]) : Promise.resolve({ rows: [] }),
    ]);
    return {
      title: form.id ? `Edit ${noun.toLowerCase()}` : `New ${noun.toLowerCase()}`,
      kind,
      form,
      error,
      customers: customers.rows,
      services: services.rows,
      jobSites: sites.rows,
      relatedEstimates: estimates.rows,
      relatedInvoices: invoices.rows,
      catalogJson: jsonForScript(services.rows),
      itemsJson: jsonForScript(form.items || []),
      scheduleJson: jsonForScript(form.schedule || []),
      billingTypes: BILLING_TYPES,
      billingLabels: BILLING_LABELS,
    };
  }

  function blankForm(settings) {
    const date = today(settings.timezone);
    return {
      estimate_date: date,
      invoice_date: date,
      expiration_date: addDays(date, settings.estimate_valid_days, settings.timezone),
      due_date: addDays(date, settings.payment_terms_days, settings.timezone),
      terms: settings.default_terms,
      payment_instructions: settings.payment_instructions,
      discount_type: 'none',
      billing_type: 'standard',
      currency: settings.currency,
      items: [],
      schedule: [],
      idempotency_key: crypto.randomBytes(16).toString('hex'),
    };
  }

  function formFromDoc(loaded) {
    const doc = loaded.doc;
    return {
      ...doc,
      job_site_id: doc.job_site_id || '',
      estimate_id: doc.estimate_id || '',
      parent_invoice_id: doc.parent_invoice_id || '',
      discount_percent: doc.discount_bps == null ? '' : bpsToPercent(doc.discount_bps),
      discount_amount: doc.discount_fixed_cents == null ? '' : (doc.discount_fixed_cents / 100).toFixed(2),
      tax_percent: doc.tax_bps == null ? '' : bpsToPercent(doc.tax_bps),
      items: editorItemsFromRows(loaded.items),
      schedule: (loaded.schedule || []).map((row) => ({
        label: row.label,
        percent: row.percent_bps == null ? '' : bpsToPercent(row.percent_bps),
        amount: row.amount_cents == null ? '' : (row.amount_cents / 100).toFixed(2),
      })),
    };
  }

  router.get('/', wrap(async (req, res) => {
    const result = await listDocuments(kind, {
      q: clip(req.query.q || '', 80, 'Search'),
      status: clip(req.query.status || '', 40, 'Status'),
      page: Number(req.query.page) || 1,
      todayIso: res.locals.today,
    });
    res.locals.nav = `${kind}s`;
    res.render('documents/list', { title: `${noun}s`, kind, ...result, q: req.query.q || '', status: req.query.status || '' });
  }));

  router.get('/new', wrap(async (req, res) => {
    res.locals.nav = `${kind}s`;
    const form = blankForm(res.locals.settings);
    if (/^\d+$/.test(String(req.query.customer || ''))) form.customer_id = req.query.customer;
    res.render('documents/form', await formData(form, ''));
  }));

  router.post('/', wrap(async (req, res, next) => {
    try {
      const saved = await saveDocument({ kind, body: req.body, actor: actorFrom(req) });
      redirectWith(req, res, `${base}/${saved.id}`, saved.duplicate ? 'This form was already saved.' : `${noun} saved.`);
    } catch (error) {
      if (!(error instanceof HttpError)) return next(error);
      res.locals.nav = `${kind}s`;
      const form = {
        ...req.body,
        items: parseJson(req.body.items_json),
        schedule: parseJson(req.body.schedule_json),
      };
      res.status(error.status).render('documents/form', await formData(form, error.message));
    }
  }));

  router.get('/:id', wrap(async (req, res) => {
    const loaded = await load(kind, req.params.id);
    if (!loaded) return res.status(404).render('error', { title: 'Not found', message: `${noun} not found.`, status: 404 });
    const [versions, emails, payments, related] = await Promise.all([
      pool.query('SELECT version, created_at FROM document_versions WHERE doc_type = $1 AND doc_id = $2 ORDER BY version DESC', [kind, req.params.id]),
      pool.query('SELECT * FROM email_messages WHERE doc_type = $1 AND doc_id = $2 ORDER BY created_at DESC', [kind, req.params.id]),
      kind === 'invoice'
        ? pool.query('SELECT * FROM payments WHERE invoice_id = $1 ORDER BY paid_on, id', [req.params.id])
        : Promise.resolve({ rows: [] }),
      kind === 'estimate'
        ? pool.query(`SELECT id, number, status, billing_type, total_cents, balance_cents, invoice_date FROM invoices WHERE estimate_id = $1 ORDER BY id`, [req.params.id])
        : Promise.resolve({ rows: [] }),
    ]);
    res.locals.nav = `${kind}s`;
    res.render('documents/show', {
      title: loaded.doc.number,
      kind,
      ...loaded,
      effectiveStatus: effective(loaded.doc, res.locals.today),
      versions: versions.rows,
      emails: emails.rows,
      payments: payments.rows,
      relatedInvoices: related.rows,
      publicUrl: `${config.appBaseUrl}/d/${loaded.doc.public_token}`,
      emailReady: emailConfigured(),
      idempotencyKey: crypto.randomBytes(16).toString('hex'),
    });
  }));

  router.get('/:id/edit', wrap(async (req, res) => {
    const loaded = await load(kind, req.params.id);
    if (!loaded) return res.status(404).render('error', { title: 'Not found', message: `${noun} not found.`, status: 404 });
    const status = effective(loaded.doc, res.locals.today);
    const locked = kind === 'estimate'
      ? ['accepted', 'declined', 'converted'].includes(loaded.doc.status)
      : ['paid', 'void'].includes(loaded.doc.status);
    if (locked) return redirectWith(req, res, `${base}/${req.params.id}`, 'This document is locked. Duplicate an estimate or create a change order instead.', 'error');
    res.locals.nav = `${kind}s`;
    res.render('documents/form', await formData(formFromDoc(loaded), ''));
  }));

  router.post('/:id', wrap(async (req, res, next) => {
    try {
      await saveDocument({ kind, id: Number(req.params.id), body: req.body, actor: actorFrom(req) });
      redirectWith(req, res, `${base}/${req.params.id}`, `${noun} updated.`);
    } catch (error) {
      if (!(error instanceof HttpError)) return next(error);
      res.locals.nav = `${kind}s`;
      const form = { ...req.body, id: req.params.id, items: parseJson(req.body.items_json), schedule: parseJson(req.body.schedule_json) };
      res.status(error.status).render('documents/form', await formData(form, error.message));
    }
  }));

  router.post('/:id/notes', wrap(async (req, res) => {
    await saveInternalNotes(kind, Number(req.params.id), req.body.internal_notes, actorFrom(req));
    redirectWith(req, res, `${base}/${req.params.id}`, 'Internal notes saved.');
  }));

  router.post('/:id/delete', wrap(async (req, res) => {
    await deleteDraft(kind, Number(req.params.id), actorFrom(req));
    redirectWith(req, res, base, 'Draft deleted.');
  }));

  router.post('/:id/link', wrap(async (req, res) => {
    const mode = ['disable', 'enable', 'rotate'].includes(req.body.mode) ? req.body.mode : '';
    if (!mode) throw new HttpError(400, 'Choose a link action.');
    await setLink(kind, Number(req.params.id), mode);
    await audit(pool, { ...actorFrom(req), action: `${kind}.link`, entityType: kind, entityId: Number(req.params.id), details: { mode } });
    redirectWith(req, res, `${base}/${req.params.id}`, mode === 'rotate' ? 'The old customer link no longer works.' : 'Customer link updated.');
  }));

  router.post('/:id/mark-sent', wrap(async (req, res) => {
    await markSent(kind, Number(req.params.id), actorFrom(req));
    redirectWith(req, res, `${base}/${req.params.id}`, 'Customer link is active.');
  }));

  router.post('/:id/email', wrap(async (req, res) => {
    if (!emailConfigured()) {
      return redirectWith(req, res, `${base}/${req.params.id}`, 'Email is not configured. Download the PDF or copy the customer link.', 'error');
    }
    const loaded = await load(kind, req.params.id);
    if (!loaded) throw new HttpError(404, `${noun} not found.`);
    const to = optionalEmail(req.body.to);
    if (!to) throw new HttpError(400, 'Enter an email address.');
    const settings = await getSettings();
    await markSent(kind, Number(req.params.id), actorFrom(req));
    const fresh = await load(kind, req.params.id);
    const pdf = await buildPdf({ settings, doc: fresh.doc, items: fresh.items, schedule: fresh.schedule, kind });
    const link = `${config.appBaseUrl}/d/${fresh.doc.public_token}`;
    const message = clip(req.body.message, 5000, 'Message') || `Here is ${kind} ${fresh.doc.number}.`;
    const mail = documentEmail({ settings, doc: fresh.doc, kind, message, link });
    const result = await deliverEmail({
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      attachments: [{ filename: `${fresh.doc.number}.pdf`, content: pdf }],
    });
    await pool.query(
      `INSERT INTO email_messages (doc_type, doc_id, to_address, subject, body_preview, status, provider, provider_id, error, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [kind, req.params.id, to, mail.subject, message.slice(0, 500), result.ok ? 'sent' : 'failed', result.provider || '', result.id || '', result.error || '', req.user.id],
    );
    if (!result.ok) {
      return redirectWith(req, res, `${base}/${req.params.id}`, result.error || 'Email could not be sent. The customer link is still available.', 'error');
    }
    redirectWith(req, res, `${base}/${req.params.id}`, `Email sent to ${to}.`);
  }));

  router.get('/:id/pdf', wrap(async (req, res) => {
    const loaded = await load(kind, req.params.id);
    if (!loaded) return res.status(404).send('Not found');
    const settings = await getSettings();
    const pdf = await buildPdf({ settings, doc: loaded.doc, items: loaded.items, schedule: loaded.schedule, kind });
    const filename = safeFilename(`${loaded.doc.number}.pdf`);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${filename}"`);
    res.set('Cache-Control', 'no-store');
    res.send(pdf);
  }));

  router.get('/:id/versions/:version', wrap(async (req, res) => {
    const { rows } = await pool.query(
      'SELECT * FROM document_versions WHERE doc_type = $1 AND doc_id = $2 AND version = $3',
      [kind, req.params.id, req.params.version],
    );
    if (!rows[0]) return res.status(404).render('error', { title: 'Not found', message: 'That version was not found.', status: 404 });
    res.locals.nav = `${kind}s`;
    res.render('documents/version', { title: `Version ${rows[0].version}`, kind, version: rows[0] });
  }));

  router.post('/:id/attachments', attachmentUpload, verifyMultipartCsrf, wrap(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file.');
    const count = await pool.query('SELECT COUNT(*)::int AS count FROM attachments WHERE doc_type = $1 AND doc_id = $2', [kind, req.params.id]);
    if (count.rows[0].count >= 20) {
      unlinkUpload(req.file.filename);
      throw new HttpError(400, 'This document already has 20 attachments.');
    }
    await pool.query(
      `INSERT INTO attachments (doc_type, doc_id, stored_name, original_name, mime_type, byte_size, visibility, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        kind,
        req.params.id,
        req.file.filename,
        safeFilename(req.file.originalname).slice(0, 120),
        req.file.mimetype,
        req.file.size,
        req.body.visibility === 'customer' ? 'customer' : 'internal',
        req.user.id,
      ],
    );
    redirectWith(req, res, `${base}/${req.params.id}`, 'Attachment added.');
  }));

  router.get('/:id/attachments/:attachmentId', wrap(async (req, res) => {
    const { rows } = await pool.query(
      'SELECT * FROM attachments WHERE id = $1 AND doc_type = $2 AND doc_id = $3',
      [req.params.attachmentId, kind, req.params.id],
    );
    if (!rows[0]) return res.status(404).send('Not found');
    const filePath = path.resolve(config.uploadsDir, path.basename(rows[0].stored_name));
    if (!filePath.startsWith(`${path.resolve(config.uploadsDir)}${path.sep}`)) return res.status(404).send('Not found');
    res.download(filePath, safeFilename(rows[0].original_name));
  }));

  if (kind === 'estimate') {
    router.post('/:id/duplicate', wrap(async (req, res) => {
      const id = await duplicateEstimate(Number(req.params.id), actorFrom(req));
      redirectWith(req, res, `/admin/estimates/${id}`, 'Estimate duplicated as a new draft. Attachments were not copied.');
    }));
    router.post('/:id/convert', wrap(async (req, res) => {
      const billingType = BILLING_TYPES.includes(req.body.billing_type) ? req.body.billing_type : 'standard';
      const created = await createInvoiceFromEstimate(Number(req.params.id), billingType, actorFrom(req), req.body.idempotency_key);
      redirectWith(req, res, `/admin/invoices/${created.id}`, created.duplicate ? 'That invoice was already created.' : 'Draft invoice created from the estimate. Review it before sending.');
    }));
  }

  if (kind === 'invoice') {
    router.post('/:id/payments', wrap(async (req, res) => {
      let amount = dollarsToCents(req.body.amount);
      if (req.body.entry_type === 'refund') amount = -Math.abs(amount);
      await recordPayment({
        invoiceId: Number(req.params.id),
        amountCents: amount,
        method: req.body.method,
        reference: req.body.reference,
        notes: req.body.notes,
        paidOn: req.body.paid_on,
        actor: actorFrom(req),
      });
      redirectWith(req, res, `${base}/${req.params.id}`, req.body.entry_type === 'refund' ? 'Refund recorded.' : 'Payment recorded.');
    }));
    router.post('/:id/void', wrap(async (req, res) => {
      await voidInvoice(Number(req.params.id), req.body.reason, actorFrom(req));
      redirectWith(req, res, `${base}/${req.params.id}`, 'Invoice voided. The record stays in your history.');
    }));
  }

  return router;
}

module.exports = { documentRouter };
