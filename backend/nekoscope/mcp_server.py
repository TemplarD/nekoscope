"""NekoScope MCP server (stdio).

Exposes read-only maintenance tools to any MCP-capable agent (Hermes, Claude
Desktop, ...). The server is a thin bridge over the local NekoScope HTTP API,
so it never opens the Kuzu database itself and can run next to the app.

Run: `nekoscope-mcp` or `python -m nekoscope.mcp_server`.
"""

from __future__ import annotations

import json
import re
import subprocess
from typing import Any
from urllib.parse import quote

import httpx
from mcp.server.mcpserver import MCPServer

from . import config

server = MCPServer(
    name="nekoscope",
    version=config.VERSION,
    instructions=(
        "Read-only tools for the NekoScope live graph: harnesses, providers, "
        "services, models, sessions and their links. Use them to diagnose the "
        "agent farm before suggesting or performing any change."
    ),
)

_UNIT_RE = re.compile(r"^[A-Za-z0-9_.@:\\-]{1,200}$")


def _api(path: str, params: dict[str, Any] | None = None) -> Any:
    response = httpx.get(config.PUBLIC_URL + path, params=params or {}, timeout=10.0)
    response.raise_for_status()
    return response.json()


def _j(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, indent=2)


def _unit(unit: str) -> str:
    unit = unit.strip()
    if not unit:
        raise ValueError("unit is empty")
    if not _UNIT_RE.match(unit):
        raise ValueError(f"invalid unit name: {unit!r}")
    return unit


@server.tool(description="Краткая сводка живого графа NekoScope: узлы по типам, статусы харнесов, провайдеров и сервисов.")
def graph_overview() -> str:
    graph = _api("/api/graph")
    nodes = graph.get("nodes", [])
    by_kind: dict[str, int] = {}
    statuses: dict[str, int] = {}
    for node in nodes:
        by_kind[node["kind"]] = by_kind.get(node["kind"], 0) + 1
        key = f"{node['kind']}:{node.get('status', '')}"
        statuses[key] = statuses.get(key, 0) + 1
    highlights = [
        {
            "id": node["id"],
            "name": node["name"],
            "status": node.get("status"),
            "summary": node.get("summary"),
        }
        for node in nodes
        if node["kind"] in {"harness", "provider"} or node.get("status") == "failed"
    ][:40]
    return _j(
        {
            "nodes": len(nodes),
            "edges": len(graph.get("edges", [])),
            "kinds": by_kind,
            "statuses": statuses,
            "highlights": highlights,
            "errors": graph.get("errors", []),
        }
    )


@server.tool(description="Список сущностей графа (id, kind, name, status). Фильтр по kind: machine|harness|provider|model|service|session|note|task|project|group|datasource.")
def list_entities(kind: str = "", limit: int = 60) -> str:
    graph = _api("/api/graph")
    items = [
        {
            "id": node["id"],
            "kind": node["kind"],
            "name": node["name"],
            "status": node.get("status", ""),
            "summary": node.get("summary", ""),
        }
        for node in graph.get("nodes", [])
        if not kind or node["kind"] == kind
    ]
    return _j({"count": len(items), "items": items[: max(1, min(limit, 200))]})


@server.tool(description="Детали сущности и её входящие/исходящие связи.")
def entity_details(entity_id: str) -> str:
    data = _api(f"/api/entity/{quote(entity_id, safe='')}")
    return _j(data)


@server.tool(description="Статус systemd-юнита (active/sub/MainPID/описание).")
def service_status(unit: str) -> str:
    unit = _unit(unit)
    shown = subprocess.run(
        ["systemctl", "show", unit, "-p", "ActiveState", "-p", "SubState", "-p", "MainPID", "-p", "Description", "--no-pager"],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    fields: dict[str, str] = {}
    for line in shown.stdout.splitlines():
        key, _, value = line.partition("=")
        if key:
            fields[key] = value
    return _j({"unit": unit, "returncode": shown.returncode, **fields})


@server.tool(description="Последние строки журнала юнита (journalctl, read-only).")
def recent_logs(unit: str = "", lines: int = 40, contains: str = "") -> str:
    count = max(1, min(int(lines), 200))
    cmd = ["journalctl", "--no-pager", "-n", str(count)]
    if unit.strip():
        cmd += ["-u", _unit(unit)]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, check=False)
    output = proc.stdout.splitlines()
    if contains.strip():
        needle = contains.lower()
        output = [line for line in output if needle in line.lower()]
    return _j({"returncode": proc.returncode, "lines": output[-count:], "stderr": proc.stderr[-500:]})


@server.tool(description="Список упавших systemd-юнитов.")
def failed_units() -> str:
    proc = subprocess.run(
        ["systemctl", "list-units", "--state=failed", "--output=json", "--no-pager"],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    try:
        data = json.loads(proc.stdout or "[]")
    except json.JSONDecodeError:
        data = []
    return _j({"returncode": proc.returncode, "units": data})


@server.tool(description="Список процессов сервисов с PID, RSS, CPU и uptime (read-only).")
def list_processes() -> str:
    return _j(_api("/api/processes"))


@server.tool(description="Последние строки журнала процесса/юнита по PID (read-only).")
def process_logs(pid: int, lines: int = 100, contains: str = "") -> str:
    data = _api(
        f"/api/processes/{int(pid)}/logs",
        params={"lines": max(1, min(int(lines), 500)), "q": contains},
    )
    return _j(data)


@server.tool(description="История изменений сущности (создание/статус/описание), read-only.")
def entity_history(node_id: str, limit: int = 50) -> str:
    return _j(_api("/api/history", params={"node_id": node_id, "limit": max(1, min(int(limit), 500))}))


@server.tool(description="Реплей сообщений Hermes-сессии по entity_id (read-only).")
def session_replay(entity_id: str, limit: int = 100) -> str:
    return _j(_api("/api/session-replay", params={"entity_id": entity_id, "limit": max(1, min(int(limit), 500))}))


@server.tool(description="Спросить локальную ИИ-модель Neko о состоянии системы (анализ, без изменений).")
def ask_local_ai(question: str) -> str:
    response = httpx.post(
        config.PUBLIC_URL + "/api/ask",
        json={"question": question},
        timeout=180.0,
    )
    response.raise_for_status()
    return _j(response.json())


def main() -> None:
    server.run(transport="stdio")


if __name__ == "__main__":
    main()
