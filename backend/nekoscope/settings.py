"""NekoScope settings: XDG TOML config, env overrides, endpoint checks.

Precedence: env (NEKOSCOPE_*) > ~/.config/nekoscope/config.toml > defaults.
Secrets are never stored or returned: only the *name* of an env variable
(`api_key_env`) is part of the config.
"""

from __future__ import annotations

import copy
import os
import shutil
import threading
import time
from pathlib import Path
from typing import Any, Literal

import httpx
import tomli_w
from pydantic import BaseModel, Field, ValidationError, field_validator

try:  # Python 3.11+
    import tomllib
except ModuleNotFoundError:  # pragma: no cover - 3.12 is the supported floor
    import tomli as tomllib  # type: ignore[no-redef]


def default_config_path() -> Path:
    raw = os.environ.get("NEKOSCOPE_CONFIG", "").strip()
    if raw:
        return Path(raw).expanduser()
    return Path.home() / ".config" / "nekoscope" / "config.toml"


ROLES = ("copilot.fast", "copilot.deep", "embeddings", "vision")


class EndpointSettings(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    role: str = "copilot.fast"
    base_url: str
    model: str = ""
    api_key_env: str = ""

    @field_validator("base_url")
    @classmethod
    def _url(cls, value: str) -> str:
        value = value.strip().rstrip("/")
        if not value.startswith(("http://", "https://")):
            raise ValueError("base_url должен начинаться с http:// или https://")
        return value


class AISettings(BaseModel):
    default_role: str = "copilot.fast"
    timeout_seconds: float = Field(default=90.0, ge=5, le=600)
    max_tokens: int = Field(default=900, ge=16, le=16384)
    temperature: float = Field(default=0.25, ge=0, le=2)
    endpoints: list[EndpointSettings] = Field(default_factory=list)

    @field_validator("endpoints")
    @classmethod
    def _unique_endpoints(cls, value: list[EndpointSettings]) -> list[EndpointSettings]:
        names = [endpoint.name for endpoint in value]
        if len(names) != len(set(names)):
            raise ValueError("имена эндпоинтов должны быть уникальны")
        return value


class CollectorSettings(BaseModel):
    llama_ports: list[int] = Field(default_factory=lambda: [8801, 8804, 8805])
    systemd_filter: str = (
        r"hermes|ciadpi|llama|vpn|nekoscope|antispam|byedpi|docker|redis|postgres|ollama"
    )
    sessions_per_profile: int = Field(default=6, ge=1, le=50)
    hermes_profiles: list[str] = Field(default_factory=list)

    @field_validator("llama_ports")
    @classmethod
    def _ports(cls, value: list[int]) -> list[int]:
        for port in value:
            if not 1 <= int(port) <= 65535:
                raise ValueError(f"некорректный порт: {port}")
        return [int(port) for port in value]


class ServerSettings(BaseModel):
    host: str = "127.0.0.1"
    port: int = Field(default=8787, ge=1, le=65535)
    refresh_seconds: float = Field(default=5.0, ge=1, le=120)


class UISettings(BaseModel):
    theme: str = "dark"
    clusters: bool = True
    cluster_kinds: list[str] = Field(default_factory=lambda: ["session", "model"])
    cluster_min_count: int = Field(default=8, ge=2, le=100)
    labels: str = "auto"
    semantic_zoom: bool = True
    size_by: Literal["degree", "rss_mb", "messages", "tokens"] = "degree"


class VaultSettings(BaseModel):
    path: str = "~/.local/share/nekoscope/vault"


class PermissionsSettings(BaseModel):
    mode: Literal["read-only", "safe", "full"] = "read-only"
    allow_units: list[str] = Field(default_factory=list)


class Settings(BaseModel):
    server: ServerSettings = Field(default_factory=ServerSettings)
    collectors: CollectorSettings = Field(default_factory=CollectorSettings)
    ai: AISettings = Field(default_factory=AISettings)
    ui: UISettings = Field(default_factory=UISettings)
    vault: VaultSettings = Field(default_factory=VaultSettings)
    permissions: PermissionsSettings = Field(default_factory=PermissionsSettings)


def _default_settings() -> Settings:
    # Defaults are intentionally literal: env is applied later, on top, so the
    # API can report the real source of every value.
    return Settings(
        ai=AISettings(
            endpoints=[
                EndpointSettings(
                    name="secgemma",
                    role="copilot.fast",
                    base_url="http://127.0.0.1:8801/v1",
                ),
                EndpointSettings(
                    name="qwen4vk",
                    role="copilot.deep",
                    base_url="http://127.0.0.1:8805/v1",
                    model="qwen4-35b-a3b",
                ),
                EndpointSettings(
                    name="embeddings",
                    role="embeddings",
                    base_url="http://127.0.0.1:8804/v1",
                ),
            ]
        )
    )


def _read_toml(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        with path.open("rb") as handle:
            data = tomllib.load(handle)
    except (OSError, tomllib.TOMLDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _deep_merge(destination: dict[str, Any], source: dict[str, Any]) -> None:
    for key, value in source.items():
        if isinstance(value, dict) and isinstance(destination.get(key), dict):
            _deep_merge(destination[key], value)
        else:
            destination[key] = value


def _flatten(data: dict[str, Any], prefix: str = "") -> dict[str, Any]:
    flat: dict[str, Any] = {}
    for key, value in data.items():
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            flat.update(_flatten(value, path))
        else:
            flat[path] = value
    return flat


def _get_path(data: dict[str, Any], path: str) -> Any:
    current: Any = data
    for part in path.split("."):
        if not isinstance(current, dict) or part not in current:
            return None
        current = current[part]
    return current


def _set_path(data: dict[str, Any], path: str, value: Any) -> None:
    parts = path.split(".")
    current: Any = data
    for part in parts[:-1]:
        current = current.setdefault(part, {})
    current[parts[-1]] = value


def _env_overrides(values: dict[str, Any], sources: dict[str, str]) -> dict[str, Any]:
    values = copy.deepcopy(values)

    def apply(env: str, path: str, cast):
        raw = os.environ.get(env)
        if raw is None or raw == "":
            return
        try:
            _set_path(values, path, cast(raw))
            sources[path] = "env"
        except (TypeError, ValueError):
            pass

    apply("NEKOSCOPE_HOST", "server.host", str)
    apply("NEKOSCOPE_PORT", "server.port", int)
    apply("NEKOSCOPE_REFRESH", "server.refresh_seconds", float)
    apply("NEKOSCOPE_SYSTEMD_FILTER", "collectors.systemd_filter", str)
    apply("NEKOSCOPE_SESSIONS", "collectors.sessions_per_profile", int)
    apply("NEKOSCOPE_LLM_TIMEOUT", "ai.timeout_seconds", float)

    ports = os.environ.get("NEKOSCOPE_LLAMA_PORTS", "").strip()
    if ports:
        try:
            _set_path(
                values,
                "collectors.llama_ports",
                [int(part) for part in ports.split(",") if part.strip()],
            )
            sources["collectors.llama_ports"] = "env"
        except ValueError:
            pass

    endpoints = os.environ.get("NEKOSCOPE_LLM_ENDPOINTS", "").strip()
    if endpoints:
        urls = [url.strip().rstrip("/") for url in endpoints.split(",") if url.strip()]
        roles = ["copilot.fast", "copilot.deep"]
        generated = [
            {
                "name": f"env-{index + 1}",
                "role": roles[min(index, len(roles) - 1)],
                "base_url": url,
                "model": "",
                "api_key_env": "",
            }
            for index, url in enumerate(urls)
        ]
        _set_path(values, "ai.endpoints", generated)
        sources["ai.endpoints"] = "env"

    model = os.environ.get("NEKOSCOPE_LLM_MODEL", "").strip()
    if model:
        endpoints_list = _get_path(values, "ai.endpoints") or []
        if endpoints_list:
            endpoints_list[0]["model"] = model
            sources["ai.endpoints"] = "env"

    return values


def _warnings(settings: Settings) -> list[str]:
    warnings: list[str] = []
    for endpoint in settings.ai.endpoints:
        if endpoint.api_key_env and not os.environ.get(endpoint.api_key_env):
            warnings.append(
                f"{endpoint.name}: переменная {endpoint.api_key_env} не задана в окружении"
            )
    if not [e for e in settings.ai.endpoints if e.role in ("copilot.fast", "copilot.deep")]:
        warnings.append("нет ни одного chat-эндпоинта для копилота")
    if len(settings.collectors.llama_ports) != len(set(settings.collectors.llama_ports)):
        warnings.append("порты LLM содержат дубликаты")
    if not Path(settings.vault.path).expanduser().exists():
        warnings.append(f"vault ещё не создан: {settings.vault.path}")
    return warnings


class SettingsStore:
    """Loads, validates and saves the effective configuration."""

    def __init__(self, path: str | Path | None = None) -> None:
        self.path = Path(path or default_config_path()).expanduser()
        self._lock = threading.RLock()

    def _base(self) -> dict[str, Any]:
        file_data = _read_toml(self.path)
        base = _default_settings().model_dump()
        _deep_merge(base, file_data)
        return base

    def merged(self) -> tuple[Settings, dict[str, str], list[str]]:
        with self._lock:
            base = self._base()
            file_flat = _flatten(_read_toml(self.path))
            sources = {
                key: ("file" if key in file_flat else "default") for key in _flatten(base)
            }
            data = _env_overrides(base, sources)
            settings = Settings.model_validate(data)
            return settings, sources, _warnings(settings)

    def current(self) -> Settings:
        return self.merged()[0]

    def describe(self) -> dict[str, Any]:
        settings, sources, warnings = self.merged()
        return {
            "values": settings.model_dump(),
            "sources": sources,
            "warnings": warnings,
            "path": str(self.path),
            "exists": self.path.exists(),
            "restart_required": ["server.host", "server.port"],
        }

    def save(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            _, sources, _ = self.merged()
            base = self._base()
            incoming = copy.deepcopy(base)
            _deep_merge(incoming, payload)

            # Env-locked values must not be frozen into the file.
            for path, source in sources.items():
                if source == "env":
                    _set_path(incoming, path, _get_path(base, path))

            candidate = Settings.model_validate(incoming)
            self.path.parent.mkdir(parents=True, exist_ok=True)
            if self.path.exists():
                shutil.copy2(self.path, self.path.with_name(self.path.name + ".bak"))
            temporary = self.path.with_name(self.path.name + ".tmp")
            temporary.write_text(tomli_w.dumps(candidate.model_dump()), encoding="utf-8")
            temporary.replace(self.path)
            return self.describe()


def _headers(endpoint: EndpointSettings) -> dict[str, str]:
    key = os.environ.get(endpoint.api_key_env) if endpoint.api_key_env else ""
    return {"Authorization": f"Bearer {key}"} if key else {}


async def test_endpoint(endpoint: EndpointSettings, deep: bool = False) -> dict[str, Any]:
    root = endpoint.base_url.rstrip("/")
    if root.endswith("/v1"):
        root = root[:-3]

    started = time.perf_counter()
    models: list[str] = []
    health = False
    error = ""
    model_used = ""
    headers = _headers(endpoint)

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=3.0)) as client:
            try:
                response = await client.get(root + "/health", headers=headers)
                health = response.status_code < 500
            except httpx.HTTPError as exc:
                error = f"health: {type(exc).__name__}: {exc}"

            try:
                response = await client.get(endpoint.base_url + "/models", headers=headers)
                response.raise_for_status()
                data = response.json()
                entries = data.get("data") or data.get("models") or []
                for item in entries:
                    if isinstance(item, dict):
                        model_id = item.get("id") or item.get("model") or item.get("name")
                        if model_id:
                            models.append(str(model_id))
            except (httpx.HTTPError, ValueError) as exc:
                if not error:
                    error = f"models: {type(exc).__name__}: {exc}"

            if deep and endpoint.role in ("copilot.fast", "copilot.deep"):
                try:
                    model_used = endpoint.model or (models[0] if models else "")
                    if not model_used:
                        raise ValueError("модель не объявлена")
                    response = await client.post(
                        endpoint.base_url + "/chat/completions",
                        headers=headers,
                        json={
                            "model": model_used,
                            "messages": [{"role": "user", "content": "ping"}],
                            "max_tokens": 8,
                            "temperature": 0,
                        },
                    )
                    response.raise_for_status()
                except (httpx.HTTPError, ValueError) as exc:
                    error = f"chat: {type(exc).__name__}: {exc}"
                    health = False
    except Exception as exc:  # defensive: a broken endpoint must not kill the test
        error = f"{type(exc).__name__}: {exc}"

    latency_ms = int((time.perf_counter() - started) * 1000)
    return {
        "name": endpoint.name,
        "role": endpoint.role,
        "base_url": endpoint.base_url,
        "ok": health and not error,
        "health": health,
        "models": models[:12],
        "model_used": model_used,
        "latency_ms": latency_ms,
        "error": error,
    }


async def test_all(settings: Settings, deep: bool = False) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for endpoint in settings.ai.endpoints[:12]:
        results.append(await test_endpoint(endpoint, deep=deep))
    return results


def summarize_validation(error: ValidationError) -> list[dict[str, Any]]:
    return [
        {
            "loc": list(item.get("loc", ())),
            "msg": item.get("msg", ""),
            "type": item.get("type", ""),
        }
        for item in error.errors()
    ]


# --- active store -----------------------------------------------------------

_active: SettingsStore | None = None
_active_lock = threading.Lock()


def get_store() -> SettingsStore:
    global _active
    with _active_lock:
        if _active is None:
            _active = SettingsStore()
        return _active


def set_store(store: SettingsStore) -> SettingsStore:
    global _active
    with _active_lock:
        _active = store
    return store
