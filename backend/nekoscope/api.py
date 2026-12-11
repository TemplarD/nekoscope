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
from .actions import ActionError, ActionService, AuditLog
from .bus import LiveBus
from .collectors import collect_all
from .copilot import ask_copilot
from .datasources import DatasourceService
from .db import GraphDB
from .groups import GroupService
from .history import HistoryStore
from .models import Edge, Node
from .processes import ProcessService
from .query import query_snapshot
from .replay import SessionReplay
from .search import SearchIndex
from .tasks import TaskService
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


class TaskPayload(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=4000)
    status: str = "todo"
    priority: str = "normal"
    due: str = Field(default="", max_length=40)
    targets: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    status: str | None = None
    priority: str | None = None
    due: str | None = Field(default=None, max_length=40)
    targets: list[str] | None = None
    tags: list[str] | None = None


class DatasourcePayload(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    source_type: str = "url"
    target: str = Field(min_length=1, max_length=2000)
    tags: list[str] = Field(default_factory=list)


class DatasourcePatch(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    source_type: str | None = None
    target: str | None = Field(default=None, max_length=2000)
    tags: list[str] | None = None


class ActionPayload(BaseModel):
    action: str = Field(min_length=1, max_length=20)
    unit: str = Field(min_length=1, max_length=200)
    confirm: bool = False
    actor: str = Field(default="ui", max_length=80)


def create_app(
    db_path: str | Path | None = None,
    enable_collectors: bool = True,
    settings_path: str | Path | None = None,
    settings_store: SettingsStore | None = None,
    views_dir: str | Path | None = None,
    audit_path: str | Path | None = None,
    history_path: str | Path | None = None,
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
    tasks = TaskService(db)
    datasources = DatasourceService(db)
    processes = ProcessService(db)
    audit = AuditLog(audit_path or (config.DATA_DIR / "audit.jsonl"))
    actions = ActionService(audit)
    history = HistoryStore(history_path or (config.DATA_DIR / "history.db"))
    replay = SessionReplay(db)
    bus = LiveBus()
    runtime: dict[str, Any] = {"last_refresh": 0.0, "errors": [], "refresh_ms": 0}

    def collect_once() -> dict[str, Any]:
        started = time.time()
        before = {node["id"]: node for node in db.snapshot()["nodes"]}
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
        history.record(before, result.nodes)
        history.seed(result.nodes)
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
            "policy": store.current().permissions.mode,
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

    @app.get("/api/search")
    def search(q: str = "", limit: int = 20, semantic: bool = False) -> dict[str, Any]:
        query_text = q.strip()
        index = SearchIndex(config.DATA_DIR / "search.db", store.current().vault.path)
        used_semantic = False
        results: list[dict[str, Any]] = []
        if query_text and semantic:
            ai = store.current().ai
            endpoint = next((item for item in ai.endpoints if item.role == "embeddings"), None)
            base = endpoint.base_url if endpoint else "http://127.0.0.1:8804"
            model = (endpoint.model if endpoint else "") or "embeddinggemma-2-F16"
            try:
                results = index.semantic(query_text, base, model, limit=limit)
                used_semantic = True
            except Exception:
                results = index.search(query_text, limit=limit)
        else:
            results = index.search(query_text, limit=limit)
        entities = query_snapshot(db.snapshot(), q=query_text, limit=min(max(limit, 1), 20))[
            "nodes"
        ] if query_text else []
        return {
            "query": query_text,
            "semantic": used_semantic,
            "results": results,
            "entities": [
                {
                    "id": node["id"],
                    "kind": node["kind"],
                    "name": node["name"],
                    "status": node.get("status", ""),
                }
                for node in entities
            ],
        }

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

    @app.get("/api/tasks")
    def api_tasks_list(status: str = "", q: str = "") -> dict[str, Any]:
        return {"tasks": tasks.list(status=status, q=q)}

    @app.post("/api/tasks")
    def api_tasks_create(payload: TaskPayload) -> dict[str, Any]:
        try:
            return tasks.create(
                payload.title,
                description=payload.description,
                status=payload.status,
                priority=payload.priority,
                due=payload.due,
                targets=payload.targets,
                tags=payload.tags,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.patch("/api/tasks/{task_id}")
    def api_tasks_patch(task_id: str, payload: TaskPatch) -> dict[str, Any]:
        try:
            return tasks.update(
                task_id,
                title=payload.title,
                description=payload.description,
                status=payload.status,
                priority=payload.priority,
                due=payload.due,
                targets=payload.targets,
                tags=payload.tags,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="task not found") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.delete("/api/tasks/{task_id}")
    def api_tasks_delete(task_id: str) -> dict[str, Any]:
        return {"deleted": tasks.delete(task_id)}

    @app.get("/api/datasources")
    def api_datasources_list(q: str = "") -> dict[str, Any]:
        return {"datasources": datasources.list(q=q)}

    @app.post("/api/datasources")
    def api_datasources_create(payload: DatasourcePayload) -> dict[str, Any]:
        try:
            return datasources.create(
                payload.name,
                payload.source_type,
                payload.target,
                tags=payload.tags,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.patch("/api/datasources/{source_id}")
    def api_datasources_patch(source_id: str, payload: DatasourcePatch) -> dict[str, Any]:
        try:
            return datasources.update(
                source_id,
                name=payload.name,
                source_type=payload.source_type,
                target=payload.target,
                tags=payload.tags,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="datasource not found") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.post("/api/datasources/{source_id}/check")
    def api_datasources_check(source_id: str) -> dict[str, Any]:
        try:
            return datasources.check(source_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="datasource not found") from exc

    @app.delete("/api/datasources/{source_id}")
    def api_datasources_delete(source_id: str) -> dict[str, Any]:
        return {"deleted": datasources.delete(source_id)}

    # -- processes / actions -------------------------------------------------

    @app.get("/api/processes")
    def api_processes() -> dict[str, Any]:
        return processes.list()

    @app.get("/api/processes/{pid}")
    def api_process(pid: int) -> dict[str, Any]:
        try:
            return processes.detail(pid)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="process not found") from exc

    @app.get("/api/processes/{pid}/logs")
    def api_process_logs(pid: int, lines: int = 200, q: str = "") -> dict[str, Any]:
        return processes.logs(pid, lines=lines, q=q)

    @app.get("/api/processes/{pid}/sessions")
    def api_process_sessions(pid: int) -> dict[str, Any]:
        return processes.sessions(pid)

    @app.post("/api/actions")
    def api_action(payload: ActionPayload) -> dict[str, Any]:
        try:
            return actions.perform(
                payload.action,
                payload.unit,
                confirm=payload.confirm,
                actor=payload.actor,
            )
        except ActionError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    @app.get("/api/audit")
    def api_audit(limit: int = 100) -> dict[str, Any]:
        return {"records": audit.tail(limit), "policy": actions.policy()}

    @app.get("/api/history")
    def api_history(node_id: str = "", limit: int = 100) -> dict[str, Any]:
        return {"events": history.list(node_id=node_id, limit=limit)}

    @app.get("/api/history/series")
    def api_history_series(node_id: str, hours: int = 24) -> dict[str, Any]:
        return {"node_id": node_id, "hours": hours, "points": history.series(node_id, hours)}

    @app.get("/api/session-replay")
    def api_session_replay(entity_id: str, limit: int = 200) -> dict[str, Any]:
        try:
            return replay.messages(entity_id, limit=limit)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="session not found") from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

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
