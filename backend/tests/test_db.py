from __future__ import annotations

from nekoscope.db import GraphDB
from nekoscope.models import Edge, Node


def test_roundtrip(tmp_path):
    db = GraphDB(tmp_path / "graph.kuzu")
    db.upsert_many(
        [
            Node(id="a", kind="x", name="A", status="up", summary="alpha", props={"n": 1}),
            Node(id="b", kind="y", name="B", status="down"),
        ],
        [Edge(source="a", target="b", kind="uses", props={"why": "test"})],
    )

    snapshot = db.snapshot()
    assert {node["id"] for node in snapshot["nodes"]} == {"a", "b"}
    assert len(snapshot["edges"]) == 1
    assert snapshot["edges"][0]["kind"] == "uses"

    entity = db.entity("a")
    assert entity is not None
    assert entity["name"] == "A"
    assert entity["props"] == {"n": 1}

    neighbors = db.neighbors("a")
    assert any(item["id"] == "b" for item in neighbors["out"])
    assert neighbors["in"] == []

    stats = db.stats()
    assert stats["nodes"] == 2
    assert stats["edges"] == 1


def test_upsert_updates_in_place(tmp_path):
    db = GraphDB(tmp_path / "graph.kuzu")
    db.upsert_many([Node(id="a", kind="x", name="A", status="up")], [])
    db.upsert_many([Node(id="a", kind="x", name="A2", status="down")], [])

    entity = db.entity("a")
    assert entity["name"] == "A2"
    assert entity["status"] == "down"
    assert db.snapshot()["count"] == 1
