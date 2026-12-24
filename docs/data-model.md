# Модель данных и словарь

## Рисунок 9. Сущности и связи

![ER](diagrams/er.svg)

Схема объясняет, почему журнал сохраняет прежнюю зону при переносе оборудования. Обозначение PK выделяет первичный ключ, FK указывает ссылку, UQ — уникальное поле, знак вопроса — допустимость NULL. Стрелка идёт от родительской записи к зависимой, кратность у источника означает число родителей для одной зависимой строки. У каждой теплицы от нуля до многих зон, у каждой зоны от нуля до многих датчиков. Для каждого нового датчика сервис создаёт один порог в той же транзакции. Для датчика допускается много точек, эпизодов и запусков. Отдельная ссылка на зону в Reading и Alert сохраняет принадлежность исторических записей. Смена текста названия зоны видна и в истории, поскольку хранится её ключ. У каждой пары пользователя и организации одна роль в Membership. При миграции исходные роли скопированы из групп Django.

[Исходник](diagrams/er.dot) · [Модели](../backend/core/models.py) · [Начальная миграция](../backend/core/migrations/0001_initial.py)

|Модель|Таблица|Условия|
|---|---|---|
|Greenhouse|core_greenhouse|Уникальное имя среди действующих в организации|
|Zone|core_zone|Имя и положительная позиция уникальны внутри действующей теплицы среди активных зон|
|Sensor|core_sensor|Код уникален в организации и после удаления|
|Threshold|core_threshold|Один FK на датчик, low строго меньше high|
|Reading|core_reading|Уникальная пара sensor_id и at, индекс zone_id и at|
|Alert|core_alert|Одна незавершённая запись на sensor_id и kind|
|SimulationRun|core_simulationrun|Один активный запуск на sensor_id|
|User|auth_user|Единая учётная запись|
|Organization|core_organization|Уникальное название|
|Membership|core_membership|Одна запись на организацию и пользователя|
|Gateway|core_gateway|Имя уникально в организации|
|Channel|core_channel|Адрес и поле уникальны на шлюзе, один неснятый датчик на канал|
|Opening|core_opening|Ключ уникален в теплице, канал закрепляется максимум за одним проёмом|
|CropProfile|core_cropprofile|Уникальная пара organization_id и crop|
|LogEntry|core_logentry|Индекс по greenhouse_id, kind и времени по убыванию|

## Ключи и связи

У всех 14 моделей приложения Django создаёт первичный ключ `id` типа `BigAutoField`. При вставке PostgreSQL автоматически выдаёт следующее значение. Для встроенной модели `User` используется `AutoField` с целочисленным ключом. Обязательные внешние ключи определяют владельца или контекст записи. У необязательных связей допустим `NULL`. Внешние ключи приложения используют `PROTECT`, поэтому удаление родителя с зависимыми записями блокируется.

- **Доступ.** Сотрудник может работать в нескольких организациях. Пара `user_id` и `organization_id` в `Membership` связывает их и задаёт роль именно в этой организации. Организация владеет теплицами, датчиками, шлюзами и профилями культур.
- **Оборудование.** Шлюз объединяет каналы. У автономного датчика `channel_id` пуст. Для одного канала допускается только один датчик с `deleted_at IS NULL`, даже если он временно выключен. Снятые датчики могут сохранять ссылку на тот же канал. Смена конфигурации занятого канала блокируется. Удаление невозможно, пока на него ссылается хотя бы один датчик или проём.
- **Измерения и тревоги.** У датчика один набор порогов и произвольное число измерений, тревог и запусков. В `SimulationRun` автор обязателен. У снятия датчика, изменения порога, подтверждения тревоги и записи журнала теплицы ссылка на сотрудника может быть пустой. В `Alert` причина `normal` означает возврат в диапазон, `opposite` — переход через противоположную границу, `connected` — восстановление связи. Перенос, отключение и снятие завершают эпизод с причиной `moved`, `disabled` или `retired` соответственно.
- **План.** Одна теплица объединяет зоны, проёмы и записи журнала. По `zone_id` в `Reading` и `Alert` можно восстановить прежнюю зону измерения. По `sensor_id` можно найти всю историю одного прибора, включая другие размещения.

[Обзор](../frontend/src/features/overview/OverviewPage.tsx) получает зоны и датчики через `GET overview/`. [Карта](../frontend/src/features/greenhouse/MapView.tsx) отображает данные `GET map/`. [История](../frontend/src/features/history/History.tsx) использует `GET readings/` для графика и `GET alerts/` для журнала. Префикс маршрутов и параметры фильтрации описаны в [контракте HTTP](api.md).

## Словарь

Обозначения PostgreSQL сокращены. Числовые ключи предметных таблиц имеют тип bigint, ссылки на штатных пользователей — integer. Тип «время» означает timestamptz. В примерах времени дата 22.12.2026 и зона UTC подразумеваются. «Нет» означает допустимость пустого значения, включая пустую строку в текстовых полях.

|Сущность и поле|Тип|Обязательно|Пример|Смысл|
|---|---|---|---|---|
|Все предметные таблицы · id|bigint PK|Да|6|Идентификатор записи|
|Greenhouse.name|varchar(80)|Да|Северная|Имя объекта|
|Greenhouse.description|text|Нет|Учебная|Описание объекта|
|Greenhouse.archived_at|время|Нет|20:00|Перевод в архив|
|Zone.greenhouse_id|bigint FK|Да|1|Теплица|
|Zone.name|varchar(80)|Да|Зона 2|Имя секции|
|Zone.crop|varchar(80)|Да|Томаты|Культура|
|Zone.position|smallint|Да|2|Порядок грядок и номер маркера|
|Zone.archived_at|время|Нет|20:00|Архивация зоны|
|Sensor.zone_id|bigint FK|Да|2|Текущее размещение|
|Sensor.code|varchar(40)|Да|GH1-2-TEM|Инвентарный код|
|Sensor.name|varchar(80)|Да|Температура|Краткое имя|
|Sensor.description|text|Нет|У окна|Примечание|
|Sensor.metric|varchar(20)|Да|temperature|Тип и единица|
|Sensor.enabled|boolean|Да|true|Разрешение измерять|
|Sensor.last_seen|время|Нет|19:00|Последняя точка текущей установки|
|Sensor.deleted_at|время|Нет|20:00|Момент снятия|
|Sensor.deleted_by_id|integer FK|Нет|2|Сотрудник, снявший устройство|
|Threshold.sensor_id|bigint FK UQ|Да|6|Обслуживаемый датчик|
|Threshold.low|float8|Да|18|Нижний предел|
|Threshold.high|float8|Да|30|Верхний предел|
|Threshold.updated_by_id|integer FK|Нет|1|Автор настройки, пусто при начальной|
|Threshold.updated_at|время|Да|18:00|Последнее изменение|
|Reading.sensor_id|bigint FK|Да|6|Источник|
|Reading.zone_id|bigint FK|Да|2|Зона в момент записи|
|Reading.at|время|Да|19:00|Момент измерения|
|Reading.value|float8|Да|32|Результат|
|Reading.low|float8|Да|18|Нижняя граница в момент измерения|
|Reading.high|float8|Да|30|Верхняя граница в момент измерения|
|Reading.source|varchar(16)|Да|heat|Источник замера, например mqtt, auto, heat, dry, draft или restore|
|Alert.sensor_id|bigint FK|Да|6|Проблемное устройство|
|Alert.zone_id|bigint FK|Да|2|Зона при открытии|
|Alert.kind|varchar(12)|Да|high|high, low, offline|
|Alert.started_at|время|Да|19:00|Начало эпизода|
|Alert.limit|float8|Нет|30|Нарушенный предел при открытии|
|Alert.extreme|float8|Нет|34|Максимум или минимум|
|Alert.acknowledged_at|время|Нет|19:01|Принятие в работу|
|Alert.acknowledged_by_id|integer FK|Нет|2|Первый подтвердивший|
|Alert.ended_at|время|Нет|19:02|Время окончания|
|Alert.reason|varchar(24)|Нет|normal|Причина завершения|
|SimulationRun.sensor_id|bigint FK|Да|6|Цель опыта|
|SimulationRun.created_by_id|integer FK|Да|1|Инициатор|
|SimulationRun.kind|varchar(12)|Да|heat|heat, dry, offline, draft|
|SimulationRun.stage|integer|Да|3|Индекс этапа от нуля|
|SimulationRun.started_at|время|Да|18:59|Старт|
|SimulationRun.ended_at|время|Нет|19:02|Остановка|
|User.id|integer PK|Да|2|Идентификатор пользователя|
|User.username|varchar(150)|Да|operator|Логин|
|User.password|varchar(128)|Да|PBKDF2…|Кодированный хеш Django|
|User.is_active|boolean|Да|true|Доступ к входу|
|Organization.name|varchar(90)|Да|GreenPulse Demo|Название|
|Organization.demo, initialized|boolean|Да|true|Демоорганизация, загрузка выполнена|
|Membership.user_id, organization_id|integer FK, bigint FK|Да|1, 2|Доступ сотрудника|
|Membership.role, enabled|varchar(12), boolean|Да|operator, true|Роль и допуск|
|Greenhouse, Sensor, Gateway → organization_id|bigint FK|Да|1|Владелец|
|Gateway.name, protocol, endpoint|varchar(90, 12, 300)|Да|Стенд, mqtt, mqtt://broker:1883|Имя, интерфейс, адрес|
|Gateway.username, credential|varchar(100), text|Нет|operator, скрыт|Логин и зашифрованный секрет|
|Gateway.emulated, enabled|boolean|Да|true, true|Эмуляция и включение|
|Gateway.updated_at, Channel.updated_at|время|Да|17:20|Версия конфигурации|
|Channel.gateway_id|bigint FK|Да|1|Подключение|
|Channel.name, metric, address|varchar(90, 20, 180)|Да|Вход, temperature, room/t|Имя, величина и адрес|
|Channel.field|varchar(120)|Нет|value|Путь к значению|
|Channel.scale, offset, timeout|float8, float8, integer|Да|1, 0, 15|Преобразование и ожидание в секундах|
|Channel.last_at, last_value, error|время, float8, varchar(180)|Нет|17:21, 22.8, пусто|Диагностика|
|Sensor.channel_id, bound_at|bigint FK, время|Нет|5, 17:20|Источник и начало размещения|
|Sensor.x, y|smallint|Да|10, 88|Координаты внутри зоны от 0 до 100|
|Reading.x, y|smallint|Нет|10, 88|Снимок исходных координат x и y|
|Greenhouse.layout, draft|jsonb|Нет|NULL|Опубликованный план и черновик|
|Greenhouse.revision|integer|Да|3|Номер версии плана|
|Zone.overrides|jsonb|Да|{}|Переопределения диапазонов для зоны|
|Sensor.point|jsonb|Нет|[275,165]|Координаты на плане, в том числе отрицательные. До первого размещения используются x и y внутри зоны|
|Reading.placement|время|Нет|18:45|Начало периода размещения датчика|
|Threshold.custom|boolean|Да|false|При true действует индивидуальная настройка|
|CropProfile.organization_id|bigint FK|Да|1|Владелец профиля|
|CropProfile.crop|varchar(80)|Да|Томаты|Название культуры|
|CropProfile.ranges|jsonb|Да|{"temperature":[18,30]}|Границы по параметрам|
|Opening.greenhouse_id|bigint FK|Да|1|Теплица|
|Opening.key|varchar(64)|Да|north|Идентификатор на плане|
|Opening.channel_id|bigint FK UQ|Нет|126|Канал с типом contact|
|Opening.inverted|boolean|Да|false|Инверсия входного сигнала|
|Opening.manual|boolean|Нет|false|Ручная отметка|
|Opening.changed|время|Да|18:50|Последнее изменение|
|LogEntry.greenhouse_id|bigint FK|Да|1|Теплица|
|LogEntry.actor_id|integer FK|Нет|2|Автор или NULL для системного события|
|LogEntry.at|время|Да|18:55|Момент записи|
|LogEntry.kind|varchar(64)|Да|layout|Тип операции|
|LogEntry.title|varchar(512)|Да|Опубликован план №3|Заголовок в журнале|
|LogEntry.data|jsonb|Да|{"revision":3}|Детали операции и снимок при публикации или переносе|

Внешние ключи предметной области защищены от каскадного удаления через PROTECT. Причины окончания включают normal, connected, opposite, moved, disabled и retired. Отсутствие сигнала не создаёт нулевого измерения. Время подтверждения и завершения независимо допускает NULL.

## Планировка и нормативы

При публикации плана сервер сопоставляет проёмы с записями Opening по теплице и ключу. Связь между Opening и Channel необязательна с обеих сторон. Новый сигнал датчика заменяет ручную отметку. При потере связи без действующей ручной отметки состояние неизвестно.

Профиль ищется по организации и названию культуры Zone.crop без прямого внешнего ключа. Приоритет имеют индивидуальные настройки датчика, далее диапазон зоны, профиль культуры и базовый диапазон. Reading хранит границы на момент измерения.

Исправление координат сохраняет период размещения. При физическом переносе сервер завершает активные тревоги и обновляет Sensor.bound_at. Reading.placement фиксирует начало периода. В LogEntry сохраняются снимки плана, позиций и состояний проёмов. Интерфейс получает их через workspace/{id}/, показания и динамику — через map/.

[Планировка и профили](../backend/core/migrations/0003_workspace.py) · [Периоды размещения](../backend/core/migrations/0004_reading_period.py) · [Матрица трассируемости](traceability.md)
