from __future__ import annotations

from fastapi.testclient import TestClient

from nekoscope.api import create_app
from nekoscope.views import ViewStore


def make_client(tmp_path, views_dir=None):
    app = create_app(
        db_path=tmp_path / "graph.kuzu",
        enable_collectors=False,
        settings_path=tmp_path / "config.toml",
        views_dir=views_dir or (tmp_path / "views"),
        audit_path=tmp_path / "audit.jsonl",
        history_path=tmp_path / "history.db",
    )
    return TestClient(app)


def test_health(tmp_path):
    with make_client(tmp_path) as client:
        response = client.get("/api/health")
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "ok"
        assert body["collectors"] is False


def test_graph_and_entity(tmp_path):
    with make_client(tmp_path) as client:
        graph = client.get("/api/graph")
        assert graph.status_code == 200
        assert graph.json()["nodes"] == []

        missing = client.get("/api/entity/does-not-exist")
        assert missing.status_code == 404

        empty_ask = client.post("/api/ask", json={"question": "   "})
        assert empty_ask.status_code == 400


def test_settings_roundtrip(tmp_path):
    with make_client(tmp_path) as client:
        response = client.get("/api/settings")
        assert response.status_code == 200
        body = response.json()
        assert body["values"]["server"]["port"] == 8787

        values = body["values"]
        values["ui"]["clusters"] = False
        updated = client.put("/api/settings", json=values)
        assert updated.status_code == 200
        assert updated.json()["values"]["ui"]["clusters"] is False
        assert (tmp_path / "config.toml").exists()


def test_settings_rejects_duplicate_endpoints(tmp_path):
    with make_client(tmp_path) as client:
        values = client.get("/api/settings").json()["values"]
        values["ai"]["endpoints"].append(dict(values["ai"]["endpoints"][0]))
        response = client.put("/api/settings", json=values)
        assert response.status_code == 422


def test_default_views_seeded_once(tmp_path):
    store = ViewStore(tmp_path / "views")
    store.ensure_defaults()
    assert len(store.list()) == 7
    store.delete("default-groups")
    assert len(store.list()) == 6

    reopened = ViewStore(tmp_path / "views")
    reopened.ensure_defaults()
    assert len(reopened.list()) == 6


def test_processes_and_audit_endpoints(tmp_path):
    with make_client(tmp_path) as client:
        processes = client.get("/api/processes")
        assert processes.status_code == 200
        body = processes.json()
        assert body["processes"] == []
        assert body["policy"]["mode"] == "read-only"

        denied = client.post(
            "/api/actions",
            json={"action": "restart", "unit": "ciadpi.service", "confirm": True},
        )
        assert denied.status_code == 403
        audit = client.get("/api/audit?limit=5").json()
        assert audit["records"][-1]["action"] == "restart"
        assert audit["records"][-1]["ok"] is False
        assert audit["policy"]["read_only"] is True


def test_history_endpoints(tmp_path):
    with make_client(tmp_path) as client:
        history = client.get("/api/history?node_id=unit:missing&limit=5")
        assert history.status_code == 200
        assert history.json()["events"] == []
        series = client.get("/api/history/series?node_id=unit:missing&hours=24")
        assert series.status_code == 200
        assert series.json()["points"] == []


def test_views_roundtrip(tmp_path):
    with make_client(tmp_path, views_dir=tmp_path / "views-roundtrip") as client:
        initial = client.get("/api/views").json()["views"]
        assert len(initial) == 7
        names = {view["name"] for view in initial}
        assert {"Вся ферма", "Активные сессии", "Проблемы", "LLM-стек", "Группы", "Задачи", "Источники"} <= names
        active = next(view for view in initial if view["id"] == "default-active-sessions")
        assert active["view"]["mode"] == "db"
        assert active["view"]["dbFilters"]["status"] == "active"

        saved = client.put(
            "/api/views",
            json={"name": "Health", "view": {"camera": {"k": 1.2}, "hiddenKinds": ["note"]}},
        )
        assert saved.status_code == 200
        record = saved.json()
        assert record["id"] == "health"
        assert record["view"]["camera"]["k"] == 1.2

        listed = client.get("/api/views").json()["views"]
        assert len(listed) == 8

        deleted = client.delete(f"/api/views/{record['id']}")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True
        assert len(client.get("/api/views").json()["views"]) == 7
