"""Hermes plugin for content-verified SPICE model fetches from agent-supplied URLs."""

from tools.mode_acquisation.generic_model_acquirer.service import GenericSpiceFetcher

__all__ = ["GenericSpiceFetcher"]


def register(ctx) -> None:
    """Register the generic URL fetcher without altering the generic resolver."""
    # Keep the standalone package importable and testable without Hermes on
    # PYTHONPATH; only plugin discovery needs the Hermes tool registry.
    from .tools import FETCH_SCHEMA, _handle_fetch_spice_model_from_urls

    ctx.register_tool(
        name="fetch_spice_model_from_urls",
        toolset="generic_model_acquirer",
        schema=FETCH_SCHEMA,
        handler=_handle_fetch_spice_model_from_urls,
        emoji="🔧",
    )
