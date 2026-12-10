from __future__ import annotations

from nekoscope.db import GraphDB
from nekoscope.groups import GroupService
from nekoscope.models import Node


def make_db(tmp_path):
    db = GraphDB(tmp_path / "graph.kuzu")
    db.upsert_many(
        [
            Node(id="svc:a", kind="service", name="A", status="up"),
            Node(id="svc:b", kind="service", name="B", status="stopped"),
            Node(id="llm:1", kind="provider", name="llama :1", status="failed"),
        ],
        [],
    )
    return db


def test_group_lifecycle_and_aggregate_status(tmp_path):
    service = GroupService(make_db(tmp_path))

    group = service.create("night shift", ["svc:a", "svc:b"], tags=["prod", "night"])
    assert group["id"] == "group:night-shift"
    assert group["status"] == "active"
    assert group["members_count"] == 2
    assert group["props"]["tags"] == ["prod", "night"]

    updated = service.update(group["id"], member_ids=["svc:b", "llm:1"])
    assert updated["members_count"] == 2
    assert updated["status"] == "failed"
    assert {item["id"] for item in updated["members"]} == {"svc:b", "llm:1"}

    assert service.delete(group["id"]) is True
    assert service.list() == []
    assert service.get(group["id"]) is None


def test_group_requires_existing_members(tmp_path):
    service = GroupService(make_db(tmp_path))
    try:
        service.create("empty", ["missing"])
    except ValueError as exc:
        assert "участник" in str(exc)
    else:
        raise AssertionError("expected ValueError")


def test_russian_group_name_gets_transliterated_slug(tmp_path):
    service = GroupService(make_db(tmp_path))
    group = service.create("ночная смена", ["svc:a"])
    assert group["id"] == "group:nochnaya-smena"


def test_group_refresh_updates_status(tmp_path):
    db = make_db(tmp_path)
    service = GroupService(db)
    group = service.create("night shift", ["svc:a", "svc:b"])

    db.upsert_many([Node(id="svc:a", kind="service", name="A", status="failed")], [])
    service.refresh_all()

    refreshed = service.get(group["id"])
    assert refreshed is not None
    assert refreshed["status"] == "failed"
