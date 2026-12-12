# Модель данных и словарь

## Рисунок 9. Сущности и связи

![ER](diagrams/er.svg)

Схема объясняет, почему журнал сохраняет прежнюю зону при переносе оборудования. Обозначение PK выделяет первичный ключ, FK указывает ссылку, UQ — уникальное поле, знак вопроса — допустимость NULL. Стрелка идёт от родительской записи к зависимой, кратность у источника означает число родителей для одной зависимой строки. У каждой теплицы от нуля до многих зон, у каждой зоны от нуля до многих датчиков. Для каждого нового датчика сервис создаёт один порог в той же транзакции. Для датчика допускается много точек, эпизодов и запусков. Отдельная ссылка на зону в Reading и Alert сохраняет принадлежность исторических записей. Смена текста названия зоны видна и в истории, поскольку хранится её ключ. Для учётной записи приложение выбирает одну роль через стандартную связь групп Django.

[Исходник](diagrams/er.dot) · [Модели](../backend/core/models.py) · [Начальная миграция](../backend/core/migrations/0001_initial.py)

|Модель|Таблица|Условия|
|---|---|---|
|Greenhouse|core_greenhouse|Уникальное имя среди действующих|
|Zone|core_zone|Имя и положительная позиция уникальны внутри действующей теплицы среди активных зон|
|Sensor|core_sensor|Код уникален и после удаления|
|Threshold|core_threshold|Один FK на датчик, low строго меньше high|
|Reading|core_reading|Уникальная пара sensor_id и at, индекс zone_id и at|
|Alert|core_alert|Одна незавершённая запись на sensor_id и kind|
|SimulationRun|core_simulationrun|Один активный запуск на sensor_id|
|User, Group|auth_user, auth_group, auth_user_groups|Встроенная связь M:N, приложение выдаёт одну группу из трёх|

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
|Reading.source|varchar(16)|Да|heat|Фон auto, seed, heat, dry или restore|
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
|SimulationRun.kind|varchar(12)|Да|heat|heat, dry, offline|
|SimulationRun.stage|integer|Да|3|Индекс этапа от нуля|
|SimulationRun.started_at|время|Да|18:59|Старт|
|SimulationRun.ended_at|время|Нет|19:02|Остановка|
|User.id, Group.id|integer PK|Да|2|Идентификатор пользователя или группы|
|User.username|varchar(150)|Да|operator|Логин|
|User.password|varchar(128)|Да|PBKDF2…|Кодированный хеш Django|
|User.is_active|boolean|Да|true|Доступ к входу|
|Group.name|varchar(150)|Да|operator|Роль приложения|

Внешние ключи предметной области защищены от каскадного удаления через PROTECT. Причины окончания включают normal, connected, opposite, moved, disabled и retired. Отсутствие сигнала не создаёт нулевого измерения. Время подтверждения и завершения независимо допускает NULL.
