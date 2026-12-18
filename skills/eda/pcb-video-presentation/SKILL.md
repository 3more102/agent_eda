---
name: pcb-video-presentation
description: Generate 16:9 1080p animated EDA design walkthrough videos from KiCad files.
version: 1.0.0
author: BoltzPCB
license: MIT
platforms: [linux, macos, windows]
tags: [electronics, pcb, kicad, video, animation, 3d]
---

# Agent-EDA Code-to-Video Presentation Workflow

## Slash Command

Users can trigger this workflow directly inside any Agent-EDA chat session with:

- **`/showcase`** (aliases: **`/video`**, **`/reel`**) — asks only **Scope** (recent experiment, whole chat, or specific project) and **Duration** (~30s / ~60s / ~90–120s / auto-fit) via `clarify`, then auto-detects available outputs and renders 16:9 1080p MP4 with mandatory male explanatory voiceover and burned-in captions.
- **`/showcase <custom instructions>`** — applies inline customizations (e.g., `/showcase with voiceover focus on buck ripple and 3D routing`) alongside the chosen scope and duration.

## When to use

Use this skill when the user wants an animated 16:9 1080p engineering video or
visual walkthrough of an EDA/PCB design (schematic capture, simulation plots,
footprint placement, trace routing, and studio 3D PCB realization) generated
purely via code (KiCad CLI + Three.js WebGL2 + React SVG + FFmpeg — no Blender).

This workflow is **artifact-driven and adaptive**: include only scenes backed by
outputs that actually exist in the project, and adapt the scene order and
explanations to match the design and user request.

## Default Scene Flow (When All Artifacts Exist)

1. **`intro`** — Lettered kinetic opening on a royal/blueprint blue stage with the
   user's objective, project title, and key electrical/mechanical specs.
2. **`schematic`** — One-by-one schematic symbol placement by functional priority,
   followed by progressive wire drawing, junctions, and net labels.
3. **`plots`** — Animated simulation/verification waveforms (`.dat`, `.csv`,
   `.tsv`, `.json`, or plot `.png`) with live tracers and metric callouts.
4. **`placement`** — 2D board outline reveal, one-by-one footprint placement onto
   real coordinates with gold pads and silkscreen, ending with live ratsnest.
5. **`routing`** — Seamless continuation from placement: copper traces and vias
   animate segment-by-segment, net-by-net (power rails -> ground -> critical
   switching/clocks -> signals) as ratsnest disappears and copper zones fill in.
6. **`pcb_3d`** — Resplendent 3D PCB showcase on the blue studio stage:
   - Loads KiCad 10 `board.glb` into a studio PBR Three.js stage (glossy
     clearcoat emerald soldermask, raised copper traces, ENIG gold pads,
     brushed metal leads, studio softbox reflections, contact shadows).
   - Auto-synthesizes parametric 3D packages for any footprints missing `.step`
     models so no main IC or connector renders as an empty pad.
   - Animates 3D components descending onto the board in waves, sweeps across
     low-angle macro hero orbits with 3D callouts, and optionally cross-dissolves
     to a `kicad-cli pcb render --quality high` ray-traced hero still when all
     native 3D models are present.

## Tool Usage (`eda_video_tool`)

All actions are independently callable via `eda_video_tool`:

1. **One-time setup (if renderer not built yet):**
   - `eda_video_tool(action="setup_renderer")`
2. **Inspect project & extract assets:**
   - `eda_video_tool(action="inspect_project", project_dir="<abs>", out_dir="<abs>/video_build", title="...", objective="...", specs=[...])`
   - Optional overrides: `schematic`, `pcb`, `plots`, `scene_order`, `render_raytrace`.
   - Writes `manifest.json`, `storyboard.json`, and `assets/board.glb` (plus
     optional `assets/hero_render.png`).
3. **Tailor `storyboard.json` to the design:**
   - Read `storyboard.json` and refine each scene's `headline`, `explanation`,
     `narration`, `caption`, `duration_s`, and `scenes` order so every visual
     stage matches the user's requested outputs and engineering story.
4. **Mandatory male explanatory voiceover & synced captions:**
   - Every video requires voiceover narration in a clear, explanatory male voice:
     `eda_video_tool(action="generate_narration", storyboard="<abs>/storyboard.json", out_dir="<abs>/video_build", tts_provider="edge-tts", voice="en-US-AndrewNeural", rate="-4%")`
     (or `tts_provider="openai", voice="onyx"` when OpenAI TTS is explicitly requested and `OPENAI_API_KEY` is configured).
   - Generating narration automatically adjusts each scene's `duration_s` to fit
     spoken audio plus breathing room and writes `narration.wav`, `captions.json`,
     and `captions.srt`. `render_video` requires this narration audio to exist.
5. **Fast Visual QA (Recommended Before Full Encode):**
   - `eda_video_tool(action="render_keyframes", manifest="<abs>/manifest.json", storyboard="<abs>/storyboard.json", keyframes_dir="<abs>/video_build/keyframes")`
   - Inspect the rendered PNG keyframes (especially `06_pcb_3d_hero.png`) to
     confirm framing, legibility, and 3D model completeness before encoding.
6. **Render Final 16:9 1080p MP4:**
   - `eda_video_tool(action="render_video", manifest="<abs>/manifest.json", storyboard="<abs>/storyboard.json", output="<abs>/video_build/walkthrough_1080p.mp4", quality="production", fps=30)`
   - Pass `quality="preview"` for fast draft iterations.

## Reporting & Honesty Rules

- Never fabricate simulation waveforms, routed traces, or ERC/DRC results that
  are absent from the project; omit scenes whose artifacts do not exist or state
  clearly what is shown vs. pending.
- Report any footprints whose native KiCad `.step`/`.wrl` 3D models were missing
  and replaced with parametric 3D fallback packages.
- Report exact output paths (`walkthrough_1080p.mp4`, `storyboard.json`,
  `captions.srt`, `keyframes/`), duration, resolution, and whether hardware GPU
  or SwiftShader WebGL rendered the 3D stage.
