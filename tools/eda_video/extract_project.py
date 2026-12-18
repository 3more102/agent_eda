"""Extract KiCad schematics, PCBs, simulation plots, and 3D assets into a video manifest.

All KiCad S-expression parsing uses our pure-Python MIT parser (`sexpr.py`).
KiCad CLI (`kicad-cli`) is invoked strictly as an external subprocess for GLB
export, ray-traced hero renders, and SVG export.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import shutil
import subprocess
from collections import defaultdict
from pathlib import Path
from typing import Any

try:
    from .sexpr import (
        SExpr,
        find_child,
        find_children,
        get_at,
        get_float,
        get_pts,
        get_scalar,
        get_xy,
        is_tag,
        iter_properties,
        parse_sexpr,
    )
except ImportError:
    from sexpr import (  # type: ignore[no-redef]
        SExpr,
        find_child,
        find_children,
        get_at,
        get_float,
        get_pts,
        get_scalar,
        get_xy,
        is_tag,
        iter_properties,
        parse_sexpr,
    )


def _round(v: float, digits: int = 3) -> float:
    return round(float(v), digits)


def _ref_priority(ref: str) -> tuple[int, str, int]:
    """Order components for logical engineering reveal (ICs -> power/magnetics -> active -> passives -> connectors)."""
    m = re.match(r"^([#A-Za-z_]+)(\d*)", ref or "")
    prefix = (m.group(1) if m else ref or "Z").upper()
    num = int(m.group(2)) if (m and m.group(2)) else 0
    order = {
        "U": 0,
        "IC": 0,
        "MCU": 0,
        "L": 1,
        "T": 1,
        "Y": 2,
        "X": 2,
        "Q": 3,
        "D": 4,
        "F": 4,
        "C": 5,
        "R": 6,
        "FB": 6,
        "SW": 7,
        "BT": 7,
        "J": 8,
        "P": 8,
        "CN": 8,
        "TP": 9,
        "H": 10,
        "MH": 10,
        "#PWR": 11,
        "#FLG": 12,
    }
    return (order.get(prefix, 7), prefix, num)


def _net_priority(net_name: str) -> tuple[int, str]:
    """Order routed nets logically: power rails -> ground -> switching/clocks -> buses -> signals."""
    u = (net_name or "").upper()
    if not u or u.startswith("UNCONNECTED"):
        return (9, u)
    if any(k in u for k in ("VIN", "VBUS", "VCC", "VDD", "+24", "+12", "+5", "+3V3", "+3.3", "VBAT", "PWR")):
        return (0, u)
    if u in ("GND", "AGND", "DGND", "PGND", "VSS") or "GND" in u:
        return (1, u)
    if any(k in u for k in ("SW", "PH", "BST", "BOOT", "CLK", "XTAL", "OSC", "HSE", "LSE")):
        return (2, u)
    if any(k in u for k in ("FB", "COMP", "EN", "SS", "VSENSE", "SENSE", "ISNS", "RST", "NRST")):
        return (3, u)
    if any(k in u for k in ("USB", "DP", "DM", "D+", "D-", "SDA", "SCL", "SPI", "MOSI", "MISO", "SCK", "TX", "RX", "CAN")):
        return (4, u)
    return (5, u)


def _transform_sch_pt(
    lx: float, ly: float, sx: float, sy: float, angle_deg: float, mirror: str | None
) -> tuple[float, float]:
    """Transform symbol-local (Y-up) coordinate to KiCad schematic sheet (Y-down) coordinate."""
    x, y = lx, ly
    if mirror == "x":
        y = -y
    elif mirror == "y":
        x = -x
    rad = math.radians(angle_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    rx = x * ca - y * sa
    ry = x * sa + y * ca
    return (sx + rx, sy - ry)


def _transform_pcb_pt(lx: float, ly: float, fx: float, fy: float, angle_deg: float) -> tuple[float, float]:
    """Transform footprint-local coordinate to KiCad PCB world coordinate (Y-down, CCW angle)."""
    rad = math.radians(-angle_deg)
    ca, sa = math.cos(rad), math.sin(rad)
    return (fx + lx * ca - ly * sa, fy + lx * sa + ly * ca)


def _arc_points(
    p0: tuple[float, float], pm: tuple[float, float], p1: tuple[float, float], segments: int = 12
) -> list[tuple[float, float]]:
    """Sample a 3-point KiCad arc (start, mid, end) into a polyline."""
    x1, y1 = p0
    x2, y2 = pm
    x3, y3 = p1
    d = 2.0 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2))
    if abs(d) < 1e-9:
        return [p0, pm, p1]
    ux = ((x1 * x1 + y1 * y1) * (y2 - y3) + (x2 * x2 + y2 * y2) * (y3 - y1) + (x3 * x3 + y3 * y3) * (y1 - y2)) / d
    uy = ((x1 * x1 + y1 * y1) * (x3 - x2) + (x2 * x2 + y2 * y2) * (x1 - x3) + (x3 * x3 + y3 * y3) * (x2 - x1)) / d
    r = math.hypot(x1 - ux, y1 - uy)
    a1 = math.atan2(y1 - uy, x1 - ux)
    am = math.atan2(y2 - uy, x2 - ux)
    a3 = math.atan2(y3 - uy, x3 - ux)

    def _norm(a: float) -> float:
        return (a - a1) % (2.0 * math.pi)

    dm = _norm(am)
    d3 = _norm(a3)
    sweep = d3 if dm < d3 else d3 - 2.0 * math.pi
    pts: list[tuple[float, float]] = []
    for i in range(segments + 1):
        a = a1 + sweep * (i / segments)
        pts.append((ux + r * math.cos(a), uy + r * math.sin(a)))
    return pts


def _parse_lib_symbol(sym_node: SExpr) -> dict[str, Any]:
    """Extract graphic primitives and pins from a `(lib_symbols (symbol ...))` entry."""
    shapes: list[dict[str, Any]] = []
    pins: list[dict[str, Any]] = []

    def _collect(node: SExpr, unit: int) -> None:
        for rect in find_children(node, "rectangle"):
            p0 = get_xy(rect, "start")
            p1 = get_xy(rect, "end")
            if p0 and p1:
                fill_node = find_child(rect, "fill")
                fill_type = get_scalar(fill_node, "type", "none") if fill_node else "none"
                shapes.append({"kind": "rect", "p0": p0, "p1": p1, "fill": fill_type, "unit": unit})
        for poly in find_children(node, "polyline"):
            pts = get_pts(poly)
            if len(pts) >= 2:
                fill_node = find_child(poly, "fill")
                fill_type = get_scalar(fill_node, "type", "none") if fill_node else "none"
                shapes.append({"kind": "polyline", "pts": pts, "fill": fill_type, "unit": unit})
        for circ in find_children(node, "circle"):
            center = get_xy(circ, "center")
            radius = get_float(get_scalar(circ, "radius", "0"))
            if center and radius > 0:
                fill_node = find_child(circ, "fill")
                fill_type = get_scalar(fill_node, "type", "none") if fill_node else "none"
                shapes.append({"kind": "circle", "center": center, "r": radius, "fill": fill_type, "unit": unit})
        for arc in find_children(node, "arc"):
            p0 = get_xy(arc, "start")
            pm = get_xy(arc, "mid")
            p1 = get_xy(arc, "end")
            if p0 and pm and p1:
                shapes.append({"kind": "polyline", "pts": _arc_points(p0, pm, p1, 10), "fill": "none", "unit": unit})
        for pin in find_children(node, "pin"):
            px, py, pangle = get_at(pin)
            length = get_float(get_scalar(pin, "length", "2.54"))
            rad = math.radians(pangle)
            ex = px + length * math.cos(rad)
            ey = py + length * math.sin(rad)
            name_node = find_child(pin, "name")
            num_node = find_child(pin, "number")
            pname = name_node[1] if (name_node and len(name_node) >= 2 and isinstance(name_node[1], str)) else ""
            pnum = num_node[1] if (num_node and len(num_node) >= 2 and isinstance(num_node[1], str)) else ""
            pins.append(
                {
                    "p0": (px, py),
                    "p1": (ex, ey),
                    "name": "" if pname == "~" else pname,
                    "number": "" if pnum == "~" else pnum,
                    "unit": unit,
                }
            )
        for sub in find_children(node, "symbol"):
            sub_name = sub[1] if len(sub) >= 2 and isinstance(sub[1], str) else ""
            m = re.search(r"_(\d+)_(\d+)$", sub_name)
            sub_unit = int(m.group(1)) if m else unit
            _collect(sub, sub_unit)

    _collect(sym_node, 0)
    return {"shapes": shapes, "pins": pins}


def parse_kicad_schematic(sch_path: Path) -> dict[str, Any]:
    """Parse a `.kicad_sch` file into world-space drawable symbols, wires, junctions, and labels."""
    root = parse_sexpr(sch_path.read_text(encoding="utf-8", errors="replace"))
    lib_symbols: dict[str, dict[str, Any]] = {}
    lib_root = find_child(root, "lib_symbols")
    if lib_root:
        for sym in find_children(lib_root, "symbol"):
            if len(sym) >= 2 and isinstance(sym[1], str):
                lib_symbols[sym[1]] = _parse_lib_symbol(sym)

    title_block = find_child(root, "title_block")
    title = get_scalar(title_block, "title", "") if title_block else ""

    symbols: list[dict[str, Any]] = []
    all_x: list[float] = []
    all_y: list[float] = []

    for sym in find_children(root, "symbol"):
        lib_id = get_scalar(sym, "lib_id", "") or ""
        sx, sy, sangle = get_at(sym)
        unit = int(get_float(get_scalar(sym, "unit", "1"), 1))
        mirror = get_scalar(sym, "mirror", None)
        props: dict[str, str] = {}
        prop_positions: dict[str, tuple[float, float]] = {}
        for pname, pval, pnode in iter_properties(sym):
            props[pname] = pval
            px, py, _ = get_at(pnode)
            prop_positions[pname] = (px, py)
        ref = props.get("Reference", "")
        val = props.get("Value", "")
        footprint = props.get("Footprint", "")
        is_power = ref.startswith("#") or lib_id.lower().startswith("power:")

        lib_def = lib_symbols.get(lib_id, {"shapes": [], "pins": []})
        t_shapes: list[dict[str, Any]] = []
        t_pins: list[dict[str, Any]] = []
        sym_xs: list[float] = [sx]
        sym_ys: list[float] = [sy]

        for sh in lib_def["shapes"]:
            if sh["unit"] not in (0, unit):
                continue
            if sh["kind"] == "rect":
                x0, y0 = sh["p0"]
                x1, y1 = sh["p1"]
                corners = [
                    _transform_sch_pt(x0, y0, sx, sy, sangle, mirror),
                    _transform_sch_pt(x1, y0, sx, sy, sangle, mirror),
                    _transform_sch_pt(x1, y1, sx, sy, sangle, mirror),
                    _transform_sch_pt(x0, y1, sx, sy, sangle, mirror),
                    _transform_sch_pt(x0, y0, sx, sy, sangle, mirror),
                ]
                t_shapes.append(
                    {
                        "kind": "polyline",
                        "pts": [[_round(a), _round(b)] for a, b in corners],
                        "fill": sh["fill"],
                    }
                )
                for a, b in corners:
                    sym_xs.append(a)
                    sym_ys.append(b)
            elif sh["kind"] == "polyline":
                pts = [_transform_sch_pt(a, b, sx, sy, sangle, mirror) for a, b in sh["pts"]]
                t_shapes.append(
                    {
                        "kind": "polyline",
                        "pts": [[_round(a), _round(b)] for a, b in pts],
                        "fill": sh["fill"],
                    }
                )
                for a, b in pts:
                    sym_xs.append(a)
                    sym_ys.append(b)
            elif sh["kind"] == "circle":
                cx, cy = _transform_sch_pt(sh["center"][0], sh["center"][1], sx, sy, sangle, mirror)
                r = sh["r"]
                t_shapes.append({"kind": "circle", "cx": _round(cx), "cy": _round(cy), "r": _round(r), "fill": sh["fill"]})
                sym_xs.extend([cx - r, cx + r])
                sym_ys.extend([cy - r, cy + r])

        for pin in lib_def["pins"]:
            if pin["unit"] not in (0, unit):
                continue
            p0 = _transform_sch_pt(pin["p0"][0], pin["p0"][1], sx, sy, sangle, mirror)
            p1 = _transform_sch_pt(pin["p1"][0], pin["p1"][1], sx, sy, sangle, mirror)
            t_pins.append(
                {
                    "x0": _round(p0[0]),
                    "y0": _round(p0[1]),
                    "x1": _round(p1[0]),
                    "y1": _round(p1[1]),
                    "name": pin["name"],
                    "number": pin["number"],
                }
            )
            sym_xs.extend([p0[0], p1[0]])
            sym_ys.extend([p0[1], p1[1]])

        bbox = [
            _round(min(sym_xs)),
            _round(min(sym_ys)),
            _round(max(sym_xs)),
            _round(max(sym_ys)),
        ]
        all_x.extend([bbox[0], bbox[2]])
        all_y.extend([bbox[1], bbox[3]])

        ref_pos = prop_positions.get("Reference", (sx, bbox[1] - 2.0))
        val_pos = prop_positions.get("Value", (sx, bbox[3] + 2.5))

        symbols.append(
            {
                "ref": ref,
                "value": val,
                "lib_id": lib_id,
                "footprint": footprint,
                "x": _round(sx),
                "y": _round(sy),
                "angle": _round(sangle),
                "is_power": is_power,
                "bbox": bbox,
                "ref_pos": [_round(ref_pos[0]), _round(ref_pos[1])],
                "val_pos": [_round(val_pos[0]), _round(val_pos[1])],
                "shapes": t_shapes,
                "pins": t_pins,
            }
        )

    symbols.sort(key=lambda s: (_ref_priority(s["ref"]), s["x"], s["y"]))

    wires: list[dict[str, Any]] = []
    for tag in ("wire", "bus"):
        for w in find_children(root, tag):
            pts = get_pts(w)
            if len(pts) >= 2:
                for i in range(len(pts) - 1):
                    x0, y0 = pts[i]
                    x1, y1 = pts[i + 1]
                    wires.append(
                        {
                            "kind": tag,
                            "x0": _round(x0),
                            "y0": _round(y0),
                            "x1": _round(x1),
                            "y1": _round(y1),
                            "length": _round(math.hypot(x1 - x0, y1 - y0)),
                        }
                    )
                    all_x.extend([x0, x1])
                    all_y.extend([y0, y1])

    # Sort wires left-to-right, top-to-bottom for smooth progressive drawing
    wires.sort(key=lambda w: (min(w["x0"], w["x1"]), min(w["y0"], w["y1"])))

    junctions: list[dict[str, Any]] = []
    for j in find_children(root, "junction"):
        jx, jy, _ = get_at(j)
        junctions.append({"x": _round(jx), "y": _round(jy)})
        all_x.append(jx)
        all_y.append(jy)

    labels: list[dict[str, Any]] = []
    for tag in ("label", "global_label", "hierarchical_label"):
        for lb in find_children(root, tag):
            if len(lb) >= 2 and isinstance(lb[1], str):
                lx, ly, la = get_at(lb)
                labels.append(
                    {
                        "kind": tag,
                        "text": lb[1],
                        "x": _round(lx),
                        "y": _round(ly),
                        "angle": _round(la),
                    }
                )
                all_x.append(lx)
                all_y.append(ly)

    if not all_x:
        bbox = [0.0, 0.0, 297.0, 210.0]
    else:
        pad = 8.0
        bbox = [
            _round(min(all_x) - pad),
            _round(min(all_y) - pad),
            _round(max(all_x) + pad),
            _round(max(all_y) + pad),
        ]

    return {
        "file": str(sch_path),
        "name": sch_path.stem,
        "title": title or sch_path.stem,
        "bbox": bbox,
        "component_count": sum(1 for s in symbols if not s["is_power"]),
        "wire_count": len(wires),
        "symbols": symbols,
        "wires": wires,
        "junctions": junctions,
        "labels": labels,
    }


def _find_3d_model_dirs(pcb_path: Path) -> list[Path]:
    dirs: list[Path] = [pcb_path.parent]
    for env_key in ("KICAD10_3DMODEL_DIR", "KICAD9_3DMODEL_DIR", "KICAD8_3DMODEL_DIR", "KICAD7_3DMODEL_DIR", "KICAD6_3DMODEL_DIR", "KISYS3DMOD"):
        val = os.environ.get(env_key)
        if val and Path(val).is_dir():
            dirs.append(Path(val))
    for candidate in (
        Path("/usr/share/kicad/3dmodels"),
        Path("/usr/local/share/kicad/3dmodels"),
        Path("/Applications/KiCad/KiCad.app/Contents/SharedSupport/3dmodels"),
    ):
        if candidate.is_dir() and candidate not in dirs:
            dirs.append(candidate)
    return dirs


def _resolve_model_exists(model_str: str, model_dirs: list[Path], pcb_dir: Path) -> bool:
    if not model_str:
        return False
    cleaned = re.sub(r"\$\{[^}]+\}[/\\]?", "", model_str).strip()
    raw_path = Path(model_str)
    if raw_path.is_file():
        return True
    for base in [pcb_dir, *model_dirs]:
        cand = base / cleaned
        if cand.is_file():
            return True
        # Check --subst-models (.wrl <-> .step / .stp)
        for ext in (".step", ".stp", ".STEP", ".wrl", ".WRL"):
            if cand.with_suffix(ext).is_file():
                return True
    return False


def _infer_package_hint(ref: str, fp_name: str, pad_count: int, has_tht: bool, bw: float, bh: float) -> str:
    s = f"{ref} {fp_name}".lower()
    if "mountinghole" in s or ref.upper().startswith(("MH", "H")):
        return "hole"
    if any(k in s for k in ("conn", "header", "jst", "terminalblock", "usb", "pinheader", "pinsocket", "molex", "picoblade")) or ref.upper().startswith(("J", "P")):
        return "connector"
    if "crystal" in s or "hc49" in s or ref.upper().startswith(("Y", "X")):
        return "crystal"
    if "inductor" in s or re.match(r"^L\d+$", ref.upper()):
        return "inductor"
    if "cp_elec" in s or "radial" in s or "electrolytic" in s:
        return "cap_elec"
    if "tantalum" in s:
        return "cap_tantalum"
    if any(k in s for k in ("qfp", "lqfp", "tqfp")):
        return "qfp"
    if any(k in s for k in ("qfn", "dfn", "wson", "vson")):
        return "qfn"
    if any(k in s for k in ("soic", "sop", "ssop", "tssop", "htsop", "msop", "hsop")):
        return "soic"
    if "sot" in s or "to-252" in s or "dpak" in s or "to-263" in s:
        return "sot"
    if any(k in s for k in ("diode", "sma", "smb", "smc", "sod", "do-")) or ref.upper().startswith("D"):
        return "diode"
    if ref.upper().startswith("C") and pad_count == 2 and not has_tht:
        return "mlcc"
    if ref.upper().startswith("R") and pad_count == 2 and not has_tht:
        return "resistor"
    if pad_count >= 16 and abs(bw - bh) < max(bw, bh) * 0.35:
        return "qfp"
    if pad_count >= 6:
        return "soic"
    return "chip"


def parse_kicad_pcb(pcb_path: Path) -> dict[str, Any]:
    """Parse a `.kicad_pcb` file into board outline, footprints, pads, tracks, vias, zones, and ratsnest."""
    root = parse_sexpr(pcb_path.read_text(encoding="utf-8", errors="replace"))
    model_dirs = _find_3d_model_dirs(pcb_path)

    general = find_child(root, "general")
    thickness = get_float(get_scalar(general, "thickness", "1.6"), 1.6) if general else 1.6

    nets: dict[int, str] = {}
    for net in find_children(root, "net"):
        if len(net) >= 3:
            nets[int(get_float(net[1]))] = str(net[2])

    # Board outline from Edge.Cuts
    edge_segments: list[list[list[float]]] = []
    edge_xs: list[float] = []
    edge_ys: list[float] = []

    for gl in find_children(root, "gr_line"):
        if get_scalar(gl, "layer") != "Edge.Cuts":
            continue
        p0, p1 = get_xy(gl, "start"), get_xy(gl, "end")
        if p0 and p1:
            edge_segments.append([[_round(p0[0]), _round(p0[1])], [_round(p1[0]), _round(p1[1])]])
            edge_xs.extend([p0[0], p1[0]])
            edge_ys.extend([p0[1], p1[1]])

    for ga in find_children(root, "gr_arc"):
        if get_scalar(ga, "layer") != "Edge.Cuts":
            continue
        p0, pm, p1 = get_xy(ga, "start"), get_xy(ga, "mid"), get_xy(ga, "end")
        if p0 and pm and p1:
            pts = _arc_points(p0, pm, p1, 10)
            edge_segments.append([[_round(x), _round(y)] for x, y in pts])
            for x, y in pts:
                edge_xs.append(x)
                edge_ys.append(y)

    for gr in find_children(root, "gr_rect"):
        if get_scalar(gr, "layer") != "Edge.Cuts":
            continue
        p0, p1 = get_xy(gr, "start"), get_xy(gr, "end")
        if p0 and p1:
            pts = [p0, (p1[0], p0[1]), p1, (p0[0], p1[1]), p0]
            edge_segments.append([[_round(x), _round(y)] for x, y in pts])
            edge_xs.extend([p0[0], p1[0]])
            edge_ys.extend([p0[1], p1[1]])

    for gp in find_children(root, "gr_poly"):
        if get_scalar(gp, "layer") != "Edge.Cuts":
            continue
        pts = get_pts(gp)
        if len(pts) >= 3:
            pts_closed = [*pts, pts[0]]
            edge_segments.append([[_round(x), _round(y)] for x, y in pts_closed])
            for x, y in pts:
                edge_xs.append(x)
                edge_ys.append(y)

    # Footprints
    footprints: list[dict[str, Any]] = []
    net_pads: dict[int, list[tuple[float, float]]] = defaultdict(list)
    missing_3d_models: list[dict[str, Any]] = []

    for fp in find_children(root, "footprint") + find_children(root, "module"):
        fp_lib = fp[1] if len(fp) >= 2 and isinstance(fp[1], str) else ""
        layer = get_scalar(fp, "layer", "F.Cu") or "F.Cu"
        fx, fy, fangle = get_at(fp)

        ref = ""
        val = ""
        for pname, pval, _ in iter_properties(fp):
            if pname == "Reference":
                ref = pval
            elif pname == "Value":
                val = pval
        if not ref or not val:
            for ft in find_children(fp, "fp_text"):
                if len(ft) >= 3 and isinstance(ft[1], str) and isinstance(ft[2], str):
                    if ft[1] == "reference" and not ref:
                        ref = ft[2]
                    elif ft[1] == "value" and not val:
                        val = ft[2]

        pads: list[dict[str, Any]] = []
        local_xs: list[float] = []
        local_ys: list[float] = []
        world_xs: list[float] = [fx]
        world_ys: list[float] = [fy]
        has_tht = False

        for pad in find_children(fp, "pad"):
            pnum = str(pad[1]) if len(pad) >= 2 else ""
            ptype = str(pad[2]) if len(pad) >= 3 else "smd"
            pshape = str(pad[3]) if len(pad) >= 4 else "rect"
            if ptype in ("thru_hole", "np_thru_hole"):
                has_tht = True
            plx, ply, pangle = get_at(pad)
            size = get_xy(pad, "size") or (1.0, 1.0)
            drill_node = find_child(pad, "drill")
            drill = 0.0
            if drill_node and len(drill_node) >= 2:
                if drill_node[1] == "oval" and len(drill_node) >= 3:
                    drill = get_float(drill_node[2])
                else:
                    drill = get_float(drill_node[1])
            net_node = find_child(pad, "net")
            net_id = int(get_float(net_node[1])) if (net_node and len(net_node) >= 2) else 0
            net_name = str(net_node[2]) if (net_node and len(net_node) >= 3) else nets.get(net_id, "")
            wx, wy = _transform_pcb_pt(plx, ply, fx, fy, fangle)
            if net_id > 0:
                net_pads[net_id].append((wx, wy))
            local_xs.extend([plx - size[0] / 2, plx + size[0] / 2])
            local_ys.extend([ply - size[1] / 2, ply + size[1] / 2])
            world_xs.extend([wx - size[0] / 2, wx + size[0] / 2])
            world_ys.extend([wy - size[1] / 2, wy + size[1] / 2])
            pads.append(
                {
                    "num": pnum,
                    "type": ptype,
                    "shape": pshape,
                    "x": _round(wx),
                    "y": _round(wy),
                    "lx": _round(plx),
                    "ly": _round(ply),
                    "w": _round(size[0]),
                    "h": _round(size[1]),
                    "angle": _round(pangle or fangle),
                    "drill": _round(drill),
                    "net_id": net_id,
                    "net_name": net_name,
                }
            )

        # Courtyard / silkscreen lines
        silk_lines: list[list[list[float]]] = []
        crtyd_xs: list[float] = []
        crtyd_ys: list[float] = []

        for tag in ("fp_line", "fp_rect"):
            for item in find_children(fp, tag):
                ilayer = get_scalar(item, "layer", "") or ""
                p0, p1 = get_xy(item, "start"), get_xy(item, "end")
                if not (p0 and p1):
                    continue
                if "CrtYd" in ilayer or "Fab" in ilayer:
                    crtyd_xs.extend([p0[0], p1[0]])
                    crtyd_ys.extend([p0[1], p1[1]])
                if "SilkS" in ilayer or "Fab" in ilayer:
                    if tag == "fp_rect":
                        corners = [p0, (p1[0], p0[1]), p1, (p0[0], p1[1]), p0]
                        wpts = [_transform_pcb_pt(a, b, fx, fy, fangle) for a, b in corners]
                    else:
                        wpts = [_transform_pcb_pt(p0[0], p0[1], fx, fy, fangle), _transform_pcb_pt(p1[0], p1[1], fx, fy, fangle)]
                    silk_lines.append([[_round(a), _round(b)] for a, b in wpts])
                    for a, b in wpts:
                        world_xs.append(a)
                        world_ys.append(b)

        for item in find_children(fp, "fp_circle"):
            ilayer = get_scalar(item, "layer", "") or ""
            c = get_xy(item, "center")
            e = get_xy(item, "end")
            if c and e and ("SilkS" in ilayer or "Fab" in ilayer):
                r = math.hypot(e[0] - c[0], e[1] - c[1])
                pts = [
                    _transform_pcb_pt(c[0] + r * math.cos(2 * math.pi * k / 16), c[1] + r * math.sin(2 * math.pi * k / 16), fx, fy, fangle)
                    for k in range(17)
                ]
                silk_lines.append([[_round(a), _round(b)] for a, b in pts])

        body_xs = crtyd_xs or local_xs or [-1.0, 1.0]
        body_ys = crtyd_ys or local_ys or [-1.0, 1.0]
        bw = max(0.6, max(body_xs) - min(body_xs))
        bh = max(0.6, max(body_ys) - min(body_ys))
        bcx = (min(body_xs) + max(body_xs)) / 2.0
        bcy = (min(body_ys) + max(body_ys)) / 2.0
        wcx, wcy = _transform_pcb_pt(bcx, bcy, fx, fy, fangle)

        models = [str(m[1]) for m in find_children(fp, "model") if len(m) >= 2 and isinstance(m[1], str)]
        has_model = any(_resolve_model_exists(m, model_dirs, pcb_path.parent) for m in models)
        pkg_hint = _infer_package_hint(ref, fp_lib, len(pads), has_tht, bw, bh)

        fp_entry = {
            "ref": ref or f"FP_{len(footprints) + 1}",
            "value": val,
            "footprint": fp_lib,
            "layer": layer,
            "x": _round(fx),
            "y": _round(fy),
            "cx": _round(wcx),
            "cy": _round(wcy),
            "angle": _round(fangle),
            "width": _round(bw),
            "height": _round(bh),
            "bbox": [_round(min(world_xs)), _round(min(world_ys)), _round(max(world_xs)), _round(max(world_ys))],
            "pads": pads,
            "silk": silk_lines,
            "models": models,
            "has_3d_model": has_model,
            "package_hint": pkg_hint,
        }
        footprints.append(fp_entry)
        if not has_model and pkg_hint != "hole":
            missing_3d_models.append(
                {
                    "ref": fp_entry["ref"],
                    "value": val,
                    "footprint": fp_lib,
                    "declared_models": models,
                    "package_hint": pkg_hint,
                    "x": fp_entry["cx"],
                    "y": fp_entry["cy"],
                    "angle": fp_entry["angle"],
                    "layer": layer,
                    "width": fp_entry["width"],
                    "height": fp_entry["height"],
                    "pad_count": len(pads),
                    "pads": pads,
                }
            )

    footprints.sort(key=lambda f: (_ref_priority(f["ref"]), f["x"], f["y"]))

    # Tracks (segments + arcs)
    tracks: list[dict[str, Any]] = []
    for seg in find_children(root, "segment"):
        p0, p1 = get_xy(seg, "start"), get_xy(seg, "end")
        if not (p0 and p1):
            continue
        width = get_float(get_scalar(seg, "width", "0.25"), 0.25)
        layer = get_scalar(seg, "layer", "F.Cu") or "F.Cu"
        net_id = int(get_float(get_scalar(seg, "net", "0"), 0))
        net_name = nets.get(net_id, "")
        tracks.append(
            {
                "kind": "segment",
                "x0": _round(p0[0]),
                "y0": _round(p0[1]),
                "x1": _round(p1[0]),
                "y1": _round(p1[1]),
                "width": _round(width),
                "layer": layer,
                "net_id": net_id,
                "net_name": net_name,
                "length": _round(math.hypot(p1[0] - p0[0], p1[1] - p0[1])),
            }
        )

    for arc in find_children(root, "arc"):
        p0, pm, p1 = get_xy(arc, "start"), get_xy(arc, "mid"), get_xy(arc, "end")
        if not (p0 and pm and p1):
            continue
        width = get_float(get_scalar(arc, "width", "0.25"), 0.25)
        layer = get_scalar(arc, "layer", "F.Cu") or "F.Cu"
        net_id = int(get_float(get_scalar(arc, "net", "0"), 0))
        net_name = nets.get(net_id, "")
        pts = _arc_points(p0, pm, p1, 8)
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            tracks.append(
                {
                    "kind": "arc",
                    "x0": _round(a[0]),
                    "y0": _round(a[1]),
                    "x1": _round(b[0]),
                    "y1": _round(b[1]),
                    "width": _round(width),
                    "layer": layer,
                    "net_id": net_id,
                    "net_name": net_name,
                    "length": _round(math.hypot(b[0] - a[0], b[1] - a[1])),
                }
            )

    tracks.sort(key=lambda t: (_net_priority(t["net_name"]), t["layer"], min(t["x0"], t["x1"]), min(t["y0"], t["y1"])))

    # Vias
    vias: list[dict[str, Any]] = []
    for via in find_children(root, "via"):
        vx, vy, _ = get_at(via)
        size = get_float(get_scalar(via, "size", "0.6"), 0.6)
        drill = get_float(get_scalar(via, "drill", "0.3"), 0.3)
        net_id = int(get_float(get_scalar(via, "net", "0"), 0))
        vias.append(
            {
                "x": _round(vx),
                "y": _round(vy),
                "size": _round(size),
                "drill": _round(drill),
                "net_id": net_id,
                "net_name": nets.get(net_id, ""),
            }
        )
    vias.sort(key=lambda v: (_net_priority(v["net_name"]), v["x"], v["y"]))

    # Copper zones
    zones: list[dict[str, Any]] = []
    for z in find_children(root, "zone"):
        net_id = int(get_float(get_scalar(z, "net", "0"), 0))
        net_name = get_scalar(z, "net_name", nets.get(net_id, "")) or ""
        layer = get_scalar(z, "layer", "F.Cu") or "F.Cu"
        polys: list[list[list[float]]] = []
        for fp_poly in find_children(z, "filled_polygon"):
            pts = get_pts(fp_poly)
            if len(pts) >= 3:
                polys.append([[_round(x), _round(y)] for x, y in pts])
        if not polys:
            poly = find_child(z, "polygon")
            if poly:
                pts = get_pts(poly)
                if len(pts) >= 3:
                    polys.append([[_round(x), _round(y)] for x, y in pts])
        if polys:
            zones.append({"net_id": net_id, "net_name": net_name, "layer": layer, "polygons": polys})

    # Compute clean Prim's MST ratsnest per net
    ratsnest: list[dict[str, Any]] = []
    for net_id, pts in net_pads.items():
        if len(pts) < 2:
            continue
        # Deduplicate coincident pads
        uniq = list(dict.fromkeys((_round(x, 2), _round(y, 2)) for x, y in pts))
        if len(uniq) < 2:
            continue
        net_name = nets.get(net_id, f"NET_{net_id}")
        in_tree = {0}
        remaining = set(range(1, len(uniq)))
        while remaining:
            best_pair = None
            best_dist = float("inf")
            for u in in_tree:
                ux, uy = uniq[u]
                for v in remaining:
                    vx, vy = uniq[v]
                    d = (ux - vx) ** 2 + (uy - vy) ** 2
                    if d < best_dist:
                        best_dist = d
                        best_pair = (u, v)
            if best_pair is None:
                break
            u, v = best_pair
            in_tree.add(v)
            remaining.remove(v)
            ratsnest.append(
                {
                    "net_id": net_id,
                    "net_name": net_name,
                    "x0": uniq[u][0],
                    "y0": uniq[u][1],
                    "x1": uniq[v][0],
                    "y1": uniq[v][1],
                }
            )

    if edge_xs and edge_ys:
        board_bbox = [_round(min(edge_xs)), _round(min(edge_ys)), _round(max(edge_xs)), _round(max(edge_ys))]
    elif footprints:
        board_bbox = [
            _round(min(f["bbox"][0] for f in footprints) - 3.0),
            _round(min(f["bbox"][1] for f in footprints) - 3.0),
            _round(max(f["bbox"][2] for f in footprints) + 3.0),
            _round(max(f["bbox"][3] for f in footprints) + 3.0),
        ]
    else:
        board_bbox = [0.0, 0.0, 100.0, 80.0]

    board_w = _round(board_bbox[2] - board_bbox[0], 2)
    board_h = _round(board_bbox[3] - board_bbox[1], 2)

    return {
        "file": str(pcb_path),
        "name": pcb_path.stem,
        "thickness_mm": thickness,
        "board_bbox": board_bbox,
        "board_size_mm": [board_w, board_h],
        "edge_cuts": edge_segments,
        "net_count": len([n for n in nets.values() if n]),
        "footprint_count": len(footprints),
        "track_count": len(tracks),
        "via_count": len(vias),
        "zone_count": len(zones),
        "footprints": footprints,
        "tracks": tracks,
        "vias": vias,
        "zones": zones,
        "ratsnest": ratsnest,
        "missing_3d_models": missing_3d_models,
    }


def _downsample_xy(xs: list[float], ys: list[float], max_points: int = 360) -> list[list[float]]:
    """Min-max envelope preserving downsampler so fast switching ripple stays visible."""
    n = len(xs)
    if n <= max_points:
        return [[_round(x, 6), _round(y, 6)] for x, y in zip(xs, ys)]
    buckets = max(1, max_points // 2)
    out: list[list[float]] = []
    step = n / buckets
    for b in range(buckets):
        i0 = int(b * step)
        i1 = min(n, int((b + 1) * step))
        if i0 >= i1:
            continue
        seg_y = ys[i0:i1]
        min_idx = i0 + min(range(len(seg_y)), key=seg_y.__getitem__)
        max_idx = i0 + max(range(len(seg_y)), key=seg_y.__getitem__)
        if min_idx <= max_idx:
            out.append([_round(xs[min_idx], 6), _round(ys[min_idx], 6)])
            if max_idx != min_idx:
                out.append([_round(xs[max_idx], 6), _round(ys[max_idx], 6)])
        else:
            out.append([_round(xs[max_idx], 6), _round(ys[max_idx], 6)])
            out.append([_round(xs[min_idx], 6), _round(ys[min_idx], 6)])
    return out


def _parse_wrdata_labels(dat_path: Path) -> list[str]:
    """Try to find column labels from a sibling `.cir` `wrdata` directive."""
    for cir in dat_path.parent.glob("*.cir"):
        txt = cir.read_text(encoding="utf-8", errors="replace")
        for line in txt.splitlines():
            if "wrdata" in line.lower() and dat_path.name in line:
                after = line.split(dat_path.name, 1)[1].strip()
                tokens = after.split()
                if tokens:
                    return tokens
    return []


def parse_waveform_file(path: Path) -> dict[str, Any] | None:
    """Parse a CSV, TSV, JSON, or ngspice `.dat` waveform into plottable series."""
    suffix = path.suffix.lower()
    if suffix == ".json":
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        if isinstance(data, dict) and isinstance(data.get("series"), list):
            return data
        return None

    if suffix == ".dat":
        # ngspice wrdata outputs alternating (x, y) pairs per signal
        rows: list[list[float]] = []
        with path.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                s = line.strip()
                if not s or s.startswith(("#", "*")):
                    continue
                parts = s.split()
                try:
                    nums = [float(p) for p in parts]
                except ValueError:
                    continue
                if len(nums) >= 2:
                    rows.append(nums)
        if len(rows) < 5:
            return None
        ncols = min(len(r) for r in rows)
        if ncols < 2:
            return None
        labels = _parse_wrdata_labels(path)
        series: list[dict[str, Any]] = []
        # Detect if paired columns (x, y1, x, y2, ...)
        paired = ncols >= 4 and ncols % 2 == 0 and all(abs(rows[i][0] - rows[i][2]) < 1e-12 for i in range(min(10, len(rows))))
        if paired:
            xs = [r[0] for r in rows]
            num_sig = ncols // 2
            for s_idx in range(min(num_sig, 4)):
                ys = [r[2 * s_idx + 1] for r in rows]
                name = labels[s_idx] if s_idx < len(labels) else f"Signal {s_idx + 1}"
                series.append(
                    {
                        "name": name,
                        "points": _downsample_xy(xs, ys),
                        "min": _round(min(ys), 4),
                        "max": _round(max(ys), 4),
                        "final": _round(ys[-1], 4),
                    }
                )
        else:
            xs = [r[0] for r in rows]
            for c in range(1, min(ncols, 5)):
                ys = [r[c] for r in rows]
                name = labels[c - 1] if (c - 1) < len(labels) else f"Trace {c}"
                series.append(
                    {
                        "name": name,
                        "points": _downsample_xy(xs, ys),
                        "min": _round(min(ys), 4),
                        "max": _round(max(ys), 4),
                        "final": _round(ys[-1], 4),
                    }
                )
        # Auto-scale X axis if time in seconds
        x_max = max(r[0] for r in rows)
        x_label = "Time (s)"
        x_scale = 1.0
        if 0 < x_max < 1e-3:
            x_label = "Time (µs)"
            x_scale = 1e6
        elif 0 < x_max < 1.0:
            x_label = "Time (ms)"
            x_scale = 1e3
        if x_scale != 1.0:
            for s in series:
                s["points"] = [[_round(pt[0] * x_scale, 4), pt[1]] for pt in s["points"]]
        stem_clean = path.stem.replace("_", " ").strip().title()
        parent_clean = path.parent.name.replace("_", " ").strip().title()
        if "waveform" in stem_clean.lower() and parent_clean and parent_clean.lower() not in ("verification", "simulation"):
            plot_title = f"{parent_clean} {stem_clean}"
        elif "waveform" in stem_clean.lower():
            plot_title = stem_clean
        else:
            plot_title = f"{stem_clean} Waveform"
        return {
            "kind": "series",
            "title": plot_title,
            "source": str(path),
            "x_label": x_label,
            "y_label": "Amplitude (V / A)",
            "series": series,
        }

    if suffix in (".csv", ".tsv"):
        delim = "\t" if suffix == ".tsv" else ","
        with path.open("r", encoding="utf-8", errors="replace", newline="") as f:
            reader = list(csv.reader(f, delimiter=delim))
        if len(reader) < 6:
            return None
        header = [h.strip() for h in reader[0]]
        # Verify numeric data rows (skip BOM / tables that aren't plots)
        numeric_rows: list[list[float]] = []
        for row in reader[1:]:
            if len(row) < 2:
                continue
            try:
                nums = [float(cell.strip()) for cell in row[: min(len(row), 6)]]
            except ValueError:
                continue
            numeric_rows.append(nums)
        if len(numeric_rows) < 5:
            return None
        xs = [r[0] for r in numeric_rows]
        ncols = min(len(r) for r in numeric_rows)
        series = []
        for c in range(1, min(ncols, 5)):
            ys = [r[c] for r in numeric_rows]
            name = header[c] if c < len(header) and header[c] else f"Series {c}"
            series.append(
                {
                    "name": name,
                    "points": _downsample_xy(xs, ys),
                    "min": _round(min(ys), 4),
                    "max": _round(max(ys), 4),
                    "final": _round(ys[-1], 4),
                }
            )
        return {
            "kind": "series",
            "title": path.stem.replace("_", " ").title(),
            "source": str(path),
            "x_label": header[0] if header else "X",
            "y_label": "Value",
            "series": series,
        }
    return None


def _run_kicad_cli(args: list[str], timeout: int = 120, extra_env: dict[str, str] | None = None) -> tuple[bool, str]:
    cli = shutil.which("kicad-cli")
    if not cli:
        return (False, "kicad-cli not found on PATH")
    env = dict(os.environ)
    if extra_env:
        env.update(extra_env)
    res = subprocess.run([cli, *args], env=env, capture_output=True, text=True, timeout=timeout, check=False)
    output = (res.stdout + "\n" + res.stderr).strip()
    return (res.returncode == 0, output)


def export_kicad_assets(
    pcb_path: Path | None,
    sch_path: Path | None,
    assets_dir: Path,
    *,
    render_stills: bool = True,
    render_quality: str = "high",
) -> dict[str, Any]:
    """Run external `kicad-cli` commands to produce GLB, ray-traced hero stills, and SVG."""
    assets_dir.mkdir(parents=True, exist_ok=True)
    out: dict[str, Any] = {
        "kicad_cli_version": None,
        "glb": None,
        "hero_render_png": None,
        "top_render_png": None,
        "schematic_svg": None,
        "warnings": [],
    }
    ok_ver, ver_out = _run_kicad_cli(["--version"], timeout=15)
    if ok_ver:
        out["kicad_cli_version"] = ver_out.splitlines()[0].strip()
    else:
        out["warnings"].append(f"kicad-cli unavailable: {ver_out}")
        return out

    if pcb_path and pcb_path.is_file():
        model_dirs = _find_3d_model_dirs(pcb_path)
        sys_3d_dir = next((str(d) for d in model_dirs if d != pcb_path.parent and d.is_dir()), None)
        define_vars: list[str] = []
        kicad_env: dict[str, str] = {"KIPRJMOD": str(pcb_path.parent.resolve())}
        # KiCad 10 only expands its own KICAD10_3DMODEL_DIR variable; normalize older KiCad 6-9 vars
        # in a scratch copy so stock 3D STEP/WRL models resolve natively during GLB/render export.
        export_pcb = pcb_path
        if sys_3d_dir:
            raw_pcb = pcb_path.read_text(encoding="utf-8", errors="replace")

            def _rewrite_model_ref(match: re.Match[str]) -> str:
                rel = match.group(1)
                base = Path(sys_3d_dir)
                cand = base / rel
                if cand.is_file():
                    return f'"{cand}"'
                for ext in (".step", ".stp", ".STEP", ".wrl", ".WRL"):
                    alt = cand.with_suffix(ext)
                    if alt.is_file():
                        return f'"{alt}"'
                return match.group(0)

            normalized_pcb = re.sub(
                r'"\$\{(?:KICAD\d+_3DMODEL_DIR|KISYS3DMOD)\}/([^"]+)"',
                _rewrite_model_ref,
                raw_pcb,
            )
            if normalized_pcb != raw_pcb:
                export_pcb = assets_dir / f".normalized_{pcb_path.name}"
                export_pcb.write_text(normalized_pcb, encoding="utf-8")
            for var_name in (
                "KICAD6_3DMODEL_DIR",
                "KICAD7_3DMODEL_DIR",
                "KICAD8_3DMODEL_DIR",
                "KICAD9_3DMODEL_DIR",
                "KICAD10_3DMODEL_DIR",
                "KISYS3DMOD",
            ):
                define_vars.extend(["-D", f"{var_name}={sys_3d_dir}"])
                kicad_env[var_name] = sys_3d_dir

        glb_path = assets_dir / "board.glb"
        ok_glb, glb_log = _run_kicad_cli(
            [
                "pcb",
                "export",
                "glb",
                str(export_pcb),
                "-o",
                str(glb_path),
                *define_vars,
                "--force",
                "--subst-models",
                "--include-tracks",
                "--include-pads",
                "--include-zones",
                "--include-silkscreen",
                "--include-soldermask",
            ],
            timeout=120,
            extra_env=kicad_env,
        )
        if ok_glb and glb_path.is_file():
            out["glb"] = str(glb_path)
            for line in glb_log.splitlines():
                if "Could not add 3D model" in line or "File not found" in line:
                    out["warnings"].append(line.strip())
        else:
            out["warnings"].append(f"GLB export failed: {glb_log[-500:]}")

        if render_stills:
            hero_png = assets_dir / "hero_render.png"
            ok_hero, hero_log = _run_kicad_cli(
                [
                    "pcb",
                    "render",
                    str(export_pcb),
                    "-o",
                    str(hero_png),
                    *define_vars,
                    "--width",
                    "1920",
                    "--height",
                    "1080",
                    "--quality",
                    render_quality,
                    "--floor",
                    "--perspective",
                    "--rotate",
                    "-48,0,34",
                    "--zoom",
                    "1.05",
                    "--light-top",
                    "0.92",
                    "--light-side",
                    "0.68",
                    "--light-camera",
                    "0.38",
                    "--light-side-elevation",
                    "55",
                    "--background",
                    "transparent",
                ],
                timeout=180,
                extra_env=kicad_env,
            )
            if ok_hero and hero_png.is_file():
                out["hero_render_png"] = str(hero_png)
            else:
                out["warnings"].append(f"Hero ray-trace render failed: {hero_log[-400:]}")
        if export_pcb != pcb_path and export_pcb.exists():
            try:
                export_pcb.unlink()
            except OSError:
                pass

    if sch_path and sch_path.is_file():
        svg_dir = assets_dir / "sch_svg"
        svg_dir.mkdir(parents=True, exist_ok=True)
        ok_svg, svg_log = _run_kicad_cli(["sch", "export", "svg", str(sch_path), "-o", str(svg_dir)], timeout=60)
        if ok_svg:
            svgs = sorted(svg_dir.glob("*.svg"))
            if svgs:
                out["schematic_svg"] = str(svgs[0])
        else:
            out["warnings"].append(f"Schematic SVG export failed: {svg_log[-300:]}")

    return out


def discover_project_files(
    project_dir: Path,
    *,
    schematic: Path | None = None,
    pcb: Path | None = None,
    plots: list[Path] | None = None,
) -> dict[str, Any]:
    """Scan a project directory for KiCad schematics, PCBs, and simulation/plot outputs."""
    ignore_parts = {"node_modules", ".venv", ".git", "compatibility", "ngspice_build", "vendor", "video_build"}

    def _keep(p: Path) -> bool:
        return not any(part in ignore_parts for part in p.parts)

    sch_candidates: list[Path] = []
    if schematic:
        sch_candidates = [schematic]
    elif project_dir.is_dir():
        sch_candidates = [p for p in project_dir.rglob("*.kicad_sch") if _keep(p)]
        # Prefer the schematic sheet with the most symbols/bytes (hierarchical wrappers are tiny)
        sch_candidates.sort(key=lambda p: p.stat().st_size, reverse=True)

    pcb_candidates: list[Path] = []
    if pcb:
        pcb_candidates = [pcb]
    elif project_dir.is_dir():
        pcb_candidates = [p for p in project_dir.rglob("*.kicad_pcb") if _keep(p)]
        # Prefer routed boards over placed-only boards, then largest
        def _pcb_rank(p: Path) -> tuple[int, int]:
            name = p.name.lower()
            routed_hint = 2 if "rout" in name else (1 if "final" in name else 0)
            return (routed_hint, p.stat().st_size)

        pcb_candidates.sort(key=_pcb_rank, reverse=True)

    plot_files: list[Path] = []
    if plots:
        plot_files = list(plots)
    elif project_dir.is_dir():
        for ext in ("*.dat", "*.csv", "*.tsv"):
            for p in project_dir.rglob(ext):
                if not _keep(p):
                    continue
                low = p.name.lower()
                if any(skip in low for skip in ("bom", "components", "footprints", "nets", "net_nodes", "constraints", "mapping", "traceability")):
                    continue
                plot_files.append(p)
        plot_files.sort(key=lambda p: p.stat().st_size, reverse=True)

    plot_images: list[Path] = []
    if project_dir.is_dir() and not plots:
        for p in project_dir.rglob("*.png"):
            if not _keep(p):
                continue
            low = p.name.lower()
            if any(k in low for k in ("plot", "wave", "sim", "transient", "bode", "ripple", "startup", "thermal", "chart")):
                plot_images.append(p)
        plot_images.sort(key=lambda p: p.stat().st_size, reverse=True)

    return {
        "schematic": sch_candidates[0] if sch_candidates else None,
        "all_schematics": [str(p) for p in sch_candidates[:8]],
        "pcb": pcb_candidates[0] if pcb_candidates else None,
        "all_pcbs": [str(p) for p in pcb_candidates[:8]],
        "plot_data": plot_files[:6],
        "plot_images": plot_images[:6],
    }


def build_default_storyboard(
    manifest: dict[str, Any],
    *,
    objective: str | None = None,
    title: str | None = None,
    subtitle: str | None = None,
    specs: list[str] | None = None,
    scene_order: list[str] | None = None,
    target_duration_s: float | None = None,
) -> dict[str, Any]:
    """Generate an adaptive storyboard containing only scenes backed by real artifacts."""
    proj_name = title or manifest.get("project_name", "Hardware Design")
    sch = manifest.get("schematic")
    pcb = manifest.get("pcb")
    plots = manifest.get("plots") or []

    auto_specs: list[str] = list(specs or [])
    if not auto_specs:
        if sch:
            auto_specs.append(f"{sch['component_count']} Components")
        if pcb:
            bw, bh = pcb["board_size_mm"]
            auto_specs.append(f"{bw:.1f} × {bh:.1f} mm PCB")
            if pcb["net_count"]:
                auto_specs.append(f"{pcb['net_count']} Nets")
            if pcb["track_count"]:
                auto_specs.append(f"{pcb['track_count']} Routed Segments")
        if plots:
            auto_specs.append(f"{len(plots)} Verification Plot{'s' if len(plots) != 1 else ''}")

    resolved_objective = objective or f"End-to-end schematic capture, verification, and 3D PCB realization for {proj_name}."

    available: dict[str, dict[str, Any]] = {}

    available["intro"] = {
        "id": "intro",
        "type": "intro",
        "duration_s": 5.0,
        "badge": "OBJECTIVE",
        "headline": proj_name,
        "subtitle": subtitle or "Automated Electronics Design Walkthrough",
        "objective": resolved_objective,
        "specs": auto_specs[:5],
        "narration": f"Welcome to the engineering walkthrough for {proj_name}. Our goal here is straightforward: {resolved_objective}",
        "caption": resolved_objective,
    }

    if sch and sch.get("symbols"):
        key_refs = ", ".join(s["ref"] for s in sch["symbols"] if not s["is_power"])[:60]
        available["schematic"] = {
            "id": "schematic",
            "type": "schematic",
            "duration_s": 10.0,
            "badge": "SCHEMATIC CAPTURE",
            "headline": f"Circuit Schematic — {sch['component_count']} Symbols & {sch['wire_count']} Nets",
            "explanation": (
                f"Symbols are placed by functional priority ({key_refs}), then electrical wires "
                "and net labels connect every pin into a verified circuit blueprint."
            ),
            "narration": (
                f"We begin at the schematic level, placing each of the {sch['component_count']} circuit symbols "
                f"by functional role before drawing the {sch['wire_count']} electrical connections and net labels "
                "that define how power and signals flow through the design."
            ),
            "caption": "Placing circuit symbols sequentially and wiring electrical connections.",
        }

    if plots:
        first_plot = plots[0]
        plot_title = first_plot.get("title", "Simulation Verification")
        available["plots"] = {
            "id": "plots",
            "type": "plots",
            "duration_s": 8.0,
            "badge": "SIMULATION & PLOTS",
            "headline": plot_title,
            "explanation": (
                "Circuit behavior is verified through simulation waveforms before committing to copper, "
                "confirming regulation, transients, and operating margins."
            ),
            "narration": (
                f"Before committing anything to copper, electrical simulation plots verify {plot_title.lower()}, "
                "allowing us to inspect transient behavior, steady-state regulation, and operating margins."
            ),
            "caption": f"Analyzing {plot_title} against target electrical specifications.",
        }

    if pcb and pcb.get("footprints"):
        bw, bh = pcb["board_size_mm"]
        available["placement"] = {
            "id": "placement",
            "type": "placement",
            "duration_s": 9.0,
            "badge": "PCB FOOTPRINT PLACEMENT",
            "headline": f"Physical Floorplan — {pcb['footprint_count']} Footprints on {bw:.1f} × {bh:.1f} mm",
            "explanation": (
                "Physical component footprints drop onto the board outline one by one—starting with "
                "primary ICs and power stages—while live ratsnest lines visualize every required connection."
            ),
            "narration": (
                f"Moving onto the {bw:.0f} by {bh:.0f} millimeter board outline, we place all {pcb['footprint_count']} "
                "physical footprints one by one—positioning primary ICs and power stages first while ratsnest lines "
                "map out every electrical connection."
            ),
            "caption": "Placing physical footprints onto the PCB floorplan by functional priority.",
        }

    if pcb and pcb.get("tracks"):
        available["routing"] = {
            "id": "routing",
            "type": "routing",
            "duration_s": 10.0,
            "badge": "COPPER ROUTING",
            "headline": f"Trace Routing — {pcb['track_count']} Segments & {pcb['via_count']} Vias",
            "explanation": (
                "Copper traces route net by net across top and bottom layers—prioritizing high-current "
                "power rails, ground return paths, critical control loops, and signal nets."
            ),
            "narration": (
                f"With the floorplan locked in, copper traces route net by net across {pcb['track_count']} segments "
                f"and {pcb['via_count']} vias—prioritizing wide power paths and critical control loops before "
                "completing the remaining signal routes."
            ),
            "caption": "Routing copper tracks and vias net-by-net across board layers.",
        }

    if pcb:
        available["pcb_3d"] = {
            "id": "pcb_3d",
            "type": "pcb_3d",
            "duration_s": 12.0,
            "badge": "3D BOARD SHOWCASE",
            "headline": f"3D Physical Realization — {proj_name}",
            "explanation": (
                "All 3D components assemble onto the glossy soldermask and ENIG-plated copper board, "
                "revealing the finished production-ready PCB from every angle."
            ),
            "narration": (
                "Finally, we bring the board into full studio 3D as every component settles onto its pads—revealing "
                "the glossy soldermask, routed copper traces, gold-plated pads, and complete physical assembly."
            ),
            "caption": "3D component assembly and cinematic board inspection.",
            "use_hero_raytrace": bool(manifest.get("assets", {}).get("hero_render_png")),
        }

    default_order = ["intro", "schematic", "plots", "placement", "routing", "pcb_3d"]
    requested_order = scene_order or default_order
    scenes = [available[key] for key in requested_order if key in available]

    if target_duration_s and target_duration_s > 0 and scenes:
        raw_total = sum(float(s.get("duration_s", 5.0)) for s in scenes)
        if raw_total > 0:
            scale = float(target_duration_s) / raw_total
            for s in scenes:
                s["duration_s"] = round(max(2.0, float(s.get("duration_s", 5.0)) * scale), 2)

    return {
        "version": "1.0",
        "width": 1920,
        "height": 1080,
        "fps": 30,
        "theme": "cobalt-blueprint",
        "project_name": proj_name,
        "objective": resolved_objective,
        "scenes": scenes,
    }


def extract_project(
    project_dir: Path,
    out_dir: Path,
    *,
    schematic: Path | None = None,
    pcb: Path | None = None,
    plots: list[Path] | None = None,
    title: str | None = None,
    subtitle: str | None = None,
    objective: str | None = None,
    specs: list[str] | None = None,
    scene_order: list[str] | None = None,
    target_duration_s: float | None = None,
    render_stills: bool = True,
    render_quality: str = "high",
) -> tuple[Path, Path]:
    """Run full extraction and write `manifest.json` and `storyboard.json` into `out_dir`."""
    out_dir.mkdir(parents=True, exist_ok=True)
    discovered = discover_project_files(project_dir, schematic=schematic, pcb=pcb, plots=plots)

    sch_path: Path | None = discovered["schematic"]
    pcb_path: Path | None = discovered["pcb"]

    sch_data = parse_kicad_schematic(sch_path) if sch_path and sch_path.is_file() else None
    pcb_data = parse_kicad_pcb(pcb_path) if pcb_path and pcb_path.is_file() else None

    parsed_plots: list[dict[str, Any]] = []
    for pfile in discovered["plot_data"]:
        parsed = parse_waveform_file(pfile)
        if parsed:
            parsed_plots.append(parsed)
    for img in discovered["plot_images"]:
        if len(parsed_plots) < 3:
            dst = out_dir / "assets" / img.name
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(img, dst)
            parsed_plots.append(
                {
                    "kind": "image",
                    "title": img.stem.replace("_", " ").title(),
                    "source": str(dst),
                }
            )

    assets = export_kicad_assets(
        pcb_path,
        sch_path,
        out_dir / "assets",
        render_stills=render_stills,
        render_quality=render_quality,
    )

    project_name = title or (pcb_path.stem if pcb_path else (sch_path.stem if sch_path else project_dir.name))
    project_name = project_name.replace("_placed", "").replace("_routed", "").replace("_", " ").strip()

    manifest = {
        "version": "1.0",
        "project_dir": str(project_dir.resolve()),
        "project_name": project_name,
        "discovered": {
            "schematic": str(sch_path) if sch_path else None,
            "pcb": str(pcb_path) if pcb_path else None,
            "all_schematics": discovered["all_schematics"],
            "all_pcbs": discovered["all_pcbs"],
        },
        "schematic": sch_data,
        "pcb": pcb_data,
        "plots": parsed_plots,
        "assets": assets,
    }

    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    storyboard = build_default_storyboard(
        manifest,
        objective=objective,
        title=title,
        subtitle=subtitle,
        specs=specs,
        scene_order=scene_order,
        target_duration_s=target_duration_s,
    )
    storyboard_path = out_dir / "storyboard.json"
    storyboard_path.write_text(json.dumps(storyboard, indent=2) + "\n", encoding="utf-8")
    return (manifest_path, storyboard_path)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract KiCad & EDA project artifacts for video rendering.")
    parser.add_argument("--project-dir", required=True, help="Directory containing KiCad/simulation outputs.")
    parser.add_argument("--out-dir", required=True, help="Output directory for manifest.json, storyboard.json, and assets.")
    parser.add_argument("--schematic", help="Optional explicit .kicad_sch path.")
    parser.add_argument("--pcb", help="Optional explicit .kicad_pcb path.")
    parser.add_argument("--plot", action="append", default=[], help="Optional explicit plot CSV/DAT/JSON/PNG path (repeatable).")
    parser.add_argument("--title", help="Project title for opening card.")
    parser.add_argument("--subtitle", help="Subtitle for opening card.")
    parser.add_argument("--objective", help="User's objective text for opening card.")
    parser.add_argument("--spec", action="append", default=[], help="Key specification badge (repeatable).")
    parser.add_argument("--scene-order", help="Comma-separated scene order (e.g. intro,schematic,plots,placement,routing,pcb_3d).")
    parser.add_argument("--target-duration", type=float, help="Optional target total video duration in seconds (scales scenes proportionally).")
    parser.add_argument("--no-raytrace", action="store_true", help="Skip kicad-cli pcb render ray-traced hero still.")
    parser.add_argument("--render-quality", choices=("basic", "high"), default="high")
    args = parser.parse_args(argv)

    scene_order = [s.strip() for s in args.scene_order.split(",") if s.strip()] if args.scene_order else None
    manifest_path, storyboard_path = extract_project(
        Path(args.project_dir).expanduser().resolve(),
        Path(args.out_dir).expanduser().resolve(),
        schematic=Path(args.schematic).expanduser().resolve() if args.schematic else None,
        pcb=Path(args.pcb).expanduser().resolve() if args.pcb else None,
        plots=[Path(p).expanduser().resolve() for p in args.plot] if args.plot else None,
        title=args.title,
        subtitle=args.subtitle,
        objective=args.objective,
        specs=args.spec or None,
        scene_order=scene_order,
        target_duration_s=args.target_duration,
        render_stills=not args.no_raytrace,
        render_quality=args.render_quality,
    )
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    storyboard = json.loads(storyboard_path.read_text(encoding="utf-8"))
    summary = {
        "manifest": str(manifest_path),
        "storyboard": str(storyboard_path),
        "scenes": [s["id"] for s in storyboard["scenes"]],
        "has_schematic": bool(manifest["schematic"]),
        "has_pcb": bool(manifest["pcb"]),
        "has_tracks": bool(manifest["pcb"] and manifest["pcb"]["track_count"] > 0),
        "plot_count": len(manifest["plots"]),
        "glb": manifest["assets"].get("glb"),
        "hero_render_png": manifest["assets"].get("hero_render_png"),
        "missing_3d_model_refs": [m["ref"] for m in (manifest["pcb"] or {}).get("missing_3d_models", [])],
        "warnings": manifest["assets"].get("warnings", []),
    }
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
