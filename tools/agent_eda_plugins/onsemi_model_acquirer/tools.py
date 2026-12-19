"""Hermes-facing tool wrapper for the onsemi model acquirer.

This wrapper deliberately does not call or modify ``model-file-tool``.  It
uses the onsemi acquirer's standard-library implementation directly and
returns only its JSON manifest to the agent context.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from tools.registry import tool_error, tool_result
from tools.tool_environment import run_plugin_handler

from tools.mode_acquisation.onsemi_model_acquirer.service import OnsemiModelAcquirer


_PROJECT_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_OUTPUT_DIR = _PROJECT_ROOT / "generated" / "onsemi_model_acquirer"
_SUPPORTED_ASSET_TYPES = ("spice", "pspice")


def _handle_acquire_onsemi_model_in_environment(args: dict, **_kw: Any) -> str:
    """Acquire an official public onsemi SPICE model and return its evidence manifest."""
    part_number = str(args.get("part_number") or "").strip()
    asset_type = str(args.get("asset_type") or "spice").strip().lower()
    if not part_number:
        return tool_error("part_number is required and must be an exact onsemi manufacturer part number.")
    if asset_type not in _SUPPORTED_ASSET_TYPES:
        return tool_error("asset_type must be one of: " + ", ".join(_SUPPORTED_ASSET_TYPES) + ".")

    try:
        result = OnsemiModelAcquirer(_DEFAULT_OUTPUT_DIR).acquire(part_number, asset_type)
    except Exception as exc:  # The tool boundary must always return a Hermes result.
        return tool_error(f"onsemi model acquisition failed: {exc}")
    return tool_result(json.dumps(result.to_dict(), indent=2))


def _handle_acquire_onsemi_model(args: dict, **_kw: Any) -> str:
    return run_plugin_handler(
        "acquire_onsemi_model", "onsemi_model_acquirer.tools", "_handle_acquire_onsemi_model_in_environment", args,
        timeout_seconds=900,
    )


ACQUIRE_ONSEMI_MODEL_SCHEMA: dict[str, Any] = {
    "name": "acquire_onsemi_model",
    "description": (
        "Retrieve a publicly downloadable official onsemi SPICE model for an exact onsemi part "
        "number. It probes onsemi.com direct collateral and model-catalogue URLs only, never "
        "bypasses authentication, licensing, payment, or third-party access controls, and "
        "decides acceptance by content verification only (archives are verified member by "
        "member and encrypted models are rejected). Returns a JSON manifest with status, "
        "reason code, official URLs, saved files, and SHA-256 digests."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "part_number": {"type": "string", "description": "Exact onsemi part number, e.g. 2N7002."},
            "asset_type": {"type": "string", "enum": list(_SUPPORTED_ASSET_TYPES)},
        },
        "required": ["part_number"],
    },
}
