/* 中国高校发展史 · 概览首页（纯静态 · 零依赖）
 * 手写墨卡托投影 + SVG 路径生成，不使用 d3 / React / 任何构建链。
 * 数据源：./data/universities.json、./data/provinces.json；总览数字已内联于 index.html
 * （由 scripts/build_site_data.py 生成，底图 GCJ-02，仅作投影展示）
 */
"use strict";

/* 数据请求版本参数：随 <title> 的 Ver:X.Y.Z 自动更新，避免浏览器/CDN 缓存旧 JSON */
const DATA_CACHE = "?v=" + ((document.title.match(/Ver:([\d.]+)$/) || [])[1] || "0");

/* ============================ 数据层（口径与 data.ts 一致） ============================ */
const ZOOM_MIN = 1;
const ZOOM_MAX = 8;
const ZOOM_STEP = 1.3;
const TIER_ORDER = ["C9", "985", "211", "DFC", "OTHER"];
const TIER_LABEL = {
  C9: "C9 联盟",
  "985": "985",
  "211": "211",
  DFC: "双一流（非 211）",
  OTHER: "其他",
};
const TIER_COLOR = {
  C9: "#a02121",
  "985": "#d2762a",
  "211": "#2b6ca3",
  DFC: "#1f8a70",
  OTHER: "#7d8895",
};
// 层次口径：双一流 147 校按 C9 ⊂ 985 ⊂ 211 ⊂ 双一流 互斥分桶；
// 省重点扩展院校（非双一流）归入 OTHER，官方层次字段与统计均随主表动态更新。
function topTier(u) {
  if (u.level_c9) return "C9";
  if (u.level_985) return "985";
  if (u.level_211) return "211";
  if (u.level_dfc) return "DFC";
  return "OTHER";
}
function isMilitary(u) {
  return String(u.uni_id).startsWith("MIL:");
}
function metricValue(u, key) {
  const v = u.agg[key];
  return typeof v === "number" ? v : 0;
}
const METRICS = [
  { key: "esi_total_count", label: "ESI 学科总数" },
  { key: "esi_top1_count", label: "ESI 前 1% 学科" },
  { key: "dfc_count_all", label: "双一流建设学科数" },
  { key: "subject_rank_count", label: "学科评估入选数" },
];
function metricLabel(key) {
  const m = METRICS.find((x) => x.key === key);
  return m ? m.label : "";
}
function fmt(n) {
  return n === null || n === undefined ? "—" : String(n);
}
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}
const SVG_NS = "http://www.w3.org/2000/svg";
function svgEl(tag, cls) {
  const n = document.createElementNS(SVG_NS, tag);
  if (cls) n.setAttribute("class", cls);
  return n;
}

/* ============================ 地理投影（手写，按中国经纬度包围盒居中缩放） ============================ */
// 墨卡托：x = tx + s*λr；y = ty - s*yr，其中
//   λr = lng*π/180；yr = ln(tan(π/4 + lat*π/360))
// 与 d3.geoMercator 默认（scale=152.9479，translate=[480,250]）完全同构。
// 直接按地理包围盒精确适配画布，不依赖 fitExtent（其会纳入球体包围盒导致失败）。

function mercY(lat) {
  return Math.log(Math.tan(Math.PI / 4 + ((lat * Math.PI) / 180) / 2));
}

// 以「画布高度」为约束求缩放系数，再按内容真实宽度返回应设置的 viewBox 宽度。
// 墨卡托下中国南北跨度（3.8°~53.6°）投影后高度 > 东西跨度，故以高度为准、宽度自适应。
function fitMercator(provinces, height, padding) {
  padding = padding == null ? 10 : padding;
  // 1) 地理包围盒（GCJ-02 经纬度）
  let g0x = Infinity, g0y = Infinity, g1x = -Infinity, g1y = -Infinity;
  for (const p of provinces) {
    for (const ring of p.rings || []) {
      for (const pt of ring) {
        if (!pt) continue;
        const lng = pt[0], lat = pt[1];
        if (lng < g0x) g0x = lng;
        if (lng > g1x) g1x = lng;
        if (lat < g0y) g0y = lat;
        if (lat > g1y) g1y = lat;
      }
    }
  }
  // 2) 缩放系数：x 方向 λ 线性，y 方向 yr 随纬度增大（墨卡托 y 跨度大于 x，按高度定）
  const vh = height - 2 * padding;
  const spanX = ((g1x - g0x) * Math.PI) / 180;          // λ 跨度（弧度）
  const spanY = mercY(g1y) - mercY(g0y);                // yr 跨度（北最大）
  const s = vh / spanY;
  // 3) 包围盒中心映射到画布中心
  //    x 方向 λ 线性 → 取经度中点即可
  //    y 方向 mercator 非线性 → 必须取两端 yr 的平均值（取纬度中点会偏移）
  const contentWidth = Math.ceil(2 * padding + s * spanX);
  const lamC = (((g0x + g1x) / 2) * Math.PI) / 180;
  const yrAvg = (mercY(g0y) + mercY(g1y)) / 2;
  const tx = contentWidth / 2 - s * lamC;
  const ty = padding + vh / 2 + s * yrAvg;
  const project = function (lng, lat) {
    return [tx + s * ((lng * Math.PI) / 180), ty - s * mercY(lat)];
  };
  return { project, contentWidth, height };
}

// 省级 rings（GCJ-02 多环）→ 单个 <path d> 字符串（evenodd：岛屿填充、内孔镂空）
function buildProvincePath(proj, rings) {
  const parts = [];
  for (const ring of rings || []) {
    if (!ring || ring.length === 0) continue;
    let s = "";
    for (let i = 0; i < ring.length; i++) {
      const p = proj(ring[i][0], ring[i][1]);
      if (!p || !isFinite(p[0]) || !isFinite(p[1])) continue;
      s += (i === 0 ? "M" : "L") + p[0].toFixed(2) + " " + p[1].toFixed(2);
    }
    if (s) s += "Z";
    parts.push(s);
  }
  return parts.join("");
}

/* ============================ 应用状态 ============================ */
const H = 620; // 地图画布高度（viewBox 高度），宽度按内容自适应
const state = {
  unis: [],
  provinces: [],
  summary: {},
  activeTiers: new Set(TIER_ORDER),
  metricKey: "esi_top1_count",
  query: "",
  selected: null,
  tip: null,
  proj: null,
  // 地图缩放/平移状态（k=缩放倍数，tx/ty=平移量，均作用于 SVG 内 zoom-layer）
  zoom: { k: 1, tx: 0, ty: 0 },
  vb: { w: 1000, h: 620 },
};

/* ============================ 总览卡片 ============================ */
function renderCards() {
  const s = state.summary;
  const num = (k) => (typeof s[k] === "number" ? String(s[k]) : "—");
  // 事件年份跨度（含创办事件与后世事件）与建校年份跨度（founded_min/max）为两个口径：
  // 前者 = events_year_range（全部事件最早~最晚），后者 = 最早建校~最晚建校。
  const er = Array.isArray(s.events_year_range) ? s.events_year_range : ["—", "—"];
  const cards = [
    { label: "高校总数", value: num("total_universities"), sub: "双一流 + 省重点", accent: "#a02121" },
    { label: "C9 联盟", value: num("total_c9"), accent: "#a02121" },
    { label: "985 高校", value: num("total_985"), accent: "#d2762a" },
    { label: "211 高校", value: num("total_211"), accent: "#2b6ca3" },
    { label: "强基计划高校", value: num("total_strong_base"), accent: "#1f8a70" },
    { label: "双一流建设学科", value: num("total_dfc_disciplines"), sub: "首轮+第二轮" },
    { label: "学科评估入选", value: num("total_subject_ranking"), sub: "第四轮+第五轮" },
    { label: "ESI 学科", value: num("total_esi_fields"), sub: `前 1%：${num("total_esi_top1")}` },
    { label: "历史事件", value: num("total_events"), sub: `事件年份跨度 ${er[0]}–${er[1]}` },
    { label: "覆盖省份", value: num("province_count"), sub: `城市 ${num("city_count")} 座` },
    { label: "建校年份跨度", value: `${num("founded_min")}–${num("founded_max")}`, sub: "最早建校–最晚建校" },
  ];
  const wrap = document.getElementById("cards");
  wrap.textContent = "";
  for (const c of cards) {
    const card = el("div", "card");
    const v = el("div", "card-value", c.value);
    v.style.color = c.accent || "#b03a2e";
    card.appendChild(v);
    card.appendChild(el("div", "card-label", c.label));
    if (c.sub) card.appendChild(el("div", "card-sub", c.sub));
    wrap.appendChild(card);
  }
}

/* ============================ 层次筛选 chips ============================ */
function tierCounts() {
  const c = { C9: 0, "985": 0, "211": 0, DFC: 0, OTHER: 0 };
  for (const u of state.unis) c[topTier(u)]++;
  return c;
}
function renderFilters() {
  const wrap = document.getElementById("tier-filters");
  const counts = tierCounts();
  wrap.textContent = "";
  wrap.appendChild(el("span", "filters-label", "层次"));
  for (const t of TIER_ORDER) {
    const chip = el("button", "chip" + (state.activeTiers.has(t) ? " on" : ""));
    chip.type = "button";
    const dot = el("i");
    dot.style.background = TIER_COLOR[t];
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(TIER_LABEL[t] + " "));
    chip.appendChild(el("em", "", String(counts[t])));
    chip.addEventListener("click", () => {
      if (state.activeTiers.has(t)) state.activeTiers.delete(t);
      else state.activeTiers.add(t);
      renderFilters();
      renderMap();
      renderHint();
    });
    wrap.appendChild(chip);
  }
}

/* ============================ 可见集（筛选 + 搜索） ============================ */
function visibleUnis() {
  const q = state.query.trim().toLowerCase();
  return state.unis.filter((u) => {
    if (!state.activeTiers.has(topTier(u))) return false;
    if (!q) return true;
    return (
      u.name_zh.toLowerCase().includes(q) ||
      (u.name_en || "").toLowerCase().includes(q) ||
      String(u.location_city || "").toLowerCase().includes(q) ||
      String(u.location_province_short || "").toLowerCase().includes(q)
    );
  });
}

/* ============================ 地图 ============================ */
/* 省级底图懒加载：首屏不请求 provinces.json，地图进入视口前 300px 或 6s 兜底后再取 */
let provincesStarted = false;
function scheduleProvinces() {
  if (provincesStarted || state.provinces.length) return;
  const wrap = document.querySelector(".map-wrap");
  const loadingEl = document.getElementById("map-loading");
  const start = () => {
    if (provincesStarted) return;
    provincesStarted = true;
    if (loadingEl) loadingEl.hidden = false;
    fetch("./data/provinces.json" + DATA_CACHE)
      .then((r) => {
        if (!r.ok) throw new Error(`provinces.json (${r.status})`);
        return r.json();
      })
      .then((pFile) => {
        state.provinces = pFile.provinces;
        // 投影一次性构建：以高度 H=620 为基准，把画布宽度收窄到刚好包住中国（消除两侧留白）
        const fit = fitMercator(state.provinces, H, 10);
        state.proj = fit.project;
        state.vb = { w: fit.contentWidth, h: fit.height };
        document.getElementById("map").setAttribute("viewBox", `0 0 ${fit.contentWidth} ${fit.height}`);
        applyZoom();
        renderMap();
        if (loadingEl) loadingEl.hidden = true;
      })
      .catch((e) => {
        if (loadingEl) {
          loadingEl.hidden = false;
          loadingEl.textContent = "地图底图加载失败：" + String(e);
        }
      });
  };
  if ("IntersectionObserver" in window && wrap) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) {
        io.disconnect();
        start();
      }
    }, { rootMargin: "300px 0px" });
    io.observe(wrap);
  }
  // 兜底：即使用户一直停留顶部，空闲后仍补齐底图，不影响首屏可交互
  setTimeout(start, 6000);
}

function renderMap() {
  if (!state.proj) return; // 底图未就绪时先跳过，加载完成后统一渲染
  const svg = document.getElementById("map");
  svg.textContent = "";
  const proj = state.proj;

  // 缩放层：包裹省界 + 气泡，缩放/平移作用于该层（SVG viewBox 不变，布局不跳动）
  const zoomLayer = svgEl("g", "zoom-layer");
  zoomLayer.setAttribute(
    "transform",
    `translate(${state.zoom.tx}, ${state.zoom.ty}) scale(${state.zoom.k})`
  );
  svg.appendChild(zoomLayer);

  // 省级底图
  const provLayer = svgEl("g");
  provLayer.setAttribute("class", "province-layer");
  for (const p of state.provinces) {
    const d = buildProvincePath(proj, p.rings);
    if (!d) continue;
    const path = svgEl("path", "province");
    path.setAttribute("d", d);
    provLayer.appendChild(path);
  }
  zoomLayer.appendChild(provLayer);

  // 院校气泡
  const vis = visibleUnis();
  let maxV = 1;
  for (const u of vis) maxV = Math.max(maxV, metricValue(u, state.metricKey));
  const radius = (v) => (maxV <= 0 ? 3 : 3 + Math.sqrt(v / maxV) * 14);
  const uniLayer = svgEl("g");
  uniLayer.setAttribute("class", "uni-layer");
  for (const u of vis) {
    const p = proj(u.lng, u.lat);
    if (!p || !isFinite(p[0]) || !isFinite(p[1])) continue;
    const tier = topTier(u);
    const mil = isMilitary(u);
    const r = mil ? 4.5 : radius(metricValue(u, state.metricKey));
    const isSel = state.selected && state.selected.name_zh === u.name_zh;
    const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    c.setAttribute("cx", p[0]);
    c.setAttribute("cy", p[1]);
    c.setAttribute("r", r);
    c.setAttribute("fill", TIER_COLOR[tier]);
    c.setAttribute("fill-opacity", mil ? "0.75" : "0.85");
    c.setAttribute("stroke", isSel ? "#111" : "#ffffff");
    c.setAttribute("stroke-width", isSel ? "2" : "1");
    if (mil) c.setAttribute("stroke-dasharray", "2 2");
    c.setAttribute("class", "uni-dot");
    c.setAttribute("data-name", u.name_zh);
    c.addEventListener("mousemove", (e) => moveTip(e, u));
    c.addEventListener("mouseenter", (e) => moveTip(e, u));
    c.addEventListener("mouseleave", () => hideTip());
    // 不在气泡上绑 click：地图 pointerdown 会 setPointerCapture，click 的 target 会被重定向到 <svg>，
    // 气泡自身的 click 收不到；选中逻辑统一在 pointerup 里按 pointerdown 命中元素判定
    uniLayer.appendChild(c);
  }
  zoomLayer.appendChild(uniLayer);

  // 图例（仅统计可见集）
  const legend = document.getElementById("legend");
  legend.textContent = "";
  legend.appendChild(el("span", "legend-title", "层次"));
  const lc = { C9: 0, "985": 0, "211": 0, DFC: 0, OTHER: 0 };
  for (const u of vis) lc[topTier(u)]++;
  for (const t of TIER_ORDER) {
    const item = el("span", "legend-item");
    const dot = el("i");
    dot.style.background = TIER_COLOR[t];
    item.appendChild(dot);
    item.appendChild(document.createTextNode(TIER_LABEL[t] + " "));
    item.appendChild(el("em", "", String(lc[t])));
    legend.appendChild(item);
  }
}

function moveTip(e, u) {
  const wrap = document.querySelector(".map-wrap");
  const rect = wrap ? wrap.getBoundingClientRect() : null;
  if (!rect) return;
  showTip(e.clientX - rect.left, e.clientY - rect.top, u);
}
function showTip(x, y, u) {
  const tip = document.getElementById("tip");
  tip.style.left = x + "px";
  tip.style.top = y + "px";
  tip.textContent = "";
  tip.appendChild(el("b", "", u.name_zh));
  tip.appendChild(el("span", "", `${u.location_province_short} · ${u.location_city}`));
  tip.appendChild(el("span", "", TIER_LABEL[topTier(u)]));
  if (!isMilitary(u)) {
    tip.appendChild(el("span", "", `${metricLabel(state.metricKey)}：${metricValue(u, state.metricKey)} 个`));
  } else {
    tip.appendChild(el("span", "tip-warn", "军队院校 · 指标待核"));
  }
  tip.style.display = "block";
  // 自动翻转：贴住容器右/下边缘时朝左上展开，避免浮层被地图边缘遮住
  const wrap = document.querySelector(".map-wrap");
  const off = 14;
  const flipX = !!wrap && x + off + tip.offsetWidth > wrap.clientWidth;
  const flipY = !!wrap && y + off + tip.offsetHeight > wrap.clientHeight;
  tip.style.transform = `translate(${flipX ? -(tip.offsetWidth + off) : off}px, ${
    flipY ? -(tip.offsetHeight + off) : off
  }px)`;
}
function hideTip() {
  const tip = document.getElementById("tip");
  if (tip) tip.style.display = "none";
}

/* ============================ 地图缩放 / 平移 ============================ */
// client 像素 → SVG viewBox 坐标（zoom-layer 的 transform 不参与，故返回 viewBox 系）
function clientToSvg(clientX, clientY) {
  const svg = document.getElementById("map");
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  return [p.x, p.y];
}
function applyZoom() {
  const g = document.querySelector("#map .zoom-layer");
  if (g) {
    g.setAttribute(
      "transform",
      `translate(${state.zoom.tx}, ${state.zoom.ty}) scale(${state.zoom.k})`
    );
  }
  const zi = document.getElementById("zoom-in");
  const zo = document.getElementById("zoom-out");
  const zs = document.getElementById("zoom-scale");
  if (zi) zi.disabled = state.zoom.k >= ZOOM_MAX - 1e-6;
  if (zo) zo.disabled = state.zoom.k <= ZOOM_MIN + 1e-6;
  if (zs) zs.textContent = Math.round(state.zoom.k * 100) + "%";
}
// 围绕 viewBox 点 (cx,cy) 缩放 factor 倍，保持该点位置不动
function zoomAt(cx, cy, factor) {
  const z = state.zoom;
  const newK = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z.k * factor));
  if (newK === z.k) {
    applyZoom();
    return;
  }
  const x = (cx - z.tx) / z.k;
  const y = (cy - z.ty) / z.k;
  z.tx = cx - newK * x;
  z.ty = cy - newK * y;
  z.k = newK;
  applyZoom();
}
function resetZoom() {
  state.zoom.k = 1;
  state.zoom.tx = 0;
  state.zoom.ty = 0;
  applyZoom();
}

/* ============================ 详情卡 ============================ */
function selectUni(u) {
  state.selected = u;
  renderDetail();
  renderMap();
}
function renderDetail() {
  const aside = document.getElementById("detail");
  aside.textContent = "";
  const u = state.selected;
  if (!u) {
    const empty = el("div", "detail-empty");
    const hint = el("div", "dc-hint");
    hint.appendChild(el("span", "dc-hint-mark", "◎"));
    hint.appendChild(el("p", "", "点击地图上的气泡查看院校详情"));
    hint.appendChild(el("p", "dc-sub", "气泡颜色 = 院校层次，气泡大小 = 所选指标规模；虚线环为军队院校（指标待核）"));
    empty.appendChild(hint);
    aside.appendChild(empty);
    return;
  }
  const military = isMilitary(u);
  const tier = topTier(u);

  const head = el("header", "dc-head");
  head.appendChild(el("h2", "", u.name_zh));
  if (u.name_en) head.appendChild(el("span", "dc-en", u.name_en));
  const tierRow = el("div", "dc-tier-row");
  const badge = el("span", "dc-tier", TIER_LABEL[tier]);
  badge.style.background = TIER_COLOR[tier];
  tierRow.appendChild(badge);
  if (military) tierRow.appendChild(el("span", "dc-warn", "军队院校"));
  head.appendChild(tierRow);
  // 院校标签（借鉴高校地图分类与称号，已由层次徽章体现的 985/211/双一流/C9 不重复展示）
  const extraTags = (u.map_tags || []).filter((t) => !["985", "211", "双一流", "C9"].includes(t));
  if (extraTags.length) {
    const tagRow = el("div", "dc-tags");
    for (const t of extraTags) tagRow.appendChild(el("span", "dc-tag", t));
    head.appendChild(tagRow);
  }
  aside.appendChild(head);

  const rows = [
    ["所在省份", u.location_province],
    ["所在城市", u.location_city],
    ["办学类型", u.type_zh],
    ["举办者", u.nature],
    ["建校年份", u.founded_year ? String(u.founded_year) : "—"],
    ["历史前身", u.founded_origin || "—"],
    ["双一流批次", u.dfc_round || "—"],
    ["强基计划", u.level_strong_base ? "入选" : "未入选"],
  ];
  const blk1 = el("section", "dc-block");
  blk1.appendChild(el("h3", "", "基本信息"));
  const dl1 = el("dl", "dc-list");
  for (const [k, v] of rows) {
    const row = el("div", "dc-row");
    row.appendChild(el("dt", "", k));
    row.appendChild(el("dd", "", v));
    dl1.appendChild(row);
  }
  blk1.appendChild(dl1);
  aside.appendChild(blk1);

  const blk2 = el("section", "dc-block");
  blk2.appendChild(el("h3", "", "学科与科研"));
  if (military) {
    blk2.appendChild(el("p", "dc-note", u.agg_note || "该院校指标暂未精确归属。"));
  } else {
    const mrows = [
      ["双一流建设学科", fmt(u.agg.dfc_count_all)],
      ["ESI 学科总数", fmt(u.agg.esi_total_count)],
      [
        "ESI 前 1% 学科",
        u.agg.esi_top1_unknown ? `${fmt(u.agg.esi_top1_count)}（口径待核）` : fmt(u.agg.esi_top1_count),
      ],
      ["学科评估入选", fmt(u.agg.subject_rank_count)],
      ["学科评估最优档", u.agg.subject_grade_max || "—"],
    ];
    const dl2 = el("dl", "dc-list");
    for (const [k, v] of mrows) {
      const row = el("div", "dc-row");
      row.appendChild(el("dt", "", k));
      row.appendChild(el("dd", "", v));
      dl2.appendChild(row);
    }
    blk2.appendChild(dl2);
  }
  aside.appendChild(blk2);

  // 校史入口（?id= 传院校名称定位该校，纯静态无构建）
  const hist = el("a", "dc-history", "查看校史时间轴 →");
  hist.href = "school.html?id=" + encodeURIComponent(u.name_zh);
  hist.title = "打开" + u.name_zh + "的完整校史时间轴";
  aside.appendChild(hist);

  const foot = el("footer", "dc-foot", "标识码：" + (military ? "无（军队院校）" : u.uni_id));
  aside.appendChild(foot);
}

/* ============================ 提示行 ============================ */
function renderHint() {
  const hint = document.getElementById("count-hint");
  if (hint) hint.textContent = `当前展示 ${visibleUnis().length} / ${state.unis.length} 所`;
}

/* ============================ 启动 ============================ */
async function boot() {
  const loadbar = document.getElementById("loadbar");
  const errorbar = document.getElementById("errorbar");
  loadbar.hidden = false;
  try {
    // 首屏只等 universities.json（14KB gz）；summary 内联、provinces 延后加载
    const uFile = await fetch("./data/universities.json" + DATA_CACHE).then((r) => {
      if (!r.ok) throw new Error(`universities.json (${r.status})`);
      return r.json();
    });
    let s = null;
    try {
      const inline = document.getElementById("summary-data");
      if (inline) s = JSON.parse(inline.textContent);
    } catch (err) {
      s = null;
    }
    if (!s) {
      s = await fetch("./data/summary.json" + DATA_CACHE).then((r) => {
        if (!r.ok) throw new Error(`summary.json (${r.status})`);
        return r.json();
      });
    }
    state.unis = uFile.universities;
    state.summary = s;
    loadbar.hidden = true;

    const map = document.getElementById("map");

    // 预建悬浮提示元素
    const wrap = document.querySelector(".map-wrap");
    const tip = el("div", "map-tip");
    tip.id = "tip";
    tip.style.display = "none";
    wrap.appendChild(tip);
    wrap.addEventListener("mouseleave", hideTip);
    map.addEventListener("click", () => {
      state.selected = null;
      renderDetail();
      renderMap();
    });

    // 滚轮缩放（围绕鼠标点）
    map.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const [cx, cy] = clientToSvg(e.clientX, e.clientY);
        zoomAt(cx, cy, e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
      },
      { passive: false }
    );

    // 拖拽平移（位移 >4px 判定为拖拽，抑制随后的 click，避免误选中/误清除）
    // Pointer Events 统一鼠标与触屏（CSS .china-map{touch-action:none} 已交 JS 处理手势）
    let dragging = false;
    let moved = false;
    let dragStart = null;
    let lastPt = null;
    let suppressClick = false;
    let downAt = null;   // pointerdown 起点 {x,y,t}（触屏双击复位检测）
    let downDot = null;  // pointerdown 命中的院校气泡（pointer capture 会让 click 丢失 target，故在 pointerup 判定）
    let lastTapAt = 0;
    map.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      dragging = true;
      moved = false;
      dragStart = [e.clientX, e.clientY];
      downAt = { x: e.clientX, y: e.clientY, t: Date.now() };
      downDot = e.target && e.target.closest ? e.target.closest(".uni-dot") : null;
      lastPt = clientToSvg(e.clientX, e.clientY);
      map.classList.add("dragging");
      try { map.setPointerCapture(e.pointerId); } catch (err) {}
    });
    map.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const pt = clientToSvg(e.clientX, e.clientY);
      const dx = pt[0] - lastPt[0];
      const dy = pt[1] - lastPt[1];
      if (Math.abs(e.clientX - dragStart[0]) + Math.abs(e.clientY - dragStart[1]) > 4) moved = true;
      state.zoom.tx += dx;
      state.zoom.ty += dy;
      lastPt = pt;
      applyZoom();
    });
    function endMapPointer(e) {
      if (!dragging) return;
      dragging = false;
      map.classList.remove("dragging");
      // 点中院校气泡（未拖动）→ 选中该院校。click 的 target 会被 pointer capture 重定向到 <svg>，
      // 因此在 pointerup 里用 pointerdown 记录的命中气泡判定，并抑制随后的 svg click（否则会清空选中）
      if (!moved && downDot) {
        const name = downDot.getAttribute("data-name");
        const u = state.unis.find((x) => x.name_zh === name);
        downDot = null;
        downAt = null;
        if (u) {
          selectUni(u);
          suppressClick = true;
          setTimeout(() => {
            suppressClick = false;
          }, 0);
          lastTapAt = 0;
          return;
        }
      }
      // 触屏双击复位（两次轻点间隔 < 320ms 且未拖动）
      if (!moved && downAt && e.pointerType === "touch") {
        const dt = Date.now() - downAt.t;
        const distPx = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
        if (dt < 500 && distPx < 8) {
          if (Date.now() - lastTapAt < 320) {
            resetZoom();
            lastTapAt = 0;
          } else {
            lastTapAt = Date.now();
          }
        }
      }
      downAt = null;
      downDot = null;
      if (moved) {
        suppressClick = true;
        setTimeout(() => {
          suppressClick = false;
        }, 0);
      }
    }
    map.addEventListener("pointerup", endMapPointer);
    map.addEventListener("pointercancel", () => {
      dragging = false;
      map.classList.remove("dragging");
      downAt = null;
      downDot = null;
    });
    document.addEventListener(
      "click",
      (e) => {
        if (suppressClick) {
          e.stopPropagation();
          e.preventDefault();
          suppressClick = false;
        }
      },
      true
    );

    // 双击重置视图（触屏的双击已在上面的轻点逻辑中处理，避免合成 dblclick 干扰 tap 选中）
    map.addEventListener("dblclick", (e) => {
      if (!window.matchMedia("(hover: hover)").matches) return;
      e.preventDefault();
      resetZoom();
    });

    // 缩放控件按钮（围绕地图中心缩放）
    document.getElementById("zoom-in").addEventListener("click", () => {
      zoomAt(state.vb.w / 2, state.vb.h / 2, ZOOM_STEP);
    });
    document.getElementById("zoom-out").addEventListener("click", () => {
      zoomAt(state.vb.w / 2, state.vb.h / 2, 1 / ZOOM_STEP);
    });
    document.getElementById("zoom-reset").addEventListener("click", resetZoom);
    applyZoom();

    // 默认随机选中一所高校：避免详情面板首屏为空占位，也让选中气泡有明确视觉锚点
    if (!state.selected && state.unis.length) {
      state.selected = state.unis[Math.floor(Math.random() * state.unis.length)];
    }

    renderCards();
    renderFilters();
    renderDetail();
    renderHint();
    // 省级底图（1.07MB / 380KB gz）按需加载：地图接近视口时再请求，不占用首屏连接
    scheduleProvinces();
  } catch (e) {
    loadbar.hidden = true;
    errorbar.hidden = false;
    errorbar.textContent = "";
    errorbar.appendChild(el("span", "", "数据加载失败："));
    errorbar.appendChild(el("code", "", String(e)));
  }
}

/* 交互绑定 */
document.getElementById("search").addEventListener("input", (e) => {
  state.query = e.target.value;
  renderMap();
  renderHint();
});
document.getElementById("metric-select").addEventListener("change", (e) => {
  state.metricKey = e.target.value;
  renderMap();
});

boot();