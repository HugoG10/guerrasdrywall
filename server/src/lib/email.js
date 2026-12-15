const config = require('../config');

function emailConfigured() {
  return Boolean(config.emailFrom && (config.resendApiKey || config.smtp.host));
}

function providerName() {
  if (config.resendApiKey) return 'resend';
  if (config.smtp.host) return 'smtp';
  return '';
}

async function deliverEmail({ to, subject, html, text, attachments = [] }) {
  if (!config.emailFrom) {
    return { ok: false, reason: 'not_configured', error: 'EMAIL_FROM is not set.' };
  }
  if (config.resendApiKey) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.emailFrom,
        to: [to],
        subject,
        html,
        text,
        attachments: attachments.map((file) => ({
          filename: file.filename,
          content: file.content.toString('base64'),
        })),
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { ok: false, provider: 'resend', error: body.message || `Email provider returned ${response.status}.` };
    }
    return { ok: true, provider: 'resend', id: body.id || '' };
  }
  if (config.smtp.host) {
    const nodemailer = require('nodemailer');
    const transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
    const info = await transport.sendMail({
      from: config.emailFrom,
      to,
      subject,
      html,
      text,
      attachments: attachments.map((file) => ({ filename: file.filename, content: file.content })),
    });
    return { ok: true, provider: 'smtp', id: info.messageId || '' };
  }
  return { ok: false, reason: 'not_configured', error: 'No email provider is configured.' };
}

function documentEmail({ settings, doc, kind, message, link }) {
  const noun = kind === 'estimate' ? 'estimate' : 'invoice';
  const subject = `${settings.company_name} ${noun} ${doc.number}`;
  const text = [
    message,
    '',
    `View your ${noun}: ${link}`,
    'A PDF copy is attached.',
    '',
    settings.company_name,
    settings.phone,
    settings.email,
  ].filter(Boolean).join('\n');
  const html = `<!doctype html>
<html><body style="margin:0;background:#f7f4ee;font-family:Arial,sans-serif;color:#1c1a19;">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px;">
    <p style="letter-spacing:.14em;text-transform:uppercase;color:#a8841a;font-size:12px;">${escapeHtml(settings.company_name)}</p>
    <h1 style="font-size:28px;line-height:1.1;margin:8px 0 16px;">Your ${noun} ${escapeHtml(doc.number)}</h1>
    <p style="white-space:pre-wrap;line-height:1.5;">${escapeHtml(message)}</p>
    <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#c9a227;color:#1c1a19;text-decoration:none;font-weight:700;padding:12px 18px;">View ${noun}</a></p>
    <p style="color:#6b6560;font-size:14px;">A PDF copy is attached. This message was sent by ${escapeHtml(settings.company_name)}.</p>
  </div>
</body></html>`;
  return { subject, text, html };
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = { emailConfigured, providerName, deliverEmail, documentEmail };
