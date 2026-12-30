"""A malformed required entry must not abort the entire tool declaration batch."""

from copy import deepcopy

import pytest

from agent.moonshot_schema import sanitize_moonshot_tools


@pytest.mark.parametrize("invalid", [None, 0, False, [], {}, ["q"], {"name": "q"}])
def test_required_keeps_named_properties_without_invalid_entries(invalid):
    schema = {
        "type": "object",
        "properties": {
            "q": {"type": "string"},
            "nested": {
                "type": "object",
                "properties": {"p": {"type": "integer"}},
                "required": ["p", invalid, "p", "missing"],
            },
        },
        "required": ["nested", invalid, "q", "nested", "missing"],
    }
    tools = [{"type": "function", "function": {"name": "query", "parameters": schema}}]
    before = deepcopy(tools)
    repaired = sanitize_moonshot_tools(tools)[0]["function"]["parameters"]
    assert repaired["required"] == ["nested", "q"]
    assert repaired["properties"]["nested"]["required"] == ["p"]
    assert tools == before


def test_required_only_constraint_preserves_declared_names():
    schema = {
        "type": "object",
        "properties": {
            "conditional": {"type": "object", "required": ["x", "x", None, []]},
        },
        "required": ["conditional"],
    }
    tools = [{"function": {"name": "query", "parameters": schema}}]
    repaired = sanitize_moonshot_tools(tools)[0]["function"]["parameters"]
    assert repaired["properties"]["conditional"]["required"] == ["x"]


def test_valid_required_order_remains_unchanged():
    schema = {
        "type": "object",
        "properties": {"a": {"type": "string"}, "b": {"type": "integer"}},
        "required": ["b", "a"],
    }
    tools = [{"function": {"name": "query", "parameters": schema}}]
    assert sanitize_moonshot_tools(tools)[0]["function"]["parameters"] == schema
