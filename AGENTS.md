# @service/store

`sellgar.store.service` - сервис продаваемых товаров. Он отделен от `sellgar.product.service`, потому что каталог описывает структуру товара, а store описывает фактический товар для продажи.

## Граница

- Product service владеет catalog product/variant/property/image.
- Shop service владеет магазинами/каналами продаж.
- Store service владеет категориями магазина: отдельное дерево на shopUuid.
- Store service должен владеть sellable product, связью с вариантом, учетными записями, ценой, остатками и резервами.

## Правила

- Не переносить legacy `store` из product service один-в-один.
- Не добавлять cart/order lifecycle в этот сервис.
- Не хранить catalog product data как источник истины; хранить external UUID и
  минимальные snapshots для локальной проверки и read-model.
- `product_snapshot` и `variant_snapshot` содержат минимально **достаточные** данные отображения:
  идентификаторы, версии, названия, описания, статус, ссылку на бренд, заполненные характеристики
  с подписями/единицами и используемыми опциями. Поля шаблона без значений и метаданные
  редактора каталога не копируются.
- Бренд хранится в отдельной `brand_snapshot`, изображение бренда — OneToOne
  `brand_snapshot_image`. FK `product_snapshot.brand_code` связывает товар с брендом.
  `brand.created/updated` обновляют бренд через собственные outbox/inbox и версию,
  без перепубликации товаров.
- Связи изображений: `product_snapshot` OneToMany `variant_snapshot`,
  `variant_snapshot` OneToMany `variant_snapshot_image`. Изображения принадлежат варианту.
- `variant_snapshot_image` хранит упорядоченные source/path/fileName/imageUuid варианта.
  Это локальные ссылки отображения из Product snapshot, не общая File-проекция.
- Store самостоятельно читает список и карточку торговой позиции из своей БД.
  Client gateway не обращается к Product/Brand для этих запросов. Product нужен
  обработчикам событий и явному восстановлению, не пользовательскому чтению.
- Список `store.offer.getAll` выбирает до 8 изображений на каждый вариант в SQL,
  по sort_order/image_uuid. `getByUuid` получает полный набор. Это правило выборки,
  не ограничение хранения или Thumbs. Соседние предложения исключают текущий UUID
  и выбирают по одному изображению в SQL; шлюз не сокращает полученный набор.
- Currency является общей бизнес-сущностью и называется `currency`, без
  `shopCurrency`, `variantCurrency` или других переименований.
- Product/variant snapshot consumer должен применять `payload.status` как источник истины. Имя события
  (`*.deleted`, `*.disabled`, `*.archived`) можно использовать только как fallback для старых
  сообщений без явного `status`.
- Принятые уточнения учетных записей — только текстовые value, без Property FK.
- У store_product/store_offer нет артикула; уникальный article принадлежит accounting_record.
- Перед расширением таблиц сверять целевую модель `store_product`,
  `store_offer`, `accounting_record`, `record_clarification`, `price_history`,
  `record_inventory`, `inventory_movement`, `inventory_reservation` и
  `inventory_reservation_item`. Контракт резерва — `docs/reservations.md`.
- `store_offer` обязан ссылаться на `store_product` и `variant_snapshot` через
  composite FK с `product_uuid`: вариант из другого product не должен пройти
  даже при ошибке в прикладном коде.
- Деньги хранить как PostgreSQL `numeric(12,2)`, а в TypeScript DTO/entity держать
  строкой. Не добавлять TypeORM transformer в `number` и не возвращать цену как
  JS floating-point.
- Остатки не менять через `updateStoreProduct`. Текущее состояние хранит
  `record_inventory`, история причин хранится в `inventory_movement`; они пишутся
  вместе отдельными inventory-командами.
- Команды списков `store.product.getAll` и `store.offer.getAll`
  принимают один плоский `query`: search, shopUuid, productUuid, productStatus,
  productShowing, variantStatus, variantShowing, quantityMin/Max, reservedMin/Max,
  availableMin/Max. Списки и публичная карточка предложения исключают собственные
  archived StoreProduct/StoreOffer в SQL, включая вложенные offers и siblingOffers.
  Disabled и скрытые записи не являются архивом.
- Административная `store.product.getByUuid` принимает только `{ uuid }`, без query.
  Она возвращает полный товар с вариантами и учётными записями, включая архивные,
  скрытые и нулевые остатки. Используется то же полное чтение, что для снимка.
- Read Entity допускает offers=[]: собственный статус корня не определяется
  наличием действующих предложений. Ограничение команды создания не ослабляется.
- Фильтры применяются SQL к одной цепочке product–offer–record и ограничивают
  состав вложенных offers/records. Границы включительные; false и 0 не пропускаются.
  Эти фильтры не передаются в получение сущности по UUID.
- Публичная `store.offer.getByUuid` принимает только `{ uuid }`, без query.
  Видимость Store Product/Offer и доступность записи (> 0) закреплены в SQL,
  включая siblingOffers. Скрытый UUID или отсутствие доступного остатка дают 404.
  Поиск, категории, бренды, сортировка и пагинация не меняют получение карточки.
- `categoryUuid` принимает UUID или массив UUID и выбирает объединение выбранных
  категорий со всеми их потомками (ИЛИ между ветками, И с остальными фильтрами) через
  recursive CTE и EXISTS по привязкам Store Product. Совпадение нескольких привязок
  не дублирует корни продуктов/офферов; полный набор categoryUuids сохраняется.
  Пустая, неизвестная или не принадлежащая выбранному магазину категория даёт пустой
  список; пустой массив также даёт пустой список. Без параметра категория не
  ограничивает выдачу; null и не-UUID, в том числе внутри массива, отклоняются.
- `brandCode` принимает строку или массив кодов; между кодами ИЛИ, с остальными
  фильтрами И. Сравнение точное, по product_snapshot.brand_code; данные отображения
  бренда берутся из связанной brand_snapshot. Пустой массив даёт пустую выдачу.
  Код сохраняется из product.created/updated и полного synchronizeProduct.
  Снимок без brandCode не стирает уже известный код. Старые NULL-проекции перед
  включением фильтра заполняются существующей store.catalog.synchronize.
- Публичные список и карточка закрепляют в SQL Store active-статусы Store Product/Offer,
  showing=true и положительный доступный остаток. Client gateway передаёт только магазин
  и пользовательские фильтры списка; условия публичной выдачи не задаются параметрами. Архив каталога
  каскадно архивирует продажи: Product — StoreProduct и все его StoreOffer;
  Variant — соответствующие StoreOffer во всех магазинах. Учётки, цены и остатки
  сохраняются. CatalogArchiveRepository вызывается в транзакции применения
  Product snapshot, включая recovery, и пишет Store outbox. Повтор не меняет версии.
  Создание/изменение блокирует каталог до StoreProduct, как и применение снимка.
- Полные store.product.getSnapshot/getSnapshots и getByRecordUuid предназначены
  для интеграционного recovery; они включают архив и не открываются в gateway.
  Outbox и результат архивной команды получают полный снимок в транзакции записи.
  CatalogSyncService читает catalog.v2.product.getSnapshot, а не обычную карточку.
- `search` использует PostgreSQL FTS по названиям product/variant snapshot и
  артикулу accounting_record. Только эти поля; уточнения и описания не индексируются.
  Один `accounting_record.search_vector` и один GIN `accounting_record_search_idx`.
  Миграционные триггеры обновляют документ при переименованиях и новых записях.
  Поиск поддерживает префиксы и русские словоформы; ILIKE/LIKE для поиска запрещены.
- Поиск по артикулу отбирает соответствующую ветку варианта, сохраняя остальные
  записи этой ветки, если числовые фильтры их не исключают. Поисковая запись сама
  обязана удовлетворять заданным inventory-границам.
- Внешние события применять через idempotent `inbox_event`; при `version_gap`
  или `missing_parent` писать `sync_issue`, а не применять событие вслепую.
- При разрыве версий Product consumer вызывает существующий CatalogSyncService и восстанавливает полный снимок у Product service до ACK. Ошибка восстановления приводит к NACK/requeue; `synchronizeProduct` закрывает покрытые снимком sync_issue и parked inbox-записи. Порядок доставки событий не должен оставлять проекцию навсегда устаревшей.
- Shop gap восстанавливается через shop.getByUuid до ACK. SHOP_COMMAND_QUEUE указывает
  на командную очередь Shop. UUID и версия ответа проверяются; снимок не может быть старше
  полученного события. Upsert, закрытие sync_issue и parked inbox выполняются в одной
  транзакции под общей с событиями блокировкой агрегата. Ошибка — NACK/requeue.
- Повтор parked Product-события снова требует восстановления, даже если предшественник уже применён. Иначе неудавшийся recovery может закончиться ACK без закрытия остальных разрывов. Проверка: `yarn test:integration snapshot-recovery` использует только временную схему PostgreSQL.

## Проверка

Изолированный стенд сравнения `tsvector` в строке и отдельной таблице находится
в `code/benchmarks/search/README.md`. Только синтетические схемы
`store_search_bench_inline`, `store_search_bench_separate` и
`store_search_bench_document`, без миграции public.
Стенд проверяет сортировки и SQL keyset, не заменяет проверки реального Store API.

```bash
yarn --version
yarn build
```

Изменения схемы выполняются явными миграциями, synchronize отключен. Сверяйте
контракты и примеры команд с README.md. Product snapshot принимает
product_srv schemaVersion=3/4; новый контракт ссылок source/path приходит в schemaVersion=4. Bootstrap: один Nest-контекст с двумя RMQ-очередями и внутренним health HTTP на 8080.
OutboxModule из @sellgar/outbox подключается один раз в ApiV1Module. Общий пакет
в code/library/sellgar.outbox.library владеет writer, repository, relay, retry, timeout
и метриками. В сервисе остаются STORE_OUTBOX_OPTIONS и доменный StoreEventRepository,
передающий событие OutboxWriter с текущим EntityManager. Локальные копии relay/repository запрещены.
Порядок публикации внутри `(producer, aggregateType, aggregateUuid)` определяется
`aggregateVersion`. Любой неопубликованный предшественник, включая dead/backoff,
блокирует последующие версии. Разные агрегаты не блокируют друг друга. Relay
повторяет claim в пределах суммарного batchSize; порядок UPDATE RETURNING не используется.

## Сохраняемые коды категорий

- `category.code` — varchar(256), `^[a-z0-9]+(-[a-z0-9]+)*$`, уникален среди
  соседей одного shop. Полный адрес не хранится, связи остаются по UUID.
- create без code генерирует его из name с защитой коллизий; update без code
  сохраняет существующий. Code возвращается в дереве, карточке и category paths.
- Миграция заполняет существующие записи без изменения версий/дат/связей.
  Default UUID нужен старому writer при rolling deploy. Исторические результаты
  команд и outbox не переписывать; CategoryService дополняет старый ответ code.
- Сначала Store, затем gateways. Детали контракта и rollback — README.

## Категории товара Store

- Store Product связан с несколькими конечными категориями своего магазина.
- categoryUuids в create/update задаёт полный набор; [] очищает, отсутствие поля в PATCH сохраняет привязки.
- Все изменения, версия и outbox фиксируются одной транзакцией. Чужие категории, ветви и дубли отклоняются.
- Связи находятся в store_product_category, composite FK проверяют общий shopUuid.
- Категории, назначенные товарам, нельзя превращать в ветви до переноса привязок. Записи категорий и привязок сериализуются общей блокировкой магазина.

## Порядок учётных записей

- `AccountingRecord.order` — неотрицательное целое, уникальное внутри оффера. Store возвращает records по order; дата и UUID не задают отображение.
- Metadata-команда принимает order у записи; отсутствие сохраняет текущий порядок, новая запись без order добавляется в конец. Перестановка сохраняется атомарно с версией Store Product и событием; идентичность и остатки не меняются.

## Деплой

- Рабочая ветка — `development`, выпуск — `master`; без запроса новые ветки не создавать.
- Yarn root, исходники, tests и nested outbox находятся в `code/`; команды выше выполнять оттуда.
- В корне находятся Dockerfile, `.github/` CI и `helm/` values. Общий chart — в infrastructure.
- ConfigMap приложения монтирует `.env`; credentials приходят из Secret env refs.
- Внутренние container/Service: 8080, без Ingress. `/health` проверяет PostgreSQL и оба RMQ-consumer.
- CI проверяет unit/integration tests на временной PostgreSQL 16; финальный runtime не содержит БД или test tooling.
- Миграционный Job предшествует Deployment. Локальные данные и env в Git/образ не включать.

## Цены учётных записей

Цена и история принадлежат accounting_record (price_history.record_uuid), не store_offer.
Новая запись требует currentPrice; отсутствие поля у существующей сохраняет цену.
Смена цены закрывает предыдущую строку и создаёт новую в транзакции Store Product с его версией и outbox.
В полном снимке history загружается отдельным batch-запросом, без JOIN history × records × clarifications.
priceRange вычисляется Store по уже отфильтрованным records; при разных валютах единого диапазона нет.
Store Product event schemaVersion=3, Inventory event schemaVersion=2. Порядок несовместимой миграции описан в README.

## Резервы заказов

- RMQ `store.reservation.reserve/get/adjust/release/settle` — внутренние интеграционные
  команды. В gateway они не открываются; их вызывает Order orchestration.
- Резерв относится к одному orderUuid и shopUuid, содержит целый набор recordUuid.
  Нельзя зарезервировать часть набора при отказе другой строки.
- FSM: active → settled/released; отмена до создания оставляет released tombstone.
  Повторы не меняют остатки или версии; запоздалый reserve не оживляет отмену.
- Не сравнивать цену резерва с текущей ценой. Order принимает серверный расчёт Cart.
  В резерве нет денег и самостоятельного TTL. Только Order управляет сроком счёта.
- Оплата не меняет quantity. Окончательный settle задаёт принятые и отказанные
  количества для ВСЕХ строк. SALE уменьшает quantity/reserved, RELEASE — reserved.
- Изменения и журнал движений используют InventoryRepository; outbox пишется в той
  же транзакции. Inventory schemaVersion=2, Reservation schemaVersion=1.
- Таблицы резерва управляются явной SQL-миграцией и SQL repositories; synchronize
  запрещён. История резерва не удаляется автоматически при rollback миграции.
- Отдельная политика каскадной отмены существующих заказов при архиве ещё не принята;
  не добавлять её в catalog consumer без согласования пользователя.

## Контракт CI/CD

- Отдельный Docker target `tests` и job `unit` обязательны; сборка и деплой зависят от успешных юнит-тестов.
- Есть отдельный `migration` image и job `migrate`; unit запускается до build, migrate — после publish.
- CI/CD и конфигурация описаны в разделе «CI и доставка» README. Python/smoke wrappers удалены; команды Helm/kubectl видны в общих workflows.

- Самостоятельные списки используют @sellgar/pagination: limit/nextToken, ответ items/meta, без totalRows и COUNT всей выборки. HMAC-ключ приходит только из Secret. Подробности — README. Вложенные коллекции и снимки не пагинировать.

- Order management добавляет `store.reservation.releaseItems` и `store.reservation.restock`:
  scope + commandId + items[{recordUuid,quantity}] с положительными дельтами.
  releaseItems оставляет резерв active и освобождает только заданные удержанные единицы.
- `store.reservation.adjust` принимает полный целевой набор существующих строк с
  quantity >= 0. Только active: добавляемая разница проверяется на доступность,
  уменьшение освобождает резерв; всё применяется атомарно. Все нули закрывают резерв
  как released. Новый SKU не добавляется; решение о допустимости изменения до оплаты
  принадлежит Order. Тот же target не меняет version, movements или outbox.
- `inventory_reservation_item.quantity` — накопленное число всех зарезервированных
  единиц: добавление увеличивает quantity, уменьшение увеличивает releasedQuantity.
  Текущее удержание = quantity - releasedQuantity; cumulative quantity <= PostgreSQL int.
- Итоговый settle использует cumulative quantity = accepted + total released. Ранее
  освобождённое не освобождается повторно; полный release учитывает эту же историю.
- restock допускается только для settled резерва, cumulative receipt <= accepted.
  Order дополнительно ограничивает receipt уже согласованным return. Приход создаёт
  inventory_movement receipt с sourceType=order; refund не вызывает restock.
- `restockedQuantity` возвращается отдельно для каждой строки резерва. История receipt
  защищена от удаления обратной миграцией. Повтор команды не повторяет движение.

- Списки Store Product/Offer поддерживают sortBy=name|price|createdAt|updatedAt и
  sortDirection=asc|desc. name — имя product_snapshot через существующий join,
  даты — поля корня списка. После имени/даты используется уникальный UUID;
  смена сортировки требует первой страницы без прежнего nextToken.

- Сортировка price агрегирует текущие цены только прошедших SQL-фильтры записей:
  MIN для asc, MAX для desc; без цены — в конце, 0 — обычная цена. Агрегат
  соединяется с тем же отфильтрованным запросом до keyset-пагинации; внутри
  product/offer порядок records не меняется. Система предполагает одну валюту.

## Изображения категорий

- Category.image — OneToOne к category_image, уникальный category_uuid. Запись владеет
  imageUuid (локальный ID), source=s3|external, path, fileName, sortOrder=0.
- images[] на границе содержит максимум одну запись. PATCH без поля сохраняет её,
  [] очищает. Связь, версия категории и собственное category event атомарны.
- File/Product image lookup, File consumer и category cleanup events удалены.
  Замена ссылки не удаляет S3. Product schemaVersion=3/4 принимаются минимальной проекцией.
