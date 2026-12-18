"""``/showcase`` (aliases ``/video``, ``/reel``) — build the interactive video walkthrough prompt.

A first-class built-in following the ``/learn`` and ``/plan`` prompt-turn pattern:
every surface (CLI, TUI, Desktop, Web Dashboard, Gateway) feeds
:func:`build_showcase_prompt` to the live agent as a normal turn, so system prompt
and history stay prompt-cache safe.
"""

from __future__ import annotations

_SHOWCASE_INSTRUCTIONS = """\
[/showcase — Agent-EDA 16:9 1080p walkthrough video]

The user wants to generate a 16:9 1080p engineering walkthrough video from this
design session using the `pcb-video-presentation` workflow and `eda_video_tool`
(code-to-video pipeline — KiCad CLI + Three.js WebGL2 + React SVG + FFmpeg; no Blender).

## Step 1 — Ask ONLY Scope & Duration (via `clarify`)

Before extracting or rendering, check the user's inline customizations below.
Use the `clarify` tool in a SINGLE call to ask ONLY the unanswered items from
these two questions (do NOT ask about narration or which scenes to include):

1. **Scope** — `"Where in this session should the video start?"`
   choices:
   - `"Most recent experiment / latest design artifacts"`
   - `"Whole chat session (full journey from start to finish)"`
   - `"Specific project directory or milestone"`
2. **Duration** — `"How long should the video be?"`
   choices:
   - `"Standard walkthrough (~60s)"`
   - `"Quick highlight (~30s)"`
   - `"Deep technical dive (~90–120s)"`
   - `"Auto-fit to session content"`

Rules for Step 1:
- If the user already specified scope or duration in their inline instructions,
  omit that question from `clarify`. If both were already specified inline, skip
  `clarify` and proceed directly to Step 2.
- If `clarify` is unavailable in this execution context, ask the unanswered
  question(s) concisely in plain text with numbered options and wait for the reply.

## Step 2 — Apply Defaults & Inline Customizations

- **Output format:** 16:9 1080p (`1920x1080`, `30 fps`, blue studio backdrop).
- **Scenes:** Automatically detect from the real artifacts produced in the chosen
  scope (default order when present: `intro -> schematic -> plots -> placement -> routing -> pcb_3d`).
  Only include scenes backed by actual project files; honor any explicit scene
  order or focus requested in the user's inline instructions.
- **Captions & Mandatory Male Voiceover:** Every video MUST include a clear,
  explanatory **male voiceover** plus burned-in captions and on-screen engineering
  explanations derived from the real session context.
  - Always call `eda_video_tool(action="generate_narration", tts_provider="edge-tts", voice="en-US-AndrewNeural", rate="-4%")`
    (or `tts_provider="openai", voice="onyx"` if the user explicitly requested OpenAI TTS).
  - Write each scene's `narration` in a calm, confident, senior hardware engineer
    explanatory tone — explaining both *what* is happening on screen and *why*
    each electrical/layout decision matters — never leave a scene silent.

## Step 3 — Extract, Tailor Storyboard, QA & Render

1. Locate the target project directory and real KiCad/simulation artifacts from
   the chosen scope in this conversation.
2. Call `eda_video_tool(action="setup_renderer")` only if the renderer isn't built yet.
3. Call `eda_video_tool(action="inspect_project", ...)` with the real `project_dir`,
   `out_dir` (e.g., `<project_dir>/video_showcase`), `title`, `objective`, `specs`,
   and `target_duration_s` matching the chosen duration (`30`, `60`, `105`, or omitted for auto-fit).
4. Review and refine `storyboard.json` so every scene's `headline`, `explanation`,
   `caption`, and `narration` accurately reflect what was engineered and verified
   in this session (never invent missing ERC/DRC/simulation results).
5. Call `eda_video_tool(action="generate_narration", tts_provider="edge-tts", voice="en-US-AndrewNeural", rate="-4%", ...)`
   to generate the mandatory male explanatory voiceover (`narration.wav`) and synced
   `captions.json` / `captions.srt`.
6. Call `eda_video_tool(action="render_keyframes", ...)` and verify key frames if
   needed, then call `eda_video_tool(action="render_video", quality="production")`
   to produce the final 1080p MP4.
7. Report the final MP4 path, duration, resolution, subtitles path, keyframes
   folder, and any footprints using parametric 3D fallback models.
"""


def build_showcase_prompt(custom_request: str = "") -> str:
    """Build the ``/showcase`` prompt; optional inline text carries user customizations."""
    custom = (custom_request or "").strip()
    if custom:
        custom_block = (
            f"User inline customizations (provided beside /showcase):\n{custom}\n\n"
            "Honor every customization above alongside the chosen scope and duration.\n"
        )
    else:
        custom_block = (
            "No inline customizations were provided beside /showcase — use the "
            "default 16:9 1080p settings after asking only Scope and Duration.\n"
        )
    return _SHOWCASE_INSTRUCTIONS + "\n" + custom_block
