/* NekoScope — live force-directed graph. Stage 1: no build step, no deps. */
(() => {
  "use strict";

  const TAU = Math.PI * 2;
  const KIND_COLORS = {
    machine: "#9aa4b2",
    harness: "#ff8a4c",
    provider: "#b98cff",
    model: "#3ddc97",
    service: "#4da3ff",
    session: "#ffd166",
    note: "#e6e6e6",
    task: "#ff5c8a",
    project: "#7ee7ff",
    datasource: "#9be15d",
  };
  const KIND_LABELS = {
    machine: "машина",
    harness: "харнес",
    provider: "провайдер",
    model: "модель",
    service: "сервис",
    session: "сессия",
    note: "заметка",
    task: "задача",
    project: "проект",
    datasource: "данные",
  };

  const canvas = document.getElementById("canvas");
  const ctx = canvas.getContext("2d");
  const stage = document.getElementById("stage");
  const tooltip = document.getElementById("tooltip");
  const details = document.getElementById("details");
  const askPanel = document.getElementById("ask-panel");
  const chatLog = document.getElementById("chat-log");
  const askForm = document.getElementById("ask-form");
  const askInput = document.getElementById("ask-input");
  const statusBar = document.getElementById("status");
  const statusText = document.getElementById("status-text");

  const state = {
    nodes: new Map(),
    edges: [],
    kinds: new Map(),
    hiddenKinds: new Set(),
    selected: null,
    hover: null,
    query: "",
    view: { x: 0, y: 0, k: 1 },
    size: { w: 0, h: 0, dpr: 1 },
    alpha: 1,
    draggingNode: null,
    panning: false,
    panStart: null,
    moved: 0,
    live: false,
    askBusy: false,
    lastGenerated: "",
    refreshMs: 0,
  };

  // ---------- helpers ----------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const kindColor = (kind) => KIND_COLORS[kind] || "#8b96a8";
  const kindLabel = (kind) => KIND_LABELS[kind] || kind;

  function statusClass(status) {
    const value = String(status || "").toLowerCase();
    if (["up", "running", "active", "served", "configured", "ok"].includes(value)) return "ok";
    if (["down", "failed", "error", "missing"].includes(value)) return "bad";
    return "warn";
  }

  function truncate(text, n) {
    const value = String(text || "");
    return value.length > n ? value.slice(0, n - 1) + "…" : value;
  }

  function worldToScreen(point) {
    return {
      x: (point.x - state.view.x) * state.view.k + state.size.w / 2,
      y: (point.y - state.view.y) * state.view.k + state.size.h / 2,
    };
  }

  function screenToWorld(px, py) {
    return {
      x: (px - state.size.w / 2) / state.view.k + state.view.x,
      y: (py - state.size.h / 2) / state.view.k + state.view.y,
    };
  }

  function nodeRadius(node) {
    return 7 + Math.min(6, (node.deg || 0) * 0.9);
  }

  function localPoint(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  // ---------- data ----------
  async function fetchGraph() {
    try {
      const response = await fetch("/api/graph", { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      applySnapshot(await response.json());
      state.live = state.live || false;
    } catch (err) {
      setStatus(false, "нет связи с API");
    }
  }

  function applySnapshot(snapshot) {
    const incoming = new Map();
    for (const raw of snapshot.nodes || []) incoming.set(raw.id, raw);

    for (const id of [...state.nodes.keys()]) {
      if (!incoming.has(id)) state.nodes.delete(id);
    }

    const fresh = [];
    for (const [id, raw] of incoming) {
      let node = state.nodes.get(id);
      if (!node) {
        node = { id, x: 0, y: 0, vx: 0, vy: 0, placed: false };
        fresh.push(node);
        state.nodes.set(id, node);
      }
      Object.assign(node, {
        kind: raw.kind,
        name: raw.name,
        status: raw.status || "",
        summary: raw.summary || "",
        props: raw.props || {},
      });
      node.deg = 0;
    }

    state.edges = [];
    for (const raw of snapshot.edges || []) {
      const a = state.nodes.get(raw.source);
      const b = state.nodes.get(raw.target);
      if (!a || !b) continue;
      state.edges.push({ source: raw.source, target: raw.target, kind: raw.kind, a, b });
      a.deg += 1;
      b.deg += 1;
    }

    for (const node of fresh) {
      if (node.placed) continue;
      const neighbor = state.edges
        .filter((e) => e.a === node || e.b === node)
        .map((e) => (e.a === node ? e.b : e.a))
        .find((n) => n.placed);
      if (neighbor) {
        const angle = Math.random() * TAU;
        const dist = 70 + Math.random() * 70;
        node.x = neighbor.x + Math.cos(angle) * dist;
        node.y = neighbor.y + Math.sin(angle) * dist;
      } else {
        const angle = Math.random() * TAU;
        const dist = 120 + Math.random() * 180;
        node.x = Math.cos(angle) * dist;
        node.y = Math.sin(angle) * dist;
      }
      node.placed = true;
    }

    state.kinds = new Map();
    for (const node of state.nodes.values()) {
      state.kinds.set(node.kind, (state.kinds.get(node.kind) || 0) + 1);
    }

    state.alpha = 1;
    state.lastGenerated = snapshot.generated_at || "";
    state.refreshMs = snapshot.refresh_ms || 0;
    renderStats();
    renderLegend();
    if (state.selected && !state.nodes.has(state.selected)) closeDetails();
    if (details.dataset.open === "1" && state.selected) loadDetails(state.selected);
  }

  // ---------- physics ----------
  function stepPhysics() {
    const nodes = [...state.nodes.values()];
    const maxDist2 = 160000;

    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy || 0.01;
        if (d2 > maxDist2) continue;
        const d = Math.sqrt(d2);
        const force = 2600 / d2;
        const fx = (dx / d) * force;
        const fy = (dy / d) * force;
        a.vx -= fx; a.vy -= fy;
        b.vx += fx; b.vy += fy;
      }
    }

    for (const edge of state.edges) {
      const a = edge.a;
      const b = edge.b;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 0.01;
      const rest = 125;
      const k = (d - rest) * 0.0045;
      const fx = (dx / d) * k;
      const fy = (dy / d) * k;
      a.vx += fx; a.vy += fy;
      b.vx -= fx; b.vy -= fy;
    }

    for (const node of nodes) {
      node.vx += -node.x * 0.0009;
      node.vy += -node.y * 0.0009;
      node.vx *= 0.86;
      node.vy *= 0.86;
      const speed = Math.hypot(node.vx, node.vy);
      if (speed > 14) {
        node.vx *= 14 / speed;
        node.vy *= 14 / speed;
      }
      if (!node.dragging) {
        node.x += node.vx;
        node.y += node.vy;
      }
    }

    state.alpha *= 0.985;
  }

  // ---------- drawing ----------
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = stage.getBoundingClientRect();
    state.size = { w: rect.width, h: rect.height, dpr };
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    canvas.style.width = rect.width + "px";
    canvas.style.height = rect.height + "px";
  }

  function drawGrid() {
    const { w, h } = state.size;
    const spacing = clamp(58 * state.view.k, 26, 130);
    const offsetX = ((state.view.x * state.view.k) % spacing + spacing) % spacing;
    const offsetY = ((state.view.y * state.view.k) % spacing + spacing) % spacing;
    ctx.fillStyle = "rgba(140,170,210,0.10)";
    for (let x = offsetX - spacing; x < w + spacing; x += spacing) {
      for (let y = offsetY - spacing; y < h + spacing; y += spacing) {
        ctx.fillRect(x, y, 1.4, 1.4);
      }
    }
  }

  function isDimmed(node) {
    if (state.hiddenKinds.has(node.kind)) return true;
    if (!state.query) return false;
    const q = state.query.toLowerCase();
    return !(
      String(node.name || "").toLowerCase().includes(q) ||
      String(node.id || "").toLowerCase().includes(q) ||
      String(node.kind || "").toLowerCase().includes(q)
    );
  }

  function draw() {
    const { w, h, dpr } = state.size;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawGrid();

    const selected = state.selected ? state.nodes.get(state.selected) : null;
    const hover = state.hover ? state.nodes.get(state.hover) : null;
    const focus = new Set();
    if (selected) {
      focus.add(selected.id);
      for (const edge of state.edges) {
        if (edge.source === selected.id) focus.add(edge.target);
        if (edge.target === selected.id) focus.add(edge.source);
      }
    }

    for (const edge of state.edges) {
      const a = edge.a;
      const b = edge.b;
      if (state.hiddenKinds.has(a.kind) || state.hiddenKinds.has(b.kind)) continue;
      const pa = worldToScreen(a);
      const pb = worldToScreen(b);
      if ((pa.x < -60 && pb.x < -60) || (pa.x > w + 60 && pb.x > w + 60)) continue;
      if ((pa.y < -60 && pb.y < -60) || (pa.y > h + 60 && pb.y > h + 60)) continue;

      const highlighted = selected && (edge.source === selected.id || edge.target === selected.id);
      const dimA = isDimmed(a);
      const dimB = isDimmed(b);
      if (dimA && dimB && !highlighted) continue;

      ctx.globalAlpha = dimA || dimB ? 0.12 : 1;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.lineWidth = highlighted ? 1.7 : 1;
      ctx.strokeStyle = highlighted
        ? kindColor(selected.kind)
        : "rgba(150,175,205,0.16)";
      ctx.stroke();

      if (highlighted) {
        const color = kindColor(selected.kind);
        const angle = Math.atan2(pb.y - pa.y, pb.x - pa.x);
        const tx = pb.x - Math.cos(angle) * 10;
        const ty = pb.y - Math.sin(angle) * 10;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx - Math.cos(angle - 0.5) * 7, ty - Math.sin(angle - 0.5) * 7);
        ctx.lineTo(tx - Math.cos(angle + 0.5) * 7, ty - Math.sin(angle + 0.5) * 7);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.9;
        ctx.fill();

        const mx = (pa.x + pb.x) / 2;
        const my = (pa.y + pb.y) / 2;
        ctx.globalAlpha = 0.85;
        ctx.font = "9.5px ui-sans-serif, system-ui, sans-serif";
        ctx.fillStyle = "rgba(200,214,232,0.75)";
        ctx.textAlign = "center";
        ctx.fillText(edge.kind, mx, my - 4);
      }
    }
    ctx.globalAlpha = 1;

    const ordered = [...state.nodes.values()].sort((a, b) => {
      const rank = (n) => (n === selected ? 2 : n === hover ? 1 : 0);
      return rank(a) - rank(b);
    });

    for (const node of ordered) {
      const color = kindColor(node.kind);
      const dim = isDimmed(node);
      ctx.globalAlpha = dim ? 0.16 : 1;

      const p = worldToScreen(node);
      const r = clamp(nodeRadius(node) * state.view.k, 5.5, 26);
      if (p.x < -80 || p.x > w + 80 || p.y < -80 || p.y > h + 80) {
        ctx.globalAlpha = 1;
        continue;
      }

      const isSelected = node === selected;
      const isHover = node === hover;

      if (isSelected || isHover) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 4, 0, TAU);
        ctx.fillStyle = color + "22";
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.fillStyle = "rgba(10,14,22,0.96)";
      ctx.fill();
      ctx.lineWidth = isSelected ? 3 : 2;
      ctx.strokeStyle = color;
      if (isSelected || isHover) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 22;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      if (isSelected) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 9, 0, TAU);
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = color + "88";
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const sc = statusClass(node.status);
      const dot = sc === "ok" ? "#43d17a" : sc === "bad" ? "#ff5f6d" : "#ffc857";
      ctx.beginPath();
      ctx.arc(p.x + r * 0.72, p.y + r * 0.72, Math.max(2.6, r * 0.18), 0, TAU);
      ctx.fillStyle = dot;
      ctx.fill();

      if (state.view.k > 0.55 || isHover || isSelected) {
        ctx.font = `${isSelected ? "600 " : ""}11px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = isSelected ? "#f2f6fc" : "rgba(224,232,244,0.82)";
        ctx.fillText(truncate(node.name, isSelected ? 30 : 24), p.x, p.y + r + 14);
      }
    }
    ctx.globalAlpha = 1;
  }

  function renderLoop() {
    if (state.alpha > 0.02 || state.draggingNode || state.panning) stepPhysics();
    draw();
    requestAnimationFrame(renderLoop);
  }

  // ---------- hit testing ----------
  function hitTest(px, py) {
    const world = screenToWorld(px, py);
    let best = null;
    let bestDist = Infinity;
    const tolerance = 8 / state.view.k;
    for (const node of state.nodes.values()) {
      if (state.hiddenKinds.has(node.kind)) continue;
      const dist = Math.hypot(node.x - world.x, node.y - world.y);
      const r = nodeRadius(node) + tolerance;
      if (dist <= r && dist < bestDist) {
        best = node;
        bestDist = dist;
      }
    }
    return best;
  }

  // ---------- interactions ----------
  canvas.addEventListener("pointerdown", (ev) => {
    const { x, y } = localPoint(ev);
    const node = hitTest(x, y);
    state.moved = 0;
    if (node) {
      state.draggingNode = node.id;
      node.dragging = true;
      selectNode(node.id);
    } else {
      state.panning = true;
      state.panStart = {
        x: ev.clientX,
        y: ev.clientY,
        vx: state.view.x,
        vy: state.view.y,
      };
    }
    canvas.classList.add("dragging");
    canvas.setPointerCapture(ev.pointerId);
  });

  canvas.addEventListener("pointermove", (ev) => {
    const { x, y } = localPoint(ev);

    if (state.draggingNode) {
      const node = state.nodes.get(state.draggingNode);
      if (node) {
        const world = screenToWorld(x, y);
        node.x = world.x;
        node.y = world.y;
        node.vx = 0;
        node.vy = 0;
        node.placed = true;
        state.moved += Math.abs(ev.movementX) + Math.abs(ev.movementY);
        state.alpha = Math.max(state.alpha, 0.3);
      }
      hideTooltip();
      return;
    }

    if (state.panning && state.panStart) {
      state.view.x = state.panStart.vx - (ev.clientX - state.panStart.x) / state.view.k;
      state.view.y = state.panStart.vy - (ev.clientY - state.panStart.y) / state.view.k;
      state.moved += Math.abs(ev.movementX) + Math.abs(ev.movementY);
      hideTooltip();
      return;
    }

    const node = hitTest(x, y);
    if (node) {
      state.hover = node.id;
      canvas.classList.add("hovering");
      showTooltip(node, x, y);
    } else {
      state.hover = null;
      canvas.classList.remove("hovering");
      hideTooltip();
    }
  });

  canvas.addEventListener("pointerup", (ev) => {
    if (state.draggingNode) {
      const node = state.nodes.get(state.draggingNode);
      if (node) node.dragging = false;
      state.draggingNode = null;
    } else if (state.panning && state.moved < 5) {
      selectNode(null);
    }
    state.panning = false;
    state.panStart = null;
    canvas.classList.remove("dragging");
    if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
  });

  canvas.addEventListener("pointerleave", () => {
    if (!state.draggingNode && !state.panning) {
      state.hover = null;
      hideTooltip();
    }
  });

  canvas.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      const { x, y } = localPoint(ev);
      const before = screenToWorld(x, y);
      const factor = Math.exp(-ev.deltaY * 0.0013);
      state.view.k = clamp(state.view.k * factor, 0.12, 4);
      const after = screenToWorld(x, y);
      state.view.x += before.x - after.x;
      state.view.y += before.y - after.y;
    },
    { passive: false }
  );

  function showTooltip(node, x, y) {
    tooltip.classList.remove("hidden");
    tooltip.innerHTML = `
      <div class="t-name" style="color:${kindColor(node.kind)}">${escapeHtml(node.name)}</div>
      <div class="t-meta">${escapeHtml(kindLabel(node.kind))} · ${escapeHtml(node.status || "—")}</div>
      ${node.summary ? `<div class="t-meta" style="margin-top:4px">${escapeHtml(truncate(node.summary, 80))}</div>` : ""}
    `;
    const rect = stage.getBoundingClientRect();
    const width = tooltip.offsetWidth || 220;
    const height = tooltip.offsetHeight || 60;
    const px = clamp(x + 16, 8, rect.width - width - 8);
    const py = clamp(y + 16, 8, rect.height - height - 8);
    tooltip.style.left = px + "px";
    tooltip.style.top = py + "px";
  }

  function hideTooltip() {
    tooltip.classList.add("hidden");
  }

  function escapeHtml(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ---------- selection & details ----------
  function selectNode(id) {
    state.selected = id;
    if (!id) {
      closeDetails();
      return;
    }
    details.classList.remove("hidden");
    details.dataset.open = "1";
    loadDetails(id);
  }

  async function loadDetails(id) {
    const node = state.nodes.get(id);
    if (!node) return;
    document.getElementById("det-kind").textContent = kindLabel(node.kind);
    document.getElementById("det-kind").style.color = kindColor(node.kind);
    document.getElementById("det-name").textContent = node.name;

    const body = document.getElementById("det-body");
    body.innerHTML = `<div class="det-sec"><div class="det-status"><span class="dot ${statusClass(node.status)}"></span>${escapeHtml(node.status || "—")}</div></div>`;

    if (node.summary) {
      body.insertAdjacentHTML(
        "beforeend",
        `<div class="det-sec"><div class="det-summary">${escapeHtml(node.summary)}</div></div>`
      );
    }

    const props = Object.entries(node.props || {}).filter(([, v]) => v !== null && v !== "" && v !== undefined);
    if (props.length) {
      const rows = props
        .map(([key, value]) => {
          const text = typeof value === "object" ? JSON.stringify(value) : String(value);
          return `<div class="kv-row"><div class="k">${escapeHtml(key)}</div><div class="v">${escapeHtml(truncate(text, 220))}</div></div>`;
        })
        .join("");
      body.insertAdjacentHTML(
        "beforeend",
        `<div class="det-sec"><h3>Свойства</h3><div class="kv">${rows}</div></div>`
      );
    }

    try {
      const response = await fetch(`/api/entity/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      const data = await response.json();
      const renderLink = (item, direction) => {
        const arrow = direction === "out" ? "→" : "←";
        return `<div class="link-row" data-link="${escapeHtml(item.id)}">
          <span class="arrow">${arrow}</span>
          <span class="link-name">${escapeHtml(item.name)}</span>
          <span class="link-kind">${escapeHtml(item.edge)}</span>
        </div>`;
      };
      const outgoing = (data.neighbors?.out || []).map((item) => renderLink(item, "out"));
      const incoming = (data.neighbors?.in || []).map((item) => renderLink(item, "in"));
      const all = [...outgoing, ...incoming];
      if (all.length) {
        body.insertAdjacentHTML(
          "beforeend",
          `<div class="det-sec"><h3>Связи (${all.length})</h3><div class="links">${all.join("")}</div></div>`
        );
        body.querySelectorAll(".link-row").forEach((row) => {
          row.addEventListener("click", () => {
            const target = row.dataset.link;
            if (target && state.nodes.has(target)) {
              selectNode(target);
              focusNode(target);
            }
          });
        });
      }
    } catch (err) {
      /* graph API hiccup — details still show what we have */
    }
  }

  function focusNode(id) {
    const node = state.nodes.get(id);
    if (!node) return;
    state.view.x = node.x;
    state.view.y = node.y;
    state.view.k = Math.max(state.view.k, 1.1);
    state.alpha = 1;
  }

  function closeDetails() {
    details.classList.add("hidden");
    details.dataset.open = "0";
    state.selected = null;
  }

  document.getElementById("det-close").addEventListener("click", closeDetails);

  // ---------- stats & legend ----------
  function renderStats() {
    const nodes = [...state.nodes.values()];
    const harnesses = nodes.filter((n) => n.kind === "harness");
    const providers = nodes.filter((n) => n.kind === "provider" && String(n.id).startsWith("llm:"));
    const providersUp = providers.filter((n) => n.status === "up").length;
    const services = nodes.filter((n) => n.kind === "service");
    const failed = services.filter((n) => n.status === "failed").length;
    const sessions = nodes.filter((n) => n.kind === "session");
    const activeSessions = sessions.filter((n) => n.status === "active").length;

    const chips = [
      `<span class="stat"><b>${nodes.length}</b> узлов · <b>${state.edges.length}</b> связей</span>`,
      `<span class="stat"><span class="dot ok"></span><b>${harnesses.length}</b> харнесов</span>`,
      `<span class="stat"><span class="dot ${providersUp === providers.length ? "ok" : "bad"}"></span><b>${providersUp}/${providers.length}</b> LLM</span>`,
      `<span class="stat"><span class="dot ${failed ? "bad" : "ok"}"></span><b>${failed}</b> упавших</span>`,
      `<span class="stat"><span class="dot warn"></span><b>${activeSessions}</b> активных сессий</span>`,
    ];
    document.getElementById("stats").innerHTML = chips.join("");
  }

  function renderLegend() {
    const legend = document.getElementById("legend");
    const items = [...state.kinds.entries()].sort((a, b) => b[1] - a[1]);
    legend.innerHTML = items
      .map(([kind, count]) => {
        const color = kindColor(kind);
        const off = state.hiddenKinds.has(kind) ? " off" : "";
        return `<div class="legend-item${off}" data-kind="${kind}">
          <span class="swatch" style="color:${color}"></span>
          <span>${escapeHtml(kindLabel(kind))}</span>
          <span class="count">${count}</span>
        </div>`;
      })
      .join("");
    legend.querySelectorAll(".legend-item").forEach((item) => {
      item.addEventListener("click", () => {
        const kind = item.dataset.kind;
        if (state.hiddenKinds.has(kind)) state.hiddenKinds.delete(kind);
        else state.hiddenKinds.add(kind);
        renderLegend();
      });
    });
  }

  // ---------- camera ----------
  function fitView() {
    const nodes = [...state.nodes.values()].filter((n) => !state.hiddenKinds.has(n.kind));
    if (!nodes.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of nodes) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x);
      maxY = Math.max(maxY, node.y);
    }
    const pad = 130;
    const width = Math.max(maxX - minX, 200);
    const height = Math.max(maxY - minY, 200);
    state.view.k = clamp(
      Math.min((state.size.w - pad) / width, (state.size.h - pad) / height),
      0.15,
      2.2
    );
    state.view.x = (minX + maxX) / 2;
    state.view.y = (minY + maxY) / 2;
  }

  document.getElementById("btn-fit").addEventListener("click", fitView);

  // ---------- search ----------
  const search = document.getElementById("search");
  search.addEventListener("input", () => {
    state.query = search.value.trim();
  });
  search.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      const q = state.query.toLowerCase();
      const match = [...state.nodes.values()].find(
        (n) => !isDimmed(n) && String(n.name).toLowerCase().includes(q)
      );
      if (match) {
        selectNode(match.id);
        focusNode(match.id);
      }
    }
  });

  // ---------- ask panel ----------
  function openAsk() {
    askPanel.classList.remove("hidden");
    closeDetails();
    askInput.focus();
  }
  function closeAsk() {
    askPanel.classList.add("hidden");
  }

  document.getElementById("btn-ask").addEventListener("click", openAsk);
  document.getElementById("ask-close").addEventListener("click", closeAsk);

  function addBubble(text, cls) {
    const bubble = document.createElement("div");
    bubble.className = `bubble ${cls}`;
    bubble.textContent = text;
    chatLog.appendChild(bubble);
    chatLog.scrollTop = chatLog.scrollHeight;
    return bubble;
  }

  askForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const question = askInput.value.trim();
    if (!question || state.askBusy) return;
    state.askBusy = true;
    askInput.value = "";
    addBubble(question, "user");
    const pending = addBubble("Neko думает…", "ai pending");
    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      const data = await response.json();
      pending.remove();
      addBubble(data.answer || "Пустой ответ.", "ai");
      if (data.model) {
        addBubble(`модель: ${data.model}${data.endpoint ? " @ " + data.endpoint : ""}`, "meta");
      }
    } catch (err) {
      pending.remove();
      addBubble("Не получилось спросить модель: " + err, "meta");
    } finally {
      state.askBusy = false;
    }
  });

  // ---------- live connection ----------
  function setStatus(live, text) {
    state.live = live;
    statusBar.classList.toggle("live", live);
    statusBar.classList.toggle("offline", !live);
    statusText.textContent = text;
  }

  function connect() {
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    let socket;
    try {
      socket = new WebSocket(`${protocol}://${location.host}/ws`);
    } catch (err) {
      setTimeout(connect, 3000);
      return;
    }
    socket.addEventListener("open", () => {
      setStatus(true, "live · подписка на граф");
    });
    socket.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch (err) {
        return;
      }
      if (msg.type === "snapshot") {
        applySnapshot(msg);
        const stamp = msg.generated_at ? new Date(msg.generated_at).toLocaleTimeString() : "";
        setStatus(true, `live · ${msg.count ?? state.nodes.size} узлов · ${stamp}`);
      }
    });
    socket.addEventListener("close", () => {
      setStatus(false, "переподключение…");
      setTimeout(connect, 3000);
    });
    socket.addEventListener("error", () => socket.close());
  }

  // ---------- keyboard ----------
  document.addEventListener("keydown", (ev) => {
    const tag = (ev.target.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea";
    if (ev.key === "Escape") {
      closeDetails();
      closeAsk();
      if (typing) ev.target.blur();
      return;
    }
    if (typing) return;
    if (ev.key === "/") {
      ev.preventDefault();
      search.focus();
    } else if (ev.key === "f" || ev.key === "F") {
      fitView();
    }
  });

  // ---------- boot ----------
  const observer = new ResizeObserver(() => {
    const hadSize = state.size.w > 0;
    resize();
    if (!hadSize) fitView();
  });
  observer.observe(stage);

  resize();
  renderLoop();
  fetchGraph();
  connect();
})();
