const crypto = require('crypto');

function tokensMatch(leftValue, rightValue) {
  const left = Buffer.from(String(leftValue || ''));
  const right = Buffer.from(String(rightValue || ''));
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function ensureCsrf(req, res, next) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  res.locals.csrfToken = req.session.csrfToken;
  next();
}

function verifyCsrf(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if ((req.get('content-type') || '').startsWith('multipart/form-data')) return next();
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token');
  if (!tokensMatch(sent, req.session.csrfToken)) {
    return res.status(403).type('text').send('This form expired. Go back, refresh the page, and try again.');
  }
  return next();
}

function verifyMultipartCsrf(req, res, next) {
  const sent = req.body && req.body._csrf;
  if (!tokensMatch(sent, req.session.csrfToken)) {
    return res.status(403).type('text').send('This form expired. Go back, refresh the page, and try again.');
  }
  return next();
}

module.exports = { ensureCsrf, verifyCsrf, verifyMultipartCsrf };
