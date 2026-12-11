/* NekoScope settings drawer: models, collectors, view, raw config. */
(() => {
  "use strict";

  const API = "/api/settings";
  const ROLES = ["copilot.fast", "copilot.deep", "embeddings", "vision"];
  const CLUSTERABLE = ["session", "model", "service", "provider", "machine", "note", "task"];

  let data = null;
  let values = null;
  let sources = {};
  let activeTab = "ai";
  let busy = false;

  const drawer = document.createElement("aside");
  drawer.id = "settings";
  drawer.className = "panel hidden";
  drawer.innerHTML = `
    <header class="panel-head">
      <div>
        <span class="chip accent-chip">конфиг</span>
        <h2>Настройки</h2>
      </div>
      <button id="settings-close" class="icon" title="Закрыть (Esc)">×</button>
    </header>
    <nav class="tabs" id="settings-tabs"></nav>
    <div class="panel-body" id="settings-body"></div>
    <div class="settings-footer">
      <span class="small" id="settings-path"></span>
      <button id="settings-reload" class="ghost" title="Перечитать файл">Перечитать</button>
      <button id="settings-save" class="accent">Сохранить</button>
    </div>
    <div id="settings-toast" class="toast hidden"></div>
  `;
  document.getElementById("stage").appendChild(drawer);

  const body = drawer.querySelector("#settings-body");
  const tabs = drawer.querySelector("#settings-tabs");
  const pathLabel = drawer.querySelector("#settings-path");
  const saveButton = drawer.querySelector("#settings-save");
  const toastEl = drawer.querySelector("#settings-toast");

  const esc = (value) =>
    String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function getPath(object, path) {
    return path.split(".").reduce((current, part) => (current == null ? current : current[part]), object);
  }

  function setPath(object, path, value) {
    const parts = path.split(".");
    let current = object;
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (current[parts[i]] == null || typeof current[parts[i]] !== "object") current[parts[i]] = {};
      current = current[parts[i]];
    }
    current[parts[parts.length - 1]] = value;
  }

  function badge(path) {
    const source = sources[path] || "default";
    return `<span class="badge-source ${source}">${source}</span>`;
  }

  function options(list, selected) {
    const items = [...list];
    if (selected && !items.includes(selected)) items.push(selected);
    return items
      .map(
        (item) =>
          `<option value="${esc(item)}"${item === selected ? " selected" : ""}>${esc(item)}</option>`
      )
      .join("");
  }

  function labeledOptions(pairs, selected) {
    return pairs
      .map(
        ([value, label]) =>
          `<option value="${esc(value)}"${value === selected ? " selected" : ""}>${esc(label)}</option>`
      )
      .join("");
  }

  function numField(label, path, value, step = "1", min = "", max = "") {
    return `<label class="field">
      <span>${esc(label)} ${badge(path)}</span>
      <input type="number" data-path="${path}" value="${esc(value)}" step="${step}" min="${min}" max="${max}">
    </label>`;
  }

  function textField(label, path, value, placeholder = "") {
    return `<label class="field">
      <span>${esc(label)} ${badge(path)}</span>
      <input type="text" data-path="${path}" value="${esc(value)}" placeholder="${esc(placeholder)}">
    </label>`;
  }

  function endpointCard(endpoint, index) {
    const roleOptions = options(ROLES, endpoint.role);
    return `<div class="endpoint-card">
      <div class="endpoint-head">
        <b>${esc(endpoint.name || "endpoint")}</b>
        <span class="small">${badge("ai.endpoints")}</span>
      </div>
      <div class="endpoint-grid">
        <label class="field"><span>Имя</span>
          <input data-ep="${index}" data-field="name" value="${esc(endpoint.name)}">
        </label>
        <label class="field"><span>Роль</span>
          <select data-ep="${index}" data-field="role">${roleOptions}</select>
        </label>
        <label class="field wide"><span>Base URL</span>
          <input data-ep="${index}" data-field="base_url" value="${esc(endpoint.base_url)}" placeholder="http://127.0.0.1:8801/v1">
        </label>
        <label class="field"><span>Модель</span>
          <input data-ep="${index}" data-field="model" value="${esc(endpoint.model)}" placeholder="пусто = первая из /v1/models">
        </label>
        <label class="field"><span>API key env</span>
          <input data-ep="${index}" data-field="api_key_env" value="${esc(endpoint.api_key_env)}" placeholder="ENV_VAR">
        </label>
      </div>
      <div class="endpoint-actions">
        <button class="ghost" data-test="${index}">Проверить</button>
        <button class="ghost" data-remove="${index}">Удалить</button>
        <span class="test-result" data-test-result="${index}"></span>
      </div>
    </div>`;
  }

  function warningsBlock() {
    const warnings = data && data.warnings ? data.warnings : [];
    if (!warnings.length) return "";
    return `<div class="settings-warn"><b>Предупреждения:</b><ul>${warnings
      .map((warning) => `<li>${esc(warning)}</li>`)
      .join("")}</ul></div>`;
  }

  function renderTabs() {
    const entries = [
      ["ai", "AI"],
      ["collectors", "Коллекторы"],
      ["view", "Вид"],
      ["actions", "Действия"],
      ["config", "Конфиг"],
    ];
    tabs.innerHTML = entries
      .map(
        ([key, label]) =>
          `<button data-tab="${key}" class="${key === activeTab ? "active" : ""}">${label}</button>`
      )
      .join("");
  }

  function render() {
    if (!values) return;
    renderTabs();
    pathLabel.textContent = data ? data.path : "";
    pathLabel.title = data ? data.path : "";

    if (activeTab === "ai") {
      body.innerHTML = `
        <div class="settings-note">Модели и роли копилота. Проверка эндпоинта идёт по несохранённым значениям.</div>
        <label class="field"><span>Роль по умолчанию ${badge("ai.default_role")}</span>
          <select data-path="ai.default_role">${options(ROLES, values.ai.default_role)}</select>
        </label>
        <div class="field-grid">
          ${numField("Таймаут, с", "ai.timeout_seconds", values.ai.timeout_seconds, "1", "5", "600")}
          ${numField("Max tokens", "ai.max_tokens", values.ai.max_tokens, "16", "16", "16384")}
          ${numField("Temperature", "ai.temperature", values.ai.temperature, "0.05", "0", "2")}
        </div>
        <h3 class="settings-section">Эндпоинты ${badge("ai.endpoints")}</h3>
        <div id="endpoint-list">${values.ai.endpoints.map((endpoint, index) => endpointCard(endpoint, index)).join("")}</div>
        <button id="ep-add" class="ghost">+ добавить эндпоинт</button>
        <div class="endpoint-actions" style="margin-top:10px">
          <button id="test-all" class="ghost">Проверить все</button>
          <span id="test-all-result" class="test-result"></span>
        </div>
        ${warningsBlock()}
      `;
    } else if (activeTab === "collectors") {
      body.innerHTML = `
        <div class="settings-note">Коллекторы применяются со следующего цикла (без рестарта).</div>
        ${numField("Интервал обновления, с", "server.refresh_seconds", values.server.refresh_seconds, "1", "1", "120")}
        ${textField("Порты LLM (через запятую)", "collectors.llama_ports", (values.collectors.llama_ports || []).join(", "), "8801, 8804, 8805")}
        <label class="field"><span>Фильтр systemd-юнитов ${badge("collectors.systemd_filter")}</span>
          <textarea data-path="collectors.systemd_filter" rows="3">${esc(values.collectors.systemd_filter)}</textarea>
        </label>
        ${numField("Сессий на профиль", "collectors.sessions_per_profile", values.collectors.sessions_per_profile, "1", "1", "50")}
        ${textField("Профили Hermes (пусто = все)", "collectors.hermes_profiles", (values.collectors.hermes_profiles || []).join(", "), "default, harem")}
        <h3 class="settings-section">Vault</h3>
        ${textField("Путь к заметкам", "vault.path", values.vault.path, "~/.local/share/nekoscope/vault")}
      `;
      // list inputs need array semantics
      body.querySelectorAll('[data-path="collectors.llama_ports"], [data-path="collectors.hermes_profiles"]').forEach((input) => {
        input.dataset.array = "true";
        if (input.dataset.path.endsWith("llama_ports")) input.dataset.number = "true";
      });
    } else if (activeTab === "actions") {
      const permissions = values.permissions || { mode: "read-only", allow_units: [] };
      body.innerHTML = `
        <div class="settings-warn"><b>Безопасность:</b> по умолчанию <code>read-only</code>. Даже в safe/full выполнять действия можно только для юнитов из allow-list; каждое действие пишется в аудит.</div>
        <label class="field"><span>Политика ${badge("permissions.mode")}</span>
          <select data-path="permissions.mode">${labeledOptions(
            [
              ["read-only", "read-only — только смотреть"],
              ["safe", "safe — restart разрешённых юнитов"],
              ["full", "full — start/stop/restart разрешённых"],
            ],
            permissions.mode
          )}</select>
        </label>
        <label class="field"><span>Разрешённые юниты ${badge("permissions.allow_units")}</span>
          <textarea data-path="permissions.allow_units" data-array="true" rows="4" placeholder="ciadpi-dotbridge.service, llama-qwen4vk.service">${esc((permissions.allow_units || []).join(", "))}</textarea>
        </label>
        <div class="settings-note">Действия выполняются через <code>systemctl</code> без shell. Если у сервиса нет прав в polkit/sudoers, действие вернёт ошибку и всё равно попадёт в аудит. MCP-инструменты действий появятся отдельно; сейчас MCP read-only.</div>
        <div class="settings-note">Журнал аудита: <code>~/.local/share/nekoscope/audit.jsonl</code> · API <code>/api/audit</code></div>
      `;
    } else if (activeTab === "view") {
      const kinds = new Set(values.ui.cluster_kinds || []);
      body.innerHTML = `
        <div class="settings-note">Кластеры сворачивают выбранные типы, когда узлов больше порога. Клавиша G / кнопка ◧.</div>
        <label class="field checkbox-field">
          <input type="checkbox" data-path="ui.clusters" ${values.ui.clusters ? "checked" : ""}>
          <span>Включить кластеры</span>
        </label>
        ${numField("Порог кластера", "ui.cluster_min_count", values.ui.cluster_min_count, "1", "2", "100")}
        <label class="field"><span>Подписи ${badge("ui.labels")}</span>
          <select data-path="ui.labels">${options(["auto", "always", "off"], values.ui.labels)}</select>
        </label>
        <label class="field checkbox-field">
          <input type="checkbox" data-path="ui.semantic_zoom" ${values.ui.semantic_zoom ? "checked" : ""}>
          <span>Semantic zoom: далеко — кластеры, близко — узлы</span>
        </label>
        <label class="field"><span>Размер узлов ${badge("ui.size_by")}</span>
          <select data-path="ui.size_by">${labeledOptions(
            [
              ["degree", "степень (связи)"],
              ["rss_mb", "RSS, МБ"],
              ["messages", "сообщения"],
              ["tokens", "токены"],
            ],
            values.ui.size_by
          )}</select>
        </label>
        <h3 class="settings-section">Типы для кластеризации</h3>
        <div class="kind-grid">
          ${CLUSTERABLE.map(
            (kind) =>
              `<label class="kind-item"><input type="checkbox" data-kind-toggle="${kind}" ${kinds.has(kind) ? "checked" : ""}><span>${esc(kind)}</span></label>`
          ).join("")}
        </div>
        <h3 class="settings-section">Сохранённые виды</h3>
        <div id="saved-views" class="saved-views small">загрузка…</div>
        <button id="save-current-view" class="ghost" style="margin-top:8px">Сохранить текущий вид</button>
      `;
      renderSavedViews();
    } else {
      const pretty = JSON.stringify(
        {
          path: data ? data.path : "",
          exists: data ? data.exists : false,
          warnings: data ? data.warnings : [],
          values,
          sources,
        },
        null,
        2
      );
      body.innerHTML = `
        <div class="settings-note">Эффективный конфиг: env > файл > defaults. Значения из env не записываются в файл.</div>
        <div class="endpoint-actions" style="margin-bottom:10px">
          <button id="validate-config" class="ghost">Валидировать</button>
          <button id="export-config" class="ghost">Экспорт JSON</button>
          <label class="ghost import-label">Импорт<input type="file" id="import-config" accept="application/json" hidden></label>
          <span id="validate-result" class="test-result"></span>
        </div>
        <div id="config-diff" class="settings-note"></div>
        <pre class="config-pre">${esc(pretty)}</pre>
        <div class="settings-note">Файл: ${esc(data ? data.path : "")}</div>
      `;
      renderConfigDiff();
    }
  }

  async function load() {
    try {
      const response = await fetch(API, { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      data = await response.json();
      values = JSON.parse(JSON.stringify(data.values));
      sources = data.sources || {};
      render();
    } catch (error) {
      toast("Не удалось прочитать настройки: " + error, true);
    }
  }

  function toast(message, bad = false) {
    toastEl.textContent = message;
    toastEl.className = `toast${bad ? " bad" : ""}`;
    toastEl.classList.remove("hidden");
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(() => toastEl.classList.add("hidden"), 3500);
  }

  async function save() {
    if (busy) return;
    busy = true;
    saveButton.disabled = true;
    saveButton.textContent = "Сохраняю…";
    try {
      const response = await fetch(API, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const result = await response.json();
      if (!response.ok) {
        toast("Ошибка валидации: " + JSON.stringify(result.detail || result), true);
        return;
      }
      data = result;
      values = JSON.parse(JSON.stringify(result.values));
      sources = result.sources || {};
      render();
      toast("Сохранено в " + result.path);
      if (window.NekoScope && result.values.ui) window.NekoScope.applyUiSettings(result.values.ui);
    } catch (error) {
      toast("Не удалось сохранить: " + error, true);
    } finally {
      busy = false;
      saveButton.disabled = false;
      saveButton.textContent = "Сохранить";
    }
  }

  async function reload() {
    try {
      const response = await fetch(API + "/reload", { method: "POST" });
      if (!response.ok) throw new Error(response.status);
      data = await response.json();
      values = JSON.parse(JSON.stringify(data.values));
      sources = data.sources || {};
      render();
      toast("Перечитано из файла");
    } catch (error) {
      toast("Не удалось перечитать: " + error, true);
    }
  }

  async function renderSavedViews() {
    const container = body.querySelector("#saved-views");
    if (!container) return;
    try {
      const response = await fetch("/api/views", { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      const payload = await response.json();
      const views = payload.views || [];
      container.innerHTML = views.length
        ? views
            .map(
              (view) => `<div class="saved-view">
                <span class="sv-name">${esc(view.name)}</span>
                <span class="sv-actions">
                  <button data-view-apply="${esc(view.id)}">Открыть</button>
                  <button data-view-delete="${esc(view.id)}">×</button>
                </span>
              </div>`
            )
            .join("")
        : "пока нет сохранённых видов";
    } catch (error) {
      container.textContent = "не удалось загрузить виды";
    }
  }

  async function saveCurrentView() {
    const name = window.prompt("Название вида", new Date().toLocaleString("ru-RU"));
    if (!name || !name.trim()) return;
    if (!window.NekoScope || !window.NekoScope.saveView) {
      toast("UI графа ещё не готов", true);
      return;
    }
    try {
      await window.NekoScope.saveView(name.trim());
      await renderSavedViews();
      toast("Вид сохранён");
    } catch (error) {
      toast("Не удалось сохранить вид: " + error, true);
    }
  }

  async function deleteView(id) {
    try {
      const response = await fetch("/api/views/" + encodeURIComponent(id), { method: "DELETE" });
      if (!response.ok) throw new Error(response.status);
      if (window.NekoScope && window.NekoScope.refreshViews) await window.NekoScope.refreshViews();
      await renderSavedViews();
      toast("Вид удалён");
    } catch (error) {
      toast("Не удалось удалить вид: " + error, true);
    }
  }

  function flatten(value, prefix = "", output = {}) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [key, item] of Object.entries(value)) {
        flatten(item, prefix ? `${prefix}.${key}` : key, output);
      }
    } else {
      output[prefix] = value;
    }
    return output;
  }

  function deepMerge(destination, source) {
    for (const [key, value] of Object.entries(source)) {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        if (!destination[key] || typeof destination[key] !== "object") destination[key] = {};
        deepMerge(destination[key], value);
      } else {
        destination[key] = value;
      }
    }
  }

  function renderConfigDiff() {
    const element = body.querySelector("#config-diff");
    if (!element || !data) return;
    const current = flatten(values);
    const saved = flatten(data.values || {});
    const keys = new Set([...Object.keys(current), ...Object.keys(saved)]);
    const changed = [...keys].filter(
      (key) => JSON.stringify(current[key]) !== JSON.stringify(saved[key])
    );
    const restart = changed.filter((key) => key === "server.host" || key === "server.port");
    if (!changed.length) {
      element.textContent = "Изменений нет — значения совпадают с сохранёнными.";
      return;
    }
    element.innerHTML =
      `<b>Изменено: ${changed.length}</b><br>${changed
        .slice(0, 14)
        .map((key) => esc(key))
        .join(", ")}${changed.length > 14 ? "…" : ""}` +
      (restart.length
        ? `<br><span style="color:var(--warn)">Нужен рестарт: ${restart.map((key) => esc(key)).join(", ")}</span>`
        : "");
  }

  function exportConfig() {
    const blob = new Blob([JSON.stringify(values, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "nekoscope-config.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Конфиг экспортирован");
  }

  async function importConfig(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object") throw new Error("ожидался JSON-объект");
      const response = await fetch(API + "/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const result = await response.json();
      if (!result.ok) {
        throw new Error(
          (result.errors || [])
            .map((item) => `${(item.loc || []).join(".")}: ${item.msg}`)
            .join("; ")
        );
      }
      const merged = JSON.parse(JSON.stringify(values));
      deepMerge(merged, parsed);
      values = merged;
      render();
      toast("Импортировано — проверьте и сохраните");
    } catch (error) {
      toast("Импорт не удался: " + error, true);
    }
  }

  function renderTestResult(element, result) {
    if (!element) return;
    if (!result) {
      element.className = "test-result bad";
      element.textContent = "нет результата";
      return;
    }
    if (result.ok) {
      element.className = "test-result ok";
      element.textContent = `OK · ${result.latency_ms} мс · моделей: ${result.models.length}`;
    } else {
      element.className = "test-result bad";
      const models = result.models && result.models.length ? ` · моделей: ${result.models.length}` : "";
      element.textContent = (result.error || "ошибка") + models;
    }
  }

  async function testOne(index) {
    const endpoint = values.ai.endpoints[index];
    if (!endpoint) return;
    const element = body.querySelector(`[data-test-result="${index}"]`);
    if (element) {
      element.className = "test-result";
      element.textContent = "проверяю…";
    }
    try {
      const response = await fetch(API + "/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(JSON.stringify(result.detail || result));
      renderTestResult(element, result.results ? result.results[0] : null);
    } catch (error) {
      if (element) {
        element.className = "test-result bad";
        element.textContent = String(error.message || error);
      }
    }
  }

  async function testAll() {
    const summary = body.querySelector("#test-all-result");
    if (summary) {
      summary.className = "test-result";
      summary.textContent = "проверяю все…";
    }
    try {
      const response = await fetch(API + "/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoints: values.ai.endpoints }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(JSON.stringify(result.detail || result));
      const results = result.results || [];
      results.forEach((item, index) => {
        renderTestResult(body.querySelector(`[data-test-result="${index}"]`), item);
      });
      const ok = results.filter((item) => item.ok).length;
      if (summary) {
        summary.className = ok === results.length ? "test-result ok" : "test-result bad";
        summary.textContent = `${ok}/${results.length} эндпоинтов живы`;
      }
    } catch (error) {
      if (summary) {
        summary.className = "test-result bad";
        summary.textContent = String(error.message || error);
      }
    }
  }

  // ---------- events ----------
  drawer.querySelector("#settings-close").addEventListener("click", close);
  saveButton.addEventListener("click", save);
  drawer.querySelector("#settings-reload").addEventListener("click", reload);

  tabs.addEventListener("click", (ev) => {
    const button = ev.target.closest("[data-tab]");
    if (!button) return;
    activeTab = button.dataset.tab;
    render();
  });

  body.addEventListener("input", (ev) => {
    const element = ev.target;
    if (element.dataset.path) {
      let value = element.type === "checkbox" ? element.checked : element.value;
      if (element.type === "number") value = Number(value);
      if (element.dataset.array === "true") {
        value = String(element.value)
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean);
        if (element.dataset.number === "true") value = value.map((part) => Number(part));
      }
      setPath(values, element.dataset.path, value);
    }
    if (element.dataset.ep !== undefined) {
      const endpoint = values.ai.endpoints[Number(element.dataset.ep)];
      if (endpoint) endpoint[element.dataset.field] = element.value;
    }
    if (element.dataset.kindToggle) {
      const kind = element.dataset.kindToggle;
      const set = new Set(values.ui.cluster_kinds || []);
      if (element.checked) set.add(kind);
      else set.delete(kind);
      values.ui.cluster_kinds = [...set];
    }
  });

  body.addEventListener("change", (ev) => {
    const element = ev.target;
    if (element.dataset.kindToggle) {
      const kind = element.dataset.kindToggle;
      const set = new Set(values.ui.cluster_kinds || []);
      if (element.checked) set.add(kind);
      else set.delete(kind);
      values.ui.cluster_kinds = [...set];
    }
    if (element.dataset.path === "ui.clusters") {
      values.ui.clusters = element.checked;
    }
    if (element.id === "import-config" && element.files && element.files[0]) {
      importConfig(element.files[0]);
    }
  });

  body.addEventListener("click", (ev) => {
    const testButton = ev.target.closest("[data-test]");
    if (testButton) {
      testOne(Number(testButton.dataset.test));
      return;
    }
    const removeButton = ev.target.closest("[data-remove]");
    if (removeButton) {
      values.ai.endpoints.splice(Number(removeButton.dataset.remove), 1);
      render();
      return;
    }
    const applyViewButton = ev.target.closest("[data-view-apply]");
    if (applyViewButton) {
      if (window.NekoScope && window.NekoScope.applyViewById) {
        window.NekoScope.applyViewById(applyViewButton.dataset.viewApply);
        toast("Вид применён");
      }
      return;
    }
    const deleteViewButton = ev.target.closest("[data-view-delete]");
    if (deleteViewButton) {
      deleteView(deleteViewButton.dataset.viewDelete);
      return;
    }
    if (ev.target.closest("#save-current-view")) {
      saveCurrentView();
      return;
    }
    if (ev.target.closest("#export-config")) {
      exportConfig();
      return;
    }
    if (ev.target.closest("#ep-add")) {
      values.ai.endpoints.push({
        name: `endpoint-${values.ai.endpoints.length + 1}`,
        role: "copilot.fast",
        base_url: "http://127.0.0.1:8801/v1",
        model: "",
        api_key_env: "",
      });
      render();
      return;
    }
    if (ev.target.closest("#test-all")) {
      testAll();
      return;
    }
    if (ev.target.closest("#validate-config")) {
      validate();
    }
  });

  async function validate() {
    const result = body.querySelector("#validate-result");
    if (result) {
      result.className = "test-result";
      result.textContent = "проверяю…";
    }
    try {
      const response = await fetch(API + "/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const payload = await response.json();
      if (payload.ok) {
        if (result) {
          result.className = "test-result ok";
          result.textContent = "конфиг валиден";
        }
      } else {
        if (result) {
          result.className = "test-result bad";
          result.textContent = (payload.errors || [])
            .map((item) => `${(item.loc || []).join(".")}: ${item.msg}`)
            .join("; ");
        }
      }
    } catch (error) {
      if (result) {
        result.className = "test-result bad";
        result.textContent = String(error.message || error);
      }
    }
  }

  function open() {
    drawer.classList.remove("hidden");
    closeOtherPanels();
    if (!data) load();
    else render();
  }

  function close() {
    drawer.classList.add("hidden");
  }

  function closeOtherPanels() {
    document.getElementById("details")?.classList.add("hidden");
    document.getElementById("ask-panel")?.classList.add("hidden");
  }

  document.getElementById("btn-settings").addEventListener("click", open);
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !drawer.classList.contains("hidden")) close();
  });

  window.NekoSettings = { open, close };
})();
