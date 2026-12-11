from __future__ import annotations

from nekoscope.db import GraphDB
from nekoscope.models import Node
from nekoscope.tasks import TaskService


def make_service(tmp_path):
    db = GraphDB(tmp_path / "graph.kuzu")
    db.upsert_many(
        [
            Node(id="llm:8805", kind="provider", name="llama :8805", status="up"),
            Node(id="group:llm", kind="group", name="локальные LLM", status="active"),
        ],
        [],
    )
    return TaskService(db), db


def test_task_lifecycle_with_targets(tmp_path):
    service, db = make_service(tmp_path)
    task = service.create(
        "Проверить qwen4vk",
        description="Посмотреть VRAM и pp",
        priority="high",
        due="2026-12-11",
        targets=["llm:8805"],
        tags=["ops"],
    )
    assert task["id"] == "task:proverit-qwen4vk"
    assert task["status"] == "todo"
    assert task["priority"] == "high"
    assert task["targets"][0]["id"] == "llm:8805"
    assert db.neighbors(task["id"])["out"][0]["edge"] == "about"

    updated = service.update(task["id"], status="done", targets=["llm:8805", "group:llm"])
    assert updated["status"] == "done"
    assert updated["targets_count"] == 2
    assert updated["props"]["completed_at"]

    listed = service.list(status="done")
    assert len(listed) == 1
    assert service.delete(task["id"]) is True
    assert service.list() == []


def test_task_requires_title(tmp_path):
    service, _ = make_service(tmp_path)
    try:
        service.create("   ")
    except ValueError:
        pass
    else:
        raise AssertionError("expected ValueError")
