# Процессы, логи и действия

## Operations wall

Кнопка **▤** в шапке открывает стену работающих сервисов. Каждая карточка показывает:

- имя юнита и PID;
- RSS, CPU% (дельта между опросами `/proc`), uptime;
- статус (running/failed/inactive);
- обновление каждые 5 секунд, кнопка «Обновить».

Клик по карточке открывает Process Inspector. Стена не меняет состояние системы.

## Process Inspector

Вкладки:

| Вкладка | Содержимое |
|---|---|
| Обзор | PID, RSS, CPU, потоки, uptime, состояние, cmdline, текущая политика |
| Логи | `journalctl -u <unit> -n 300` (или `_PID=<pid>`), фильтр, пауза, скачивание |
| Сессии | сессии графа, в тексте которых встречается юнит; ссылка открывает узел |
| Связи | входящие/исходящие связи сущности `unit:` из графа |
| Заметки | wiki-страница юнита, редактирование и сохранение |

Логи read-only: приложение не пишет в journal и не запускает shell. Имя юнита берётся из графа и передаётся отдельным argv-элементом.

## Политика действий

По умолчанию `permissions.mode = "read-only"` — API `/api/actions` отвечает 403, кнопка restart в инспекторе disabled.

Доступные режимы:

- `read-only` — смотреть можно, менять нельзя;
- `safe` — разрешён только `restart` для юнитов из `permissions.allow_units`;
- `full` — `start` / `stop` / `restart` для allow-list.

Настройка — вкладка **⚙ → Действия** или `~/.config/nekoscope/config.toml`:

```toml
[permissions]
mode = "safe"
allow_units = ["ciadpi-dotbridge.service"]
```

Требования к действию:

1. `confirm=true` в запросе; UI спрашивает подтверждение.
2. Имя юнита валидно и входит в allow-list.
3. Действие разрешено политикой.
4. `systemctl` запускается без shell, с таймаутом.

Даже отказ (read-only, не тот юнит, ошибка `systemctl`) пишется в аудит.

## Аудит

Файл `~/.local/share/nekoscope/audit.jsonl`, API `GET /api/audit?limit=100`, кнопка «Аудит» на Operations wall. Запись содержит время, actor, action, unit, policy, ok и ошибку.

## Ограничения MVP

- Действия `start/stop/restart` требуют прав polkit/sudoers; без них будет ошибка, но аудит останется.
- Переключение модели и spawn сессии пока не являются действиями.
- MCP-сервер остаётся read-only: добавлены `list_processes` и `process_logs`, но не action-tools.
- Telegram-алерты (FR-5.9) — в следующей итерации.
