/* 中国高校发展史 · 校史时间轴（纯静态 · 零依赖）
 * 每所学校一条独立历史时间轴，?id=<uni_id> 定位到具体学校。
 * 数据源：./data/events.json（1648 条）+ ./data/universities.json（147 校）
 */
"use strict";

/* ============================ 常量：事件类型 / 层次 / 年代（镜像 events.js） ============================ */
const EVENT_TYPE = {
  founded:            { label: "创办",     color: "#1f8a70" },
  renamed:            { label: "更名",     color: "#2b6ca3" },
  merged_into:        { label: "合并",     color: "#7b5ea7" },
  absorbed_into:      { label: "并入",     color: "#7b5ea7" },
  split_off:          { label: "拆分",     color: "#3b8ea5" },
  relocated:          { label: "迁址",     color: "#2b6ca3" },
  reopened:           { label: "复办",     color: "#1f8a70" },
  closed:             { label: "停办",     color: "#a02121" },
  campus_established: { label: "新校区",   color: "#3b8ea5" },
  accredited:         { label: "认定",     color: "#d2762a" },
  subject_ranked:     { label: "学科评估", color: "#a02121" },
  dept_in:            { label: "院系并入", color: "#7d8895" },
  dept_out:           { label: "院系迁出", color: "#7d8895" },
  other:              { label: "其他",     color: "#7d8895" },
};
const MAJOR_TYPES = [
  "founded", "renamed", "merged_into", "absorbed_into", "split_off",
  "relocated", "reopened", "closed", "campus_established", "accredited", "subject_ranked",
];
// 弱化类型（在「全部事件」视图下置灰）
const MUTED_TYPES = new Set(["other", "dept_in", "dept_out"]);

const TIER_COLOR = {
  C9: "#a02121", "985": "#d2762a", "211": "#2b6ca3", DFC: "#1f8a70", OTHER: "#7d8895",
};
const TIER_LABEL = {
  C9: "C9", "985": "985", "211": "211", DFC: "双一流", OTHER: "其他",
};
function topTier(u) {
  if (u.level_c9) return "C9";
  if (u.level_985) return "985";
  if (u.level_211) return "211";
  if (u.level_dfc) return "DFC";
  return "OTHER";
}
function isMilitary(u) {
  return String(u.uni_id || "").startsWith("MIL:");
}

/* ============================ 应用状态 ============================ */
const state = {
  events: [],
  unis: [],
  uniById: {},
  selected: null,
  activeTypes: new Set(Object.keys(EVENT_TYPE)), // 默认全部事件（完整校史）
  view: "all", // all | major
};

/* ============================ DOM 工具 ============================ */
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}

/* ============================ 事件归集 ============================ */
// 军队院校事件挂在 uni_id='' 上（无法关联标识）→ 按军队院校归集
function eventsForSchool(u) {
  if (!u) return [];
  const key = isMilitary(u) ? "" : u.uni_id;
  return state.events.filter((e) => e.uni_id === key);
}
function eventMonth(e) {
  const m = Number(e.event_month);
  return m >= 1 && m <= 12 ? m : 0;
}

/* ============================ 数据加载 ============================ */
async function boot() {
  const loadbar = document.getElementById("loadbar");
  const errorbar = document.getElementById("errorbar");
  loadbar.hidden = false;
  enableTimelineDrag();
  try {
    const [eFile, uFile] = await Promise.all([
      fetch("./data/events.json").then((r) => {
        if (!r.ok) throw new Error(`events.json (${r.status})`);
        return r.json();
      }),
      fetch("./data/universities.json").then((r) => {
        if (!r.ok) throw new Error(`universities.json (${r.status})`);
        return r.json();
      }),
    ]);
    state.events = eFile.events;
    state.unis = uFile.universities;
    const uniById = {};
    for (const u of state.unis) uniById[u.uni_id] = u;
    state.uniById = uniById;
    loadbar.hidden = true;

    renderPicker();
    const qid = new URLSearchParams(location.search).get("id");
    const target = (qid && state.uniById[qid]) || state.unis.find((u) => u.name_zh === "北京大学") || state.unis[0];
    selectSchool(target, false);
  } catch (e) {
    loadbar.hidden = true;
    errorbar.hidden = false;
    errorbar.textContent = "";
    errorbar.appendChild(el("span", "", "数据加载失败："));
    errorbar.appendChild(el("code", "", String(e)));
  }
}

/* ============================ 时间轴拖拽（按住左右拖动） ============================ */
function enableTimelineDrag() {
  const tl = document.getElementById("timeline");
  if (!tl) return;
  let down = false, startX = 0, startLeft = 0, moved = 0;
  tl.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return; // 仅左键
    down = true; moved = 0;
    startX = e.clientX; startLeft = tl.scrollLeft;
    tl.classList.add("dragging");
    e.preventDefault(); // 防止拖拽时选中文字
  });
  window.addEventListener("mousemove", (e) => {
    if (!down) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > moved) moved = Math.abs(dx);
    tl.scrollLeft = startLeft - dx;
  });
  const stop = () => {
    if (!down) return;
    down = false;
    tl.classList.remove("dragging");
  };
  window.addEventListener("mouseup", stop);
  window.addEventListener("mouseleave", stop);
  // 拖拽后抑制误触点击（卡片当前无链接，属防御）
  tl.addEventListener("click", (e) => {
    if (moved > 6) { e.preventDefault(); e.stopPropagation(); }
  }, true);
}

/* ============================ 选校器 ============================ */
function renderPicker() {
  const sel = document.getElementById("school-select");
  sel.textContent = "";
  // 按省份分组，组内按校名排序
  const byProv = {};
  for (const u of state.unis) {
    const p = u.location_province_short || u.location_province || "其他";
    (byProv[p] = byProv[p] || []).push(u);
  }
  const provs = Object.keys(byProv).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
  for (const p of provs) {
    const og = el("optgroup");
    og.label = p;
    const list = byProv[p].sort((a, b) => a.name_zh.localeCompare(b.name_zh, "zh-Hans-CN"));
    for (const u of list) {
      const opt = el("option", "", `${u.name_zh}${u.tiers && u.tiers.length ? "（" + u.tiers.join("·") + "）" : ""}`);
      opt.value = u.uni_id;
      og.appendChild(opt);
    }
    sel.appendChild(og);
  }
  sel.addEventListener("change", () => selectSchool(state.uniById[sel.value], true));
  document.getElementById("school-count").textContent = `共 ${state.unis.length} 所`;
}

function selectSchool(u, push) {
  if (!u) return;
  state.selected = u;
  document.getElementById("school-select").value = u.uni_id;
  if (push) {
    history.replaceState(null, "", "school.html?id=" + encodeURIComponent(u.uni_id));
  }
  document.title = `${u.name_zh} 校史 · 中国高校发展史`;
  document.getElementById("page-title").textContent = `${u.name_zh} 校史`;
  renderHero();
  renderTypeChips();
  renderTimeline();
}

/* ============================ 学校头卡 ============================ */
function renderHero() {
  const hero = document.getElementById("sch-hero");
  hero.textContent = "";
  const u = state.selected;
  const military = isMilitary(u);
  const evs = eventsForSchool(u);
  const yrs = evs.map((e) => Number(e.event_year)).filter((y) => y > 0);
  const span = yrs.length ? `${Math.min.apply(null, yrs)}–${Math.max.apply(null, yrs)}` : "—";

  const head = el("div", "sch-hero-head");
  head.appendChild(el("h2", "sch-name", u.name_zh));
  if (u.name_en) head.appendChild(el("span", "sch-en", u.name_en));
  const badges = el("div", "sch-badges");
  const tiers = (u.tiers && u.tiers.length) ? u.tiers : [TIER_LABEL[topTier(u)]];
  for (const t of tiers) {
    const b = el("span", "sch-badge", t);
    b.style.background = TIER_COLOR[t] || "#7d8895";
    badges.appendChild(b);
  }
  if (military) badges.appendChild(el("span", "sch-warn", "军队院校"));
  head.appendChild(badges);
  hero.appendChild(head);

  const meta = el("dl", "sch-meta");
  const items = [
    // [标签, 值, 是否独占整行] —— 历史前身文本较长，单独占第一行避免撑破网格
    ["历史前身", u.founded_origin || "—", true],
    ["所在省份", u.location_province],
    ["所在城市", u.location_city],
    ["办学类型", u.type_zh],
    ["举办者", u.nature],
    ["建校年份", u.founded_year ? String(u.founded_year) : "—"],
    ["双一流批次", u.dfc_round || "—"],
    ["强基计划", u.level_strong_base ? "入选" : "未入选"],
    ["校史事件", `${evs.length} 条`],
    ["校史年份跨度", span],
  ];
  for (const [k, v, full] of items) {
    const box = el("div", "sch-meta-item" + (full ? " sch-meta-full" : ""));
    box.appendChild(el("dt", "", k));
    box.appendChild(el("dd", "", v));
    meta.appendChild(box);
  }
  hero.appendChild(meta);
}

/* ============================ 类型筛选 chips ============================ */
function typeCounts() {
  const c = {};
  for (const e of eventsForSchool(state.selected)) c[e.event_type] = (c[e.event_type] || 0) + 1;
  return c;
}
function renderTypeChips() {
  const wrap = document.getElementById("sch-type-chips");
  const counts = typeCounts();
  const order = [
    ...MAJOR_TYPES,
    ...Object.keys(EVENT_TYPE).filter((k) => !MAJOR_TYPES.includes(k)),
  ];
  wrap.textContent = "";
  const allBtn = el("button", "chip" + (state.activeTypes.size === order.length ? " on" : ""));
  allBtn.type = "button";
  allBtn.appendChild(document.createTextNode("全部类型"));
  allBtn.addEventListener("click", () => {
    state.activeTypes = new Set(order);
    renderTypeChips();
    renderTimeline();
  });
  wrap.appendChild(allBtn);
  for (const t of order) {
    const meta = EVENT_TYPE[t] || {};
    const chip = el("button", "chip" + (state.activeTypes.has(t) ? " on" : ""));
    chip.type = "button";
    const dot = el("i");
    dot.style.background = meta.color || "#7d8895";
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode((meta.label || t) + " "));
    chip.appendChild(el("em", "", String(counts[t] || 0)));
    chip.addEventListener("click", () => {
      if (state.activeTypes.has(t)) state.activeTypes.delete(t);
      else state.activeTypes.add(t);
      renderTypeChips();
      renderTimeline();
    });
    wrap.appendChild(chip);
  }
}

/* ============================ 横向时间轴 ============================ */
function filteredSchoolEvents() {
  const list = eventsForSchool(state.selected).filter((e) => state.activeTypes.has(e.event_type));
  const typeRank = (t) => {
    const i = MAJOR_TYPES.indexOf(t);
    return i < 0 ? 99 : i;
  };
  list.sort((a, b) => {
    const ya = Number(a.event_year), yb = Number(b.event_year);
    if (ya !== yb) return ya - yb;
    const ma = eventMonth(a), mb = eventMonth(b);
    if (ma !== mb) return ma - mb;
    return typeRank(a.event_type) - typeRank(b.event_type);
  });
  return list;
}

const H_CARD_MIN = 128; // 卡片最小宽
const H_CARD_MAX = 180; // 卡片最大宽
const H_GAP = 12;       // 相邻锚点额外间距

function renderTimeline() {
  const tl = document.getElementById("timeline");
  const hint = document.getElementById("tl-hint");
  tl.textContent = "";
  const list = filteredSchoolEvents();

  if (list.length === 0) {
    tl.appendChild(el("div", "htl-empty", "该校暂无匹配的事件，调整类型筛选试试。"));
    hint.textContent = "";
    return;
  }

  const n = list.length;
  const avail = tl.clientWidth || 1100;
  const cardW = Math.max(H_CARD_MIN, Math.min(H_CARD_MAX, Math.floor(avail / n * 0.9)));

  const inner = el("div", "htl-inner");
  inner.style.minWidth = Math.max(avail, n * (cardW + H_GAP)) + "px";
  inner.style.setProperty("--cardW", cardW + "px");

  inner.appendChild(el("div", "htl-line"));
  if (n > 1) inner.appendChild(el("span", "htl-dir", "时间 →"));

  for (let i = 0; i < n; i++) inner.appendChild(buildTimelineItem(list[i], i, n));

  tl.appendChild(inner);
  const scrollable = inner.scrollWidth > tl.clientWidth + 2;
  hint.textContent =
    `共 ${list.length} 条事件，从左到右按时间顺序排列 · 节点颜色 = 事件类型` +
    (state.view === "major" ? " · 当前仅显示重大节点" : " · 含其他 / 院系级事件（置灰弱化）") +
    (scrollable ? " · 左右滑动查看更多" : "");
}

// 单个事件：锚点等距分布（第 i 个位于 (i+0.5)/n），卡片上下交替避让
function buildTimelineItem(e, i, n) {
  const meta = EVENT_TYPE[e.event_type] || { label: e.event_type, color: "#7d8895" };
  const muted = state.view === "all" && MUTED_TYPES.has(e.event_type);
  const item = el("div", "htl-item" + (muted ? " muted" : ""));
  item.style.left = (((i + 0.5) / n) * 100) + "%";

  // 节点（在横线上）
  const node = el("i", "htl-node");
  node.style.background = meta.color;
  item.appendChild(node);

  // 卡片（上下交替）
  const card = el("div", "htl-card " + (i % 2 === 0 ? "above" : "below"));
  const yr = el("div", "htl-year", String(e.event_year));
  const m = eventMonth(e);
  if (m) yr.appendChild(el("span", "htl-month", "." + String(m).padStart(2, "0")));
  card.appendChild(yr);
  const tag = el("span", "htl-tag", meta.label);
  tag.style.background = meta.color;
  card.appendChild(tag);
  card.appendChild(el("div", "htl-text", e.event_text || ""));
  item.appendChild(card);

  return item;
}

/* ============================ 展示切换（全部 / 重大节点） ============================ */
document.getElementById("sch-view-chips").addEventListener("click", (e) => {
  const btn = e.target.closest(".chip");
  if (!btn) return;
  const view = btn.dataset.view;
  state.view = view;
  state.activeTypes = new Set(view === "major" ? MAJOR_TYPES : Object.keys(EVENT_TYPE));
  for (const c of document.querySelectorAll("#sch-view-chips .chip")) c.classList.toggle("on", c === btn);
  renderTypeChips();
  renderTimeline();
});

boot();
