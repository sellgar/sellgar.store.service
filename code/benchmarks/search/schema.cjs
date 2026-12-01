const MODELS = ['inline', 'separate', 'document'];

function schemaName(model) {
  if (!MODELS.includes(model)) throw new Error('Unknown benchmark model');
  return `store_search_bench_${model}`;
}

function documentRefreshSql(model, condition) {
  const schema = schemaName(model);
  const source = `FROM ${schema}.accounting_record r
    JOIN ${schema}.variant v ON v.uuid = r.variant_uuid
    JOIN ${schema}.product p ON p.uuid = v.product_uuid
    WHERE ${condition}`;
  if (model === 'inline') {
    return `UPDATE ${schema}.accounting_record destination
       SET search_vector = changed.search_vector
       FROM (SELECT r.uuid, ${schema}.document(p.name, v.name, r.article) AS search_vector ${source}) changed
       WHERE destination.uuid = changed.uuid;`;
  }
  const fields = [
    'search_vector',
    ...(model === 'document' ? ['shop_id', 'created_at', 'price', 'sort_name', 'archived'] : []),
  ];
  const metadata = model === 'document' ? ', r.shop_id, r.created_at, r.price, p.name, r.archived' : '';
  return `INSERT INTO ${schema}.search_document(record_uuid, ${fields.join(', ')})
    SELECT r.uuid, ${schema}.document(p.name, v.name, r.article) ${metadata} ${source}
    ON CONFLICT (record_uuid) DO UPDATE SET ${fields.map((field) => `${field} = EXCLUDED.${field}`).join(', ')};`;
}

function parentTriggerSql(model) {
  const schema = schemaName(model);
  const update = documentRefreshSql(
    model,
    "CASE WHEN TG_TABLE_NAME = 'product' THEN p.uuid = NEW.uuid ELSE v.uuid = NEW.uuid END",
  );
  return `CREATE OR REPLACE FUNCTION ${schema}.parent_changed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      ${update}
      RETURN NEW;
    END;
    $$;`;
}

function schemaSql(model) {
  const schema = schemaName(model);
  const separate = model !== 'inline';
  const refresh = documentRefreshSql(model, 'r.uuid = target_id');

  return `
    CREATE SCHEMA ${schema};
    COMMENT ON SCHEMA ${schema} IS 'Synthetic search benchmark; not application data';
    CREATE TABLE ${schema}.product (
      uuid uuid PRIMARY KEY, name text NOT NULL
    );
    CREATE TABLE ${schema}.variant (
      uuid uuid PRIMARY KEY,
      product_uuid uuid NOT NULL REFERENCES ${schema}.product,
      name text NOT NULL
    );
    CREATE INDEX ON ${schema}.variant(product_uuid);
    CREATE TABLE ${schema}.accounting_record (
      uuid uuid PRIMARY KEY,
      variant_uuid uuid NOT NULL REFERENCES ${schema}.variant,
      shop_id integer NOT NULL,
      article text NOT NULL,
      price numeric(12,2) NOT NULL,
      archived boolean NOT NULL,
      created_at timestamptz NOT NULL
      ${separate ? '' : ", search_vector tsvector NOT NULL DEFAULT ''::tsvector"}
    );
    CREATE INDEX ON ${schema}.accounting_record(variant_uuid);
    CREATE INDEX ON ${schema}.accounting_record(shop_id, created_at DESC, uuid DESC) WHERE NOT archived;
    CREATE INDEX ON ${schema}.accounting_record(shop_id, price, uuid) WHERE NOT archived;
    CREATE TABLE ${schema}.record_inventory (
      record_uuid uuid PRIMARY KEY REFERENCES ${schema}.accounting_record ON DELETE CASCADE,
      quantity integer NOT NULL,
      reserved integer NOT NULL,
      CHECK (quantity >= reserved AND reserved >= 0)
    );
    ${
      separate
        ? `CREATE TABLE ${schema}.search_document (
      record_uuid uuid PRIMARY KEY REFERENCES ${schema}.accounting_record ON DELETE CASCADE,
      search_vector tsvector NOT NULL
      ${
        model === 'document'
          ? `,
      shop_id integer NOT NULL,
      created_at timestamptz NOT NULL,
      price numeric(12,2) NOT NULL,
      sort_name text NOT NULL,
      archived boolean NOT NULL`
          : ''
      }
    );
    ${
      model === 'document'
        ? `
      CREATE INDEX ON ${schema}.search_document(shop_id, created_at DESC, record_uuid DESC) WHERE NOT archived;
      CREATE INDEX ON ${schema}.search_document(shop_id, price, record_uuid) WHERE NOT archived;
      CREATE INDEX ON ${schema}.search_document(shop_id, sort_name COLLATE "C", record_uuid) WHERE NOT archived;
    `
        : ''
    }`
        : ''
    }
    CREATE FUNCTION ${schema}.document(product_name text, variant_name text, article text)
    RETURNS tsvector LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
      SELECT setweight(to_tsvector('simple', article), 'A') ||
        setweight(to_tsvector('simple', product_name) || to_tsvector('russian', product_name), 'B') ||
        setweight(to_tsvector('simple', variant_name) || to_tsvector('russian', variant_name), 'B')
    $$;
    CREATE FUNCTION ${schema}.search_query(term text) RETURNS tsquery
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
      SELECT coalesce(string_agg(
        '(' || (to_tsquery('simple', quote_literal(token) || ':*') || plainto_tsquery('russian', token))::text || ')',
        ' & ' ORDER BY token), '')::tsquery
      FROM unnest(tsvector_to_array(to_tsvector('simple', term))) AS tokens(token)
    $$;
    CREATE FUNCTION ${schema}.refresh_document(target_id uuid) RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      ${refresh}
    END;
    $$;
    CREATE FUNCTION ${schema}.record_changed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM ${schema}.refresh_document(NEW.uuid);
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER record_changed AFTER INSERT OR UPDATE OF article, variant_uuid${model === 'document' ? ', shop_id, created_at, price, archived' : ''}
      ON ${schema}.accounting_record FOR EACH ROW EXECUTE FUNCTION ${schema}.record_changed();
    ${parentTriggerSql(model)}
    CREATE TRIGGER product_changed AFTER UPDATE OF name ON ${schema}.product
      FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION ${schema}.parent_changed();
    CREATE TRIGGER variant_changed AFTER UPDATE OF name ON ${schema}.variant
      FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name) EXECUTE FUNCTION ${schema}.parent_changed();
    CREATE INDEX search_gin ON ${schema}.${separate ? 'search_document' : 'accounting_record'} USING gin(search_vector);
  `;
}

module.exports = { MODELS, schemaName, schemaSql, parentTriggerSql };
