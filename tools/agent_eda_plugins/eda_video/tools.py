"""Run the bundled Agent-EDA code-to-video pipeline with independently callable actions."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from hermes_constants import find_node_executable, with_hermes_node_path
from tools.setup_eda_video_environment import find_browser_executable, setup_renderer
from tools.tool_environment import TOOLS_ROOT, isolated_tool_env

ROOT = TOOLS_ROOT / "eda_video"
RENDERER_DIR = ROOT / "renderer"

SCHEMA = {
    "name": "eda_video_tool",
    "description": (
        "Inspect KiCad/EDA project outputs, generate timed captions and optional narration, "
        "and render a 16:9 1080p animated engineering walkthrough video (schematic -> plots -> "
        "footprint placement -> copper routing -> studio 3D PCB) without Blender."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["setup_renderer", "inspect_project", "generate_narration", "render_keyframes", "render_video"],
            },
            "project_dir": {"type": "string", "description": "Absolute path to the EDA project directory."},
            "out_dir": {"type": "string", "description": "Absolute path to the output working directory."},
            "schematic": {"type": "string", "description": "Optional explicit absolute path to a .kicad_sch file."},
            "pcb": {"type": "string", "description": "Optional explicit absolute path to a .kicad_pcb file."},
            "plots": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional explicit absolute paths to plot CSV/DAT/JSON/PNG files.",
            },
            "title": {"type": "string", "description": "Project title displayed in the lettered opening card."},
            "subtitle": {"type": "string", "description": "Optional subtitle for the opening card."},
            "objective": {"type": "string", "description": "User's design objective displayed in the opening card."},
            "specs": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional key spec badges for the opening card.",
            },
            "scene_order": {
                "type": "array",
                "items": {"type": "string", "enum": ["intro", "schematic", "plots", "placement", "routing", "pcb_3d"]},
                "description": "Optional custom scene ordering.",
            },
            "target_duration_s": {
                "type": "number",
                "minimum": 10,
                "maximum": 300,
                "description": "Optional target total video duration in seconds (scales scene durations proportionally).",
            },
            "render_raytrace": {
                "type": "boolean",
                "description": "Whether inspect_project should also export a kicad-cli high-quality ray-traced hero still (default true).",
            },
            "manifest": {"type": "string", "description": "Absolute path to manifest.json."},
            "storyboard": {"type": "string", "description": "Absolute path to storyboard.json."},
            "output": {"type": "string", "description": "Absolute path to the final .mp4 video file."},
            "keyframes_dir": {"type": "string", "description": "Optional directory for PNG QA keyframes."},
            "audio": {"type": "string", "description": "Optional absolute path to narration audio (.wav/.mp3)."},
            "captions": {"type": "string", "description": "Optional absolute path to captions.json."},
            "tts_provider": {
                "type": "string",
                "enum": ["edge-tts", "openai"],
                "description": "Mandatory male voiceover TTS backend for generate_narration (default 'edge-tts').",
            },
            "voice": {
                "type": "string",
                "description": "Male narrator voice identifier (default 'en-US-AndrewNeural' for edge-tts, 'onyx' for openai).",
            },
            "rate": {
                "type": "string",
                "description": "Speaking rate for clear explanatory pacing (default '-4%').",
            },
            "fps": {"type": "integer", "minimum": 15, "maximum": 60, "description": "Output frame rate (default 30)."},
            "quality": {
                "type": "string",
                "enum": ["preview", "production"],
                "description": "Render encoding quality preset (default 'production').",
            },
        },
        "required": ["action"],
        "additionalProperties": False,
    },
}


def _require_abs(args: dict, key: str, action: str) -> Path:
    val = args.get(key)
    if not isinstance(val, str) or not val.strip():
        raise ValueError(f"{key} is required for {action}.")
    p = Path(val).expanduser()
    if not p.is_absolute():
        raise ValueError(f"{key} must be an absolute path on the Agent-EDA host.")
    return p


def _optional_abs(args: dict, key: str) -> Path | None:
    val = args.get(key)
    if not val:
        return None
    if not isinstance(val, str):
        raise ValueError(f"{key} must be a path string.")
    p = Path(val).expanduser()
    if not p.is_absolute():
        raise ValueError(f"{key} must be an absolute path on the Agent-EDA host.")
    return p


def handle(args, **_kwargs):
    action = args.get("action")
    try:
        env = with_hermes_node_path(isolated_tool_env())
        if action == "setup_renderer":
            status = setup_renderer()
            return json.dumps({"success": True, **status})

        if action == "inspect_project":
            project_dir = _require_abs(args, "project_dir", action)
            out_dir = _require_abs(args, "out_dir", action)
            cmd = [
                sys.executable,
                "-E",
                "-s",
                str(ROOT / "extract_project.py"),
                "--project-dir",
                str(project_dir),
                "--out-dir",
                str(out_dir),
            ]
            sch = _optional_abs(args, "schematic")
            if sch:
                cmd.extend(["--schematic", str(sch)])
            pcb = _optional_abs(args, "pcb")
            if pcb:
                cmd.extend(["--pcb", str(pcb)])
            for p_str in args.get("plots") or []:
                p = Path(p_str).expanduser()
                if not p.is_absolute():
                    raise ValueError("Every entry in plots must be an absolute path.")
                cmd.extend(["--plot", str(p)])
            if args.get("title"):
                cmd.extend(["--title", str(args["title"])])
            if args.get("subtitle"):
                cmd.extend(["--subtitle", str(args["subtitle"])])
            if args.get("objective"):
                cmd.extend(["--objective", str(args["objective"])])
            for sp in args.get("specs") or []:
                cmd.extend(["--spec", str(sp)])
            if args.get("scene_order"):
                cmd.extend(["--scene-order", ",".join(args["scene_order"])])
            if args.get("target_duration_s") is not None:
                cmd.extend(["--target-duration", str(float(args["target_duration_s"]))])
            if args.get("render_raytrace") is False:
                cmd.append("--no-raytrace")
            res = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True, timeout=300, check=False)
            return json.dumps(
                {
                    "success": res.returncode == 0,
                    "exit_code": res.returncode,
                    "stdout": res.stdout[-24000:],
                    "stderr": res.stderr[-12000:],
                }
            )

        if action == "generate_narration":
            storyboard = _require_abs(args, "storyboard", action)
            out_dir = _require_abs(args, "out_dir", action)
            provider = str(args.get("tts_provider") or "edge-tts")
            cmd = [
                sys.executable,
                "-E",
                "-s",
                str(ROOT / "narrate.py"),
                "--storyboard",
                str(storyboard),
                "--out-dir",
                str(out_dir),
                "--provider",
                provider,
            ]
            if args.get("voice"):
                cmd.extend(["--voice", str(args["voice"])])
            if args.get("rate"):
                cmd.extend(["--rate", str(args["rate"])])
            res = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True, timeout=300, check=False)
            return json.dumps(
                {
                    "success": res.returncode == 0,
                    "exit_code": res.returncode,
                    "stdout": res.stdout[-24000:],
                    "stderr": res.stderr[-12000:],
                }
            )

        if action in {"render_keyframes", "render_video"}:
            node = find_node_executable("node") or shutil.which("node", path=env.get("PATH"))
            if not node:
                raise ValueError("Node.js is unavailable; install Node.js 18+ or run Agent-EDA setup.")
            if not (RENDERER_DIR / "dist" / "index.html").is_file() or not (RENDERER_DIR / "node_modules" / "playwright-core").is_dir():
                raise ValueError("Video renderer is not built yet; run eda_video_tool with action 'setup_renderer' first.")
            if action == "render_video" and not shutil.which("ffmpeg", path=env.get("PATH")):
                raise ValueError("ffmpeg is required on PATH to encode MP4 videos.")

            manifest = _require_abs(args, "manifest", action)
            storyboard = _require_abs(args, "storyboard", action)
            cmd = [
                str(node),
                str(RENDERER_DIR / "render_cli.mjs"),
                "--manifest",
                str(manifest),
                "--storyboard",
                str(storyboard),
            ]
            if action == "render_keyframes":
                kf_dir = _optional_abs(args, "keyframes_dir") or (manifest.parent / "keyframes")
                cmd.extend(["--keyframes-dir", str(kf_dir), "--keyframes-only"])
            else:
                output = _require_abs(args, "output", action)
                cmd.extend(["--output", str(output)])
                kf_dir = _optional_abs(args, "keyframes_dir")
                if kf_dir:
                    cmd.extend(["--keyframes-dir", str(kf_dir)])
                if args.get("quality"):
                    cmd.extend(["--quality", str(args["quality"])])

            audio = _optional_abs(args, "audio")
            if action == "render_video":
                sb_audio = None
                try:
                    sb_data = json.loads(storyboard.read_text(encoding="utf-8"))
                    if sb_data.get("audio_file"):
                        sb_audio = Path(sb_data["audio_file"])
                except (OSError, json.JSONDecodeError):
                    sb_audio = None
                effective_audio = audio or sb_audio
                if not effective_audio or not effective_audio.is_file():
                    raise ValueError(
                        "Voiceover narration audio is mandatory for every video. "
                        "Run eda_video_tool with action 'generate_narration' first."
                    )
            if audio:
                cmd.extend(["--audio", str(audio)])
            captions = _optional_abs(args, "captions")
            if captions:
                cmd.extend(["--captions", str(captions)])
            if args.get("fps"):
                cmd.extend(["--fps", str(int(args["fps"]))])
            browser = find_browser_executable()
            if browser:
                cmd.extend(["--browser", browser])
            env["PLAYWRIGHT_BROWSERS_PATH"] = str((TOOLS_ROOT / "tool_environments" / "eda_video" / "browsers").resolve())

            res = subprocess.run(cmd, cwd=RENDERER_DIR, env=env, capture_output=True, text=True, timeout=1800, check=False)
            return json.dumps(
                {
                    "success": res.returncode == 0,
                    "exit_code": res.returncode,
                    "stdout": res.stdout[-24000:],
                    "stderr": res.stderr[-12000:],
                }
            )

        raise ValueError(f"Unknown eda_video_tool action: {action}")
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired) as exc:
        return json.dumps({"success": False, "error": str(exc)})
