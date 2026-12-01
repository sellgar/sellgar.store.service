const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createClient } = require('./database.cjs');
const { MODELS, schemaName } = require('./schema.cjs');
const { queryFor } = require('./queries.cjs');

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}

async function explain(client, query) {
  const { rows } = await client.query({
    text: `EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON) ${query.text}`,
    values: query.values,
  });
  return rows[0]['QUERY PLAN'][0];
}

async function benchmark() {
  const output = process.argv[2];
  if (!output)
    throw new Error('Pass a report path outside tracked source, for example /tmp/store-search-benchmark.json');
  const samples = Number(process.env.SEARCH_BENCH_SAMPLES ?? 15);
  if (!Number.isSafeInteger(samples) || samples < 5 || samples > 100) throw new Error('Invalid sample count');
  const client = createClient();
  const report = { generatedAt: new Date().toISOString(), samples, pageSize: 50, storage: [], reads: [], writes: [] };
  try {
    await client.connect();
    const server = await client.query(
      "SELECT version(), current_database() AS database, current_setting('shared_buffers') AS shared_buffers, current_setting('work_mem') AS work_mem",
    );
    report.server = server.rows[0];
    for (const model of MODELS) {
      const schema = schemaName(model);
      for (const table of [
        'product',
        'variant',
        'accounting_record',
        'record_inventory',
        ...(model !== 'inline' ? ['search_document'] : []),
      ]) {
        await client.query(`VACUUM (FULL, ANALYZE) ${schema}.${table}`);
      }
      const { rows } = await client.query(
        `SELECT relname AS table, pg_table_size(c.oid)::text AS table_bytes,
        pg_indexes_size(c.oid)::text AS index_bytes, pg_total_relation_size(c.oid)::text AS total_bytes
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relkind = 'r' ORDER BY relname`,
        [schema],
      );
      const count = await client.query(`SELECT count(*)::int AS count FROM ${schema}.accounting_record`);
      report.storage.push({ model, records: count.rows[0].count, tables: rows });
    }
    report.maintenance = 'VACUUM FULL ANALYZE of benchmark tables before storage/read measurements';
    const scenarios = [
      { name: 'no-search', term: null },
      { name: 'common', term: 'товар' },
      { name: 'prefix', term: 'фут' },
      { name: 'cross-fields', term: 'футболка белая' },
      { name: 'rare', term: 'уникальнаямодель' },
      { name: 'article', term: 'ART-00005000' },
      { name: 'empty', term: 'неттакоготовара' },
    ];
    for (const scenario of scenarios) {
      for (const sort of ['created', 'price', 'name', ...(scenario.term ? ['rank'] : [])]) {
        const settings = { term: scenario.term, sort };
        // Full reads establish expected order and deep boundaries, outside timed queries.
        const expected = (await client.query(queryFor({ ...settings, model: 'inline', all: true }))).rows;
        for (const model of MODELS.slice(1)) {
          const comparison = (await client.query(queryFor({ ...settings, model, all: true }))).rows;
          assert.deepEqual(comparison, expected, `Different documents/order: ${model}/${scenario.name}/${sort}`);
        }
        for (const model of MODELS) {
          let cursor;
          let offset = 0;
          for (let page = 0; page < 3; page++) {
            const rows = (await client.query(queryFor({ ...settings, model, cursor }))).rows;
            assert.deepEqual(rows, expected.slice(offset, offset + 51), `Adjacent page mismatch: ${model}/${sort}`);
            if (rows.length <= 50) break;
            cursor = rows[49];
            offset += 50;
          }
          if (expected.length) {
            const afterLast = await client.query(
              queryFor({ ...settings, model, cursor: expected[expected.length - 1] }),
            );
            assert.equal(afterLast.rows.length, 0, `Cursor after last row: ${model}/${sort}`);
          }
        }
        const positions = [
          ...new Set([
            0,
            ...(expected.length > 50 ? [Math.min(5000, Math.floor((expected.length - 1) / 50) * 50)] : []),
          ]),
        ];
        for (const position of positions) {
          const cursor = position ? expected[position - 1] : undefined;
          const queries = MODELS.map((model) => ({ model, query: queryFor({ ...settings, model, cursor }) }));
          for (const { model, query } of queries) {
            assert.deepEqual(
              (await client.query(query)).rows,
              expected.slice(position, position + 51),
              `Cursor mismatch: ${model}/${sort}`,
            );
            for (let warmup = 0; warmup < 2; warmup++) await explain(client, query);
          }
          const measurements = Object.fromEntries(MODELS.map((model) => [model, []]));
          for (let sample = 0; sample < samples; sample++) {
            const rotation = sample % queries.length;
            for (const { model, query } of [...queries.slice(rotation), ...queries.slice(0, rotation)]) {
              measurements[model].push(await explain(client, query));
            }
          }
          for (const { model } of queries) {
            const plans = measurements[model];
            const times = plans.map((plan) => plan['Execution Time']);
            report.reads.push({
              model,
              scenario: scenario.name,
              sort,
              position,
              matches: expected.length,
              p50_ms: percentile(times, 0.5),
              p95_ms: percentile(times, 0.95),
              planning_p50_ms: percentile(
                plans.map((plan) => plan['Planning Time']),
                0.5,
              ),
              samples: plans.map((plan) => ({
                execution_ms: plan['Execution Time'],
                planning_ms: plan['Planning Time'],
              })),
              sample_plan: plans[plans.length - 1],
            });
          }
        }
        console.log(
          `Verified ${scenario.name}/${sort}: ${expected.length} matches, ${positions.length} cursor positions`,
        );
      }
    }
    for (const scenario of [
      {
        name: 'article',
        sql: "UPDATE SCHEMA.accounting_record SET article = article || 'BENCH' WHERE uuid = md5('record:5000')::uuid",
      },
      {
        name: 'variant',
        sql: "UPDATE SCHEMA.variant SET name = name || 'BENCH' WHERE uuid = md5('variant:2:1')::uuid",
      },
      {
        name: 'price',
        sql: "UPDATE SCHEMA.accounting_record SET price = price + 1 WHERE uuid = md5('record:5000')::uuid",
      },
      {
        name: 'shop-and-archive',
        sql: "UPDATE SCHEMA.accounting_record SET shop_id = 9, archived = NOT archived WHERE uuid = md5('record:5000')::uuid",
      },
      {
        name: 'product-normal',
        sql: "UPDATE SCHEMA.product SET name = name || 'BENCH' WHERE uuid = md5('product:2')::uuid",
      },
      {
        name: 'product-many-records',
        sql: "UPDATE SCHEMA.product SET name = name || 'BENCH' WHERE uuid = md5('product:1')::uuid",
      },
    ]) {
      const measurements = Object.fromEntries(MODELS.map((model) => [model, []]));
      for (let sample = 0; sample < samples; sample++) {
        const rotation = sample % MODELS.length;
        for (const model of [...MODELS.slice(rotation), ...MODELS.slice(0, rotation)]) {
          const schema = schemaName(model);
          await client.query('BEGIN');
          try {
            const plan = await explain(client, { text: scenario.sql.replaceAll('SCHEMA', schema), values: [] });
            measurements[model].push(plan);
          } finally {
            await client.query('ROLLBACK');
          }
        }
      }
      for (const model of MODELS) {
        const plans = measurements[model];
        report.writes.push({
          model,
          scenario: scenario.name,
          p50_ms: percentile(
            plans.map((plan) => plan['Execution Time']),
            0.5,
          ),
          p95_ms: percentile(
            plans.map((plan) => plan['Execution Time']),
            0.95,
          ),
          samples: plans.map((plan) => plan['Execution Time']),
          sample_plan: plans[plans.length - 1],
        });
      }
      console.log(`Measured write: ${scenario.name} (rolled back)`);
    }
    await fs.writeFile(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    console.log(`Report: ${output}`);
  } finally {
    await client.end();
  }
}

benchmark().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
