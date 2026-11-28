# sellgar.store.service

Store владеет связями магазина с каталогом, учетными записями, ценами и остатками.
Каталогом владеет product_srv, информацией магазина — shop_srv.

Внутренние резервы заказов: [контракт, FSM и RMQ API](docs/reservations.md).
Резервирование набора атомарно; оплата не списывает остаток, время жизни счёта
принадлежит Order. Order/Payment и пользовательский checkout пока не подключены.

## Модель

```text
store_product (shop_uuid, product_uuid)
  └─ store_offer (variant_uuid)
       ├─ accounting_record (uuid, уникальный article, order внутри оффера)
       │    ├─ record_clarification (position, value)
       │    ├─ price_history (record_uuid, value, currency_code)
       │    └─ record_inventory (quantity, reserved, version)
       └─ accounting_record ...
```

На одну связь store_product–variant_uuid приходится одна store_offer.
При ее создании появляется учетная запись с нулевым остатком. Без дополнительных
уточнений clarifications — пустой массив. Для размера, комплектации или другой
конкретизации можно заполнить первоначальную запись и добавить следующие.
Уточнения — произвольные строки, без name и без ссылок на каталоговые свойства.
Они не участвуют в учете отдельно от своей записи.

Артикулы находятся только в accounting_record. Реализация обеспечивает их
уникальность во всей базе Store (с учетом регистра). При отсутствии article
создается `SKU-<uuid записи>`; менеджер может передать свой артикул.
Это техническое правило данной реализации; отдельный бизнес-формат артикула
RFC пока не определяет.

Цена и полная история принадлежат accounting_record. У store_offer нет общей редактируемой цены.
PostgreSQL хранит numeric(12,2), API — decimal string, например `"1500.00"`.
Quantity и reserved — целые числа. Дробный учет и партии не реализованы.
У store_product и store_offer нет article и нет общего редактируемого остатка.

FK защищают принадлежность варианта каталога товару, а учетной записи — store_offer.
Учетную запись с остатком/движениями нельзя физически удалить.
CHECK запрещает отрицательные остатки и reserved > quantity. Уточнения сохраняют
порядок через position. Полные свойства, изображения и бренды каталога в Store
не копируются: gateway собирает карточку через сервисы-владельцы.

## Команды

RMQ patterns:

- store.product.getAll: `{ query: { search?, shopUuid?, productUuid?, categoryUuid?, ... } }`;
- store.product.getByUuid: `{ uuid, query? }`;
- store.product.getSnapshot: `{ uuid }` — полный внутренний снимок для recovery;
- store.product.getSnapshots: `{ query: { limit?, nextToken? } }` — полные внутренние
  снимки, включая архивные; отдельная область курсора для bootstrap Cart;
- store.product.getByRecordUuid: `{ recordUuid }` — полный Store Product по учетной записи,
  включая скрытые/архивные связи и нулевые остатки; внутреннее восстановление проекций Cart.
- store.product.create: `{ commandId, shopUuid, productUuid, showing, offers }`;
- store.product.update: `{ commandId, uuid, expectedVersion, showing?, offers? }`;
- store.product.archive: `{ commandId, uuid, expectedVersion }`;
- store.offer.getAll: `{ query? }` — фильтрованный список предложений, исключающий собственный архив Store;
- store.offer.getByUuid: `{ uuid, query? }` — связь с учетными записями, соседние варианты и категории товара;
- store.inventory.receipt / writeOff / adjust:
  `{ commandId, recordUuid, expectedVersion, quantity, reason?, sourceUuid?, createdBy? }`;
- store.catalog.synchronize: `{ productUuid }` — один запрос актуального снимка у каталога.

Обычные списки и карточки исключают архивные StoreProduct/StoreOffer в SQL до
пагинации, в том числе из вложенных offers и siblingOffers. Явный архивный статус
в query не открывает архив. Архивный UUID возвращает NotFound. Disabled и скрытые
записи остаются доступны без соответствующих дополнительных фильтров.
Снимки, архивные события и внутреннее чтение по recordUuid сохраняют полный состав.
CatalogSync использует отдельную команду `catalog.v2.product.getSnapshot`.

`categoryUuid` — необязательный UUID или массив UUID в общем плоском query списков и
карточек. Он ограничивает выдачу товарами, назначенными хотя бы одной выбранной
категории или любому её потомку в том же магазине. Между ветками действует ИЛИ,
между категорией и остальными фильтрами — И. SQL проверяет существование привязки,
поэтому несколько совпадающих категорий не размножают предложения в выдаче. У продукта
сохраняется полный набор `categoryUuids`, а не только совпавшие привязки.
Фильтр сочетается с `shopUuid`, поиском, статусами, показом и остатками.
Неизвестная категория, категория без товаров или категория другого магазина при
заданном `shopUuid` возвращает пустой список; карточка без совпадения — 404.
Без `categoryUuid` поведение прежнее; пустой массив выбирает ноль товаров.
Пустая строка, null и не-UUID, в том числе внутри массива, дают 400.
Пагинация текущим query не поддерживается.

`brandCode` — необязательная строка или массив кодов брендов. Store выбирает товары
по точному коду в `product_snapshot.brand_code`, до выбора страницы. Несколько
кодов объединяются по ИЛИ; категория, поиск, статусы и остатки применяются по И.
Неизвестный код и пустой массив возвращают пустой список. Отсутствие параметра
не ограничивает бренды; пустая строка, null и нестроковые элементы дают 400.

### Заполнение проекции бренда при раскатке

Миграция `ProductSnapshotBrand1795500000000` добавляет nullable `brand_code` и индекс.
Product уже публикует brandCode в полном снимке schemaVersion=3; нового события или
схемы производителя не требуется. Store сохраняет код при применении событий и
`store.catalog.synchronize`, включая синхронизацию той же версии. Снимок старой
формы без кода не стирает известный бренд; устаревшая версия не меняет проекцию.

Порядок: миграция → новый Store → заполнение существующих проекций → gateway/UI.
После запуска нового Store получить `product_uuid` из
`SELECT product_uuid FROM product_snapshot WHERE brand_code IS NULL ORDER BY product_uuid`
и для каждого вызвать существующую RMQ-команду `store.catalog.synchronize` с
`{ productUuid }`. Повтор безопасен; ошибка синхронизации требует повторного вызова.
Перед включением ссылки бренда запрос
`SELECT count(*) FROM product_snapshot WHERE brand_code IS NULL` должен вернуть 0.
Данные берутся у Product, без прямого доступа Store к чужой БД и без новых bootstrap-скриптов.

Пример offers при создании:

```json
[
  {
    "variantUuid": "UUID варианта из product_srv",
    "showing": true,
    "records": [
      { "currentPrice": { "value": "1500.00", "currencyCode": "RUB" }, "article": "BLUE-S", "order": 0, "clarifications": [{ "value": "S евростандарт" }] },
      { "currentPrice": { "value": "1700.00", "currencyCode": "RUB" }, "article": "BLUE-L", "order": 1, "clarifications": [{ "value": "L евростандарт" }] }
    ]
  }
]
```

Новая связь требует хотя бы одну запись с currentPrice. Пустой records запрещен.
При правке records можно не передавать — существующие записи сохранятся. Для изменения существующего offer или record передается его uuid;
без uuid создается новый. При update не перечисленные записи сохраняются.
clarifications не переданы — сохраняются; `[]` — очищаются; массив — заменяет
уточнения с сохранением указанного порядка. Для существующего offer нужны
variantUuid и showing; нельзя перенести его в другой товар.
Цена редактируется только через records[].currentPrice. Отсутствие цены у существующей
записи сохраняет её текущее значение; новая запись без цены отклоняется.
Устаревший offers[].currentPrice явно отклоняется, а не распространяется на все записи.

Приход и списание используют положительную quantity, корректировка — целевой
остаток, включая ноль. expectedVersion относится к record_inventory.version,
а не к версии карточки или учетной записи. Нельзя списать зарезервированный остаток.
Каждое изменение остатков пишет inventory_movement, outbox_event и command_request
в одной транзакции. Повтор commandId с тем же запросом возвращает сохраненный
результат; иной запрос с тем же id отклоняется. Конкурирующие команды со старой
версией отклоняются без частичных изменений. При update карточки остатки не меняются.
Резервирование для заказа и lifecycle cart/order в эту реализацию не входят.

## События и снимки

По согласованию с пользователем от 2026-10-12 bootstrap использует один
Nest-контекст с двумя RMQ microservices: очередь команд и очередь событий.
Сервисы, пул PostgreSQL и outbox relay создаются один раз. Штатный hybrid bootstrap
требует platform-express, но внутренний HTTP health доступен на PORT (default 8080). Outbox relay использует
прежний claim с FOR UPDATE SKIP LOCKED.
События подтверждаются ack после завершения inbox-транзакции.

Store принимает product.created/product.updated только от product_srv,
schemaVersion=3. Shop использует текущие shop.created/shop.updated.
Дубликаты и старые версии игнорируются через inbox; разрыв версий создает sync_issue.
store.catalog.synchronize выполняет единственный authoritative read, разрешает
покрытые снимком разрывы и не откатывает более новую версию. Опросов нет.
После сброса Store эту команду нужно выполнить для уже существующих товаров;
новые товары приходят через события. Каталоговые UUID прежнего сервиса не подменяются.

Создание, изменение и архивирование карточки сохраняют прежние patterns:
store.product.created, store.product.updated и store.product.archived.
Payload Store Product имеет schemaVersion=3, Inventory — schemaVersion=2.
Для остатков pattern store.inventory.updated с aggregateType=record_inventory:
payload содержит recordUuid и текущие quantity/reserved/available/version.
Обычные list и detail исключают собственный архив Store и архив каталога по локальным
`product_snapshot.status` / `variant_snapshot.status` непосредственно в SQL до пагинации.
Архивный Product исключает Store Product целиком, архивный Variant — связанное предложение,
даже если его собственный статус Store ещё активен. Неархивный Store Product может остаться
с пустым `offers`. Полные внутренние снимки для синхронизации сохраняют архивные связи.
Для соединений используются существующие UUID-индексы; запрос к базе Product не требуется.
Политика storefront добавляет ограничения показа и наличия.

При архивировании Product Store архивирует его StoreProduct и все StoreOffer во всех
магазинах; при архивировании Variant — только соответствующие StoreOffer. Применение
снимка, изменение статусов и событие Store фиксируются одной транзакцией. Повторные
и старые снимки не создают повторных изменений. Учётки, цены, остатки и история сохраняются.
Восстановление каталога автоматически не восстанавливает связанные продажи.

`store.catalog.archiveImpact { productUuid, variantUuid? }` возвращает `offerCount` и
`shopCount` для подтверждения в Admin. `store.catalog.synchronizeSnapshot` принимает
полный снимок Product; Product ожидает её завершения после архивирования. Обычные
события и recovery используют то же применение снимка и каскада.

## Схема базы и запуск

synchronize отключен. Начальная миграция рассчитана на пустую базу; автоматического
обновления старой offer_inventory нет. Локальная store_srv пересоздана с разрешения
пользователя; валюты и shop_snapshot сохранены, каталоговые снимки загружены из v2.
Откат с удалением учетных данных автоматически не выполняется.

```bash
yarn migration:run
yarn migration:show
yarn start:dev
```

Конфигурация описана в .env.example. PRODUCT_COMMAND_QUEUE должен совпадать с
очередью текущего Product service. Доменные команды остаются в RMQ; внутренний `/health` проверяет БД и оба consumer.

## Проверка

```bash
yarn build
yarn test --runInBand
yarn test:integration
```

Интеграционные тесты создают и удаляют только собственную случайную PostgreSQL
схему в настроенной базе. Проверяют миграцию, FK, учет, rollback, идемпотентность,
конкурентные записи, уточнения, фильтры и обработку событий. Доступ к PostgreSQL
обязателен; рабочие таблицы public тесты не очищают.

## Дерево категорий магазина

Store владеет категориями. `store.category.getTree` принимает `{ shopUuid }` и
возвращает `{ shopUuid, nodes }`. Дерево полное, без пагинации; корни находятся в
`nodes`, непосредственные потомки — в `children`, у листьев `children: []`.
Узел: uuid, version, shopUuid, parentUuid (null у корня), name, description
(string|null), sortOrder, createdAt/updatedAt (ISO), children. Порядок соседей:
`sortOrder`, затем UUID. Одинаковые названия в разных ветках допустимы.

Схема создаётся миграцией `CreateCategoryTree1794733200000`. Composite FK не
разрешает родителя из другого магазина. Удаление родителя с детьми запрещено.
Названия среди соседей уникальны без учёта регистра; крайние пробелы запрещены.
Неизвестный shop snapshot даёт 404, существующий магазин без категорий — пустое
дерево. Повреждённое дерево (цикл/пропавший родитель) не выдаётся частично.

Команды карточки:

- `store.category.getByUuid`: `{ uuid }` → отдельная Category без children.
- `store.category.create`: `{ commandId, shopUuid, parentUuid, name, description }`.
- `store.category.update`: `{ commandId, uuid, expectedVersion, parentUuid, name, description }`.

ParentUuid и description обязательны, допускают null. Название обрезается по краям,
должно содержать 1–512 символов. ShopUuid неизменяем. Создание и смена родителя
добавляют узел в конец соседей. Правка сохраняет все поля атомарно и повышает version.
Повтор commandId возвращает сохранённый результат; иной запрос с тем же ID и
устаревшая версия дают 409. Дубли названия среди соседей дают 409; чужой родитель
и цикл — 400. Все изменения дерева одного магазина сериализуются advisory lock;
проверка предков выполняется под этой блокировкой, включая конкурентные переносы.
Category write и outbox `store.category.created`/`store.category.updated` фиксируются
вместе. Создание и редактирование не требуют новой миграции.

Удаление, отдельное управление порядком, привязка к store_product и проекция путей
для хлебных крошек будут реализованы отдельно.

Для локальных примеров после `yarn migration:run`:

```bash
yarn seed:categories <shopUuid>
```

Seed требует существующий shop snapshot, добавляет примеры глубиной от одного
до пяти уровней в одной транзакции. Если у магазина уже есть категории, ничего
не меняет. При запуске сервиса примеры автоматически не создаются.

### Категории продаваемого товара

`store.product.create/update` принимают `categoryUuids?: string[]`. Создание без поля
означает отсутствие категорий; PATCH без поля сохраняет набор, `[]` снимает все
привязки. Read model и outbox возвращают `categoryUuids: string[]`. Допускаются
только конечные категории того же магазина. Связи хранятся в `store_product_category`
с составными FK по магазину. Версия, связи, остальные поля и событие сохраняются
атомарно; commandId обеспечивает повтор команды.

Чтобы добавить подкатегорию в используемый товарами лист, сначала перенесите
привязки товаров. Общая блокировка shopUuid защищает правило от гонки с сохранением товара.

### Категории в карточке витрины

`store.offer.getByUuid` возвращает `categories: { categoryUuid, items: { uuid, name }[] }[]`
рядом с `offer` и `siblingOffers`. Каждая назначенная конечная категория содержит полный
путь от корня до листа. Имена и родители берутся из текущего дерева Store при чтении;
без привязок возвращается `[]`. Привязки принадлежат Store Product и общие для его вариантов.
`categoryUuids` в командах записи и административной модели остаётся массивом UUID.

### Порядок событий и восстановление Product

OutboxModule и OutboxWriter предоставляет общая workspace-библиотека `@sellgar/outbox`
из nested submodule `code/library/sellgar.outbox.library`. ApiV1Module регистрирует модуль
один раз с STORE_OUTBOX_OPTIONS; StoreEventRepository формирует payload/schemaVersion
и передаёт текущий EntityManager writer. Локальных relay/repository нет. `yarn build`
сначала собирает библиотеку. Таблица и миграции по-прежнему принадлежат Store.

Outbox публикует изменения каждого `(producer, aggregateType, aggregateUuid)` по
`aggregateVersion`. Неопубликованная младшая версия блокирует следующие, включая
ожидание retry и terminal `dead`; другие агрегаты продолжают работу. Relay
выбирает следующую версию после публикации предыдущей, в пределах общего batchSize.
Исчерпанные retry требуют восстановления оператором, а не пропуска события.

Product schemaVersion=3 consumer при разрыве версий сохраняет `sync_issue` и
запрашивает полный актуальный снимок через существующий `CatalogSyncService`.
ACK выполняется после восстановления; ошибка приводит к NACK/requeue. Повтор
parked-события снова требует recovery, даже если уже пришёл предшественник.
Снимок не откатывает более новую проекцию и атомарно закрывает покрытые issues
и parked inbox-записи. Публичные контракты событий не меняются.

Проверки в отдельных временных схемах PostgreSQL:

```bash
yarn test:integration outbox-ordering
yarn test:integration snapshot-recovery
```

### Порядок учётных записей

`records[].order` — неотрицательное целое, уникальное внутри оффера. Чтение всегда возвращает записи по нему, без сортировки размеров или текста уточнений. PATCH может переставлять существующие UUID, не затрагивая их остатки. Если order не передан, существующее значение сохраняется; новая запись добавляется после последней. Дубли порядка отклоняются атомарно. Миграция `AccountingRecordOrder1795000000000` заполняет начальные значения для существующих записей, не меняя их текущую последовательность. Дальше последовательностью управляет администратор.

## CI и доставка

Push в `development` запускает unit → build → publish → migrate → deploy.
`unit` — обязательная job с юнит-тестами из Docker target `tests` до сборки приложения.
Если тесты или миграции не прошли, deploy не запускается.
Сборка, тесты и публикация выполняются на GitHub-hosted runners;
migrate/deploy — на общем organization runner в dev VM.
Обычная раскатка выполняется Helm с ожиданием готовности и проверкой image digest.
Argo CD продолжает управлять платформой, но не этим приложением.

Docker targets: `application`, `tests`, `migration`.
Миграционный образ запускает TypeORM CLI отдельной Kubernetes Job до раскатки приложения. В runtime приложения миграции автоматически не запускаются.

Настройки среды хранятся в `helm/dev/values.yaml`, Secret refs — в
`helm/values.app.yaml`. Версионный immutable ConfigMap монтируется через
`environmentFile`; значения credentials не передаются в GitHub-hosted jobs или Git.
Внутренний HTTP-порт — 8080, в dev одна реплика.

PR запускает unit → build без публикации и деплоя. Push в `release/*` публикует
кандидат с `release.json`; ручной production workflow из `master` принимает
`candidate-<run-number>.<attempt>`, проверяет успешный исходный CI и идентичность
дерева, продвигает те же digest без пересборки. Production ещё не подготовлен:
нужны его values, Secrets, runner и GitHub environment protections.
Откат миграций в эту схему не включён.

Общие workflows закреплены тегом `delivery-v0.7.0` в `sellgar.infrastructure`.
Порядок установки runner и передачи управления: [доставка приложений](https://github.com/sellgar/sellgar.infrastructure/blob/development/docs/application-delivery.md).

## Цена учётной записи и переход со старой модели

- `records[].currentPrice` содержит цену конкретной записи; `records[].prices` — её историю в административном снимке.
- `priceRange` связи — производные `min`, `max`, `currencyCode`, `currency`. Store считает диапазон только по записям, прошедшим query-фильтры. Суммы остаются строками; сравнение выполняется в целых копейках. Для разных валют единого диапазона нет (`null`).
- Store Product events имеют `schemaVersion=3`; Inventory events сохраняют `schemaVersion=2`.
- Миграция `RecordPrices1795300000000` копирует полную историю каждой прежней цены во все учётки связи. Суммы, валюта, периоды и причины сохраняются; новые истории получают отдельные UUID. UUID учёток, остатки и версии агрегатов сохраняются.
- Cart сначала обновляется до reader, принимающего Store v2/v3. Bootstrap Cart сверяет цены с авторитетным Store даже при равной версии, чтобы обновить идентичность цен после миграции. Старые события не откатывают такой снимок.
- Изменение схемы несовместимо со старым Store-процессом: переименование FK нельзя выполнять, пока он обслуживает запросы. Для этого перехода сначала обновить readers, остановить старые Store writers, сохранить backup, выполнить миграцию и запустить новый Store; затем перезапустить Cart для авторитетного bootstrap и обновить UI. Обычный rolling update с миграцией под старым процессом для этого перехода не подходит. Откат через down запрещён, поскольку цены записей уже могут различаться.

## Курсорные списки

Самостоятельные списки принимают `{ limit?: number, nextToken?: string, ...filters }`
и возвращают `{ items, meta: { limit, nextToken: string | null } }`.
Размер пачки по умолчанию 50, максимум 100. OFFSET и общее количество удалены;
при продолжении нужно передавать прежние фильтры. Новый фильтр/сортировка — новый
список без токена. Корни выбираются до relations; коллекции карточек и снимков
остаются полными. Последний ключ сортировки — уникальный PK.

Пакет `@sellgar/pagination` подключён через nested submodule; build и unit image
сначала собирают его. `PaginationModule` требует `PAGINATION_TOKEN_SECRET` минимум
32 байта, одинаковый у реплик сервиса. Helm читает его из Secret `store-pagination`,
ключ `token-secret`. Ansible infrastructure создаёт отсутствующие ключи командой
`.venv/bin/ansible-playbook -i inventory/dev.yml secrets.yml --tags pagination` из ansible/
без замены существующих значений. Локально ключ задаётся окружением; в Git его нет.
Отсутствие/слабый ключ блокирует настройку пагинации. HMAC не предоставляет доступ:
ограничения магазина/владельца применяются заново к каждому запросу.
