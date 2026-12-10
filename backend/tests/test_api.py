from __future__ import annotations

from fastapi.testclient import TestClient

from nekoscope.api import create_app


def make_client(tmp_path):
    app = create_app(
        db_path=tmp_path / "graph.kuzu",
        enable_collectors=False,
        settings_path=tmp_path / "config.toml",
        views_dir=tmp_path / "views",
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


def test_views_roundtrip(tmp_path):
    with make_client(tmp_path) as client:
        assert client.get("/api/views").json()["views"] == []

        saved = client.put(
            "/api/views",
            json={"name": "Health", "view": {"camera": {"k": 1.2}, "hiddenKinds": ["note"]}},
        )
        assert saved.status_code == 200
        record = saved.json()
        assert record["id"] == "health"
        assert record["view"]["camera"]["k"] == 1.2

        listed = client.get("/api/views").json()["views"]
        assert len(listed) == 1

        deleted = client.delete(f"/api/views/{record['id']}")
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True
        assert client.get("/api/views").json()["views"] == []
