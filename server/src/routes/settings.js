const path = require('path');
const express = require('express');
const { DateTime } = require('luxon');
const { pool } = require('../db/pool');
const { wrap, redirectWith } = require('./http');
const { HttpError } = require('../lib/httpError');
const { clip, optionalEmail } = require('../lib/validate');
const config = require('../config');
const { getSettings, audit, actorFrom, unlinkUpload } = require('../lib/docs');
const { logoUpload } = require('../middleware/upload');
const { verifyMultipartCsrf } = require('../middleware/csrf');

const router = express.Router();

router.get('/', wrap(async (req, res) => {
  res.locals.nav = 'settings';
  res.render('settings', { title: 'Settings', error: '' });
}));

router.get('/logo', wrap(async (req, res) => {
  const settings = await getSettings();
  if (!settings.logo_path) return res.status(404).end();
  const filePath = path.resolve(config.uploadsDir, path.basename(settings.logo_path));
  if (!filePath.startsWith(`${path.resolve(config.uploadsDir)}${path.sep}`)) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=3600');
  res.sendFile(filePath);
}));

router.post('/', logoUpload, verifyMultipartCsrf, wrap(async (req, res) => {
  const settings = await getSettings();
  const timezone = clip(req.body.timezone, 64, 'Time zone');
  if (!DateTime.now().setZone(timezone).isValid) throw new HttpError(400, 'Enter a valid IANA time zone, such as America/Los_Angeles.');
  const currency = clip(req.body.currency, 3, 'Currency').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Currency must be a 3-letter code such as USD.');
  const invoicePrefix = clip(req.body.invoice_prefix, 12, 'Invoice prefix');
  const estimatePrefix = clip(req.body.estimate_prefix, 12, 'Estimate prefix');
  if (!/^[A-Za-z0-9-]*$/.test(invoicePrefix) || !/^[A-Za-z0-9-]*$/.test(estimatePrefix)) {
    throw new HttpError(400, 'Prefixes can use letters, numbers, and hyphens.');
  }
  const termsDays = Number(req.body.payment_terms_days);
  const validDays = Number(req.body.estimate_valid_days);
  const nextInvoice = Number(req.body.next_invoice_seq);
  const nextEstimate = Number(req.body.next_estimate_seq);
  if (!Number.isInteger(termsDays) || termsDays < 0 || termsDays > 365) throw new HttpError(400, 'Payment terms must be 0 to 365 days.');
  if (!Number.isInteger(validDays) || validDays < 1 || validDays > 365) throw new HttpError(400, 'Estimate expiration must be 1 to 365 days.');
  if (!Number.isInteger(nextInvoice) || nextInvoice < 1 || !Number.isInteger(nextEstimate) || nextEstimate < 1) {
    throw new HttpError(400, 'Next numbers must be positive whole numbers.');
  }
  let logoPath = settings.logo_path;
    if (req.body.remove_logo) {
    unlinkUpload(logoPath ? path.basename(logoPath) : '');
    logoPath = null;
  }
  if (req.file) {
    if (logoPath) unlinkUpload(path.basename(logoPath));
    logoPath = req.file.path;
  }
  await pool.query(
    `UPDATE business_settings SET
      company_name=$1, address_line1=$2, address_line2=$3, city=$4, state=$5, postal_code=$6, country=$7,
      phone=$8, email=$9, website=$10, license_number=$11, payment_terms_days=$12, estimate_valid_days=$13,
      invoice_prefix=$14, estimate_prefix=$15, next_invoice_seq=$16, next_estimate_seq=$17, currency=$18,
      timezone=$19, tax_label=$20, payment_instructions=$21, default_terms=$22, logo_path=$23, updated_at=now()
     WHERE id = 1`,
    [
      clip(req.body.company_name, 120, 'Company name') || 'Guerras Drywall Inc',
      clip(req.body.address_line1, 160, 'Address'),
      clip(req.body.address_line2, 160, 'Address'),
      clip(req.body.city, 80, 'City'),
      clip(req.body.state, 40, 'State'),
      clip(req.body.postal_code, 20, 'Postal code'),
      clip(req.body.country, 2, 'Country') || 'US',
      clip(req.body.phone, 40, 'Phone'),
      optionalEmail(req.body.email),
      clip(req.body.website, 200, 'Website'),
      clip(req.body.license_number, 40, 'License number'),
      termsDays,
      validDays,
      invoicePrefix,
      estimatePrefix,
      nextInvoice,
      nextEstimate,
      currency,
      timezone,
      clip(req.body.tax_label, 40, 'Tax label') || 'Tax',
      clip(req.body.payment_instructions, 5000, 'Payment instructions'),
      clip(req.body.default_terms, 20000, 'Terms'),
      logoPath,
    ],
  );
  await audit(pool, { ...actorFrom(req), action: 'settings.update', entityType: 'settings', entityId: 1 });
  redirectWith(req, res, '/admin/settings', 'Settings saved.');
}));

module.exports = router;
