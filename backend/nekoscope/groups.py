"""Informational groups — persistent, user-curated sets of entities.

A group is a regular `Entity` with `kind = "group"`; membership is a
`member-of` link from each member to the group. Collectors never delete
groups because they only upsert observed entities, so groups survive refreshes.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Iterable

from .db import GraphDB
from .models import Edge, Node

GROUP_KIND = "group"
MEMBER_EDGE = "member-of"
ACTIVE_STATUSES = {"up", "running", "active", "served", "serving", "configured", "ok", "in-use"}
FAILED_STATUSES = {"down", "failed", "error", "missing"}
STOPPED_STATUSES = {"stopped", "idle", "sleeping", "offline", "exited", "closed"}

_TRANSLIT = str.maketrans(
    {
        "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
        "ж": "zh", "з": "z", "и": "i", "й": "i", "к": "k", "л": "l", "м": "m",
        "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
        "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
        "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
        "і": "i", "ї": "yi", "є": "ye", "ґ": "g",
    }
)


def slugify(value: str, fallback: str = "group") -> str:
    text = re.sub(r"[^a-z0-9]+", "-", str(value).lower().translate(_TRANSLIT)).strip("-")
    return text[:60] or fallback


def aggregate_status(members: Iterable[dict[str, Any]]) -> str:
    statuses = [str(member.get("status") or "").lower() for member in members]
    if not statuses:
        return "empty"
    if any(status in FAILED_STATUSES for status in statuses):
        return "failed"
    if any(status in ACTIVE_STATUSES for status in statuses):
        return "active"
    if all(status in STOPPED_STATUSES for status in statuses):
        return "stopped"
    return "unknown"


def _plural(count: int, one: str, few: str, many: str) -> str:
    abs_value = abs(count) % 100
    last = abs_value % 10
    if 10 < abs_value < 20:
        return many
    if last == 1:
        return one
    if 2 <= last <= 4:
        return few
    return many


class GroupService:
    def __init__(self, db: GraphDB) -> None:
        self.db = db

    # -- helpers --------------------------------------------------------------

    @staticmethod
    def _member_map(snapshot: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
        by_id = {node["id"]: node for node in snapshot["nodes"]}
        members: dict[str, list[dict[str, Any]]] = {}
        for edge in snapshot["edges"]:
            if edge["kind"] != MEMBER_EDGE:
                continue
            group_id = edge["target"]
            member = by_id.get(edge["source"])
            if member is not None and member["kind"] != GROUP_KIND:
                members.setdefault(group_id, []).append(member)
        for items in members.values():
            items.sort(key=lambda item: (item["kind"], item["name"].lower()))
        return members

    @classmethod
    def _record(cls, node: dict[str, Any], members: list[dict[str, Any]]) -> dict[str, Any]:
        active = sum(
            1 for member in members if str(member.get("status") or "").lower() in ACTIVE_STATUSES
        )
        return {
            "id": node["id"],
            "name": node["name"],
            "status": node["status"],
            "summary": node["summary"],
            "props": node.get("props") or {},
            "members": [
                {
                    "id": member["id"],
                    "kind": member["kind"],
                    "name": member["name"],
                    "status": member.get("status") or "",
                }
                for member in members
            ],
            "members_count": len(members),
            "active_count": active,
        }

    def _find(self, group_id: str, snapshot: dict[str, Any] | None = None) -> dict[str, Any] | None:
        snap = snapshot or self.db.snapshot()
        members = self._member_map(snap).get(group_id, [])
        for node in snap["nodes"]:
            if node["id"] == group_id and node["kind"] == GROUP_KIND:
                return self._record(node, members)
        return None

    def _validate_members(self, snapshot: dict[str, Any], member_ids: Iterable[str]) -> list[dict[str, Any]]:
        by_id = {node["id"]: node for node in snapshot["nodes"]}
        result: list[dict[str, Any]] = []
        seen: set[str] = set()
        for member_id in member_ids:
            if member_id in seen:
                continue
            seen.add(member_id)
            node = by_id.get(member_id)
            if node is None or node["kind"] == GROUP_KIND:
                continue
            result.append(node)
        if not result:
            raise ValueError("нужен хотя бы один существующий участник")
        return result

    @staticmethod
    def _summary(members: list[dict[str, Any]]) -> str:
        active = sum(
            1 for member in members if str(member.get("status") or "").lower() in ACTIVE_STATUSES
        )
        word = _plural(len(members), "участник", "участника", "участников")
        return f"{len(members)} {word} · активны {active}"

    def _node(self, group_id: str, name: str, members: list[dict[str, Any]], props: dict[str, Any]) -> Node:
        merged = dict(props)
        merged["members_count"] = len(members)
        merged["active_count"] = sum(
            1 for member in members if str(member.get("status") or "").lower() in ACTIVE_STATUSES
        )
        return Node(
            id=group_id,
            kind=GROUP_KIND,
            name=name,
            status=aggregate_status(members),
            summary=self._summary(members),
            props=merged,
        )

    # -- public API -----------------------------------------------------------

    def list(self) -> list[dict[str, Any]]:
        snapshot = self.db.snapshot()
        members = self._member_map(snapshot)
        return [
            self._record(node, members.get(node["id"], []))
            for node in snapshot["nodes"]
            if node["kind"] == GROUP_KIND
        ]

    def get(self, group_id: str) -> dict[str, Any] | None:
        return self._find(group_id)

    def create(
        self,
        name: str,
        member_ids: Iterable[str],
        color: str = "#c4a7ff",
        tags: Iterable[str] | None = None,
    ) -> dict[str, Any]:
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("имя группы не может быть пустым")
        snapshot = self.db.snapshot()
        members = self._validate_members(snapshot, member_ids)
        existing_ids = {node["id"] for node in snapshot["nodes"]}

        base = f"{GROUP_KIND}:{slugify(clean_name)}"
        group_id = base
        suffix = 2
        while group_id in existing_ids:
            group_id = f"{base}-{suffix}"
            suffix += 1

        props = {
            "color": color or "#c4a7ff",
            "tags": [tag.strip() for tag in (tags or []) if str(tag).strip()],
            "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "curated": True,
        }
        node = self._node(group_id, clean_name, members, props)
        edges = [Edge(source=member["id"], target=group_id, kind=MEMBER_EDGE) for member in members]
        self.db.upsert_many([node], edges)
        created = self.get(group_id)
        assert created is not None
        return created

    def update(
        self,
        group_id: str,
        name: str | None = None,
        member_ids: Iterable[str] | None = None,
        color: str | None = None,
        tags: Iterable[str] | None = None,
    ) -> dict[str, Any]:
        current = self._find(group_id)
        if current is None:
            raise KeyError(group_id)
        snapshot = self.db.snapshot()
        if member_ids is None:
            members = self._validate_members(snapshot, [item["id"] for item in current["members"]])
        else:
            members = self._validate_members(snapshot, member_ids)
        props = dict(current.get("props") or {})
        if color is not None:
            props["color"] = color or "#c4a7ff"
        if tags is not None:
            props["tags"] = [tag.strip() for tag in tags if str(tag).strip()]
        final_name = (name or current["name"]).strip() or current["name"]
        node = self._node(group_id, final_name, members, props)

        if member_ids is not None:
            current_ids = {item["id"] for item in current["members"]}
            next_ids = {item["id"] for item in members}
            for removed in current_ids - next_ids:
                self.db.unlink(removed, group_id, MEMBER_EDGE)
            edges = [
                Edge(source=member["id"], target=group_id, kind=MEMBER_EDGE)
                for member in members
                if member["id"] not in current_ids
            ]
        else:
            edges = []
        self.db.upsert_many([node], edges)
        updated = self.get(group_id)
        assert updated is not None
        return updated

    def delete(self, group_id: str) -> bool:
        current = self._find(group_id)
        if current is None:
            return False
        self.db.delete_entity(group_id)
        return True

    def refresh_all(self) -> None:
        """Recompute aggregated status/summary after a collector pass."""
        snapshot = self.db.snapshot()
        members = self._member_map(snapshot)
        for node in snapshot["nodes"]:
            if node["kind"] != GROUP_KIND:
                continue
            group_members = members.get(node["id"], [])
            props = dict(node.get("props") or {})
            updated = self._node(node["id"], node["name"], group_members, props)
            if (
                updated.status != node["status"]
                or updated.summary != node["summary"]
                or updated.props != node.get("props")
            ):
                self.db.upsert_many([updated], [])
