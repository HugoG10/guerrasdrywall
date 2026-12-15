const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  dollarsToCents,
  calculateDocument,
  effectiveEstimateStatus,
  effectiveInvoiceStatus,
  allocateDiscount,
  percentOfCents,
} = require('../src/lib/calc');

test('dollars convert to integer cents', () => {
  assert.equal(dollarsToCents('1,250.50'), 125050);
  assert.equal(dollarsToCents('$10'), 1000);
  assert.equal(dollarsToCents('0.1'), 10);
  assert.throws(() => dollarsToCents('10.999'), /amount/i);
});

test('percent discount, tax, and rounding', () => {
  const result = calculateDocument({
    items: [
      { quantity: '2', unitPriceCents: 1000, taxable: true },
      { quantity: '1', unitPriceCents: 500, taxable: false },
    ],
    discountType: 'percent',
    discountBps: 1000,
    taxBps: 800,
  });
  assert.equal(result.subtotalCents, 2500);
  assert.equal(result.discountCents, 250);
  assert.deepEqual(result.items.map((item) => item.discountCents), [200, 50]);
  assert.equal(result.taxableCents, 1800);
  assert.equal(result.taxCents, 144);
  assert.equal(result.totalCents, 2394);
});

test('fixed discount splits leftover cents by largest remainder', () => {
  const lines = [
    { lineTotalCents: 100 },
    { lineTotalCents: 100 },
    { lineTotalCents: 100 },
  ];
  assert.deepEqual(allocateDiscount(lines, 100), [34, 33, 33]);
});

test('half-up tax rounding', () => {
  assert.equal(percentOfCents(1800, 825), 149);
});

test('deduction reduces subtotal and taxable base', () => {
  const result = calculateDocument({
    items: [
      { quantity: '1', unitPriceCents: 10000, taxable: true },
      { quantity: '1', unitPriceCents: -2000, taxable: false },
    ],
    discountType: 'none',
    taxBps: 1000,
  });
  assert.equal(result.subtotalCents, 8000);
  assert.equal(result.taxableCents, 8000);
  assert.equal(result.taxCents, 800);
  assert.equal(result.totalCents, 8800);
});

test('estimate and invoice effective statuses', () => {
  assert.equal(effectiveEstimateStatus({ status: 'sent', expiration_date: '2026-01-01' }, '2026-01-02'), 'expired');
  assert.equal(effectiveEstimateStatus({ status: 'accepted', expiration_date: '2026-01-01' }, '2026-02-01'), 'accepted');
  assert.equal(effectiveInvoiceStatus({
    status: 'sent', balance_cents: 500, amount_paid_cents: 0, due_date: '2026-01-01',
  }, '2026-01-02'), 'overdue');
  assert.equal(effectiveInvoiceStatus({
    status: 'partially_paid', balance_cents: 500, amount_paid_cents: 100, due_date: '2026-01-01',
  }, '2026-01-02'), 'overdue_partial');
  assert.equal(effectiveInvoiceStatus({
    status: 'paid', balance_cents: 0, amount_paid_cents: 500, due_date: '2026-01-01',
  }, '2026-02-01'), 'paid');
});
