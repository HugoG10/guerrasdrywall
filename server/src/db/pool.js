const { Pool, types } = require('pg');
const config = require('../config');

types.setTypeParser(1082, (value) => value);
types.setTypeParser(20, (value) => Number(value));

const pool = new Pool({
  connectionString: config.requireDatabaseUrl(),
  max: 10,
});

pool.on('error', (error) => {
  console.error('Database pool error', error);
});

async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Rollback failed', rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { pool, withTx };
