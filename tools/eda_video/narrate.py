"""Mandatory voiceover narration & caption timing generator for Agent-EDA videos.

Generates a clear, explanatory male voiceover and synced captions for every video:
- `edge-tts` (default): Microsoft Edge neural male narrator (`en-US-AndrewNeural`, `-4%` explanatory pace).
- `openai`: OpenAI Audio Speech API male narrator (`onyx`, uses OPENAI_API_KEY).

Each scene's duration in `storyboard.json` is automatically expanded to fit the
spoken narration plus breathing room so video animations, captions, and voiceover
stay locked in sync.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path
from typing import Any


def _probe_duration_s(media_path: Path) -> float:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        raise RuntimeError("ffprobe is required to measure narration duration.")
    res = subprocess.run(
        [
            ffprobe,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(media_path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return max(0.2, float(res.stdout.strip()))


def _synth_edge_tts(text: str, out_mp3: Path, voice: str, rate: str) -> None:
    exe = shutil.which("edge-tts")
    if exe:
        cmd = [exe, "--voice", voice, "--rate", rate, "--text", text, "--write-media", str(out_mp3)]
    else:
        cmd = [sys.executable, "-m", "edge_tts", "--voice", voice, "--rate", rate, "--text", text, "--write-media", str(out_mp3)]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=90, check=False)
    if res.returncode != 0 or not out_mp3.is_file():
        raise RuntimeError(f"edge-tts failed: {(res.stderr or res.stdout)[-800:]}")


def _synth_openai_tts(text: str, out_mp3: Path, voice: str, model: str) -> None:
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is required when provider='openai'.")
    payload = json.dumps({"model": model, "voice": voice, "input": text, "response_format": "mp3"}).encode("utf-8")
    req = urllib.request.Request(
        "https://api.openai.com/v1/audio/speech",
        data=payload,
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        out_mp3.write_bytes(resp.read())


def _split_caption_chunks(text: str, max_chars: int = 84) -> list[str]:
    words = text.split()
    if not words:
        return []
    chunks: list[str] = []
    cur: list[str] = []
    cur_len = 0
    for w in words:
        add = len(w) + (1 if cur else 0)
        if cur and cur_len + add > max_chars:
            chunks.append(" ".join(cur))
            cur = [w]
            cur_len = len(w)
        else:
            cur.append(w)
            cur_len += add
    if cur:
        chunks.append(" ".join(cur))
    return chunks


def _format_srt_time(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hrs, rem = divmod(ms_total, 3600_000)
    mins, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def _build_master_audio(
    scene_clips: list[tuple[float, float, Path | None]],
    total_duration_s: float,
    out_wav: Path,
) -> Path | None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg is required to assemble narration audio.")
    valid = [(start, dur, p) for start, dur, p in scene_clips if p is not None and p.is_file()]
    if not valid:
        return None
    cmd = [ffmpeg, "-y", "-f", "lavfi", "-i", f"anullsrc=r=48000:cl=stereo:d={total_duration_s:.3f}"]
    filter_parts: list[str] = []
    mix_inputs = ["[0:a]"]
    for idx, (start_s, _dur, clip_path) in enumerate(valid, start=1):
        cmd.extend(["-i", str(clip_path)])
        delay_ms = int(round(start_s * 1000))
        filter_parts.append(
            f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={delay_ms}|{delay_ms}[a{idx}]"
        )
        mix_inputs.append(f"[a{idx}]")
    filter_parts.append(f"{''.join(mix_inputs)}amix=inputs={len(mix_inputs)}:normalize=0:duration=first[outa]")
    cmd.extend(["-filter_complex", ";".join(filter_parts), "-map", "[outa]", "-c:a", "pcm_s16le", str(out_wav)])
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=180, check=False)
    if res.returncode != 0 or not out_wav.is_file():
        raise RuntimeError(f"ffmpeg narration mix failed: {res.stderr[-800:]}")
    return out_wav


DEFAULT_EDGE_VOICE = "en-US-AndrewNeural"
DEFAULT_OPENAI_VOICE = "onyx"
DEFAULT_EXPLANATORY_RATE = "-4%"


def generate_narration(
    storyboard_path: Path,
    out_dir: Path,
    *,
    provider: str = "edge-tts",
    voice: str | None = None,
    rate: str = DEFAULT_EXPLANATORY_RATE,
    openai_model: str = "tts-1",
    pad_after_s: float = 1.0,
) -> dict[str, Any]:
    """Generate mandatory male explanatory voiceover and timed captions, updating storyboard durations."""
    if provider not in {"edge-tts", "openai"}:
        raise ValueError(f"Voiceover is mandatory; unsupported TTS provider '{provider}'. Use 'edge-tts' or 'openai'.")
    resolved_voice = (voice or "").strip() or (
        DEFAULT_OPENAI_VOICE if provider == "openai" else DEFAULT_EDGE_VOICE
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    storyboard = json.loads(storyboard_path.read_text(encoding="utf-8"))
    scenes: list[dict[str, Any]] = storyboard.get("scenes", [])
    if not scenes:
        raise ValueError("Storyboard contains no scenes to narrate.")

    clips_dir = out_dir / "audio_clips"
    clips_dir.mkdir(parents=True, exist_ok=True)

    captions: list[dict[str, Any]] = []
    scene_audio_plan: list[tuple[float, float, Path | None]] = []
    cursor_s = 0.0

    for idx, scene in enumerate(scenes):
        sid = scene.get("id", f"scene_{idx}")
        spoken = (
            scene.get("narration")
            or scene.get("explanation")
            or scene.get("objective")
            or scene.get("caption")
            or scene.get("headline")
            or f"Stage {idx + 1}: {sid.replace('_', ' ')}."
        ).strip()
        scene["narration"] = spoken
        caption_source = spoken
        base_dur = float(scene.get("duration_s", 6.0))
        clip_path = clips_dir / f"{idx:02d}_{sid}.mp3"

        if provider == "edge-tts":
            _synth_edge_tts(spoken, clip_path, voice=resolved_voice, rate=rate)
        else:
            _synth_openai_tts(spoken, clip_path, voice=resolved_voice, model=openai_model)
        clip_dur = _probe_duration_s(clip_path)
        scene["duration_s"] = round(max(base_dur, clip_dur + pad_after_s), 2)
        scene["audio_clip"] = str(clip_path)
        scene["audio_duration_s"] = round(clip_dur, 3)

        dur_s = float(scene.get("duration_s", base_dur))
        speech_start = cursor_s + 0.35
        speech_span = clip_dur if clip_dur > 0 else max(1.0, dur_s - 0.8)
        scene_audio_plan.append((speech_start, dur_s, clip_path))

        chunks = _split_caption_chunks(caption_source)
        if chunks:
            total_chars = sum(len(c) for c in chunks)
            c_cursor = speech_start
            for chunk in chunks:
                frac = len(chunk) / max(1, total_chars)
                c_dur = speech_span * frac
                captions.append(
                    {
                        "scene_id": sid,
                        "start_s": round(c_cursor, 3),
                        "end_s": round(min(cursor_s + dur_s - 0.15, c_cursor + c_dur), 3),
                        "text": chunk,
                    }
                )
                c_cursor += c_dur

        cursor_s += dur_s

    audio_wav = _build_master_audio(scene_audio_plan, cursor_s, out_dir / "narration.wav")
    if not audio_wav or not audio_wav.is_file():
        raise RuntimeError("Failed to assemble mandatory master narration track.")
    storyboard["audio_file"] = str(audio_wav)
    storyboard["voiceover"] = {
        "provider": provider,
        "voice": resolved_voice,
        "rate": rate,
        "tone": "male-explanatory",
    }

    captions_json = out_dir / "captions.json"
    captions_json.write_text(json.dumps({"captions": captions, "total_duration_s": round(cursor_s, 3)}, indent=2) + "\n", encoding="utf-8")

    srt_lines: list[str] = []
    for i, c in enumerate(captions, start=1):
        srt_lines.append(str(i))
        srt_lines.append(f"{_format_srt_time(c['start_s'])} --> {_format_srt_time(c['end_s'])}")
        srt_lines.append(c["text"])
        srt_lines.append("")
    srt_path = out_dir / "captions.srt"
    srt_path.write_text("\n".join(srt_lines), encoding="utf-8")

    storyboard["captions_file"] = str(captions_json)
    storyboard["srt_file"] = str(srt_path)
    storyboard_path.write_text(json.dumps(storyboard, indent=2) + "\n", encoding="utf-8")

    return {
        "provider": provider,
        "voice": resolved_voice,
        "rate": rate,
        "tone": "male-explanatory",
        "audio_file": str(audio_wav),
        "captions_file": str(captions_json),
        "srt_file": str(srt_path),
        "caption_count": len(captions),
        "total_duration_s": round(cursor_s, 2),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate mandatory male explanatory voiceover and timed captions for Agent-EDA video.")
    parser.add_argument("--storyboard", required=True, help="Path to storyboard.json.")
    parser.add_argument("--out-dir", required=True, help="Directory for narration.wav, captions.json, and captions.srt.")
    parser.add_argument("--provider", choices=("edge-tts", "openai"), default="edge-tts")
    parser.add_argument("--voice", default="", help="Male narrator voice (default: en-US-AndrewNeural for edge-tts, onyx for openai).")
    parser.add_argument("--rate", default=DEFAULT_EXPLANATORY_RATE, help="Speaking rate for explanatory pacing (default: -4%).")
    parser.add_argument("--openai-model", default="tts-1")
    args = parser.parse_args(argv)

    result = generate_narration(
        Path(args.storyboard).expanduser().resolve(),
        Path(args.out_dir).expanduser().resolve(),
        provider=args.provider,
        voice=args.voice or None,
        rate=args.rate,
        openai_model=args.openai_model,
    )
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
