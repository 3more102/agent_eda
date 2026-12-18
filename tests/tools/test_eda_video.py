"""Unit and integration tests for Agent-EDA code-to-video pipeline."""

from __future__ import annotations

import json
from pathlib import Path

from tools.agent_eda_plugins.eda_video.tools import SCHEMA, handle
from tools.eda_video.extract_project import (
    build_default_storyboard,
    extract_project,
    parse_kicad_pcb,
    parse_kicad_schematic,
    parse_waveform_file,
)
from tools.eda_video import narrate as narrate_mod
from tools.eda_video.narrate import DEFAULT_EDGE_VOICE, DEFAULT_EXPLANATORY_RATE, generate_narration
from tools.eda_video.sexpr import find_child, get_scalar, parse_sexpr


SAMPLE_SCH = """(kicad_sch
  (version 20250114)
  (title_block (title "Buck Stage"))
  (lib_symbols
    (symbol "Device:R"
      (symbol "R_0_1"
        (rectangle (start -1.016 -2.54) (end 1.016 2.54) (fill (type none)))
      )
      (symbol "R_1_1"
        (pin passive line (at 0 3.81 270) (length 1.27) (name "~") (number "1"))
        (pin passive line (at 0 -3.81 90) (length 1.27) (name "~") (number "2"))
      )
    )
  )
  (symbol (lib_id "Device:R") (at 100 80 0) (unit 1)
    (property "Reference" "R1" (at 102 78 0))
    (property "Value" "10k" (at 102 82 0))
  )
  (wire (pts (xy 100 76.19) (xy 100 60)))
  (junction (at 100 60))
  (label "VOUT" (at 100 60 0))
)
"""

SAMPLE_PCB = """(kicad_pcb (version 20240108)
  (general (thickness 1.6))
  (net 0 "")
  (net 1 "+5V")
  (net 2 "GND")
  (gr_rect (start 0 0) (end 40 30) (layer "Edge.Cuts"))
  (footprint "Resistor_SMD:R_0805_2012Metric" (layer "F.Cu") (at 15 15 0)
    (property "Reference" "R1" (at 0 -2 0))
    (property "Value" "10k" (at 0 2 0))
    (pad "1" smd roundrect (at -1 0) (size 1.2 1.3) (layers "F.Cu") (net 1 "+5V"))
    (pad "2" smd roundrect (at 1 0) (size 1.2 1.3) (layers "F.Cu") (net 2 "GND"))
    (model "${KIPRJMOD}/missing_model.step")
  )
  (footprint "Capacitor_SMD:C_0805_2012Metric" (layer "F.Cu") (at 25 15 0)
    (property "Reference" "C1" (at 0 -2 0))
    (property "Value" "10uF" (at 0 2 0))
    (pad "1" smd roundrect (at -1 0) (size 1.2 1.3) (layers "F.Cu") (net 1 "+5V"))
    (pad "2" smd roundrect (at 1 0) (size 1.2 1.3) (layers "F.Cu") (net 2 "GND"))
  )
  (segment (start 14 15) (end 24 15) (width 0.5) (layer "F.Cu") (net 1))
  (via (at 24 15) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 1))
)
"""


def test_sexpr_parser_roundtrip():
    parsed = parse_sexpr('(kicad_pcb (version 20240108) (general (thickness 1.6)) (net 1 "+5V"))')
    assert parsed[0] == "kicad_pcb"
    assert get_scalar(parsed, "version") == "20240108"
    general = find_child(parsed, "general")
    assert general is not None
    assert get_scalar(general, "thickness") == "1.6"


def test_parse_schematic_and_pcb(tmp_path: Path):
    sch_file = tmp_path / "demo.kicad_sch"
    sch_file.write_text(SAMPLE_SCH, encoding="utf-8")
    sch = parse_kicad_schematic(sch_file)
    assert sch["component_count"] == 1
    assert sch["wire_count"] == 1
    assert sch["symbols"][0]["ref"] == "R1"
    assert len(sch["symbols"][0]["pins"]) == 2
    assert sch["labels"][0]["text"] == "VOUT"

    pcb_file = tmp_path / "demo.kicad_pcb"
    pcb_file.write_text(SAMPLE_PCB, encoding="utf-8")
    pcb = parse_kicad_pcb(pcb_file)
    assert pcb["board_size_mm"] == [40.0, 30.0]
    assert pcb["footprint_count"] == 2
    assert pcb["track_count"] == 1
    assert pcb["via_count"] == 1
    assert len(pcb["ratsnest"]) == 2
    assert len(pcb["missing_3d_models"]) == 2


def test_parse_waveform_csv_and_adaptive_storyboard(tmp_path: Path, monkeypatch):
    csv_file = tmp_path / "vout_transient.csv"
    rows = ["time_ms,vout_v,vin_v"] + [f"{i * 0.1:.2f},{5.0 * (1 - 0.5 ** (i + 1)):.4f},24.0" for i in range(20)]
    csv_file.write_text("\n".join(rows) + "\n", encoding="utf-8")
    parsed = parse_waveform_file(csv_file)
    assert parsed is not None
    assert parsed["kind"] == "series"
    assert len(parsed["series"]) == 2

    # Partial project (schematic + plot only, no PCB) adapts storyboard cleanly
    sch_file = tmp_path / "demo.kicad_sch"
    sch_file.write_text(SAMPLE_SCH, encoding="utf-8")
    out_dir = tmp_path / "video_out"
    manifest_p, sb_p = extract_project(tmp_path, out_dir, render_stills=False)
    sb = json.loads(sb_p.read_text(encoding="utf-8"))
    assert [s["id"] for s in sb["scenes"]] == ["intro", "schematic", "plots"]
    assert sb["width"] == 1920 and sb["height"] == 1080

    # Mandatory male explanatory voiceover rejects provider='none'
    try:
        generate_narration(sb_p, out_dir, provider="none")
        assert False, "Expected ValueError when provider='none'"
    except ValueError as exc:
        assert "mandatory" in str(exc).lower()

    # Verify default mandatory male explanatory narration flow (mocked TTS/audio for offline CI)
    captured_calls: list[tuple[str, str]] = []

    def _fake_edge_tts(text: str, out_mp3: Path, voice: str, rate: str) -> None:
        captured_calls.append((voice, rate))
        out_mp3.write_bytes(b"ID3fake")

    def _fake_master_audio(_plan, _dur, out_wav: Path) -> Path:
        out_wav.write_bytes(b"RIFFfake")
        return out_wav

    monkeypatch.setattr(narrate_mod, "_synth_edge_tts", _fake_edge_tts)
    monkeypatch.setattr(narrate_mod, "_probe_duration_s", lambda _p: 4.0)
    monkeypatch.setattr(narrate_mod, "_build_master_audio", _fake_master_audio)

    nar = generate_narration(sb_p, out_dir)
    assert nar["provider"] == "edge-tts"
    assert nar["voice"] == DEFAULT_EDGE_VOICE
    assert nar["rate"] == DEFAULT_EXPLANATORY_RATE
    assert nar["tone"] == "male-explanatory"
    assert Path(nar["audio_file"]).is_file()
    assert Path(nar["captions_file"]).is_file()
    assert Path(nar["srt_file"]).is_file()
    assert nar["caption_count"] >= 3
    assert all(v == DEFAULT_EDGE_VOICE and r == DEFAULT_EXPLANATORY_RATE for v, r in captured_calls)


def test_plugin_schema_and_validation(tmp_path: Path):
    assert SCHEMA["name"] == "eda_video_tool"
    assert SCHEMA["parameters"]["properties"]["tts_provider"]["enum"] == ["edge-tts", "openai"]
    res = json.loads(handle({"action": "inspect_project", "project_dir": "relative/path", "out_dir": str(tmp_path)}))
    assert res["success"] is False
    assert "absolute path" in res["error"]

    # render_video must refuse to render without mandatory narration audio
    m_path = tmp_path / "manifest.json"
    sb_path = tmp_path / "storyboard.json"
    m_path.write_text("{}", encoding="utf-8")
    sb_path.write_text('{"scenes": []}', encoding="utf-8")
    render_res = json.loads(
        handle(
            {
                "action": "render_video",
                "manifest": str(m_path),
                "storyboard": str(sb_path),
                "output": str(tmp_path / "out.mp4"),
            }
        )
    )
    assert render_res["success"] is False
    assert "mandatory" in render_res["error"].lower()

    # Custom storyboard scene order respects available outputs
    fake_manifest = {
        "project_name": "Demo",
        "schematic": {"component_count": 2, "wire_count": 3, "symbols": [{"ref": "U1", "is_power": False}]},
        "pcb": None,
        "plots": [],
        "assets": {},
    }
    sb = build_default_storyboard(fake_manifest, scene_order=["schematic", "intro", "pcb_3d"])
    assert [s["id"] for s in sb["scenes"]] == ["schematic", "intro"]

    scaled = build_default_storyboard(fake_manifest, scene_order=["intro", "schematic"], target_duration_s=30.0)
    total = sum(s["duration_s"] for s in scaled["scenes"])
    assert 29.0 <= total <= 31.0


def test_showcase_slash_command_registration_and_prompt():
    from agent.showcase_prompt import build_showcase_prompt
    from hermes_cli.commands import COMMAND_REGISTRY, resolve_command
    from tui_gateway.methods_tools import _SLASH_BUILTINS

    cmd = resolve_command("showcase")
    assert cmd is not None
    assert cmd.name == "showcase"
    assert resolve_command("video") is cmd
    assert resolve_command("reel") is cmd
    assert any(c.name == "showcase" for c in COMMAND_REGISTRY)
    assert "showcase" in _SLASH_BUILTINS
    assert "video" in _SLASH_BUILTINS
    assert "reel" in _SLASH_BUILTINS

    default_prompt = build_showcase_prompt("")
    assert "Scope" in default_prompt
    assert "Duration" in default_prompt
    assert "en-US-AndrewNeural" in default_prompt
    assert "male voiceover" in default_prompt.lower()
    assert "No inline customizations" in default_prompt

    custom_prompt = build_showcase_prompt("with voiceover focus on 3D routing")
    assert "with voiceover focus on 3D routing" in custom_prompt

