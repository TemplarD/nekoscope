from __future__ import annotations

from nekoscope.datasources import DatasourceService
from nekoscope.db import GraphDB


def test_datasource_file_check(tmp_path):
    db = GraphDB(tmp_path / "graph.kuzu")
    service = DatasourceService(db)
    source_file = tmp_path / "data.json"
    source_file.write_text("{}", encoding="utf-8")

    source = service.create("Локальный JSON", "file", str(source_file), tags=["fixture"])
    assert source["id"] == "datasource:lokalnyi-json"
    assert source["status"] == "unknown"

    checked = service.check(source["id"])
    assert checked["status"] == "ok"
    assert checked["props"]["latency_ms"] >= 0
    assert checked["props"]["detail"]["size"] == 2

    source_file.unlink()
    missing = service.check(source["id"])
    assert missing["status"] == "missing"

    assert service.delete(source["id"]) is True
    assert service.list() == []


def test_datasource_rejects_empty_target(tmp_path):
    service = DatasourceService(GraphDB(tmp_path / "graph.kuzu"))
    try:
        service.create("x", "url", "  ")
    except ValueError:
        pass
    else:
        raise AssertionError("expected ValueError")
