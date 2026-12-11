# NekoScope 猫

**Живая карта агентской фермы.** Узлы — агенты, харнесы, сессии, провайдеры, модели, сервисы, данные и заметки. Связи — кто кого породил, кто чем пользуется, что где крутится. Всё в реальном времени.

> Статус: **v0.10 · этап 6 (MVP)** — история изменений, sparklines, реплей Hermes-сессий. Остальное: алерты, мультимашина, i18n, упаковка, demo.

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

## Что уже работает (v0.10)

- [x] Графовая БД **Kuzu** (embedded, Cypher, columnar) вместо SQLite
- [x] Коллекторы: машина, systemd-юниты, Hermes-профили + сессии, llama.cpp-серверы + модели
- [x] FastAPI + WebSocket: граф обновляется каждые ~5 секунд
- [x] Тёмный canvas-UI: силовая раскладка, зум/пан, drag узлов, поиск, легенда, панель деталей
- [x] **Кластеры / semantic zoom / кодировки / command palette / настройки**
- [x] **Сохранённые виды** + **7 видов по умолчанию**: Вся ферма, Активные сессии, Проблемы, LLM-стек, Группы, Задачи, Источники
- [x] **Вики-страницы**, wiki-links `[[node/group|…]]`, backlinks, редактор и предпросмотр
- [x] **Информационные группы**: `group` + `member-of`, общая вики, цвет/теги, агрегированный статус
- [x] **Мультивыделение** Shift/Ctrl: общие свойства, «＋ В группу», «＋ Задачу», копировать id
- [x] **Задачи**: CRUD, статусы todo/doing/done/blocked, приоритет, срок, теги, связи `about`, вики-страница
- [x] **Источники данных**: url/file/api, проверка доступности (HTTP/файл), латентность, статус, вики
- [x] **Режим «База»**: таблица/список, фильтры тип/статус/дата/текст, чекбоксы, массовые действия; API `/api/query`
- [x] **Поиск по знаниям**: SQLite FTS5 по vault + опциональный семантический поиск через локальные embeddings :8804
- [x] **Измерения ∞**: 8 встроенных срезов — Вся ферма, Runtime, Sessions, Timeline, Health, LLM (3D), Knowledge, Data; камера и настройки сохраняются в видах
- [x] **Раскладки**: force, radial shells, layered, time axis; кластеры и semantic zoom учитываются
- [x] **3D-режим**: перспектива, орбита мышью, авто-вращение `R`, зум, сферы с глубиной, подписи и picking; камера сохраняется в виде
- [x] **Deep links**: `#dim=timeline`, `#node=<id>` — открывают срез или конкретную сущность после загрузки
- [x] **Operations wall ▤**: карточки процессов с PID, RSS, CPU, uptime, статусом; обновление каждые 5 с; клик — инспектор
- [x] **Process Inspector**: вкладки Обзор / Логи / Сессии / Связи / Заметки; метрики `/proc`, cmdline, wiki-заметка
- [x] **Живые логи**: journalctl по юниту/PID, фильтр, пауза, скачивание; read-only
- [x] **Действия с политикой**: read-only по умолчанию, safe/full + `allow_units`, подтверждение, аудит JSONL и API `/api/audit`
- [x] **История изменений**: SQLite-журнал created/status/summary, вкладка «История» с sparkline за 24 часа
- [x] **Реплей сессии**: сообщения Hermes из `state.db` (user/assistant/tool), токены, инструменты; read-only
- [x] **Копилот знает даты**: локальное время, начало/последняя активность сессий, список «сегодня»; протухшие `active` → `idle`
- [x] **Настройки ⚙**, TOML-конфиг, секреты только по env-имени
- [x] **MCP-сервер** `nekoscope-mcp` — read-only инструменты
- [x] Тесты: хранилище, API, настройки, виды, вики, группы, задачи, источники, FTS/даты

Горячие клавиши: `/` — поиск, `Ctrl+K` — палитра, `G` — кластеры, `F` — вписать, `R` — авто-вращение в 3D, `Esc` — закрыть панели. Настройки — ⚙ справа сверху.

## Дальше (roadmap)

- **Этап 2 — Виды и настройки:** закрыт в v0.3.0, кроме группировки по произвольным правилам (status/provider/model).
- **Этап 3 — Знания и вики:** закрыт в v0.7.0: вики, группы, задачи, источники, FTS + семантический поиск, мультивыделение, «База», фильтры по датам.
- **Этап 4 — Измерения и 3D:** MVP в v0.8.0: 8 измерений, раскладки force/radial/layered/time, 3D-орбита и LOD, deep links, сохранение камеры в видах. Отдельный редактор измерений и магнитные анкоры — в следующих итерациях.
- **Этап 5 — Процессы и действия:** MVP в v0.9.0: Operations wall, Process Inspector, живые логи, политика действий + аудит. MCP действий и Telegram-алерты — в следующих итерациях.
- **Этап 6 — История и продукт:** MVP в v0.10.0: журнал изменений, sparklines, реплей сессий. Осталось: алерты, мультимашина, i18n, demo-режим, упаковка.

Подробности: [docs/SPEC.md](docs/SPEC.md) · [docs/views-and-dimensions.md](docs/views-and-dimensions.md) · [docs/dimensions-and-3d.md](docs/dimensions-and-3d.md) · [docs/processes-and-actions.md](docs/processes-and-actions.md) · [docs/history-and-replay.md](docs/history-and-replay.md) · [docs/settings.md](docs/settings.md) · [docs/DECISIONS.md](docs/DECISIONS.md) · [docs/ai-integration.md](docs/ai-integration.md).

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
