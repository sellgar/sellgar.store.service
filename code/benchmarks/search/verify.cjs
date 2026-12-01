const assert = require('node:assert/strict');
const { createClient } = require('./database.cjs');
const { MODELS, schemaName } = require('./schema.cjs');

async function verify() {
  const client = createClient();
  try {
    await client.connect();
    for (const model of MODELS) {
      const schema = schemaName(model);
      const assertDocuments = async () => {
        const vector = model === 'inline' ? 'r.search_vector' : 'd.search_vector';
        const { rows } = await client.query(`SELECT count(*)::int AS invalid
          FROM ${schema}.accounting_record r
          JOIN ${schema}.variant v ON v.uuid = r.variant_uuid
          JOIN ${schema}.product p ON p.uuid = v.product_uuid
          ${model !== 'inline' ? `LEFT JOIN ${schema}.search_document d ON d.record_uuid = r.uuid` : ''}
          WHERE ${vector} IS DISTINCT FROM ${schema}.document(p.name, v.name, r.article)
          ${
            model === 'document'
              ? `OR (d.shop_id, d.created_at, d.price, d.sort_name, d.archived)
            IS DISTINCT FROM (r.shop_id, r.created_at, r.price, p.name, r.archived)`
              : ''
          }`);
        assert.equal(rows[0].invalid, 0, `Stale/missing search documents in ${schema}`);
      };
      await assertDocuments();
      const changes = [
        `UPDATE ${schema}.product SET name = 'Переименованный товар' WHERE uuid = md5('product:1')::uuid`,
        `UPDATE ${schema}.variant SET name = 'Новый вариант' WHERE uuid = md5('variant:2:1')::uuid`,
        `UPDATE ${schema}.accounting_record SET article = 'UPDATED-ARTICLE' WHERE uuid = md5('record:500')::uuid`,
        `UPDATE ${schema}.accounting_record SET variant_uuid = md5('variant:13:8')::uuid WHERE uuid = md5('record:500')::uuid`,
        `UPDATE ${schema}.accounting_record SET shop_id = 9, price = 17.25, archived = true,
          created_at = created_at + interval '1 microsecond' WHERE uuid = md5('record:500')::uuid`,
        `INSERT INTO ${schema}.accounting_record(uuid,variant_uuid,shop_id,article,price,archived,created_at)
          VALUES (md5('new-benchmark-record')::uuid,md5('variant:1:1')::uuid,1,'NEW-ARTICLE',10,false,now())`,
        `DELETE FROM ${schema}.accounting_record WHERE uuid = md5('record:500')::uuid`,
      ];
      for (const change of changes) {
        await client.query('BEGIN');
        try {
          await client.query(change);
          await assertDocuments();
          if (model !== 'inline') {
            const { rows } = await client.query(`SELECT count(*)::int AS orphaned FROM ${schema}.search_document d
              LEFT JOIN ${schema}.accounting_record r ON r.uuid = d.record_uuid WHERE r.uuid IS NULL`);
            assert.equal(rows[0].orphaned, 0);
          }
        } finally {
          await client.query('ROLLBACK');
        }
      }
      console.log(`Verified ${schema}: initial documents, parent renames, article, relation change, insert and delete`);
    }
  } finally {
    await client.end();
  }
}

verify().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
