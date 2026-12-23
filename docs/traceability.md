# Матрица трассируемости

Адреса запросов приведены относительно `/api/v1/`. [Маршруты Django](../backend/config/urls.py) · [HTTP API](api.md) · [Таблицы и ограничения](data-model.md).

## Функции IDEF0

| Блок | Реализация | Результат |
| --- | --- | --- |
| A0 | [main.tsx](../frontend/src/main.tsx), [accounts.py](../backend/core/views/accounts.py), [access.py](../backend/core/access.py) | Сеанс и роль в выбранной организации |
| A1 | [facilities.py](../backend/core/views/resources/facilities.py), [workspace.py](../backend/core/views/workspace.py), [simulation.py](../backend/core/services/simulation.py) | Настройки объектов, пороги и сценарии |
| A2 | [simulate.py](../backend/core/management/commands/simulate.py), [telemetry.py](../backend/core/management/commands/telemetry.py), [transport.py](../backend/core/iot/transport.py) | Получение показаний и проверка связи |
| A3 | [monitoring.py](../backend/core/services/monitoring.py), [ingest.py](../backend/core/iot/ingest.py), [batch.py](../backend/core/iot/batch.py) | Запись измерений и обработка тревог |
| A4 | [endpoints.py](../backend/core/views/climate/endpoints.py), [OverviewPage.tsx](../frontend/src/features/overview/OverviewPage.tsx), [HousePage.tsx](../frontend/src/features/overview/HousePage.tsx), [History.tsx](../frontend/src/features/history/History.tsx) | Обзор, графики и журнал |

Декомпозиция A3: проверка шкалы и времени (`parse`, `record`, `check_signal`) → сравнение с порогами (`store_batch`, `Sensor.threshold`) → изменение состояния тревоги (`acknowledge`, `interrupt`).

## Потоки DFD

- F1–F4 — запросы интерфейса: настройки, подтверждение, чтение обзора, карты и истории.
- F5–F9 — опрос и эмуляция: `snapshot`, `emit_values`, `accept`/`tick`, запуск и остановка `SimulationRun`.
- F10–F15 — обработка измерения: `record` или `store_batch`, запись `Reading` и изменение `Alert`.
- F16–F22 — выдача результата: `events()`, временной ряд, план и журнал, причины завершения тревоги.

## Сценарий BPMN

Перегрева в зоне томатов касаются `record` (открытие тревоги и обновление максимума), `acknowledge` (первый автор), `stop` и следующий замер с `reason=normal`. Проверяется в `test_episode`, `test_competing_acknowledgements` и [demo.spec.ts](../frontend/e2e/demo.spec.ts).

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
