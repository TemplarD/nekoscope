"""FastAPI app: live graph API, WebSocket updates, copilot endpoint, static UI."""

from __future__ import annotations

import asyncio
import socket
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config
from .bus import LiveBus
from .collectors import collect_all
from .copilot import ask_copilot
from .db import GraphDB
from .models import Edge, Node


class AskPayload(BaseModel):
    question: str = Field(default="", max_length=4000)


def create_app(db_path: str | Path | None = None, enable_collectors: bool = True) -> FastAPI:
    db = GraphDB(db_path or config.DB_PATH)
    bus = LiveBus()
    runtime: dict[str, Any] = {"last_refresh": 0.0, "errors": [], "refresh_ms": 0}

    def collect_once() -> dict[str, Any]:
        started = time.time()
        result = collect_all()
        result.nodes.append(
            Node(
                id="app:nekoscope",
                kind="service",
                name="NekoScope",
                status="up",
                summary=f"живая карта · v{config.VERSION}",
                props={
                    "version": config.VERSION,
                    "refresh_s": config.REFRESH_SECONDS,
                    "db": str(db.path),
                    "web_dir": str(config.WEB_DIR),
                },
            )
        )
        result.edges.append(
            Edge(
                source="app:nekoscope",
                target=f"machine:{socket.gethostname()}",
                kind="runs-on",
            )
        )
        db.upsert_many(result.nodes, result.edges)
        snapshot = db.snapshot()
        snapshot["errors"] = result.errors
        snapshot["refresh_ms"] = int((time.time() - started) * 1000)
        runtime["errors"] = result.errors
        runtime["refresh_ms"] = snapshot["refresh_ms"]
        runtime["last_refresh"] = time.time()
        return snapshot

    async def refresher() -> None:
        while True:
            try:
                snapshot = await asyncio.to_thread(collect_once)
                await bus.broadcast({"type": "snapshot", **snapshot})
            except Exception as exc:  # keep the loop alive no matter what
                runtime["errors"] = [
                    {"collector": "loop", "error": f"{type(exc).__name__}: {exc}"}
                ]
                await bus.broadcast({"type": "error", "error": runtime["errors"][0]["error"]})
            await asyncio.sleep(config.REFRESH_SECONDS)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        task: asyncio.Task | None = None
        if enable_collectors:
            try:
                await asyncio.to_thread(collect_once)
            except Exception:
                pass
            task = asyncio.create_task(refresher())
        try:
            yield
        finally:
            if task is not None:
                task.cancel()

    app = FastAPI(title=config.APP_NAME, version=config.VERSION, lifespan=lifespan)

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "app": config.APP_NAME,
            "version": config.VERSION,
            "status": "ok",
            "db": str(db.path),
            "refresh_s": config.REFRESH_SECONDS,
            "collectors": enable_collectors,
        }

    @app.get("/api/graph")
    def graph() -> dict[str, Any]:
        snapshot = db.snapshot()
        snapshot["errors"] = runtime["errors"]
        snapshot["refresh_ms"] = runtime["refresh_ms"]
        return snapshot

    @app.get("/api/stats")
    def stats() -> dict[str, Any]:
        data = db.stats()
        data["last_refresh"] = runtime["last_refresh"]
        data["refresh_ms"] = runtime["refresh_ms"]
        data["errors"] = runtime["errors"]
        return data

    @app.get("/api/entity/{entity_id}")
    def entity(entity_id: str) -> dict[str, Any]:
        found = db.entity(entity_id)
        if found is None:
            raise HTTPException(status_code=404, detail="entity not found")
        return {"entity": found, "neighbors": db.neighbors(entity_id)}

    @app.post("/api/ask")
    async def ask(payload: AskPayload) -> JSONResponse:
        question = payload.question.strip()
        if not question:
            return JSONResponse({"error": "пустой вопрос"}, status_code=400)
        snapshot = db.snapshot()
        snapshot["errors"] = runtime["errors"]
        answer = await ask_copilot(question, snapshot)
        return JSONResponse(answer)

    @app.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket) -> None:
        await websocket.accept()
        snapshot = db.snapshot()
        snapshot["errors"] = runtime["errors"]
        await websocket.send_json({"type": "snapshot", **snapshot})
        await bus.add(websocket)
        try:
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            await bus.remove(websocket)

    if config.WEB_DIR.is_dir():
        app.mount("/", StaticFiles(directory=str(config.WEB_DIR), html=True), name="web")
    else:

        @app.get("/")
        def root() -> dict[str, str]:
            return {"app": config.APP_NAME, "hint": "web/ не найден — UI не установлен"}

    return app
