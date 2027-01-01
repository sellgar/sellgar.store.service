import { CursorPagination, CursorOrder } from '@sellgar/pagination';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { plainToInstance } from 'class-transformer';

import { AccountingRecordModel } from '../model/accounting-record.model';
import { StoreProductModel } from '../model/store-product.model';
import { StoreOfferModel } from '../model/store-offer.model';
import { ShopSnapshotModel } from '../model/shop-snapshot.model';
import { ProductSnapshotModel } from '../model/product-snapshot.model';
import { BrandSnapshotModel } from '../model/brand-snapshot.model';
import { VariantSnapshotModel } from '../model/variant-snapshot.model';
import { PriceHistoryModel } from '../model/price-history.model';
import { StoreProductStatus } from '../enum/store-product-status.enum';
import { StoreOfferStatus } from '../enum/store-offer-status.enum';
import { StoreProductEntity, StorefrontOfferEntity, StorefrontOfferDetailEntity } from '../entity';
import { GetAllStoreProductsCommand } from '../service/command/get-all-store-products.command';
import { StoreProductCategoryRepository } from './store-product-category.repository';
import { applyStoreProductPriceSort } from './store-product-price-sort';
import { CatalogArchiveImpactEntity } from '../entity/catalog-archive-impact.entity';

@Injectable()
export class StoreProductQueryRepository {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly categories: StoreProductCategoryRepository,
    private readonly pagination: CursorPagination,
  ) {}

  async archiveImpact(productUuid: string, variantUuid?: string): Promise<CatalogArchiveImpactEntity> {
    const [row]: { offer_count: string; shop_count: string }[] = await this.dataSource.query(
      `SELECT count(so.uuid)::text AS offer_count, count(DISTINCT sp.shop_uuid)::text AS shop_count
       FROM store_product sp LEFT JOIN store_offer so ON sp.uuid=so.store_product_uuid
         AND so.status <> 'archived' AND ($2::uuid IS NULL OR so.variant_uuid=$2)
       WHERE sp.product_uuid=$1 AND sp.status <> 'archived'
       AND ($2::uuid IS NULL OR so.uuid IS NOT NULL)`,
      [productUuid, variantUuid ?? null],
    );
    return { offerCount: Number(row.offer_count), shopCount: Number(row.shop_count) };
  }

  async getAll(query: Partial<GetAllStoreProductsCommand>) {
    const page = await this.readPage(
      this.applyFilters(this.buildAdminStoreProductQuery(), query),
      query,
      'storeProduct',
    );
    await this.loadPrices(page.items, this.dataSource.manager);
    return { items: page.items.map((row) => this.toEntity(row)), meta: page.meta };
  }

  getByUuid(uuid: string, manager: EntityManager = this.dataSource.manager): Promise<StoreProductEntity> {
    return this.getSnapshot(uuid, manager);
  }

  async getByRecordUuid(recordUuid: string): Promise<StoreProductEntity> {
    const [row]: { uuid: string }[] = await this.dataSource.query(
      `SELECT offer.store_product_uuid AS uuid
       FROM accounting_record record
       JOIN store_offer offer ON offer.uuid = record.offer_uuid
       WHERE record.uuid = $1`,
      [recordUuid],
    );
    if (!row) throw new NotFoundException('Accounting record not found');

    // Internal synchronization read includes hidden and archived records.
    return this.getSnapshot(row.uuid);
  }

  async getSnapshot(uuid: string, manager: EntityManager = this.dataSource.manager): Promise<StoreProductEntity> {
    const row = await this.buildSnapshotQuery(manager).andWhere('storeProduct.uuid = :uuid', { uuid }).getOne();
    if (!row) throw new NotFoundException('Store product not found');
    await this.loadPrices([row], manager);
    return this.toEntity(row);
  }

  async getSnapshots(query: Pick<GetAllStoreProductsCommand, 'limit' | 'nextToken'>) {
    const page = await this.readPage(
      this.buildSnapshotQuery(this.dataSource.manager),
      query,
      'storeProduct',
      'store.product.snapshots',
    );
    await this.loadPrices(page.items, this.dataSource.manager);
    return { items: page.items.map((row) => this.toEntity(row)), meta: page.meta };
  }

  async getOffers(query: Partial<GetAllStoreProductsCommand> = {}) {
    const builder = this.buildStoreOfferQuery()
      .leftJoinAndSelect(
        'variantSnapshot.images',
        'variantImages',
        `"variantImages"."image_uuid" IN (
          SELECT image.image_uuid FROM variant_snapshot_image image
          WHERE image.variant_uuid = "variantSnapshot"."variant_uuid"
          ORDER BY image.sort_order ASC, image.image_uuid ASC LIMIT 8
        )`,
      )
      .addOrderBy('variantImages.sortOrder', 'ASC')
      .addOrderBy('variantImages.imageUuid', 'ASC');
    const { search, ...filters } = query;
    if (search) {
      const records = builder
        .subQuery()
        .select('1')
        .from(AccountingRecordModel, 'searchedRecord')
        .innerJoin('searchedRecord.inventory', 'searchedInventory')
        .where('searchedRecord.offerUuid = offer.uuid')
        .andWhere('searchedRecord.search_vector @@ store_search_query(:search)')
        .andWhere('(searchedInventory.quantity - searchedInventory.reserved) > 0');
      this.applyInventoryFilters(records, query, 'searchedInventory');
      builder.andWhere(`EXISTS ${records.getQuery()}`, { search });
    }
    const page = await this.readPage(this.applyFilters(builder, filters), query, 'offer');

    return { items: page.items.map((row) => this.toOfferEntity(row)), meta: page.meta };
  }

  async getOffer(uuid: string): Promise<StorefrontOfferDetailEntity> {
    const row = await this.buildStoreOfferQuery()
      .leftJoinAndSelect('variantSnapshot.images', 'variantImages')
      .addOrderBy('variantImages.sortOrder', 'ASC')
      .addOrderBy('variantImages.imageUuid', 'ASC')
      .andWhere('offer.uuid = :uuid', { uuid })
      .getOne();
    if (!row) throw new NotFoundException('Store variant association not found');

    const siblings = await this.buildStoreOfferQuery()
      .andWhere('offer.storeProductUuid = :storeProductUuid', { storeProductUuid: row.storeProductUuid })
      .andWhere('offer.uuid <> :uuid', { uuid })
      .leftJoinAndSelect(
        'variantSnapshot.images',
        'variantImages',
        `"variantImages"."image_uuid" = (
          SELECT image.image_uuid FROM variant_snapshot_image image
          WHERE image.variant_uuid = "variantSnapshot"."variant_uuid"
          ORDER BY image.sort_order ASC, image.image_uuid ASC LIMIT 1
        )`,
      )
      .addOrderBy('offer.createdAt', 'ASC')
      .addOrderBy('offer.uuid', 'ASC')
      .getMany();

    return plainToInstance(
      StorefrontOfferDetailEntity,
      {
        offer: this.toOfferEntity(row),
        siblingOffers: siblings.map((item) => this.toOfferEntity(item)),
        categories: await this.categories.getPaths(this.dataSource.manager, row.storeProductUuid),
      },
      { excludeExtraneousValues: true },
    );
  }

  private readPage<T extends ObjectLiteral>(
    builder: SelectQueryBuilder<T>,
    query: Partial<GetAllStoreProductsCommand>,
    alias: 'storeProduct' | 'offer',
    scope = 'store.' + alias + '.list',
  ) {
    const { limit, nextToken, offset, sortBy = 'createdAt', sortDirection = 'desc', ...filters } = query;
    const codes = (value: string | string[] | undefined) =>
      value === undefined ? undefined : [...new Set(Array.isArray(value) ? value : [value])].sort();
    const order: CursorOrder[] =
      sortBy === 'price'
        ? applyStoreProductPriceSort(builder, alias, sortDirection)
        : [
            {
              expression: sortBy === 'name' ? 'productSnapshot.name' : alias + '.' + sortBy,
              direction: sortDirection === 'asc' ? 'ASC' : 'DESC',
              type: sortBy === 'name' ? 'text' : 'timestamp',
            },
            { expression: alias + '.uuid', direction: sortDirection === 'asc' ? 'DESC' : 'ASC', type: 'uuid' },
          ];
    return this.pagination.read(
      builder,
      { limit, nextToken, offset },
      {
        scope,
        filters: { ...filters, categoryUuid: codes(filters.categoryUuid), brandCode: codes(filters.brandCode) },
        order,
      },
    );
  }

  private applyFilters<T extends ObjectLiteral>(
    builder: SelectQueryBuilder<T>,
    query: Partial<GetAllStoreProductsCommand>,
  ) {
    const fields = [
      ['shopUuid', 'storeProduct.shopUuid'],
      ['productUuid', 'storeProduct.productUuid'],
      ['productStatus', 'storeProduct.status'],
      ['productShowing', 'storeProduct.showing'],
      ['variantStatus', 'offer.status'],
      ['variantShowing', 'offer.showing'],
    ] as const;
    for (const [field, column] of fields) {
      if (query[field] !== undefined) builder.andWhere(`${column} = :${field}`, { [field]: query[field] });
    }
    if (query.brandCode !== undefined) {
      builder.andWhere('productSnapshot.brandCode = ANY(CAST(:brandCodes AS varchar[]))', {
        brandCodes: Array.isArray(query.brandCode) ? query.brandCode : [query.brandCode],
      });
    }
    if (query.categoryUuid !== undefined) {
      builder.addCommonTableExpression(
        `SELECT uuid, shop_uuid FROM category WHERE uuid = ANY(CAST(:categoryUuids AS uuid[]))
         UNION
         SELECT child.uuid, child.shop_uuid FROM category child
         JOIN category_branch parent ON child.parent_uuid = parent.uuid AND child.shop_uuid = parent.shop_uuid`,
        'category_branch',
        { recursive: true },
      );
      builder.andWhere(
        `EXISTS (
          SELECT 1 FROM store_product_category link
          JOIN category_branch branch ON branch.uuid = link.category_uuid AND branch.shop_uuid = link.shop_uuid
          WHERE link.store_product_uuid = "storeProduct"."uuid" AND link.shop_uuid = "storeProduct"."shop_uuid"
        )`,
        { categoryUuids: Array.isArray(query.categoryUuid) ? query.categoryUuid : [query.categoryUuid] },
      );
    }
    this.applyInventoryFilters(builder, query, 'inventory');
    if (query.search) {
      const records = builder
        .subQuery()
        .select('1')
        .from(AccountingRecordModel, 'searchedRecord')
        .leftJoin('searchedRecord.inventory', 'searchedInventory')
        .where('searchedRecord.offerUuid = offer.uuid')
        .andWhere('searchedRecord.search_vector @@ store_search_query(:search)');
      this.applyInventoryFilters(records, query, 'searchedInventory');
      builder.andWhere(`EXISTS ${records.getQuery()}`, { search: query.search });
    }
    return builder;
  }

  private applyInventoryFilters<T extends ObjectLiteral>(
    builder: SelectQueryBuilder<T>,
    query: Partial<GetAllStoreProductsCommand>,
    alias: string,
  ): void {
    const fields = [
      ['quantity', `${alias}.quantity`],
      ['reserved', `${alias}.reserved`],
      ['available', `(${alias}.quantity - ${alias}.reserved)`],
    ] as const;
    for (const [field, column] of fields) {
      const minimum = `${field}Min` as const;
      const maximum = `${field}Max` as const;
      if (query[minimum] !== undefined) builder.andWhere(`${column} >= :${minimum}`, { [minimum]: query[minimum] });
      if (query[maximum] !== undefined) builder.andWhere(`${column} <= :${maximum}`, { [maximum]: query[maximum] });
    }
  }

  private toEntity(row: StoreProductModel): StoreProductEntity {
    return plainToInstance(
      StoreProductEntity,
      {
        ...row,
        offers: row.offers.map((offer) => ({ ...offer, priceRange: this.priceRange(offer) })),
        categoryUuids: row.categoryLinks.map((link) => link.categoryUuid).sort(),
      },
      { excludeExtraneousValues: true },
    );
  }
  private toOfferEntity(row: StoreOfferModel): StorefrontOfferEntity {
    return plainToInstance(
      StorefrontOfferEntity,
      { ...row, priceRange: this.priceRange(row), shopUuid: row.storeProduct.shopUuid },
      { excludeExtraneousValues: true },
    );
  }

  private buildAdminStoreProductQuery() {
    const catalogVariant = this.dataSource.manager
      .createQueryBuilder()
      .subQuery()
      .select('1')
      .from(VariantSnapshotModel, 'catalogVariant')
      .where('catalogVariant.productUuid = offer.productUuid')
      .andWhere('catalogVariant.variantUuid = offer.variantUuid')
      .andWhere('catalogVariant.status != :archivedCatalogStatus');
    const builder = this.buildStoreProductQuery(this.dataSource.manager)
      .leftJoinAndSelect(
        'storeProduct.offers',
        'offer',
        `offer.status != :archivedOfferStatus AND EXISTS ${catalogVariant.getQuery()}`,
        { archivedOfferStatus: StoreOfferStatus.ARCHIVED, archivedCatalogStatus: 'archived' },
      )
      .andWhere('storeProduct.status != :archivedProductStatus', { archivedProductStatus: StoreProductStatus.ARCHIVED })
      .andWhere('productSnapshot.status != :archivedCatalogStatus', { archivedCatalogStatus: 'archived' });

    return this.joinStoreProductRecords(builder);
  }

  private buildSnapshotQuery(manager: EntityManager) {
    const builder = this.buildStoreProductQuery(manager).leftJoinAndSelect('storeProduct.offers', 'offer');

    return this.joinStoreProductRecords(builder);
  }

  private buildStoreProductQuery(manager: EntityManager) {
    return manager
      .createQueryBuilder(StoreProductModel, 'storeProduct')
      .leftJoinAndMapOne(
        'storeProduct.shopSnapshot',
        ShopSnapshotModel,
        'shopSnapshot',
        'shopSnapshot.shopUuid = storeProduct.shopUuid',
      )
      .leftJoinAndMapOne(
        'storeProduct.productSnapshot',
        ProductSnapshotModel,
        'productSnapshot',
        'productSnapshot.productUuid = storeProduct.productUuid',
      )
      .leftJoinAndMapOne(
        'productSnapshot.brand',
        BrandSnapshotModel,
        'brandSnapshot',
        'brandSnapshot.code = productSnapshot.brandCode',
      )
      .leftJoinAndSelect('brandSnapshot.image', 'brandImage')
      .leftJoinAndSelect('storeProduct.categoryLinks', 'categoryLinks');
  }

  private joinStoreProductRecords(builder: SelectQueryBuilder<StoreProductModel>) {
    return builder
      .leftJoinAndSelect('offer.variantSnapshot', 'variantSnapshot')
      .leftJoinAndSelect('variantSnapshot.images', 'variantImages')
      .addOrderBy('variantImages.sortOrder', 'ASC')
      .addOrderBy('variantImages.imageUuid', 'ASC')
      .leftJoinAndSelect('offer.records', 'records')
      .leftJoinAndMapOne(
        'records.currentPrice',
        PriceHistoryModel,
        'current_price',
        'current_price.recordUuid = records.uuid AND current_price.uuid = ' +
          '(SELECT price.uuid FROM price_history price WHERE price.record_uuid = records.uuid ORDER BY price.created_at DESC, price.uuid DESC LIMIT 1)',
      )
      .leftJoinAndSelect('current_price.currency', 'current_price_currency')
      .leftJoinAndSelect('records.clarifications', 'clarifications')
      .leftJoinAndSelect('records.inventory', 'inventory')
      .addOrderBy('records.order', 'ASC')
      .addOrderBy('clarifications.position', 'ASC')
      .addOrderBy('offer.createdAt', 'ASC');
  }

  private buildStoreOfferQuery(manager: EntityManager = this.dataSource.manager) {
    return manager
      .createQueryBuilder(StoreOfferModel, 'offer')
      .innerJoinAndSelect('offer.storeProduct', 'storeProduct')
      .andWhere('storeProduct.status = :activeProductStatus', { activeProductStatus: StoreProductStatus.ACTIVE })
      .andWhere('offer.status = :activeOfferStatus', { activeOfferStatus: StoreOfferStatus.ACTIVE })
      .andWhere('storeProduct.showing = true')
      .andWhere('offer.showing = true')
      .andWhere('(inventory.quantity - inventory.reserved) > 0')
      .leftJoinAndMapOne(
        'offer.productSnapshot',
        ProductSnapshotModel,
        'productSnapshot',
        'productSnapshot.productUuid = offer.productUuid',
      )
      .leftJoinAndMapOne(
        'productSnapshot.brand',
        BrandSnapshotModel,
        'brandSnapshot',
        'brandSnapshot.code = productSnapshot.brandCode',
      )
      .leftJoinAndSelect('brandSnapshot.image', 'brandImage')
      .leftJoinAndSelect('offer.variantSnapshot', 'variantSnapshot')
      .andWhere('productSnapshot.status != :archivedCatalogStatus', { archivedCatalogStatus: 'archived' })
      .andWhere('variantSnapshot.status != :archivedCatalogStatus')
      .leftJoinAndSelect('offer.records', 'records')
      .leftJoinAndMapOne(
        'records.currentPrice',
        PriceHistoryModel,
        'current_price',
        'current_price.recordUuid = records.uuid AND current_price.uuid = ' +
          '(SELECT price.uuid FROM price_history price WHERE price.record_uuid = records.uuid ORDER BY price.created_at DESC, price.uuid DESC LIMIT 1)',
      )
      .leftJoinAndSelect('current_price.currency', 'current_price_currency')
      .leftJoinAndSelect('records.clarifications', 'clarifications')
      .leftJoinAndSelect('records.inventory', 'inventory')
      .addOrderBy('records.order', 'ASC')
      .addOrderBy('clarifications.position', 'ASC');
  }

  private async loadPrices(rows: StoreProductModel[], manager: EntityManager): Promise<void> {
    const records = rows.flatMap((row) => row.offers.flatMap((offer) => offer.records));
    if (!records.length) return;
    const prices = await manager.find(PriceHistoryModel, {
      where: { recordUuid: In(records.map((record) => record.uuid)) },
      relations: { currency: true },
      order: { createdAt: 'DESC', uuid: 'DESC' },
    });
    const byRecord = new Map<string, PriceHistoryModel[]>();
    for (const price of prices) {
      const history = byRecord.get(price.recordUuid) ?? [];
      history.push(price);
      byRecord.set(price.recordUuid, history);
    }
    for (const record of records) record.prices = byRecord.get(record.uuid) ?? [];
  }

  private priceRange(offer: StoreOfferModel) {
    const prices = offer.records.flatMap((record) => {
      const price = record.currentPrice;
      return price ? [price] : [];
    });
    if (!prices.length || prices.some((price) => price.currencyCode !== prices[0].currencyCode)) return null;
    const units = (value: string) => BigInt(value.replace('.', ''));
    let min = prices[0];
    let max = prices[0];
    for (const price of prices) {
      if (units(price.value) < units(min.value)) min = price;
      if (units(price.value) > units(max.value)) max = price;
    }
    return { min: min.value, max: max.value, currencyCode: min.currencyCode, currency: min.currency };
  }
}
