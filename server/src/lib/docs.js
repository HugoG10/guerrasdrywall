const { pool, withTx } = require('../db/pool');
const { HttpError } = require('./httpError');
const { calculateDocument, effectiveEstimateStatus, effectiveInvoiceStatus, PAYMENT_METHODS, BILLING_TYPES } = require('./calc');
const { parseItems, parseSchedule, clip, optionalId, newToken, snapshotFrom } = require('./validate');
const { parseFlexibleDate, today, addDays } = require('./dates');
const { percentToBps, dollarsToCents } = require('./calc');
const config = require('../config');
const fs = require('fs');
const path = require('path');

const ACCEPTANCE_TEXT = 'I acknowledge that I accept this estimate and its total. This acknowledgment is not a construction contract.';

function tables(kind) {
  if (kind === 'estimate') return { doc: 'estimates', items: 'estimate_items', parent: 'estimate_id' };
  if (kind === 'invoice') return { doc: 'invoices', items: 'invoice_items', parent: 'invoice_id' };
  throw new HttpError(400, 'Unknown document.');
}

async function getSettings(client = pool) {
  const { rows } = await client.query('SELECT * FROM business_settings WHERE id = 1');
  if (!rows[0]) throw new Error('Business settings are missing. Run the database migration.');
  return rows[0];
}

async function audit(client, entry) {
  await client.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    [
      entry.userId || null,
      entry.action,
      entry.entityType || null,
      entry.entityId || null,
      JSON.stringify(entry.details || {}),
      entry.ip || null,
      String(entry.userAgent || '').slice(0, 300),
    ],
  );
}

function actorFrom(req) {
  return {
    userId: req.user && req.user.id,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

async function allocateNumber(client, kind) {
  if (kind !== 'invoice' && kind !== 'estimate') throw new HttpError(400, 'Unknown document.');
  const prefixColumn = kind === 'invoice' ? 'invoice_prefix' : 'estimate_prefix';
  const seqColumn = kind === 'invoice' ? 'next_invoice_seq' : 'next_estimate_seq';
  const { rows } = await client.query(
    `UPDATE business_settings
     SET ${seqColumn} = ${seqColumn} + 1, updated_at = now()
     WHERE id = 1
     RETURNING ${prefixColumn} AS prefix, ${seqColumn} AS next`,
  );
  return `${rows[0].prefix}${rows[0].next - 1}`;
}

async function load(kind, id) {
  const { doc, items, parent } = tables(kind);
  const documentResult = await pool.query(`SELECT * FROM ${doc} WHERE id = $1`, [id]);
  if (!documentResult.rowCount) return null;
  const itemResult = await pool.query(`SELECT * FROM ${items} WHERE ${parent} = $1 ORDER BY sort_order, id`, [id]);
  let schedule = [];
  if (kind === 'estimate') {
    const scheduleResult = await pool.query('SELECT * FROM estimate_schedules WHERE estimate_id = $1 ORDER BY sort_order, id', [id]);
    schedule = scheduleResult.rows;
  }
  const attachments = await pool.query(
    'SELECT * FROM attachments WHERE doc_type = $1 AND doc_id = $2 ORDER BY id',
    [kind, id],
  );
  return { doc: documentResult.rows[0], items: itemResult.rows, schedule, attachments: attachments.rows };
}

async function recordVersion(client, kind, id, userId) {
  const { doc, items, parent } = tables(kind);
  const documentResult = await client.query(`SELECT * FROM ${doc} WHERE id = $1`, [id]);
  const itemResult = await client.query(`SELECT * FROM ${items} WHERE ${parent} = $1 ORDER BY sort_order, id`, [id]);
  let schedule = [];
  if (kind === 'estimate') {
    schedule = (await client.query('SELECT * FROM estimate_schedules WHERE estimate_id = $1 ORDER BY sort_order, id', [id])).rows;
  }
  const version = documentResult.rows[0].version;
  await client.query(
    `INSERT INTO document_versions (doc_type, doc_id, version, snapshot, created_by)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     ON CONFLICT (doc_type, doc_id, version)
     DO UPDATE SET snapshot = EXCLUDED.snapshot, created_at = now()`,
    [kind, id, version, JSON.stringify({ document: documentResult.rows[0], items: itemResult.rows, schedule }), userId || null],
  );
}

async function replaceItems(client, kind, id, items) {
  const { items: table, parent } = tables(kind);
  await client.query(`DELETE FROM ${table} WHERE ${parent} = $1`, [id]);
  for (const item of items) {
    await client.query(
      `INSERT INTO ${table}
        (${parent}, sort_order, service_id, name, description, quantity, unit, unit_price_cents, line_total_cents, taxable, labor_cost_cents, material_cost_cents, show_costs, kind)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        id, item.sortOrder, item.serviceId, item.name, item.description, item.quantity, item.unit,
        item.unitPriceCents, item.lineTotalCents, item.taxable, item.laborCostCents,
        item.materialCostCents, item.showCosts, item.kind,
      ],
    );
  }
}

async function replaceSchedule(client, estimateId, schedule) {
  await client.query('DELETE FROM estimate_schedules WHERE estimate_id = $1', [estimateId]);
  for (const row of schedule) {
    await client.query(
      `INSERT INTO estimate_schedules (estimate_id, sort_order, label, percent_bps, amount_cents)
       VALUES ($1, $2, $3, $4, $5)`,
      [estimateId, row.sortOrder, row.label, row.percentBps, row.amountCents],
    );
  }
}

function moneyInput(body) {
  const discountType = ['percent', 'fixed'].includes(body.discount_type) ? body.discount_type : 'none';
  return {
    discountType,
    discountBps: discountType === 'percent' ? (percentToBps(body.discount_percent) || 0) : null,
    discountFixedCents: discountType === 'fixed' ? dollarsToCents(body.discount_amount || '0') : null,
    taxBps: percentToBps(body.tax_percent),
  };
}

function requireIsoDate(value, label) {
  const parsed = parseFlexibleDate(value);
  if (!parsed || parsed !== String(value || '').slice(0, 10)) throw new HttpError(400, `${label} is required.`);
  return parsed;
}

async function saveDocument({ kind, id, body, actor }) {
  const items = parseItems(body.items_json);
  const schedule = kind === 'estimate' ? parseSchedule(body.schedule_json) : [];
  const money = moneyInput(body);
  const calculated = calculateDocument({
    items,
    discountType: money.discountType,
    discountBps: money.discountBps,
    discountFixedCents: money.discountFixedCents,
    taxBps: money.taxBps,
  });
  if (calculated.totalCents < 0) throw new HttpError(400, 'The total cannot be negative. Reduce the deduction.');
  const amountSchedule = schedule.reduce((sum, row) => sum + (row.amountCents || 0), 0);
  if (amountSchedule > calculated.totalCents) {
    throw new HttpError(400, 'Payment schedule amounts cannot be more than the total.');
  }

  return withTx(async (client) => {
    const key = String(body.idempotency_key || '');
    if (!id && /^[a-f0-9]{32}$/.test(key)) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
      const prior = await client.query(
        'SELECT resource_id, resource_type FROM form_submissions WHERE idempotency_key = $1',
        [key],
      );
      if (prior.rowCount && prior.rows[0].resource_type === kind) {
        return { id: Number(prior.rows[0].resource_id), duplicate: true };
      }
    }

    const customerId = optionalId(body.customer_id);
    if (!customerId) throw new HttpError(400, 'Choose a customer.');
    const customerResult = await client.query('SELECT * FROM customers WHERE id = $1 AND archived_at IS NULL', [customerId]);
    if (!customerResult.rowCount) throw new HttpError(400, 'Choose an active customer.');
    const customer = customerResult.rows[0];
    const jobSiteId = optionalId(body.job_site_id);
    let jobSite = null;
    if (jobSiteId) {
      const siteResult = await client.query(
        'SELECT * FROM job_sites WHERE id = $1 AND customer_id = $2 AND archived_at IS NULL',
        [jobSiteId, customerId],
      );
      if (!siteResult.rowCount) throw new HttpError(400, 'Choose a job site that belongs to this customer.');
      jobSite = siteResult.rows[0];
    }

    const settings = await getSettings(client);
    const existingResult = id
      ? await client.query(`SELECT * FROM ${tables(kind).doc} WHERE id = $1 FOR UPDATE`, [id])
      : { rows: [] };
    if (id && !existingResult.rows.length) throw new HttpError(404, 'Document not found.');
    const existing = existingResult.rows[0] || null;
    if (kind === 'estimate' && existing && ['accepted', 'declined', 'converted'].includes(existing.status)) {
      throw new HttpError(400, 'This estimate is locked. Duplicate it to make a revision.');
    }
    if (kind === 'invoice' && existing && ['paid', 'void'].includes(existing.status)) {
      throw new HttpError(400, 'Paid and void invoices stay unchanged. Refund a payment or create a change order.');
    }

    let snapshot = snapshotFrom(customer, jobSite);
    if (existing && existing.status !== 'draft' && existing.customer_id === customer.id) {
      snapshot = {
        ...existing.customer_snapshot,
        jobSite: (existing.job_site_id || null) === (jobSiteId || null)
          ? existing.customer_snapshot.jobSite
          : snapshot.jobSite,
      };
    }

    const shared = {
      customerId,
      jobSiteId,
      projectName: clip(body.project_name, 200, 'Project name'),
      customerNotes: clip(body.customer_notes, 10000, 'Customer notes'),
      internalNotes: clip(body.internal_notes, 10000, 'Internal notes'),
      terms: clip(body.terms, 20000, 'Terms'),
      snapshot,
      currency: existing ? existing.currency : settings.currency,
      money,
      calculated,
    };

    let savedId = id;
    if (kind === 'estimate') {
      const estimateDate = requireIsoDate(body.estimate_date, 'Estimate date');
      const expiration = body.expiration_date ? requireIsoDate(body.expiration_date, 'Expiration date') : null;
      const scope = clip(body.scope_of_work, 20000, 'Scope of work');
      if (!id) {
        const number = await allocateNumber(client, 'estimate');
        const inserted = await client.query(
          `INSERT INTO estimates (
            number, customer_id, job_site_id, project_name, estimate_date, expiration_date, scope_of_work,
            customer_notes, internal_notes, terms, discount_type, discount_bps, discount_fixed_cents, tax_bps,
            subtotal_cents, discount_cents, tax_cents, total_cents, currency, status, public_token, version,
            customer_snapshot, created_by
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'draft',$20,1,$21::jsonb,$22
          ) RETURNING id`,
          [
            number, shared.customerId, shared.jobSiteId, shared.projectName, estimateDate, expiration, scope,
            shared.customerNotes, shared.internalNotes, shared.terms, shared.money.discountType,
            shared.money.discountBps, shared.money.discountFixedCents, shared.money.taxBps,
            calculated.subtotalCents, calculated.discountCents, calculated.taxCents, calculated.totalCents,
            shared.currency, newToken(), JSON.stringify(shared.snapshot), actor.userId,
          ],
        );
        savedId = inserted.rows[0].id;
      } else {
        await client.query(
          `UPDATE estimates SET
            customer_id = $1, job_site_id = $2, project_name = $3, estimate_date = $4, expiration_date = $5,
            scope_of_work = $6, customer_notes = $7, internal_notes = $8, terms = $9, discount_type = $10,
            discount_bps = $11, discount_fixed_cents = $12, tax_bps = $13, subtotal_cents = $14,
            discount_cents = $15, tax_cents = $16, total_cents = $17, customer_snapshot = $18::jsonb,
            version = version + 1, updated_at = now()
           WHERE id = $19`,
          [
            shared.customerId, shared.jobSiteId, shared.projectName, estimateDate, expiration, scope,
            shared.customerNotes, shared.internalNotes, shared.terms, shared.money.discountType,
            shared.money.discountBps, shared.money.discountFixedCents, shared.money.taxBps,
            calculated.subtotalCents, calculated.discountCents, calculated.taxCents, calculated.totalCents,
            JSON.stringify(shared.snapshot), id,
          ],
        );
      }
      await replaceSchedule(client, savedId, schedule);
    } else {
      const invoiceDate = requireIsoDate(body.invoice_date, 'Invoice date');
      const dueDate = body.due_date ? requireIsoDate(body.due_date, 'Due date') : null;
      const billingType = BILLING_TYPES.includes(body.billing_type) ? body.billing_type : 'standard';
      const estimateId = optionalId(body.estimate_id);
      const parentInvoiceId = optionalId(body.parent_invoice_id);
      if (estimateId) {
        const estimate = await client.query('SELECT customer_id FROM estimates WHERE id = $1', [estimateId]);
        if (!estimate.rowCount || estimate.rows[0].customer_id !== customerId) {
          throw new HttpError(400, 'The related estimate must belong to this customer.');
        }
      }
      if (parentInvoiceId) {
        const parent = await client.query('SELECT customer_id FROM invoices WHERE id = $1', [parentInvoiceId]);
        if (!parent.rowCount || parent.rows[0].customer_id !== customerId || parentInvoiceId === id) {
          throw new HttpError(400, 'The related invoice must belong to this customer.');
        }
      }
      const description = clip(body.description, 20000, 'Description');
      const paymentInstructions = clip(body.payment_instructions, 5000, 'Payment instructions');
      if (!id) {
        const number = await allocateNumber(client, 'invoice');
        const inserted = await client.query(
          `INSERT INTO invoices (
            number, customer_id, job_site_id, estimate_id, parent_invoice_id, billing_type, project_name,
            description, invoice_date, due_date, customer_notes, internal_notes, terms, payment_instructions,
            discount_type, discount_bps, discount_fixed_cents, tax_bps, subtotal_cents, discount_cents, tax_cents,
            total_cents, amount_paid_cents, balance_cents, currency, status, public_token, version,
            customer_snapshot, created_by
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,0,$22,$23,'draft',$24,1,$25::jsonb,$26
          ) RETURNING id`,
          [
            number, shared.customerId, shared.jobSiteId, estimateId, parentInvoiceId, billingType, shared.projectName,
            description, invoiceDate, dueDate, shared.customerNotes, shared.internalNotes, shared.terms, paymentInstructions,
            shared.money.discountType, shared.money.discountBps, shared.money.discountFixedCents, shared.money.taxBps,
            calculated.subtotalCents, calculated.discountCents, calculated.taxCents, calculated.totalCents,
            shared.currency, newToken(), JSON.stringify(shared.snapshot), actor.userId,
          ],
        );
        savedId = inserted.rows[0].id;
      } else if (calculated.totalCents < existing.amount_paid_cents) {
        throw new HttpError(400, 'The new total is less than payments already recorded.');
      } else {
        const balance = calculated.totalCents - existing.amount_paid_cents;
        let status = existing.status;
        if (status !== 'draft') {
          if (balance === 0 && calculated.totalCents > 0) status = 'paid';
          else if (existing.amount_paid_cents > 0) status = 'partially_paid';
          else status = existing.viewed_at ? 'viewed' : 'sent';
        }
        await client.query(
          `UPDATE invoices SET
            customer_id = $1, job_site_id = $2, estimate_id = $3, parent_invoice_id = $4, billing_type = $5,
            project_name = $6, description = $7, invoice_date = $8, due_date = $9, customer_notes = $10,
            internal_notes = $11, terms = $12, payment_instructions = $13, discount_type = $14, discount_bps = $15,
            discount_fixed_cents = $16, tax_bps = $17, subtotal_cents = $18, discount_cents = $19, tax_cents = $20,
            total_cents = $21, balance_cents = $22, status = $23, customer_snapshot = $24::jsonb,
            version = version + 1, updated_at = now()
           WHERE id = $25`,
          [
            shared.customerId, shared.jobSiteId, estimateId, parentInvoiceId, billingType, shared.projectName,
            description, invoiceDate, dueDate, shared.customerNotes, shared.internalNotes, shared.terms,
            paymentInstructions, shared.money.discountType, shared.money.discountBps, shared.money.discountFixedCents,
            shared.money.taxBps, calculated.subtotalCents, calculated.discountCents, calculated.taxCents,
            calculated.totalCents, existing.status === 'draft' ? calculated.totalCents : balance,
            status, JSON.stringify(shared.snapshot), id,
          ],
        );
      }
    }

    await replaceItems(client, kind, savedId, calculated.items);
    await recordVersion(client, kind, savedId, actor.userId);
    if (!id && /^[a-f0-9]{32}$/.test(key)) {
      await client.query(
        `INSERT INTO form_submissions (idempotency_key, user_id, resource_type, resource_id)
         VALUES ($1, $2, $3, $4)`,
        [key, actor.userId, kind, savedId],
      );
    }
    await audit(client, {
      ...actor,
      action: id ? `${kind}.update` : `${kind}.create`,
      entityType: kind,
      entityId: savedId,
    });
    return { id: savedId, duplicate: false };
  });
}

async function listDocuments(kind, { q = '', status = '', page = 1, todayIso }) {
  const whereSearch = kind === 'estimate'
    ? `(e.number ILIKE $1 ESCAPE '\\' OR e.project_name ILIKE $1 ESCAPE '\\' OR c.company_name ILIKE $1 ESCAPE '\\' OR c.last_name ILIKE $1 ESCAPE '\\')`
    : `(i.number ILIKE $1 ESCAPE '\\' OR i.project_name ILIKE $1 ESCAPE '\\' OR c.company_name ILIKE $1 ESCAPE '\\' OR c.last_name ILIKE $1 ESCAPE '\\')`;
  const effective = kind === 'estimate'
    ? `CASE WHEN e.status IN ('sent','viewed') AND e.expiration_date IS NOT NULL AND e.expiration_date < $2 THEN 'expired' ELSE e.status END`
    : `CASE
        WHEN i.status IN ('draft','void','paid') THEN i.status
        WHEN i.balance_cents > 0 AND i.due_date IS NOT NULL AND i.due_date < $2 AND i.amount_paid_cents > 0 THEN 'overdue_partial'
        WHEN i.balance_cents > 0 AND i.due_date IS NOT NULL AND i.due_date < $2 THEN 'overdue'
        WHEN i.amount_paid_cents > 0 AND i.balance_cents > 0 THEN 'partially_paid'
        ELSE i.status END`;
  const alias = kind === 'estimate' ? 'e' : 'i';
  const dateColumn = kind === 'estimate' ? 'e.estimate_date' : 'i.invoice_date';
  const limit = 25;
  const offset = (page - 1) * limit;
  const { rows } = await pool.query(
    `SELECT ${alias}.*, c.first_name, c.last_name, c.company_name, ${effective} AS effective_status
     FROM ${tables(kind).doc} ${alias}
     JOIN customers c ON c.id = ${alias}.customer_id
     WHERE ${whereSearch}
       AND ($3::text = '' OR ${effective} = $3)
     ORDER BY ${dateColumn} DESC, ${alias}.id DESC
     LIMIT $4 OFFSET $5`,
    [q ? require('./validate').likePattern(q) : '%', todayIso, status, limit + 1, offset],
  );
  return { rows: rows.slice(0, limit), hasNext: rows.length > limit, page };
}

async function syncInvoice(client, invoiceId) {
  const { rows } = await client.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
  const invoice = rows[0];
  const paidResult = await client.query('SELECT COALESCE(SUM(amount_cents), 0)::int AS paid FROM payments WHERE invoice_id = $1', [invoiceId]);
  const paid = paidResult.rows[0].paid;
  if (paid < 0 || paid > invoice.total_cents) {
    throw new HttpError(400, paid < 0
      ? 'That refund is larger than the net payments on this invoice.'
      : 'That payment is more than the balance due.');
  }
  const balance = invoice.total_cents - paid;
  let status = invoice.status;
  if (status !== 'void' && status !== 'draft') {
    if (balance === 0) status = 'paid';
    else if (paid > 0) status = 'partially_paid';
    else status = invoice.viewed_at ? 'viewed' : 'sent';
  }
  await client.query(
    `UPDATE invoices SET amount_paid_cents = $1, balance_cents = $2, status = $3, updated_at = now() WHERE id = $4`,
    [paid, status === 'void' ? 0 : balance, status, invoiceId],
  );
}

async function recordPayment({ invoiceId, amountCents, method, reference, notes, paidOn, actor }) {
  if (!PAYMENT_METHODS.includes(method)) throw new HttpError(400, 'Choose a payment method.');
  const date = requireIsoDate(paidOn, 'Payment date');
  if (!amountCents) throw new HttpError(400, 'Enter a payment amount.');
  return withTx(async (client) => {
    const { rows } = await client.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
    if (!rows[0]) throw new HttpError(404, 'Invoice not found.');
    if (['draft', 'void'].includes(rows[0].status)) {
      throw new HttpError(400, 'Send the invoice before recording a payment. Void invoices cannot take payments.');
    }
    const nextPaid = rows[0].amount_paid_cents + amountCents;
    if (nextPaid < 0) throw new HttpError(400, 'That refund is larger than the net payments on this invoice.');
    if (nextPaid > rows[0].total_cents) throw new HttpError(400, 'That payment is more than the balance due.');
    await client.query(
      `INSERT INTO payments (invoice_id, amount_cents, method, reference, notes, paid_on, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [invoiceId, amountCents, method, clip(reference, 80, 'Reference'), clip(notes, 2000, 'Notes'), date, actor.userId],
    );
    await syncInvoice(client, invoiceId);
    await audit(client, { ...actor, action: amountCents < 0 ? 'payment.refund' : 'payment.record', entityType: 'invoice', entityId: invoiceId, details: { amountCents, method } });
  });
}

async function voidInvoice(invoiceId, reason, actor) {
  return withTx(async (client) => {
    const { rows } = await client.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
    if (!rows[0]) throw new HttpError(404, 'Invoice not found.');
    if (rows[0].status === 'void') return;
    if (rows[0].amount_paid_cents > 0) throw new HttpError(400, 'Refund recorded payments before voiding this invoice.');
    await client.query(
      `UPDATE invoices SET status = 'void', voided_at = now(), void_reason = $1, balance_cents = 0, version = version + 1, updated_at = now() WHERE id = $2`,
      [clip(reason, 2000, 'Reason') || 'Voided', invoiceId],
    );
    await recordVersion(client, 'invoice', invoiceId, actor.userId);
    await audit(client, { ...actor, action: 'invoice.void', entityType: 'invoice', entityId: invoiceId });
  });
}

async function duplicateEstimate(id, actor) {
  return withTx(async (client) => {
    const loaded = await load('estimate', id);
    if (!loaded) throw new HttpError(404, 'Estimate not found.');
    const settings = await getSettings(client);
    const number = await allocateNumber(client, 'estimate');
    const date = today(settings.timezone);
    const inserted = await client.query(
      `INSERT INTO estimates (
        number, customer_id, job_site_id, project_name, estimate_date, expiration_date, scope_of_work,
        customer_notes, internal_notes, terms, discount_type, discount_bps, discount_fixed_cents, tax_bps,
        subtotal_cents, discount_cents, tax_cents, total_cents, currency, status, public_token, version,
        customer_snapshot, created_by
      )
      SELECT $1, customer_id, job_site_id, project_name, $2, $3, scope_of_work, customer_notes, internal_notes,
        terms, discount_type, discount_bps, discount_fixed_cents, tax_bps, subtotal_cents, discount_cents,
        tax_cents, total_cents, currency, 'draft', $4, 1, customer_snapshot, $5
      FROM estimates WHERE id = $6
      RETURNING id`,
      [number, date, addDays(date, settings.estimate_valid_days, settings.timezone), newToken(), actor.userId, id],
    );
    const newId = inserted.rows[0].id;
    await client.query(
      `INSERT INTO estimate_items (
        estimate_id, sort_order, service_id, name, description, quantity, unit, unit_price_cents, line_total_cents,
        taxable, labor_cost_cents, material_cost_cents, show_costs, kind
      )
      SELECT $1, sort_order, service_id, name, description, quantity, unit, unit_price_cents, line_total_cents,
        taxable, labor_cost_cents, material_cost_cents, show_costs, kind
      FROM estimate_items WHERE estimate_id = $2 ORDER BY sort_order, id`,
      [newId, id],
    );
    await client.query(
      `INSERT INTO estimate_schedules (estimate_id, sort_order, label, percent_bps, amount_cents)
       SELECT $1, sort_order, label, percent_bps, amount_cents FROM estimate_schedules WHERE estimate_id = $2`,
      [newId, id],
    );
    await recordVersion(client, 'estimate', newId, actor.userId);
    await audit(client, { ...actor, action: 'estimate.duplicate', entityType: 'estimate', entityId: newId, details: { sourceId: id } });
    return newId;
  });
}

async function createInvoiceFromEstimate(estimateId, billingType, actor, idempotencyKey) {
  if (!BILLING_TYPES.includes(billingType)) throw new HttpError(400, 'Choose a billing type.');
  return withTx(async (client) => {
    const key = String(idempotencyKey || '');
    if (/^[a-f0-9]{32}$/.test(key)) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
      const prior = await client.query('SELECT resource_id FROM form_submissions WHERE idempotency_key = $1 AND resource_type = $2', [key, 'invoice']);
      if (prior.rowCount) return { id: Number(prior.rows[0].resource_id), duplicate: true };
    }
    const { rows } = await client.query('SELECT * FROM estimates WHERE id = $1 FOR UPDATE', [estimateId]);
    const estimate = rows[0];
    if (!estimate) throw new HttpError(404, 'Estimate not found.');
    if (!['accepted', 'converted'].includes(estimate.status)) {
      throw new HttpError(400, 'The customer needs to accept the estimate before it becomes an invoice.');
    }
    const settings = await getSettings(client);
    const date = today(settings.timezone);
    const number = await allocateNumber(client, 'invoice');
    const inserted = await client.query(
      `INSERT INTO invoices (
        number, customer_id, job_site_id, estimate_id, billing_type, project_name, description, invoice_date, due_date,
        customer_notes, internal_notes, terms, payment_instructions, discount_type, discount_bps, discount_fixed_cents,
        tax_bps, subtotal_cents, discount_cents, tax_cents, total_cents, amount_paid_cents, balance_cents, currency,
        status, public_token, version, customer_snapshot, created_by
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,0,$21,$22,'draft',$23,1,$24::jsonb,$25
      ) RETURNING id`,
      [
        number, estimate.customer_id, estimate.job_site_id, estimate.id, billingType, estimate.project_name,
        estimate.scope_of_work, date, addDays(date, settings.payment_terms_days, settings.timezone),
        estimate.customer_notes, estimate.internal_notes, estimate.terms, settings.payment_instructions,
        estimate.discount_type, estimate.discount_bps, estimate.discount_fixed_cents, estimate.tax_bps,
        estimate.subtotal_cents, estimate.discount_cents, estimate.tax_cents, estimate.total_cents,
        estimate.currency, newToken(), JSON.stringify(estimate.customer_snapshot), actor.userId,
      ],
    );
    const invoiceId = inserted.rows[0].id;
    await client.query(
      `INSERT INTO invoice_items (
        invoice_id, sort_order, service_id, name, description, quantity, unit, unit_price_cents, line_total_cents,
        taxable, labor_cost_cents, material_cost_cents, show_costs, kind
      )
      SELECT $1, sort_order, service_id, name, description, quantity, unit, unit_price_cents, line_total_cents,
        taxable, labor_cost_cents, material_cost_cents, show_costs, kind
      FROM estimate_items WHERE estimate_id = $2 ORDER BY sort_order, id`,
      [invoiceId, estimate.id],
    );
    if (estimate.status === 'accepted') {
      await client.query(
        `UPDATE estimates SET status = 'converted', converted_invoice_id = $1, version = version + 1, updated_at = now() WHERE id = $2`,
        [invoiceId, estimate.id],
      );
      await recordVersion(client, 'estimate', estimate.id, actor.userId);
    }
    await recordVersion(client, 'invoice', invoiceId, actor.userId);
    if (/^[a-f0-9]{32}$/.test(key)) {
      await client.query(
        'INSERT INTO form_submissions (idempotency_key, user_id, resource_type, resource_id) VALUES ($1,$2,$3,$4)',
        [key, actor.userId, 'invoice', invoiceId],
      );
    }
    await audit(client, { ...actor, action: 'estimate.convert', entityType: 'invoice', entityId: invoiceId, details: { estimateId } });
    return { id: invoiceId, duplicate: false };
  });
}

async function deleteDraft(kind, id, actor) {
  return withTx(async (client) => {
    const { doc } = tables(kind);
    const { rows } = await client.query(`SELECT * FROM ${doc} WHERE id = $1 FOR UPDATE`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Document not found.');
    if (rows[0].status !== 'draft') throw new HttpError(400, 'Only drafts can be deleted. Void issued invoices instead.');
    const files = await client.query('SELECT stored_name FROM attachments WHERE doc_type = $1 AND doc_id = $2', [kind, id]);
    await client.query('DELETE FROM attachments WHERE doc_type = $1 AND doc_id = $2', [kind, id]);
    await client.query('DELETE FROM document_versions WHERE doc_type = $1 AND doc_id = $2', [kind, id]);
    await client.query('DELETE FROM email_messages WHERE doc_type = $1 AND doc_id = $2', [kind, id]);
    if (kind === 'invoice' && rows[0].estimate_id) {
      await client.query(`DELETE FROM ${doc} WHERE id = $1`, [id]);
      const remaining = await client.query(
        `SELECT id FROM invoices WHERE estimate_id = $1 AND status <> 'void'`,
        [rows[0].estimate_id],
      );
      if (!remaining.rowCount) {
        await client.query(
          `UPDATE estimates SET status = 'accepted', converted_invoice_id = NULL, updated_at = now()
           WHERE id = $1 AND status = 'converted'`,
          [rows[0].estimate_id],
        );
      }
    } else {
      await client.query(`DELETE FROM ${doc} WHERE id = $1`, [id]);
    }
    files.rows.forEach((file) => unlinkUpload(file.stored_name));
    await audit(client, { ...actor, action: `${kind}.delete_draft`, entityType: kind, entityId: id });
  });
}

function unlinkUpload(storedName) {
  const resolved = path.resolve(config.uploadsDir, path.basename(storedName || ''));
  const root = path.resolve(config.uploadsDir);
  if (resolved.startsWith(`${root}${path.sep}`) && fs.existsSync(resolved)) fs.unlinkSync(resolved);
}

async function setLink(kind, id, mode) {
  const { doc } = tables(kind);
  if (mode === 'disable') {
    await pool.query(`UPDATE ${doc} SET link_disabled_at = now(), updated_at = now() WHERE id = $1`, [id]);
  } else if (mode === 'enable') {
    await pool.query(`UPDATE ${doc} SET link_disabled_at = NULL, updated_at = now() WHERE id = $1`, [id]);
  } else if (mode === 'rotate') {
    await pool.query(`UPDATE ${doc} SET public_token = $1, link_disabled_at = NULL, updated_at = now() WHERE id = $2`, [newToken(), id]);
  }
}

async function markSent(kind, id, actor) {
  return withTx(async (client) => {
    const loaded = await client.query(`SELECT * FROM ${tables(kind).doc} WHERE id = $1 FOR UPDATE`, [id]);
    const doc = loaded.rows[0];
    if (!doc) throw new HttpError(404, 'Document not found.');
    if (doc.status === 'void') throw new HttpError(400, 'Void documents cannot be sent.');
    const settings = await getSettings(client);
    const todayIso = today(settings.timezone);
    if (kind === 'estimate') {
      const effective = effectiveEstimateStatus(doc, todayIso);
      if (effective === 'expired') throw new HttpError(400, 'Extend the expiration date before sending this estimate.');
      if (['accepted', 'declined', 'converted'].includes(doc.status)) {
        return doc;
      }
      const itemCount = await client.query('SELECT COUNT(*)::int AS count FROM estimate_items WHERE estimate_id = $1', [id]);
      if (!itemCount.rows[0].count) throw new HttpError(400, 'Add at least one line item before sending.');
      if (doc.status === 'draft') {
        await client.query(
          `UPDATE estimates SET status = 'sent', sent_at = now(), link_disabled_at = NULL, version = version + 1, updated_at = now() WHERE id = $1`,
          [id],
        );
        await recordVersion(client, 'estimate', id, actor.userId);
      } else {
        await client.query(`UPDATE estimates SET link_disabled_at = NULL, updated_at = now() WHERE id = $1`, [id]);
      }
    } else if (doc.status === 'draft') {
      const itemCount = await client.query('SELECT COUNT(*)::int AS count FROM invoice_items WHERE invoice_id = $1', [id]);
      if (!itemCount.rows[0].count) throw new HttpError(400, 'Add at least one line item before sending.');
      if (!doc.due_date) throw new HttpError(400, 'Add a due date before sending this invoice.');
      await client.query(
        `UPDATE invoices SET status = 'sent', sent_at = now(), link_disabled_at = NULL, version = version + 1, updated_at = now() WHERE id = $1`,
        [id],
      );
      await recordVersion(client, 'invoice', id, actor.userId);
    } else {
      await client.query(`UPDATE invoices SET link_disabled_at = NULL, updated_at = now() WHERE id = $1`, [id]);
    }
    await audit(client, { ...actor, action: `${kind}.send`, entityType: kind, entityId: id });
    return (await client.query(`SELECT * FROM ${tables(kind).doc} WHERE id = $1`, [id])).rows[0];
  });
}

async function findByToken(token) {
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token || '')) return null;
  const estimate = await pool.query('SELECT id FROM estimates WHERE public_token = $1', [token]);
  if (estimate.rowCount) {
    const loaded = await load('estimate', estimate.rows[0].id);
    return loaded ? { kind: 'estimate', ...loaded } : null;
  }
  const invoice = await pool.query('SELECT id FROM invoices WHERE public_token = $1', [token]);
  if (invoice.rowCount) {
    const loaded = await load('invoice', invoice.rows[0].id);
    return loaded ? { kind: 'invoice', ...loaded } : null;
  }
  return null;
}

function isPubliclyVisible(record) {
  if (!record || record.doc.status === 'draft' || record.doc.link_disabled_at) return false;
  return true;
}

async function markViewed(kind, id) {
  const { doc } = tables(kind);
  await pool.query(
    `UPDATE ${doc} SET status = 'viewed', viewed_at = COALESCE(viewed_at, now()), updated_at = now()
     WHERE id = $1 AND status = 'sent'`,
    [id],
  );
}

async function respondToEstimate(id, { decision, name, reason, actor, todayIso }) {
  return withTx(async (client) => {
    const { rows } = await client.query('SELECT * FROM estimates WHERE id = $1 FOR UPDATE', [id]);
    const doc = rows[0];
    if (!doc || doc.status === 'draft' || doc.link_disabled_at) throw new HttpError(404, 'This link is not available.');
    const effective = effectiveEstimateStatus(doc, todayIso);
    if (decision === 'accept') {
      if (!['sent', 'viewed'].includes(effective)) throw new HttpError(400, 'This estimate can no longer be accepted.');
      const acceptedName = clip(name, 120, 'Name');
      if (acceptedName.length < 2) throw new HttpError(400, 'Enter your name to accept the estimate.');
      await client.query(
        `UPDATE estimates SET status = 'accepted', accepted_at = now(), accepted_by_name = $1, accepted_version = version + 1,
         acceptance_text = $2, acceptance_ip = $3, version = version + 1, updated_at = now() WHERE id = $4`,
        [acceptedName, ACCEPTANCE_TEXT, actor.ip || null, id],
      );
    } else {
      if (!['sent', 'viewed', 'expired'].includes(effective)) throw new HttpError(400, 'This estimate can no longer be declined.');
      await client.query(
        `UPDATE estimates SET status = 'declined', declined_at = now(), declined_reason = $1, version = version + 1, updated_at = now() WHERE id = $2`,
        [clip(reason, 2000, 'Reason'), id],
      );
    }
    await recordVersion(client, 'estimate', id, null);
    await audit(client, { ...actor, userId: null, action: decision === 'accept' ? 'estimate.accept' : 'estimate.decline', entityType: 'estimate', entityId: id });
  });
}

async function saveInternalNotes(kind, id, notes, actor) {
  const { doc } = tables(kind);
  const value = clip(notes, 10000, 'Internal notes');
  const result = await pool.query(`UPDATE ${doc} SET internal_notes = $1, updated_at = now() WHERE id = $2 RETURNING id`, [value, id]);
  if (!result.rowCount) throw new HttpError(404, 'Document not found.');
  await audit(pool, { ...actor, action: `${kind}.internal_notes`, entityType: kind, entityId: id });
}

module.exports = {
  ACCEPTANCE_TEXT,
  getSettings,
  audit,
  actorFrom,
  load,
  saveDocument,
  listDocuments,
  recordPayment,
  voidInvoice,
  duplicateEstimate,
  createInvoiceFromEstimate,
  deleteDraft,
  setLink,
  markSent,
  findByToken,
  isPubliclyVisible,
  markViewed,
  respondToEstimate,
  saveInternalNotes,
  unlinkUpload,
  effectiveEstimateStatus,
  effectiveInvoiceStatus,
};
