const bcrypt = require('bcryptjs');
const { pool } = require('../db/pool');
const { migrate } = require('../db/migrate');
const { optionalEmail, clip } = require('../lib/validate');

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : '';
}

async function main() {
  const email = optionalEmail(arg('email'));
  const name = clip(arg('name'), 80, 'Name');
  const password = arg('password');
  if (!email || name.length < 2 || password.length < 12) {
    console.error('Usage: npm run create-admin -- --email you@example.com --name "Your Name" --password "at-least-12-characters"');
    process.exit(1);
  }
  await migrate();
  const passwordHash = await bcrypt.hash(password, 12);
  await pool.query(
    `INSERT INTO users (email, password_hash, name)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name`,
    [email, name && passwordHash ? passwordHash : passwordHash, name],
  );
  console.log(`Owner login saved for ${email}.`);
  await pool.end();
}

main().catch(async (error) => {
  console.error(error.message);
  await pool.end();
  process.exit(1);
});
