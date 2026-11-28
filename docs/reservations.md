# Резервы Store: контракт первого этапа

Статус: реализация. Ветка: development. Основание: согласованный пользовательский
путь оформления и разрешение на разработку от 2026-11-28.

## Граница задачи

Store владеет резервом конкретных учётных записей одного магазина. Первый этап
включает RMQ-команды создания, чтения, полного освобождения и окончательного
распределения резерва на принятые и отказанные количества.

Order, Cart, Payment, gateway и UI в этом этапе не реализуются. Их контракт:
Order фиксирует согласованную цену из серверного расчёта Cart, управляет счётом и
посылает Store команды. Reserve не получает денег и не сверяет текущую цену.
У Store нет самостоятельного таймера освобождения. Processing и неизвестный
результат оплаты не освобождают товар; оплата сама не списывает quantity.

## Данные и FSM

Один `reservationUuid` и один `orderUuid` идентифицируют резерв одного `shopUuid`.
Строки: `recordUuid`, исходное `quantity`, итоговые `acceptedQuantity` и
`releasedQuantity`. Повтор с другими исходными строками запрещён.

Переходы:

- отсутствует + reserve → active;
- active + settle → settled: для каждой строки accepted + released = quantity;
- active + release → released: всё количество освобождено;
- отсутствует + release → released: сохраняется отметка отмены; запоздалый reserve
  не создаёт новый резерв;
- повтор того же действия не меняет остатки, версии и outbox;
- settled/released не возвращаются в active.

Окончательный settle относится ко всему резерву. Промежуточные отгрузки и возврат
уже выданного товара не входят в этот этап. При оплате резерв остаётся active.
Финансовый возврат отказанных количеств принадлежит Order/Payment.

## Гарантии

- Все позиции резервируются одной PostgreSQL-транзакцией либо не резервируются.
- Проверяются магазин, состояние продаж и свободное количество.
- Блокировки каталога, продаж и остатков берутся в устойчивом порядке с учётом
  существующих writers. Новая продажа не проходит одновременно с архивированием.
- accepted: quantity -= q, reserved -= q; released: reserved -= q.
- Движения, изменение резерва, остатков и outbox фиксируются вместе.
- Stable commandId возвращает сохранённый результат; иной запрос с тем же ключом
  отклоняется. Результат текущего резерва читается отдельной командой.
- По решению пользователя от 2026-11-28 архив запрещает новые заказы, а существующий
  заказ продолжает исполняться. Его резерв сохраняется; каскадной отмены нет.

## Приёмка

Unit-тесты FSM и валидации. Интеграционные тесты используют только случайные
PostgreSQL-схемы: последний остаток, all-or-nothing, повторы и изменённый запрос,
отмена до создания, чужой магазин, отказ недоступной позиции, частичный отказ при
окончательном settle, конкурирующие settle/release, неизменность остатков при
оплате (такой команды Store нет), атомарный outbox и журнал движений.

Миграция проверяется up/down/up в тестовой схеме. Запуск unit, integration и build
обязателен; пользовательская база и dev VM не мигрируются в этом этапе.

## Источники реализации

- PostgreSQL 16: https://www.postgresql.org/docs/16/explicit-locking.html
- TypeORM: https://typeorm.io/docs/advanced-topics/transactions/
- Существующие CommandRequestRepository, InventoryRepository и общий @sellgar/outbox.

## RMQ API

Все команды внутренние. Внешний пользователь не назначает orderUuid или суммы.
Scope — `{reservationUuid, orderUuid, shopUuid}`; ответ — объект ReservationEntity,
без обёртки items/meta. Его `items` — вложенные строки одного резерва.

| cmd | Дополнительные поля |
| --- | --- |
| store.reservation.reserve | commandId, items: [{recordUuid, quantity}] |
| store.reservation.get | нет |
| store.reservation.release | commandId |
| store.reservation.settle | commandId, items: [{recordUuid, acceptedQuantity, releasedQuantity}] |

UUID нормализуются до lowercase до проверки уникальности. Количества — integer
в диапазоне PostgreSQL int; при reserve > 0, при settle >= 0. Дубли строк,
чужой магазин, другой состав существующего резерва и неполный settle отклоняются.
При settle acceptedQuantity + releasedQuantity равны исходному quantity каждой
строки. Частичное завершение отдельных строк несколькими командами пока не входит
в контракт.

Пример reserve:

```json
{
  "commandId": "00000000-0000-4000-8000-000000000001",
  "reservationUuid": "00000000-0000-4000-8000-000000000002",
  "orderUuid": "00000000-0000-4000-8000-000000000003",
  "shopUuid": "00000000-0000-4000-8000-000000000004",
  "items": [{"recordUuid": "00000000-0000-4000-8000-000000000005", "quantity": 3}]
}
```

Для двух принятых единиц и одной отказанной settle передаёт ту же идентичность
резерва, новый commandId и items с acceptedQuantity=2/releasedQuantity=1.
Освобождение до создания возвращает released с пустым items и запрещает дальнейшее
создание резерва для того же заказа.

Повтор commandId возвращает исходный сохранённый ответ, даже если процесс уже
прошёл дальше. Текущее состояние восстанавливается через get, а не трактуется по
старому receipt. Order обязан отвергать запоздалый ответ уже закрытого шага FSM.

Outbox: store.reservation.active/settled/released, aggregateType=inventory_reservation,
schemaVersion=1. Payload — полный ReservationEntity. Изменения inventory сохраняют
существующее store.inventory.updated schemaVersion=2. Нового relay нет.

## Проверено локально

- `yarn test --runInBand`: 54 unit-теста.
- `yarn test:integration`: 71 тест, включая 13 сценариев резерва в случайных схемах.
- `yarn build`: успешно.
- Prettier check изменённых TypeScript-файлов: успешно, конфигурация `.prettierrc`.
- Через временный Nest consumer и отдельную auto-delete RabbitMQ-очередь выполнены
  reserve/get/settle/release, повтор reserve и отказ некорректного количества.
  После settle в PostgreSQL подтверждены quantity=3/reserved=0 для исходных 5 единиц,
  резерва 3, принятых 2 и отказанной 1. Consumer и тестовая схема удалены.

RMQ smoke — ручная runtime-проверка без добавления UI/компонентных тестов. Сценарии
бизнес-логики и PostgreSQL остаются в `code/src/api/v1/reservation/**/*.spec.ts` и
`code/test/reservations.integration-spec.ts` для повторного запуска.

Dev VM, пользовательская схема и рабочие очереди не мигрировались. Изменения не
опубликованы; подключение Cart/Order/Payment — следующие этапы.

## Order administration

`store.reservation.releaseItems` and `store.reservation.restock` accept the same scope as reserve,
plus commandId and positive quantity deltas in items. Partial release preserves the active reservation.
Final settle still covers every original line and receives total released quantities, including earlier
reductions; it applies only newly released units. Full release also subtracts already released units.

Restock is an explicit physical receipt after final settlement. Cumulative restocked quantity cannot exceed
accepted quantity. Order must separately verify that the corresponding units were approved for return.
The command does not initiate or confirm money movement. The new restockedQuantity field is part of
internal ReservationEntity; external consumers must apply the new migration before calling these commands.
