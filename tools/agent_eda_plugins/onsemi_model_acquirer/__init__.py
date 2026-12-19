"""Hermes plugin for publicly downloadable onsemi SPICE models."""

from tools.mode_acquisation.onsemi_model_acquirer.service import OnsemiModelAcquirer

__all__ = ["OnsemiModelAcquirer"]


def register(ctx) -> None:
    """Register the onsemi-only acquisition tool without altering the generic resolver."""
    # Keep the standalone package importable and testable without Hermes on
    # PYTHONPATH; only plugin discovery needs the Hermes tool registry.
    from .tools import ACQUIRE_ONSEMI_MODEL_SCHEMA, _handle_acquire_onsemi_model

    ctx.register_tool(
        name="acquire_onsemi_model",
        toolset="onsemi_model_acquirer",
        schema=ACQUIRE_ONSEMI_MODEL_SCHEMA,
        handler=_handle_acquire_onsemi_model,
        emoji="🔧",
    )
