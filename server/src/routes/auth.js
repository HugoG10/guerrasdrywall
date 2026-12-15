const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db/pool');
const { wrap } = require('./http');
const { HttpError } = require('../lib/httpError');
const { optionalEmail, clip } = require('../lib/validate');

const router = express.Router();
const dummyHash = bcrypt.hashSync('not-a-real-password', 12);

function cleanPassword(password) {
  const value = String(password || '');
  if (value.length < 12 || value.length > 200) {
    throw new HttpError(400, 'Use a password between 12 and 200 characters.');
  }
  return value;
}

async function userCount() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM users');
  return rows[0].count;
}

router.get('/setup', wrap(async (req, res) => {
  if (await userCount()) return res.status(404).render('error', { title: 'Not found', message: 'Setup is already complete.', status: 404 });
  res.render('auth', { title: 'Create owner login', mode: 'setup', error: '' });
}));

router.post('/setup', wrap(async (req, res) => {
  if (await userCount()) return res.status(404).render('error', { title: 'Not found', message: 'Setup is already complete.', status: 404 });
  try {
    const email = optionalEmail(req.body.email);
    const name = clip(req.body.name, 80, 'Name');
    const password = cleanPassword(req.body.password);
    if (!email) throw new HttpError(400, 'Email is required.');
    if (name.length < 2) throw new HttpError(400, 'Enter your name.');
    const passwordHash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      'INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3) RETURNING id',
      [email, passwordHash, name],
    );
    req.session.regenerate((error) => {
      if (error) return res.status(500).send('Could not start a session.');
      req.session.userId = rows[0].id;
      req.session.save(() => res.redirect('/admin'));
    });
  } catch (error) {
    if (!(error instanceof HttpError) && error.code !== '23505') throw error;
    res.status(400).render('auth', {
      title: 'Create owner login',
      mode: 'setup',
      error: error.code === '23505' ? 'That email is already in use.' : error.message,
    });
  }
}));

router.get('/login', wrap(async (req, res) => {
  if (req.session.userId) return res.redirect('/admin');
  if (!(await userCount())) return res.redirect('/admin/setup');
  res.render('auth', { title: 'Log in', mode: 'login', error: '' });
}));

router.post('/login', wrap(async (req, res) => {
  let email = '';
  try {
    email = optionalEmail(req.body.email || '');
  } catch {
    email = '';
  }
  const password = String(req.body.password || '');
  const { rows } = email
    ? await pool.query('SELECT * FROM users WHERE email = $1', [email])
    : { rows: [] };
  const user = rows[0];
  const match = await bcrypt.compare(password, user ? user.password_hash : dummyHash);
  if (!user || !match) {
    await pool.query(
      `INSERT INTO audit_logs (action, details, ip, user_agent) VALUES ('auth.failed', $1::jsonb, $2, $3)`,
      [JSON.stringify({ email: email || '' }), req.ip, String(req.get('user-agent') || '').slice(0, 300)],
    );
    return res.status(401).render('auth', { title: 'Log in', mode: 'login', error: 'Email or password is incorrect.' });
  }
  await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  req.session.regenerate((error) => {
    if (error) return res.status(500).send('Could not start a session.');
    req.session.userId = user.id;
    req.session.save(() => res.redirect('/admin'));
  });
}));

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/admin/login'));
});

module.exports = router;
