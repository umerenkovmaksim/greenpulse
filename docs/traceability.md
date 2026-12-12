# Связь проектных моделей с реализацией

Все модули Python указаны относительно `backend/core/`, компоненты React относительно `frontend/src/`. HTTP-пути приведены относительно `/api/v1/`. [Связь ER с таблицами](data-model.md) охватывает все семь моделей и стандартные таблицы доступа.

|IDEF0|Код|Действие или результат|
|---|---|---|
|A0|urls.py, main.tsx|Войти и открыть обзор|
|A1|facilities.py, simulation.start|Создать датчик, настроить порог, включить сценарий|
|A2|management/commands/simulate.py, simulation.tick|Сформировать очередной сигнал|
|A3|monitoring.py|Записать показание и обработать отклонение|
|A31|record, check_signal|Проверить время и шкалу|
|A32|record, Sensor.threshold|Сравнить с low и high|
|A33|record, acknowledge, interrupt|Изменить эпизод|
|A4|api.Overview, Readings, Alerts, Dashboard.tsx, Glasshouse.tsx, History.tsx|Показать схему, график и журнал|

|DFD|Где проверить поток|
|---|---|
|F1|POST sensors/, PATCH sensors/{id}/threshold/, POST simulation/runs/|
|F2|POST alerts/{id}/acknowledge/|
|F3|GET overview/, readings/, alerts/|
|F4|JSON из api.py → Dashboard и Events|
|F5|simulation.tick читает Sensor, Threshold, SimulationRun|
|F6|tick → record или check_signal|
|F7|facilities.Resource, Limits → core_sensor, core_zone, core_greenhouse, core_threshold|
|F8|start и stop → core_simulationrun|
|F9|simulation.tick читает stage|
|F10|record читает metric, zone_id|
|F11|Reading.objects.create → core_reading|
|F12|record получает value и at, check_signal получает at|
|F13|s.threshold.low и high|
|F14|Alert.objects.get_or_create, update, save → core_alert|
|F15|Alert.objects.filter и select_for_update|
|F16|events() → GET alerts/|
|F17|Reading.objects.filter → GET readings/|
|F18|Zone и Sensor → GET overview/|
|F19|SensorData.update или Resource.perform_destroy → interrupt|
|F20|Переменная kind в record, отдельный вид offline в check_signal|
|F21|Открытые Alert в opened, запись event в acknowledge|
|F22|Вычисленный extreme, acknowledged_by либо ended_at перед сохранением|

|BPMN|Исполнитель и операция|
|---|---|
|B1|record открывает Alert с kind=high|
|B2|Оператор проверяет зону в Dashboard, открывает Incident|
|B3|Кнопка «Принять в работу» отправляет POST alerts/{id}/acknowledge/|
|B4|monitoring.acknowledge сохраняет первого сотрудника под блокировкой|
|B5|simulate продолжает такты, stop регистрирует точку restore|
|B6|record выставляет ended_at, reason=normal, Events показывает результат|

В перспективе возможны реальные датчики, управление поливом и внешние уведомления. В текущую модель их функции не входят.
