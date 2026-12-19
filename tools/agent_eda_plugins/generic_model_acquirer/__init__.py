"""Hermes plugin for content-verified SPICE model fetches from agent-supplied URLs."""

__all__ = ["register"]


def register(ctx) -> None:
    """Register the generic URL fetcher without altering the generic resolver."""
    # Import inside register so the package stays importable without Hermes on
    # PYTHONPATH; only plugin discovery needs the Hermes tool registry.
    from .tools import FETCH_SCHEMA, _handle_fetch_spice_model_from_urls

    ctx.register_tool(
        name="fetch_spice_model_from_urls",
        toolset="generic_model_acquirer",
        schema=FETCH_SCHEMA,
        handler=_handle_fetch_spice_model_from_urls,
        emoji="🔧",
    )
