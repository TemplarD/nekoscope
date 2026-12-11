"""Tasks — persistent, entity-linked todo items.

A task is `Entity(kind="task")`; `about` links point from the task to the
entities it concerns. Collectors never delete tasks, so they survive refreshes.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Iterable

from .db import GraphDB
from .groups import slugify
from .models import Edge, Node

TASK_KIND = "task"
ABOUT_EDGE = "about"
STATUSES = {"todo", "doing", "done", "blocked"}
PRIORITIES = {"low", "normal", "high", "critical"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class TaskService:
    def __init__(self, db: GraphDB) -> None:
        self.db = db

    def _targets(self, snapshot: dict[str, Any], task_id: str) -> list[dict[str, Any]]:
        by_id = {node["id"]: node for node in snapshot["nodes"]}
        targets: list[dict[str, Any]] = []
        for edge in snapshot["edges"]:
            if edge["source"] == task_id and edge["kind"] == ABOUT_EDGE:
                target = by_id.get(edge["target"])
                if target is not None:
                    targets.append(
                        {
                            "id": target["id"],
                            "kind": target["kind"],
                            "name": target["name"],
                            "status": target.get("status") or "",
                        }
                    )
        return targets

    def _record(self, node: dict[str, Any], targets: list[dict[str, Any]]) -> dict[str, Any]:
        props = node.get("props") or {}
        return {
            "id": node["id"],
            "name": node["name"],
            "status": node["status"],
            "summary": node["summary"],
            "props": props,
            "priority": props.get("priority", "normal"),
            "due": props.get("due", ""),
            "targets": targets,
            "targets_count": len(targets),
        }

    def _find(self, task_id: str, snapshot: dict[str, Any] | None = None) -> dict[str, Any] | None:
        snap = snapshot or self.db.snapshot()
        targets = self._targets(snap, task_id)
        for node in snap["nodes"]:
            if node["id"] == task_id and node["kind"] == TASK_KIND:
                return self._record(node, targets)
        return None

    def _validate_targets(self, snapshot: dict[str, Any], target_ids: Iterable[str]) -> list[dict[str, Any]]:
        by_id = {node["id"]: node for node in snapshot["nodes"]}
        result: list[dict[str, Any]] = []
        seen: set[str] = set()
        for target_id in target_ids:
            if target_id in seen:
                continue
            seen.add(target_id)
            node = by_id.get(target_id)
            if node is None or node["kind"] == TASK_KIND:
                continue
            result.append(node)
        return result

    def list(self, status: str = "", q: str = "") -> list[dict[str, Any]]:
        snapshot = self.db.snapshot()
        needle = q.strip().lower()
        records: list[dict[str, Any]] = []
        for node in snapshot["nodes"]:
            if node["kind"] != TASK_KIND:
                continue
            if status and node.get("status") != status:
                continue
            if needle and needle not in f"{node.get('name', '')} {node.get('summary', '')}".lower():
                continue
            records.append(self._record(node, self._targets(snapshot, node["id"])))
        records.sort(key=lambda item: item["props"].get("due") or "9999", reverse=False)
        return records

    def get(self, task_id: str) -> dict[str, Any] | None:
        return self._find(task_id)

    def create(
        self,
        title: str,
        description: str = "",
        status: str = "todo",
        priority: str = "normal",
        due: str = "",
        targets: Iterable[str] = (),
        tags: Iterable[str] = (),
    ) -> dict[str, Any]:
        clean_title = title.strip()
        if not clean_title:
            raise ValueError("название задачи не может быть пустым")
        status = status if status in STATUSES else "todo"
        priority = priority if priority in PRIORITIES else "normal"
        snapshot = self.db.snapshot()
        task_ids = {node["id"] for node in snapshot["nodes"]}

        base = f"{TASK_KIND}:{slugify(clean_title, 'task')}"
        task_id = base
        suffix = 2
        while task_id in task_ids:
            task_id = f"{base}-{suffix}"
            suffix += 1

        target_nodes = self._validate_targets(snapshot, targets)
        props = {
            "description": description.strip(),
            "priority": priority,
            "due": due.strip(),
            "tags": [tag.strip() for tag in tags if str(tag).strip()],
            "created_at": _now(),
            "completed_at": _now() if status == "done" else "",
        }
        node = Node(
            id=task_id,
            kind=TASK_KIND,
            name=clean_title,
            status=status,
            summary=description.strip()[:180],
            props=props,
        )
        edges = [
            Edge(source=task_id, target=target["id"], kind=ABOUT_EDGE) for target in target_nodes
        ]
        self.db.upsert_many([node], edges)
        created = self.get(task_id)
        assert created is not None
        return created

    def update(
        self,
        task_id: str,
        title: str | None = None,
        description: str | None = None,
        status: str | None = None,
        priority: str | None = None,
        due: str | None = None,
        targets: Iterable[str] | None = None,
        tags: Iterable[str] | None = None,
    ) -> dict[str, Any]:
        current = self._find(task_id)
        if current is None:
            raise KeyError(task_id)
        snapshot = self.db.snapshot()
        props = dict(current.get("props") or {})
        if description is not None:
            props["description"] = description.strip()
        if priority is not None:
            props["priority"] = priority if priority in PRIORITIES else props.get("priority", "normal")
        if due is not None:
            props["due"] = due.strip()
        if tags is not None:
            props["tags"] = [tag.strip() for tag in tags if str(tag).strip()]
        final_status = status if status in STATUSES else current["status"]
        if final_status == "done" and current["status"] != "done":
            props["completed_at"] = _now()
        if final_status != "done":
            props["completed_at"] = ""
        final_title = (title or current["name"]).strip() or current["name"]

        node = Node(
            id=task_id,
            kind=TASK_KIND,
            name=final_title,
            status=final_status,
            summary=str(props.get("description") or current.get("summary") or "")[:180],
            props=props,
        )
        edges: list[Edge] = []
        if targets is not None:
            target_nodes = self._validate_targets(snapshot, targets)
            current_ids = {item["id"] for item in current["targets"]}
            next_ids = {item["id"] for item in target_nodes}
            for removed in current_ids - next_ids:
                self.db.unlink(task_id, removed, ABOUT_EDGE)
            edges = [
                Edge(source=task_id, target=target["id"], kind=ABOUT_EDGE)
                for target in target_nodes
                if target["id"] not in current_ids
            ]
        self.db.upsert_many([node], edges)
        updated = self.get(task_id)
        assert updated is not None
        return updated

    def delete(self, task_id: str) -> bool:
        if self._find(task_id) is None:
            return False
        self.db.delete_entity(task_id)
        return True
