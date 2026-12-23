"""Координаты плана не зависят от масштаба и калибровки шкал."""

from math import ceil, dist, isfinite, sqrt
from rest_framework.exceptions import ValidationError


def rectangle(x, y, w, h):
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]


def default_plan(zones):
    n = max(1, len(zones))
    cols = ceil(sqrt(n))
    w, h = 900 / cols, 540 / ceil(n / cols)
    return dict(
        outline=rectangle(50, 30, 900, 540),
        zones={
            str(z.pk): rectangle(50 + i % cols * w, 30 + i // cols * h, w, h)
            for i, z in enumerate(zones)
        },
        walls=[],
        openings=[],
        paths=[],
        scale=None,
    )


def edges(poly):
    return zip(poly, poly[1:] + poly[:1], strict=True)


def cross(a, b, p):
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])


def on(a, b, p, tolerance=0.00001):
    return (
        abs(cross(a, b, p)) <= tolerance * dist(a, b)
        and dist(a, p) + dist(p, b) <= dist(a, b) + tolerance
    )


def intersects(a, b, c, d):
    return cross(a, b, c) * cross(a, b, d) < 0 and cross(c, d, a) * cross(c, d, b) < 0


def inside(poly, p, edge=True):
    hit = False
    for a, b in edges(poly):
        if on(a, b, p):
            return edge
        if (a[1] > p[1]) != (b[1] > p[1]) and (cross(a, b, p) > 0) == (b[1] > a[1]):
            hit = not hit
    return hit


def loc(s, plan):
    if s.point is not None:
        return s.point
    poly = plan["zones"].get(str(s.zone_id), [])
    if not poly:
        return None
    return [
        min(v) + (max(v) - min(v)) * q / 100
        for v, q in zip(zip(*poly, strict=True), (s.x, s.y), strict=True)
    ]


def valid_point(p):
    return (
        isinstance(p, list)
        and len(p) == 2
        and all(
            type(v) in (float, int) and abs(v) <= 100_000_000 and isfinite(v) for v in p
        )
    )


def check(ok, why="Проверьте геометрию плана"):
    if not ok:
        raise ValidationError(why)


def boundaries(plan):
    return [
        *edges(plan["outline"]),
        *(e for poly in plan["zones"].values() for e in edges(poly)),
        *plan["walls"],
    ]


def validate(plan, zones, publish):
    check(
        isinstance(plan, dict)
        and set(plan) == {"outline", "zones", "paths", "walls", "openings", "scale"}
    )
    outline = plan["outline"]
    boxes = plan["zones"]
    check(type(boxes) is dict and boxes.keys() <= {str(z.pk) for z in zones})
    check(
        all(
            type(plan[k]) is list and len(plan[k]) <= 128
            for k in ["paths", "openings", "walls"]
        )
    )
    check(
        plan["scale"] is None
        or type(plan["scale"]) in (int, float)
        and 0 < plan["scale"] <= 10000
    )
    polygons = [outline, *boxes.values(), *plan["paths"]]
    for poly in polygons:
        check(
            isinstance(poly, list)
            and 3 <= len(poly) <= 128
            and all(map(valid_point, poly))
        )
        if publish:
            check(
                abs(sum(cross([0, 0], a, b) for a, b in edges(poly))) > 1
                and all(dist(a, b) > 0 for a, b in edges(poly)),
                "Вырожденный контур",
            )
            for i, (a, b) in enumerate(edges(poly)):
                for j, (c, d) in enumerate(edges(poly)):
                    if (i - j) % len(poly) not in [0, 1, len(poly) - 1]:
                        check(
                            not (intersects(a, b, c, d) or on(a, b, c) or on(a, b, d)),
                            "Контур пересекает сам себя",
                        )
    for line in plan["walls"]:
        check(
            isinstance(line, list)
            and len(line) == 2
            and all(map(valid_point, line))
            and dist(*line) > 0
        )
    if publish:
        check(len(boxes) == len(zones), "Нарисуйте все зоны")
        for poly in polygons[1:] + plan["walls"]:
            check(
                all(inside(outline, p) for p in poly)
                and not any(
                    intersects(a, b, c, d)
                    for a, b in edges(poly)
                    for c, d in edges(outline)
                ),
                "Объект выходит за контур",
            )
        for i, poly in enumerate(boxes.values()):
            for other in list(boxes.values())[:i]:
                check(
                    not any(
                        intersects(a, b, c, d)
                        for a, b in edges(poly)
                        for c, d in edges(other)
                    )
                    and not any(
                        inside(y, p, False)
                        for x, y in [(poly, other), (other, poly)]
                        for a, b in edges(x)
                        for p in [a, mid(a, b)]
                    )
                    and set(map(tuple, poly)) != set(map(tuple, other)),
                    "Зоны перекрываются",
                )
    keys = set()
    for o in plan["openings"]:
        check(type(o) is dict and set(o) == {"id", "name", "kind", "a", "b"})
        check(
            all(isinstance(o[k], str) and 0 < len(o[k]) <= 64 for k in ["name", "id"])
            and o["id"] not in keys
        )
        keys.add(o["id"])
        check(
            o["kind"] in ["door", "window"]
            and valid_point(o["a"])
            and valid_point(o["b"])
            and dist(o["a"], o["b"]) >= 1
        )
        if publish:
            check(
                any(
                    on(a, b, o["a"], 0.1) and on(a, b, o["b"], 0.1)
                    for a, b in boundaries(plan)
                ),
                "Привяжите проём к стене",
            )


def mid(a, b):
    return [(v + w) / 2 for v, w in zip(a, b, strict=True)]


def sight(plan, a, b, doors):
    for c, d in boundaries(plan):
        if intersects(a, b, c, d):
            t = cross(c, d, a) / (cross(c, d, a) - cross(c, d, b))
            p = [v + (w - v) * t for v, w in zip(a, b, strict=True)]
            if not any(on(o["a"], o["b"], p, 0.1) for o in doors):
                return False
    return inside(plan["outline"], mid(a, b))


def route(plan, a, b, doors):
    # Кратчайший видимый путь через центры открытых дверей.
    nodes = [a, *[mid(o["a"], o["b"]) for o in doors], b]
    costs = {0: 0}
    seen = set()
    while costs:
        i = min(costs, key=costs.get)
        cost = costs.pop(i)
        if i == len(nodes) - 1:
            return cost
        seen.add(i)
        for j, q in enumerate(nodes):
            if j not in seen and sight(plan, nodes[i], q, doors):
                costs[j] = min(costs.get(j, float("inf")), cost + dist(nodes[i], q))
    return float("inf")
