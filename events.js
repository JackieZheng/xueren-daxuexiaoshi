/* 中国高校发展史 · 大事记墙（纯静态 · 零依赖）
 * 数据源：./data/events.json（1648 条）+ ./data/universities.json（校名/层次关联）
 */
"use strict";

/* 数据请求版本参数：随 <title> 的 Ver:X.Y.Z 自动更新，避免浏览器/CDN 缓存旧 JSON */
const DATA_CACHE = "?v=" + ((document.title.match(/Ver:([\d.]+)$/) || [])[1] || "0");

/* ============================ 常量：事件类型元数据 ============================
 * 颜色口径（全站统一）：每个事件类型各自一色，与横向时间轴 timeline.js 的
 * EVENT_TYPE / 校史时间轴 school.js 完全同源——同一事件类型在
 * 「概览时间轴图例 / 大事记墙 / 校史时间轴」一律同色。
 * 上一版大事记墙配色（用户定版）：创办·复办 #1f8a70 · 更名·迁址 #2b6ca3 ·
 *           合并·并入 #7b5ea7 · 拆分·新校区 #3b8ea5 · 停办·学科评估 #a02121 ·
 *           认定 #d2762a · 院系并入·院系迁出·其他 #7d8895
 * 改动配色时请同步 timeline.js EVENT_TYPE，勿只改一处。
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
// 重大节点 = 结构性大事（排除 other 噪音与院系级细节 dept_in/dept_out）
const MAJOR_TYPES = [
  "founded", "renamed", "merged_into", "absorbed_into", "split_off",
  "relocated", "reopened", "closed", "campus_established", "accredited", "subject_ranked",
];

const TIER_COLOR = {
  C9: "#a02121",
  "985": "#d2762a",
  "211": "#2b6ca3",
  DFC: "#1f8a70",
  OTHER: "#7d8895",
};
const TIER_LABEL = {
  C9: "C9",
  "985": "985",
  "211": "211",
  DFC: "双一流",
  OTHER: "其他",
};
function topTier(u) {
  if (u.level_c9) return "C9";
  if (u.level_985) return "985";
  if (u.level_211) return "211";
  if (u.level_dfc) return "DFC";
  return "OTHER";
}

/* 名称规范化：全角括号 → 半角、去括号内空白、去首尾空白。
 * 用于按「院校名称」关联（含中国矿业大学（北京）等带括号校名），
 * 统一全站关联键为名称，不再走 uni_id。 */
function normName(name) {
  return String(name || "")
    .replace(/[（(]\s*/g, "(")
    .replace(/\s*[）)]/g, ")")
    .replace(/\s+/g, " ")
    .trim();
}

/* ============================ 年代分段（横排 6 列） ============================ */
const ERAS = [
  { id: "pre1911", range: "1911 年及以前", sub: "晚清 · 近代大学发端",       test: (y) => y <= 1911 },
  { id: "minguo",  range: "1912–1948",     sub: "民国 · 大学制度奠基",       test: (y) => y >= 1912 && y <= 1948 },
  { id: "build",   range: "1949–1977",     sub: "建国 · 院系调整",           test: (y) => y >= 1949 && y <= 1977 },
  { id: "reform",  range: "1978–1999",     sub: "改革开放 · 高教复兴",       test: (y) => y >= 1978 && y <= 1999 },
  { id: "newc",    range: "2000–2016",     sub: "扩招 · 合并 · 新世纪",      test: (y) => y >= 2000 && y <= 2016 },
  { id: "now",     range: "2017 至今",     sub: "双一流 · 新时代",           test: (y) => y >= 2017 },
];

/* ============================ 应用状态 ============================ */
const state = {
  events: [],
  nameToUni: {},   // 规范化名称 -> 高校记录（全站关联键 = 院校名称）
  activeTypes: new Set(MAJOR_TYPES), // 默认重大节点
  query: "",
  searchRe: null, // 筛选正则（按序子序列模糊 / 手写正则透传），null = 不筛选
  hlRe: null,     // 高亮正则（纯文本逐字 / 手写正则区间），null = 不高亮
  view: "major", // major | all
  expanded: {},  // eraId -> true（已展开全部）
};
const COL_LIMIT = 30; // 每列默认折叠条数

/* ============================ DOM 工具 ============================ */
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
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
    const unis = uFile.universities;
    const nameToUni = {};
    for (const u of unis) {
      nameToUni[normName(u.name_zh)] = u;
    }
    state.nameToUni = nameToUni;
    loadbar.hidden = true;

    renderMeta();
    renderTypeChips();
    renderLegend();
    renderWall();
  } catch (e) {
    loadbar.hidden = true;
    errorbar.hidden = false;
    errorbar.textContent = "";
    errorbar.appendChild(el("span", "", "数据加载失败："));
    errorbar.appendChild(el("code", "", String(e)));
  }
}

/* ============================ 筛选：类型 + 搜索 ============================ */
// 由查询串派生「筛选正则」：
// - 含正则元字符（. * + ? ^ $ ( ) [ ] { } | \）→ 视为用户手写正则，原样编译（支持 .* | () 等）。
// - 纯文本 → 按序子序列模糊：如「大工」→ /大.*工/i，匹配「大连理工大学」等按序含字串。
//   RegExp.test() 不需首尾锚点，筛选语义与 .*大.*工.* 完全一致。
// 编译失败返回 null（按不筛选处理，不阻断页面）。
// 注意：此正则只用于「筛选是否命中」；「高亮」用 buildHighlightRegex（逐字），两者分离。
const REGEX_META = /[\\^$.*+?()[\]{}|]/;
function buildSearchRegex(q) {
  if (!q) return null;
  let re;
  if (REGEX_META.test(q)) {
    try { re = new RegExp(q, "i"); } catch { return null; }
  } else {
    const inner = q
      .split("")
      .map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    re = new RegExp(inner, "i");
  }
  // 必须带 g 标志：test()/exec() 共享 lastIndex，无 g 时 exec 循环无法推进 → 死循环。
  if (!re.global) re = new RegExp(re.source, re.flags + "g");
  return re;
}

// 由查询串派生「高亮正则」：与筛选正则分离。
// - 纯文本按「逐字符」高亮：输入「大工」→ /[大工]/g，只高亮每个「大」「工」，
//   而非「大→工」之间的整段（筛选仍按按序子序列 /大.*工/ 判断）。
// - 含元字符视为用户手写正则，按原样区间高亮。
// 编译失败返回 null（不高亮，不阻断）。
function buildHighlightRegex(q) {
  if (!q) return null;
  if (REGEX_META.test(q)) {
    try {
      let r = new RegExp(q, "i");
      if (!r.global) r = new RegExp(r.source, r.flags + "g");
      return r;
    } catch { return null; }
  }
  const set = [...new Set(q.split(""))];
  const dash = set.includes("-");
  const body = set
    .filter((c) => c !== "-")
    .map((c) => c.replace(/[\\\]\^-]/g, "\\$&"))
    .join("");
  return new RegExp("[" + body + (dash ? "-" : "") + "]", "g");
}

function filteredEvents() {
  const re = state.searchRe;
  return state.events.filter((e) => {
    if (!state.activeTypes.has(e.event_type)) return false;
    if (!re) return true;
    const name = eventName(e);
    const meta = EVENT_TYPE[e.event_type] || {};
    // 带 g 标志的正则 test() 也会推进 lastIndex，故每次 test 前重置，避免连续匹配漂移
    re.lastIndex = 0; if (re.test(name || "")) return true;
    re.lastIndex = 0; if (re.test(e.event_text || "")) return true;
    re.lastIndex = 0; if (re.test(meta.label || "")) return true;
    return false;
  });
}

// 高亮工具：把 text 中命中 re 的部分包成 <mark>，其余为文本节点。
// re 为 null 时不处理（整段文本）。返回 DocumentFragment。
function hlText(text, re) {
  const frag = document.createDocumentFragment();
  const src = String(text == null ? "" : text);
  if (!re || !src) {
    frag.appendChild(document.createTextNode(src));
    return frag;
  }
  re.lastIndex = 0;
  let last = 0, m;
  while ((m = re.exec(src)) !== null) {
    if (m.index > last) frag.appendChild(document.createTextNode(src.slice(last, m.index)));
    const mark = el("mark", "hl", m[0]);
    frag.appendChild(mark);
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++; // 防空匹配死循环
  }
  if (last < src.length) frag.appendChild(document.createTextNode(src.slice(last)));
  return frag;
}

// 事件关联校名：直接取事件自带的 school_name（全站关联键 = 院校名称，不再走 uni_id）
function eventName(e) {
  return e.school_name || "";
}
// 事件关联的高校记录（按规范化名称匹配，含中英文括号校名）
function eventUni(e) {
  return state.nameToUni[normName(eventName(e))] || null;
}
// 跳转/定位用键：主表 name_zh 原样（与 school.js 的 ?id= 读取口径一致）
function eventLinkId(e) {
  const u = eventUni(e);
  return u ? u.name_zh : eventName(e);
}
function eventTier(e) {
  const u = eventUni(e);
  return u ? topTier(u) : null;
}
function eventMonth(e) {
  const m = Number(e.event_month);
  return m >= 1 && m <= 12 ? m : 0;
}

/* ============================ 顶部元信息 ============================ */
function renderMeta() {
  const wrap = document.getElementById("wall-meta");
  wrap.textContent = "";
  const total = state.events.length;
  const majors = state.events.filter((e) => MAJOR_TYPES.includes(e.event_type)).length;
  const withEvent = new Set(state.events.map((e) => e.school_name).filter(Boolean)).size;
  const yrs = state.events
    .map((e) => Number(e.event_year))
    .filter((y) => y > 0);
  const ymin = Math.min.apply(null, yrs);
  const ymax = Math.max.apply(null, yrs);
  const items = [
    { value: String(total), label: "事件总数（全部）" },
    { value: String(majors), label: "重大节点" },
    { value: String(withEvent), label: "覆盖高校（有事件）" },
    { value: `${ymin}–${ymax}`, label: "年份跨度" },
  ];
  for (const it of items) {
    const box = el("div", "wm-item");
    box.appendChild(el("div", "wm-value", it.value));
    box.appendChild(el("div", "wm-label", it.label));
    wrap.appendChild(box);
  }
}

/* ============================ 类型筛选 chips ============================ */
function typeCounts() {
  const c = {};
  for (const e of state.events) c[e.event_type] = (c[e.event_type] || 0) + 1;
  return c;
}
function renderTypeChips() {
  const wrap = document.getElementById("type-chips");
  const counts = typeCounts();
  const order = [
    ...MAJOR_TYPES,
    ...Object.keys(EVENT_TYPE).filter((k) => !MAJOR_TYPES.includes(k)),
  ];
  wrap.textContent = "";
  // 「全部」快捷按钮
  const allBtn = el("button", "chip" + (state.activeTypes.size === order.length ? " on" : ""));
  allBtn.type = "button";
  allBtn.appendChild(document.createTextNode("全部类型"));
  allBtn.addEventListener("click", () => {
    state.activeTypes = new Set(order);
    renderTypeChips();
    renderWall();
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
      renderWall();
    });
    wrap.appendChild(chip);
  }
}

/* ============================ 类型图例 ============================ */
function renderLegend() {
  const wrap = document.getElementById("wall-legend");
  wrap.textContent = "";
  wrap.appendChild(el("span", "wall-legend-title", "类型图例"));
  const order = Object.keys(EVENT_TYPE);
  for (const t of order) {
    const meta = EVENT_TYPE[t];
    const item = el("span", "wl-item");
    const dot = el("i");
    dot.style.background = meta.color;
    item.appendChild(dot);
    item.appendChild(document.createTextNode(meta.label));
    wrap.appendChild(item);
  }
  // 层次图例
  const sep = el("span", "wl-item");
  sep.textContent = "｜ 校名圆点 = 院校层次：";
  wrap.appendChild(sep);
  const tierOrder = ["C9", "985", "211", "DFC", "OTHER"];
  for (const t of tierOrder) {
    const item = el("span", "wl-item");
    const dot = el("i");
    dot.style.background = TIER_COLOR[t];
    item.appendChild(dot);
    item.appendChild(document.createTextNode(TIER_LABEL[t]));
    wrap.appendChild(item);
  }
}

/* ============================ 主体：按年代横排 ============================ */
function renderWall() {
  const grid = document.getElementById("wall-grid");
  const list = filteredEvents();
  grid.textContent = "";

  // 分年代
  const byEra = ERAS.map((era) => ({ era, items: [] }));
  for (const e of list) {
    const y = Number(e.event_year);
    for (const grp of byEra) {
      if (grp.era.test(y)) {
        grp.items.push(e);
        break;
      }
    }
  }
  // 年代内排序：年份 → 月份 → 类型序
  const typeRank = (t) => {
    const i = MAJOR_TYPES.indexOf(t);
    return i < 0 ? 99 : i;
  };
  for (const grp of byEra) {
    grp.items.sort((a, b) => {
      const ya = Number(a.event_year), yb = Number(b.event_year);
      if (ya !== yb) return ya - yb;
      const ma = eventMonth(a), mb = eventMonth(b);
      if (ma !== mb) return ma - mb;
      return typeRank(a.event_type) - typeRank(b.event_type);
    });
  }

  // 空态
  if (list.length === 0) {
    const empty = el("div", "era-empty");
    empty.style.flex = "1 1 100%";
    empty.textContent = "没有匹配的事件，调整筛选条件试试。";
    grid.appendChild(empty);
    return;
  }

  // 每列渲染
  for (const grp of byEra) {
    const col = el("div", "era-col");
    const head = el("div", "era-head");
    head.appendChild(el("div", "era-range", grp.era.range));
    head.appendChild(el("div", "era-sub", grp.era.sub));
    const cnt = el("span", "era-count");
    cnt.appendChild(el("b", "", String(grp.items.length)));
    cnt.appendChild(document.createTextNode(" 条事件"));
    head.appendChild(cnt);
    col.appendChild(head);

    const body = el("div", "era-body");
    const expanded = state.expanded[grp.era.id];
    const shown = expanded ? grp.items : grp.items.slice(0, COL_LIMIT);
    if (shown.length === 0) {
      body.appendChild(el("div", "era-empty", "该年代暂无记录"));
    }
    for (const e of shown) body.appendChild(buildEventCard(e));
    col.appendChild(body);

    if (!expanded && grp.items.length > COL_LIMIT) {
      const more = el("button", "era-more", `展开全部 ${grp.items.length} 条（已显 ${COL_LIMIT}）`);
      more.type = "button";
      more.addEventListener("click", () => {
        state.expanded[grp.era.id] = true;
        renderWall();
      });
      col.appendChild(more);
    } else if (expanded && grp.items.length > COL_LIMIT) {
      const less = el("button", "era-more", "收起（只看前 30 条）");
      less.type = "button";
      less.addEventListener("click", () => {
        state.expanded[grp.era.id] = false;
        renderWall();
      });
      col.appendChild(less);
    }
    grid.appendChild(col);
  }
}

/* ============================ 事件卡 ============================ */
function buildEventCard(e) {
  const meta = EVENT_TYPE[e.event_type] || { label: e.event_type, color: "#7d8895" };
  const card = el("div", "ev-card");
  card.style.setProperty("--ev-color", meta.color);
  const tier = eventTier(e);

  const top = el("div", "ev-top");
  // 年份（有月份则加 .MM 小标）
  const yr = el("span", "ev-year", String(e.event_year));
  const m = eventMonth(e);
  if (m) yr.textContent = `${e.event_year}.${String(m).padStart(2, "0")}`;
  top.appendChild(yr);
  // 类型标签（认定显示子类）
  const tagLabel = meta.label;
  top.appendChild(el("span", "ev-tag", tagLabel));
  // 校名（带层次圆点，可点击跳转该校校史；关联键 = 院校名称）
  const nm = el("span", "ev-name");
  if (tier) {
    const dot = el("i");
    dot.style.background = TIER_COLOR[tier];
    nm.appendChild(dot);
  }
  const schoolName = eventName(e);
  if (schoolName) {
    const a = el("a", "ev-name-link");
    a.href = "school.html?id=" + encodeURIComponent(eventLinkId(e));
    a.title = "查看" + schoolName + "校史";
    a.appendChild(hlText(schoolName, state.hlRe)); // 关键词高亮
    nm.appendChild(a);
  } else {
    nm.appendChild(document.createTextNode("未知院校"));
  }
  top.appendChild(nm);
  card.appendChild(top);

  const txt = el("div", "ev-text");
  txt.appendChild(hlText(e.event_text || "", state.hlRe)); // 关键词高亮
  card.appendChild(txt);
  return card;
}

/* ============================ 交互绑定 ============================ */
document.getElementById("view-chips").addEventListener("click", (e) => {
  const btn = e.target.closest(".chip");
  if (!btn) return;
  const view = btn.dataset.view;
  state.view = view;
  state.activeTypes = new Set(view === "major" ? MAJOR_TYPES : Object.keys(EVENT_TYPE));
  state.expanded = {};
  for (const c of document.querySelectorAll("#view-chips .chip")) c.classList.toggle("on", c === btn);
  renderTypeChips();
  renderWall();
});
document.getElementById("wall-search").addEventListener("input", (e) => {
  state.query = e.target.value;
  state.searchRe = buildSearchRegex(state.query.trim());
  state.hlRe = buildHighlightRegex(state.query.trim());
  renderWall();
});

boot();
