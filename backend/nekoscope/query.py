"""Filtering helpers for graph snapshots (sessions by date, kind, status, text)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Iterable

DEFAULT_DATE_FIELDS = ("updated_at", "last_activity_at", "started_at", "created_at")


def parse_dt(value: str | None, end_of_day: bool = False) -> datetime | None:
    if not value:
        return None
    text = str(value).strip()
    try:
        if len(text) == 10:  # YYYY-MM-DD → local midnight / end of day
            parsed = datetime.fromisoformat(text)
            parsed = parsed.replace(
                hour=23, minute=59, second=59, microsecond=999999
            ) if end_of_day else parsed
            return parsed.astimezone()
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone()


def node_dt(node: dict[str, Any], date_field: str = "") -> datetime | None:
    props = node.get("props") or {}
    fields = (date_field,) if date_field else DEFAULT_DATE_FIELDS
    for field in fields:
        if not field:
            continue
        value = props.get(field) or (node.get(field) if field in node else None)
        parsed = parse_dt(value)
        if parsed is not None:
            return parsed
    return None


def _split(value: str) -> set[str]:
    return {item.strip().lower() for item in str(value or "").split(",") if item.strip()}


def query_snapshot(
    snapshot: dict[str, Any],
    kind: str = "",
    status: str = "",
    q: str = "",
    since: str = "",
    until: str = "",
    date_field: str = "",
    limit: int = 500,
) -> dict[str, Any]:
    kinds = _split(kind)
    statuses = _split(status)
    needle = str(q or "").strip().lower()
    start = parse_dt(since)
    end = parse_dt(until, end_of_day=True)
    rows: list[dict[str, Any]] = []
    for node in snapshot.get("nodes", []):
        if kinds and str(node.get("kind", "")).lower() not in kinds:
            continue
        if statuses and str(node.get("status", "")).lower() not in statuses:
            continue
        if needle:
            haystack = " ".join(
                [
                    str(node.get("id", "")),
                    str(node.get("name", "")),
                    str(node.get("summary", "")),
                    str(node.get("kind", "")),
                    str(node.get("status", "")),
                ]
            ).lower()
            if needle not in haystack:
                continue
        ts = node_dt(node, date_field)
        if start is not None or end is not None:
            if ts is None:
                continue
            if start is not None and ts < start:
                continue
            if end is not None and ts > end:
                continue
        row = dict(node)
        if ts is not None:
            row["_dt"] = ts.isoformat(timespec="seconds")
        rows.append(row)

    rows.sort(key=lambda item: item.get("_dt") or "", reverse=True)
    size = max(1, min(int(limit), 2000))
    return {
        "count": len(rows),
        "limit": size,
        "filters": {
            "kind": kind,
            "status": status,
            "q": q,
            "since": since,
            "until": until,
            "date_field": date_field,
        },
        "nodes": rows[:size],
    }
