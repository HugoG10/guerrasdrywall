const { dollarsToCents } = require('./calc');
const { parseFlexibleDate } = require('./dates');
const { optionalEmail, clip } = require('./validate');

function cell(row, mapping, field) {
  const header = mapping[field];
  if (!header) return '';
  return row[header] == null ? '' : String(row[header]).trim();
}

function splitName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

function planCustomerImport(rows, mapping, existingEmails) {
  const errors = [];
  const duplicates = [];
  const creates = [];
  const seen = new Set(existingEmails.map((email) => email.toLowerCase()));
  rows.forEach((row, index) => {
    const line = index + 2;
    try {
      const named = splitName(cell(row, mapping, 'full_name'));
      const customer = {
        firstName: clip(cell(row, mapping, 'first_name') || named.firstName, 80, 'First name'),
        lastName: clip(cell(row, mapping, 'last_name') || named.lastName, 80, 'Last name'),
        company: clip(cell(row, mapping, 'company'), 160, 'Company'),
        email: optionalEmail(cell(row, mapping, 'email')),
        phone: clip(cell(row, mapping, 'phone'), 40, 'Phone'),
        billingLine1: clip(cell(row, mapping, 'billing_line1'), 160, 'Address'),
        billingCity: clip(cell(row, mapping, 'billing_city'), 80, 'City'),
        billingState: clip(cell(row, mapping, 'billing_state'), 40, 'State'),
        billingPostal: clip(cell(row, mapping, 'billing_postal'), 20, 'Postal code'),
        notes: clip(cell(row, mapping, 'notes'), 5000, 'Notes'),
      };
      if (!customer.firstName && !customer.lastName && !customer.company) {
        errors.push({ line, message: 'Customer needs a name or company.' });
        return;
      }
      if (customer.email && seen.has(customer.email)) {
        duplicates.push({ line, message: `Customer ${customer.email} already exists and will be skipped.` });
        return;
      }
      if (customer.email) seen.add(customer.email);
      creates.push(customer);
    } catch (error) {
      errors.push({ line, message: error.message });
    }
  });
  return { errors, duplicates, creates };
}

function mapStatus(value) {
  const text = String(value || '').toLowerCase();
  if (text.includes('void')) return 'void';
  if (text.includes('draft')) return 'draft';
  if (text.includes('paid') && text.includes('partial')) return 'sent';
  if (text === 'paid' || text.includes('paid')) return 'paid';
  if (text.includes('view')) return 'viewed';
  return 'sent';
}

function planInvoiceImport(rows, mapping, existingNumbers, customersByEmail) {
  const errors = [];
  const duplicates = [];
  const creates = [];
  const seen = new Set(existingNumbers.map((number) => number.toLowerCase()));
  rows.forEach((row, index) => {
    const line = index + 2;
    try {
      const number = clip(cell(row, mapping, 'number'), 40, 'Invoice number');
      if (!number) {
        errors.push({ line, message: 'Invoice number is required.' });
        return;
      }
      if (seen.has(number.toLowerCase())) {
        duplicates.push({ line, message: `Invoice ${number} already exists and will be skipped.` });
        return;
      }
      const email = optionalEmail(cell(row, mapping, 'customer_email'));
      const customerName = clip(cell(row, mapping, 'customer_name'), 200, 'Customer');
      const customer = email ? customersByEmail.get(email) : null;
      if (!customer && !customerName) {
        errors.push({ line, message: 'Invoice needs a customer email that matches a customer, or a customer name.' });
        return;
      }
      const total = dollarsToCents(cell(row, mapping, 'total') || '0');
      if (total < 0) {
        errors.push({ line, message: 'Invoice total cannot be negative.' });
        return;
      }
      const paidRaw = cell(row, mapping, 'amount_paid');
      const amountPaid = paidRaw ? dollarsToCents(paidRaw) : 0;
      if (amountPaid > total) {
        errors.push({ line, message: 'Amount paid cannot be more than the invoice total.' });
        return;
      }
      const status = mapStatus(cell(row, mapping, 'status'));
      if (status === 'void' && amountPaid > 0) {
        errors.push({ line, message: 'A void invoice cannot include a payment. Refund it before import or remove the payment.' });
        return;
      }
      const invoiceDate = parseFlexibleDate(cell(row, mapping, 'invoice_date'));
      if (!invoiceDate) {
        errors.push({ line, message: 'Invoice date must be YYYY-MM-DD or M/D/YYYY.' });
        return;
      }
      const dueDate = parseFlexibleDate(cell(row, mapping, 'due_date'));
      seen.add(number.toLowerCase());
      creates.push({
        number,
        email,
        customerName,
        customerId: customer ? customer.id : null,
        invoiceDate,
        dueDate,
        totalCents: total,
        amountPaidCents: amountPaid,
        status,
        projectName: clip(cell(row, mapping, 'project'), 200, 'Project'),
        notes: clip(cell(row, mapping, 'notes'), 5000, 'Notes'),
      });
    } catch (error) {
      errors.push({ line, message: error.message });
    }
  });
  return { errors, duplicates, creates };
}

function planPaymentImport(rows, mapping, invoicesByNumber) {
  const errors = [];
  const duplicates = [];
  const creates = [];
  const projected = new Map();
  rows.forEach((row, index) => {
    const line = index + 2;
    try {
      const number = clip(cell(row, mapping, 'invoice_number'), 40, 'Invoice number');
      const invoice = invoicesByNumber.get(number.toLowerCase());
      if (!invoice) {
        errors.push({ line, message: `No invoice found for ${number || 'a blank invoice number'}.` });
        return;
      }
      if (invoice.status === 'void' || invoice.status === 'draft') {
        errors.push({ line, message: `Invoice ${number} cannot receive a payment.` });
        return;
      }
      const amountCents = dollarsToCents(cell(row, mapping, 'amount'));
      const paidOn = parseFlexibleDate(cell(row, mapping, 'paid_on'));
      if (!paidOn) {
        errors.push({ line, message: 'Payment date must be YYYY-MM-DD or M/D/YYYY.' });
        return;
      }
      const reference = clip(cell(row, mapping, 'reference'), 80, 'Reference') || 'wave-import';
      const duplicate = (invoice.payments || []).some((payment) => (
        payment.amount_cents === amountCents && payment.paid_on === paidOn && payment.reference === reference
      ));
      if (duplicate) {
        duplicates.push({ line, message: `Payment on ${number} for this date and amount already exists.` });
        return;
      }
      const soFar = projected.has(invoice.id) ? projected.get(invoice.id) : invoice.amount_paid_cents;
      const next = soFar + amountCents;
      if (next < 0 || next > invoice.total_cents) {
        errors.push({ line, message: `Payment on ${number} would exceed the invoice balance or refund too much.` });
        return;
      }
      projected.set(invoice.id, next);
      creates.push({
        invoiceId: invoice.id,
        invoiceNumber: number,
        amountCents,
        paidOn,
        method: cell(row, mapping, 'method'),
        reference,
        notes: clip(cell(row, mapping, 'notes'), 2000, 'Notes'),
      });
    } catch (error) {
      errors.push({ line, message: error.message });
    }
  });
  return { errors, duplicates, creates };
}

module.exports = { planCustomerImport, planInvoiceImport, planPaymentImport };
