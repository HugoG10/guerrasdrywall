const crypto = require('crypto');
const { HttpError } = require('./httpError');
const { UNITS, percentToBps, dollarsToCents, parseQuantity } = require('./calc');

function clip(value, max, label) {
  const text = String(value == null ? '' : value).trim();
  if (text.length > max) throw new HttpError(400, `${label} must be ${max} characters or less.`);
  return text;
}

function optionalEmail(value) {
  const email = clip(value, 200, 'Email').toLowerCase();
  if (!email) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  return email;
}

function checked(value) {
  return value === 'on' || value === 'true' || value === '1' || value === true;
}

function requireId(value, label) {
  if (!/^\d+$/.test(String(value || ''))) throw new HttpError(400, `${label} is required.`);
  return Number(value);
}

function optionalId(value) {
  if (value == null || value === '') return null;
  if (!/^\d+$/.test(String(value))) throw new HttpError(400, 'Choose a valid record.');
  return Number(value);
}

function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function likePattern(value) {
  return `%${String(value).replace(/[\\%_]/g, '\\$&')}%`;
}

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function safeFilename(name) {
  const cleaned = String(name || 'document').replace(/[^A-Za-z0-9._-]/g, '');
  return cleaned || 'document';
}

function customerDisplayName(customer) {
  const person = [customer.first_name, customer.last_name].filter(Boolean).join(' ').trim();
  if (customer.company_name && person) return `${customer.company_name} (${person})`;
  return customer.company_name || person || 'Customer';
}

function addressLines(address) {
  if (!address) return [];
  const cityLine = [address.city || address.billing_city, address.state || address.billing_state, address.postal || address.postal_code || address.billing_postal].filter(Boolean).join(', ').replace(', ,', ',');
  return [address.line1 || address.billing_line1, address.line2 || address.billing_line2, cityLine, address.country && address.country !== 'US' ? address.country : '']
    .map((line) => String(line || '').trim())
    .filter(Boolean);
}

function snapshotFrom(customer, jobSite) {
  return {
    customerId: customer.id,
    firstName: customer.first_name,
    lastName: customer.last_name,
    company: customer.company_name,
    email: customer.email,
    phone: customer.phone,
    billing: {
      line1: customer.billing_line1,
      line2: customer.billing_line2,
      city: customer.billing_city,
      state: customer.billing_state,
      postal: customer.billing_postal,
      country: customer.billing_country,
    },
    jobSite: jobSite ? {
      id: jobSite.id,
      label: jobSite.label,
      line1: jobSite.line1,
      line2: jobSite.line2,
      city: jobSite.city,
      state: jobSite.state,
      postal: jobSite.postal_code,
      country: jobSite.country,
    } : null,
  };
}

function parseItems(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw || '[]');
  } catch {
    throw new HttpError(400, 'Line items could not be read. Save the page again.');
  }
  if (!Array.isArray(parsed) || parsed.length > 200) throw new HttpError(400, 'Add between 1 and 200 line items.');
  const items = [];
  parsed.forEach((item, index) => {
    const name = clip(item.name, 200, `Line ${index + 1} name`);
    const description = clip(item.description, 5000, `Line ${index + 1} description`);
    const priceBlank = item.unitPrice == null || String(item.unitPrice).trim() === '';
    if (!name && priceBlank && !description) return;
    if (!name) throw new HttpError(400, `Line ${index + 1} needs a name.`);
    const kind = item.kind === 'deduction' ? 'deduction' : 'item';
    let unitPriceCents = dollarsToCents(item.unitPrice);
    if (unitPriceCents > 100000000) throw new HttpError(400, 'A line price is too large.');
    if (kind === 'deduction') unitPriceCents = -Math.abs(unitPriceCents);
    const laborBlank = item.laborCost == null || String(item.laborCost).trim() === '';
    const materialBlank = item.materialCost == null || String(item.materialCost).trim() === '';
    items.push({
      sortOrder: items.length,
      serviceId: item.serviceId ? optionalId(item.serviceId) : null,
      name,
      description,
      quantity: kind === 'deduction' ? '1' : parseQuantity(item.quantity || '1'),
      unit: kind === 'deduction' ? 'flat' : (UNITS.includes(item.unit) ? item.unit : 'flat'),
      unitPriceCents,
      taxable: kind === 'deduction' ? false : checked(item.taxable),
      laborCostCents: laborBlank ? null : dollarsToCents(item.laborCost),
      materialCostCents: materialBlank ? null : dollarsToCents(item.materialCost),
      showCosts: checked(item.showCosts),
      kind,
    });
  });
  return items;
}

function parseSchedule(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw || '[]');
  } catch {
    throw new HttpError(400, 'Payment schedule could not be read.');
  }
  if (!Array.isArray(parsed)) return [];
  const rows = [];
  let mode = null;
  parsed.forEach((row) => {
    const label = clip(row.label, 120, 'Schedule label');
    const amountBlank = row.amount == null || String(row.amount).trim() === '';
    const percentBlank = row.percent == null || String(row.percent).trim() === '';
    if (!label && amountBlank && percentBlank) return;
    if (!label) throw new HttpError(400, 'Each payment schedule row needs a label.');
    if (!amountBlank && !percentBlank) throw new HttpError(400, 'Use either a percent or an amount on each schedule row.');
    const nextMode = amountBlank ? 'percent' : 'amount';
    if (mode && mode !== nextMode) throw new HttpError(400, 'Use percents or amounts for the whole payment schedule, not both.');
    mode = nextMode;
    rows.push({
      sortOrder: rows.length,
      label,
      percentBps: amountBlank ? percentToBps(row.percent) : null,
      amountCents: amountBlank ? null : dollarsToCents(row.amount),
    });
  });
  const percentSum = rows.reduce((sum, row) => sum + (row.percentBps || 0), 0);
  if (percentSum > 10000) throw new HttpError(400, 'Payment schedule percents cannot total more than 100.');
  return rows;
}

function csvSafe(value) {
  const text = value == null ? '' : String(value);
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

module.exports = {
  clip,
  optionalEmail,
  checked,
  requireId,
  optionalId,
  jsonForScript,
  likePattern,
  newToken,
  safeFilename,
  customerDisplayName,
  addressLines,
  snapshotFrom,
  parseItems,
  parseSchedule,
  csvSafe,
};
