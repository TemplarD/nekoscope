"""llama.cpp / OpenAI-compatible local model servers.

Each endpoint becomes a `provider` node; the model it serves becomes a `model`
node. When the process can be found in /proc, pid and RSS are attached.
"""

from __future__ import annotations

import socket
from pathlib import Path
from typing import Any

import httpx

from ..models import CollectResult, Edge, Node
from ..settings import get_store


def _deep_find(obj: Any, key: str) -> Any:
    stack = [obj]
    while stack:
        current = stack.pop()
        if isinstance(current, dict):
            for k, value in current.items():
                if k == key:
                    return value
                if isinstance(value, (dict, list)):
                    stack.append(value)
        elif isinstance(current, list):
            stack.extend(current)
    return None


def _short_model(name: str) -> str:
    tail = name.replace("\\", "/").rstrip("/").split("/")[-1]
    return tail[:-5] if tail.lower().endswith(".gguf") else tail


def _proc_for_port(port: int) -> tuple[int, int] | None:
    marker = f"--port {port}"
    marker_eq = f"--port={port}"
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            raw = (entry / "cmdline").read_bytes()
        except OSError:
            continue
        if b"llama-server" not in raw:
            continue
        args = [chunk.decode(errors="replace") for chunk in raw.split(b"\0") if chunk]
        joined = " ".join(args)
        if marker not in joined and marker_eq not in joined:
            continue
        pid = int(entry.name)
        rss_kb = 0
        try:
            for line in (entry / "status").read_text().splitlines():
                if line.startswith("VmRSS:"):
                    rss_kb = int(line.split()[1])
                    break
        except OSError:
            pass
        return pid, round(rss_kb / 1024)
    return None


def _probe(port: int) -> dict[str, Any]:
    base = f"http://127.0.0.1:{port}"
    out: dict[str, Any] = {
        "endpoint": base,
        "healthy": False,
        "models": [],
        "n_ctx": None,
        "slots": None,
        "model_path": "",
        "error": "",
    }
    client = httpx.Client(timeout=2.0)
    try:
        health = client.get(base + "/health")
        out["healthy"] = health.status_code == 200
    except httpx.HTTPError as exc:
        out["error"] = f"{type(exc).__name__}: {exc}"
        client.close()
        return out

    if out["healthy"]:
        try:
            models = client.get(base + "/v1/models").json()
            entries = models.get("data") or models.get("models") or []
            for item in entries[:3]:
                model_id = item.get("id") or item.get("model") or item.get("name") or ""
                if model_id:
                    out["models"].append(
                        {
                            "id": model_id,
                            "short": _short_model(model_id),
                            "capabilities": item.get("capabilities") or [],
                        }
                    )
        except (httpx.HTTPError, ValueError):
            pass
        try:
            props = client.get(base + "/props").json()
            out["n_ctx"] = _deep_find(props, "n_ctx")
            out["slots"] = _deep_find(props, "total_slots")
            out["model_path"] = str(_deep_find(props, "model_path") or "")
        except (httpx.HTTPError, ValueError):
            pass
    client.close()
    return out


def collect() -> CollectResult:
    host = socket.gethostname()
    nodes: list[Node] = []
    edges: list[Edge] = []

    for port in get_store().current().collectors.llama_ports:
        info = _probe(port)
        procs = _proc_for_port(port) if info["healthy"] else None
        models = info["models"]
        primary = models[0]["short"] if models else ""
        summary = primary or ("не отвечает" if not info["healthy"] else "модель не объявлена")
        if primary and info["n_ctx"]:
            summary = f"{primary} · {info['n_ctx'] // 1024}k ctx"

        nodes.append(
            Node(
                id=f"llm:{port}",
                kind="provider",
                name=f"llama.cpp :{port}",
                status="up" if info["healthy"] else "down",
                summary=summary,
                props={
                    "port": port,
                    "endpoint": info["endpoint"],
                    "model_id": models[0]["id"] if models else "",
                    "model_path": info["model_path"],
                    "n_ctx": info["n_ctx"],
                    "slots": info["slots"],
                    "pid": procs[0] if procs else None,
                    "rss_mb": procs[1] if procs else None,
                    "error": info["error"],
                },
            )
        )
        edges.append(Edge(source=f"llm:{port}", target=f"machine:{host}", kind="runs-on"))
        for model in models:
            model_id = f"model:{model['short']}"
            nodes.append(
                Node(
                    id=model_id,
                    kind="model",
                    name=model["short"],
                    status="served",
                    summary=", ".join(model["capabilities"]) or "local GGUF",
                    props={
                        "model_id": model["id"],
                        "capabilities": model["capabilities"],
                        "provider_port": port,
                    },
                )
            )
            edges.append(Edge(source=f"llm:{port}", target=model_id, kind="serves"))

    return CollectResult(nodes=nodes, edges=edges)
