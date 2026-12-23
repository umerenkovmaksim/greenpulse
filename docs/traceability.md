# Связь проектных моделей с реализацией

Все модули Python указаны относительно `backend/core/`, компоненты React относительно `frontend/src/`. HTTP-пути приведены относительно `/api/v1/`. [Связь ER с таблицами](data-model.md) охватывает все 14 моделей приложения и стандартную модель User.

|IDEF0|Код|Действие или результат|
|---|---|---|
|A0|urls.py, main.tsx|Войти и открыть обзор|
|A1|facilities.py, workspace.py, simulation.start|Создать датчик, настроить порог, включить сценарий|
|A2|management/commands/simulate.py, iot/transport.py, iot/ingest.py, iot/batch.py|Получить очередной сигнал|
|A3|monitoring.py|Записать показание и обработать отклонение|
|A31|record, check_signal|Проверить время и шкалу|
|A32|record, Sensor.threshold|Сравнить с low и high|
|A33|record, acknowledge, interrupt|Изменить эпизод|
|A4|api.Overview, Readings, Alerts, OverviewPage.tsx, MapView.tsx, spatial.ts, map.py, History.tsx|Показать карту, график и журнал|

|DFD|Где проверить поток|
|---|---|
|F1|POST sensors/, PATCH sensors/{id}/threshold/, POST simulation/runs/|
|F2|POST alerts/{id}/acknowledge/|
|F3|GET overview/, readings/, alerts/, map/, workspace/{id}/|
|F4|api.py, workspace.py и map.py → OverviewPage, HousePage, Heat и Events|
|F5|simulation.tick и iot.ingest.emit_values читают Sensor, Threshold, SimulationRun. snapshot читает Channel и Gateway|
|F6|accept или tick → record, store_batch → bulk_create, tick → check_signal|
|F7|facilities.Resource, Limits → core_sensor, core_zone, core_greenhouse, core_threshold|
|F8|start и stop → core_simulationrun|
|F9|simulation.tick и emit_values читают stage|
|F10|record читает metric, zone_id|
|F11|Reading.objects.create или bulk_create → core_reading|
|F12|record получает value и at, check_signal получает at|
|F13|s.threshold.low и high|
|F14|Alert.objects.get_or_create, update, save → core_alert|
|F15|Alert.objects.filter и select_for_update|
|F16|events() → GET alerts/|
|F17|Reading.objects.filter → GET readings/|
|F18|Zone и Sensor → GET overview/. План, состояния и история → GET workspace/{id}/|
|F19|SensorData.update, Resource.perform_destroy или перенос в Workspace → interrupt|
|F20|Переменная kind в record, отдельный вид offline в check_signal|
|F21|Открытые Alert в opened, запись event в acknowledge|
|F22|Вычисленный extreme, acknowledged_by либо ended_at перед сохранением|

|BPMN|Исполнитель и операция|
|---|---|
|B1|record открывает Alert с kind=high|
|B2|Оператор проверяет зону в HousePage, открывает Incident|
|B3|Кнопка «Принять в работу» отправляет POST alerts/{id}/acknowledge/|
|B4|monitoring.acknowledge сохраняет первого сотрудника под блокировкой|
|B5|simulate или telemetry продолжает такты, stop возобновляет фон|
|B6|record выставляет ended_at, reason=normal, Events показывает результат|

## Расширение GreenPulse

|Задача|Реализация|Проверка|
|---|---|---|
|Изоляция данных|access.py, accounts.py, Membership и заголовок X-Organization|test_isolation, test_share_user и настройка пустой организации в браузере|
|Приём показаний|connections.py, iot/transport.py, iot/ingest.py, iot/batch.py|test_channels, test_webhook_secret, [проверка стенда](../scripts/check_stand.py)|
|Планировка и перенос|[Editor.tsx](../frontend/src/Editor.tsx) → POST workspace/{id}/ → [workspace.py](../backend/core/workspace.py), geometry.py → Greenhouse.layout, Sensor.point, Reading.placement|test_workspace, test_position, test_barrier|
|Двери и окна|Contacts → bind и manual → Opening, Channel → opening_state|test_contact_and_geometry|
|Нормативы|Norms → profile, override и reset → CropProfile, Zone.overrides, Threshold.custom|test_workspace|
|Журнал теплицы|log и save_version → LogEntry → activity → Journal в [OverviewPage.tsx](../frontend/src/OverviewPage.tsx)|Сравнить опубликованный снимок и текущую версию|
|Тепловые карты|[map.py](../backend/core/map.py) → GET map/ → [MapView.tsx](../frontend/src/MapView.tsx) и [spatial.ts](../frontend/src/spatial.ts). Отдельно GET workspace/{id}/ передаёт геометрию|test_local_warning, spatial.test.ts и проверка пяти параметров в demo.spec.ts|
|Эмуляция микроклимата|simulation.climate_fraction, workspace.ventilation и iot.ingest.emit_values → каналы эмуляторов|test_microclimate_by_location, test_emulated_batch|

Испытания приборов на объекте, управление поливом и внешние уведомления выходят за границы стенда.
