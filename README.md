# NekoScope 猫

**Живая карта агентской фермы.** Узлы — агенты, харнесы, сессии, провайдеры, модели, сервисы, данные и заметки. Связи — кто кого породил, кто чем пользуется, что где крутится. Всё в реальном времени.

> Статус: **v0.2 · этап 2** — live-карта + кластеры и настройки. Репозиторий и ТЗ живые: обновляются по мере этапов.

---

## Зачем

Инструментов много, но каждый смотрит в одну сторону:

| Инструмент | Что показывает |
|---|---|
| n8n | workflow, который ты нарисовал руками |
| ComfyUI | DAG-пайплайн, который исполняется |
| Obsidian | граф знаний, статичный |
| `htop` / Grafana | метрики без смысловых связей |

**NekoScope** — граф **фактического** состояния: коллекторы сами находят Hermes-профили, их сессии, локальные LLM-серверы, systemd-юниты и связывают это в одну карту. Ты не рисуешь реальность — ты её видишь, и можешь дополнять своими заметками и задачами.

## Что уже работает (v0.2)

- [x] Графовая БД **Kuzu** (embedded, Cypher, columnar) вместо SQLite
- [x] Коллекторы: машина, systemd-юниты, Hermes-профили + сессии, llama.cpp-серверы + модели
- [x] FastAPI + WebSocket: граф обновляется каждые ~5 секунд
- [x] Тёмный canvas-UI: силовая раскладка, зум/пан, drag узлов, поиск, легенда, панель деталей
- [x] **Кластеры однотипных узлов**: супернода `сессия ×21`, кольцо статусов, двойной клик — развернуть, `G` — вкл/выкл
- [x] **Настройки ⚙**: роли моделей, локальные и облачные эндпоинты, проверка `/health` + `/v1/models`, конфиг-инспектор
- [x] Конфиг `~/.config/nekoscope/config.toml`: приоритет `env > file > defaults`, горячее применение, секреты только по имени env-переменной
- [x] Встроенный копилот **Neko** — отвечает по локальной модели (secgemma 8801, fallback qwen4vk 8805)
- [x] **MCP-сервер** `nekoscope-mcp` — read-only инструменты для Hermes и других агентов
- [x] Тесты: хранилище, API, настройки

Горячие клавиши: `/` — поиск, `G` — кластеры, `F` — вписать, `Esc` — закрыть панели. Настройки — ⚙ справа сверху.

## Дальше (roadmap)

- **Этап 2 — Виды и настройки:** база готова (кластеры, KPI/бейджи, панель настроек с проверкой моделей). Осталось: semantic zoom, сохранённые виды, command palette.
- **Этап 3 — Знания и вики:** заметки и вики-страницы узлов, информационные группы («общие пометки»), задачи, источники, FTS + embeddings.
- **Этап 4 — Измерения и 3D:** срезы графа (Runtime/Health/Sessions/…), магнитные раскладки, 3D-орбита с ракурсами и LOD.
- **Этап 5 — Процессы и действия:** окна работающих процессов/агентов с логами, Operations wall, действия с подтверждением и аудитом.
- **Этап 6 — История и продукт:** таймлайн/реплей, алерты, мультимашина, RU/EN, упаковка, demo-режим.

Подробности: [docs/SPEC.md](docs/SPEC.md) · [docs/views-and-dimensions.md](docs/views-and-dimensions.md) · [docs/settings.md](docs/settings.md) · [docs/DECISIONS.md](docs/DECISIONS.md) · [docs/ai-integration.md](docs/ai-integration.md).

## Быстрый старт

```bash
cd <repo>
./scripts/dev.sh
# UI: http://127.0.0.1:8787
```

Вручную:

```bash
python3.12 -m venv .venv
.venv/bin/pip install -e "backend[dev]"
.venv/bin/nekoscope
```

Требования: Python ≥ 3.12, Linux с systemd (для системного коллектора), локальные llama.cpp-серверы — опционально.

### MCP для Hermes

```yaml
# ~/.hermes/config.yaml
mcp_servers:
  nekoscope:
    command: "<repo>/.venv/bin/nekoscope-mcp"
    timeout: 180
```

После перезапуска Hermes получает инструменты `mcp_nekoscope_*`: `graph_overview`, `list_entities`, `entity_details`, `service_status`, `recent_logs`, `failed_units`, `ask_local_ai`.

## Архитектура

```
 systemd ─┐
 Hermes  ─┼─▶ коллекторы ─▶ Kuzu (граф) ─▶ FastAPI ─▶ Web UI (canvas + WebSocket)
 llama.cpp┘                                     │
                                                ├─▶ /api/ask ─▶ локальная LLM (8805/8801)
                                                └─▶ MCP ─▶ Hermes / другие агенты
```

- **Kuzu** — единственный источник правды для графа (один процесс-владелец).
- **Коллекторы** — read-only: systemctl, /proc, SQLite Hermes, HTTP `/health` и `/v1/models`.
- **UI** — пока без сборки (vanilla canvas), чтобы запускалось одной командой; React Flow — этап 4.
- **MCP** — тонкий мост к HTTP API, базу не открывает.

## Конфигурация

Все пути и эндпоинты — рантайм, в репозитории их нет. Основное:

| Переменная | По умолчанию | Смысл |
|---|---|---|
| `NEKOSCOPE_DATA_DIR` | `~/.local/share/nekoscope` | каталог данных |
| `NEKOSCOPE_DB` | `<data>/graph.kuzu` | файл графа Kuzu |
| `NEKOSCOPE_HOST` / `PORT` | `127.0.0.1` / `8787` | HTTP |
| `NEKOSCOPE_REFRESH` | `5` | период сбора, сек |
| `NEKOSCOPE_CONFIG` | `~/.config/nekoscope/config.toml` | файл настроек |
| `NEKOSCOPE_LLAMA_PORTS` | `8801,8804,8805` | локальные LLM |
| `NEKOSCOPE_LLM_ENDPOINTS` | `…:8801/v1,…:8805/v1` | копилот |
| `NEKOSCOPE_SYSTEMD_FILTER` | regex по юнитам | что тащить в граф |

## Структура

```
backend/nekoscope/   коллекторы, Kuzu-хранилище, API, настройки, копилот, MCP
web/                 UI без сборки (canvas + панель настроек)
docs/                SPEC (живое ТЗ), DECISIONS (ADR), ai-integration, views/settings
scripts/             dev.sh
tests/               pytest
```

## Приватность и безопасность

- Секреты не читаются: `.env` Hermes не открывается никогда, в граф попадают только имена провайдеров и base URL.
- Все пути (`$HOME`, профили, диски) резолвятся в рантайме.
- Этап 1 — **только чтение**; действия появятся на этапе 5 с allowlist, подтверждением и аудитом.
- UI слушает `127.0.0.1`, наружу не выставлен.

## Лицензия

MIT © TemplarD
