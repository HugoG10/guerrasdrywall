const express = require('express');
const { pool } = require('../db/pool');
const { wrap } = require('./http');
const { getSettings } = require('../lib/docs');
const { today, monthKeys } = require('../lib/dates');

const router = express.Router();

router.get('/', wrap(async (req, res) => {
  const settings = await getSettings();
  const todayIso = today(settings.timezone);
  const monthStart = `${todayIso.slice(0, 7)}-01`;
  const months = monthKeys(settings.timezone);
  const [collected, monthCollected, monthInvoiced, outstanding, overdue, pending, accepted, drafts, payments, activity, monthRows] = await Promise.all([
    pool.query(`SELECT COALESCE(SUM(p.amount_cents),0)::int AS total FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.status <> 'void'`),
    pool.query(`SELECT COALESCE(SUM(p.amount_cents),0)::int AS total FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.status <> 'void' AND p.paid_on >= $1 AND p.paid_on <= $2`, [monthStart, todayIso]),
    pool.query(`SELECT COALESCE(SUM(total_cents),0)::int AS total FROM invoices WHERE status NOT IN ('draft','void') AND invoice_date >= $1 AND invoice_date <= $2`, [monthStart, todayIso]),
    pool.query(`SELECT COALESCE(SUM(balance_cents),0)::int AS total, COUNT(*)::int AS count FROM invoices WHERE status NOT IN ('draft','void','paid') AND balance_cents > 0`),
    pool.query(`SELECT COALESCE(SUM(balance_cents),0)::int AS total, COUNT(*)::int AS count FROM invoices WHERE status NOT IN ('draft','void','paid') AND balance_cents > 0 AND due_date < $1`, [todayIso]),
    pool.query(`SELECT COUNT(*)::int AS count FROM estimates WHERE status IN ('sent','viewed') AND (expiration_date IS NULL OR expiration_date >= $1)`, [todayIso]),
    pool.query(`SELECT COUNT(*)::int AS count FROM estimates WHERE status IN ('accepted','converted')`),
    pool.query(`SELECT COUNT(*)::int AS count FROM estimates WHERE status = 'draft'`),
    pool.query(`SELECT p.paid_on, p.amount_cents, p.method, i.number, i.id FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.status <> 'void' ORDER BY p.paid_on DESC, p.id DESC LIMIT 6`),
    pool.query(`SELECT action, entity_type, entity_id, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 8`),
    pool.query(`SELECT to_char(paid_on, 'YYYY-MM') AS key, COALESCE(SUM(p.amount_cents),0)::int AS total FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.status <> 'void' AND p.paid_on >= $1 GROUP BY 1`, [months[0].start]),
  ]);
  const byMonth = new Map(monthRows.rows.map((row) => [row.key, row.total]));
  const max = Math.max(...months.map((month) => byMonth.get(month.key) || 0), 0);
  res.locals.nav = 'dashboard';
  res.render('dashboard', {
    title: 'Dashboard',
    collected: collected.rows[0].total,
    monthCollected: monthCollected.rows[0].total,
    monthInvoiced: monthInvoiced.rows[0].total,
    outstanding: outstanding.rows[0],
    overdue: overdue.rows[0],
    pending: pending.rows[0].count,
    accepted: accepted.rows[0].count,
    drafts: drafts.rows[0].count,
    payments: payments.rows,
    activity: activity.rows,
    months: months.map((month) => ({
      ...month,
      total: byMonth.get(month.key) || 0,
      height: max ? Math.round(((byMonth.get(month.key) || 0) / max) * 100) : 0,
    })),
  });
}));

module.exports = router;
