const path = require('path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { wrap } = require('./http');
const { HttpError } = require('../lib/httpError');
const { checked, safeFilename } = require('../lib/validate');
const {
  findByToken, isPubliclyVisible, markViewed, respondToEstimate, getSettings, ACCEPTANCE_TEXT,
  effectiveEstimateStatus, effectiveInvoiceStatus,
} = require('../lib/docs');
const { buildPdf } = require('../lib/pdf');
const { today } = require('../lib/dates');
const { pool } = require('../db/pool');

const router = express.Router();
const postLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

async function visible(token) {
  const record = await findByToken(token);
  if (!record || !isPubliclyVisible(record)) return null;
  return record;
}

async function renderPublic(res, record, settings, error, status = 200) {
  const todayIso = today(settings.timezone);
  const payments = record.kind === 'invoice'
    ? (await pool.query('SELECT paid_on, method, amount_cents FROM payments WHERE invoice_id = $1 ORDER BY paid_on, id', [record.doc.id])).rows
    : [];
  res.status(status).render('public/document', {
    title: record.doc.number,
    ...record,
    settings,
    payments,
    acceptanceText: ACCEPTANCE_TEXT,
    effectiveStatus: record.kind === 'estimate' ? effectiveEstimateStatus(record.doc, todayIso) : effectiveInvoiceStatus(record.doc, todayIso),
    error,
  });
}

router.get('/:token', wrap(async (req, res) => {
  const record = await visible(req.params.token);
  if (!record) return res.status(404).render('public/unavailable', { title: 'Link unavailable' });
  await markViewed(record.kind, record.doc.id);
  const fresh = await visible(req.params.token);
  const settings = await getSettings();
  await renderPublic(res, fresh, settings, '');
}));

router.post('/:token/accept', postLimit, wrap(async (req, res) => {
  const record = await visible(req.params.token);
  if (!record || record.kind !== 'estimate') throw new HttpError(404, 'This link is not available.');
  const settings = await getSettings();
  try {
    if (!checked(req.body.acknowledge)) throw new HttpError(400, 'Check the acknowledgment box to accept this estimate.');
    await respondToEstimate(record.doc.id, {
      decision: 'accept',
      name: req.body.name,
      actor: { ip: req.ip, userAgent: req.get('user-agent') },
      todayIso: today(settings.timezone),
    });
    return res.redirect(`/d/${req.params.token}`);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return renderPublic(res, record, settings, error.message, error.status);
  }
}));

router.post('/:token/decline', postLimit, wrap(async (req, res) => {
  const record = await visible(req.params.token);
  if (!record || record.kind !== 'estimate') throw new HttpError(404, 'This link is not available.');
  const settings = await getSettings();
  await respondToEstimate(record.doc.id, {
    decision: 'decline',
    reason: req.body.reason,
    actor: { ip: req.ip, userAgent: req.get('user-agent') },
    todayIso: today(settings.timezone),
  });
  res.redirect(`/d/${req.params.token}`);
}));

router.get('/:token/pdf', wrap(async (req, res) => {
  const record = await visible(req.params.token);
  if (!record) return res.status(404).send('This link is not available.');
  const settings = await getSettings();
  const pdf = await buildPdf({ settings, doc: record.doc, items: record.items, schedule: record.schedule, kind: record.kind });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `inline; filename="${safeFilename(record.doc.number)}.pdf"`);
  res.set('Cache-Control', 'no-store');
  res.send(pdf);
}));

router.get('/:token/files/:attachmentId', wrap(async (req, res) => {
  const record = await visible(req.params.token);
  if (!record) return res.status(404).send('This link is not available.');
  const { rows } = await pool.query(
    `SELECT * FROM attachments WHERE id = $1 AND doc_type = $2 AND doc_id = $3 AND visibility = 'customer'`,
    [req.params.attachmentId, record.kind, record.doc.id],
  );
  if (!rows[0]) return res.status(404).send('This link is not available.');
  const filePath = path.resolve(config.uploadsDir, path.basename(rows[0].stored_name));
  if (!filePath.startsWith(`${path.resolve(config.uploadsDir)}${path.sep}`)) return res.status(404).send('Not found');
  res.download(filePath, safeFilename(rows[0].original_name));
}));

module.exports = router;
