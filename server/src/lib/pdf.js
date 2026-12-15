const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const config = require('../config');
const { formatMoney, formatQty, UNIT_LABELS } = require('./calc');
const { formatDate } = require('./dates');
const { customerDisplayName, addressLines } = require('./validate');

function snapshotName(snapshot) {
  return customerDisplayName({
    first_name: snapshot.firstName,
    last_name: snapshot.lastName,
    company_name: snapshot.company,
  });
}

function drawWrapped(doc, text, x, y, width, options = {}) {
  const height = doc.heightOfString(text || '', { width, ...options });
  doc.text(text || '', x, y, { width, ...options });
  return height;
}

function buildPdf({ settings, doc, items, schedule, kind }) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'LETTER', margin: 48, bufferPages: true });
    const chunks = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('error', reject);
    pdf.on('end', () => resolve(Buffer.concat(chunks)));

    const pageWidth = pdf.page.width - 96;
    const currency = doc.currency || settings.currency || 'USD';
    const title = kind === 'estimate' ? 'ESTIMATE' : 'INVOICE';
    let y = 48;

    function footerSpace() {
      return pdf.page.height - 64;
    }

    function ensure(height) {
      if (y + height <= footerSpace()) return;
      pdf.addPage();
      y = 48;
    }

    pdf.rect(0, 0, pdf.page.width, 8).fill('#c9a227');
    pdf.fillColor('#1c1a19');
    const logo = logoFile(settings.logo_path);
    if (logo) pdf.image(logo, 48, 20, { fit: [132, 64] });
    pdf.font('Helvetica-Bold').fontSize(16).text(settings.company_name || 'Guerras Drywall Inc', logo ? 190 : 48, 28, { width: logo ? 160 : 280 });
    pdf.font('Helvetica').fontSize(9).fillColor('#4b4744');
    const companyLines = [
      settings.phone,
      settings.email,
      settings.website,
      addressLines({
        line1: settings.address_line1,
        line2: settings.address_line2,
        city: settings.city,
        state: settings.state,
        postal: settings.postal_code,
      }).join(', '),
      settings.license_number ? `License ${settings.license_number}` : '',
    ].filter(Boolean);
    pdf.text(companyLines.join('\n'), 360, 24, { width: 200, align: 'right' });
    y = 96;
    pdf.moveTo(48, y).lineTo(564, y).strokeColor('#c9a227').lineWidth(2).stroke();
    y += 18;
    pdf.fillColor('#1c1a19').font('Helvetica-Bold').fontSize(20).text(title, 48, y, { width: 250 });
    pdf.font('Helvetica').fontSize(11).text(doc.number, 48, y + 26);
    const dateLines = kind === 'estimate'
      ? [`Date: ${formatDate(doc.estimate_date)}`, doc.expiration_date ? `Expires: ${formatDate(doc.expiration_date)}` : '']
      : [`Date: ${formatDate(doc.invoice_date)}`, doc.due_date ? `Due: ${formatDate(doc.due_date)}` : ''];
    pdf.text(dateLines.filter(Boolean).join('\n'), 360, y, { width: 200, align: 'right' });
    y += 62;

    const snapshot = doc.customer_snapshot || {};
    pdf.font('Helvetica-Bold').fontSize(9).fillColor('#8a6410').text('BILL TO', 48, y);
    pdf.text('JOB SITE', 310, y);
    pdf.fillColor('#1c1a19').font('Helvetica').fontSize(10);
    const bill = [snapshotName(snapshot), snapshot.email, snapshot.phone, ...addressLines(snapshot.billing)].filter(Boolean).join('\n');
    const site = snapshot.jobSite
      ? [snapshot.jobSite.label, ...addressLines(snapshot.jobSite)].filter(Boolean).join('\n')
      : 'Same as billing address';
    const leftHeight = drawWrapped(pdf, bill, 48, y + 14, 240);
    const rightHeight = drawWrapped(pdf, site, 310, y + 14, 240);
    y += Math.max(leftHeight, rightHeight) + 28;
    if (doc.project_name) {
      ensure(36);
      pdf.font('Helvetica-Bold').text('Project', 48, y);
      pdf.font('Helvetica').text(doc.project_name, 120, y);
      y += 22;
    }

    function tableHeader() {
      ensure(28);
      pdf.rect(48, y, pageWidth, 22).fill('#1c1a19');
      pdf.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9);
      pdf.text('Description', 56, y + 6, { width: 250 });
      pdf.text('Qty', 310, y + 6, { width: 50, align: 'right' });
      pdf.text('Rate', 370, y + 6, { width: 70, align: 'right' });
      pdf.text('Amount', 450, y + 6, { width: 90, align: 'right' });
      pdf.fillColor('#1c1a19');
      y += 28;
    }

    tableHeader();
    items.forEach((item) => {
      const description = [item.name, item.description].filter(Boolean).join('\n');
      const rowHeight = Math.max(28, pdf.heightOfString(description, { width: 240 }) + 12);
      if (y + rowHeight > footerSpace()) {
        pdf.addPage();
        y = 48;
        tableHeader();
      }
      pdf.font('Helvetica').fontSize(10).fillColor('#1c1a19');
      pdf.text(description, 56, y, { width: 240 });
      pdf.text(formatQty(item.quantity), 310, y, { width: 50, align: 'right' });
      pdf.text(formatMoney(item.unit_price_cents, currency), 370, y, { width: 70, align: 'right' });
      pdf.text(formatMoney(item.line_total_cents, currency), 450, y, { width: 90, align: 'right' });
      pdf.fontSize(8).fillColor('#6b6560').text(UNIT_LABELS[item.unit] || item.unit, 310, y + 12, { width: 50, align: 'right' });
      y += rowHeight;
    });

    ensure(110);
    y += 8;
    const totals = [
      ['Subtotal', doc.subtotal_cents],
      ['Discount', -doc.discount_cents],
      [settings.tax_label || 'Tax', doc.tax_cents],
      ['Total', doc.total_cents],
    ];
    if (kind === 'invoice') {
      totals.push(['Paid', doc.amount_paid_cents]);
      totals.push(['Balance due', doc.balance_cents]);
    }
    totals.forEach(([label, amount], index) => {
      const bold = label === 'Total' || label === 'Balance due';
      pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 12 : 10);
      pdf.text(label, 360, y, { width: 90, align: 'right' });
      pdf.text(formatMoney(amount, currency), 450, y, { width: 90, align: 'right' });
      y += bold ? 20 : 16;
      if (index === 0) y += 0;
    });

    function section(label, text) {
      if (!text) return;
      ensure(40);
      y += 8;
      pdf.font('Helvetica-Bold').fontSize(10).fillColor('#1c1a19').text(label, 48, y);
      y += 14;
      const height = drawWrapped(pdf, text, 48, y, pageWidth);
      y += height + 8;
    }

    if (kind === 'estimate' && schedule.length) {
      const lines = schedule.map((row) => {
        const value = row.percent_bps != null ? `${(row.percent_bps / 100).toFixed(2).replace(/\.00$/, '')}%` : formatMoney(row.amount_cents, currency);
        return `${row.label}: ${value}`;
      }).join('\n');
      section('Payment schedule', lines);
    }
    section(kind === 'estimate' ? 'Scope of work' : 'Project description', kind === 'estimate' ? doc.scope_of_work : doc.description);
    section('Notes', doc.customer_notes);
    section('Payment instructions', doc.payment_instructions);
    section('Terms', doc.terms);
    if (kind === 'estimate') {
      section('Acceptance', 'Accepting this estimate records your approval of the price and scope above. It is not a construction contract.');
    }

    const range = pdf.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      pdf.switchToPage(range.start + i);
      pdf.font('Helvetica').fontSize(8).fillColor('#6b6560')
        .text(`${settings.company_name || ''} · Page ${i + 1} of ${range.count}`, 48, pdf.page.height - 42, { width: pageWidth, align: 'center' });
    }
    pdf.end();
  });
}

const defaultLogo = path.join(config.repoRoot, 'server/assets/gdi-logo.png');

function safeLogo(logoPath) {
  if (!logoPath || !/\.(png|jpe?g)$/i.test(logoPath)) return '';
  const resolved = path.resolve(logoPath);
  const root = path.resolve(config.uploadsDir);
  if (!resolved.startsWith(`${root}${path.sep}`)) return '';
  return fs.existsSync(resolved) ? resolved : '';
}

function logoFile(logoPath) {
  return safeLogo(logoPath) || (fs.existsSync(defaultLogo) ? defaultLogo : '');
}

module.exports = { buildPdf };
