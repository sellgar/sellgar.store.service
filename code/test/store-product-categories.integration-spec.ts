import { BrandSnapshotRepository } from '../src/api/v1/store-product/repository/brand-snapshot.repository';
import 'reflect-metadata';
import { catalogArchives } from './catalog-archives.fixture';

import { CursorPagination } from '@sellgar/pagination';
import { OutboxWriter } from '@sellgar/outbox';
import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { plainToInstance } from 'class-transformer';
import { config } from 'dotenv';

import { STORE_OUTBOX_OPTIONS } from '../src/integration/outbox/store-outbox.options';
import { CategoryService } from '../src/api/v1/category/service/category.service';
import { CategoryRepository } from '../src/api/v1/category/repository/category.repository';
import { CategoryCommandRepository } from '../src/api/v1/category/repository/category-command.repository';
import { StoreProductCategoryRepository } from '../src/api/v1/store-product/repository/store-product-category.repository';
import { StoreDatabaseOptions } from '../src/database/store-database.options';
import { StoreProductRepository } from '../src/api/v1/store-product/repository/store-product.repository';
import { StoreProductQueryRepository } from '../src/api/v1/store-product/repository/store-product-query.repository';
import { StoreOfferRepository } from '../src/api/v1/store-product/repository/store-offer.repository';
import { AccountingRecordRepository } from '../src/api/v1/store-product/repository/accounting-record.repository';
import { CommandRequestRepository } from '../src/api/v1/store-product/repository/command-request.repository';
import { StoreEventRepository } from '../src/api/v1/store-product/repository/store-event.repository';
import { InventoryRepository } from '../src/api/v1/store-product/repository/inventory.repository';
import { StoreProductService } from '../src/api/v1/store-product/service/store-product.service';
import { CommandFactory } from '../src/api/v1/store-product/service/command/command.factory';
import { SnapshotEventService } from '../src/api/v1/store-product/service/snapshot-event.service';
import { ProductSnapshotPayloadDto } from '../src/api/v1/store-product/service/dto/product-snapshot-payload.dto';
import { IntegrationEventDto } from '../src/api/v1/store-product/service/dto/integration-event.dto';
import { StoreProductStatus } from '../src/api/v1/store-product/enum/store-product-status.enum';
import { StoreOfferStatus } from '../src/api/v1/store-product/enum/store-offer-status.enum';
import { StoreProductEntity } from '../src/api/v1/store-product/entity';

config({ path: '.env', quiet: true });

// The suite owns only this randomly named schema, never public tables.
describe('Store product category assignments in PostgreSQL', () => {
  const schema = `store_categories_test_${randomUUID().replace(/-/g, '')}`;
  const productUuid = randomUUID(),
    variantUuid = randomUUID(),
    secondVariantUuid = randomUUID(),
    shopUuid = randomUUID();
  let source: DataSource;
  let service: StoreProductService;
  let snapshots: SnapshotEventService;
  let categories: CategoryService;
  const leafUuid = randomUUID(),
    secondLeafUuid = randomUUID(),
    parentUuid = randomUUID(),
    foreignUuid = randomUUID(),
    otherShopUuid = randomUUID();
  let product: StoreProductEntity;
  let rootUuid: string;
  const input = () => ({
    commandId: randomUUID(),
    shopUuid,
    productUuid,
    showing: true,
    offers: [{ variantUuid, showing: true, records: [{ currentPrice: { value: '125.5', currencyCode: 'RUB' } }] }],
  });
  const event = (
    uuid: string,
    version: number,
    status = 'active',
    variants = [
      { uuid: variantUuid, name: 'Синяя', status },
      { uuid: secondVariantUuid, name: 'Зеленая', status: 'active' },
    ],
  ) =>
    plainToInstance(IntegrationEventDto, {
      eventUuid: randomUUID(),
      eventType: 'product.updated',
      schemaVersion: 3,
      producer: 'product_srv',
      aggregateType: 'product',
      aggregateId: uuid,
      aggregateVersion: version,
      occurredAt: new Date().toISOString(),
      payload: { uuid, version, name: 'Майка', brandCode: 'apple', status, variants },
    });
  beforeAll(async () => {
    const control = await new DataSource({
      ...StoreDatabaseOptions.create(process.env),
      entities: [],
      migrations: [],
    }).initialize();
    await control.query(`CREATE SCHEMA "${schema}"`);
    await control.destroy();
    source = await new DataSource(
      StoreDatabaseOptions.create({ ...process.env, STORE_DATABASE_SCHEMA: schema }),
    ).initialize();
    await source.runMigrations();
    const commands = new CommandRequestRepository(source),
      events = new StoreEventRepository(new OutboxWriter(STORE_OUTBOX_OPTIONS)),
      queries = new StoreProductQueryRepository(
        source,
        new StoreProductCategoryRepository(),
        new CursorPagination('test-pagination-key-at-least-32-bytes'),
      );
    const repository = new StoreProductRepository(
      commands,
      new StoreOfferRepository(new AccountingRecordRepository()),
      queries,
      events,
      new StoreProductCategoryRepository(),
    );
    service = new StoreProductService(
      repository,
      queries,
      new InventoryRepository(commands, events),
      new CommandFactory(),
    );
    snapshots = new SnapshotEventService(source, catalogArchives(source), new BrandSnapshotRepository());
    await source.query(
      "INSERT INTO brand_snapshot(code,source_version,name) VALUES ('apple',1,'Apple'),('samsung',1,'Samsung')",
    );
    await source.query(`INSERT INTO currency(code,value) VALUES ('RUB','Российский рубль')`);
    await source.query(`INSERT INTO shop_snapshot(shop_uuid,source_version,name) VALUES ($1,1,'Магазин')`, [shopUuid]);
    await snapshots.apply(event(productUuid, 1));
    categories = new CategoryService(
      new CategoryRepository(source),
      new CategoryCommandRepository(commands, events, {} as never),
      new CommandFactory(),
    );
    await source.query("INSERT INTO shop_snapshot(shop_uuid,source_version,name) VALUES ($1,1,'Другой')", [
      otherShopUuid,
    ]);
    await source.query(
      "INSERT INTO category(uuid,shop_uuid,name,code) VALUES ($1,$2,'Посуда','posuda'),($3,$2,'Текстиль','tekstil'),($4,$5,'Чужая','chuzhaya')",
      [parentUuid, shopUuid, secondLeafUuid, foreignUuid, otherShopUuid],
    );
    await source.query(
      "INSERT INTO category(uuid,shop_uuid,parent_uuid,name,code) VALUES ($1,$2,$3,'Кружки','kruzhki')",
      [leafUuid, shopUuid, parentUuid],
    );
  });
  afterAll(async () => {
    if (source?.isInitialized) {
      await source.query(`DROP SCHEMA "${schema}" CASCADE`);
      await source.destroy();
    }
  });

  it('keeps the association migration consistent with ORM metadata', async () => {
    const changes = await source.driver.createSchemaBuilder().log();
    expect(changes.upQueries.map((query) => query.query)).toEqual([]);
  });

  it('creates a product with several leaves and returns them in reads and outbox', async () => {
    product = await service.create({ ...input(), categoryUuids: [leafUuid, secondLeafUuid] });
    await source.query('UPDATE record_inventory SET quantity=1 WHERE record_uuid=$1', [
      product.offers[0].records[0].uuid,
    ]);
    const details = await service.getOffer(product.offers[0].uuid);
    expect(details.categories).toEqual(
      [
        {
          categoryUuid: leafUuid,
          items: [
            { uuid: parentUuid, code: 'posuda', name: 'Посуда' },
            { uuid: leafUuid, code: 'kruzhki', name: 'Кружки' },
          ],
        },
        { categoryUuid: secondLeafUuid, items: [{ uuid: secondLeafUuid, code: 'tekstil', name: 'Текстиль' }] },
      ].sort((a, b) => a.categoryUuid.localeCompare(b.categoryUuid)),
    );
    const expected = [leafUuid, secondLeafUuid].sort();
    expect(product.categoryUuids).toEqual(expected);
    expect((await service.getByUuid(product.uuid)).categoryUuids).toEqual(expected);
    expect((await service.getAll({})).items[0].categoryUuids).toEqual(expected);
    const [outbox] = await source.query(
      "SELECT payload FROM outbox_event WHERE aggregate_uuid=$1 AND event_type='store.product.created'",
      [product.uuid],
    );
    expect(outbox.payload.categoryUuids).toEqual(expected);
  });

  it('rebuilds paths from current category names and parents without changing product assignments', async () => {
    const root = await categories.create({
      commandId: randomUUID(),
      shopUuid,
      name: 'Дом',
      parentUuid: null,
      description: null,
    });
    rootUuid = root.uuid;
    await categories.update({
      commandId: randomUUID(),
      uuid: parentUuid,
      expectedVersion: 1,
      name: 'Кухня',
      parentUuid: root.uuid,
      description: null,
    });
    await source.query('UPDATE record_inventory SET quantity=1 WHERE record_uuid=$1', [
      product.offers[0].records[0].uuid,
    ]);
    const details = await service.getOffer(product.offers[0].uuid);
    expect(details.categories.find((path) => path.categoryUuid === leafUuid)?.items).toEqual([
      { uuid: root.uuid, code: 'dom', name: 'Дом' },
      { uuid: parentUuid, code: 'posuda', name: 'Кухня' },
      { uuid: leafUuid, code: 'kruzhki', name: 'Кружки' },
    ]);
    expect((await service.getByUuid(product.uuid)).categoryUuids).toEqual([leafUuid, secondLeafUuid].sort());
  });

  it('selects products and offers by a leaf, its parent and its root without truncating assignments', async () => {
    for (const categoryUuid of [leafUuid, parentUuid, rootUuid]) {
      const products = await service.getAll({ shopUuid, categoryUuid });
      const offers = await service.getOffers({ shopUuid, categoryUuid });
      expect(products.items.map((item) => item.uuid)).toEqual([product.uuid]);
      expect(products.items.length).toBe(1);
      expect(products.items[0].categoryUuids).toEqual([leafUuid, secondLeafUuid].sort());
      expect(offers.items.map((item) => item.uuid)).toEqual([product.offers[0].uuid]);
      expect(offers.items.length).toBe(1);
      expect((await service.getOffer(product.offers[0].uuid)).offer.uuid).toBe(product.offers[0].uuid);
    }
  });

  it('does not duplicate products or offers when several assigned leaves match the same branch', async () => {
    await categories.update({
      commandId: randomUUID(),
      uuid: secondLeafUuid,
      expectedVersion: 1,
      name: 'Текстиль',
      parentUuid,
      description: null,
    });
    for (const categoryUuid of [parentUuid, rootUuid]) {
      const products = await service.getAll({ categoryUuid });
      const offers = await service.getOffers({ categoryUuid });
      expect(products.items.map((item) => item.uuid)).toEqual([product.uuid]);
      expect(products.items.length).toBe(1);
      expect(offers.items.map((item) => item.uuid)).toEqual([product.offers[0].uuid]);
      expect(offers.items.length).toBe(1);
    }
    const categoryUuid = [rootUuid, parentUuid, leafUuid, secondLeafUuid, leafUuid];
    const products = await service.getAll({ categoryUuid });
    const offers = await service.getOffers({ categoryUuid });
    expect(products.items.map((item) => item.uuid)).toEqual([product.uuid]);
    expect(products.items.length).toBe(1);
    expect(offers.items.map((item) => item.uuid)).toEqual([product.offers[0].uuid]);
    expect(offers.items.length).toBe(1);
  });

  it('combines category selection with search, visibility, status and inventory conditions', async () => {
    const query = { shopUuid, categoryUuid: rootUuid };
    const matching = await service.getOffers({ ...query, search: 'Майк', productShowing: true, availableMax: 1 });
    expect(matching.items.map((item) => item.uuid)).toEqual([product.offers[0].uuid]);
    for (const filters of [
      { search: 'несуществующий' },
      { productShowing: false },
      { variantShowing: false },
      { productStatus: StoreProductStatus.ARCHIVED },
      { variantStatus: StoreOfferStatus.ARCHIVED },
      { availableMin: 2 },
    ]) {
      expect(await service.getOffers({ ...query, ...filters })).toMatchObject({
        items: [],
        meta: { limit: 50, nextToken: null },
      });
      expect(await service.getAll({ ...query, ...filters })).toMatchObject({
        items: [],
        meta: { limit: 50, nextToken: null },
      });
    }
  });

  it('returns no matches for unknown or empty categories and keeps shop boundaries', async () => {
    const empty = await categories.create({
      commandId: randomUUID(),
      shopUuid,
      parentUuid: null,
      name: 'Пустая',
      description: null,
    });
    const foreignProduct = await service.create({ ...input(), shopUuid: otherShopUuid, categoryUuids: [foreignUuid] });
    await source.query('UPDATE record_inventory SET quantity=1 WHERE record_uuid=$1', [
      foreignProduct.offers[0].records[0].uuid,
    ]);
    expect((await service.getOffers({ categoryUuid: foreignUuid })).items.map((item) => item.uuid)).toEqual([
      foreignProduct.offers[0].uuid,
    ]);

    const categoryUuid = [rootUuid, foreignUuid];
    const products = await service.getAll({ categoryUuid });
    const offers = await service.getOffers({ categoryUuid });
    expect(products.items.map((item) => item.uuid).sort()).toEqual([product.uuid, foreignProduct.uuid].sort());
    expect(products.items.length).toBe(2);
    expect(offers.items.map((item) => item.uuid).sort()).toEqual(
      [product.offers[0].uuid, foreignProduct.offers[0].uuid].sort(),
    );
    expect(offers.items.length).toBe(2);
    const first = await service.getOffers({ categoryUuid, limit: 1 });
    const second = await service.getOffers({ categoryUuid, limit: 1, nextToken: first.meta.nextToken! });
    expect(first.meta.nextToken).toEqual(expect.any(String));
    expect(second.meta.nextToken).toBeNull();
    expect([...first.items, ...second.items].map((item) => item.uuid)).toEqual(offers.items.map((item) => item.uuid));
    await expect(service.getOffers({ shopUuid, categoryUuid, nextToken: first.meta.nextToken! })).rejects.toMatchObject(
      { status: 400 },
    );

    expect((await service.getOffers({ shopUuid, categoryUuid })).items.map((item) => item.uuid)).toEqual([
      product.offers[0].uuid,
    ]);
    expect((await service.getAll({ shopUuid, categoryUuid })).items.map((item) => item.uuid)).toEqual([product.uuid]);

    for (const categoryUuid of [randomUUID(), empty.uuid, foreignUuid, [], [empty.uuid, randomUUID()]]) {
      expect(await service.getOffers({ shopUuid, categoryUuid })).toMatchObject({
        items: [],
        meta: { limit: 50, nextToken: null },
      });
      expect(await service.getAll({ shopUuid, categoryUuid })).toMatchObject({
        items: [],
        meta: { limit: 50, nextToken: null },
      });
      expect((await service.getOffer(product.offers[0].uuid)).offer.uuid).toBe(product.offers[0].uuid);
      expect((await service.getByUuid(product.uuid)).uuid).toBe(product.uuid);
    }
    expect((await service.getOffers({ shopUuid })).items.map((item) => item.uuid)).toEqual([product.offers[0].uuid]);
    expect((await service.getAll({ shopUuid })).items.map((item) => item.uuid)).toEqual([product.uuid]);
  });

  it('filters by one or several brands in SQL together with category, search and inventory', async () => {
    const otherProductUuid = randomUUID();
    const otherVariantUuid = randomUUID();
    const otherEvent = event(otherProductUuid, 1, 'active', [
      { uuid: otherVariantUuid, name: 'Белая', status: 'active' },
    ]);
    otherEvent.payload.brandCode = 'samsung';
    await snapshots.apply(otherEvent);
    const other = await service.create({
      ...input(),
      productUuid: otherProductUuid,
      categoryUuids: [leafUuid],
      offers: [
        {
          variantUuid: otherVariantUuid,
          showing: true,
          records: [{ currentPrice: { value: '150', currencyCode: 'RUB' } }],
        },
      ],
    });
    await source.query('UPDATE record_inventory SET quantity=1 WHERE record_uuid=$1', [
      other.offers[0].records[0].uuid,
    ]);
    const query = { shopUuid, categoryUuid: rootUuid };
    for (const [brandCode, expected] of [
      ['apple', [product.offers[0].uuid]],
      ['samsung', [other.offers[0].uuid]],
      [
        ['apple', 'samsung', 'apple'],
        [product.offers[0].uuid, other.offers[0].uuid],
      ],
      ['missing', []],
      [[], []],
    ] as [string | string[], string[]][]) {
      const result = await service.getOffers({ ...query, brandCode });
      expect(result.items.map((item) => item.uuid).sort()).toEqual(expected.sort());
      expect(result.items.length).toBe(expected.length);
      expect((await service.getAll({ ...query, brandCode })).items.length).toBe(expected.length);
    }
    expect(
      (await service.getOffers({ ...query, brandCode: 'apple', search: 'Син', availableMax: 1 })).items.length,
    ).toBe(1);
    expect((await service.getOffers({ ...query, brandCode: 'apple', availableMin: 2 })).items).toEqual([]);
    expect((await service.getOffer(product.offers[0].uuid)).offer.uuid).toBe(product.offers[0].uuid);
  });

  it('fills existing projections by same-version synchronization and keeps newer brand changes', async () => {
    await source.query('UPDATE product_snapshot SET brand_code = NULL WHERE product_uuid = $1', [productUuid]);
    expect((await service.getOffers({ shopUuid, brandCode: 'apple' })).items).toEqual([]);
    const payload = plainToInstance(ProductSnapshotPayloadDto, event(productUuid, 1).payload);
    await snapshots.synchronizeProduct(payload);
    expect((await service.getOffers({ shopUuid, brandCode: 'apple' })).items.length).toBe(1);
    await snapshots.synchronizeProduct(
      plainToInstance(ProductSnapshotPayloadDto, { ...payload, brandCode: undefined }),
    );
    expect((await service.getOffers({ shopUuid, brandCode: 'apple' })).items.length).toBe(1);

    const changed = event(productUuid, 2);
    changed.payload.brandCode = 'samsung';
    await snapshots.apply(changed);
    await snapshots.apply(event(productUuid, 1));
    await snapshots.synchronizeProduct(payload);
    expect((await service.getOffers({ shopUuid, brandCode: 'apple' })).items).toEqual([]);
    expect((await service.getByUuid(product.uuid)).productUuid).toBe(productUuid);
    expect((await service.getOffers({ shopUuid, brandCode: 'samsung' })).items.length).toBe(2);
  });

  it('replaces, preserves omitted assignments, clears explicitly and replays idempotently', async () => {
    const command = {
      commandId: randomUUID(),
      uuid: product.uuid,
      expectedVersion: product.version,
      categoryUuids: [secondLeafUuid],
    };
    product = await service.update(command);
    const retry = await service.update(command);
    expect(retry.version).toBe(product.version);
    expect(retry.categoryUuids).toEqual([secondLeafUuid]);
    product = await service.update({
      commandId: randomUUID(),
      uuid: product.uuid,
      expectedVersion: product.version,
      showing: false,
    });
    expect(product.categoryUuids).toEqual([secondLeafUuid]);
    product = await service.update({
      commandId: randomUUID(),
      uuid: product.uuid,
      expectedVersion: product.version,
      categoryUuids: [],
    });
    expect(product.categoryUuids).toEqual([]);
    await expect(service.getOffer(product.offers[0].uuid)).rejects.toMatchObject({ status: 404 });
    expect(
      await source.query('SELECT 1 FROM store_product_category WHERE store_product_uuid=$1', [product.uuid]),
    ).toEqual([]);
  });

  it('rejects branches, foreign/missing categories, duplicates and null without partially saving', async () => {
    const version = product.version;
    for (const ids of [[parentUuid], [foreignUuid], [randomUUID()], [leafUuid, leafUuid], null]) {
      await expect(
        service.update({
          commandId: randomUUID(),
          uuid: product.uuid,
          expectedVersion: version,
          showing: true,
          categoryUuids: ids as string[],
        }),
      ).rejects.toBeDefined();
      const current = await service.getByUuid(product.uuid);
      expect(current.version).toBe(version);
      expect(current.showing).toBe(false);
      expect(current.categoryUuids).toEqual([]);
    }
  });

  it('enforces shop ownership through composite database foreign keys', async () => {
    await expect(
      source.query(
        'INSERT INTO store_product_category(store_product_uuid, category_uuid, shop_uuid) VALUES($1,$2,$3)',
        [product.uuid, foreignUuid, shopUuid],
      ),
    ).rejects.toMatchObject({ driverError: { constraint: 'store_product_category_category_fk' } });
    await expect(
      source.query(
        'INSERT INTO store_product_category(store_product_uuid, category_uuid, shop_uuid) VALUES($1,$2,$3)',
        [product.uuid, foreignUuid, otherShopUuid],
      ),
    ).rejects.toMatchObject({ driverError: { constraint: 'store_product_category_product_fk' } });
  });

  it('serializes assigning a leaf against turning it into a branch', async () => {
    const results = await Promise.allSettled([
      service.update({
        commandId: randomUUID(),
        uuid: product.uuid,
        expectedVersion: product.version,
        categoryUuids: [secondLeafUuid],
      }),
      categories.create({
        commandId: randomUUID(),
        shopUuid,
        parentUuid: secondLeafUuid,
        name: 'Подкатегория',
        description: null,
      }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const invalid = await source.query(
      'SELECT 1 FROM store_product_category link JOIN category child ON child.parent_uuid = link.category_uuid WHERE link.store_product_uuid=$1',
      [product.uuid],
    );
    expect(invalid).toEqual([]);
  });
});
