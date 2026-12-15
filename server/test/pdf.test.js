const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildPdf } = require('../src/lib/pdf');

test('estimate pdf is a multi-page-capable document', async () => {
  const items = Array.from({ length: 40 }, (_, index) => ({
    name: `Drywall hanging ${index + 1}`,
    description: 'Hang, tape, and finish the wall. '.repeat(8),
    quantity: '125.5',
    unit: 'sq_ft',
    unit_price_cents: 250,
    line_total_cents: 31375,
    taxable: false,
  }));
  const pdf = await buildPdf({
    settings: {
      company_name: 'Guerras Drywall Inc',
      phone: '(909) 761-1858',
      email: 'guerrasdrywallinc@gmail.com',
      website: 'https://guerrasdrywall.com',
      address_line1: '',
      city: '',
      state: '',
      postal_code: '',
      license_number: '',
      currency: 'USD',
      tax_label: 'Tax',
      payment_instructions: 'Pay by Zelle or check.',
    },
    doc: {
      number: 'EST-1001',
      project_name: 'Kitchen',
      estimate_date: '2026-12-14',
      expiration_date: '2027-01-13',
      scope_of_work: 'Hang and finish the kitchen.',
      customer_notes: 'Access from the side gate.',
      terms: 'Accepting this estimate is not a construction contract.',
      subtotal_cents: 1255000,
      discount_cents: 0,
      tax_cents: 0,
      total_cents: 1255000,
      currency: 'USD',
      customer_snapshot: {
        firstName: 'Ada',
        lastName: 'Lovelace',
        company: '',
        email: 'ada@example.com',
        phone: '909-555-0100',
        billing: { line1: '1 Main St', city: 'Riverside', state: 'CA', postal: '92501' },
        jobSite: { label: 'Kitchen', line1: '9 Job St', city: 'Riverside', state: 'CA', postal: '92501' },
      },
    },
    items,
    schedule: [{ label: 'Deposit', percent_bps: 5000, amount_cents: null }],
    kind: 'estimate',
  });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 2000);
  assert.match(pdf.toString('latin1'), /\/Subtype\s*\/Image/);
});
