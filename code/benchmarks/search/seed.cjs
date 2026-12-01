function seedSql(schema, count) {
  const productCount = Math.ceil(count / 100) + 1;
  return `
    INSERT INTO ${schema}.product
    SELECT md5('product:' || i)::uuid,
      'Товар ' || CASE WHEN i = 13 THEN 'Уникальнаямодель'
        ELSE (ARRAY['Футболка','Тарелка','Сахар','Куртка','Телефон'])[1 + i % 5] END || ' ' || i
    FROM generate_series(1, ${productCount}) i;
    INSERT INTO ${schema}.variant
    SELECT md5('variant:' || i || ':' || j)::uuid, md5('product:' || i)::uuid,
      (ARRAY['Белая','Синяя','Черная','Красная','Зеленая','Желтая','Серая','Розовая'])[j]
    FROM generate_series(1, ${productCount}) i CROSS JOIN generate_series(1, 8) j;
    INSERT INTO ${schema}.accounting_record(uuid, variant_uuid, shop_id, article, price, archived, created_at)
    SELECT md5('record:' || i)::uuid,
      md5('variant:' || CASE WHEN i <= ${Math.floor(count / 20)} THEN 1
        ELSE 2 + (i - ${Math.floor(count / 20)} - 1) / 100 END || ':' || (1 + i % 8))::uuid,
      1 + i % 4, 'ART-' || lpad(i::text, 8, '0'),
      (100 + (i * 37) % 100000)::numeric / 100,
      i % 17 = 0, TIMESTAMPTZ '2026-01-01 00:00:00+00' + (i / 7) * interval '1 second'
    FROM generate_series(1, ${count}) i;
    INSERT INTO ${schema}.record_inventory
    SELECT uuid, 20, CASE WHEN shop_id = 1 AND price < 200 THEN 20 ELSE 3 END
    FROM ${schema}.accounting_record;
  `;
}

module.exports = { seedSql };
