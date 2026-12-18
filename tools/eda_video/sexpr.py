"""Lightweight MIT-licensed KiCad S-expression parser.

Avoids linking GPL libraries (such as kiutils) while supporting KiCad 6-10
`.kicad_sch` and `.kicad_pcb` syntax cleanly.
"""

from __future__ import annotations

from typing import Any, Iterable

SExpr = list[Any]


def parse_sexpr(text: str) -> SExpr:
    """Parse a KiCad S-expression document into nested Python lists/strings."""
    stack: list[list[Any]] = [[]]
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch in " \t\r\n":
            i += 1
        elif ch == "(":
            node: list[Any] = []
            stack[-1].append(node)
            stack.append(node)
            i += 1
        elif ch == ")":
            if len(stack) == 1:
                raise ValueError(f"Unexpected ')' at offset {i}")
            stack.pop()
            i += 1
        elif ch == '"':
            i += 1
            buf: list[str] = []
            while i < n:
                c = text[i]
                if c == "\\" and i + 1 < n:
                    nxt = text[i + 1]
                    if nxt == "n":
                        buf.append("\n")
                    elif nxt == "r":
                        buf.append("\r")
                    elif nxt == "t":
                        buf.append("\t")
                    else:
                        buf.append(nxt)
                    i += 2
                elif c == '"':
                    i += 1
                    break
                else:
                    buf.append(c)
                    i += 1
            stack[-1].append("".join(buf))
        else:
            start = i
            while i < n and text[i] not in ' \t\r\n()"':
                i += 1
            stack[-1].append(text[start:i])
    if len(stack) != 1:
        raise ValueError("Unclosed '(' in S-expression")
    root = stack[0]
    if len(root) == 1 and isinstance(root[0], list):
        return root[0]
    return root


def is_tag(node: Any, tag: str) -> bool:
    return isinstance(node, list) and len(node) > 0 and node[0] == tag


def find_children(node: SExpr, tag: str) -> list[SExpr]:
    return [c for c in node[1:] if is_tag(c, tag)]


def find_child(node: SExpr, tag: str) -> SExpr | None:
    for c in node[1:]:
        if is_tag(c, tag):
            return c
    return None


def get_scalar(node: SExpr, tag: str, default: str | None = None) -> str | None:
    child = find_child(node, tag)
    if child and len(child) >= 2 and isinstance(child[1], str):
        return child[1]
    return default


def get_float(val: Any, default: float = 0.0) -> float:
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def get_at(node: SExpr) -> tuple[float, float, float]:
    """Return (x, y, angle_deg) from an `(at x y [angle])` child."""
    at = find_child(node, "at")
    if not at or len(at) < 3:
        return (0.0, 0.0, 0.0)
    x = get_float(at[1])
    y = get_float(at[2])
    angle = get_float(at[3]) if len(at) >= 4 and isinstance(at[3], str) else 0.0
    return (x, y, angle)


def get_xy(node: SExpr, tag: str) -> tuple[float, float] | None:
    child = find_child(node, tag)
    if not child or len(child) < 3:
        return None
    return (get_float(child[1]), get_float(child[2]))


def get_pts(node: SExpr) -> list[tuple[float, float]]:
    pts = find_child(node, "pts")
    if not pts:
        return []
    out: list[tuple[float, float]] = []
    for item in pts[1:]:
        if is_tag(item, "xy") and len(item) >= 3:
            out.append((get_float(item[1]), get_float(item[2])))
    return out


def iter_properties(node: SExpr) -> Iterable[tuple[str, str, SExpr]]:
    for child in find_children(node, "property"):
        if len(child) >= 3 and isinstance(child[1], str) and isinstance(child[2], str):
            yield (child[1], child[2], child)
