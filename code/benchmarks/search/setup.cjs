const { createClient } = require('./database.cjs');
const { MODELS, schemaName, schemaSql } = require('./schema.cjs');
const { seedSql } = require('./seed.cjs');

async function setup() {
  const models = process.argv[2]?.split(',') ?? MODELS;
  if (new Set(models).size !== models.length) throw new Error('Duplicate benchmark models');
  models.forEach(schemaName);
  const count = Number(process.env.SEARCH_BENCH_ROWS ?? 100000);
  if (!Number.isSafeInteger(count) || count < 10000 || count > 1000000) {
    throw new Error('SEARCH_BENCH_ROWS must be between 10000 and 1000000');
  }
  const client = createClient();
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '2s'");
    for (const model of models) {
      const schema = schemaName(model);
      console.log(`Creating ${schema}: ${count} synthetic records`);
      await client.query(schemaSql(model));
      await client.query(seedSql(schema, count));
    }
    await client.query('COMMIT');
    for (const model of models) {
      const schema = schemaName(model);
      for (const table of [
        'product',
        'variant',
        'accounting_record',
        'record_inventory',
        ...(model !== 'inline' ? ['search_document'] : []),
      ]) {
        await client.query(`VACUUM (ANALYZE) ${schema}.${table}`);
      }
    }
    console.log('Ready. Existing schemas are never replaced; repeat setup fails safely.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

setup().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
