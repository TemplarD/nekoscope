from __future__ import annotations

from fastapi.testclient import TestClient

from nekoscope.api import create_app


def make_client(tmp_path):
    app = create_app(db_path=tmp_path / "graph.kuzu", enable_collectors=False)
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
