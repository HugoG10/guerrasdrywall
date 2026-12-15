const express = require('express');
const { pool } = require('../db/pool');
const { wrap, redirectWith } = require('./http');
const { HttpError } = require('../lib/httpError');
const { clip, checked } = require('../lib/validate');
const { UNITS, dollarsToCents } = require('../lib/calc');
const { audit, actorFrom } = require('../lib/docs');

const router = express.Router();

function serviceFrom(body) {
  const name = clip(body.name, 120, 'Name');
  if (!name) throw new HttpError(400, 'Enter a service name.');
  if (!UNITS.includes(body.unit)) throw new HttpError(400, 'Choose a unit.');
  const price = dollarsToCents(body.unit_price, { allowBlank: true });
  return {
    name,
    description: clip(body.description, 5000, 'Description'),
    unit: body.unit,
    unitPriceCents: price,
    taxable: checked(body.taxable),
  };
}

router.get('/', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM services ORDER BY active DESC, sort_order, name');
  res.locals.nav = 'services';
  res.render('services/list', { title: 'Products and services', services: rows });
}));

router.get('/new', (req, res) => {
  res.locals.nav = 'services';
  res.render('services/form', { title: 'New service', service: { taxable: false, unit: 'sq_ft' }, error: '' });
});

router.post('/', wrap(async (req, res) => {
  try {
    const service = serviceFrom(req.body);
    const { rows } = await pool.query(
      `INSERT INTO services (name, description, unit, unit_price_cents, taxable, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [service.name, service.description, service.unit, service.unitPriceCents, service.taxable, Number(req.body.sort_order) || 0],
    );
    await audit(pool, { ...actorFrom(req), action: 'service.create', entityType: 'service', entityId: rows[0].id });
    redirectWith(req, res, '/admin/services', 'Service saved. Price is optional until you are ready to use it.');
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    res.locals.nav = 'services';
    res.status(400).render('services/form', { title: 'New service', service: req.body, error: error.message });
  }
}));

router.get('/:id/edit', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM services WHERE id = $1', [req.params.id]);
  if (!rows[0]) return res.status(404).render('error', { title: 'Not found', message: 'Service not found.', status: 404 });
  res.locals.nav = 'services';
  res.render('services/form', { title: 'Edit service', service: rows[0], error: '' });
}));

router.post('/:id', wrap(async (req, res) => {
  try {
    const service = serviceFrom(req.body);
    const result = await pool.query(
      `UPDATE services SET name=$1, description=$2, unit=$3, unit_price_cents=$4, taxable=$5, sort_order=$6, updated_at=now()
       WHERE id = $7`,
      [service.name, service.description, service.unit, service.unitPriceCents, service.taxable, Number(req.body.sort_order) || 0, req.params.id],
    );
    if (!result.rowCount) return res.status(404).render('error', { title: 'Not found', message: 'Service not found.', status: 404 });
    await audit(pool, { ...actorFrom(req), action: 'service.update', entityType: 'service', entityId: Number(req.params.id) });
    redirectWith(req, res, '/admin/services', 'Service updated. Existing estimates and invoices keep their saved prices.');
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    res.locals.nav = 'services';
    res.status(400).render('services/form', { title: 'Edit service', service: { ...req.body, id: req.params.id }, error: error.message });
  }
}));

router.post('/:id/archive', wrap(async (req, res) => {
  await pool.query('UPDATE services SET active = NOT active, updated_at = now() WHERE id = $1', [req.params.id]);
  redirectWith(req, res, '/admin/services', 'Service updated.');
}));

module.exports = router;
