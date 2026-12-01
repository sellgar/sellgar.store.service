const path = require('node:path');
const { Client } = require('pg');

function createClient() {
  process.loadEnvFile(path.join(__dirname, '../../.env'));
  return new Client({
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT ?? 5432),
    user: process.env.DATABASE_USERNAME,
    password: process.env.DATABASE_PASSWORD,
    database: process.env.DATABASE_DATABASE_NAME,
    application_name: 'store-search-benchmark',
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
  });
}

module.exports = { createClient };
