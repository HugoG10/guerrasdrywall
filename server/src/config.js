const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProd = NODE_ENV === 'production';

function required(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. Copy server/.env.example to server/.env and set it.`);
    process.exit(1);
  }
  return value;
}

if (isProd) {
  const secret = process.env.SESSION_SECRET || '';
  if (secret.length < 32) {
    console.error('SESSION_SECRET must be at least 32 characters in production.');
    process.exit(1);
  }
}

const config = {
  env: NODE_ENV,
  isProd,
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || '',
  sessionSecret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
  trustProxy: process.env.TRUST_PROXY === '1',
  appBaseUrl: (process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, ''),
  emailFrom: process.env.EMAIL_FROM || '',
  resendApiKey: process.env.RESEND_API_KEY || '',
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
  },
  repoRoot: path.join(__dirname, '../..'),
  uploadsDir: path.join(__dirname, '../uploads'),
  requireDatabaseUrl() {
    if (!this.databaseUrl) required('DATABASE_URL');
    return this.databaseUrl;
  },
};

module.exports = config;
