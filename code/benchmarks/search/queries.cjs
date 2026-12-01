const { schemaName } = require('./schema.cjs');

function queryFor({ model, term, sort, cursor, all = false }) {
  const schema = schemaName(model);
  const vector = model === 'inline' ? 'r.search_vector' : 'd.search_vector';
  const prepared = model === 'document';
  const record = prepared ? 'd' : 'r';
  const uuid = prepared ? 'd.record_uuid' : 'r.uuid';
  const values = [];
  const bind = (value) => {
    values.push(value);
    return `$${values.length}`;
  };
  const orders = {
    created: { expression: `${record}.created_at`, type: 'timestamptz', direction: 'DESC' },
    price: { expression: `${record}.price`, type: 'numeric', direction: 'ASC' },
    name: {
      expression: `${prepared ? 'd.sort_name' : 'p.name'} COLLATE "C"`,
      type: 'text COLLATE "C"',
      direction: 'ASC',
    },
    rank: { expression: `ts_rank_cd(${vector}, q.query)`, type: 'real', direction: 'DESC' },
  };
  const order = orders[sort];
  if (!order || (sort === 'rank' && !term)) throw new Error('Invalid benchmark sort');
  const searchQuery = term ? `CROSS JOIN (SELECT ${schema}.search_query(${bind(term)}) AS query) q` : '';
  const boundary = cursor
    ? `AND (${order.expression}, ${uuid}) ${order.direction === 'ASC' ? '>' : '<'}
       (${bind(cursor.key)}::${order.type}, ${bind(cursor.uuid)}::uuid)`
    : '';
  return {
    text: `SELECT ${uuid} AS uuid, (${order.expression})::text AS key
      ${
        prepared
          ? `FROM ${schema}.search_document d
      JOIN ${schema}.record_inventory i ON i.record_uuid = d.record_uuid`
          : `FROM ${schema}.accounting_record r
      JOIN ${schema}.variant v ON v.uuid = r.variant_uuid
      JOIN ${schema}.product p ON p.uuid = v.product_uuid
      JOIN ${schema}.record_inventory i ON i.record_uuid = r.uuid
      ${model === 'separate' && term ? `JOIN ${schema}.search_document d ON d.record_uuid = r.uuid` : ''}`
      }
      ${searchQuery}
      WHERE ${record}.shop_id = 1 AND NOT ${record}.archived AND i.quantity > i.reserved
      ${term ? `AND ${vector} @@ q.query` : ''}
      ${boundary}
      ORDER BY ${order.expression} ${order.direction}, ${uuid} ${order.direction}
      ${all ? '' : 'LIMIT 51'}`,
    values,
  };
}

module.exports = { queryFor };
