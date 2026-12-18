"""Install and verify the isolated Node/WebGL renderer environment for Agent-EDA videos."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RENDERER_DIR = ROOT / "eda_video" / "renderer"
ENV_ROOT = ROOT / "tool_environments" / "eda_video"

if str(ROOT.parent) not in sys.path:
    sys.path.insert(0, str(ROOT.parent))


def find_browser_executable() -> str | None:
    """Locate an existing Chrome/Chromium/Edge binary before downloading Playwright browsers."""
    for env_key in ("EDA_VIDEO_BROWSER", "PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", "CHROME_BIN"):
        val = os.environ.get(env_key)
        if val and Path(val).is_file():
            return str(Path(val).resolve())
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "msedge"):
        found = shutil.which(name)
        if found:
            return found
    for mac_or_win in (
        Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
        Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    ):
        if mac_or_win.is_file():
            return str(mac_or_win)
    return None


def _node_env() -> dict[str, str]:
    try:
        from hermes_constants import with_hermes_node_path
        from tools.tool_environment import isolated_tool_env

        env = with_hermes_node_path(isolated_tool_env())
    except Exception:
        env = dict(os.environ)
    env["PLAYWRIGHT_BROWSERS_PATH"] = str((ENV_ROOT / "browsers").resolve())
    return env


def _npm_exe(env: dict[str, str]) -> str:
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm", path=env.get("PATH"))
    if not npm:
        raise RuntimeError("npm is required to set up the EDA video renderer; install Node.js 18+ first.")
    return npm


def setup_renderer(*, install_browser: bool = False) -> dict[str, object]:
    """Install isolated renderer npm packages and verify ffmpeg, browser, and kicad-cli."""
    if not (RENDERER_DIR / "package.json").is_file():
        raise FileNotFoundError(f"Renderer package.json missing at {RENDERER_DIR}")
    ENV_ROOT.mkdir(parents=True, exist_ok=True)
    env = _node_env()
    npm = _npm_exe(env)

    # Skip Playwright browser auto-download during npm install when system Chrome exists
    browser = find_browser_executable()
    if browser and not install_browser:
        env["PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD"] = "1"

    lock = RENDERER_DIR / "package-lock.json"
    install_cmd = [npm, "ci"] if lock.is_file() else [npm, "install"]
    res = subprocess.run(install_cmd, cwd=RENDERER_DIR, env=env, capture_output=True, text=True, timeout=600, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"Renderer npm install failed: {(res.stderr or res.stdout)[-4000:]}")

    if not browser or install_browser:
        npx = shutil.which("npx.cmd" if os.name == "nt" else "npx", path=env.get("PATH"))
        if not npx:
            raise RuntimeError("npx not found for Playwright browser installation.")
        pw_env = dict(env)
        pw_env.pop("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", None)
        pw_res = subprocess.run(
            [npx, "playwright", "install", "chromium"],
            cwd=RENDERER_DIR,
            env=pw_env,
            capture_output=True,
            text=True,
            timeout=600,
            check=False,
        )
        if pw_res.returncode != 0:
            raise RuntimeError(f"Playwright chromium install failed: {(pw_res.stderr or pw_res.stdout)[-3000:]}")

    # Build the static renderer bundle so render_cli can serve it immediately
    build_res = subprocess.run([npm, "run", "build"], cwd=RENDERER_DIR, env=env, capture_output=True, text=True, timeout=300, check=False)
    if build_res.returncode != 0:
        raise RuntimeError(f"Renderer Vite build failed: {(build_res.stderr or build_res.stdout)[-3000:]}")

    status = {
        "renderer_dir": str(RENDERER_DIR),
        "dist_ready": (RENDERER_DIR / "dist" / "index.html").is_file(),
        "browser": browser or "playwright-managed-chromium",
        "ffmpeg": shutil.which("ffmpeg"),
        "kicad_cli": shutil.which("kicad-cli"),
        "edge_tts": shutil.which("edge-tts"),
    }
    return status


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Set up the isolated Agent-EDA video renderer environment.")
    parser.add_argument("--install-browser", action="store_true", help="Force installing Playwright-managed Chromium.")
    args = parser.parse_args(argv)
    print(json.dumps(setup_renderer(install_browser=args.install_browser), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
