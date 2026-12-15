const { DateTime } = require('luxon');

function today(timeZone) {
  return DateTime.now().setZone(timeZone || 'America/Los_Angeles').toISODate();
}

function addDays(isoDate, days, timeZone) {
  return DateTime.fromISO(isoDate, { zone: timeZone || 'America/Los_Angeles' })
    .plus({ days: Number(days) || 0 })
    .toISODate();
}

function formatDate(isoDate) {
  if (!isoDate) return '';
  const [year, month, day] = String(isoDate).slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[month - 1]} ${day}, ${year}`;
}

function parseFlexibleDate(value) {
  if (value == null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  let iso = null;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) iso = raw.slice(0, 10);
  const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slash) iso = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  if (!iso) return null;
  const dt = DateTime.fromISO(iso);
  if (!dt.isValid || dt.toISODate() !== iso) return null;
  return iso;
}

function monthKeys(timeZone, count = 12) {
  const start = DateTime.now().setZone(timeZone || 'America/Los_Angeles').startOf('month');
  const months = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const month = start.minus({ months: i });
    months.push({
      key: month.toFormat('yyyy-MM'),
      label: month.toFormat('LLL'),
      start: month.toISODate(),
      end: month.endOf('month').toISODate(),
    });
  }
  return months;
}

module.exports = { today, addDays, formatDate, parseFlexibleDate, monthKeys };
