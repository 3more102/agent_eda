"""Hermes-facing tool wrapper for the generic SPICE model fetcher.

The agent searches; this tool verifies. Candidate URLs come from the agent's
own WebSearch results and every download is accepted or rejected by the
content gate only — never a wrong file is returned.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from tools.registry import tool_error, tool_result
from tools.tool_environment import run_plugin_handler

from tools.mode_acquisation.generic_model_acquirer.service import GenericSpiceFetcher


_PROJECT_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_OUTPUT_DIR = _PROJECT_ROOT / "generated" / "generic_model_acquirer"


def _handle_fetch_spice_model_from_urls_in_environment(args: dict, **_kw: Any) -> str:
    part_number = str(args.get("part_number") or "").strip()
    candidate_urls = args.get("candidate_urls") or []
    if not part_number:
        return tool_error("part_number is required.")
    if not isinstance(candidate_urls, list) or not candidate_urls:
        return tool_error(
            "candidate_urls must be a non-empty list of http(s) URLs — the output of your "
            "WebSearch for '<part> spice model download'. This tool verifies content; it does not search."
        )
    try:
        result = GenericSpiceFetcher(_DEFAULT_OUTPUT_DIR).fetch_from_urls(part_number, candidate_urls)
    except Exception as exc:
        return tool_error(f"generic fetch failed: {exc}")
    return tool_result(json.dumps(result.to_dict(), indent=2))


def _handle_fetch_spice_model_from_urls(args: dict, **_kw: Any) -> str:
    return run_plugin_handler(
        "fetch_spice_model_from_urls", "generic_model_acquirer.tools",
        "_handle_fetch_spice_model_from_urls_in_environment", args,
        timeout_seconds=900,
    )


FETCH_SCHEMA: dict[str, Any] = {
    "name": "fetch_spice_model_from_urls",
    "description": (
        "Download and content-verify a SPICE model from candidate URLs you found via WebSearch. "
        "Acceptance is decided only by content: plain-text SPICE statements, correct part number, "
        "no HTML/PDF/encrypted models (PSpice, Cadence and LTspice encryption headers). Archive "
        "members are content-verified individually. Rejected candidates are discarded and the "
        "next is tried."
        "Returns a JSON manifest with status, per-candidate outcomes, saved files, and SHA-256 digests."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "part_number": {"type": "string"},
            "candidate_urls": {
                "type": "array",
                "items": {"type": "string"},
                "description": "http(s) URLs to try, best first (from your WebSearch results).",
            },
        },
        "required": ["part_number", "candidate_urls"],
    },
}
