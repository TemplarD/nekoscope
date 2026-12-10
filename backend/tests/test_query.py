from __future__ import annotations

from datetime import datetime, timedelta

from nekoscope.copilot import summarize_graph
from nekoscope.db import GraphDB
from nekoscope.models import Node
from nekoscope.query import query_snapshot


def iso(dt):
    return dt.isoformat(timespec="seconds")


def make_snapshot():
    now = datetime.now().astimezone()
    yesterday = now - timedelta(days=1)
    return {
        "nodes": [
            {
                "id": "session:a",
                "kind": "session",
                "name": "today active",
                "status": "active",
                "props": {"last_activity_at": iso(now), "started_at": iso(now), "profile": "harem"},
            },
            {
                "id": "session:b",
                "kind": "session",
                "name": "yesterday active",
                "status": "idle",
                "props": {"last_activity_at": iso(yesterday), "started_at": iso(yesterday), "profile": "default"},
            },
            {
                "id": "svc:x",
                "kind": "service",
                "name": "unit x",
                "status": "failed",
                "props": {},
            },
        ],
        "edges": [],
    }


def test_query_filters_sessions_by_date_and_status():
    now = datetime.now().astimezone()
    snapshot = make_snapshot()
    result = query_snapshot(
        snapshot,
        kind="session",
        status="active",
        since=now.date().isoformat(),
        until=now.date().isoformat(),
    )
    assert result["count"] == 1
    assert result["nodes"][0]["id"] == "session:a"
    assert result["nodes"][0]["_dt"]


def test_query_text_and_kind_filters():
    result = query_snapshot(make_snapshot(), kind="service", q="failed")
    assert result["count"] == 1
    result = query_snapshot(make_snapshot(), kind="service", q="unit")
    assert result["count"] == 1


def test_copilot_digest_has_current_time_and_session_dates():
    digest = summarize_graph(make_snapshot())
    assert "Сейчас:" in digest
    assert "последняя_активность=" in digest
    assert "today active" in digest
    assert "Сессии с активностью сегодня" in digest


def test_stale_active_session_is_demoted(tmp_path):
    db = GraphDB(tmp_path / "graph.kuzu")
    old = datetime.now().astimezone() - timedelta(hours=5)
    db.upsert_many(
        [
            Node(
                id="session:old",
                kind="session",
                name="old",
                status="active",
                props={"last_activity_at": iso(old)},
            )
        ],
        [],
    )
    assert db.refresh_session_statuses() == 1
    node = db.entity("session:old")
    assert node is not None
    assert node["status"] == "idle"
    assert node["props"]["stale"] is True
