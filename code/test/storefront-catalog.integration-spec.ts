import { BrandSnapshotRepository } from '../src/api/v1/store-product/repository/brand-snapshot.repository';
import 'reflect-metadata';
import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { DataSource } from 'typeorm';
import { config } from 'dotenv';
import { CursorPagination } from '@sellgar/pagination';
import { StoreDatabaseOptions } from '../src/database/store-database.options';
import { StoreProductQueryRepository } from '../src/api/v1/store-product/repository/store-product-query.repository';
import { StoreProductCategoryRepository } from '../src/api/v1/store-product/repository/store-product-category.repository';
import { SnapshotEventService } from '../src/api/v1/store-product/service/snapshot-event.service';
import { ProductSnapshotPayloadDto } from '../src/api/v1/store-product/service/dto/product-snapshot-payload.dto';
import { IntegrationEventDto } from '../src/api/v1/store-product/service/dto/integration-event.dto';
import { catalogArchives } from './catalog-archives.fixture';
import { ProductSnapshotModel } from '../src/api/v1/store-product/model/product-snapshot.model';

config({ path: '.env', quiet: true });

// Only a disposable schema is used. No Product client participates in any read.
describe('Autonomous storefront catalog in PostgreSQL', () => {
  const schema = `store_catalog_test_${randomUUID().replace(/-/g, '')}`;
  const productUuid = randomUUID(),
    shopUuid = randomUUID(),
    rootUuid = randomUUID();
  const variantUuids: string[] = Array.from({ length: 4 }, () => randomUUID());
  const offerUuids: string[] = Array.from({ length: 4 }, () => randomUUID());
  const imageSets = variantUuids.map((_, index) =>
    Array.from({ length: index < 2 ? 100 : index === 2 ? 0 : 1 }, (_, sortOrder) => ({
      imageUuid: randomUUID(),
      source: 's3' as const,
      path: `images/${sortOrder}.webp`,
      fileName: `${sortOrder}.webp`,
      sortOrder: Math.floor(sortOrder / 3),
    })).sort((a, b) => a.sortOrder - b.sortOrder || a.imageUuid.localeCompare(b.imageUuid)),
  );
  const properties = [
    {
      propertyCode: 'choice',
      required: false,
      multiple: false,
      sortOrder: 0,
      property: {
        code: 'choice',
        name: 'Choice',
        kind: 'OPTIONS',
        description: null,
        unitCode: null,
        unit: null,
        options: ['used', 'unused'].map((code, sortOrder) => ({ code, name: code, sortOrder, extras: [] })),
      },
      values: [
        {
          valueText: null,
          valueInteger: null,
          valueDecimal: null,
          valueBoolean: null,
          valueDate: null,
          valueOptionCode: 'used',
        },
      ],
    },
  ];
  const payload = (version = 1) =>
    plainToInstance(ProductSnapshotPayloadDto, {
      uuid: productUuid,
      version,
      name: 'Product',
      description: 'Product description',
      brandCode: 'brand',
      brand: { code: 'brand', version, name: `Brand ${version}`, description: 'Brand description', images: [] },
      status: 'active',
      properties,
      variants: variantUuids.map((uuid, index) => ({
        uuid,
        productUuid,
        name: `Variant ${index}`,
        description: `Description ${index}`,
        status: 'active',
        properties,
        images: [...imageSets[index]].reverse(),
      })),
    });
  let source: DataSource, snapshots: SnapshotEventService, queries: StoreProductQueryRepository;
  beforeAll(async () => {
    source = await new DataSource(
      StoreDatabaseOptions.create({ ...process.env, STORE_DATABASE_SCHEMA: schema }),
    ).initialize();
    await source.query(`CREATE SCHEMA "${schema}"`);
    await source.runMigrations();
    snapshots = new SnapshotEventService(source, catalogArchives(source), new BrandSnapshotRepository());
    queries = new StoreProductQueryRepository(
      source,
      new StoreProductCategoryRepository(),
      new CursorPagination('test-pagination-key-at-least-32-bytes'),
    );
    await snapshots.synchronizeProduct(payload());
    await source.query("INSERT INTO shop_snapshot(shop_uuid,source_version,name) VALUES ($1,1,'Shop')", [shopUuid]);
    await source.query('INSERT INTO store_product(uuid,shop_uuid,product_uuid) VALUES ($1,$2,$3)', [
      rootUuid,
      shopUuid,
      productUuid,
    ]);
    for (const [index, uuid] of offerUuids.entries()) {
      await source.query(
        'INSERT INTO store_offer(uuid,store_product_uuid,product_uuid,variant_uuid) VALUES ($1,$2,$3,$4)',
        [uuid, rootUuid, productUuid, variantUuids[index]],
      );
      const recordUuid = randomUUID();
      await source.query('INSERT INTO accounting_record(uuid,offer_uuid,article,"order") VALUES ($1,$2,$3,0)', [
        recordUuid,
        uuid,
        `SKU-${index}`,
      ]);
      await source.query('INSERT INTO record_inventory(record_uuid,quantity,reserved,version) VALUES ($1,10,0,1)', [
        recordUuid,
      ]);
    }
  });
  afterAll(async () => {
    if (source?.isInitialized) {
      await source.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await source.destroy();
    }
  });

  it('returns the needed display data locally, with eight ordered images per list item and full detail images', async () => {
    const page = await queries.getOffers({ shopUuid, limit: 10 });
    expect(page.items).toHaveLength(4);
    for (const offer of page.items) {
      const index = offerUuids.indexOf(offer.uuid);
      expect(offer.productSnapshot).toMatchObject({
        name: 'Product',
        description: 'Product description',
        brand: { code: 'brand', name: 'Brand 1' },
      });
      expect(offer.variantSnapshot?.description).toBe(`Description ${index}`);
      expect(offer.variantSnapshot?.properties[0].property.options.map((option) => option.code)).toEqual(['used']);
      expect(offer.variantSnapshot?.images.map((image) => image.imageUuid)).toEqual(
        imageSets[index].slice(0, 8).map((image) => image.imageUuid),
      );
    }
    const detail = await queries.getOffer(offerUuids[0]);
    expect(detail.offer.variantSnapshot?.images.map((image) => image.imageUuid)).toEqual(
      imageSets[0].map((image) => image.imageUuid),
    );
    expect(detail.siblingOffers).toHaveLength(3);
    expect(detail.siblingOffers.some((offer) => offer.uuid === offerUuids[0])).toBe(false);
    for (const sibling of detail.siblingOffers) {
      const index = offerUuids.indexOf(sibling.uuid);
      expect(sibling.variantSnapshot?.images.map((image) => image.imageUuid)).toEqual(
        imageSets[index].slice(0, 1).map((image) => image.imageUuid),
      );
    }
    const first = await queries.getOffers({ shopUuid, limit: 2 });
    const second = await queries.getOffers({ shopUuid, limit: 2, nextToken: first.meta.nextToken! });
    expect(new Set([...first.items, ...second.items].map((item) => item.uuid)).size).toBe(4);
    expect(second.meta.nextToken).toBeNull();
  });

  it('loads the relational product, variants and image references from Store alone', async () => {
    const product = await source.getRepository(ProductSnapshotModel).findOneOrFail({
      where: { productUuid },
      relations: { variants: { images: true } },
    });
    expect(product.variants).toHaveLength(4);
    for (const variant of product.variants) {
      const index = variantUuids.indexOf(variant.variantUuid);
      expect(variant.images.map((image) => image.imageUuid).sort()).toEqual(
        imageSets[index].map((image) => image.imageUuid).sort(),
      );
    }
  });

  it('enforces public visibility, active status and stock in both list and detail without caller policy', async () => {
    const uuid = offerUuids[0];
    for (const [table, column, value, identity] of [
      ['store_product', 'showing', false, rootUuid],
      ['store_offer', 'showing', false, uuid],
      ['store_product', 'status', 'disabled', rootUuid],
      ['store_offer', 'status', 'disabled', uuid],
    ] as const) {
      await source.query(`UPDATE ${table} SET ${column}=$1 WHERE uuid=$2`, [value, identity]);
      await expect(queries.getOffer(uuid)).rejects.toMatchObject({ status: 404 });
      expect((await queries.getOffers({ shopUuid })).items.some((offer) => offer.uuid === uuid)).toBe(false);
      if (table === 'store_offer')
        expect((await queries.getOffer(offerUuids[1])).siblingOffers.some((offer) => offer.uuid === uuid)).toBe(false);
      await source.query(`UPDATE ${table} SET ${column}=$1 WHERE uuid=$2`, [
        column === 'showing' ? true : 'active',
        identity,
      ]);
    }
    await source.query(
      'UPDATE record_inventory SET reserved=quantity WHERE record_uuid IN (SELECT uuid FROM accounting_record WHERE offer_uuid=$1)',
      [uuid],
    );
    await expect(queries.getOffer(uuid)).rejects.toMatchObject({ status: 404 });
    expect((await queries.getOffers({ shopUuid })).items.some((offer) => offer.uuid === uuid)).toBe(false);
    expect((await queries.getOffer(offerUuids[1])).siblingOffers.some((offer) => offer.uuid === uuid)).toBe(false);
    await source.query(
      'UPDATE record_inventory SET reserved=0 WHERE record_uuid IN (SELECT uuid FROM accounting_record WHERE offer_uuid=$1)',
      [uuid],
    );
    expect((await queries.getOffer(uuid)).offer.uuid).toBe(uuid);
  });

  it('returns the complete administrative product by UUID regardless of archive, visibility or stock', async () => {
    await source.query("UPDATE store_product SET status='archived',showing=false WHERE uuid=$1", [rootUuid]);
    await source.query("UPDATE store_offer SET status='archived',showing=false WHERE store_product_uuid=$1", [
      rootUuid,
    ]);
    await source.query("UPDATE variant_snapshot SET status='archived' WHERE product_uuid=$1", [productUuid]);
    await source.query(
      'UPDATE record_inventory SET quantity=0 WHERE record_uuid IN (SELECT r.uuid FROM accounting_record r JOIN store_offer o ON o.uuid=r.offer_uuid WHERE o.store_product_uuid=$1)',
      [rootUuid],
    );
    const admin = await queries.getByUuid(rootUuid);
    expect(admin).toMatchObject({ uuid: rootUuid, status: 'archived', showing: false });
    expect(admin.offers).toHaveLength(4);
    expect(admin.offers.flatMap((offer) => offer.records)).toHaveLength(4);
    expect(admin.offers.every((offer) => offer.status === 'archived' && !offer.showing)).toBe(true);
    expect(admin.offers.find((offer) => offer.variantUuid === variantUuids[0])?.variantSnapshot?.images).toHaveLength(
      100,
    );
    await expect(queries.getOffer(offerUuids[0])).rejects.toMatchObject({ status: 404 });
    await source.query("UPDATE store_product SET status='active',showing=true WHERE uuid=$1", [rootUuid]);
    await source.query("UPDATE store_offer SET status='active',showing=true WHERE store_product_uuid=$1", [rootUuid]);
    await source.query("UPDATE variant_snapshot SET status='active' WHERE product_uuid=$1", [productUuid]);
    await source.query(
      'UPDATE record_inventory SET quantity=10 WHERE record_uuid IN (SELECT r.uuid FROM accounting_record r JOIN store_offer o ON o.uuid=r.offer_uuid WHERE o.store_product_uuid=$1)',
      [rootUuid],
    );
  });

  it('updates display data and links atomically, ignores old events, and preserves the previous snapshot on failure', async () => {
    const next = payload(2);
    next.variants[0].images = next.variants[0].images!.slice(0, 2);
    const event = plainToInstance(IntegrationEventDto, {
      eventUuid: randomUUID(),
      producer: 'product_srv',
      aggregateType: 'product',
      eventType: 'product.updated',
      aggregateId: productUuid,
      aggregateVersion: 2,
      schemaVersion: 4,
      occurredAt: new Date().toISOString(),
      payload: next,
    });
    expect(await snapshots.apply(event)).toBe('processed');
    expect(await snapshots.apply(event)).toBe('processed');
    await snapshots.synchronizeProduct(payload(1));
    const result = await queries.getOffer(offerUuids[0]);
    expect(result.offer.productSnapshot?.brand?.name).toBe('Brand 2');
    expect(result.offer.variantSnapshot?.images).toHaveLength(2);
    const invalid = payload(3);
    await source.query(`CREATE FUNCTION reject_test_image() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.path = 'images/rejected.webp' THEN RAISE EXCEPTION 'test storage failure'; END IF; RETURN NEW; END $$`);
    await source.query(
      'CREATE TRIGGER reject_test_image BEFORE INSERT ON variant_snapshot_image FOR EACH ROW EXECUTE FUNCTION reject_test_image()',
    );
    invalid.variants[0].images = [{ ...imageSets[0][0], path: 'images/rejected.webp' }];
    await expect(snapshots.synchronizeProduct(plainToInstance(ProductSnapshotPayloadDto, invalid))).rejects.toThrow(
      'test storage failure',
    );
    const unchanged = await queries.getOffer(offerUuids[0]);
    expect(unchanged.offer.productSnapshot?.sourceVersion).toBe(2);
    expect(unchanged.offer.variantSnapshot?.images).toHaveLength(2);
  });
  it('updates one shared brand projection without changing product snapshots', async () => {
    const before = await source.query(
      'SELECT product_uuid,source_version,synced_at FROM product_snapshot ORDER BY product_uuid',
    );
    const brandEvent = (version: number) =>
      plainToInstance(IntegrationEventDto, {
        eventUuid: randomUUID(),
        producer: 'product_srv',
        aggregateType: 'brand',
        eventType: 'brand.updated',
        aggregateId: 'brand',
        aggregateVersion: version,
        schemaVersion: 1,
        occurredAt: new Date().toISOString(),
        payload: { code: 'brand', version, name: `Brand ${version}`, description: null, images: [] },
      });
    expect(await snapshots.apply(brandEvent(3))).toBe('processed');
    expect(await snapshots.apply(brandEvent(2))).toBe('ignored');
    expect(
      (await queries.getOffers({ shopUuid, limit: 10 })).items.every(
        (offer) => offer.productSnapshot?.brand?.name === 'Brand 3',
      ),
    ).toBe(true);
    expect(
      await source.query('SELECT product_uuid,source_version,synced_at FROM product_snapshot ORDER BY product_uuid'),
    ).toEqual(before);
    const gap = brandEvent(5);
    expect(await snapshots.apply(gap)).toBe('parked');
    const { BrandSnapshotPayloadDto } =
      await import('../src/api/v1/store-product/service/dto/brand-snapshot-payload.dto');
    await snapshots.synchronizeBrand(plainToInstance(BrandSnapshotPayloadDto, gap.payload));
    expect(await snapshots.apply(gap)).toBe('ignored');
    expect((await queries.getOffer(offerUuids[0])).offer.productSnapshot?.brand?.name).toBe('Brand 5');
  });
});
