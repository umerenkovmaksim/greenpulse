# Матрица трассируемости

Адреса запросов приведены относительно `/api/v1/`. [Маршруты Django](../backend/config/urls.py) · [HTTP API](api.md) · [Таблицы и ограничения](data-model.md).

## От требований к проверкам

Коды Ф1–Ф8 соответствуют [описанию проекта](project-description.md#функциональные-требования). Для каждого требования указаны связанные элементы схем и способ проверки. Имена тестов относятся к [серверному набору](../backend/core/tests/test_core.py).

| Требование | Элементы схем | Проверка |
| --- | --- | --- |
| Ф1 · Доступ | A1, F1, Membership | `test_isolation`, `test_share_user`, `test_roles` |
| Ф2 · Планировка | A1, F7, Greenhouse, Zone | `test_workspace`, `test_position` |
| Ф3 · Приём и карта | A2, A31, A4, F6, F11, F17 | `test_emulated_batch`, `test_local_warning`, [проверка карты](defense.md#как-читать-тепловую-карту) |
| Ф4 · Нормативы | A32, F13, Threshold, Reading | Изменить порог и сравнить границы двух точек до и после изменения по [сценарию настройки](project-description.md#5-сценарий-настройки-границ) |
| Ф5 · Перегрев | A33, F2, F14, B1–B6 | `test_episode`, `test_competing_acknowledgements` |
| Ф6 · Потеря связи | A31, F12, F24, Alert | `test_connection` |
| Ф7 · Перенос и снятие | A1, F19, Sensor, Reading | `test_archive`, `test_position`, `test_workspace` |
| Ф8 · Журнал | A4, F16, Alert | Найти завершённый перегрев и сверить максимум и автора по [сценарию защиты](defense.md) |

## IDEF0 · рисунки 2–4

| Функция | Где описана | Реализация и результат |
| --- | --- | --- |
| A0 · Контроль микроклимата | [Рис. 2](idef0.md) | [access.py](../backend/core/access.py) ограничивает доступ по организации. Цикл A1–A4 преобразует настройки и сигналы в состояние теплицы, график и журнал. |
| A1 · Настройка | [Рис. 3](idef0.md) | [facilities.py](../backend/core/views/resources/facilities.py), [connections.py](../backend/core/views/resources/connections.py), [workspace.py](../backend/core/views/workspace.py), [simulation.py](../backend/core/services/simulation.py). Объекты, каналы, размещения, пороги и запуск опыта. |
| A2 · Сигнал | [Рис. 3](idef0.md) | [simulate.py](../backend/core/management/commands/simulate.py), [telemetry.py](../backend/core/management/commands/telemetry.py), [transport.py](../backend/core/iot/transport.py). Получение замера или времени последней связи. |
| A3 · Обработка | [Рис. 3](idef0.md) | [monitoring.py](../backend/core/services/monitoring.py) и [batch.py](../backend/core/iot/batch.py) сохраняют `Reading` и обновляют `Alert`. |
| A31 · Проверка | [Рис. 4](idef0.md) | [ingest.py](../backend/core/iot/ingest.py) (`parse`, `accept`), `record`, `check_signal` и `store_batch` проверяют шкалу, время точки и доступность датчика. |
| A32 · Классификация | [Рис. 4](idef0.md) | [models.py](../backend/core/models.py) (`Threshold`), `record` и `store_batch`. Сравнение с границами на момент измерения. |
| A33 · Обновление журнала | [Рис. 4](idef0.md) | `record`, `acknowledge`, `interrupt`, `check_signal` и `store_batch`. Создание, подтверждение, обновление экстремума и завершение эпизода. |
| A4 · Отображение | [Рис. 3](idef0.md) | [endpoints.py](../backend/core/views/climate/endpoints.py) и [map.py](../backend/core/views/climate/map.py) → [обзор](../frontend/src/features/overview/OverviewPage.tsx), [теплица](../frontend/src/features/overview/HousePage.tsx) и [History.tsx](../frontend/src/features/history/History.tsx). |

## DFD · рисунки 5–7

Хранилища D1–D4 объединяют таблицы по назначению. D1 содержит конфигурацию, D2 — измерения, D3 — тревоги, D4 — запуски сценариев. В столбце реализации использованы имена модулей из таблицы IDEF0 и [маршрутов API](api.md).

| Поток | Данные | Где описан | API, сервис или хранилище |
| --- | --- | --- | --- |
| F1 | Настройки и сценарии | [Рис. 5–6](dfd.md) | Запись через `greenhouses/`, `zones/`, `sensors/`, `sensors/{id}/threshold/`, `gateways/`, `channels/`, `workspace/{id}/` и `simulation/runs/` |
| F2 | Подтверждение | [Рис. 5–7](dfd.md) | `POST alerts/{id}/acknowledge/` → `monitoring.acknowledge` → `core_alert` |
| F3 | Запрос состояния | [Рис. 5–6](dfd.md) | `GET overview/`, `map/`, `readings/`, `alerts/` |
| F4 | Карта, состояние, история | [Рис. 5–6](dfd.md) | Ответы `Overview`, `Map`, `Readings`, `Alerts` → `React` |
| F5 | Опрос и параметры имитации | [Рис. 5–6](dfd.md) | `telemetry`, `ingest.snapshot`, `ingest.emit_values` и `transport.py`. Конфигурация из `core_gateway`, `core_channel` и `core_simulationrun` |
| F6 | Показание и время | [Рис. 5–6](dfd.md) | Приём через `ingest.accept` или `batch.store_batch`. Для автономного источника — `simulation.tick` и `monitoring.record` |
| F7 | Настройки объектов | [Рис. 6](dfd.md) | D1 — `core_organization`, `core_greenhouse`, `core_zone`, `core_sensor`, `core_threshold`, `core_gateway`, `core_channel`, `core_cropprofile`, `core_opening` |
| F8 | Запуск и остановка | [Рис. 6](dfd.md) | `POST simulation/runs/` и `simulation/runs/{id}/stop/` → D4 `core_simulationrun` |
| F9 | Сценарий и этап | [Рис. 6](dfd.md) | D4 `core_simulationrun.kind` и `core_simulationrun.stage` → `simulation.tick` и `ingest.emit_values` → `simulation.scenario` |
| F10 | Канал, зона и время связи | [Рис. 6](dfd.md) | D1 `core_channel.timeout`, `core_sensor.channel_id`, `core_sensor.zone_id`, `core_sensor.last_seen` и `bound_at` → приём и проверка связи |
| F11 | Проверенное измерение | [Рис. 6](dfd.md) | `monitoring.record` или `batch.store_batch` → D2 `core_reading` |
| F12 | Замер или тайм-аут | [Рис. 6–7](dfd.md) | `monitoring.record` и `batch.store_batch` передают значение для сравнения. `monitoring.check_signal` выявляет превышение времени ожидания |
| F13 | Рабочие границы | [Рис. 6–7](dfd.md) | D1 `core_threshold.low` и `high` → сравнение с показанием |
| F14 | Эпизод | [Рис. 6–7](dfd.md) | Создание и изменение D3 `core_alert` в транзакции |
| F15 | Состояние тревоги | [Рис. 6–7](dfd.md) | D3 `core_alert` → открытые эпизоды датчика. Для подтверждения поиск по `id` включает и завершённый эпизод |
| F16 | Журнал тревог | [Рис. 6](dfd.md) | D3 `core_alert` → `GET alerts/` и `alerts/{id}/` |
| F17 | Временной ряд | [Рис. 6](dfd.md) | D2 `core_reading` → `GET readings/` и `map/` |
| F18 | Объекты | [Рис. 6](dfd.md) | D1 `core_greenhouse`, `core_zone`, `core_sensor` → `GET overview/` и `workspace/{id}/` |
| F19 | Прерывание контроля | [Рис. 6–7](dfd.md) | `facilities.py` или `workspace.py` → `monitoring.interrupt` при переносе, отключении или снятии. Завершаются открытые тревоги и активный запуск |
| F20 | Результат проверки | [Рис. 7](dfd.md) | `monitoring.record`, `batch.store_batch` и `monitoring.check_signal` определяют норму, выход за границы или потерю связи для поиска эпизода |
| F21 | Эпизод и команда | [Рис. 7](dfd.md) | Поля `core_alert.ended_at`, `extreme` и `acknowledged_at` вместе с результатом проверки, подтверждением или прерыванием определяют допустимое действие |
| F22 | Изменение эпизода | [Рис. 7](dfd.md) | `record`, `acknowledge`, `check_signal`, `interrupt` или `store_batch` → создание, изменение или завершение записи `core_alert` |
| F23 | Новый этап | [Рис. 6](dfd.md) | `simulation.tick` или `ingest.emit_values` → D4 `core_simulationrun.stage` |
| F24 | Время связи | [Рис. 6](dfd.md) | `monitoring.record` или `batch.store_batch` → D1 `core_sensor.last_seen` |

При F19 система завершает контроль по технической причине, даже если очередной замер не пришёл. На уровне 2 команды F2 и F19 поступают сразу в поиск 3.2. Классификация 3.1 нужна для F12. Потоки F20–F22 остаются внутри 3.0.

## BPMN · рисунок 8

| Задача | Где описана | Исполнитель | Реализация |
| --- | --- | --- | --- |
| B1 · Открыть тревогу | [Рис. 8](bpmn.md) | Система | [monitoring.py](../backend/core/services/monitoring.py) (`record`) или [batch.py](../backend/core/iot/batch.py) (`store_batch`) открывает `Alert` с типом `high`. Повторный перегрев обновляет максимум. |
| B2 · Проверить зону и график | [Рис. 8](bpmn.md) | Оператор | В [History.tsx](../frontend/src/features/history/History.tsx) оператор сверяет зону, показания и порог по данным `GET alerts/{id}/` и `GET readings/`. |
| B3 · Подтвердить тревогу | [Рис. 8](bpmn.md) | Оператор | Кнопка «Принять в работу» отправляет `POST alerts/{id}/acknowledge/`. |
| B4 · Сохранить автора и время | [Рис. 8](bpmn.md) | Система | `monitoring.acknowledge` блокирует строку и сохраняет первого автора и время в `acknowledged_by_id` и `acknowledged_at`. |
| B5 · Дождаться нормы | [Рис. 8](bpmn.md) | Система | `simulation.stop` возвращает источник в штатный режим. Для прибора с эмулятором система ждёт доставку нормального замера. |
| B6 · Закрыть эпизод | [Рис. 8](bpmn.md) | Система | `record` или `store_batch` записывает `ended_at` и `reason=normal` после возврата в диапазон. |

Если температура нормализовалась во время B2–B3, прерывающее событие ведёт через объединяющий шлюз к B6. B4 и B5 пропускаются. Автор остаётся пустым, позднее подтверждение получает HTTP 409. [Порядок демонстрации](defense.md#если-температура-восстановилась-раньше).

## ER · рисунок 9

Сущности приложения определены в [models.py](../backend/core/models.py). Модель `User` предоставляет `django.contrib.auth`. В [словаре](data-model.md#словарь) приведены типы полей, обязательность и примеры.

| Модель Django | Где описана | Таблица PostgreSQL | Назначение |
| --- | --- | --- | --- |
| `Organization` | [Рис. 9](data-model.md) | `core_organization` | Владелец теплиц и подключений |
| `Membership` | [Рис. 9](data-model.md) | `core_membership` | Связь сотрудника с организацией, допуск и роль |
| `User` | [Рис. 9](data-model.md) | `auth_user` | Учётная запись сотрудника |
| `Greenhouse` | [Рис. 9](data-model.md) | `core_greenhouse` | Теплица, опубликованный план и черновик |
| `Zone` | [Рис. 9](data-model.md) | `core_zone` | Секция теплицы с культурой и настройками |
| `Sensor` | [Рис. 9](data-model.md) | `core_sensor` | Измеряемая величина и текущее размещение прибора |
| `Threshold` | [Рис. 9](data-model.md) | `core_threshold` | Рабочие границы конкретного датчика |
| `Reading` | [Рис. 9](data-model.md) | `core_reading` | Значение, время, зона и границы на момент замера |
| `Alert` | [Рис. 9](data-model.md) | `core_alert` | Эпизод, экстремум, подтверждение и завершение |
| `SimulationRun` | [Рис. 9](data-model.md) | `core_simulationrun` | Управляемый опыт и его этап |
| `Gateway` | [Рис. 9](data-model.md) | `core_gateway` | Способ подключения и адрес источника |
| `Channel` | [Рис. 9](data-model.md) | `core_channel` | Отдельный сигнал подключения и время последнего обмена |
| `CropProfile` | [Рис. 9](data-model.md) | `core_cropprofile` | Общие нормативы для культуры в организации |
| `Opening` | [Рис. 9](data-model.md) | `core_opening` | Проём и источник его состояния |
| `LogEntry` | [Рис. 9](data-model.md) | `core_logentry` | История операций с теплицей и снимки планировки |

## Подсистемы

| Подсистема | Реализация | Проверка |
| --- | --- | --- |
| Доступ | `Membership`, `X-Organization`, `resolve` | `test_isolation`, `test_share_user` |
| Подключения | [connections.py](../backend/core/views/resources/connections.py), `transport`, `ingest`, `batch` | `test_channels`, `test_webhook_secret` |
| Планировка | [Editor.tsx](../frontend/src/features/greenhouse/Editor.tsx) → `Workspace` → [geometry.py](../backend/core/services/geometry.py) | `test_workspace`, `test_position`, `test_barrier` |
| Нормативы | `Norms` → `profile`, `override`, `reset` → `CropProfile`, `Zone.overrides`, `Threshold.custom` | `test_workspace` |
| Тепловая карта | [map.py](../backend/core/views/climate/map.py) → [MapView.tsx](../frontend/src/features/greenhouse/MapView.tsx), [spatial.ts](../frontend/src/features/greenhouse/spatial.ts) | `test_local_warning`, [spatial.test.ts](../frontend/src/features/greenhouse/spatial.test.ts) |
| Эмуляция | `climate_fraction`, `ventilation`, `emit_values` | `test_microclimate_by_location`, `test_emulated_batch` |

[Серверные тесты](../backend/core/tests/test_core.py) · [Проверка стенда](../scripts/check_stand.py) · [Браузерные сценарии](../frontend/e2e/demo.spec.ts)
