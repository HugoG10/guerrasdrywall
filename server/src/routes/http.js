function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function redirectWith(req, res, url, message, type = 'success') {
  req.session.toast = { type, message };
  req.session.save(() => res.redirect(url));
}

function parseJson(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function pageNumber(value) {
  const page = Number(value || 1);
  return Number.isInteger(page) && page > 0 && page < 10000 ? page : 1;
}

module.exports = { wrap, redirectWith, parseJson, pageNumber };
