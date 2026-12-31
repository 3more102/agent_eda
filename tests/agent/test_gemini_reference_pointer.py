"""Full JSON Schema preparation supports RFC 6901 fragment pointers."""
import copy

import pytest

from agent.gemini_schema import prepare_gemini_tool_parameters


@pytest.mark.parametrize("ref", [
    "#/$defs/Row/anyOf/1",
    "#/%24defs/Row/anyOf/1",
    "#/$defs/k%C3%A9y~1~0/anyOf/1",
    "#%2F%24defs%2FRow%2FanyOf%2F1",
])
def test_fragment_pointer_inlines_array_member(ref):
    union = {"anyOf": [{"type": "integer"}, {"type": "string", "description": "target"}]}
    params = {"type": "object", "properties": {"value": {"$ref": ref, "description": "local"}},
              "$defs": {"Row": union, "kéy/~": union}}
    original = copy.deepcopy(params)
    out = prepare_gemini_tool_parameters(params)
    assert out == {"type": "object", "properties": {"value": {"type": "string", "description": "local"}}}
    assert params == original


@pytest.mark.parametrize("suffix", ["01", "-1", "-", "2", "~2"])
def test_bad_array_pointer_preserves_provider_diagnostic(suffix):
    params = {"type": "object", "properties": {"value": {"$ref": "#/$defs/Row/anyOf/" + suffix}},
              "$defs": {"Row": {"anyOf": [{"type": "integer"}, {"type": "string"}]}}}
    assert prepare_gemini_tool_parameters(params) == params
