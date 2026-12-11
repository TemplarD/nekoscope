# Настройки и конфигурация

> Статус реализации: база в **v0.2.0**, diff/экспорт/импорт в **v0.3.0** (`settings.py`, `GET/PUT/validate/test/reload`, drawer). Не сделано: deep-проверка чата в UI, отдельный баннер «требуется рестарт» (сейчас — красная строка в diff).

Дизайн-документ к этапу 2. Цель: настраивать систему мышью, видеть эффективный конфиг и проверять его одной кнопкой — не редактируя YAML вручную.

## 1. UX

- Кнопка ⚙ в правом верхнем углу → drawer справа.
- Вкладки:
  1. **AI** — роли моделей и эндпоинты, проверка, порядок фоллбека.
  2. **Коллекторы** — порты LLM, фильтр systemd, интервал обновления, профили Hermes.
  3. **Внешний вид** — тема, кластеры по умолчанию, подписи, размер/цвет по метрике.
  4. **Конфиг** — эффективный конфиг целиком, источники значений, валидация, diff, экспорт/импорт.
- Внизу: «Проверить всё», «Сохранить», «Сбросить к defaults».
- У каждого поля — бейдж источника: `env` / `file` / `default`; изменённые — подсвечены.
- Сохранение показывает toast; если что-то требует рестарта — баннер с причиной.

## 2. Приоритет значений

```
env (NEKOSCOPE_*)  >  config.toml  >  встроенные defaults
```

- Env — для автоматизации/скриптов и «замороженных» параметров (например, порт в CI).
- Файл — основной источник для UI-настроек.
- UI пишет только в файл, никогда в `.env` и никогда в окружение процесса.

Файл: `~/.config/nekoscope/config.toml` (XDG, путь переопределяется `NEKOSCOPE_CONFIG`).

## 3. Схема конфига

```toml
[server]
host = "127.0.0.1"
port = 8787
refresh_seconds = 5

[collectors]
llama_ports = [8801, 8804, 8805]
systemd_filter = "hermes|ciadpi|llama|vpn|nekoscope|antispam|byedpi|docker|redis|postgres|ollama"
hermes_profiles = ["default", "harem"]   # [] = авто-обнаружение
sessions_per_profile = 6

[ui]
theme = "dark"
clusters = true
cluster_min_count = 5
labels = "auto"                          # auto | always | off

[ai]
default_role = "copilot.fast"
timeout_seconds = 90
max_tokens = 900
temperature = 0.25

[[ai.endpoints]]
name = "secgemma"
role = "copilot.fast"
base_url = "http://127.0.0.1:8801/v1"
model = ""                               # "" = первый из /v1/models
api_key_env = ""                         # имя переменной окружения, не сам ключ!

[[ai.endpoints]]
name = "qwen4vk"
role = "copilot.deep"
base_url = "http://127.0.0.1:8805/v1"
model = "qwen4-35b-a3b"
api_key_env = ""

[[ai.endpoints]]
name = "embeddings"
role = "embeddings"
base_url = "http://127.0.0.1:8804/v1"
model = ""

[[ai.endpoints]]
name = "openrouter"
role = "copilot.deep"
base_url = "https://openrouter.ai/api/v1"
model = "anthropic/claude-sonnet-4.5"
api_key_env = "OPENROUTER_API_KEY"       # секрет живёт в окружении, не в файле

[vault]
path = "~/.local/share/nekoscope/vault"

[permissions]
mode = "read-only"                       # read-only | safe-actions | full (этап 5)
```

### Роли

| Роль | Кто использует | Поведение |
|---|---|---|
| `copilot.fast` | кнопка «Спросить Neko», быстрые ответы | первый живой эндпоинт роли |
| `copilot.deep` | «глубокий разбор», длинные вопросы | фоллбек после fast |
| `embeddings` | семантический поиск/RAG | батчи, без чата |
| `vision` | будущие скриншоты/диаграммы | опционально |

Фоллбек: `copilot.fast` → `copilot.deep` → digest. Порядок внутри роли — порядок в списке эндпоинтов.

## 4. Проверка

`POST /api/settings/test` с телом `{"target": "endpoint:<name>" | "all"}`:

1. `GET /health` (2 с) — жив ли;
2. `GET /v1/models` (5 с) — какие модели;
3. мини-чат `max_tokens=16` (30 с) — отвечает ли (только по кнопке, не при каждом открытии).

Результат: `{ok, latency_ms, models[], error, checked_at}`. В UI — зелёный/жёлтый/красный бейдж и текст ошибки без секретов.

`POST /api/settings/validate` — статическая проверка (типы, порты, дубликаты имён, существование каталогов vault), без сетевых вызовов.

## 5. API

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/api/settings` | эффективный конфиг + источник каждого значения + маска секретов |
| PUT | `/api/settings` | частичное обновление, запись в файл, применение |
| POST | `/api/settings/test` | проверка эндпоинтов |
| POST | `/api/settings/validate` | статическая валидация |
| POST | `/api/settings/reload` | перечитать файл/применить без рестарта |
| GET | `/api/settings/schema` | JSON-схема для динамической формы |

Ответ GET (фрагмент):

```json
{
  "values": {"server": {"port": 8787}, "ai": {"endpoints": [...]}},
  "sources": {"server.port": "file", "ai.timeout_seconds": "default"},
  "warnings": ["ai.endpoints[2].api_key_env не задан в окружении"],
  "restart_required": false
}
```

Секреты: `api_key_env` — только имя переменной; значения никогда не возвращаются и не пишутся в файл.

## 6. Горячее применение

| Настройка | Без рестарта | Требует рестарта |
|---|---|---|
| Порядок/список AI-эндпоинтов | ✅ | |
| Таймауты, max_tokens, температура | ✅ | |
| Интервал обновления | ✅ | |
| Фильтр systemd | ✅ | |
| Порты LLM | ✅ | |
| Vault path | ✅ (переиндексация) | |
| host/port сервера | | ✅ (баннер) |
| permissions mode | ✅ | |

## 7. Безопасность и приватность

- Секреты — только через `api_key_env`; в UI показывается имя переменной и статус «задана/нет».
- `.env` Hermes не читается и не изменяется.
- UI слушает localhost; настройки недоступны извне без явного `host` изменения.
- Запись конфига атомарная (tmp + rename), с бэкапом `.bak`.
- Экспорт конфига вырезает `api_key_env`-значения (остаются только имена).

## 8. Ошибки и краевые случаи

| Ситуация | Поведение |
|---|---|
| Кривой TOML | UI показывает строку/позицию, не сохраняет, предлагает откат |
| Недоступный эндпоинт | статус `down`, копилот уходит на следующий |
| Дубликат имени эндпоинта | валидация блокирует сохранение |
| Порт занят | предупреждение, предложение свободного |
| Vault path не существует | создать по кнопке или ошибка |
| Нет прав на файл | понятная ошибка, кнопка «показать путь» |

## 9. Этапность

| Этап | Объём |
|---|---|
| 2 | AI + коллекторы + внешний вид + конфиг-инспектор, GET/PUT/test/validate, TOML |
| 3 | Vault path, FTS/embeddings-настройки |
| 4 | Настройки измерений (в самих измерениях, не здесь) |
| 5 | Permissions mode, allowlist, аудит | ✅ v0.9.0 |
| 6 | Экспорт/импорт профилей конфигурации, миграции версий | |

## 10. Действия (permissions)

`permissions.mode`:

| mode | Что разрешено |
|---|---|
| `read-only` | ничего; кнопки действий disabled, API `/api/actions` → 403 |
| `safe` | `restart` только для юнитов из `permissions.allow_units` |
| `full` | `start`, `stop`, `restart` только для allow-list |

`allow_units` — список имён `*.service`. Действие всё равно требует `confirm=true`, выполняется через `systemctl` без shell и пишется в `~/.local/share/nekoscope/audit.jsonl` (даже отказ).
