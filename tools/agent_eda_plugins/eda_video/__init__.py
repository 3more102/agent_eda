"""Register independent Agent-EDA code-to-video presentation utilities."""

from __future__ import annotations


def register(ctx):
    from .tools import SCHEMA, handle

    ctx.register_tool(
        name="eda_video_tool",
        toolset="eda_video",
        schema=SCHEMA,
        handler=handle,
        emoji="🎬",
    )
