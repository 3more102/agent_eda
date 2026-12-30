"""Infer the scalar type from a surviving Moonshot enum value."""

from copy import deepcopy

import pytest

from agent.moonshot_schema import sanitize_moonshot_tools


@pytest.mark.parametrize("prefix", [[None], [""], [None, "", None]])
@pytest.mark.parametrize(
    ("values", "kind"),
    [([0, 5, 17], "integer"), ([False, True], "boolean"), ([1.25, 2.5], "number"), (["small", "large"], "string")],
)
def test_enum_inference_ignores_removed_values(prefix, values, kind):
    node = {"enum": [*prefix, *values]}
    schema = {
        "type": "object",
        "properties": {
            "mode": node,
            "examples": {"type": "array", "items": node},
        },
        "$defs": {"Choice": node},
    }
    tools = [{"type": "function", "function": {"name": "select", "parameters": schema}}]
    original = deepcopy(tools)
    repaired = sanitize_moonshot_tools(tools)[0]["function"]["parameters"]
    expected = {"type": kind, "enum": values}
    assert repaired["properties"]["mode"] == expected
    assert repaired["properties"]["examples"]["items"] == expected
    assert repaired["$defs"]["Choice"] == expected
    assert tools == original


@pytest.mark.parametrize(
    ("node", "expected"),
    [
        ({"enum": [None, ""]}, {"type": "string"}),
        ({"enum": [False, True]}, {"type": "boolean", "enum": [False, True]}),
        ({"enum": [0, 1]}, {"type": "integer", "enum": [0, 1]}),
        ({"type": "number", "enum": [None, "", 0, 1.25]}, {"type": "number", "enum": [0, 1.25]}),
        ({"enum": [1, None, 2]}, {"type": "integer", "enum": [1, 2]}),
    ],
)
def test_enum_controls(node, expected):
    tools = [{"function": {"name": "select", "parameters": {"properties": {"choice": node}}}}]
    out = sanitize_moonshot_tools(tools)[0]["function"]["parameters"]
    assert out["properties"]["choice"] == expected
