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


def idef(file, title, first, last, steps, inputs=()):
    n = len(steps)
    w = 400 * n + 240
    height = 430 + 60 * len(inputs)
    begin(w, height, title)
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
    for index, (target, caption) in enumerate(inputs):
        y = 415 + 60 * index
        left = 210 + 400 * target
        arrow((18, y), (left - 145, y), (left - 145, 236), (left, 236))
        label(205, y - 10, caption)
    label(
        w // 2,
        height - 27,
        "Слева — вход     •     Сверху — управление     •     Справа — выход     •     Снизу — механизм",
        13,
    )
    save(file)


idef(
    "a-0",
    "2   ·   A-0   /   Мониторинг микроклимата",
    "Настройки, замеры|и команды",
    "Состояние, график|и журнал",
    [
        (
            "A0",
            "Контролировать|микроклимат",
            "Права, шкалы, пороги|Такт, тайм-аут и период",
            "Сотрудники, браузер|Django, БД и симулятор",
            "",
        )
    ],
)
idef(
    "a0",
    "3   ·   A0   /   Функции системы",
    "Данные объектов|и команды настройки",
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
            "simulate, telemetry|прибор или эмулятор",
            "Замер или время|последней связи",
        ),
        (
            "A3",
            "Обработать|измерение",
            "Шкала, порог, тайм-аут|Право подтверждения",
            "monitoring, PostgreSQL|оператор",
            "История точек|и эпизодов",
        ),
        ("A4", "Показать результат", "Права и период", "DRF, React, браузер", ""),
    ],
    inputs=[(1, "Замеры внешних приборов"), (2, "Подтверждение или прерывание")],
)
idef(
    "a3",
    "4   ·   A3   /   Обработка измерения",
    "Замер или время|последней связи",
    "История точек|и эпизодов",
    [
        (
            "A31",
            "Проверить сигнал",
            "Шкала и время|Тайм-аут связи",
            "record, check_signal",
            "Проверенный замер|или тайм-аут",
        ),
        (
            "A32",
            "Определить|состояние",
            "Границы нормы",
            "record, Threshold",
            "Результат проверки|и снимок порогов",
        ),
        (
            "A33",
            "Обновить журнал",
            "Права и правила|завершения",
            "Оператор, acknowledge|record, store_batch, БД",
            "",
        ),
    ],
    inputs=[(2, "Подтверждение или прерывание")],
)

begin(1470, 620, "8   ·   BPMN 2.0   /   Реакция на перегрев")
rect(20, 72, 1430, 270, "#f1faf6")
rect(20, 342, 1430, 224, "#f5f8fe")
label(86, 108, "Система", 16, True)
label(90, 376, "Оператор", 16, True)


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


event(78, 201, 2)
label(78, 246, "T > 30 °C")
arrow((96, 201), (148, 201))
task(233, 201, "B1  Открыть|тревогу")
arrow((233, 238), (233, 455), (289, 455))

# Развёрнутый подпроцесс оператора с прерывающим условным событием.
rect(289, 375, 510, 151, "white", 12)
label(561, 404, "Проверка и подтверждение", 15, True)
event(320, 455, 2)
arrow((338, 455), (355, 455))
task(440, 455, "B2  Проверить|зону и график")
arrow((525, 455), (555, 455))
task(640, 455, "B3  Подтвердить|тревогу")
event(766, 455, 5)
arrow((725, 455), (748, 455))
arrow((799, 455), (811, 455), (811, 238))
task(811, 201, "B4  Сохранить|автора и время")
arrow((896, 201), (925, 201))
task(1010, 201, "B5  Дождаться|нормального замера")
arrow((1095, 201), (1128, 201))
xor(1162, 201)

# Нормальный замер прерывает работу оператора до фиксации подтверждения.
event(427, 375, 2)
out.append('<circle cx="427" cy="375" r="14"/>')
rect(420, 366, 14, 18, "white")
out.append('<path d="M423 371h8 M423 375h8 M423 379h8" stroke-width="1"/>')
arrow((427, 357), (427, 125), (1162, 125), (1162, 167))
label(796, 111, "Нормальный замер до подтверждения", 16, True)
label(929, 438, "Подтверждение|принято")
arrow((1196, 201), (1220, 201))
task(1305, 201, "B6  Закрыть|эпизод")
arrow((1390, 201), (1407, 201))
event(1425, 201, 5)
label(1391, 258, "В журнале")
label(1136, 496, "Позднее подтверждение после восстановления|даёт HTTP 409. Без подтверждения автора нет.", 15)
label(735, 600, "Двойной круг с листом — прерывающее условие     •     Ромб с крестом — объединение альтернативных ветвей", 14)
save("bpmn")
