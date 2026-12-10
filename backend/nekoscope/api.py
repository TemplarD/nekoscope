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
from pydantic import BaseModel, Field, ValidationError

from . import config
from .bus import LiveBus
from .collectors import collect_all
from .copilot import ask_copilot
from .db import GraphDB
from .groups import GroupService
from .models import Edge, Node
from .query import query_snapshot
from .settings import (
    EndpointSettings,
    Settings,
    SettingsStore,
    get_store,
    set_store,
    summarize_validation,
    test_endpoint,
)
from .views import ViewStore
from .wiki import WikiStore


class AskPayload(BaseModel):
    question: str = Field(default="", max_length=4000)


class TestPayload(BaseModel):
    target: str = "all"
    deep: bool = False
    endpoint: dict[str, Any] | None = None
    endpoints: list[dict[str, Any]] | None = None


class ViewPayload(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    view: dict[str, Any]


class WikiPayload(BaseModel):
    content: str = Field(default="", max_length=500_000)


class GroupPayload(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    members: list[str] = Field(default_factory=list)
    color: str = Field(default="#c4a7ff", max_length=24)
    tags: list[str] = Field(default_factory=list)


class GroupPatch(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    members: list[str] | None = None
    color: str | None = Field(default=None, max_length=24)
    tags: list[str] | None = None


def create_app(
    db_path: str | Path | None = None,
    enable_collectors: bool = True,
    settings_path: str | Path | None = None,
    settings_store: SettingsStore | None = None,
    views_dir: str | Path | None = None,
) -> FastAPI:
    if settings_store is not None:
        store = set_store(settings_store)
    elif settings_path is not None:
        store = set_store(SettingsStore(settings_path))
    else:
        store = get_store()
    db = GraphDB(db_path or config.DB_PATH)
    views = ViewStore(views_dir or (config.DATA_DIR / "views"))
    views.ensure_defaults()
    groups = GroupService(db)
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
                    "refresh_s": store.current().server.refresh_seconds,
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
        db.refresh_session_statuses()
        groups.refresh_all()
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
            await asyncio.sleep(max(1.0, store.current().server.refresh_seconds))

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
            "settings": str(store.path),
            "refresh_s": store.current().server.refresh_seconds,
            "collectors": enable_collectors,
        }

    @app.get("/api/graph")
    def graph() -> dict[str, Any]:
        snapshot = db.snapshot()
        snapshot["errors"] = runtime["errors"]
        snapshot["refresh_ms"] = runtime["refresh_ms"]
        return snapshot

    @app.get("/api/query")
    def query(
        kind: str = "",
        status: str = "",
        q: str = "",
        since: str = "",
        until: str = "",
        date_field: str = "",
        limit: int = 500,
    ) -> dict[str, Any]:
        return query_snapshot(
            db.snapshot(),
            kind=kind,
            status=status,
            q=q,
            since=since,
            until=until,
            date_field=date_field,
            limit=limit,
        )

    @app.get("/api/stats")
    def stats() -> dict[str, Any]:
        data = db.stats()
        data["last_refresh"] = runtime["last_refresh"]
        data["refresh_ms"] = runtime["refresh_ms"]
        data["errors"] = runtime["errors"]
        return data

    @app.get("/api/settings")
    def api_settings() -> dict[str, Any]:
        return store.describe()

    @app.put("/api/settings")
    def api_settings_update(payload: dict[str, Any]) -> dict[str, Any]:
        try:
            return store.save(payload)
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=summarize_validation(exc)) from exc

    @app.post("/api/settings/validate")
    def api_settings_validate(payload: dict[str, Any]) -> dict[str, Any]:
        try:
            Settings.model_validate(payload)
        except ValidationError as exc:
            return {"ok": False, "errors": summarize_validation(exc)}
        return {"ok": True, "errors": []}

    @app.post("/api/settings/test")
    async def api_settings_test(payload: TestPayload) -> dict[str, Any]:
        if payload.endpoint:
            try:
                endpoint = EndpointSettings.model_validate(payload.endpoint)
            except ValidationError as exc:
                raise HTTPException(status_code=422, detail=summarize_validation(exc)) from exc
            return {"results": [await test_endpoint(endpoint, deep=payload.deep)]}

        if payload.endpoints:
            results = []
            for item in payload.endpoints[:12]:
                try:
                    endpoint = EndpointSettings.model_validate(item)
                except ValidationError as exc:
                    results.append(
                        {"name": item.get("name", "?"), "ok": False, "error": "validation", "details": summarize_validation(exc)}
                    )
                    continue
                results.append(await test_endpoint(endpoint, deep=payload.deep))
            return {"results": results}

        current = store.current()
        targets = current.ai.endpoints
        if payload.target and payload.target != "all":
            targets = [endpoint for endpoint in targets if endpoint.name == payload.target]
            if not targets:
                raise HTTPException(status_code=404, detail="endpoint not found")
        results = []
        for endpoint in targets[:12]:
            results.append(await test_endpoint(endpoint, deep=payload.deep))
        return {"results": results}

    @app.post("/api/settings/reload")
    def api_settings_reload() -> dict[str, Any]:
        return store.describe()

    @app.get("/api/views")
    def api_views() -> dict[str, Any]:
        return {"views": views.list()}

    @app.put("/api/views")
    def api_views_save(payload: ViewPayload) -> dict[str, Any]:
        try:
            return views.save(payload.name, payload.view)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.delete("/api/views/{view_id}")
    def api_views_delete(view_id: str) -> dict[str, Any]:
        return {"deleted": views.delete(view_id)}

    @app.get("/api/groups")
    def api_groups_list() -> dict[str, Any]:
        return {"groups": groups.list()}

    @app.post("/api/groups")
    def api_groups_create(payload: GroupPayload) -> dict[str, Any]:
        try:
            return groups.create(
                payload.name,
                payload.members,
                color=payload.color,
                tags=payload.tags,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.patch("/api/groups/{group_id}")
    def api_groups_patch(group_id: str, payload: GroupPatch) -> dict[str, Any]:
        try:
            return groups.update(
                group_id,
                name=payload.name,
                member_ids=payload.members,
                color=payload.color,
                tags=payload.tags,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="group not found") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.delete("/api/groups/{group_id}")
    def api_groups_delete(group_id: str) -> dict[str, Any]:
        return {"deleted": groups.delete(group_id)}

    def wiki_store() -> WikiStore:
        return WikiStore(store.current().vault.path)

    @app.get("/api/wiki")
    def api_wiki_list() -> dict[str, Any]:
        return {
            "vault": str(Path(wiki_store().root)),
            "pages": wiki_store().list_pages(),
        }

    @app.get("/api/wiki/{entity_id}")
    def api_wiki_page(entity_id: str) -> dict[str, Any]:
        entity = db.entity(entity_id)
        if entity is None:
            raise HTTPException(status_code=404, detail="entity not found")
        wiki = wiki_store()
        page = wiki.read_page(entity_id, entity, db.neighbors(entity_id))
        page["backlinks"] = wiki.backlinks(entity_id, exclude=page["relative_path"])
        return page

    @app.put("/api/wiki/{entity_id}")
    def api_wiki_save(entity_id: str, payload: WikiPayload) -> dict[str, Any]:
        entity = db.entity(entity_id)
        if entity is None:
            raise HTTPException(status_code=404, detail="entity not found")
        try:
            return wiki_store().save_page(entity_id, str(entity.get("kind", "entity")), payload.content)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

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
