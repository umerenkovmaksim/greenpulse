"""Редактируемые источники карты, потоков и ER. Нужен Graphviz."""

from pathlib import Path
from subprocess import run
from json import dumps
import os

os.chdir(Path(__file__).parent)


def q(s):
    return dumps(s, ensure_ascii=False)


def graph(name, title, nodes, edges, vertical=False):
    lines = [
        "digraph G {",
        'graph [bgcolor="#ffffff" pad=".32" ranksep=".72" nodesep=".42" labelloc=t fontname="Arial Bold" fontsize=20 fontcolor="#153f39" rankdir='
        + ("TB" if vertical else "LR")
        + " label="
        + q(title + "\n")
        + "];",
        'node [fontname="Arial" fontsize=14 margin=".20,.13" color="#459285" fontcolor="#163e37" style=filled fillcolor="#def4eb" penwidth=1.5];',
        'edge [color="#526b79" arrowsize=.75 fontname="Arial" fontsize=12 fontcolor="#233c4d"];',
    ]
    for k, v in nodes.items():
        style = {
            "E": 'shape=box fillcolor="#f2f5fc" color="#6880a6"',
            "D": 'shape=record fillcolor="#fff3d4" color="#cc953b"',
            "T": 'shape=record fillcolor="#e8f4f3"',
            "P": "shape=ellipse",
            "M": 'shape=box style="filled,rounded"',
            "R": 'shape=box style="filled,rounded" color="#07644a" fillcolor="#07644a" fontcolor="white"',
        }
        lines.append(k + " [" + style[k[0]] + " label=" + q(v) + "];")
    for s in edges:
        a, b, *text = s.split(" ", 2)
        lines.append(
            a
            + " -> "
            + b
            + " ["
            + ("label=" + q(" " + text[0] + " ") if text else "dir=none")
            + "];"
        )
    lines.append("}")
    Path(name + ".dot").write_text("\n".join(lines))
    run(["dot", "-Tsvg", name + ".dot", "-o", name + ".svg"], check=True)


graph(
    "mind",
    "1   ·   Карта проекта",
    {
        "R": "GreenPulse\nДатчики для теплицы",
        "M1": "Участники",
        "E1": "Администратор · пороги и сценарии\nОператор · датчики и подтверждение\nНаблюдатель · просмотр",
        "M2": "Объект",
        "E2": "Организация → теплица → зона → датчик\nШкала · границы · состояние",
        "M3": "Симулятор",
        "E3": "Фон каждые 5 с · перегрев\nСухая почва · сквозняк · отказ связи",
        "M4": "Измерения",
        "E4": "Температура · влажность воздуха\nВлажность почвы · свет · CO₂",
        "M5": "Реакция",
        "E5": "Эпизод → подтверждение → норма\nДопустимо закрытие без подтверждения",
        "M6": "Интерфейс",
        "E6": "Тепловая карта · график · журнал\nСветлая и тёмная темы",
        "M8": "Источники",
        "E8": "Датчик → канал → шлюз\nЭмулятор или внешний прибор",
        "M9": "Ограничения",
        "E9": "Тайм-аут связи · границы шкалы\nМежду датчиками значения расчётные",
        "M7": "Хранение",
        "E7": "PostgreSQL · история по исходной зоне\nАрхив и авторство действий",
    },
    ["R M" + str(i) for i in range(1, 10)]
    + ["M" + str(i) + " E" + str(i) for i in range(1, 10)],
)
ext = {"E1": "Сотрудник", "E2": "Приборы и эмуляторы"}
graph(
    "dfd0",
    "5   ·   Контекст обмена",
    dict(ext, P0="0. Мониторинг\nмикроклимата"),
    [
        "E1 P0 F1 настройки и сценарии",
        "E1 P0 F2 подтверждение",
        "E1 P0 F3 запрос обзора",
        "P0 E1 F4 карта, состояние и история",
        "P0 E2 F5 опрос и параметры имитации",
        "E2 P0 F6 показание и время",
    ],
)
stores = {
    "D1": "D1 | Объекты, подключения и пороги",
    "D2": "D2 | Измерения",
    "D3": "D3 | Тревоги",
    "D4": "D4 | Сценарии",
}
graph(
    "dfd1",
    "6   ·   Мониторинг, уровень 1",
    dict(
        ext,
        **stores,
        P1="1.0 Настроить\nобъекты",
        P2="2.0 Получить сигнал\nи проверить связь",
        P3="3.0 Обработать\nтревогу",
        P4="4.0 Показать\nсостояние",
    ),
    [
        "E1 P1 F1 настройки и сценарии",
        "E1 P3 F2 подтверждение",
        "E1 P4 F3 запрос обзора",
        "P4 E1 F4 карта, состояние и история",
        "P2 E2 F5 опрос и параметры имитации",
        "E2 P2 F6 показание и время",
        "P1 D1 F7 настройки",
        "P1 D4 F8 запуск и остановка",
        "D4 P2 F9 сценарий и этап",
        "D1 P2 F10 канал, зона и время связи",
        "P2 D2 F11 точка",
        "P2 P3 F12 замер или тайм-аут",
        "D1 P3 F13 границы",
        "P3 D3 F14 эпизод",
        "D3 P3 F15 состояние тревоги",
        "D3 P4 F16 журнал",
        "D2 P4 F17 ряд",
        "D1 P4 F18 объекты",
        "P1 P3 F19 прерывание",
        "P2 D4 F23 новый этап",
        "P2 D1 F24 время связи",
    ],
    True,
)
graph(
    "dfd2",
    "7   ·   Процесс 3.0, уровень 2",
    {
        "E1": "Сотрудник",
        "E2": "2.0 Приём и проверка связи",
        "E3": "1.0 Настройка",
        "D1": stores["D1"],
        "D3": stores["D3"],
        "P1": "3.1 Классифицировать",
        "P2": "3.2 Найти эпизод",
        "P3": "3.3 Сверить действие",
        "P4": "3.4 Сохранить результат",
    },
    [
        "E1 P2 F2 подтверждение",
        "E2 P1 F12 замер или тайм-аут",
        "D1 P1 F13 границы",
        "P4 D3 F14 эпизод",
        "D3 P2 F15 состояние тревоги",
        "E3 P2 F19 прерывание",
        "P1 P2 F20 результат проверки",
        "P2 P3 F21 эпизод и команда",
        "P3 P4 F22 изменение",
    ],
    True,
)
graph(
    "er",
    "9   ·   Модель данных",
    {
        "T1": "{Greenhouse | PK id · FK organization_id | name, description, archived_at? | layout?, draft?, revision}",
        "T2": "{Zone | PK id · FK greenhouse_id | name, crop, position, archived_at? | overrides}",
        "T3": "{Sensor | PK id · FK zone_id | FK organization_id · FK channel_id? | x, y, point?, bound_at? | FK deleted_by_id? | code, name, description, metric | enabled, last_seen?, deleted_at?}",
        "T4": "{Threshold | PK id · FK sensor_id (UQ) | FK updated_by_id? | low, high, custom, updated_at}",
        "T5": "{Reading | PK id · FK sensor_id | FK zone_id | at, value, low, high | source, x?, y?, placement?}",
        "T6": "{Alert | PK id · FK sensor_id · FK zone_id | FK acknowledged_by_id? | kind, limit?, extreme?, started_at | acknowledged_at?, ended_at?, reason}",
        "T7": "{SimulationRun | PK id · FK sensor_id | FK created_by_id | kind, stage, started_at, ended_at?}",
        "T8": "{User | PK id | username, password, is_active}",
        "T9": "{Organization | PK id | name, demo, initialized}",
        "T10": "{Membership | PK id | FK user_id · FK organization_id | role, enabled}",
        "T11": "{Gateway | PK id · FK organization_id | name, protocol, endpoint | username, credential, emulated, enabled, updated_at}",
        "T12": "{Channel | PK id · FK gateway_id | name, metric, address, field | scale, offset, timeout, updated_at | last_at?, last_value?, error}",
        "T13": "{CropProfile | PK id · FK organization_id | crop, ranges | UQ (organization_id, crop)}",
        "T14": "{LogEntry | PK id · FK greenhouse_id | FK actor_id? | at, kind, title, data}",
        "T15": "{Opening | PK id · FK greenhouse_id | FK channel_id? (UQ) | key, inverted, manual?, changed | UQ (greenhouse_id, key)}",
    },
    [
        "T1 T2 1 → 0..*",
        "T2 T3 1 → 0..*",
        "T3 T4 1 → 1",
        "T3 T5 1 → 0..*",
        "T3 T6 1 → 0..*",
        "T3 T7 1 → 0..*",
        "T2 T5 1 → 0..*",
        "T2 T6 1 → 0..*",
        "T8 T3 0..1 → 0..*",
        "T8 T4 0..1 → 0..*",
        "T8 T6 0..1 → 0..*",
        "T8 T7 1 → 0..*",
        "T9 T10 1 → 0..*",
        "T8 T10 1 → 0..*",
        "T9 T1 1 → 0..*",
        "T9 T3 1 → 0..*",
        "T9 T11 1 → 0..*",
        "T11 T12 1 → 0..*",
        "T12 T3 0..1 → 0..* (неснятых ≤ 1)",
        "T9 T13 1 → 0..*",
        "T1 T14 1 → 0..*",
        "T8 T14 0..1 → 0..*",
        "T1 T15 1 → 0..*",
        "T12 T15 0..1 → 0..1",
    ],
    True,
)
