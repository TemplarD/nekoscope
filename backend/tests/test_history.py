from __future__ import annotations

from nekoscope.history import HistoryStore
from nekoscope.models import Node


def test_history_records_changes_once(tmp_path):
    store = HistoryStore(tmp_path / "history.db")
    created = Node(id="unit:demo.service", kind="service", name="demo", status="running", summary="a")
    assert store.record({}, [created]) == 1
    assert store.record({"unit:demo.service": {"status": "running", "summary": "a"}}, [created]) == 0
    changed = Node(id="unit:demo.service", kind="service", name="demo", status="failed", summary="b")
    assert store.record({"unit:demo.service": {"status": "running", "summary": "a"}}, [changed]) == 1

    events = store.list("unit:demo.service")
    assert [event["event"] for event in events] == ["status", "created"]
    assert events[0]["detail"] == "running → failed"
    assert len(store.series("unit:demo.service", hours=24)) >= 1
    assert store.list(limit=10)
