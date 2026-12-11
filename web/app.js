/* NekoScope — live force-directed graph with auto-clusters. No build step. */
(() => {
  "use strict";

  const TAU = Math.PI * 2;
  const DIMENSIONS = [
    {
      id: "all",
      name: "Вся ферма",
      hint: "все сущности",
      view: {
        mode: "map",
        hiddenKinds: [],
        ui: { clusters: true, clusterKinds: ["session", "model"], semanticZoom: true, sizeBy: "degree", layout: "force" },
      },
    },
    {
      id: "runtime",
      name: "Runtime",
      hint: "радиальные оболочки",
      view: {
        mode: "map",
        hiddenKinds: ["session", "note", "task", "group", "datasource"],
        ui: { clusters: true, clusterKinds: ["model"], semanticZoom: true, sizeBy: "rss_mb", layout: "radial" },
      },
    },
    {
      id: "sessions",
      name: "Sessions",
      hint: "активные сессии",
      view: {
        mode: "db",
        dbFilters: { q: "", kind: "session", status: "active", since: "", until: "" },
        dbListMode: false,
      },
    },
    {
      id: "health",
      name: "Health",
      hint: "проблемы",
      view: {
        mode: "db",
        dbFilters: { q: "", kind: "", status: "failed", since: "", until: "" },
        dbListMode: false,
      },
    },
    {
      id: "llm",
      name: "LLM",
      hint: "3D: провайдеры и модели",
      view: {
        mode: "3d",
        hiddenKinds: ["session", "machine", "service", "task", "note", "group", "datasource"],
        ui: { clusters: true, clusterKinds: ["model"], semanticZoom: true, sizeBy: "rss_mb", layout: "layered" },
      },
    },
    {
      id: "timeline",
      name: "Timeline",
      hint: "сессии по времени",
      view: {
        mode: "map",
        hiddenKinds: ["task", "group", "datasource", "note"],
        ui: { clusters: false, clusterKinds: [], semanticZoom: false, sizeBy: "messages", layout: "time" },
      },
    },
    {
      id: "knowledge",
      name: "Knowledge",
      hint: "задачи",
      view: {
        mode: "db",
        dbFilters: { q: "", kind: "task", status: "", since: "", until: "" },
        dbListMode: true,
      },
    },
    {
      id: "data",
      name: "Data",
      hint: "источники",
      view: {
        mode: "db",
        dbFilters: { q: "", kind: "datasource", status: "", since: "", until: "" },
        dbListMode: true,
      },
    },
  ];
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
    group: "#c4a7ff",
    dimension: "#6fe3ff",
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
    group: "группа",
    dimension: "измерение",
  };
  const STATUS_COLORS = { ok: "#43d17a", warn: "#ffc857", bad: "#ff5f6d" };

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
  const clusterButton = document.getElementById("btn-clusters");
  const hintEl = document.getElementById("hint");
  const detailTabs = document.getElementById("detail-tabs");
  const viewsBtn = document.getElementById("views-btn");
  const viewsPopover = document.getElementById("views-popover");
  const dimsBtn = document.getElementById("dims-btn");
  const dimsPopover = document.getElementById("dims-popover");
  const btnOps = document.getElementById("btn-ops");
  const opsModal = document.getElementById("ops-modal");
  const opsGrid = document.getElementById("ops-grid");
  const opsPolicy = document.getElementById("ops-policy");
  const opsSubtitle = document.getElementById("ops-subtitle");
  const opsUpdated = document.getElementById("ops-updated");
   const opsRefresh = document.getElementById("ops-refresh");
   const opsAudit = document.getElementById("ops-audit");
  const opsClose = document.getElementById("ops-close");
  const processModal = document.getElementById("process-modal");
  const processUnit = document.getElementById("process-unit");
  const processTitle = document.getElementById("process-title");
  const processTabs = document.getElementById("process-tabs");
  const processBody = document.getElementById("process-body");
  const processMessage = document.getElementById("process-message");
  const processActions = document.getElementById("process-actions");
  const processClose = document.getElementById("process-close");
  const replayModal = document.getElementById("replay-modal");
  const replayTitle = document.getElementById("replay-title");
  const replayMeta = document.getElementById("replay-meta");
  const replayLog = document.getElementById("replay-log");
  const replayClose = document.getElementById("replay-close");
  const palette = document.getElementById("palette");
  const paletteInput = document.getElementById("palette-input");
  const paletteList = document.getElementById("palette-list");
  const groupModal = document.getElementById("group-modal");
  const groupNameInput = document.getElementById("group-name");
  const groupColorInput = document.getElementById("group-color");
  const groupTagsInput = document.getElementById("group-tags");
  const groupFilterInput = document.getElementById("group-filter");
  const groupMembersBox = document.getElementById("group-members");
  const groupError = document.getElementById("group-error");
  const groupTitle = document.getElementById("group-title");
  const groupSubmit = document.getElementById("group-submit");
  const groupDelete = document.getElementById("group-delete");
  const dbView = document.getElementById("db-view");
  const dbSearch = document.getElementById("db-search");
  const dbKind = document.getElementById("db-kind");
  const dbStatus = document.getElementById("db-status");
  const dbSince = document.getElementById("db-since");
  const dbUntil = document.getElementById("db-until");
  const dbRows = document.getElementById("db-rows");
  const dbList = document.getElementById("db-list");
  const dbTableWrap = document.querySelector("#db-view .db-table-wrap");
  const dbCount = document.getElementById("db-count");
  const dbGroup = document.getElementById("db-group");
  const dbListToggle = document.getElementById("db-list-toggle");
  const dbCheckAll = document.getElementById("db-check-all");
  const modeMap = document.getElementById("mode-map");
  const modeDb = document.getElementById("mode-db");
  const mode3d = document.getElementById("mode-3d");
  const taskModal = document.getElementById("task-modal");
  const taskTitle = document.getElementById("task-title");
  const taskName = document.getElementById("task-name");
  const taskDesc = document.getElementById("task-desc");
  const taskStatus = document.getElementById("task-status");
  const taskPriority = document.getElementById("task-priority");
  const taskDue = document.getElementById("task-due");
  const taskTags = document.getElementById("task-tags");
  const taskTargetFilter = document.getElementById("task-target-filter");
  const taskTargets = document.getElementById("task-targets");
  const taskError = document.getElementById("task-error");
  const taskSubmit = document.getElementById("task-submit");
  const taskDelete = document.getElementById("task-delete");
  const dsModal = document.getElementById("ds-modal");
  const dsTitle = document.getElementById("ds-title");
  const dsName = document.getElementById("ds-name");
  const dsType = document.getElementById("ds-type");
  const dsTarget = document.getElementById("ds-target");
  const dsTags = document.getElementById("ds-tags");
  const dsError = document.getElementById("ds-error");
  const dsSubmit = document.getElementById("ds-submit");
  const dsDelete = document.getElementById("ds-delete");
  const dsCheck = document.getElementById("ds-check");
  const knowledgeModal = document.getElementById("knowledge-modal");
  const knowledgeInput = document.getElementById("knowledge-input");
  const knowledgeResults = document.getElementById("knowledge-results");
  const knowledgeSemantic = document.getElementById("knowledge-semantic");

  const state = {
    rawNodes: new Map(),
    rawEdges: [],
    nodes: new Map(),
    edges: [],
    clusterNodes: new Map(),
    memberToCluster: new Map(),
    expandedKinds: new Set(),
    kinds: new Map(),
    hiddenKinds: new Set(),
    ui: {
      clusters: true,
      clusterKinds: ["session", "model"],
      clusterMin: 8,
      labels: "auto",
      semanticZoom: true,
      sizeBy: "degree",
      layout: "force",
    },
    semanticMode: "auto",
    views: [],
    pendingSelect: null,
    clickTarget: null,
    selected: null,
    multiSelected: new Set(),
    detailTab: "info",
    groupEditing: null,
    mode: "map",
    deepLinkApplied: false,
    settingsReady: false,
    view3d: { yaw: -0.52, pitch: 0.38, zoom: 1.05, focal: 900, autoRotate: true, cx: 0, cy: 0 },
    orbit: null,
    dbFilters: { q: "", kind: "", status: "", since: "", until: "" },
    dbListMode: false,
    opsTimer: null,
    processState: null,
    taskEditing: null,
    dsEditing: null,
    knowledgeTimer: null,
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

  const Z_KINDS = {
    machine: -180,
    harness: -100,
    provider: -30,
    model: 90,
    service: 20,
    session: 120,
    group: 40,
    task: 150,
    datasource: 60,
    note: 180,
    dimension: 200,
  };

  function zForNode(node) {
    const base = Z_KINDS[node.kind] || 0;
    let hash = 0;
    const text = String(node.id || "");
    for (let index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) % 997;
    }
    return base + (hash % 120) - 60;
  }

  function statusClass(status) {
    const value = String(status || "").toLowerCase();
    if (["up", "running", "active", "served", "configured", "ok", "in-use"].includes(value)) return "ok";
    if (["down", "failed", "error", "missing"].includes(value)) return "bad";
    return "warn";
  }

  function truncate(text, n) {
    const value = String(text || "");
    return value.length > n ? value.slice(0, n - 1) + "…" : value;
  }

  function plural(count, one, few, many) {
    const abs = Math.abs(count) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last === 1) return one;
    if (last >= 2 && last <= 4) return few;
    return many;
  }

  function escapeHtml(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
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
    if (node.isCluster) {
      return 15 + Math.log2(Math.max(2, node.count)) * 6 + Math.min(6, (node.deg || 0) * 0.6);
    }
    if (state.ui.sizeBy !== "degree" && Number.isFinite(node.metricNorm)) {
      return 7 + 13 * clamp(node.metricNorm, 0, 1);
    }
    return 7 + Math.min(6, (node.deg || 0) * 0.9);
  }

  function labelsVisible(isHover, isSelected) {
    if (state.ui.labels === "off") return false;
    return state.ui.labels === "always" || state.view.k > 0.55 || isHover || isSelected;
  }

  function localPoint(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  function aggregateStatus(members) {
    if (members.some((member) => statusClass(member.status) === "bad")) return "failed";
    if (members.some((member) => statusClass(member.status) === "ok")) return "active";
    return "idle";
  }

  function statusClassCounts(members) {
    const counts = { ok: 0, warn: 0, bad: 0 };
    for (const member of members) counts[statusClass(member.status)] += 1;
    return counts;
  }

  // ---------- display graph ----------
  function rebuildDisplay() {
    const counts = new Map();
    for (const node of state.rawNodes.values()) {
      counts.set(node.kind, (counts.get(node.kind) || 0) + 1);
    }
    state.kinds = counts;

    const memberToCluster = new Map();
    const activeClusters = [];
    const semanticCollapse = state.ui.semanticZoom && state.semanticMode === "collapse";
    const semanticExpand = state.ui.semanticZoom && state.semanticMode === "expand";

    if (state.ui.clusters) {
      for (const kind of state.ui.clusterKinds) {
        if (semanticExpand) continue;
        if (!semanticCollapse && state.expandedKinds.has(kind)) continue;
        const count = counts.get(kind) || 0;
        if (count < (state.ui.clusterMin || 8)) continue;
        const members = [...state.rawNodes.values()].filter((node) => node.kind === kind);
        let cluster = state.clusterNodes.get(kind);
        if (!cluster) {
          cluster = {
            id: `cluster:${kind}`,
            kind,
            isCluster: true,
            x: members.reduce((sum, node) => sum + node.x, 0) / members.length,
            y: members.reduce((sum, node) => sum + node.y, 0) / members.length,
            z: members.reduce((sum, node) => sum + (node.z || 0), 0) / members.length,
            vx: 0,
            vy: 0,
          };
          state.clusterNodes.set(kind, cluster);
        }
        cluster.members = members;
        cluster.count = members.length;
        cluster.name = `${kindLabel(kind)} ×${members.length}`;
        cluster.status = aggregateStatus(members);
        cluster.statusCounts = statusClassCounts(members);
        cluster.searchText = members
          .map((member) => `${member.name} ${member.id}`)
          .join(" ")
          .toLowerCase();
        activeClusters.push(cluster);
        for (const member of members) memberToCluster.set(member.id, cluster.id);
      }
    }

    for (const [kind, cluster] of [...state.clusterNodes]) {
      if (!counts.get(kind)) state.clusterNodes.delete(kind);
    }

    state.memberToCluster = memberToCluster;
    const display = new Map();
    for (const node of state.rawNodes.values()) {
      if (!memberToCluster.has(node.id)) display.set(node.id, node);
    }
    for (const cluster of activeClusters) display.set(cluster.id, cluster);

    const aggregated = new Map();
    for (const edge of state.rawEdges) {
      const source = memberToCluster.get(edge.source) || edge.source;
      const target = memberToCluster.get(edge.target) || edge.target;
      if (source === target) continue;
      const key = `${source}|${target}|${edge.kind}`;
      const item = aggregated.get(key);
      if (item) item.count += 1;
      else aggregated.set(key, { source, target, kind: edge.kind, count: 1 });
    }

    const edges = [];
    for (const item of aggregated.values()) {
      const a = display.get(item.source);
      const b = display.get(item.target);
      if (a && b) edges.push({ ...item, a, b });
    }

    state.nodes = display;
    state.edges = edges;
    for (const node of display.values()) node.deg = 0;
    for (const edge of edges) {
      edge.a.deg += 1;
      edge.b.deg += 1;
    }
    computeMetrics();
    applyLayout();
  }

  function applyLayout() {
    const layout = state.ui.layout || "force";
    if (layout === "force") return;
    const nodes = [...state.nodes.values()];
    if (!nodes.length) return;
    const kinds = [...new Set(nodes.map((node) => node.kind))];
    if (layout === "radial") {
      const ringStep = 190;
      kinds.forEach((kind, kindIndex) => {
        const angle = (kindIndex / kinds.length) * TAU - Math.PI / 2;
        const radius = 150 + kindIndex * ringStep;
        const centerX = Math.cos(angle) * radius;
        const centerY = Math.sin(angle) * radius;
        const group = nodes.filter((node) => node.kind === kind);
        group.forEach((node, index) => {
          const subAngle = (index / Math.max(group.length, 1)) * TAU;
          node.x = centerX + Math.cos(subAngle) * 55;
          node.y = centerY + Math.sin(subAngle) * 55;
          node.vx = 0;
          node.vy = 0;
          node.placed = true;
        });
      });
    } else if (layout === "layered") {
      const stepY = 170;
      kinds.forEach((kind, kindIndex) => {
        const y = (kindIndex - (kinds.length - 1) / 2) * stepY;
        const group = nodes.filter((node) => node.kind === kind);
        group.forEach((node, index) => {
          node.x = (index - (group.length - 1) / 2) * 130;
          node.y = y;
          node.vx = 0;
          node.vy = 0;
          node.placed = true;
        });
      });
    } else if (layout === "time") {
      const stamps = nodes
        .map((node) => (dbNodeDate(node) ? dbNodeDate(node).getTime() : null))
        .filter((value) => value !== null);
      const minTime = stamps.length ? Math.min(...stamps) : 0;
      const maxTime = stamps.length ? Math.max(...stamps) : 1;
      const span = Math.max(1, maxTime - minTime);
      nodes.forEach((node) => {
        const date = dbNodeDate(node);
        const kindIndex = kinds.indexOf(node.kind);
        node.x = date ? ((date.getTime() - minTime) / span) * 1800 - 900 : 0;
        node.y = (kindIndex - (kinds.length - 1) / 2) * 150;
        node.vx = 0;
        node.vy = 0;
        node.placed = true;
      });
    }
  }

  function computeMetrics() {
    const metric = state.ui.sizeBy || "degree";
    const nodes = [...state.nodes.values()].filter((node) => !node.isCluster);
    if (metric === "degree") {
      for (const node of nodes) node.metricNorm = null;
      return;
    }
    const read = (node) => {
      const props = node.props || {};
      if (metric === "messages") return Number(props.messages || 0);
      if (metric === "tokens") return Number(props.tokens_in || 0) + Number(props.tokens_out || 0);
      return Number(props[metric] || 0);
    };
    const values = nodes.map(read);
    const positive = values.filter((value) => value > 0);
    const min = positive.length ? Math.min(...positive) : 0;
    const max = positive.length ? Math.max(...positive) : 0;
    const logMin = Math.log1p(min);
    const span = Math.log1p(max) - logMin;
    nodes.forEach((node, index) => {
      const value = values[index];
      node.metricValue = value;
      node.metricNorm = span > 0 && value > 0 ? (Math.log1p(value) - logMin) / span : 0;
    });
  }

  function semanticModeForZoom(zoom) {
    if (!state.ui.semanticZoom) return "auto";
    if (zoom < 0.55) return "collapse";
    if (zoom > 1.12) return "expand";
    return "auto";
  }

  function spreadClusterMembers(kind) {
    const cluster = state.clusterNodes.get(kind);
    const members = [...state.rawNodes.values()].filter((node) => node.kind === kind);
    if (!members.length) return;
    const centerX = cluster ? cluster.x : members.reduce((sum, node) => sum + node.x, 0) / members.length;
    const centerY = cluster ? cluster.y : members.reduce((sum, node) => sum + node.y, 0) / members.length;
    const radius = Math.max(70, 16 * Math.sqrt(members.length));
    members.forEach((member, index) => {
      const angle = index * 2.399963229728653;
      const distance = 38 + radius * Math.sqrt((index + 1) / members.length);
      member.x = centerX + Math.cos(angle) * distance;
      member.y = centerY + Math.sin(angle) * distance;
      member.vx = 0;
      member.vy = 0;
      member.placed = true;
    });
  }

  let hintTimer = null;
  function flashHint(text) {
    if (!hintEl) return;
    if (!hintEl.dataset.original) hintEl.dataset.original = hintEl.textContent;
    hintEl.textContent = text;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      hintEl.textContent = hintEl.dataset.original;
    }, 1600);
  }

  function updateSemanticZoom() {
    const mode = semanticModeForZoom(state.view.k);
    if (mode === state.semanticMode) return;
    if (mode === "expand") {
      for (const kind of state.ui.clusterKinds) {
        if (state.clusterNodes.has(kind) && !state.expandedKinds.has(kind)) {
          spreadClusterMembers(kind);
        }
      }
      flashHint("semantic zoom: узлы");
    } else if (mode === "collapse" && state.ui.semanticZoom) {
      flashHint("semantic zoom: кластеры");
    }
    state.semanticMode = mode;
    rebuildDisplay();
    renderStats();
    state.alpha = 1;
    if (state.selected && !state.nodes.has(state.selected)) closeDetails();
  }

  // ---------- data ----------
  async function fetchGraph() {
    try {
      const response = await fetch("/api/graph", { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      applySnapshot(await response.json());
      if (state.settingsReady) applyDeepLink();
    } catch (err) {
      setStatus(false, "нет связи с API");
    }
  }

  function applySnapshot(snapshot) {
    const incoming = new Map();
    for (const raw of snapshot.nodes || []) incoming.set(raw.id, raw);

    for (const id of [...state.rawNodes.keys()]) {
      if (!incoming.has(id)) state.rawNodes.delete(id);
    }

    const fresh = [];
    for (const [id, raw] of incoming) {
      let node = state.rawNodes.get(id);
      if (!node) {
        node = { id, x: 0, y: 0, vx: 0, vy: 0, placed: false };
        fresh.push(node);
        state.rawNodes.set(id, node);
      }
      Object.assign(node, {
        kind: raw.kind,
        name: raw.name,
        status: raw.status || "",
        summary: raw.summary || "",
        props: raw.props || {},
      });
      if (node.z === undefined) node.z = zForNode(node);
    }

    state.rawEdges = (snapshot.edges || []).filter(
      (edge) => state.rawNodes.has(edge.source) && state.rawNodes.has(edge.target)
    );

    for (const node of fresh) {
      if (node.placed) continue;
      const neighbor = state.rawEdges
        .filter((edge) => edge.source === node.id || edge.target === node.id)
        .map((edge) => (edge.source === node.id ? edge.target : edge.source))
        .map((id) => state.rawNodes.get(id))
        .find((candidate) => candidate && candidate.placed);
      if (neighbor) {
        const angle = Math.random() * TAU;
        const distance = 70 + Math.random() * 70;
        node.x = neighbor.x + Math.cos(angle) * distance;
        node.y = neighbor.y + Math.sin(angle) * distance;
      } else {
        const angle = Math.random() * TAU;
        const distance = 120 + Math.random() * 180;
        node.x = Math.cos(angle) * distance;
        node.y = Math.sin(angle) * distance;
      }
      node.placed = true;
    }

    rebuildDisplay();
    state.alpha = 1;
    state.lastGenerated = snapshot.generated_at || "";
    state.refreshMs = snapshot.refresh_ms || 0;
    renderStats();
    renderLegend();
    updateClusterButton();

    for (const id of [...state.multiSelected]) {
      if (!incoming.has(id)) state.multiSelected.delete(id);
    }

    if (state.multiSelected.size > 1) {
      state.selected = null;
      renderMultiDetails([...state.multiSelected]);
    } else if (state.selected) {
      const displayNode = state.nodes.get(state.selected);
      if (!displayNode) closeDetails();
      else if (details.dataset.open === "1") {
        if (displayNode.isCluster) renderClusterDetails(displayNode);
        else if (state.detailTab !== "wiki") loadDetails(state.selected);
      }
    } else if (state.multiSelected.size === 1) {
      showSingleNode([...state.multiSelected][0]);
    }
    renderDbTable();
    renderDbSelection();
  }

  // ---------- physics ----------
  function stepPhysics() {
    if (state.ui.layout && state.ui.layout !== "force") return;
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
      const rest = 125 + Math.min(70, Math.log2(edge.count || 1) * 22);
      const k = (d - rest) * 0.0045;
      const fx = (dx / d) * k;
      const fy = (dy / d) * k;
      a.vx += fx; a.vy += fy;
      b.vx -= fx; b.vy -= fy;
    }

    for (const node of nodes) {
      node.vx += -node.x * (node.isCluster ? 0.0012 : 0.0009);
      node.vy += -node.y * (node.isCluster ? 0.0012 : 0.0009);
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
    const text = node.isCluster
      ? node.searchText || ""
      : `${node.name} ${node.id} ${node.kind}`.toLowerCase();
    return !text.includes(q);
  }

  function draw() {
    if (state.mode === "3d") {
      if (state.view3d.autoRotate && !state.orbit) state.view3d.yaw += 0.0018;
      draw3d();
      return;
    }
    const { w, h, dpr } = state.size;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawGrid();

    const selected = state.selected ? state.nodes.get(state.selected) : null;
    const hover = state.hover ? state.nodes.get(state.hover) : null;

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
      const weight = Math.min(3.5, 1 + Math.log2(edge.count || 1));
      ctx.lineWidth = highlighted ? Math.max(1.8, weight) : Math.min(2.2, weight);
      ctx.strokeStyle = highlighted ? kindColor(selected.kind) : "rgba(150,175,205,0.16)";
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
        const label = edge.count > 1 ? `${edge.kind} ×${edge.count}` : edge.kind;
        ctx.fillText(label, mx, my - 4);
      }
    }
    ctx.globalAlpha = 1;

    const ordered = [...state.nodes.values()].sort((a, b) => {
      const rank = (node) => (node === selected ? 2 : node === hover ? 1 : 0);
      return rank(a) - rank(b);
    });

    for (const node of ordered) {
      const color = kindColor(node.kind);
      const dim = isDimmed(node);
      ctx.globalAlpha = dim ? 0.16 : 1;

      const p = worldToScreen(node);
      const r = clamp(nodeRadius(node) * state.view.k, 5.5, 40);
      if (p.x < -90 || p.x > w + 90 || p.y < -90 || p.y > h + 90) {
        ctx.globalAlpha = 1;
        continue;
      }

      const isSelected = node === selected;
      const isHover = node === hover;
      const isMulti = state.multiSelected.has(node.id);

      if (node.isCluster) {
        drawCluster(node, p, r, isSelected, isHover);
        continue;
      }

      if (isSelected || isHover || isMulti) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 4, 0, TAU);
        ctx.fillStyle = color + "22";
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.fillStyle = "rgba(10,14,22,0.96)";
      ctx.fill();
      ctx.lineWidth = isSelected || isMulti ? 3 : 2;
      ctx.strokeStyle = color;
      if (isSelected || isHover || isMulti) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 22;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      if (isSelected || isMulti) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 9, 0, TAU);
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = color + "88";
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const dot = STATUS_COLORS[statusClass(node.status)];
      ctx.beginPath();
      ctx.arc(p.x + r * 0.72, p.y + r * 0.72, Math.max(2.6, r * 0.18), 0, TAU);
      ctx.fillStyle = dot;
      ctx.fill();

      if (labelsVisible(isHover || isMulti, isSelected)) {
        ctx.font = `${isSelected || isMulti ? "600 " : ""}11px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = isSelected || isMulti ? "#f2f6fc" : "rgba(224,232,244,0.82)";
        ctx.fillText(truncate(node.name, isSelected || isMulti ? 30 : 24), p.x, p.y + r + 14);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawCluster(node, p, r, isSelected, isHover) {
    const color = kindColor(node.kind);
    const inner = Math.max(6, r - 8);

    if (isSelected || isHover) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 6, 0, TAU);
      ctx.fillStyle = color + "18";
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fillStyle = "rgba(10,14,22,0.97)";
    ctx.fill();
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = isSelected ? 3 : 2;
    ctx.strokeStyle = color;
    if (isSelected || isHover) {
      ctx.shadowColor = color;
      ctx.shadowBlur = 24;
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;

    let start = -Math.PI / 2;
    const total = Math.max(1, node.count);
    for (const cls of ["ok", "warn", "bad"]) {
      const count = node.statusCounts[cls] || 0;
      if (!count) continue;
      const angle = (count / total) * TAU;
      ctx.beginPath();
      ctx.arc(p.x, p.y, inner, start + 0.05, start + angle - 0.05);
      ctx.lineWidth = Math.max(3, r * 0.18);
      ctx.strokeStyle = STATUS_COLORS[cls];
      ctx.stroke();
      start += angle;
    }

    if (state.view.k > 0.45 || isSelected || isHover) {
      ctx.font = `700 ${clamp(r * 0.55, 11, 16)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(240,245,252,0.95)";
      ctx.fillText(String(node.count), p.x, p.y + 4);
    }

    if (labelsVisible(isHover, isSelected)) {
      ctx.font = `${isSelected ? "600 " : ""}11px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillStyle = isSelected ? "#f2f6fc" : "rgba(224,232,244,0.82)";
      ctx.fillText(truncate(node.name, 26), p.x, p.y + r + 14);
    }
  }

  function project3d(node) {
    const { yaw, pitch, zoom, focal } = state.view3d;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const x = node.x - (state.view3d.cx || 0);
    const y = node.y - (state.view3d.cy || 0);
    const z = node.z || 0;
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    const y1 = y * cp - z1 * sp;
    const z2 = y * sp + z1 * cp;
    const depth = clamp(focal / (focal + z2 * 0.55), 0.35, 2.2);
    return {
      x: state.size.w / 2 + x1 * zoom * depth,
      y: state.size.h / 2 + y1 * zoom * depth,
      scale: depth,
      z: z2,
    };
  }

  function fit3d() {
    const nodes = [...state.nodes.values()].filter((node) => !state.hiddenKinds.has(node.kind));
    if (!nodes.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of nodes) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x);
      maxY = Math.max(maxY, node.y);
    }
    state.view3d.cx = (minX + maxX) / 2;
    state.view3d.cy = (minY + maxY) / 2;
    const radius = Math.max(maxX - minX, maxY - minY, 240) / 2;
    state.view3d.zoom = clamp(Math.min(state.size.w, state.size.h) * 0.42 / radius, 0.45, 2.4);
  }

  function draw3d() {
    const { w, h, dpr } = state.size;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const selected = state.selected ? state.nodes.get(state.selected) : null;
    const hover = state.hover ? state.nodes.get(state.hover) : null;

    const projected = [...state.nodes.values()]
      .filter((node) => !state.hiddenKinds.has(node.kind))
      .map((node) => ({ node, p: project3d(node) }))
      .sort((a, b) => b.p.z - a.p.z);

    for (const edge of state.edges) {
      const a = state.nodes.get(edge.source);
      const b = state.nodes.get(edge.target);
      if (!a || !b) continue;
      if (state.hiddenKinds.has(a.kind) || state.hiddenKinds.has(b.kind)) continue;
      const pa = project3d(a);
      const pb = project3d(b);
      if ((pa.x < -80 && pb.x < -80) || (pa.x > w + 80 && pb.x > w + 80)) continue;
      if ((pa.y < -80 && pb.y < -80) || (pa.y > h + 80 && pb.y > h + 80)) continue;
      const highlighted = selected && (edge.source === selected.id || edge.target === selected.id);
      const alpha = clamp(0.05 + (pa.scale + pb.scale) * 0.1, 0.04, 0.28);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.lineWidth = highlighted ? 2.4 : Math.min(2, 0.7 + Math.log2(edge.count || 1));
      ctx.strokeStyle = highlighted
        ? kindColor(selected.kind)
        : `rgba(150,175,205,${alpha})`;
      ctx.stroke();
    }

    for (const { node, p } of projected) {
      const color = kindColor(node.kind);
      const r = clamp(nodeRadius(node) * state.view3d.zoom * p.scale * 0.9, 3, 42);
      if (p.x < -80 || p.x > w + 80 || p.y < -80 || p.y > h + 80) continue;
      const isSelected = node === selected;
      const isHover = node === hover;
      const isMulti = state.multiSelected.has(node.id);
      const alpha = clamp(0.55 + p.scale * 0.45, 0.35, 1);
      ctx.globalAlpha = alpha;

      if (node.isCluster) {
        drawCluster(node, p, r, isSelected, isHover);
        ctx.globalAlpha = 1;
        continue;
      }

      if (isSelected || isHover || isMulti) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 4, 0, TAU);
        ctx.fillStyle = color + "22";
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      const sphere = ctx.createRadialGradient(
        p.x - r * 0.35,
        p.y - r * 0.4,
        Math.max(1, r * 0.12),
        p.x,
        p.y,
        Math.max(2, r)
      );
      sphere.addColorStop(0, color + "d8");
      sphere.addColorStop(0.62, "rgba(10,14,22,0.98)");
      sphere.addColorStop(1, "rgba(10,14,22,0.9)");
      ctx.fillStyle = sphere;
      ctx.fill();
      ctx.lineWidth = isSelected || isMulti ? 3 : 2;
      ctx.strokeStyle = color;
      if (isSelected || isHover || isMulti) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 18;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      if (isSelected || isMulti) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 9, 0, TAU);
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = color + "88";
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const dot = STATUS_COLORS[statusClass(node.status)];
      ctx.beginPath();
      ctx.arc(p.x + r * 0.72, p.y + r * 0.72, Math.max(2.4, r * 0.18), 0, TAU);
      ctx.fillStyle = dot;
      ctx.fill();

      const showLabel =
        isSelected || isHover || isMulti || projected.length < 90 || state.view3d.zoom > 1.25;
      if (showLabel) {
        ctx.font = `${isSelected || isMulti ? "600 " : ""}11px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = isSelected || isMulti ? "#f2f6fc" : `rgba(224,232,244,${alpha})`;
        ctx.fillText(truncate(node.name, isSelected || isMulti ? 30 : 24), p.x, p.y + r + 14);
      }
      ctx.globalAlpha = 1;
    }
  }

  function renderLoop() {
    if (state.alpha > 0.02 || state.draggingNode || state.panning) stepPhysics();
    draw();
    requestAnimationFrame(renderLoop);
  }

  // ---------- hit testing ----------
  function hitTest(px, py) {
    if (state.mode === "3d") {
      let best = null;
      let bestDist = Infinity;
      let bestDepth = Infinity;
      for (const node of state.nodes.values()) {
        if (state.hiddenKinds.has(node.kind)) continue;
        const p = project3d(node);
        const r = clamp(nodeRadius(node) * state.view3d.zoom * p.scale * 0.9, 3, 42) + 8;
        const dist = Math.hypot(p.x - px, p.y - py);
        if (dist <= r && (p.z < bestDepth || Math.abs(p.z - bestDepth) < 0.001)) {
          best = node;
          bestDist = dist;
          bestDepth = p.z;
        }
      }
      return best;
    }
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
    clearTimeout(state.pendingSelect);
    state.pendingSelect = null;
    state.clickTarget = node ? node.id : null;
    state.moved = 0;
    if (node) {
      state.draggingNode = node.id;
      node.dragging = true;
    } else if (state.mode === "3d") {
      state.orbit = {
        x: ev.clientX,
        y: ev.clientY,
        yaw: state.view3d.yaw,
        pitch: state.view3d.pitch,
      };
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

    if (state.orbit) {
      state.view3d.yaw = state.orbit.yaw + (ev.clientX - state.orbit.x) * 0.006;
      state.view3d.pitch = clamp(
        state.orbit.pitch - (ev.clientY - state.orbit.y) * 0.006,
        -1.25,
        1.25
      );
      state.moved += Math.abs(ev.movementX) + Math.abs(ev.movementY);
      hideTooltip();
      return;
    }

    if (state.draggingNode) {
      const node = state.nodes.get(state.draggingNode);
      if (node) {
        const world = screenToWorld(x, y);
        node.x = world.x;
        node.y = world.y;
        node.vx = 0;
        node.vy = 0;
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
    const clickedId = state.clickTarget;
    const moved = state.moved;
    state.clickTarget = null;
    if (state.draggingNode) {
      const node = state.nodes.get(state.draggingNode);
      if (node) node.dragging = false;
      state.draggingNode = null;
      if (moved < 5) {
        const clicked = clickedId ? state.nodes.get(clickedId) : null;
        if (clicked) {
          if (clicked.isCluster) {
            state.pendingSelect = setTimeout(() => {
              selectNode(clicked.id);
              state.pendingSelect = null;
            }, 230);
          } else if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
            toggleMultiSelection(clicked.id);
          } else {
            selectNode(clicked.id);
          }
        }
      }
    } else if (state.panning && moved < 5) {
      selectNode(null);
    } else if (state.orbit && moved < 5) {
      selectNode(null);
    }
    state.orbit = null;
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

  canvas.addEventListener("dblclick", (ev) => {
    const { x, y } = localPoint(ev);
    const node = hitTest(x, y);
    if (!node) return;
    clearTimeout(state.pendingSelect);
    state.pendingSelect = null;
    if (node.isCluster) expandKind(node.kind);
    else focusNode(node.id);
  });

  canvas.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      const delta = ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 100 : 1);
      const factor = Math.exp(-clamp(delta, -600, 600) * 0.0013);
      if (state.mode === "3d") {
        state.view3d.zoom = clamp(state.view3d.zoom * factor, 0.45, 2.8);
        return;
      }
      const { x, y } = localPoint(ev);
      const before = screenToWorld(x, y);
      state.view.k = clamp(state.view.k * factor, 0.12, 4);
      const after = screenToWorld(x, y);
      state.view.x += before.x - after.x;
      state.view.y += before.y - after.y;
      updateSemanticZoom();
    },
    { passive: false }
  );

  function showTooltip(node, x, y) {
    tooltip.classList.remove("hidden");
    const meta = node.isCluster
      ? `${node.count} узлов · ${node.status}`
      : `${kindLabel(node.kind)} · ${node.status || "—"}`;
    const summary = node.isCluster
      ? "клик — состав, двойной — развернуть"
      : node.summary;
    tooltip.innerHTML = `
      <div class="t-name" style="color:${kindColor(node.kind)}">${escapeHtml(node.name)}</div>
      <div class="t-meta">${escapeHtml(meta)}</div>
      ${summary ? `<div class="t-meta" style="margin-top:4px">${escapeHtml(truncate(summary, 80))}</div>` : ""}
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

  // ---------- selection & details ----------
  function selectNode(id) {
    state.multiSelected.clear();
    if (!id) {
      closeDetails();
      return;
    }
    if (state.rawNodes.has(id) && !state.nodes.has(id)) {
      const node = state.rawNodes.get(id);
      state.hiddenKinds.delete(node.kind);
      state.expandedKinds.add(node.kind);
      state.ui.semanticZoom = false;
      state.semanticMode = "auto";
      rebuildDisplay();
      renderLegend();
    }
    showSingleNode(id);
  }

  function showSingleNode(id) {
    state.selected = id;
    if (!id) {
      closeDetails();
      return;
    }
    setHash("node=" + encodeURIComponent(id));
    details.classList.remove("hidden");
    details.dataset.open = "1";
    state.detailTab = "info";
    activateDetailTab("info");
    const node = state.nodes.get(id);
    if (node && node.isCluster) {
      if (detailTabs) detailTabs.classList.add("hidden");
      renderClusterDetails(node);
    } else {
      if (detailTabs) detailTabs.classList.remove("hidden");
      loadDetails(id);
    }
  }

  function toggleMultiSelection(id) {
    if (!state.rawNodes.has(id) && !state.nodes.has(id)) return;
    if (state.selected && !state.multiSelected.size) {
      const current = state.nodes.get(state.selected);
      if (current && !current.isCluster) state.multiSelected.add(state.selected);
    }
    if (state.multiSelected.has(id)) state.multiSelected.delete(id);
    else state.multiSelected.add(id);
    applyMultiSelection();
  }

  function applyMultiSelection() {
    const ids = [...state.multiSelected].filter(
      (id) => state.rawNodes.has(id) || state.nodes.has(id)
    );
    state.multiSelected = new Set(ids);
    if (!ids.length) {
      state.selected = null;
      closeDetails();
      return;
    }
    if (ids.length === 1) {
      showSingleNode(ids[0]);
    } else {
      state.selected = null;
      renderMultiDetails(ids);
    }
    renderDbSelection();
  }

  function clearMultiSelection() {
    state.multiSelected.clear();
    closeDetails();
    renderDbSelection();
  }

  function renderMultiDetails(ids) {
    if (detailTabs) detailTabs.classList.add("hidden");
    const chip = document.getElementById("det-kind");
    chip.textContent = "выбор";
    chip.style.color = kindColor("group");
    document.getElementById("det-name").textContent = `${ids.length} узлов`;

    const nodes = ids
      .map((id) => state.rawNodes.get(id) || state.nodes.get(id))
      .filter(Boolean);
    const countBy = (key) => {
      const counts = new Map();
      for (const node of nodes) counts.set(node[key], (counts.get(node[key]) || 0) + 1);
      return [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([value, count]) => `${kindLabel(value)} ×${count}`)
        .join(", ");
    };
    const statusCounts = new Map();
    for (const node of nodes) {
      const status = node.status || "—";
      statusCounts.set(status, (statusCounts.get(status) || 0) + 1);
    }
    const statusLine = [...statusCounts.entries()]
      .map(([status, count]) => `${status} ×${count}`)
      .join(", ");

    const skip = new Set(["session_id"]);
    const common = {};
    const firstProps = nodes[0]?.props || {};
    for (const [key, value] of Object.entries(firstProps)) {
      if (skip.has(key)) continue;
      if (
        nodes.every(
          (node) => JSON.stringify((node.props || {})[key]) === JSON.stringify(value)
        )
      ) {
        common[key] = value;
      }
    }
    const commonRows = Object.entries(common)
      .map(
        ([key, value]) =>
          `<div class="kv-row"><div class="k">${escapeHtml(key)}</div><div class="v">${escapeHtml(
            truncate(typeof value === "object" ? JSON.stringify(value) : String(value), 220)
          )}</div></div>`
      )
      .join("");

    const nodeRows = nodes
      .map(
        (node) => `<div class="link-row" data-multi-node="${escapeHtml(node.id)}">
          <span class="dot ${statusClass(node.status)}"></span>
          <span class="link-name">${escapeHtml(node.name)}</span>
          <span class="link-kind">${escapeHtml(kindLabel(node.kind))}</span>
        </div>`
      )
      .join("");

    const body = document.getElementById("det-body");
    body.innerHTML = `
      <div class="det-sec">
        <div class="det-summary">Выбрано <b>${nodes.length}</b> ${plural(
          nodes.length,
          "узел",
          "узла",
          "узлов"
        )}. Shift/Ctrl-клик по карте добавляет или убирает узел.</div>
      </div>
      <div class="det-sec"><h3>Типы</h3><div class="det-summary">${escapeHtml(countBy("kind"))}</div></div>
      <div class="det-sec"><h3>Статусы</h3><div class="det-summary">${escapeHtml(statusLine)}</div></div>
      <div class="det-sec"><h3>Общие свойства</h3>${
        commonRows ? `<div class="kv">${commonRows}</div>` : `<div class="det-summary">общих свойств нет</div>`
      }</div>
      <div class="det-sec"><h3>Состав (${nodes.length})</h3><div class="links">${nodeRows}</div></div>
      <div class="det-sec"><div class="det-actions">
        <button id="multi-group" class="accent">＋ В группу (${nodes.length})</button>
        <button id="multi-task" class="ghost">＋ Задачу (${nodes.length})</button>
        <button id="multi-clear" class="ghost">Снять выделение</button>
        <button id="multi-copy" class="ghost">Копировать id</button>
      </div></div>
    `;

    body.querySelectorAll("[data-multi-node]").forEach((row) => {
      row.addEventListener("click", () => selectNode(row.dataset.multiNode));
    });
    const groupButton = body.querySelector("#multi-group");
    if (groupButton) groupButton.addEventListener("click", () => openGroupModal(ids));
    const taskButton = body.querySelector("#multi-task");
    if (taskButton) taskButton.addEventListener("click", () => openTaskModal(ids));
    const clearButton = body.querySelector("#multi-clear");
    if (clearButton) clearButton.addEventListener("click", clearMultiSelection);
    const copyButton = body.querySelector("#multi-copy");
    if (copyButton) {
      copyButton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(ids.join("\n"));
          flashHint("id скопированы");
        } catch (error) {
          flashHint("буфер обмена недоступен");
        }
      });
    }
  }

  function activateDetailTab(tab) {
    if (!detailTabs) return;
    detailTabs.querySelectorAll("[data-detail-tab]").forEach((button) => {
      button.classList.toggle("active", button.dataset.detailTab === tab);
    });
  }

  function renderClusterDetails(cluster) {
    if (detailTabs) detailTabs.classList.add("hidden");
    document.getElementById("det-kind").textContent = `${kindLabel(cluster.kind)} · кластер`;
    document.getElementById("det-kind").style.color = kindColor(cluster.kind);
    document.getElementById("det-name").textContent = cluster.name;

    const body = document.getElementById("det-body");
    const sc = statusClass(cluster.status);
    const counts = cluster.statusCounts;
    const breakdown = [
      counts.ok ? `${counts.ok} ok` : "",
      counts.warn ? `${counts.warn} idle` : "",
      counts.bad ? `${counts.bad} сбоев` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    body.innerHTML = `
      <div class="det-sec">
        <div class="det-status"><span class="dot ${sc}"></span>${escapeHtml(cluster.status)}</div>
        <div class="det-summary">${cluster.count} узлов свёрнуто. ${escapeHtml(breakdown)}</div>
      </div>
      <div class="det-sec">
        <button id="cluster-expand" class="accent" style="width:100%">Развернуть кластер</button>
      </div>
    `;

    const members = cluster.members || [];
    if (members.length) {
      const rows = members
        .slice(0, 40)
        .map(
          (member) => `
          <div class="link-row" data-member="${escapeHtml(member.id)}">
            <span class="status-dot ${statusClass(member.status)}"></span>
            <span class="link-name">${escapeHtml(member.name)}</span>
            <span class="link-kind">${escapeHtml(member.status || "")}</span>
          </div>`
        )
        .join("");
      body.insertAdjacentHTML(
        "beforeend",
        `<div class="det-sec"><h3>Состав (${members.length})</h3><div class="links">${rows}</div></div>`
      );
      body.querySelectorAll("[data-member]").forEach((row) => {
        row.addEventListener("click", () => {
          const memberId = row.dataset.member;
          expandKind(cluster.kind);
          if (state.nodes.has(memberId)) {
            selectNode(memberId);
            focusNode(memberId);
          }
        });
      });
    }

    document.getElementById("cluster-expand").addEventListener("click", () => {
      expandKind(cluster.kind);
      closeDetails();
    });
  }

  async function loadDetails(id) {
    const node = state.nodes.get(id);
    if (!node) return;
    if (detailTabs) detailTabs.classList.remove("hidden");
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

    if (node.kind === "session") {
      body.insertAdjacentHTML(
        "beforeend",
        `<div class="det-sec"><div class="det-actions"><button id="det-replay" class="ghost">▶ Реплей сессии</button></div></div>`
      );
      const replayButton = body.querySelector("#det-replay");
      if (replayButton) replayButton.addEventListener("click", () => openReplay(id));
    }

    const props = Object.entries(node.props || {}).filter(
      ([, value]) => value !== null && value !== "" && value !== undefined
    );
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
      if (state.selected !== id || state.detailTab !== "info") return;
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

      if (node.kind === "group") {
        const members = (data.neighbors?.in || []).filter((item) => item.edge === "member-of");
        if (members.length) {
          const rows = members
            .map(
              (item) => `<div class="link-row" data-group-member="${escapeHtml(item.id)}">
                <span class="dot ${statusClass(item.status)}"></span>
                <span class="link-name">${escapeHtml(item.name)}</span>
                <span class="link-kind">${escapeHtml(kindLabel(item.kind))}</span>
              </div>`
            )
            .join("");
          body.insertAdjacentHTML(
            "beforeend",
            `<div class="det-sec"><h3>Состав (${members.length})</h3><div class="links">${rows}</div></div>`
          );
          body.querySelectorAll("[data-group-member]").forEach((row) => {
            row.addEventListener("click", () => {
              const target = row.dataset.groupMember;
              if (target && state.nodes.has(target)) {
                selectNode(target);
                focusNode(target);
              }
            });
          });
        }
      }
    } catch (err) {
      /* graph API hiccup — details still show what we have */
    }

    if (state.selected !== id || state.detailTab !== "info") return;

    if (node.kind === "group") {
      body.insertAdjacentHTML(
        "beforeend",
        `<div class="det-sec"><div class="det-actions">
          <button id="group-edit" class="ghost">Участники и настройки</button>
          <button id="group-open-wiki" class="accent">Вики группы</button>
          <button id="group-task" class="ghost">＋ Задачу</button>
          <button id="group-remove" class="ghost danger">Удалить</button>
        </div></div>`
      );
      const editButton = body.querySelector("#group-edit");
      if (editButton) editButton.addEventListener("click", () => openGroupModal(null, id));
      const wikiButton = body.querySelector("#group-open-wiki");
      if (wikiButton) {
        wikiButton.addEventListener("click", () => {
          state.detailTab = "wiki";
          activateDetailTab("wiki");
          loadWiki(id);
        });
      }
      const taskButton = body.querySelector("#group-task");
      if (taskButton) taskButton.addEventListener("click", () => openTaskModal([id]));
      const removeButton = body.querySelector("#group-remove");
      if (removeButton) removeButton.addEventListener("click", () => deleteGroupById(id));
    } else if (node.kind === "task") {
      const done = node.status === "done";
      body.insertAdjacentHTML(
        "beforeend",
        `<div class="det-sec"><div class="det-actions">
          <button id="task-toggle" class="accent">${done ? "Вернуть в todo" : "Выполнено"}</button>
          <button id="task-edit" class="ghost">Изменить</button>
          <button id="task-wiki" class="ghost">Вики задачи</button>
          <button id="task-remove" class="ghost danger">Удалить</button>
        </div></div>`
      );
      body.querySelector("#task-toggle")?.addEventListener("click", () => toggleTaskDone(id, !done));
      body.querySelector("#task-edit")?.addEventListener("click", () => openTaskModal(null, id));
      body.querySelector("#task-wiki")?.addEventListener("click", () => {
        state.detailTab = "wiki";
        activateDetailTab("wiki");
        loadWiki(id);
      });
      body.querySelector("#task-remove")?.addEventListener("click", () => deleteTaskById(id));
    } else if (node.kind === "datasource") {
      body.insertAdjacentHTML(
        "beforeend",
        `<div class="det-sec"><div class="det-actions">
          <button id="source-check" class="accent">Проверить</button>
          <button id="source-edit" class="ghost">Изменить</button>
          <button id="source-wiki" class="ghost">Вики источника</button>
          <button id="source-remove" class="ghost danger">Удалить</button>
        </div></div>`
      );
      body.querySelector("#source-check")?.addEventListener("click", () => checkDatasource(id));
      body.querySelector("#source-edit")?.addEventListener("click", () => openDatasourceModal(id));
      body.querySelector("#source-wiki")?.addEventListener("click", () => {
        state.detailTab = "wiki";
        activateDetailTab("wiki");
        loadWiki(id);
      });
      body.querySelector("#source-remove")?.addEventListener("click", () => deleteDatasourceById(id));
    } else {
      body.insertAdjacentHTML(
        "beforeend",
        `<div class="det-sec"><div class="det-actions">
          <button id="group-add" class="ghost">＋ В группу</button>
          <button id="task-add" class="ghost">＋ Задачу</button>
        </div></div>`
      );
      const addButton = body.querySelector("#group-add");
      if (addButton) addButton.addEventListener("click", () => openGroupModal(id));
      const taskButton = body.querySelector("#task-add");
      if (taskButton) taskButton.addEventListener("click", () => openTaskModal([id]));
    }
  }

  async function loadWiki(id) {
    const node = state.nodes.get(id);
    if (!node) return;
    document.getElementById("det-kind").textContent = "вики";
    document.getElementById("det-kind").style.color = kindColor("note");
    document.getElementById("det-name").textContent = node.name;

    const body = document.getElementById("det-body");
    body.innerHTML = `
      <div class="wiki-toolbar">
        <span id="wiki-path" class="small">загрузка…</span>
        <span class="wiki-actions">
          <button id="wiki-preview" class="ghost">Предпросмотр</button>
          <button id="wiki-save" class="accent">Сохранить</button>
        </span>
      </div>
      <textarea id="wiki-editor" class="wiki-editor" spellcheck="false"></textarea>
      <div id="wiki-preview-box" class="wiki-preview hidden"></div>
      <div id="wiki-backlinks" class="wiki-backlinks"></div>
    `;

    const editor = body.querySelector("#wiki-editor");
    const pathLabel = body.querySelector("#wiki-path");
    const previewBox = body.querySelector("#wiki-preview-box");
    const backlinksBox = body.querySelector("#wiki-backlinks");

    try {
      const response = await fetch(`/api/wiki/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      const data = await response.json();
      if (state.selected !== id || state.detailTab !== "wiki") return;
      editor.value = data.content || "";
      pathLabel.textContent = data.relative_path || "";
      pathLabel.title = data.path || "";
      renderWikiBacklinks(backlinksBox, data.backlinks || []);
    } catch (error) {
      editor.value = "";
      pathLabel.textContent = "не удалось загрузить страницу";
    }

    body.querySelector("#wiki-save").addEventListener("click", async () => {
      const button = body.querySelector("#wiki-save");
      const status = body.querySelector("#wiki-path");
      button.disabled = true;
      try {
        const response = await fetch(`/api/wiki/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: editor.value }),
        });
        if (!response.ok) throw new Error(await response.text());
        const data = await response.json();
        status.textContent = `сохранено · ${data.relative_path}`;
        status.title = data.path || "";
      } catch (error) {
        status.textContent = "ошибка сохранения: " + error;
      } finally {
        button.disabled = false;
      }
    });

    body.querySelector("#wiki-preview").addEventListener("click", () => {
      const hidden = previewBox.classList.contains("hidden");
      if (hidden) {
        previewBox.innerHTML = renderWikiMarkdown(editor.value);
        previewBox.classList.remove("hidden");
        editor.classList.add("hidden");
      } else {
        previewBox.classList.add("hidden");
        editor.classList.remove("hidden");
      }
    });

    previewBox.addEventListener("click", (ev) => {
      const link = ev.target.closest("[data-wiki-link]");
      if (!link) return;
      ev.preventDefault();
      openWikiTarget(link.dataset.wikiLink);
    });
  }

  function renderWikiBacklinks(box, backlinks) {
    if (!box) return;
    const heading = `<h3>Обратные ссылки (${backlinks.length})</h3>`;
    if (!backlinks.length) {
      box.innerHTML = heading + `<div class="small">пока никто не ссылается</div>`;
      return;
    }
    box.innerHTML =
      heading +
      backlinks
        .map(
          (item) => `<div class="backlink" data-backlink="${escapeHtml(item.entity_id || "")}">
            <div class="backlink-title">${escapeHtml(item.title || item.relative_path)}</div>
            <div class="backlink-snippet">${escapeHtml(item.snippet || "")}</div>
          </div>`
        )
        .join("");
    box.querySelectorAll("[data-backlink]").forEach((row) => {
      row.addEventListener("click", () => {
        if (row.dataset.backlink) openWikiTarget(row.dataset.backlink);
      });
    });
  }

  function openWikiTarget(rawTarget) {
    let target = String(rawTarget || "").trim();
    if (target.startsWith("node:")) target = target.slice(5);
    if (target.startsWith("dim:") || target.startsWith("note:")) {
      flashHint("эта страница пока не сущность графа");
      return;
    }
    if (!state.rawNodes.has(target)) {
      flashHint("цель не найдена в графе");
      return;
    }
    if (!state.nodes.has(target)) {
      const rawNode = state.rawNodes.get(target);
      if (rawNode && state.ui.clusterKinds.includes(rawNode.kind)) {
        expandKind(rawNode.kind);
      }
    }
    if (!state.nodes.has(target)) {
      flashHint("узел скрыт в кластере — раскрой его");
      return;
    }
    selectNode(target);
    focusNode(target);
    state.detailTab = "wiki";
    activateDetailTab("wiki");
    loadWiki(target);
  }

  async function refreshGraphNow() {
    const response = await fetch("/api/graph", { cache: "no-store" });
    if (!response.ok) return null;
    const snapshot = await response.json();
    applySnapshot(snapshot);
    return snapshot;
  }

  async function refreshAndSelect(id) {
    await refreshGraphNow();
    if (state.nodes.has(id)) {
      selectNode(id);
      focusNode(id);
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    await refreshGraphNow();
    if (state.nodes.has(id)) {
      selectNode(id);
      focusNode(id);
      return true;
    }
    return false;
  }

  function renderGroupMemberOptions(selectedIds) {
    const nodes = [...state.rawNodes.values()]
      .filter((node) => node.kind !== "group")
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
    groupMembersBox.innerHTML = nodes.length
      ? nodes
          .map((node) => {
            const search = `${node.name} ${kindLabel(node.kind)} ${node.id}`.toLowerCase();
            return `<label class="group-member" data-group-option data-search="${escapeHtml(search)}">
              <input type="checkbox" value="${escapeHtml(node.id)}" ${selectedIds.has(node.id) ? "checked" : ""}>
              <span class="dot ${statusClass(node.status)}"></span>
              <span class="group-member-name">${escapeHtml(node.name)}</span>
              <small>${escapeHtml(kindLabel(node.kind))}</small>
            </label>`;
          })
          .join("")
      : `<div class="small">пока нет сущностей для группы</div>`;
  }

  async function openGroupModal(preselectId, groupId = null) {
    state.groupEditing = groupId;
    groupError.textContent = "";
    groupFilterInput.value = "";
    let group = null;
    if (groupId) {
      try {
        const response = await fetch("/api/groups", { cache: "no-store" });
        if (!response.ok) throw new Error(response.status);
        const data = await response.json();
        group = (data.groups || []).find((item) => item.id === groupId) || null;
      } catch (error) {
        flashHint("не удалось загрузить группу");
        return;
      }
      if (!group) {
        flashHint("группа не найдена");
        return;
      }
    }
    const preselect = Array.isArray(preselectId)
      ? preselectId
      : preselectId
        ? [preselectId]
        : [];
    const selected = new Set(group ? group.members.map((member) => member.id) : preselect);
    groupNameInput.value = group ? group.name : "";
    groupColorInput.value = (group && group.props && group.props.color) || "#c4a7ff";
    groupTagsInput.value =
      group && group.props && Array.isArray(group.props.tags) ? group.props.tags.join(", ") : "";
    groupTitle.textContent = group ? "Группа" : "Новая группа";
    groupSubmit.textContent = group ? "Сохранить" : "Создать";
    groupDelete.classList.toggle("hidden", !group);
    renderGroupMemberOptions(selected);
    groupModal.classList.remove("hidden");
    setTimeout(() => groupNameInput.focus(), 30);
  }

  function closeGroupModal() {
    if (groupModal) groupModal.classList.add("hidden");
    state.groupEditing = null;
    if (groupError) groupError.textContent = "";
  }

  async function deleteGroupById(groupId) {
    if (!groupId) return false;
    if (!window.confirm("Удалить группу? Заметка останется в vault.")) return false;
    try {
      const response = await fetch(`/api/groups/${encodeURIComponent(groupId)}`, { method: "DELETE" });
      if (!response.ok) throw new Error(response.status);
      closeGroupModal();
      if (state.selected === groupId) closeDetails();
      await refreshGraphNow();
      flashHint("группа удалена");
      return true;
    } catch (error) {
      flashHint("не удалось удалить группу");
      return false;
    }
  }

  if (groupModal) {
    document.getElementById("group-close").addEventListener("click", closeGroupModal);
    document.getElementById("group-cancel").addEventListener("click", closeGroupModal);
    groupModal.addEventListener("click", (ev) => {
      if (ev.target === groupModal) closeGroupModal();
    });
    groupFilterInput.addEventListener("input", () => {
      const needle = groupFilterInput.value.trim().toLowerCase();
      groupMembersBox.querySelectorAll("[data-group-option]").forEach((option) => {
        option.classList.toggle("hidden", Boolean(needle) && !option.dataset.search.includes(needle));
      });
    });
    groupDelete.addEventListener("click", () => deleteGroupById(state.groupEditing));
    groupSubmit.addEventListener("click", async () => {
      const name = groupNameInput.value.trim();
      if (!name) {
        groupError.textContent = "нужно название группы";
        return;
      }
      const members = [...groupMembersBox.querySelectorAll("input[type=checkbox]:checked")].map(
        (input) => input.value
      );
      if (!members.length) {
        groupError.textContent = "выбери хотя бы одного участника";
        return;
      }
      const payload = {
        name,
        members,
        color: groupColorInput.value,
        tags: groupTagsInput.value
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      };
      groupSubmit.disabled = true;
      try {
        const editing = state.groupEditing;
        const response = await fetch(editing ? `/api/groups/${encodeURIComponent(editing)}` : "/api/groups", {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error(await response.text());
        const group = await response.json();
        closeGroupModal();
        await refreshAndSelect(group.id);
      } catch (error) {
        groupError.textContent = "не удалось: " + error.message;
      } finally {
        groupSubmit.disabled = false;
      }
    });
  }

  function renderTaskTargetOptions(selectedIds) {
    const nodes = [...state.rawNodes.values()]
      .filter((node) => node.kind !== "task")
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
    taskTargets.innerHTML = nodes.length
      ? nodes
          .map((node) => {
            const search = `${node.name} ${kindLabel(node.kind)} ${node.id}`.toLowerCase();
            return `<label class="group-member" data-task-target data-search="${escapeHtml(search)}">
              <input type="checkbox" value="${escapeHtml(node.id)}" ${selectedIds.has(node.id) ? "checked" : ""}>
              <span class="dot ${statusClass(node.status)}"></span>
              <span class="group-member-name">${escapeHtml(node.name)}</span>
              <small>${escapeHtml(kindLabel(node.kind))}</small>
            </label>`;
          })
          .join("")
      : `<div class="small">пока нет сущностей для связи</div>`;
  }

  async function openTaskModal(preselectIds, taskId = null) {
    state.taskEditing = taskId;
    taskError.textContent = "";
    taskTargetFilter.value = "";
    let task = null;
    if (taskId) {
      try {
        const response = await fetch("/api/tasks", { cache: "no-store" });
        if (!response.ok) throw new Error(response.status);
        const data = await response.json();
        task = (data.tasks || []).find((item) => item.id === taskId) || null;
      } catch (error) {
        flashHint("не удалось загрузить задачу");
        return;
      }
      if (!task) {
        flashHint("задача не найдена");
        return;
      }
    }
    const preselect = Array.isArray(preselectIds)
      ? preselectIds
      : preselectIds
        ? [preselectIds]
        : [];
    const selected = new Set(task ? task.targets.map((item) => item.id) : preselect);
    taskTitle.textContent = task ? "Задача" : "Новая задача";
    taskSubmit.textContent = task ? "Сохранить" : "Создать";
    taskDelete.classList.toggle("hidden", !task);
    taskName.value = task ? task.name : "";
    taskDesc.value = task ? task.props?.description || "" : "";
    taskStatus.value = task ? task.status : "todo";
    taskPriority.value = task ? task.priority || "normal" : "normal";
    taskDue.value = task ? task.due || "" : "";
    taskTags.value =
      task && Array.isArray(task.props?.tags) ? task.props.tags.join(", ") : "";
    renderTaskTargetOptions(selected);
    taskModal.classList.remove("hidden");
    setTimeout(() => taskName.focus(), 30);
  }

  function closeTaskModal() {
    if (taskModal) taskModal.classList.add("hidden");
    state.taskEditing = null;
    if (taskError) taskError.textContent = "";
  }

  async function submitTask() {
    const title = taskName.value.trim();
    if (!title) {
      taskError.textContent = "нужно название задачи";
      return;
    }
    const targets = [...taskTargets.querySelectorAll("input[type=checkbox]:checked")].map(
      (input) => input.value
    );
    const payload = {
      title,
      description: taskDesc.value,
      status: taskStatus.value,
      priority: taskPriority.value,
      due: taskDue.value,
      targets,
      tags: taskTags.value
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    };
    taskSubmit.disabled = true;
    try {
      const editing = state.taskEditing;
      const response = await fetch(editing ? `/api/tasks/${encodeURIComponent(editing)}` : "/api/tasks", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await response.text());
      const task = await response.json();
      closeTaskModal();
      await refreshAndSelect(task.id);
    } catch (error) {
      taskError.textContent = "не удалось: " + error.message;
    } finally {
      taskSubmit.disabled = false;
    }
  }

  async function deleteTaskById(taskId) {
    if (!taskId) return false;
    if (!window.confirm("Удалить задачу?")) return false;
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" });
      if (!response.ok) throw new Error(response.status);
      closeTaskModal();
      if (state.selected === taskId) closeDetails();
      await refreshGraphNow();
      flashHint("задача удалена");
      return true;
    } catch (error) {
      flashHint("не удалось удалить задачу");
      return false;
    }
  }

  async function toggleTaskDone(taskId, done) {
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: done ? "done" : "todo" }),
      });
      if (!response.ok) throw new Error(response.status);
      await refreshAndSelect(taskId);
      flashHint(done ? "задача выполнена" : "задача возвращена в todo");
    } catch (error) {
      flashHint("не удалось изменить задачу");
    }
  }

  async function openDatasourceModal(sourceId = null) {
    state.dsEditing = sourceId;
    dsError.textContent = "";
    let source = null;
    if (sourceId) {
      try {
        const response = await fetch("/api/datasources", { cache: "no-store" });
        if (!response.ok) throw new Error(response.status);
        const data = await response.json();
        source = (data.datasources || []).find((item) => item.id === sourceId) || null;
      } catch (error) {
        flashHint("не удалось загрузить источник");
        return;
      }
      if (!source) {
        flashHint("источник не найден");
        return;
      }
    }
    dsTitle.textContent = source ? "Источник" : "Новый источник";
    dsSubmit.textContent = source ? "Сохранить" : "Создать";
    dsDelete.classList.toggle("hidden", !source);
    dsCheck.classList.toggle("hidden", !source);
    dsName.value = source ? source.name : "";
    dsType.value = source ? source.type || "url" : "url";
    dsTarget.value = source ? source.target || "" : "";
    dsTags.value =
      source && Array.isArray(source.props?.tags) ? source.props.tags.join(", ") : "";
    dsModal.classList.remove("hidden");
    setTimeout(() => dsName.focus(), 30);
  }

  function closeDatasourceModal() {
    if (dsModal) dsModal.classList.add("hidden");
    state.dsEditing = null;
    if (dsError) dsError.textContent = "";
  }

  async function submitDatasource() {
    const name = dsName.value.trim();
    const target = dsTarget.value.trim();
    if (!name || !target) {
      dsError.textContent = "нужны имя и адрес/путь";
      return;
    }
    const payload = {
      name,
      source_type: dsType.value,
      target,
      tags: dsTags.value
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    };
    dsSubmit.disabled = true;
    try {
      const editing = state.dsEditing;
      const response = await fetch(
        editing ? `/api/datasources/${encodeURIComponent(editing)}` : "/api/datasources",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      if (!response.ok) throw new Error(await response.text());
      const source = await response.json();
      closeDatasourceModal();
      await refreshAndSelect(source.id);
    } catch (error) {
      dsError.textContent = "не удалось: " + error.message;
    } finally {
      dsSubmit.disabled = false;
    }
  }

  async function checkDatasource(sourceId) {
    if (!sourceId) return;
    dsCheck.disabled = true;
    try {
      const response = await fetch(`/api/datasources/${encodeURIComponent(sourceId)}/check`, {
        method: "POST",
      });
      if (!response.ok) throw new Error(response.status);
      await refreshAndSelect(sourceId);
      flashHint("источник проверен");
    } catch (error) {
      flashHint("проверка не удалась");
    } finally {
      dsCheck.disabled = false;
    }
  }

  async function deleteDatasourceById(sourceId) {
    if (!sourceId) return false;
    if (!window.confirm("Удалить источник?")) return false;
    try {
      const response = await fetch(`/api/datasources/${encodeURIComponent(sourceId)}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error(response.status);
      closeDatasourceModal();
      if (state.selected === sourceId) closeDetails();
      await refreshGraphNow();
      flashHint("источник удалён");
      return true;
    } catch (error) {
      flashHint("не удалось удалить источник");
      return false;
    }
  }

  function openKnowledgeSearch(initialQuery = "") {
    knowledgeModal.classList.remove("hidden");
    knowledgeInput.value = initialQuery;
    knowledgeResults.innerHTML = `<div class="small">введи запрос — поиск идёт по markdown-vault и сущностям</div>`;
    setTimeout(() => knowledgeInput.focus(), 30);
    if (initialQuery.trim()) runKnowledgeSearch(initialQuery);
  }

  function closeKnowledgeSearch() {
    if (knowledgeModal) knowledgeModal.classList.add("hidden");
  }

  // ---------- operations wall & process inspector ----------
  function fmtUptime(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days) return `${days}д ${hours}ч`;
    if (hours) return `${hours}ч ${minutes}м`;
    return `${minutes}м`;
  }

  function fmtMb(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "—";
    return `${number.toFixed(1)} MB`;
  }

  function policyLabel(policy) {
    if (!policy) return "read-only";
    return policy.mode || "read-only";
  }

  async function refreshOps() {
    if (!opsGrid) return;
    try {
      const response = await fetch("/api/processes", { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      renderOps(await response.json());
    } catch (err) {
      opsGrid.innerHTML = `<div class="small">не удалось получить процессы: ${escapeHtml(String(err.message || err))}</div>`;
    }
  }

  function renderOps(data) {
    const policy = data.policy || {};
    if (opsPolicy) opsPolicy.textContent = policyLabel(policy);
    if (opsSubtitle) {
      opsSubtitle.textContent = `${data.processes?.length || 0} процессов · политика ${policyLabel(policy)}`;
    }
    if (opsUpdated) opsUpdated.textContent = "обновлено " + new Date().toLocaleTimeString("ru-RU");
    const processes = data.processes || [];
    if (!processes.length) {
      opsGrid.innerHTML = `<div class="small">нет процессов с известным PID. Коллектор systemd обновит данные при следующем цикле.</div>`;
      return;
    }
    opsGrid.innerHTML = processes
      .map(
        (proc) => `<button class="ops-item" data-pid="${proc.pid}">
          <div class="ops-item-head"><span class="ops-dot ${statusClass(proc.status)}"></span><strong>${escapeHtml(proc.label || proc.name || proc.unit)}</strong></div>
          <div class="ops-item-unit">${escapeHtml(proc.unit || "—")} · pid ${proc.pid}</div>
          <div class="ops-metrics"><span>RSS <b>${escapeHtml(fmtMb(proc.rss_mb))}</b></span><span>CPU <b>${Number(proc.cpu_percent || 0).toFixed(1)}%</b></span><span>uptime <b>${escapeHtml(fmtUptime(proc.uptime_s))}</b></span></div>
        </button>`
      )
      .join("");
  }

  function openOps() {
    if (!opsModal) return;
    opsModal.classList.remove("hidden");
    refreshOps();
    if (state.opsTimer) clearInterval(state.opsTimer);
    state.opsTimer = setInterval(refreshOps, 5000);
  }

  async function showAudit() {
    if (!opsGrid) return;
    if (state.opsTimer) clearInterval(state.opsTimer);
    state.opsTimer = null;
    try {
      const response = await fetch("/api/audit?limit=50", { cache: "no-store" });
      const data = await response.json();
      if (opsPolicy) opsPolicy.textContent = policyLabel(data.policy);
      if (opsSubtitle) opsSubtitle.textContent = `${data.records?.length || 0} записей аудита`;
      if (opsUpdated) opsUpdated.textContent = "журнал действий";
      const records = data.records || [];
      if (!records.length) {
        opsGrid.innerHTML = `<div class="small">аудит пуст: действий ещё не было.</div>`;
        return;
      }
      opsGrid.innerHTML = records
        .slice()
        .reverse()
        .map(
          (record) => `<div class="process-link"><span>${escapeHtml(record.ts || "")} · ${escapeHtml(record.action || "")} ${escapeHtml(record.unit || "")}</span><b>${record.ok ? "ok" : "denied"}</b></div>`
        )
        .join("");
    } catch (err) {
      opsGrid.innerHTML = `<div class="small">не удалось прочитать аудит: ${escapeHtml(String(err.message || err))}</div>`;
    }
  }

  function closeOps() {
    if (!opsModal) return;
    opsModal.classList.add("hidden");
    if (state.opsTimer) clearInterval(state.opsTimer);
    state.opsTimer = null;
  }

  function closeProcess() {
    if (!processModal) return;
    processModal.classList.add("hidden");
    if (state.processState?.logTimer) clearInterval(state.processState.logTimer);
    state.processState = null;
    if (processBody) processBody.innerHTML = "";
  }

  async function openProcess(pid) {
    if (!processModal) return;
    const previous = state.processState;
    if (previous?.logTimer) clearInterval(previous.logTimer);
    state.processState = { pid, tab: "overview", detail: null, logs: null, paused: false, logQuery: "", token: 0 };
    processModal.classList.remove("hidden");
    if (processUnit) processUnit.textContent = "pid " + pid;
    if (processTitle) processTitle.textContent = "Процесс";
    if (processMessage) processMessage.textContent = "";
    if (processBody) processBody.innerHTML = `<div class="small">загрузка…</div>`;
    if (processActions) processActions.innerHTML = "";
    activateProcessTab("overview");

    const token = ++state.processState.token;
    try {
      const response = await fetch(`/api/processes/${pid}`, { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      const detail = await response.json();
      if (!state.processState || state.processState.token !== token) return;
      state.processState.detail = detail;
      if (processUnit) processUnit.textContent = detail.unit || `pid ${detail.pid}`;
      if (processTitle) processTitle.textContent = detail.unit || detail.name || `pid ${detail.pid}`;
      renderProcessActions();
      renderProcessTab();
      startProcessLogTimer();
    } catch (err) {
      if (processBody) processBody.innerHTML = `<div class="small">не удалось открыть процесс: ${escapeHtml(String(err.message || err))}</div>`;
    }
  }

  function renderProcessActions() {
    if (!processActions || !state.processState?.detail) return;
    const detail = state.processState.detail;
    const policy = detail.policy || {};
    const unit = detail.unit || "";
    const canRestart = unit && !policy.read_only && (policy.actions || []).includes("restart");
    processActions.innerHTML = `<button class="ghost" data-process-action="restart" ${canRestart ? "" : "disabled"} title="${canRestart ? "systemctl restart" : "политика не разрешает действия"}">↻ Перезапустить</button>`;
  }

  function startProcessLogTimer() {
    const current = state.processState;
    if (!current) return;
    if (current.logTimer) clearInterval(current.logTimer);
    current.logTimer = setInterval(() => {
      if (state.processState !== current) return;
      if (current.tab === "logs" && !current.paused) loadProcessLogs();
    }, 5000);
  }

  function activateProcessTab(tab) {
    if (!state.processState) return;
    state.processState.tab = tab;
    if (processTabs) {
      for (const button of processTabs.querySelectorAll("[data-process-tab]")) {
        button.classList.toggle("active", button.dataset.processTab === tab);
      }
    }
    renderProcessTab();
  }

  function renderProcessTab() {
    const current = state.processState;
    if (!current || !processBody) return;
    const detail = current.detail;
    if (!detail) return;
    if (current.tab === "overview") {
      const policy = detail.policy || {};
      processBody.innerHTML = `<div class="process-grid">
        <div class="process-metric"><span>PID</span><b>${detail.pid}</b></div>
        <div class="process-metric"><span>RSS</span><b>${escapeHtml(fmtMb(detail.rss_mb))}</b></div>
        <div class="process-metric"><span>CPU</span><b>${Number(detail.cpu_percent || 0).toFixed(1)}%</b></div>
        <div class="process-metric"><span>потоки</span><b>${detail.threads || 0}</b></div>
        <div class="process-metric"><span>uptime</span><b>${escapeHtml(fmtUptime(detail.uptime_s))}</b></div>
        <div class="process-metric"><span>состояние</span><b>${escapeHtml(detail.state || detail.status || "—")}</b></div>
      </div>
      <div class="process-cmd">${escapeHtml(detail.cmdline || "—")}</div>
      <p class="small">политика действий: <b>${escapeHtml(policyLabel(policy))}</b>${policy.allow_units?.length ? " · allow: " + escapeHtml(policy.allow_units.join(", ")) : ""}</p>`;
      return;
    }
    if (current.tab === "logs") {
      renderLogsView();
      loadProcessLogs();
      return;
    }
    if (current.tab === "sessions") {
      processBody.innerHTML = `<div class="small">загрузка сессий…</div>`;
      loadProcessSessions();
      return;
    }
    if (current.tab === "links") {
      const links = detail.links || [];
      if (!links.length) {
        processBody.innerHTML = `<div class="small">связей в графе нет.</div>`;
        return;
      }
      processBody.innerHTML = links
        .map(
          (link) => `<div class="process-link"><span>${escapeHtml(link.kind || "link")}</span><button data-process-link="${escapeHtml(link.id)}">${escapeHtml(link.id)}</button></div>`
        )
        .join("");
      return;
    }
    if (current.tab === "notes") {
      processBody.innerHTML = `<div class="small">загрузка заметки…</div>`;
      loadProcessNotes();
    }
  }

  function renderLogsView() {
    const current = state.processState;
    if (!current) return;
    processBody.innerHTML = `<div class="log-toolbar">
      <input id="proc-log-search" placeholder="фильтр по логам…" value="${escapeHtml(current.logQuery || "")}" autocomplete="off">
      <label class="small"><input id="proc-log-pause" type="checkbox" ${current.paused ? "checked" : ""}> пауза</label>
      <button id="proc-log-refresh" class="ghost">Обновить</button>
      <button id="proc-log-download" class="ghost">Скачать</button>
    </div>
    <pre id="proc-log-box" class="log-box">${escapeHtml((current.logs?.lines || []).join("\n") || "лог пока пуст")}</pre>`;
  }

  async function loadProcessLogs() {
    const current = state.processState;
    if (!current || !current.detail) return;
    const query = current.logQuery || "";
    try {
      const response = await fetch(
        `/api/processes/${current.pid}/logs?lines=300&q=${encodeURIComponent(query)}`,
        { cache: "no-store" }
      );
      if (!response.ok) throw new Error(response.status);
      const data = await response.json();
      if (state.processState !== current) return;
      current.logs = data;
      const box = document.getElementById("proc-log-box");
      if (box) box.textContent = (data.lines || []).join("\n") || (data.error ? data.error : "лог пока пуст");
    } catch (err) {
      const box = document.getElementById("proc-log-box");
      if (box) box.textContent = "не удалось прочитать лог: " + String(err.message || err);
    }
  }

  async function loadProcessSessions() {
    const current = state.processState;
    if (!current) return;
    try {
      const response = await fetch(`/api/processes/${current.pid}/sessions`, { cache: "no-store" });
      const data = await response.json();
      if (state.processState !== current) return;
      if (!data.sessions?.length) {
        processBody.innerHTML = `<div class="small">сессий, связанных с этим процессом, не найдено.</div>`;
        return;
      }
      processBody.innerHTML = data.sessions
        .map((session) => `<div class="process-link"><span>${escapeHtml(session.name || session.id)}</span><button data-process-node="${escapeHtml(session.id)}">открыть</button></div>`)
        .join("");
    } catch (err) {
      processBody.innerHTML = `<div class="small">ошибка: ${escapeHtml(String(err.message || err))}</div>`;
    }
  }

  async function loadProcessNotes() {
    const current = state.processState;
    if (!current || !current.detail?.entity_id) {
      processBody.innerHTML = `<div class="small">у процесса нет сущности в графе — заметку не к чему привязать.</div>`;
      return;
    }
    try {
      const response = await fetch(`/api/wiki/${encodeURIComponent(current.detail.entity_id)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      const page = await response.json();
      if (state.processState !== current) return;
      processBody.innerHTML = `<textarea id="proc-note" class="process-note" spellcheck="false">${escapeHtml(page.content || "")}</textarea>
        <div class="process-actions"><button id="proc-note-save" class="ghost">Сохранить заметку</button></div>`;
    } catch (err) {
      processBody.innerHTML = `<div class="small">не удалось загрузить заметку: ${escapeHtml(String(err.message || err))}</div>`;
    }
  }

  async function saveProcessNote() {
    const current = state.processState;
    const note = document.getElementById("proc-note");
    if (!current || !note || !current.detail?.entity_id) return;
    try {
      const response = await fetch(`/api/wiki/${encodeURIComponent(current.detail.entity_id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: note.value }),
      });
      if (!response.ok) throw new Error(response.status);
      if (processMessage) processMessage.textContent = "заметка сохранена";
    } catch (err) {
      if (processMessage) processMessage.textContent = "ошибка сохранения: " + String(err.message || err);
    }
  }

  async function runProcessAction(action) {
    const current = state.processState;
    const unit = current?.detail?.unit;
    if (!unit) return;
    if (!window.confirm(`Выполнить ${action} для ${unit}?`)) return;
    try {
      const response = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, unit, confirm: true, actor: "ui" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || response.status);
      if (processMessage) processMessage.textContent = `${action} ${unit}: ok`;
    } catch (err) {
      if (processMessage) processMessage.textContent = "отказ: " + String(err.message || err);
    }
  }

  // ---------- session replay & history ----------
  function formatEventTime(ts) {
    const value = Number(ts);
    if (!Number.isFinite(value)) return "—";
    return new Date(value * 1000).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function closeReplay() {
    if (replayModal) replayModal.classList.add("hidden");
  }

  async function openReplay(entityId) {
    if (!replayModal || !replayLog) return;
    replayModal.classList.remove("hidden");
    if (replayTitle) replayTitle.textContent = "Сессия";
    if (replayMeta) replayMeta.textContent = "загрузка…";
    replayLog.innerHTML = "";
    try {
      const response = await fetch(
        `/api/session-replay?entity_id=${encodeURIComponent(entityId)}&limit=300`,
        { cache: "no-store" }
      );
      if (!response.ok) throw new Error(response.status);
      const data = await response.json();
      if (replayTitle) replayTitle.textContent = data.title || data.session_id || "Сессия";
      if (replayMeta) {
        replayMeta.textContent = `${data.profile || ""} · ${data.count || 0} сообщений · ${data.status || ""}`;
      }
      const messages = data.messages || [];
      if (!messages.length) {
        replayLog.innerHTML = `<div class="small">в сессии нет сообщений.</div>`;
        return;
      }
      replayLog.innerHTML = messages
        .map((message) => {
          const role = ["user", "assistant", "tool", "system"].includes(message.role)
            ? message.role
            : "other";
          const tools = (message.tools || []).length
            ? `<div class="replay-tools">tools: ${escapeHtml(message.tools.join(", "))}</div>`
            : "";
          return `<div class="replay-msg ${role}">
            <div class="replay-role">${escapeHtml(role)}${message.tool_name ? " · " + escapeHtml(message.tool_name) : ""}</div>
            <div class="replay-text">${escapeHtml(truncate(message.content || "", 4000))}</div>
            ${tools}
          </div>`;
        })
        .join("");
      replayLog.scrollTop = replayLog.scrollHeight;
    } catch (err) {
      replayLog.innerHTML = `<div class="small">не удалось загрузить сессию: ${escapeHtml(String(err.message || err))}</div>`;
    }
  }

  function drawSparkline(canvas, points) {
    if (!canvas) return;
    const width = Math.max(160, canvas.clientWidth || 300);
    const height = 54;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const c = canvas.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, width, height);
    c.strokeStyle = "rgba(126,231,255,0.18)";
    c.beginPath();
    c.moveTo(0, height - 1);
    c.lineTo(width, height - 1);
    c.stroke();
    const values = points.map((point) => Number(point.count) || 0);
    const max = Math.max(1, ...values);
    const step = width / Math.max(1, values.length - 1);
    c.beginPath();
    values.forEach((value, index) => {
      const x = index * step;
      const y = height - 5 - (value / max) * (height - 12);
      if (index === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    });
    c.strokeStyle = "#7ee7ff";
    c.lineWidth = 1.8;
    c.stroke();
    c.lineTo(width, height - 1);
    c.lineTo(0, height - 1);
    c.closePath();
    c.fillStyle = "rgba(126,231,255,0.08)";
    c.fill();
  }

  async function loadHistory(id) {
    const body = document.getElementById("det-body");
    if (!body) return;
    body.innerHTML = `<div class="det-sec"><div class="small">загрузка истории…</div></div>`;
    try {
      const [eventsResponse, seriesResponse] = await Promise.all([
        fetch(`/api/history?node_id=${encodeURIComponent(id)}&limit=50`, { cache: "no-store" }),
        fetch(`/api/history/series?node_id=${encodeURIComponent(id)}&hours=24`, { cache: "no-store" }),
      ]);
      const eventsData = await eventsResponse.json();
      const seriesData = await seriesResponse.json();
      if (state.selected !== id || state.detailTab !== "history") return;
      const events = eventsData.events || [];
      const points = seriesData.points || [];
      body.innerHTML = `<div class="det-sec">
        <h3>Изменения за 24 часа</h3>
        <canvas id="history-sparkline" class="sparkline"></canvas>
        <div class="history-list">${
          events.length
            ? events
                .map(
                  (event) => `<div class="history-row"><time>${escapeHtml(formatEventTime(event.ts))}</time><b>${escapeHtml(event.event || "")}</b><span>${escapeHtml(event.detail || "")}</span></div>`
                )
                .join("")
            : `<div class="small">изменений пока нет.</div>`
        }</div>
      </div>`;
      drawSparkline(document.getElementById("history-sparkline"), points);
    } catch (err) {
      body.innerHTML = `<div class="det-sec"><div class="small">не удалось загрузить историю: ${escapeHtml(String(err.message || err))}</div></div>`;
    }
  }

  if (replayClose) replayClose.addEventListener("click", closeReplay);

  if (btnOps) btnOps.addEventListener("click", openOps);
  if (opsClose) opsClose.addEventListener("click", closeOps);
  if (opsRefresh) opsRefresh.addEventListener("click", refreshOps);
  if (opsAudit) opsAudit.addEventListener("click", showAudit);
  if (opsGrid) {
    opsGrid.addEventListener("click", (ev) => {
      const item = ev.target.closest("[data-pid]");
      if (item) openProcess(Number(item.dataset.pid));
    });
  }
  if (processClose) processClose.addEventListener("click", closeProcess);
  if (processTabs) {
    processTabs.addEventListener("click", (ev) => {
      const button = ev.target.closest("[data-process-tab]");
      if (button) activateProcessTab(button.dataset.processTab);
    });
  }
  if (processBody) {
    processBody.addEventListener("input", (ev) => {
      if (ev.target.id === "proc-log-search" && state.processState) {
        state.processState.logQuery = ev.target.value;
      }
    });
    processBody.addEventListener("change", (ev) => {
      if (ev.target.id === "proc-log-pause" && state.processState) {
        state.processState.paused = ev.target.checked;
      }
    });
    processBody.addEventListener("click", (ev) => {
      if (ev.target.id === "proc-log-refresh") loadProcessLogs();
      if (ev.target.id === "proc-log-download") {
        const text = (state.processState?.logs?.lines || []).join("\n");
        const blob = new Blob([text], { type: "text/plain" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = (state.processState?.detail?.unit || "process") + ".log";
        link.click();
        URL.revokeObjectURL(link.href);
      }
      if (ev.target.id === "proc-note-save") saveProcessNote();
      const node = ev.target.closest("[data-process-node]");
      if (node) {
        closeProcess();
        selectNode(node.dataset.processNode);
      }
      const link = ev.target.closest("[data-process-link]");
      if (link) {
        closeProcess();
        selectNode(link.dataset.processLink);
      }
    });
  }
  if (processActions) {
    processActions.addEventListener("click", (ev) => {
      const button = ev.target.closest("[data-process-action]");
      if (button && !button.disabled) runProcessAction(button.dataset.processAction);
    });
  }

  async function runKnowledgeSearch(query) {
    const text = query.trim();
    if (text.length < 2) {
      knowledgeResults.innerHTML = `<div class="small">минимум 2 символа</div>`;
      return;
    }
    knowledgeResults.innerHTML = `<div class="small">ищу…</div>`;
    try {
      const response = await fetch(`/api/search?q=${encodeURIComponent(text)}&limit=20&semantic=${
        knowledgeSemantic && knowledgeSemantic.checked ? "1" : "0"
      }`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error(response.status);
      const data = await response.json();
      const entities = data.entities || [];
      const pages = data.results || [];
      if (!entities.length && !pages.length) {
        knowledgeResults.innerHTML = `<div class="small">ничего не найдено</div>`;
        return;
      }
      const entityHtml = entities
        .map(
          (item) => `<div class="knowledge-item" data-knowledge-entity="${escapeHtml(item.id)}">
            <div class="k-title">${escapeHtml(item.name)}</div>
            <div class="k-path">${escapeHtml(item.id)}</div>
          </div>`
        )
        .join("");
      const pageHtml = pages
        .map((item) => {
          const snippet = escapeHtml(item.snippet || "")
            .replace(/&lt;b&gt;/g, "<b>")
            .replace(/&lt;\/b&gt;/g, "</b>");
          return `<div class="knowledge-item" data-knowledge-page="${escapeHtml(
            item.relative_path
          )}" data-wiki-entity="${escapeHtml(item.entity_id || "")}">
            <div class="k-title">${escapeHtml(item.title || item.relative_path)}</div>
            <div class="k-path">${escapeHtml(item.relative_path)}</div>
            <div class="k-snippet">${snippet}</div>
          </div>`;
        })
        .join("");
      knowledgeResults.innerHTML =
        (entities.length ? `<div class="small">сущности</div>${entityHtml}` : "") +
        (pages.length ? `<div class="small">страницы vault</div>${pageHtml}` : "");
      knowledgeResults.querySelectorAll("[data-knowledge-entity]").forEach((item) => {
        item.addEventListener("click", () => {
          const entityId = item.dataset.knowledgeEntity;
          closeKnowledgeSearch();
          if (entityId && state.rawNodes.has(entityId)) openWikiTarget(entityId);
          else flashHint("сущность не найдена в графе");
        });
      });
      knowledgeResults.querySelectorAll("[data-knowledge-page]").forEach((item) => {
        item.addEventListener("click", () => {
          if (item.dataset.wikiEntity) {
            closeKnowledgeSearch();
            openWikiTarget(item.dataset.wikiEntity);
          } else {
            flashHint("страница вне графа: " + item.dataset.knowledgePage);
          }
        });
      });
    } catch (error) {
      knowledgeResults.innerHTML = `<div class="small">ошибка поиска: ${escapeHtml(String(error))}</div>`;
    }
  }

  if (taskModal) {
    document.getElementById("task-close").addEventListener("click", closeTaskModal);
    document.getElementById("task-cancel").addEventListener("click", closeTaskModal);
    taskModal.addEventListener("click", (ev) => {
      if (ev.target === taskModal) closeTaskModal();
    });
    taskTargetFilter.addEventListener("input", () => {
      const needle = taskTargetFilter.value.trim().toLowerCase();
      taskTargets.querySelectorAll("[data-task-target]").forEach((option) => {
        option.classList.toggle("hidden", Boolean(needle) && !option.dataset.search.includes(needle));
      });
    });
    taskDelete.addEventListener("click", () => deleteTaskById(state.taskEditing));
    taskSubmit.addEventListener("click", submitTask);
  }

  if (dsModal) {
    document.getElementById("ds-close").addEventListener("click", closeDatasourceModal);
    document.getElementById("ds-cancel").addEventListener("click", closeDatasourceModal);
    dsModal.addEventListener("click", (ev) => {
      if (ev.target === dsModal) closeDatasourceModal();
    });
    dsDelete.addEventListener("click", () => deleteDatasourceById(state.dsEditing));
    dsCheck.addEventListener("click", () => checkDatasource(state.dsEditing));
    dsSubmit.addEventListener("click", submitDatasource);
  }

  if (knowledgeModal) {
    document.getElementById("knowledge-close").addEventListener("click", closeKnowledgeSearch);
    knowledgeModal.addEventListener("click", (ev) => {
      if (ev.target === knowledgeModal) closeKnowledgeSearch();
    });
    knowledgeInput.addEventListener("input", () => {
      clearTimeout(state.knowledgeTimer);
      const value = knowledgeInput.value;
      state.knowledgeTimer = setTimeout(() => runKnowledgeSearch(value), 260);
    });
    knowledgeInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        clearTimeout(state.knowledgeTimer);
        runKnowledgeSearch(knowledgeInput.value);
      }
    });
  }

  function renderWikiMarkdown(text) {
    let html = escapeHtml(text);
    html = html.replace(/^### (.*)$/gm, "<h3>$1</h3>");
    html = html.replace(/^## (.*)$/gm, "<h2>$1</h2>");
    html = html.replace(/^# (.*)$/gm, "<h1>$1</h1>");
    html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/\[\[([^\]\|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => {
      const clean = target.trim();
      return `<a href="#" class="wiki-link" data-wiki-link="${clean.replace(/"/g, "&quot;")}">${(label || clean).trim()}</a>`;
    });
    html = html.replace(/^- (.*)$/gm, "<li>$1</li>");
    html = html.replace(/(<li>[\s\S]*?<\/li>)/g, "<ul>$1</ul>");
    html = html.replace(/\n{2,}/g, "</p><p>");
    html = html.replace(/\n/g, "<br>");
    return `<p>${html}</p>`;
  }

  function focusNode(id) {
    const node = state.nodes.get(id);
    if (!node) return;
    state.view.x = node.x;
    state.view.y = node.y;
    state.view.k = Math.max(state.view.k, 1.1);
    state.alpha = 1;
  }

  function expandKind(kind) {
    if (state.clusterNodes.has(kind)) spreadClusterMembers(kind);
    state.expandedKinds.add(kind);
    rebuildDisplay();
    renderStats();
    updateClusterButton();
    state.alpha = 1;
    if (state.selected && !state.nodes.has(state.selected)) closeDetails();
  }

  function closeDetails() {
    details.classList.add("hidden");
    details.dataset.open = "0";
    state.selected = null;
    state.multiSelected.clear();
    state.detailTab = "info";
    if (location.hash.startsWith("#node=")) setHash("");
  }

  document.getElementById("det-close").addEventListener("click", closeDetails);

  if (detailTabs) {
    detailTabs.addEventListener("click", (ev) => {
      const button = ev.target.closest("[data-detail-tab]");
      if (!button) return;
      const node = state.selected ? state.nodes.get(state.selected) : null;
      if (!node || node.isCluster) return;
      state.detailTab = button.dataset.detailTab;
      activateDetailTab(state.detailTab);
      if (state.detailTab === "wiki") loadWiki(state.selected);
      else if (state.detailTab === "history") loadHistory(state.selected);
      else loadDetails(state.selected);
    });
  }

  // ---------- stats & legend ----------
  function dbNodeDate(node) {
    const props = node.props || {};
    for (const key of ["last_activity_at", "started_at", "updated_at", "created_at"]) {
      const raw = props[key];
      if (!raw) continue;
      const dt = new Date(raw);
      if (!Number.isNaN(dt.getTime())) return dt;
    }
    return null;
  }

  function dbTime(dt) {
    if (!dt) return "—";
    return dt.toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function dbFilteredNodes() {
    const f = state.dbFilters;
    const q = f.q.trim().toLowerCase();
    const since = f.since ? new Date(f.since + "T00:00:00") : null;
    const until = f.until ? new Date(f.until + "T23:59:59.999") : null;
    return [...state.rawNodes.values()]
      .filter((node) => {
        if (f.kind && node.kind !== f.kind) return false;
        if (f.status && node.status !== f.status) return false;
        if (q) {
          const haystack = `${node.id} ${node.name} ${node.summary || ""} ${node.kind} ${
            node.status || ""
          } ${JSON.stringify(node.props || {})}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        if (since || until) {
          const dt = dbNodeDate(node);
          if (!dt) return false;
          if (since && dt < since) return false;
          if (until && dt > until) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const da = dbNodeDate(a)?.getTime() || 0;
        const dbb = dbNodeDate(b)?.getTime() || 0;
        if (da !== dbb) return dbb - da;
        return `${a.kind}:${a.name}`.localeCompare(`${b.kind}:${b.name}`, "ru");
      });
  }

  function renderDbFilters() {
    if (!dbKind || !dbStatus) return;
    const kinds = [...new Set([...state.rawNodes.values()].map((node) => node.kind))].sort(
      (a, b) => kindLabel(a).localeCompare(kindLabel(b), "ru")
    );
    const statuses = [
      ...new Set([...state.rawNodes.values()].map((node) => node.status).filter(Boolean)),
    ].sort();
    const kindValue = state.dbFilters.kind;
    const statusValue = state.dbFilters.status;
    dbKind.innerHTML =
      `<option value="">все типы</option>` +
      kinds.map((kind) => `<option value="${escapeHtml(kind)}">${escapeHtml(kindLabel(kind))}</option>`).join("");
    dbStatus.innerHTML =
      `<option value="">все статусы</option>` +
      statuses
        .map((status) => `<option value="${escapeHtml(status)}">${escapeHtml(status)}</option>`)
        .join("");
    dbKind.value = kindValue;
    dbStatus.value = statusValue;
  }

  function dbRowHtml(node) {
    const dt = dbNodeDate(node);
    const profile = (node.props || {}).profile || (node.props || {}).gateway_state || "—";
    const checked = state.multiSelected.has(node.id) ? "checked" : "";
    return `<tr data-db-id="${escapeHtml(node.id)}">
      <td class="db-check"><input type="checkbox" data-db-check value="${escapeHtml(node.id)}" ${checked}></td>
      <td><div class="db-name">${escapeHtml(node.name)}</div><div class="db-id">${escapeHtml(node.id)}</div></td>
      <td><span class="db-kind" style="color:${kindColor(node.kind)}">${escapeHtml(kindLabel(node.kind))}</span></td>
      <td><span class="db-status"><span class="dot ${statusClass(node.status)}"></span>${escapeHtml(node.status || "—")}</span></td>
      <td>${escapeHtml(String(profile))}</td>
      <td class="db-when">${escapeHtml(dbTime(dt))}</td>
      <td class="db-summary">${escapeHtml(truncate(node.summary || "", 140))}</td>
    </tr>`;
  }

  function dbCardHtml(node) {
    const dt = dbNodeDate(node);
    const props = Object.entries(node.props || {})
      .filter(([, value]) => value !== null && value !== "" && value !== undefined)
      .slice(0, 4)
      .map(
        ([key, value]) =>
          `<span class="db-prop">${escapeHtml(key)}=${escapeHtml(
            truncate(typeof value === "object" ? JSON.stringify(value) : String(value), 60)
          )}</span>`
      )
      .join("");
    return `<article class="db-card" data-db-id="${escapeHtml(node.id)}">
      <label class="db-card-check"><input type="checkbox" data-db-check value="${escapeHtml(node.id)}" ${
        state.multiSelected.has(node.id) ? "checked" : ""
      }></label>
      <div class="db-card-main">
        <div class="db-card-head"><span class="db-kind" style="color:${kindColor(node.kind)}">${escapeHtml(
          kindLabel(node.kind)
        )}</span><span class="db-status"><span class="dot ${statusClass(node.status)}"></span>${escapeHtml(
          node.status || "—"
        )}</span><span class="db-when">${escapeHtml(dbTime(dt))}</span></div>
        <div class="db-name">${escapeHtml(node.name)}</div>
        <div class="db-id">${escapeHtml(node.id)}</div>
        ${node.summary ? `<div class="db-summary">${escapeHtml(node.summary)}</div>` : ""}
        ${props ? `<div class="db-props">${props}</div>` : ""}
      </div>
    </article>`;
  }

  function bindDbRows(container) {
    container.querySelectorAll("[data-db-id]").forEach((row) => {
      row.addEventListener("click", (ev) => {
        if (ev.target.closest("input")) return;
        selectNode(row.dataset.dbId);
      });
      const check = row.querySelector("input[data-db-check]");
      if (!check) return;
      check.addEventListener("change", () => {
        const ids = [...container.querySelectorAll("input[data-db-check]:checked")].map(
          (input) => input.value
        );
        state.multiSelected = new Set(ids);
        applyMultiSelection();
      });
    });
  }

  function renderDbTable() {
    if (!dbRows || state.mode !== "db") return;
    renderDbFilters();
    const nodes = dbFilteredNodes();
    const tableWrap = dbTableWrap;
    if (state.dbListMode) {
      if (tableWrap) tableWrap.classList.add("hidden");
      if (dbList) dbList.classList.remove("hidden");
      dbList.innerHTML = nodes.length
        ? nodes.map(dbCardHtml).join("")
        : `<div class="db-empty">ничего не найдено</div>`;
      bindDbRows(dbList);
    } else {
      if (tableWrap) tableWrap.classList.remove("hidden");
      if (dbList) dbList.classList.add("hidden");
      dbRows.innerHTML = nodes.length
        ? nodes.map(dbRowHtml).join("")
        : `<tr><td colspan="7" class="db-empty">ничего не найдено</td></tr>`;
      bindDbRows(dbRows);
    }
    if (dbCount) {
      dbCount.textContent = `${nodes.length} из ${state.rawNodes.size}${
        state.multiSelected.size ? ` · выбрано ${state.multiSelected.size}` : ""
      }`;
    }
    renderDbSelection();
  }

  function renderDbSelection() {
    if (!dbRows) return;
    const containers = [dbRows, dbList].filter(Boolean);
    for (const container of containers) {
      container.querySelectorAll("[data-db-check]").forEach((checkbox) => {
        const selected = state.multiSelected.has(checkbox.value);
        checkbox.checked = selected;
        checkbox.closest("[data-db-id]")?.classList.toggle("selected", selected);
      });
    }
    const visible = [...dbRows.querySelectorAll("input[data-db-check]")];
    if (dbCheckAll) {
      const checked = visible.filter((checkbox) => checkbox.checked).length;
      dbCheckAll.checked = visible.length > 0 && checked === visible.length;
      dbCheckAll.indeterminate = checked > 0 && checked < visible.length;
    }
    if (dbGroup) {
      dbGroup.disabled = state.multiSelected.size === 0;
      dbGroup.textContent = state.multiSelected.size
        ? `＋ Группа (${state.multiSelected.size})`
        : "＋ Группа";
    }
    if (dbCount) {
      const active = state.dbListMode ? dbList : dbRows;
      const shown = active ? active.querySelectorAll("[data-db-id]").length : 0;
      dbCount.textContent = `${shown} из ${state.rawNodes.size}${
        state.multiSelected.size ? ` · выбрано ${state.multiSelected.size}` : ""
      }`;
    }
  }

  function setMode(mode) {
    state.mode = mode === "db" ? "db" : mode === "3d" ? "3d" : "map";
    const db = state.mode === "db";
    const three = state.mode === "3d";
    if (dbView) dbView.classList.toggle("hidden", !db);
    document.body.classList.toggle("db-mode", db);
    document.body.classList.toggle("mode-3d", three);
    if (modeMap) modeMap.classList.toggle("active", state.mode === "map");
    if (modeDb) modeDb.classList.toggle("active", db);
    if (mode3d) mode3d.classList.toggle("active", three);
    if (three) {
      state.view3d.autoRotate = true;
      fit3d();
      flashHint("3D: тяни фон — орбита · колесо — зум · R — авто-вращение");
    }
    if (db) renderDbTable();
  }

  if (modeMap) modeMap.addEventListener("click", () => setMode("map"));
  if (modeDb) modeDb.addEventListener("click", () => setMode("db"));
  if (mode3d) mode3d.addEventListener("click", () => setMode("3d"));
  if (dbSearch) {
    dbSearch.addEventListener("input", () => {
      state.dbFilters.q = dbSearch.value;
      renderDbTable();
    });
  }
  if (dbKind) {
    dbKind.addEventListener("change", () => {
      state.dbFilters.kind = dbKind.value;
      renderDbTable();
    });
  }
  if (dbStatus) {
    dbStatus.addEventListener("change", () => {
      state.dbFilters.status = dbStatus.value;
      renderDbTable();
    });
  }
  if (dbSince) {
    dbSince.addEventListener("change", () => {
      state.dbFilters.since = dbSince.value;
      renderDbTable();
    });
  }
  if (dbUntil) {
    dbUntil.addEventListener("change", () => {
      state.dbFilters.until = dbUntil.value;
      renderDbTable();
    });
  }
  const dbReset = document.getElementById("db-reset");
  if (dbReset) {
    dbReset.addEventListener("click", () => {
      state.dbFilters = { q: "", kind: "", status: "", since: "", until: "" };
      if (dbSearch) dbSearch.value = "";
      if (dbSince) dbSince.value = "";
      if (dbUntil) dbUntil.value = "";
      renderDbTable();
    });
  }
  if (dbListToggle) {
    dbListToggle.addEventListener("click", () => {
      state.dbListMode = !state.dbListMode;
      dbListToggle.textContent = state.dbListMode ? "Таблица" : "Список";
      renderDbTable();
    });
  }
  if (dbCheckAll) {
    dbCheckAll.addEventListener("change", () => {
      const visible = [...dbRows.querySelectorAll("input[data-db-check]")].map(
        (checkbox) => checkbox.value
      );
      if (dbCheckAll.checked) visible.forEach((id) => state.multiSelected.add(id));
      else visible.forEach((id) => state.multiSelected.delete(id));
      applyMultiSelection();
      renderDbTable();
    });
  }
  if (dbGroup) {
    dbGroup.addEventListener("click", () => {
      if (!state.multiSelected.size) return;
      openGroupModal([...state.multiSelected]);
    });
  }
  const dbTask = document.getElementById("db-task");
  if (dbTask) {
    dbTask.addEventListener("click", () => openTaskModal([...state.multiSelected]));
  }
  const dbSource = document.getElementById("db-source");
  if (dbSource) {
    dbSource.addEventListener("click", () => openDatasourceModal());
  }
  const dbKnowledge = document.getElementById("db-knowledge");
  if (dbKnowledge) {
    dbKnowledge.addEventListener("click", () => openKnowledgeSearch());
  }

  function renderStats() {
    const nodes = [...state.rawNodes.values()];
    const displayNodes = [...state.nodes.values()];
    const clusters = displayNodes.filter((node) => node.isCluster);
    const folded = clusters.reduce((sum, cluster) => sum + cluster.count, 0);
    const harnesses = nodes.filter((node) => node.kind === "harness");
    const providers = nodes.filter(
      (node) => node.kind === "provider" && String(node.id).startsWith("llm:")
    );
    const providersUp = providers.filter((node) => node.status === "up").length;
    const services = nodes.filter((node) => node.kind === "service");
    const failed = services.filter((node) => node.status === "failed").length;
    const sessions = nodes.filter((node) => node.kind === "session");
    const activeSessions = sessions.filter((node) => node.status === "active").length;

    const chips = [
      `<span class="stat"><b>${nodes.length}</b> узлов · <b>${state.rawEdges.length}</b> связей</span>`,
      `<span class="stat"><span class="dot ok"></span><b>${harnesses.length}</b> ${plural(harnesses.length, "харнес", "харнеса", "харнесов")}</span>`,
      `<span class="stat"><span class="dot ${providersUp === providers.length ? "ok" : "bad"}"></span><b>${providersUp}/${providers.length}</b> LLM</span>`,
      `<span class="stat"><span class="dot ${failed ? "bad" : "ok"}"></span><b>${failed}</b> упавших</span>`,
      `<span class="stat"><span class="dot warn"></span><b>${activeSessions}</b> активных сессий</span>`,
    ];
    if (clusters.length) {
      chips.push(
        `<span class="stat"><span class="dot warn"></span><b>${clusters.length}</b> ${plural(clusters.length, "кластер", "кластера", "кластеров")} · <b>${folded}</b> свёрнуто</span>`
      );
    }
    document.getElementById("stats").innerHTML = chips.join("");
  }

  function renderLegend() {
    const legend = document.getElementById("legend");
    const items = [...state.kinds.entries()].sort((a, b) => b[1] - a[1]);
    legend.innerHTML = items
      .map(([kind, count]) => {
        const color = kindColor(kind);
        const off = state.hiddenKinds.has(kind) ? " off" : "";
        return `<div class="legend-item${off}" data-kind="${kind}" title="клик — скрыть/показать тип">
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

  function updateClusterButton() {
    if (!clusterButton) return;
    clusterButton.classList.toggle("active", state.ui.clusters);
    clusterButton.textContent = state.ui.clusters ? "◧" : "◫";
    clusterButton.title = state.ui.clusters
      ? "Кластеры включены (G)"
      : "Кластеры выключены (G)";
  }

  function toggleClusters() {
    state.ui.clusters = !state.ui.clusters;
    if (state.ui.clusters) state.expandedKinds.clear();
    rebuildDisplay();
    renderStats();
    updateClusterButton();
    state.alpha = 1;
    if (state.selected && !state.nodes.has(state.selected)) closeDetails();
  }

  if (clusterButton) clusterButton.addEventListener("click", toggleClusters);

  // ---------- camera ----------
  function fitView() {
    if (state.mode === "3d") {
      state.view3d = { ...state.view3d, yaw: -0.52, pitch: 0.38 };
      fit3d();
      flashHint("3D: ракурс сброшен");
      return;
    }
    const nodes = [...state.nodes.values()].filter((node) => !state.hiddenKinds.has(node.kind));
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
    updateSemanticZoom();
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
        (node) => !isDimmed(node) && String(node.name).toLowerCase().includes(q)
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
        setStatus(true, `live · ${msg.count ?? state.rawNodes.size} узлов · ${stamp}`);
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
    const typing = tag === "input" || tag === "textarea" || ev.target.isContentEditable;
    if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === "f") {
      ev.preventDefault();
      openKnowledgeSearch();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
      ev.preventDefault();
      if (palette && !palette.classList.contains("hidden")) closePalette();
      else openPalette();
      return;
    }
    if (ev.key === "Escape") {
      closeGroupModal();
      closeTaskModal();
      closeDatasourceModal();
      closeKnowledgeSearch();
      closeProcess();
      closeOps();
      closeReplay();
      closePalette();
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
    } else if (ev.key === "g" || ev.key === "G") {
      toggleClusters();
    } else if ((ev.key === "r" || ev.key === "R") && state.mode === "3d") {
      state.view3d.autoRotate = !state.view3d.autoRotate;
      flashHint(state.view3d.autoRotate ? "3D: авто-вращение вкл" : "3D: авто-вращение выкл");
    }
  });

  // ---------- saved views ----------
  async function refreshViews(selectedId = "") {
    try {
      const response = await fetch("/api/views", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      state.views = data.views || [];
      renderViewsPopover(selectedId);
    } catch (err) {
      /* views are optional */
    }
  }

  function renderViewsPopover(activeId = "") {
    if (!viewsPopover) return;
    const items = state.views
      .map(
        (view) => `<div class="views-item${view.id === activeId ? " active" : ""}" data-view-open="${escapeHtml(view.id)}">
          <span class="views-name">${escapeHtml(view.name)}</span>
          <button class="views-delete" data-view-remove="${escapeHtml(view.id)}" title="Удалить вид">×</button>
        </div>`
      )
      .join("");
    viewsPopover.innerHTML =
      (items || `<div class="views-empty">пока нет сохранённых видов</div>`) +
      `<div class="views-footer"><button id="views-save">Сохранить текущий вид</button></div>`;
  }

  function closeViewsPopover() {
    if (viewsPopover) viewsPopover.classList.add("hidden");
  }

  function renderDimsPopover(activeId = "") {
    if (!dimsPopover) return;
    dimsPopover.innerHTML = DIMENSIONS.map(
      (dimension) => `<div class="views-item${dimension.id === activeId ? " active" : ""}" data-dimension="${dimension.id}">
        <span class="views-name">${escapeHtml(dimension.name)}<small>${escapeHtml(dimension.hint)}</small></span>
      </div>`
    ).join("") + `<div class="views-divider"></div>
      <div class="views-item" data-dim-action="save"><span class="views-name">＋ Сохранить как вид<small>свой пресет с камерой и фильтрами</small></span></div>`;
  }

  function applyDimension(id) {
    const dimension = DIMENSIONS.find((item) => item.id === id);
    if (!dimension) return;
    applyView(dimension.view);
    setHash("dim=" + encodeURIComponent(id));
    renderDimsPopover(id);
    if (dimsPopover) dimsPopover.classList.add("hidden");
  }

  function setHash(value) {
    try {
      history.replaceState(null, "", value ? "#" + value : location.pathname + location.search);
    } catch (err) {
      /* ignore */
    }
  }

  function applyDeepLink() {
    if (state.deepLinkApplied) return;
    state.deepLinkApplied = true;
    const raw = location.hash.replace(/^#/, "");
    if (!raw) return;
    const [key, value] = raw.split("=");
    const id = decodeURIComponent(value || "");
    if (key === "dim" && id) {
      applyDimension(id);
    } else if (key === "node" && id) {
      if (state.rawNodes.has(id) && !state.nodes.has(id)) {
        const node = state.rawNodes.get(id);
        state.hiddenKinds.delete(node.kind);
        state.expandedKinds.add(node.kind);
        state.ui.semanticZoom = false;
        state.semanticMode = "auto";
        rebuildDisplay();
        renderLegend();
      }
      if (state.nodes.has(id)) {
        selectNode(id);
        if (state.mode !== "3d") focusNode(id);
      }
    }
  }

  if (dimsBtn && dimsPopover) {
    renderDimsPopover();
    dimsBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      closeViewsPopover();
      dimsPopover.classList.toggle("hidden");
    });
    dimsPopover.addEventListener("click", (ev) => {
      const action = ev.target.closest("[data-dim-action]");
      if (action && action.dataset.dimAction === "save") {
        dimsPopover.classList.add("hidden");
        saveViewPrompt();
        return;
      }
      const item = ev.target.closest("[data-dimension]");
      if (item) applyDimension(item.dataset.dimension);
    });
    document.addEventListener("click", (ev) => {
      if (!ev.target.closest(".dims-menu")) dimsPopover.classList.add("hidden");
    });
  }

  async function deleteViewById(id) {
    try {
      const response = await fetch("/api/views/" + encodeURIComponent(id), { method: "DELETE" });
      if (!response.ok) throw new Error(response.status);
      await refreshViews();
    } catch (err) {
      console.warn("view delete failed", err);
    }
  }

  function getCurrentView() {
    return {
      camera: { ...state.view },
      hiddenKinds: [...state.hiddenKinds],
      query: state.query,
      ui: { ...state.ui },
      expandedKinds: [...state.expandedKinds],
      mode: state.mode,
      view3d: { ...state.view3d },
      dbFilters: { ...state.dbFilters },
      dbListMode: state.dbListMode,
    };
  }

  async function saveView(name) {
    const response = await fetch("/api/views", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, view: getCurrentView() }),
    });
    if (!response.ok) throw new Error(await response.text());
    const record = await response.json();
    await refreshViews(record.id);
    return record;
  }

  async function saveViewPrompt() {
    const name = window.prompt("Название вида", new Date().toLocaleString("ru-RU"));
    if (!name || !name.trim()) return;
    try {
      await saveView(name.trim());
      if (viewsBtn) {
        const previous = viewsBtn.textContent;
        viewsBtn.textContent = "Сохранено";
        setTimeout(() => {
          viewsBtn.textContent = previous;
        }, 1500);
      }
    } catch (err) {
      console.warn("view save failed", err);
    }
  }

  function syncDbFilterInputs() {
    if (dbSearch) dbSearch.value = state.dbFilters.q || "";
    if (dbSince) dbSince.value = state.dbFilters.since || "";
    if (dbUntil) dbUntil.value = state.dbFilters.until || "";
    if (dbKind) dbKind.value = state.dbFilters.kind || "";
    if (dbStatus) dbStatus.value = state.dbFilters.status || "";
    if (dbListToggle) dbListToggle.textContent = state.dbListMode ? "Таблица" : "Список";
  }

  function applyView(view) {
    if (!view || typeof view !== "object") return;
    const ui = view.ui || {};
    if (typeof ui.clusters === "boolean") state.ui.clusters = ui.clusters;
    const kinds = ui.clusterKinds || ui.cluster_kinds;
    if (Array.isArray(kinds)) state.ui.clusterKinds = kinds.slice();
    const minCount = ui.clusterMin ?? ui.cluster_min_count;
    if (Number.isFinite(Number(minCount))) state.ui.clusterMin = Math.max(2, Number(minCount));
    if (ui.labels) state.ui.labels = ui.labels;
    if (typeof ui.semanticZoom === "boolean") state.ui.semanticZoom = ui.semanticZoom;
    else if (typeof ui.semantic_zoom === "boolean") state.ui.semanticZoom = ui.semantic_zoom;
    if (ui.sizeBy) state.ui.sizeBy = ui.sizeBy;
    else if (ui.size_by) state.ui.sizeBy = ui.size_by;
    if (ui.layout) state.ui.layout = ui.layout;

    state.expandedKinds = new Set(view.expandedKinds || []);
    state.hiddenKinds = new Set(view.hiddenKinds || []);
    state.query = view.query || "";
    if (search) search.value = state.query;

    state.dbFilters = {
      q: "",
      kind: "",
      status: "",
      since: "",
      until: "",
      ...(view.dbFilters || {}),
    };
    state.dbListMode = Boolean(view.dbListMode);
    syncDbFilterInputs();
    if (view.view3d && typeof view.view3d === "object") {
      state.view3d = { ...state.view3d, ...view.view3d };
    }

    const hasCamera = view.camera && Number.isFinite(Number(view.camera.k));
    if (hasCamera) {
      state.view.x = Number(view.camera.x) || 0;
      state.view.y = Number(view.camera.y) || 0;
      state.view.k = clamp(Number(view.camera.k), 0.12, 4);
    }
    state.semanticMode = semanticModeForZoom(state.view.k);
    rebuildDisplay();
    renderStats();
    renderLegend();
    updateClusterButton();
    closeDetails();
    setMode(view.mode || "map");
    if (!hasCamera && state.mode === "map") fitView();
    if (state.mode === "db") renderDbTable();
    state.alpha = 1;
  }

  function applyViewById(id) {
    const record = state.views.find((view) => view.id === id);
    if (record) {
      applyView(record.view);
      renderViewsPopover(id);
      closeViewsPopover();
    }
  }

  if (viewsBtn && viewsPopover) {
    viewsBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      renderViewsPopover();
      viewsPopover.classList.toggle("hidden");
    });
    viewsPopover.addEventListener("click", (ev) => {
      const open = ev.target.closest("[data-view-open]");
      if (open) {
        applyViewById(open.dataset.viewOpen);
        return;
      }
      const remove = ev.target.closest("[data-view-remove]");
      if (remove) {
        ev.stopPropagation();
        deleteViewById(remove.dataset.viewRemove);
        return;
      }
      if (ev.target.closest("#views-save")) {
        closeViewsPopover();
        saveViewPrompt();
      }
    });
    document.addEventListener("click", (ev) => {
      if (!ev.target.closest(".views-menu")) closeViewsPopover();
    });
  }

  // ---------- command palette ----------
  let paletteItems = [];
  let paletteIndex = 0;

  function paletteCommands() {
    const commands = [
      { label: "Вписать граф", hint: "F", action: fitView },
      { label: "Кластеры вкл/выкл", hint: "G", action: toggleClusters },
      { label: "Настройки", hint: "⚙", action: () => document.getElementById("btn-settings")?.click() },
      { label: "Сохранить текущий вид", hint: "💾", action: saveViewPrompt },
      { label: "Обновить граф", hint: "↻", action: fetchGraph },
      { label: "Спросить Neko", hint: "✦", action: () => document.getElementById("btn-ask")?.click() },
      { label: "Поиск по знаниям", hint: "Ctrl+Shift+F", action: () => openKnowledgeSearch() },
      { label: "Operations wall", hint: "▤", action: () => openOps() },
      { label: "База: активные сессии", hint: "вид", action: () => applyViewById("default-active-sessions") },
    ];
    for (const dimension of DIMENSIONS) {
      commands.push({
        label: `Измерение: ${dimension.name}`,
        hint: dimension.hint,
        action: () => applyDimension(dimension.id),
      });
    }
    return commands;
  }

  function buildPaletteItems(query) {
    const q = query.trim().toLowerCase();
    const items = [];
    for (const command of paletteCommands()) {
      items.push({ type: "command", label: command.label, hint: command.hint, action: command.action });
    }
    for (const record of state.views) {
      items.push({ type: "view", label: record.name, hint: "вид", view: record.view });
    }
    for (const node of state.nodes.values()) {
      if (!node.isCluster) continue;
      items.push({
        type: "cluster",
        label: node.name,
        hint: `${node.count} узлов`,
        id: node.id,
        kind: node.kind,
      });
    }
    for (const node of state.rawNodes.values()) {
      const inCluster = state.memberToCluster.has(node.id);
      items.push({
        type: "node",
        label: node.name,
        hint: `${kindLabel(node.kind)}${inCluster ? " · в кластере" : ""}`,
        id: node.id,
        kind: node.kind,
      });
    }
    return items
      .filter((item) => !q || `${item.label} ${item.hint}`.toLowerCase().includes(q))
      .slice(0, 30);
  }

  function renderPalette(query, keepIndex = false) {
    if (!paletteList) return;
    paletteItems = buildPaletteItems(query);
    if (!keepIndex) paletteIndex = 0;
    paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
    if (!paletteItems.length) {
      paletteList.innerHTML = `<div class="palette-empty">ничего не найдено</div>`;
      return;
    }
    paletteList.innerHTML = paletteItems
      .map(
        (item, index) =>
          `<div class="palette-item${index === paletteIndex ? " active" : ""}" data-index="${index}">
            <span class="pi-dot" style="color:${item.kind ? kindColor(item.kind) : "#7ee7ff"}">●</span>
            <span class="pi-label">${escapeHtml(item.label)}</span>
            <span class="pi-hint">${escapeHtml(item.hint || "")}</span>
          </div>`
      )
      .join("");
  }

  function openPalette() {
    if (!palette || !paletteInput) return;
    palette.classList.remove("hidden");
    paletteInput.value = "";
    paletteInput.focus();
    renderPalette("");
  }

  function closePalette() {
    if (palette) palette.classList.add("hidden");
  }

  function activatePaletteItem(item) {
    if (!item) return;
    closePalette();
    if (item.type === "command") {
      item.action();
      return;
    }
    if (item.type === "view") {
      applyView(item.view);
      return;
    }
    if (item.type === "cluster") {
      selectNode(item.id);
      focusNode(item.id);
      return;
    }
    if (item.type === "node") {
      const raw = state.rawNodes.get(item.id);
      if (raw && state.memberToCluster.has(item.id)) expandKind(raw.kind);
      if (state.nodes.has(item.id)) {
        selectNode(item.id);
        focusNode(item.id);
      }
    }
  }

  if (paletteList) {
    paletteList.addEventListener("click", (ev) => {
      const row = ev.target.closest("[data-index]");
      if (row) activatePaletteItem(paletteItems[Number(row.dataset.index)]);
    });
  }
  if (palette) {
    palette.addEventListener("click", (ev) => {
      if (ev.target === palette) closePalette();
    });
  }
  if (paletteInput) {
    paletteInput.addEventListener("input", () => renderPalette(paletteInput.value));
    paletteInput.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        if (!paletteItems.length) return;
        paletteIndex = (paletteIndex + 1) % paletteItems.length;
        renderPalette(paletteInput.value, true);
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        if (!paletteItems.length) return;
        paletteIndex = (paletteIndex - 1 + paletteItems.length) % paletteItems.length;
        renderPalette(paletteInput.value, true);
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        activatePaletteItem(paletteItems[paletteIndex]);
      } else if (ev.key === "Escape") {
        closePalette();
      }
    });
  }

  // ---------- settings hooks ----------
  function applyUiSettings(ui) {
    if (!ui || typeof ui !== "object") return;
    if (typeof ui.clusters === "boolean") state.ui.clusters = ui.clusters;
    if (Array.isArray(ui.cluster_kinds)) state.ui.clusterKinds = ui.cluster_kinds.slice();
    if (Number.isFinite(Number(ui.cluster_min_count))) {
      state.ui.clusterMin = Math.max(2, Number(ui.cluster_min_count));
    }
    if (ui.labels) state.ui.labels = ui.labels;
    if (typeof ui.semantic_zoom === "boolean") state.ui.semanticZoom = ui.semantic_zoom;
    if (ui.size_by) state.ui.sizeBy = ui.size_by;
    if (!state.ui.clusters) state.expandedKinds.clear();
    state.semanticMode = semanticModeForZoom(state.view.k);
    rebuildDisplay();
    renderStats();
    renderLegend();
    updateClusterButton();
    state.alpha = 1;
    if (state.selected && !state.nodes.has(state.selected)) closeDetails();
  }

  window.NekoScope = {
    applyUiSettings,
    fetchGraph,
    toggleClusters,
    openPalette,
    getCurrentView,
    saveView,
    refreshViews,
    applyViewById,
    selectNode,
    toggleMultiSelection,
    setMultiSelection: (ids) => {
      state.multiSelected = new Set(ids);
      applyMultiSelection();
    },
    getMultiSelected: () => [...state.multiSelected],
    setMode,
    getView3d: () => ({ ...state.view3d }),
    getLayout: () => state.ui.layout || "force",
    getHiddenKinds: () => [...state.hiddenKinds],
    getPositions: () => [...state.nodes.values()].map((node) => ({
      id: node.id,
      kind: node.kind,
      x: Math.round(node.x),
      y: Math.round(node.y),
      z: Math.round(node.z || 0),
    })),
    openOps,
    openProcess,
    openReplay,
    openKnowledgeSearch,
  };

  // ---------- boot ----------
  const observer = new ResizeObserver(() => {
    const hadSize = state.size.w > 0;
    resize();
    if (!hadSize) fitView();
  });
  observer.observe(stage);

  resize();
  renderLoop();
  updateClusterButton();
  fetchGraph();
  refreshViews();
  fetch("/api/settings")
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      if (data && data.values && data.values.ui) applyUiSettings(data.values.ui);
    })
    .catch(() => {})
    .finally(() => {
      state.settingsReady = true;
      if (state.rawNodes.size) applyDeepLink();
    });
  connect();
})();
