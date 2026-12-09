"""Neko's built-in copilot: local llama.cpp models over an OpenAI-compatible API.

Stage 1 is read-only: the model receives a compact digest of the live graph and
answers questions about it. No actions, no hidden state.
"""

from __future__ import annotations

import logging
import os
from typing import Any

import httpx

from .settings import EndpointSettings, get_store

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """Ты — Neko, локальный ассистент системы NekoScope: живой карты агентской фермы.
Тебе дают срез графа: узлы (harness/provider/model/service/session/machine), их статусы и связи.
Правила:
- отвечай по-русски, кратко и по делу;
- опирайся только на данные из контекста, не выдумывай сущности;
- если чего-то нет в контексте — так и скажи;
- предлагай конкретные шаги диагностики (какие юниты/порты/сессии проверить);
- у тебя нет прав менять систему на этом этапе: только анализ и рекомендации."""


def summarize_graph(snapshot: dict[str, Any]) -> str:
    """Turn the graph into a compact text digest for the LLM."""
    nodes = snapshot.get("nodes", [])
    edges = snapshot.get("edges", [])
    by_kind: dict[str, list[dict]] = {}
    for node in nodes:
        by_kind.setdefault(node.get("kind", "?"), []).append(node)

    lines: list[str] = [
        f"Узлов: {len(nodes)}, связей: {len(edges)}.",
        "Состав: " + ", ".join(f"{kind}={len(items)}" for kind, items in sorted(by_kind.items())),
    ]

    harnesses = by_kind.get("harness", [])
    if harnesses:
        lines.append("Харнесы:")
        for node in harnesses[:8]:
            props = node.get("props", {})
            lines.append(
                f"- {node['name']}: статус={node.get('status')}, "
                f"сессий={props.get('sessions_total')} (активных {props.get('sessions_active')}), "
                f"сообщений={props.get('messages_total')}, gateway_pid_alive={props.get('pid_alive')}"
            )

    providers = by_kind.get("provider", [])
    if providers:
        lines.append("Провайдеры/LLM-эндпоинты:")
        for node in providers[:12]:
            lines.append(f"- {node['name']}: {node.get('status')} · {node.get('summary', '')}")

    services = by_kind.get("service", [])
    failed = [n for n in services if n.get("status") == "failed"]
    if failed:
        lines.append("Упавшие юниты:")
        for node in failed[:10]:
            lines.append(f"- {node['name']}: {node.get('summary', '')}")

    sessions = by_kind.get("session", [])
    active = [n for n in sessions if n.get("status") == "active"]
    if active:
        lines.append("Активные сессии:")
        for node in active[:10]:
            props = node.get("props", {})
            lines.append(
                f"- [{props.get('profile')}] {node['name']} · {props.get('model')} · "
                f"{props.get('messages')} сообщений, {props.get('tokens_in')}/{props.get('tokens_out')} токенов"
            )

    errors = snapshot.get("errors") or []
    if errors:
        lines.append("Ошибки коллекторов: " + "; ".join(str(e.get("error")) for e in errors[:5]))

    return "\n".join(lines)


def local_digest(snapshot: dict[str, Any]) -> str:
    """Fallback answer when no local model answers."""
    digest = summarize_graph(snapshot)
    return (
        "Настроенные модели копилота сейчас не отвечают, поэтому вот сухая сводка по графу:\n\n"
        + digest
    )


async def _model_ids(endpoint: str, headers: dict[str, str] | None = None) -> list[str]:
    async with httpx.AsyncClient(timeout=5.0) as client:
        response = await client.get(endpoint + "/models", headers=headers or {})
        response.raise_for_status()
        data = response.json()
    entries = data.get("data") or data.get("models") or []
    ids: list[str] = []
    for item in entries:
        if isinstance(item, dict):
            model_id = item.get("id") or item.get("model") or item.get("name")
            if model_id:
                ids.append(str(model_id))
    return ids


def _chat_endpoints() -> list[EndpointSettings]:
    ai = get_store().current().ai
    endpoints = [e for e in ai.endpoints if e.role in ("copilot.fast", "copilot.deep")]
    if not endpoints:
        return []

    def rank(endpoint: EndpointSettings) -> tuple[int, int]:
        role_rank = 0 if endpoint.role == ai.default_role else 1
        kind_rank = 0 if endpoint.role == "copilot.fast" else 1
        return (role_rank, kind_rank)

    return sorted(endpoints, key=rank)


def _headers(endpoint: EndpointSettings) -> dict[str, str]:
    key = os.environ.get(endpoint.api_key_env) if endpoint.api_key_env else ""
    return {"Authorization": f"Bearer {key}"} if key else {}


async def ask_copilot(question: str, snapshot: dict[str, Any]) -> dict[str, Any]:
    ai = get_store().current().ai
    context = summarize_graph(snapshot)
    user_prompt = f"Текущее состояние системы:\n{context}\n\nВопрос: {question}"
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_prompt},
    ]

    last_error = ""
    for endpoint in _chat_endpoints():
        base = endpoint.base_url
        headers = _headers(endpoint)
        try:
            model = endpoint.model or (await _model_ids(base, headers) or [""])[0]
            payload = {
                "model": model,
                "messages": messages,
                "temperature": ai.temperature,
                "max_tokens": ai.max_tokens,
                "stream": False,
            }
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(ai.timeout_seconds, connect=5.0)
            ) as client:
                response = await client.post(base + "/chat/completions", json=payload, headers=headers)
                response.raise_for_status()
                data = response.json()
            choice = (data.get("choices") or [{}])[0]
            answer = (choice.get("message") or {}).get("content") or ""
            if not answer.strip():
                last_error = "пустой ответ модели"
                continue
            return {
                "ok": True,
                "answer": answer.strip(),
                "model": model,
                "endpoint": base,
            }
        except (httpx.HTTPError, ValueError, KeyError, IndexError) as exc:
            last_error = f"{base}: {type(exc).__name__}: {exc}"
            logger.warning("copilot endpoint failed: %s", last_error)

    return {
        "ok": False,
        "answer": local_digest(snapshot),
        "model": "digest",
        "endpoint": "",
        "error": last_error,
    }
