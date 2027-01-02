/* 中国高校发展史 · 校史时间轴（纯静态 · 零依赖）
 * 每所学校一条独立历史时间轴，?id=<uni_id> 定位到具体学校。
 * 数据源：./data/events.json + ./data/universities.json（数量随采集由 build_site_data.py 动态生成）
 */
"use strict";

/* 版本号：由 data/app_version.json 注入页面 <title>（「… Ver:X.Y.Z」），运行时提取一次，
 * 仅用于动态更新 document.title（网页标题），内容标题 h1 不带版本。 */
const APP_VER = (document.title.match(/Ver:[\d.]+$/) || [""])[0];
/* 数据请求版本参数：随 <title> 的 Ver:X.Y.Z 自动更新，避免浏览器/CDN 缓存旧 JSON */
const DATA_CACHE = "?v=" + (APP_VER.replace(/^Ver:/, "") || "0");

/* 指北站（高报笔记院校介绍，CNAME=zhibei.admans.cn）校名→锚点映射，由 build_zhibei_map.py 生成。
 * 前端「点击看院校详细信息」据此直达各校页；映射缺失回退 #part_school 院校总览。 */
const ZHIBEI_BASE = "https://zhibei.admans.cn/";
const ZHIBEI_MAP = window.__ZHIBEI_MAP__ || {};
function normZhibeiName(n) {
  return (n || "").replace(/（/g, "(").replace(/）/g, ")").trim();
}
function findZhibeiAnchor(name) {
  return ZHIBEI_BASE + "#" + (ZHIBEI_MAP[normZhibeiName(name)] || "part_school");
}

/* 高校地图（CNAME=ditu.admans.cn）定位入口：校名作为查询词 q，直达该校地图页
 * https://ditu.admans.cn/?lb=1&pn=0&dp=0&q={院校名称} */
const DITU_BASE = "https://ditu.admans.cn/";
function dituMapUrl(name) {
  return DITU_BASE + "?lb=1&pn=0&dp=0&q=" + encodeURIComponent(name || "");
}

/* ============================ 常量：事件类型 / 层次 / 年代（镜像 events.js） ============================
 * 颜色口径（全站统一）：每个事件类型各自一色，与横向时间轴 timeline.js 的
 * EVENT_TYPE / 大事记墙 events.js 完全同源——同一事件类型全站同色。
 * 改动配色请同步 timeline.js EVENT_TYPE，勿只改一处。
 */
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
/* 名称规范化：全角括号 → 半角、去括号内空白、去首尾空白。
 * 全站关联键 = 院校名称（含中国矿业大学（北京）等带括号校名）。 */
function normName(name) {
  return String(name || "")
    .replace(/[（(]\s*/g, "(")
    .replace(/\s*[）)]/g, ")")
    .replace(/\s+/g, " ")
    .trim();
}

/* ============================ 应用状态 ============================ */
const state = {
  events: [],
  unis: [],
  uniByName: {},  // 规范化名称 -> 高校记录（全站关联键 = 院校名称）
  uniById: {},    // uni_id -> 高校记录（仅兼容旧 ?id=<uni_id> 链接）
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
// 全站关联键 = 院校名称：事件按 school_name 精确归集（含军队院校，不再共享空 key）
function eventsForSchool(u) {
  if (!u) return [];
  const key = normName(u.name_zh);
  return state.events.filter((e) => normName(e.school_name) === key);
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
  try {
    const [eFile, uFile] = await Promise.all([
      fetch("./data/events.json" + DATA_CACHE).then((r) => {
        if (!r.ok) throw new Error(`events.json (${r.status})`);
        return r.json();
      }),
      fetch("./data/universities.json" + DATA_CACHE).then((r) => {
        if (!r.ok) throw new Error(`universities.json (${r.status})`);
        return r.json();
      }),
    ]);
    state.events = eFile.events;
    state.unis = uFile.universities;
    const uniByName = {};
    const uniById = {};
    for (const u of state.unis) {
      uniByName[normName(u.name_zh)] = u;
      uniById[u.uni_id] = u;
    }
    state.uniByName = uniByName;
    state.uniById = uniById;
    loadbar.hidden = true;

    renderPicker();
    const qid = new URLSearchParams(location.search).get("id");
    // ?id= 优先按名称解析；兼容旧 ?id=<uni_id> 链接
    const target = (qid && (state.uniByName[normName(qid)] || state.uniById[qid]))
      || state.unis.find((u) => u.name_zh === "北京大学") || state.unis[0];
    selectSchool(target, false);
  } catch (e) {
    loadbar.hidden = true;
    errorbar.hidden = false;
    errorbar.textContent = "";
    errorbar.appendChild(el("span", "", "数据加载失败："));
    errorbar.appendChild(el("code", "", String(e)));
  }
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
      opt.value = u.name_zh;
      og.appendChild(opt);
    }
    sel.appendChild(og);
  }
  sel.addEventListener("change", () => selectSchool(state.uniByName[normName(sel.value)], true));
  document.getElementById("school-count").textContent = `共 ${state.unis.length} 所`;
}

function selectSchool(u, push) {
  if (!u) return;
  state.selected = u;
  document.getElementById("school-select").value = u.name_zh;
  if (push) {
    history.replaceState(null, "", "school.html?id=" + encodeURIComponent(u.name_zh));
  }
  document.title = `${u.name_zh} 校史 · 中国高校发展史 ${APP_VER}`.trim();
  document.getElementById("page-title").textContent = `${u.name_zh} 校史`.trim();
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
  // 标签与外链按钮绑定为一组：空间不够时整组一起换行，不拆开
  const extra = el("div", "sch-head-extra");
  const badges = el("div", "sch-badges");
  const tiers = (u.tiers && u.tiers.length) ? u.tiers : [TIER_LABEL[topTier(u)]];
  for (const t of tiers) {
    const b = el("span", "sch-badge", t);
    b.style.background = TIER_COLOR[t] || "#7d8895";
    badges.appendChild(b);
  }
  if (military) badges.appendChild(el("span", "sch-warn", "军队院校"));
  // 院校标签（借鉴高校地图分类与称号，已由层次徽章体现的 985/211/双一流/C9 不重复展示）
  const extraTags = (u.map_tags || []).filter((t) => !["985", "211", "双一流", "C9"].includes(t));
  for (const t of extraTags) badges.appendChild(el("span", "sch-tag", t));
  extra.appendChild(badges);
  // 外链操作区：地图定位 + 高报笔记院校介绍，统一为「图标 + 文字」按钮
  // （横向空间不足时由 CSS @container 隐藏文字、只留图标）
  const actions = el("div", "sch-actions");
  // 定位到高校地图项目对应页面（ditu.admans.cn/?q=院校名称）
  const mapBtn = el("a", "sch-map-btn");
  mapBtn.href = dituMapUrl(u.name_zh);
  mapBtn.target = "_blank";
  mapBtn.rel = "noopener";
  mapBtn.setAttribute("aria-label", "在地图上查看位置");
  mapBtn.title = "在地图上查看位置";
  mapBtn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="currentColor"/>' +
    '<circle cx="12" cy="9" r="2.6" fill="#fff"/></svg>' +
    '<span class="sch-btn-txt">在地图上查看位置</span>';
  actions.appendChild(mapBtn);
  // 跳转高报笔记院校介绍（zhibei.admans.cn）；映射缺失回退 #part_school 院校总览
  const detail = el("a", "sch-detail-btn");
  detail.href = findZhibeiAnchor(u.name_zh);
  detail.target = "_blank";
  detail.rel = "noopener";
  detail.setAttribute("aria-label", "查看院校详细介绍");
  detail.title = "点击看院校详细信息";
  detail.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/>' +
    '<path d="M14 3v6h6"/></svg>' +
    '<span class="sch-btn-txt">点击看院校详细信息</span>';
  actions.appendChild(detail);
  extra.appendChild(actions);
  head.appendChild(extra);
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

let ctrl = null; // 通用自动滚动 / 缩放控制器（scrollzoom.js），在 boot 前初始化

function renderTimeline() {
  const tl = document.getElementById("timeline");
  const track = document.getElementById("htl-track");
  const hint = document.getElementById("tl-hint");
  track.textContent = "";
  const list = filteredSchoolEvents();

  if (list.length === 0) {
    tl.style.setProperty("--htl-h", "120px");
    track.appendChild(el("div", "htl-empty", "该校暂无匹配的事件，调整类型筛选试试。"));
    hint.textContent = "";
    if (ctrl) ctrl.setPaused(true);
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

  track.appendChild(inner);

  // 事件正文已完整显示（不再 line-clamp）：按内容动态撑高时间轴，
  // 使最长的上下卡片都容纳在各自半区内，不溢出、不被裁剪。
  let hAbove = 0;
  let hBelow = 0;
  for (const c of inner.querySelectorAll(".htl-card")) {
    const h = c.offsetHeight;
    if (c.classList.contains("above")) hAbove = Math.max(hAbove, h);
    else hBelow = Math.max(hBelow, h);
  }
  const innerH = Math.max(400, Math.max(hAbove, hBelow) * 2 + 56);
  inner.style.height = innerH + "px";
  inner.style.setProperty("--lineY", Math.round(innerH / 2) + "px");

  // 双副本无缝衔接（与首页主时间轴一致的无限循环模型）
  track.appendChild(inner.cloneNode(true));
  tl.style.setProperty("--htl-h", (innerH + 32) + "px");
  const contentW = inner.getBoundingClientRect().width || Math.max(avail, n * (cardW + H_GAP));
  if (ctrl) ctrl.setContent(contentW, innerH);

  hint.textContent =
    `共 ${list.length} 条事件，从左到右按时间顺序排列 · 节点颜色 = 事件类型` +
    (state.view === "major" ? " · 当前仅显示重大节点" : " · 含其他 / 院系级事件（置灰弱化）") +
    " · 自动滚动 · 拖拽平移 / 滚轮或按钮缩放";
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

/* ---------- 自动滚动 + 缩放：与首页主时间轴共用 scrollzoom.js ---------- */
ctrl = window.ScrollZoom.create({
  viewport: document.getElementById("timeline"),
  track: document.getElementById("htl-track"),
  contentW: 1200,             // 占位，renderTimeline 按实际单副本宽度刷新
  contentH: 400,
  baseScale: 1,
  speed: 45,                  // px/s：卡片正文需阅读，略慢于首页气泡流
  zoomMin: 0.5,
  zoomMax: 2.5,
  zoomStep: 1.2,
  zoomScaleEl: document.getElementById("htl-zoom-scale"),
  zoomInBtn: document.getElementById("htl-zoom-in"),
  zoomOutBtn: document.getElementById("htl-zoom-out"),
  pausedEl: document.getElementById("htl-paused"),
  ignoreSelector: ".fs-float, .fs-exit-bar"
});

/* 院校历史时间轴全屏：复用 fullscreen.js，进入自动播放、退出复位、布局变化重排 */
let fsWasPaused = false;
FullscreenEnhance.init({
  host: "#htl-host",
  onEnter: function () {
    fsWasPaused = ctrl.getPaused();
    ctrl.setPaused(false);
  },
  onLeave: function () { ctrl.setPaused(fsWasPaused); },
  onLayout: function () {
    if (state.selected) renderTimeline();
    ctrl.refresh(); // 重测全屏视口高度，使时间轴内容上下居中
  }
});

boot();
