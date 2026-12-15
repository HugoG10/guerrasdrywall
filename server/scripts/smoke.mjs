import crypto from 'node:crypto';
const base = process.env.APP_BASE_URL || 'http://localhost:3000';
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;
if (!email || !password) {
  console.error('Set SMOKE_EMAIL and SMOKE_PASSWORD.');
  process.exit(1);
}
const jar = new Map();

function cookieHeader() {
  return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
}

async function request(path, { method = 'GET', body, form, headers = {}, redirect = 'manual' } = {}) {
  const response = await fetch(base + path, {
    method,
    redirect,
    headers: { cookie: cookieHeader(), ...headers },
    body: form || body,
  });
  const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  setCookies.forEach((line) => {
    const pair = line.split(';')[0];
    const index = pair.indexOf('=');
    jar.set(pair.slice(0, index), pair.slice(index + 1));
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, location: response.headers.get('location') };
}

function csrf(html) {
  const match = html.match(/name="_csrf" value="([^"]+)"/);
  if (!match) throw new Error('missing csrf');
  return match[1];
}

function fail(message, extra) {
  console.error('FAIL', message);
  if (extra) console.error(String(extra).slice(0, 800));
  process.exitCode = 1;
}

function assert(condition, message, extra) {
  if (!condition) fail(message, extra);
  else console.log('ok', message);
}

async function main() {
  const health = await request('/health');
  assert(health.status === 200 && health.text.includes('"ok":true'), 'health', health.text);

  const home = await request('/');
  assert(home.status === 200 && home.text.includes('Professional Drywall'), 'public home', home.status);
  const contact = await request('/contact.html');
  assert(contact.status === 200 && contact.text.includes('formspree.io'), 'contact form still posts to Formspree');
  const hidden = await request('/server/src/index.js');
  assert(hidden.status === 404, 'server source is not public', hidden.status);
  const envFile = await request('/server/.env');
  assert(envFile.status === 404, '.env is not public', envFile.status);

  const blocked = await request('/admin/customers');
  assert(blocked.status === 302 && blocked.location === '/admin/login', 'admin requires login', blocked.location);

  const loginPage = await request('/admin/login');
  assert(loginPage.status === 200, 'login page', loginPage.status);
  const bad = await request('/admin/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: csrf(loginPage.text), email, password: 'wrong-password-xx' }),
  });
  assert(bad.status === 401, 'bad password rejected', bad.status);

  const login = await request('/admin/login');
  const session = await request('/admin/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: csrf(login.text), email, password }),
  });
  assert(session.status === 302 && session.location === '/admin', 'login', session.status + ' ' + session.location);

  const pages = ['/admin', '/admin/customers', '/admin/services', '/admin/estimates', '/admin/invoices', '/admin/payments', '/admin/reports', '/admin/settings', '/admin/import'];
  for (const path of pages) {
    const page = await request(path);
    assert(page.status === 200 && !page.text.includes('Something went wrong'), path, page.status + ' ' + page.text.slice(0, 200));
  }
  const services = await request('/admin/services');
  assert(services.text.includes('Drywall installation') && services.text.includes('Not set'), 'catalog has names and no prices');

  let page = await request('/admin/customers/new');
  let created = await request('/admin/customers', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      _csrf: csrf(page.text),
      first_name: 'Ada',
      last_name: 'Lovelace',
      company_name: '',
      email: 'ada@example.com',
      phone: '909-555-0100',
      billing_line1: '1 Main St',
      billing_city: 'Riverside',
      billing_state: 'CA',
      billing_postal: '92501',
      billing_country: 'US',
      notes: 'office note',
    }),
  });
  assert(created.status === 302 && /\/admin\/customers\/\d+$/.test(created.location || ''), 'customer created', created.location);
  const customerId = created.location.split('/').pop();
  page = await request(`/admin/customers/${customerId}`);
  assert(page.status === 200 && page.text.includes('Ada'), 'customer page', page.status);
  const site = await request(`/admin/customers/${customerId}/job-sites`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      _csrf: csrf(page.text),
      label: 'Kitchen',
      line1: '9 Job St',
      city: 'Riverside',
      state: 'CA',
      postal_code: '92501',
      country: 'US',
    }),
  });
  assert(site.status === 302, 'job site added', site.status);

  page = await request('/admin/estimates/new?customer=' + customerId);
  const items = JSON.stringify([
    { name: 'Hang', description: 'Walls', quantity: '2', unit: 'sq_ft', unitPrice: '10.00', taxable: true, showCosts: true, laborCost: '3.00', materialCost: '2.00', kind: 'item' },
    { name: 'Patch', description: '', quantity: '1', unit: 'flat', unitPrice: '5.00', taxable: false, kind: 'item' },
  ]);
  const createKey = crypto.randomBytes(16).toString('hex');
  const estimate = await request('/admin/estimates', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      _csrf: csrf(page.text),
      idempotency_key: createKey,
      customer_id: customerId,
      project_name: 'Kitchen',
      estimate_date: '2026-12-14',
      expiration_date: '2027-01-13',
      scope_of_work: 'Hang and patch.',
      discount_type: 'percent',
      discount_percent: '10',
      tax_percent: '8',
      customer_notes: 'Gate code',
      internal_notes: 'SECRET-MARGIN-991',
      terms: 'Not a construction contract.',
      items_json: items,
      schedule_json: '[]',
    }),
  });
  assert(estimate.status === 302, 'estimate saved', estimate.status + ' ' + estimate.text.slice(0, 400));
  const estimateId = (estimate.location || '').split('/').pop();
  const again = await request('/admin/estimates', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      _csrf: csrf((await request('/admin/estimates/new')).text),
      idempotency_key: createKey,
      customer_id: customerId,
      project_name: 'Kitchen duplicate submit',
      estimate_date: '2026-12-14',
      discount_type: 'none',
      items_json: items,
      schedule_json: '[]',
    }),
  });
  assert(again.location === `/admin/estimates/${estimateId}`, 'duplicate submit does not create a second estimate', again.location);

  const pdf = await request(`/admin/estimates/${estimateId}/pdf`);
  assert(pdf.status === 200 && pdf.text.startsWith('%PDF-') && !pdf.text.includes('SECRET-MARGIN-991'), 'pdf hides internal notes', pdf.status);
  const show = await request(`/admin/estimates/${estimateId}`);
  assert(show.text.includes('SECRET-MARGIN-991') && show.text.includes('$23.94'), 'office shows total and internal note', show.status);

  const draftLink = show.text.match(/value="(http:\/\/localhost:3000\/d\/[^"]+)"/);
  assert(draftLink, 'customer link is shown');
  const tokenPath = new URL(draftLink[1]).pathname;
  const hiddenDraft = await request(tokenPath);
  assert(hiddenDraft.status === 404, 'draft link is not public', hiddenDraft.status);

  const sent = await request(`/admin/estimates/${estimateId}/mark-sent`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: csrf(show.text) }),
  });
  assert(sent.status === 302, 'link activated', sent.status);
  const pub = await request(tokenPath);
  assert(pub.status === 200 && pub.text.includes('not a construction contract') && !pub.text.includes('SECRET-MARGIN-991') && !pub.text.includes('3.00'), 'public estimate hides private fields', pub.status);

  const renamed = await request(`/admin/customers/${customerId}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      _csrf: csrf((await request(`/admin/customers/${customerId}/edit`)).text),
      first_name: 'Ada',
      last_name: 'Changed',
      email: 'ada@example.com',
      billing_country: 'US',
    }),
  });
  assert(renamed.status === 302, 'customer renamed', renamed.status);
  const still = await request(tokenPath);
  assert(still.text.includes('Lovelace') && !still.text.includes('Changed'), 'sent estimate keeps the original customer name');

  const noCheck = await request(`${tokenPath}/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: csrf(still.text), name: 'Ada Lovelace' }),
  });
  assert(noCheck.status === 400, 'acceptance requires the checkbox', noCheck.status);
  const accepted = await request(`${tokenPath}/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: csrf(still.text), name: 'Ada Lovelace', acknowledge: 'on' }),
  });
  assert(accepted.status === 302, 'estimate accepted', accepted.status + ' ' + accepted.text.slice(0, 300));
  const after = await request(tokenPath);
  assert(after.text.includes('Ada Lovelace') && after.text.includes('Accepted by'), 'acceptance is recorded');

  const office = await request(`/admin/estimates/${estimateId}`);
  const converted = await request(`/admin/estimates/${estimateId}/convert`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: csrf(office.text), billing_type: 'standard', idempotency_key: crypto.randomBytes(16).toString('hex') }),
  });
  assert(converted.status === 302 && /\/admin\/invoices\/\d+$/.test(converted.location || ''), 'converted to invoice', converted.location);
  const invoiceId = converted.location.split('/').pop();
  const invoice = await request(`/admin/invoices/${invoiceId}`);
  assert(invoice.text.includes('$23.94') && invoice.text.includes('SECRET-MARGIN-991'), 'invoice copied the estimate total');
  const sentInvoice = await request(`/admin/invoices/${invoiceId}/mark-sent`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: csrf(invoice.text) }),
  });
  assert(sentInvoice.status === 302, 'invoice link activated', sentInvoice.status);
  const pay = await request(`/admin/invoices/${invoiceId}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      _csrf: csrf((await request(`/admin/invoices/${invoiceId}`)).text),
      amount: '10.00',
      paid_on: '2026-12-14',
      method: 'zelle',
      entry_type: 'payment',
      reference: 'zelle-1',
      notes: 'deposit',
    }),
  });
  assert(pay.status === 302, 'partial payment', pay.status + ' ' + pay.text.slice(0, 300));
  const open = await request(`/admin/invoices/${invoiceId}`);
  assert(open.text.includes('$13.94'), 'balance after partial payment', open.text.includes('Balance') ? 'has balance' : open.text.slice(0, 200));
  const over = await request(`/admin/invoices/${invoiceId}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      _csrf: csrf(open.text),
      amount: '100.00',
      paid_on: '2026-12-14',
      method: 'cash',
      entry_type: 'payment',
    }),
  });
  assert(over.status === 400, 'overpayment rejected', over.status);
  const rest = await request(`/admin/invoices/${invoiceId}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      _csrf: csrf((await request(`/admin/invoices/${invoiceId}`)).text),
      amount: '13.94',
      paid_on: '2026-12-14',
      method: 'check',
      entry_type: 'payment',
    }),
  });
  assert(rest.status === 302, 'final payment', rest.status);
  const paid = await request(`/admin/invoices/${invoiceId}`);
  assert(paid.text.includes('Paid') && paid.text.includes('$0.00'), 'invoice paid in full');
  const csv = await request('/admin/reports/export.csv?report=invoices&from=2026-01-01&to=2026-12-31');
  assert(csv.status === 200 && csv.text.includes('INV-'), 'invoice csv export', csv.text.slice(0, 200));
  const setup = await request('/admin/setup');
  assert(setup.status === 404, 'setup closes after the first owner', setup.status);

  if (process.exitCode) console.error('SMOKE FAILED');
  else console.log('SMOKE PASSED');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
