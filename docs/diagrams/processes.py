"""Самодостаточные SVG для IDEF0 и BPMN. Размеры в пикселях."""

from html import escape
from pathlib import Path

out = []


def begin(w, h, title):
    out.clear()
    out.append(f'''<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">
    <defs><marker id="end" orient="auto" markerWidth="7" markerHeight="7" refX="6.8" refY="3.5"><path d="M0 0L7 3.5L0 7Z" fill="#284951"/></marker></defs>
    <rect width="100%" height="100%" fill="white"/><g stroke="#284951" stroke-width="2" fill="none" font-family="Arial, sans-serif">''')
    label(w // 2, 40, title, 21, True)


def save(file):
    Path(__file__).with_name(file + ".svg").write_text("\n".join(out) + "</g></svg>")


def label(x, y, t, size=15, bold=False):
    for i, line in enumerate(t.split("|")):
        out.append(
            f'<text x="{x}" y="{y + i * 20}" text-anchor="middle" fill="#153f39" stroke="none" font-size="{size}" font-weight="{700 if bold else 400}">{escape(line)}</text>'
        )


def rect(x, y, w, h, fill="#e1f4ec", r=0):
    out.append(
        f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}"/>'
    )


def arrow(*p):
    out.append(
        '<polyline marker-end="url(#end)" points="'
        + " ".join(f"{x},{y}" for x, y in p)
        + '"/>'
    )


def idef(file, title, first, last, steps):
    n = len(steps)
    w = 400 * n + 240
    begin(w, 430, title)
    arrow((18, 207), (210, 207))
    label(110, 170, first)
    for i, (code, action, control, mechanism, data) in enumerate(steps):
        x = 310 + i * 400
        rect(x - 100, 157, 200, 100)
        label(x, 197, action, 16, True)
        label(x + 72, 245, code, 14)
        label(x, 88, control)
        arrow((x, 119), (x, 157))
        arrow((x, 315), (x, 257))
        label(x, 341, mechanism)
        arrow((x + 100, 207), (x + 300 if i < n - 1 else w - 18, 207))
        label(
            x + 200 if i < n - 1 else (x + 100 + w - 18) // 2,
            170,
            data if i < n - 1 else last,
        )
    label(
        w // 2,
        403,
        "Слева — вход     •     Сверху — управление     •     Справа — выход     •     Снизу — механизм",
        13,
    )
    save(file)


idef(
    "a-0",
    "2   ·   A-0   /   Мониторинг микроклимата",
    "Данные объектов|Замеры и команды",
    "Состояние, график|и журнал",
    [
        (
            "A0",
            "Контролировать|микроклимат",
            "Права и пороги|Такт и тайм-аут",
            "Сотрудники, браузер|Django, БД и симулятор",
            "",
        )
    ],
)
idef(
    "a0",
    "3   ·   A0   /   Функции системы",
    "Данные объектов|и команды запуска",
    "Состояние, график|и журнал",
    [
        (
            "A1",
            "Настроить|наблюдение",
            "Права и шкалы",
            "Администратор, оператор|facilities, PostgreSQL",
            "Конфигурация|датчика",
        ),
        (
            "A2",
            "Получить сигнал",
            "Такт и сценарий",
            "simulate, simulation|виртуальный датчик",
            "Замер или такт|без связи",
        ),
        (
            "A3",
            "Обработать|измерение",
            "Порог и тайм-аут|Право подтверждения",
            "monitoring, PostgreSQL|оператор",
            "История точек|и эпизодов",
        ),
        ("A4", "Показать результат", "Права и период", "DRF, React, браузер", ""),
    ],
)
idef(
    "a3",
    "4   ·   A3   /   Обработка измерения",
    "Замер или такт|без связи",
    "История точек|и эпизодов",
    [
        (
            "A31",
            "Проверить сигнал",
            "Шкала и время|Тайм-аут 15 с",
            "record, check_signal",
            "Валидная точка|или пропуск",
        ),
        (
            "A32",
            "Определить|состояние",
            "Границы нормы",
            "record, Threshold",
            "Класс отклонения|и снимок порогов",
        ),
        (
            "A33",
            "Обновить журнал",
            "Права и правила|завершения",
            "Оператор, acknowledge|record, PostgreSQL",
            "",
        ),
    ],
)
begin(1570, 600, "8   ·   BPMN 2.0   /   Реакция на перегрев")
rect(20, 75, 1530, 485, "white")
rect(20, 75, 1530, 230, "#f1faf6")
rect(20, 305, 1530, 255, "#f5f8fe")
label(90, 112, "Система", 16, True)
label(90, 341, "Оператор", 16, True)


def task(x, y, t):
    rect(x - 85, y - 37, 170, 74, "white", 10)
    label(x, y - 4, t, 15, True)


def xor(x, y):
    out.append(
        f'<path fill="#fff1cd" d="M{x} {y - 34}l34 34 -34 34 -34 -34Z"/><path d="M{x - 10} {y - 10}l20 20 m0 -20l-20 20"/>'
    )


def event(x, y, width):
    out.append(
        f'<circle cx="{x}" cy="{y}" r="18" stroke-width="{width}" fill="white"/>'
    )


event(75, 200, 2)
label(75, 245, "T > 30 °C")
arrow((93, 200), (145, 200))
task(230, 200, "B1  Открыть|тревогу")
arrow((315, 200), (400, 200))
xor(434, 200)
label(434, 123, "Что произошло|раньше?", 16, True)
arrow((434, 234), (434, 386))
label(520, 329, "Реакция оператора")
task(434, 423, "B2  Проверить|зону и график")
arrow((519, 423), (600, 423))
task(685, 423, "B3  Принять|в работу")
arrow((770, 423), (845, 423), (845, 237))
task(845, 200, "B4  Сохранить|автора и время")
arrow((930, 200), (970, 200))
task(1055, 200, "B5  Дождаться|нормы")
arrow((1140, 200), (1180, 200))
xor(1214, 200)
arrow((468, 200), (552, 200), (552, 100), (1214, 100), (1214, 166))
label(878, 91, "Норма до подтверждения")
arrow((1248, 200), (1290, 200))
task(1375, 200, "B6  Закрыть|эпизод")
arrow((1460, 200), (1497, 200))
event(1515, 200, 5)
label(1490, 248, "В журнале")
label(1160, 415, "×   Исключающий шлюз", 16, True)
label(
    1160,
    450,
    "Повторные точки выше границы обновляют пик.|Условие восстановления — замер в рабочем диапазоне.",
)
save("bpmn")
