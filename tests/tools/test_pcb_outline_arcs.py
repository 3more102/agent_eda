"""Regression coverage for arc bounds used by PCB placement preprocessing."""

import json
from pathlib import Path
import subprocess
import sys

import pytest

from tools.pcb_workflow.placement_preprocessor.board_reader import extract_board


def _arc(start, mid, end, layer, tag="gr_arc"):
    return (f'({tag} (start {start[0]} {start[1]}) (mid {mid[0]} {mid[1]}) '
            f'(end {end[0]} {end[1]}) (layer "{layer}"))')


@pytest.mark.parametrize(("points", "bounds"), [
    (((3, 4), (-3, 4), (-4, -3)), (-5, -3, 3, 5)),
    (((-4, -3), (-3, 4), (3, 4)), (-5, -3, 3, 5)),
    (((3, 4), (-4, -3), (4, 3)), (-5, -5, 5, 5)),
    (((4, 3), (-4, -3), (3, 4)), (-5, -5, 5, 5)),
    (((12, 5), (5, 12), (0, 13)), (0, 5, 12, 13)),
    (((0, 0), (5, 5), (10, 10)), (0, 0, 10, 10)),
])
def test_edge_bounds_cover_only_the_actual_sweep(tmp_path, points, bounds):
    board = tmp_path/"test.kicad_pcb"
    board.write_text(f"(kicad_pcb {_arc(*points, 'Edge.Cuts')})", encoding="utf-8")
    metadata = extract_board(board)["board"]
    assert tuple(metadata["source_bounds"].values()) == pytest.approx(bounds, abs=1e-6)


@pytest.mark.parametrize("library_geometry", [False, True])
def test_preprocessor_cli_keeps_mechanical_and_footprint_frames_aligned(tmp_path, library_geometry):
    netlist = tmp_path/"test.net"
    netlist.write_text('(export (version "E") (components (comp (ref R1) (value R) '
                       '(footprint "Example:Arc"))))', encoding="utf-8")
    board = tmp_path/"test.kicad_pcb"
    points = ((3, 4), (-3, 4), (-4, -3))
    board.write_text(
        f'(kicad_pcb {_arc(*points, "Edge.Cuts")} '
        '(gr_line (start -4 -3) (end 3 4) (layer "Edge.Cuts")) '
        f'(footprint "Example:Arc" (at 0 0) (property "Reference" "R1") '
        f'{_arc(*points, "F.CrtYd", "fp_arc")} '
        '(pad "" np_thru_hole circle (at 0 0) (size 1 1) '
        '(drill 1) (layers "*.Cu" "*.Mask"))))', encoding="utf-8")
    out, footprints = tmp_path/"out", tmp_path/"footprints"
    footprints.mkdir()
    if library_geometry:
        library = footprints / "Example.pretty"
        library.mkdir()
        (library / "Arc.kicad_mod").write_text(
            f'(footprint "Arc" {_arc(*points, "F.CrtYd", "fp_arc")})', encoding="utf-8")
    root = Path(__file__).resolve().parents[2]
    subprocess.run([sys.executable, "-m", "tools.pcb_workflow.placement_preprocessor",
                    str(netlist), "--board", str(board), "--out-dir", str(out),
                    "--footprints-dir", str(footprints)],
                   cwd=root, check=True, capture_output=True, text=True)
    model = json.loads((out/"test_board.json").read_text())
    fpt = json.loads((out/"test_footprints.json").read_text())["R1"]
    hole, = json.loads((out/"test_mechanical.json").read_text())["holes"]
    assert (model["width"], model["height"]) == (8, 8)
    assert model["source_origin"] == {"x": -5, "y": 5}
    assert (hole["x"], hole["y"]) == (5, 5)
    assert fpt["geometry_source"] == ("kicad_library" if library_geometry else "board_embedded_geometry")
    assert (fpt["width"], fpt["height"]) == (8, 8)
    assert fpt["geometry"]["origin_to_center"] == {"x": -1, "y": -1}


def test_line_rect_and_circle_controls(tmp_path):
    board = tmp_path / "controls.kicad_pcb"
    board.write_text(
        '(kicad_pcb (gr_rect (start 3 4) (end 9 10) (layer "Edge.Cuts"))'
        ' (gr_circle (center 5 5) (end 5 3) (layer "Edge.Cuts"))'
        ' (gr_line (start 0 8) (end 3 8) (layer "Edge.Cuts"))'
        ' (gr_arc (start 45 45) (mid 49 49) (end 45 53) (layer "F.SilkS")))'
    )
    assert extract_board(board)["board"]["source_bounds"] == {
        "min_x": 0, "min_y": 3, "max_x": 9, "max_y": 10,
    }
