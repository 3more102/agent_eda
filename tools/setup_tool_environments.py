"""Create and install one isolated Python environment per Agent-EDA tool."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

TOOLS_ROOT = Path(__file__).resolve().parent
ENVIRONMENTS_ROOT = TOOLS_ROOT / "tool_environments"
STATE_FILE = ENVIRONMENTS_ROOT / ".agent-eda-tool-environments.json"
TOOL_NAMES = (
    "component_datasheet_prepare",
    "component_datasheet_parse",
    "component_schema_validate",
    "kicad_library_find",
    "kicad_library_generate",
    "kicad_schematic_setup",
    "kicad_schematic_generate",
    "pcb_workflow",
    "acquire_adi_model",
    "acquire_nxp_model",
    "acquire_st_model",
    "acquire_ti_model",
    "acquire_onsemi_model",
    "fetch_spice_model_from_urls",
)


def _uv() -> str:
    executable = os.environ.get("AGENT_EDA_UV") or shutil.which("uv")
    if not executable:
        candidate = Path.home() / ".local" / "bin" / ("uv.exe" if os.name == "nt" else "uv")
        if candidate.is_file():
            executable = str(candidate)
    if not executable:
        raise RuntimeError("uv is required; install it with the Agent-EDA setup command first")
    return executable


def _base_python(python: Path) -> Path | None:
    if not python.is_file():
        return None
    result = subprocess.run(
        [str(python), "-c", "import sys; print(sys._base_executable)"],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode:
        return None
    return Path(result.stdout.strip()).resolve()


def _system_kicad_python() -> Path | None:
    candidates = [Path("/usr/bin/python3"), *Path("/usr/bin").glob("python3.*")]
    for candidate in candidates:
        if not candidate.is_file():
            continue
        result = subprocess.run(
            [str(candidate), "-c", "import pcbnew"],
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode == 0:
            return candidate
    return None


def _requirements_digest(requirements: Path) -> str:
    return hashlib.sha256(requirements.read_bytes()).hexdigest()


def _load_state() -> dict[str, dict[str, str]]:
    try:
        value = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, json.JSONDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


def _state_matches(
    state: dict[str, dict[str, str]],
    tool_name: str,
    requirements: Path,
    pcb_python: str | None,
    python: Path,
) -> bool:
    record = state.get(tool_name)
    if not isinstance(record, dict) or record.get("requirements_sha256") != _requirements_digest(requirements):
        return False
    expected_pcb_python = str(Path(pcb_python).expanduser().resolve()) if pcb_python else ""
    return record.get("pcb_python") == expected_pcb_python and python.is_file()


def _save_state(state: dict[str, dict[str, str]]) -> None:
    ENVIRONMENTS_ROOT.mkdir(parents=True, exist_ok=True)
    temporary = STATE_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(state, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    os.replace(temporary, STATE_FILE)


def setup_tool(
    tool_name: str,
    python_version: str,
    *,
    pcb_python: str | None = None,
    recreate: bool = False,
) -> None:
    directory = ENVIRONMENTS_ROOT / tool_name
    requirements = directory / "requirements.txt"
    environment = directory / ".venv"
    if not requirements.is_file():
        raise FileNotFoundError(f"Missing requirements file: {requirements}")
    python = environment / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    state = _load_state()
    if not recreate and _state_matches(state, tool_name, requirements, pcb_python, python):
        print(f"Ready: {tool_name} -> {python} (cached)")
        return
    uv = _uv()
    if recreate and environment.exists():
        shutil.rmtree(environment)
    if not python.is_file():
        selected_python = pcb_python if tool_name == "pcb_workflow" and pcb_python else python_version
        command = [uv, "venv", "--python", selected_python]
        if tool_name == "pcb_workflow" and not pcb_python and sys.platform.startswith("linux"):
            system_python = _system_kicad_python()
            if system_python:
                command[command.index("--python") + 1] = str(system_python)
        command.append(str(environment))
        subprocess.run(command, check=True)
    elif tool_name == "pcb_workflow" and pcb_python:
        requested = Path(pcb_python).expanduser().resolve()
        current = _base_python(python)
        if current is not None and current != requested:
            raise RuntimeError(
                f"{environment} uses {current}, not requested KiCad Python {requested}; "
                "rerun with --tool pcb_workflow --recreate --pcb-python <path>."
            )
    substantive = [
        line.strip() for line in requirements.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]
    if substantive:
        subprocess.run(
            [uv, "pip", "install", "--python", str(python), "-r", str(requirements)],
            cwd=directory,
            check=True,
        )
    state[tool_name] = {
        "requirements_sha256": _requirements_digest(requirements),
        "pcb_python": str(Path(pcb_python).expanduser().resolve()) if pcb_python else "",
    }
    _save_state(state)
    print(f"Ready: {tool_name} -> {python}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tool", choices=TOOL_NAMES, help="set up one tool; default sets up all 14")
    parser.add_argument(
        "--python", default="3.12",
        help=("Python version for newly created environments (default: 3.12; "
               "required by the KiCad schematic generator's circuit-synth dependency)"),
    )
    parser.add_argument("--pcb-python", help="Python executable matching the host KiCad pcbnew binding")
    parser.add_argument("--recreate", action="store_true", help="rebuild one tool environment from scratch")
    args = parser.parse_args()
    if args.recreate and not args.tool:
        parser.error("--recreate requires --tool so it cannot remove all tool environments accidentally")
    if args.pcb_python and args.tool != "pcb_workflow":
        parser.error("--pcb-python can only be used with --tool pcb_workflow")
    selected = (args.tool,) if args.tool else TOOL_NAMES
    for name in selected:
        setup_tool(name, args.python, pcb_python=args.pcb_python, recreate=args.recreate)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
