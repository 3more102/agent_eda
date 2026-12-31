"""Distinct logical streamed calls must retain distinct accumulator slots."""
from types import SimpleNamespace

from agent.chat_completion_helpers_tool_calls import _ToolCallAccumulator


def test_generated_slot_does_not_capture_later_provider_index():
    acc = _ToolCallAccumulator()
    deltas = [
        (0, "first", "sample", '{"value":1}'),
        (0, "second", "sample", '{"value":'),
        (1, "third", "other", '{"value":'),
        (0, "second", None, '2}'),
        (1, "third", None, '3}'),
    ]
    notifications = [acc.feed(SimpleNamespace(
        index=index, id=call_id, function=SimpleNamespace(name=name, arguments=args)
    )) for index, call_id, name, args in deltas]
    assert [(item["id"], item["function"]) for _, item in sorted(acc.materialize().items())] == [
        ("first", {"name": "sample", "arguments": '{"value":1}'}),
        ("second", {"name": "sample", "arguments": '{"value":2}'}),
        ("third", {"name": "other", "arguments": '{"value":3}'}),
    ]
    assert notifications == ["sample", "sample", "other", None, None]


def test_distinct_raw_indices_still_materialize_in_native_index_order():
    acc = _ToolCallAccumulator()
    for index in (3, 1, 0, 2):
        acc.feed(SimpleNamespace(index=index, id=str(index),
            function=SimpleNamespace(name="sample", arguments="{}")))
    assert [entry["id"] for _, entry in sorted(acc.materialize().items())] == ["0", "1", "2", "3"]
