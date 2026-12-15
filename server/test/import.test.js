const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planCustomerImport, planInvoiceImport } = require('../src/lib/importPlan');
const { csvSafe } = require('../src/lib/validate');

test('customer import skips duplicate emails and reports missing names', () => {
  const plan = planCustomerImport([
    { Name: 'Ada Lopez', Email: 'ada@example.com' },
    { Name: 'Ada Again', Email: 'ada@example.com' },
    { Name: '', Email: '' },
  ], { full_name: 'Name', email: 'Email' }, ['ada@example.com']);
  assert.equal(plan.creates.length, 0);
  assert.equal(plan.duplicates.length, 2);
  assert.equal(plan.errors.length, 1);
});

test('invoice import preserves historical numbers and rejects overpayment', () => {
  const customers = new Map([['ada@example.com', { id: 4 }]]);
  const plan = planInvoiceImport([
    {
      Number: 'INV-8', Email: 'ada@example.com', Total: '150.00', Paid: '150.00', Date: '1/5/2024', Status: 'Paid',
    },
    {
      Number: 'INV-9', Email: 'ada@example.com', Total: '10.00', Paid: '12.00', Date: '2024-02-01', Status: 'Sent',
    },
  ], {
    number: 'Number', customer_email: 'Email', total: 'Total', amount_paid: 'Paid', invoice_date: 'Date', status: 'Status',
  }, [], customers);
  assert.equal(plan.creates.length, 1);
  assert.equal(plan.creates[0].number, 'INV-8');
  assert.equal(plan.creates[0].status, 'paid');
  assert.equal(plan.creates[0].invoiceDate, '2024-01-05');
  assert.equal(plan.errors.length, 1);
});

test('csv cells that look like formulas are escaped', () => {
  assert.equal(csvSafe('=2+2'), "'=2+2");
  assert.equal(csvSafe('Ada'), 'Ada');
});
