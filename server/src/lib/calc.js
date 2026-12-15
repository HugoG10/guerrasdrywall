const Decimal = require('decimal.js');
const { HttpError } = require('./httpError');

const UNITS = ['sq_ft', 'lin_ft', 'sheet', 'hour', 'day', 'flat', 'each'];

const UNIT_LABELS = {
  sq_ft: 'sq ft',
  lin_ft: 'lin ft',
  sheet: 'sheets',
  hour: 'hours',
  day: 'days',
  flat: 'flat rate',
  each: 'each',
};

const PAYMENT_METHODS = ['cash', 'check', 'zelle', 'ach', 'credit_card', 'other'];

const METHOD_LABELS = {
  cash: 'Cash',
  check: 'Check',
  zelle: 'Zelle',
  ach: 'ACH',
  credit_card: 'Credit card',
  other: 'Other',
};

const BILLING_TYPES = ['standard', 'deposit', 'progress', 'change_order', 'final'];

const BILLING_LABELS = {
  standard: 'Standard',
  deposit: 'Deposit',
  progress: 'Progress',
  change_order: 'Change order',
  final: 'Final',
};

function formatMoney(cents, currency = 'USD') {
  const amount = (Number(cents) || 0) / 100;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
}

function formatQty(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(number);
}

function dollarsToCents(input, { allowBlank = false, allowNegative = false } = {}) {
  if (input == null || String(input).trim() === '') {
    if (allowBlank) return null;
    throw new HttpError(400, 'Enter an amount.');
  }
  const cleaned = String(input).trim().replace(/[$,\s]/g, '');
  const pattern = allowNegative ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/;
  if (!pattern.test(cleaned)) throw new HttpError(400, 'Enter an amount like 1250.00.');
  const cents = new Decimal(cleaned).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  if (!Number.isSafeInteger(cents)) throw new HttpError(400, 'That amount is too large.');
  return cents;
}

function percentToBps(input) {
  if (input == null || String(input).trim() === '') return null;
  const cleaned = String(input).trim().replace('%', '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new HttpError(400, 'Enter a percent like 8.25, or leave it blank.');
  }
  const bps = new Decimal(cleaned).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
  if (bps > 10000) throw new HttpError(400, 'Percent cannot be more than 100.');
  return bps;
}

function bpsToPercent(bps) {
  if (bps == null || bps === '') return '';
  return new Decimal(bps).dividedBy(100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function parseQuantity(input) {
  const cleaned = String(input == null ? '' : input).trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) throw new HttpError(400, 'Enter a quantity greater than zero.');
  const quantity = new Decimal(cleaned);
  if (quantity.lte(0) || quantity.gte(10000000)) throw new HttpError(400, 'Quantity is out of range.');
  return quantity.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

function lineTotalCents(quantity, unitPriceCents) {
  return new Decimal(quantity)
    .times(unitPriceCents)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber();
}

function percentOfCents(amountCents, bps) {
  if (!bps || !amountCents) return 0;
  const negative = amountCents < 0;
  const result = Math.round((Math.abs(amountCents) * bps) / 10000);
  return negative ? -result : result;
}

function allocateDiscount(lines, discountCents) {
  const positiveIndexes = [];
  let positiveSubtotal = 0;
  lines.forEach((line, index) => {
    if (line.lineTotalCents > 0) {
      positiveIndexes.push(index);
      positiveSubtotal += line.lineTotalCents;
    }
  });
  const allocations = lines.map(() => 0);
  const discount = Math.min(Math.max(discountCents, 0), positiveSubtotal);
  if (!discount || !positiveSubtotal) return allocations;
  const parts = positiveIndexes.map((index) => {
    const numer = discount * lines[index].lineTotalCents;
    return { index, base: Math.floor(numer / positiveSubtotal), rem: numer % positiveSubtotal };
  });
  let left = discount - parts.reduce((sum, part) => sum + part.base, 0);
  parts.sort((a, b) => b.rem - a.rem || a.index - b.index);
  parts.forEach((part) => {
    allocations[part.index] = part.base;
  });
  for (let i = 0; i < left; i += 1) allocations[parts[i].index] += 1;
  return allocations;
}

function calculateDocument({ items, discountType = 'none', discountBps = null, discountFixedCents = null, taxBps = null }) {
  const priced = items.map((item) => ({
    ...item,
    lineTotalCents: lineTotalCents(item.quantity, item.unitPriceCents),
  }));
  const subtotalCents = priced.reduce((sum, item) => sum + item.lineTotalCents, 0);
  const positiveSubtotal = priced.reduce((sum, item) => sum + Math.max(item.lineTotalCents, 0), 0);
  let discountCents = 0;
  if (discountType === 'percent' && discountBps) discountCents = percentOfCents(positiveSubtotal, discountBps);
  if (discountType === 'fixed' && discountFixedCents) discountCents = Math.min(discountFixedCents, positiveSubtotal);
  if (discountCents > positiveSubtotal) {
    throw new HttpError(400, 'Discount cannot be larger than the subtotal.');
  }
  const allocations = allocateDiscount(priced, discountCents);
  let taxableCents = 0;
  let deductionCents = 0;
  priced.forEach((item, index) => {
    if (item.lineTotalCents < 0) deductionCents += -item.lineTotalCents;
    if (item.taxable) taxableCents += item.lineTotalCents - allocations[index];
  });
  taxableCents = Math.max(0, taxableCents - deductionCents);
  const taxCents = percentOfCents(taxableCents, taxBps || 0);
  const totalCents = subtotalCents - discountCents + taxCents;
  if (!Number.isSafeInteger(totalCents)) throw new HttpError(400, 'Document total is out of range.');
  return {
    items: priced.map((item, index) => ({ ...item, discountCents: allocations[index] })),
    subtotalCents,
    discountCents,
    taxableCents,
    taxCents,
    totalCents,
  };
}

function effectiveEstimateStatus(estimate, todayIso) {
  if (['draft', 'accepted', 'declined', 'converted'].includes(estimate.status)) return estimate.status;
  if (['sent', 'viewed'].includes(estimate.status) && estimate.expiration_date && estimate.expiration_date < todayIso) {
    return 'expired';
  }
  return estimate.status;
}

function effectiveInvoiceStatus(invoice, todayIso) {
  if (['draft', 'void', 'paid'].includes(invoice.status)) return invoice.status;
  const overdue = invoice.balance_cents > 0 && invoice.due_date && invoice.due_date < todayIso;
  if (overdue && invoice.amount_paid_cents > 0) return 'overdue_partial';
  if (overdue) return 'overdue';
  if (invoice.amount_paid_cents > 0 && invoice.balance_cents > 0) return 'partially_paid';
  return invoice.status;
}

const ESTIMATE_LABELS = {
  draft: 'Draft',
  sent: 'Sent',
  viewed: 'Viewed',
  accepted: 'Accepted',
  declined: 'Declined',
  expired: 'Expired',
  converted: 'Converted',
};

const INVOICE_LABELS = {
  draft: 'Draft',
  sent: 'Sent',
  viewed: 'Viewed',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  overdue: 'Overdue',
  overdue_partial: 'Overdue, partially paid',
  void: 'Void',
};

function normalizeMethod(value) {
  const text = String(value || '').toLowerCase();
  if (text.includes('zelle')) return 'zelle';
  if (text.includes('cash')) return 'cash';
  if (text.includes('check') || text.includes('cheque')) return 'check';
  if (text.includes('ach') || text.includes('bank')) return 'ach';
  if (text.includes('card') || text.includes('credit') || text.includes('visa') || text.includes('stripe')) return 'credit_card';
  return 'other';
}

module.exports = {
  UNITS,
  UNIT_LABELS,
  PAYMENT_METHODS,
  METHOD_LABELS,
  BILLING_TYPES,
  BILLING_LABELS,
  ESTIMATE_LABELS,
  INVOICE_LABELS,
  formatMoney,
  formatQty,
  dollarsToCents,
  percentToBps,
  bpsToPercent,
  parseQuantity,
  lineTotalCents,
  percentOfCents,
  allocateDiscount,
  calculateDocument,
  effectiveEstimateStatus,
  effectiveInvoiceStatus,
  normalizeMethod,
};
