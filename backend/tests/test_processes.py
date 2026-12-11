from __future__ import annotations

import os

from nekoscope.db import GraphDB
from nekoscope.models import Node
from nekoscope.processes import ProcessService


def test_process_list_and_detail(tmp_path):
    db = GraphDB(tmp_path / "graph.kuzu")
    db.upsert_many(
        [
            Node(
                id="unit:pytest.service",
                kind="service",
                name="pytest.service",
                status="running",
                props={"unit": "pytest.service", "pid": os.getpid()},
            )
        ],
        [],
    )
    service = ProcessService(db)
    listing = service.list()
    pids = [item["pid"] for item in listing["processes"]]
    assert os.getpid() in pids
    assert listing["policy"]["mode"] == "read-only"
    detail = service.detail(os.getpid())
    assert detail["entity_id"] == "unit:pytest.service"
    assert detail["rss_mb"] > 0
    assert detail["name"]
    assert detail["policy"]["read_only"] is True


def test_process_missing(tmp_path):
    db = GraphDB(tmp_path / "graph.kuzu")
    service = ProcessService(db)
    try:
        service.detail(999999)
    except KeyError:
        pass
    else:
        raise AssertionError("expected KeyError")
