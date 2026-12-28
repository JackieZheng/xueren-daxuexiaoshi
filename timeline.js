/* 中国高校发展史 · 校史事件横向时间轴（纯静态 · 零依赖）
 * 加载 ./data/events.json，把全部校史事件以小圆气泡散布在时间轴两侧：
 *   - 年份 → x 采用分段线性映射：压缩远古段、展开近现代段（权重按事件密度分配）
 *   - 同年份多个事件沿 x 散开成「时间段」：段宽随该年事件数自适应（事件越密、段越长），
 *     避免同一时间点的事件堆成一列，让气泡分布更分散
 *   - 气泡纵向伪随机散布（hash(event_id)），相对「河流曲线 / 直线」基线上下分布
 *   - 加载后自动无限循环滚动（requestAnimationFrame + 双副本无缝衔接）
 *   - 悬停暂停滚动并显示事件内容，离开继续滚动；支持「河流 / 直线」形态切换
 */
"use strict";
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const DATA_CACHE = "?v=" + ((document.title.match(/Ver:([\d.]+)$/) || [])[1] || "0");

  /* ---------- 布局常量 ---------- */
  const CONTENT_W = 10500;     // 单个循环副本内容宽度（px）：时间轴按「每年一个单元」铺展，需 ≥ 视口宽
  const VIEW_H = 200;          // 时间轴高度（px）
  const RIVER_AMP = 30;        // 河流曲线振幅（px）
  const RIVER_WAVELEN = 520;   // 河流曲线波长（px）
  const SCATTER_AMP = 46;      // 气泡纵向散布幅度（±px）
  const YEAR_SPACING = 5;      // 同年份事件散开成「时间段」时，相邻事件的水平间距（px）
  const MAX_YEAR_SPAN = 220;   // 单年时间段最大宽度（px），防止极端密集年份过度拉宽
  const X_JITTER = 2;          // 气泡横向微抖动（±px），避免完全共线
  const SPEED_PX_PER_SEC = 105; // 自动滚动速度（px/s）：随 CONTENT_W 等比放大，保持年度流过速度不变
  const AXIS_STEP = 8;         // 河流曲线采样步长（px）
  const ZOOM_MIN = 0.1;        // 缩放下限（10%）
  const ZOOM_MAX = 5.0;        // 缩放上限（500%）
  const ZOOM_STEP = 1.2;       // 每次缩放系数（按钮 / 滚轮）
  const BASE_SCALE = 2.0;      // 基础渲染倍率：100% 即原「200%」尺寸（气泡更大更清晰）
  const VIEW_H_FIXED = 320;    // 视口容器固定高度（px），缩放时不缩放容器、内容垂直居中
  const SEAM_PAD = 26;         // 循环接缝留白（content px）：首/末年份的气泡与刻度向内收，避免接缝处互相重叠

  /* ---------- 年份分段线性映射 ----------
   * 1796 条事件年份分布严重偏斜（1900 前仅 15 条 / 1900-49 355 / 1950-99 867 / 2000-25 559）。
   * 按事件密度给每段分配水平宽度占比，段内按年份线性插值，使气泡密度整体均匀。
   * CONTENT_W 已按「每年一个单元」等比放大 2.5 倍，近期各段均可容纳逐年刻度。
   */
  // 分段年代接缝（设计口径，固定）：清末 / 民国末 / 建国后三段切换点。
  // 外边界（首段 from / 末段 to）与刻度范围由事件数据派生（见 applyYearRange），
  // 避免写死年份与真实事件范围漂移。
  const SEAM_YEARS = [1899, 1949, 1999];
  let SEGS = [
    { from: 976,  to: SEAM_YEARS[0], weight: 0.08 },
    { from: SEAM_YEARS[0] + 1, to: SEAM_YEARS[1], weight: 0.24 },
    { from: SEAM_YEARS[1] + 1, to: SEAM_YEARS[2], weight: 0.34 },
    { from: SEAM_YEARS[2] + 1, to: 2025, weight: 0.34 },
  ];
  // 刻度候选范围：粗刻度（50 年步长）+ 细刻度（逐年），终点同样由数据派生
  const TICK = { coarseFrom: 1000, fineFrom: 1800, fineTo: 2025 };
  const SEG_START = [];
  (function () {
    let acc = 0;
    for (const s of SEGS) {
      SEG_START.push(acc);
      acc += s.weight;
    }
  })();

  function yearToX(year) {
    let y = Number(year) || 0;
    for (let i = 0; i < SEGS.length; i++) {
      const s = SEGS[i];
      if (y <= s.to) {
        const f = (y - s.from) / Math.max(1, s.to - s.from);
        const clamped = Math.max(0, Math.min(1, f));
        return (SEG_START[i] + clamped * s.weight) * CONTENT_W;
      }
    }
    return CONTENT_W; // 越界（超过末段 to，由数据派生）钳到末端
  }

  /* ---------- 刻度 x：循环接缝留白 ----------
   * 首/末刻度（1000 / 2025）本身贴近内容边缘，若留在原位，循环副本的首尾刻度
   * 会在接缝处重叠。这里把刻度 x 向内收进 [SEAM_PAD, CONTENT_W-SEAM_PAD]。
   */
  function tickX(year) {
    return Math.max(SEAM_PAD, Math.min(CONTENT_W - SEAM_PAD, yearToX(year)));
  }

  /* 分段边界与刻度范围由事件数据派生：外边界 = 事件最早/最晚年，内边界 = SEAM_YEARS。
   * 在 init() 载入 events.json 后、rebuildContent() 之前调用（首段 from / 末段 to / 刻度终点）。 */
  function applyYearRange(events) {
    const yrs = events.map((e) => Number(e.event_year)).filter((y) => y > 0);
    if (!yrs.length) return;
    const ymin = Math.min.apply(null, yrs);
    const ymax = Math.max.apply(null, yrs);
    SEGS[0].from = ymin;
    SEGS[SEGS.length - 1].to = ymax;
    TICK.coarseFrom = Math.ceil(ymin / 50) * 50;
    TICK.fineTo = ymax;
  }

  /* ---------- 布局：同一年份散开成「时间段」 ----------
   * 把同年份的多个事件沿 x 轴均匀散开：段宽 = min(MAX_YEAR_SPAN, (n-1)*YEAR_SPACING)，
   * 事件越密集、时间段越长（密度自定）。每个事件最终落点 = 基准 x(年份) ± 段内偏移，
   * 再叠加纵向散布，避免同一年份事件堆成一列。
   * 返回 [{ ev, x, y }]，按事件顺序排列。
   */
  function layoutEvents(events, mode) {
    const byYear = new Map();
    const yearOrder = [];
    for (const ev of events) {
      const y = Number(ev.event_year) || 0;
      if (!byYear.has(y)) {
        byYear.set(y, []);
        yearOrder.push(y);
      }
      byYear.get(y).push(ev);
    }
    const laid = [];
    for (const y of yearOrder) {
      const arr = byYear.get(y);
      const n = arr.length;
      const span = Math.min(MAX_YEAR_SPAN, Math.max(0, n - 1) * YEAR_SPACING);
      const baseX = yearToX(y);
      // 整组向内钳制在 [SEAM_PAD, CONTENT_W-SEAM_PAD]：避免边界年份（976 / 2025）
      // 贴到内容边缘，否则循环副本会在接缝处首尾重叠
      const g0 = baseX - span / 2;
      let shift = 0;
      if (g0 < SEAM_PAD) shift = SEAM_PAD - g0;
      else if (g0 + span > CONTENT_W - SEAM_PAD) shift = CONTENT_W - SEAM_PAD - (g0 + span);
      for (let i = 0; i < n; i++) {
        const ev = arr[i];
        const fx = n === 1 ? 0 : (i / (n - 1) - 0.5) * span; // [-span/2, +span/2]
        const x = baseX + fx + shift;
        const scat = (hashStr(ev.event_id + "y") * 2 - 1) * SCATTER_AMP;
        laid.push({ ev: ev, x: x, y: baselineY(x, mode) + scat });
      }
    }
    return laid;
  }

  /* ---------- 确定性 hash → [0,1]（用于散布，保证每次加载布局一致） ---------- */
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  /* ---------- 基线（河流曲线 / 直线） ---------- */
  function baselineY(x, mode) {
    if (mode === "line") return VIEW_H / 2;
    return VIEW_H / 2 + RIVER_AMP * Math.sin((2 * Math.PI * x) / RIVER_WAVELEN);
  }

  function axisPath(mode) {
    if (mode === "line") {
      return "M0 " + VIEW_H / 2 + " L" + CONTENT_W + " " + VIEW_H / 2;
    }
    let d = "";
    for (let x = 0; x <= CONTENT_W; x += AXIS_STEP) {
      const y = baselineY(x, mode);
      d += (x === 0 ? "M" : "L") + x.toFixed(1) + " " + y.toFixed(1);
    }
    return d;
  }

  /* ---------- 年份刻度（按最小像素间距自适应） ----------
   * 刻度以「每年一个单元」为基本单位：1800 年起逐年生成候选刻度；远古段（1000-1799）
   * 保留 50 年步长。再按内容像素间距 MIN_GAP 过滤：压缩的远古段自动跳过年份，
   * 避免 1800-1860 这类标签重叠。
   */
  function ticks() {
    const candidates = [];
    for (let y = TICK.coarseFrom; y <= TICK.fineFrom - 1; y += 50) candidates.push(y);
    for (let y = TICK.fineFrom; y <= TICK.fineTo; y += 1) candidates.push(y);
    const MIN_GAP = 36; // content px（100% 渲染 ≈ 72px 屏宽）
    const out = [];
    let lastX = -Infinity;
    for (const y of candidates) {
      const x = tickX(y);
      if (x - lastX >= MIN_GAP) {
        out.push(y);
        lastX = x;
      } else if (y % 50 === 0 && out.length && out[out.length - 1] % 50 !== 0) {
        // 里程碑年替换：分段边界年（1899/1949/1999）与下段首年（1900/1950/2000）在
        // yearToX 中映射到同一 x，会被 MIN_GAP 过滤。逢整五十年的边界年应保留，
        // 用里程碑年替换同 x 的前一刻度，不改变任何事件气泡位置。
        out[out.length - 1] = y;
        lastX = x;
      }
    }
    return out;
  }

  /* ---------- 事件类型配色与图例（全站统一口径） ----------
   * 颜色口径（全站统一）：每个事件类型各自一色，与 events.js / school.js 的
   * EVENT_TYPE 完全同源——同一事件类型在「概览时间轴图例 / 大事记墙 / 校史时间轴」
   * 一律同色。上一版大事记墙配色（用户定版）：
   *   创办·复办 #1f8a70 · 更名·迁址 #2b6ca3 · 合并·并入 #7b5ea7 ·
   *   拆分·新校区 #3b8ea5 · 停办·学科评估 #a02121 · 认定 #d2762a ·
   *   院系并入·院系迁出·其他 #7d8895
   * 改动配色请同步 events.js / school.js，勿只改一处。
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
  const TYPE_ORDER = Object.keys(EVENT_TYPE); // 图例顺序 = 定义顺序
  let activeTypes = new Set(TYPE_ORDER);      // 筛选状态：当前显示的事件类型集合（默认全部，支持多选）

  /* ---------- 构建单个循环副本的 SVG ---------- */
  function buildContentSvg(mode, laid) {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "tl-svg");
    svg.setAttribute("viewBox", "0 0 " + CONTENT_W + " " + VIEW_H);
    svg.setAttribute("width", CONTENT_W);
    svg.setAttribute("height", VIEW_H);
    svg.setAttribute("aria-hidden", "true");

    const axis = document.createElementNS(NS, "path");
    axis.setAttribute("class", "tl-axis");
    axis.setAttribute("d", axisPath(mode));
    svg.appendChild(axis);

    for (const y of ticks()) {
      const x = tickX(y);
      const b = baselineY(x, mode);
      const tm = document.createElementNS(NS, "line");
      tm.setAttribute("class", "tl-tick");
      tm.setAttribute("x1", x);
      tm.setAttribute("x2", x);
      tm.setAttribute("y1", b - 7);
      tm.setAttribute("y2", b + 7);
      svg.appendChild(tm);
      const tx = document.createElementNS(NS, "text");
      tx.setAttribute("class", "tl-tick-label");
      tx.setAttribute("x", x);
      tx.setAttribute("y", b - 12);
      tx.setAttribute("text-anchor", "middle");
      tx.textContent = y;
      svg.appendChild(tx);
    }

    for (let i = 0; i < laid.length; i++) {
      const item = laid[i];
      const ev = item.ev;
      if (!activeTypes.has(ev.event_type)) continue; // 筛选：跳过未选中类型
      const x = item.x + (hashStr(ev.event_id + "x") * 2 - 1) * X_JITTER;
      const y = item.y;
      const meta = EVENT_TYPE[ev.event_type] || { color: "#7d8895" };
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("class", "tl-bubble");
      c.setAttribute("cx", x.toFixed(1));
      c.setAttribute("cy", y.toFixed(1));
      c.setAttribute("r", "3");
      c.setAttribute("fill", meta.color);
      c.setAttribute("data-idx", String(i));
      svg.appendChild(c);
    }
    return svg;
  }

  /* ---------- DOM 引用 ---------- */
  const viewportEl = document.getElementById("tl-viewport");
  const clipEl = document.getElementById("tl-clip");
  const trackEl = document.getElementById("tl-track");
  const tipEl = document.getElementById("tl-tip");
  const subEl = document.getElementById("tl-sub");
  const pausedEl = document.getElementById("tl-paused");
  const loadbarEl = document.getElementById("tl-loadbar");
  const modeBtns = Array.prototype.slice.call(document.querySelectorAll("#tl-mode button"));
  const zoomScaleEl = document.getElementById("tl-zoom-scale");
  const zoomInBtn = document.getElementById("tl-zoom-in");
  const zoomOutBtn = document.getElementById("tl-zoom-out");

  let eventsStore = [];
  let mode = "river";
  let offset = 0;
  let zoom = 1;
  let panY = 0;            // 纵向平移（px，0=默认居中），高倍时手动上下拖动
  let last = null;
  let paused = false;
  let dragging = false;
  /* ---------- 输入能力检测：触屏 / 鼠标（移动端适配） ----------
   * CAN_HOVER：支持悬停（鼠标/触控板）→ 用 hover 显示气泡提示；
   * IS_TOUCH ：触屏（粗指针）→ 用 tap 显示气泡、拖拽平移、双指捏合缩放、双击复位。
   */
  const CAN_HOVER = window.matchMedia("(hover: hover)").matches;
  const IS_TOUCH = window.matchMedia("(pointer: coarse)").matches || !CAN_HOVER;
  let lastTapAt = 0;        // 上次 tap 时刻（触屏双击复位检测）
  let tapPoint = null;      // 当前 tap 起点 {x,y,t}
  let tapDownEl = null;     // pointerdown 时命中的元素（setPointerCapture 会把 target 重定向，需记住）
  let resumeTimer = 0;      // 触屏松手后自动恢复滚动计时
  const touches = new Map(); // pointerId -> {x,y}（双指捏合跟踪）
  let pinching = false;     // 双指捏合中
  let pinchStartDist = 0;   // 捏合初始两指距离
  let pinchStartZoom = 1;   // 捏合初始 zoom
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartOffset = 0;
  let dragStartPanY = 0;

  /* ---------- 图例：列出全部事件类型（各自一色），点击可多选筛选 ---------- */
  function buildLegend() {
    const leg = document.getElementById("tl-legend");
    leg.textContent = "";
    // 「全部」复位项：恢复显示所有类型
    const all = document.createElement("button");
    all.type = "button";
    all.className = "tl-legend-item tl-legend-all";
    all.dataset.type = "*";
    all.title = "显示全部事件类型";
    const allDot = document.createElement("i");
    allDot.className = "tl-legend-dot all";
    all.appendChild(allDot);
    all.appendChild(document.createTextNode("全部"));
    leg.appendChild(all);
    // 14 个事件类型（与 events.js / school.js 同源配色）
    for (const k of TYPE_ORDER) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "tl-legend-item";
      item.dataset.type = k;
      item.title = "勾选 / 取消勾选「" + EVENT_TYPE[k].label + "」";
      const dot = document.createElement("i");
      dot.className = "tl-legend-dot";
      dot.style.background = EVENT_TYPE[k].color;
      item.appendChild(dot);
      item.appendChild(document.createTextNode(EVENT_TYPE[k].label));
      leg.appendChild(item);
    }
    syncLegendState();
  }

  /* ---------- 图例筛选状态同步 ---------- */
  function syncLegendState() {
    const leg = document.getElementById("tl-legend");
    const allItem = leg.querySelector('.tl-legend-item[data-type="*"]');
    if (allItem) allItem.classList.toggle("on", activeTypes.size === TYPE_ORDER.length);
    leg.querySelectorAll('.tl-legend-item[data-type]:not([data-type="*"])').forEach(function (it) {
      it.classList.toggle("on", activeTypes.has(it.dataset.type));
    });
  }

  /* ---------- 副标题：同步筛选状态（支持多选，文案按设备适配） ---------- */
  function updateSubtitle() {
    if (!subEl) return;
    if (activeTypes.size === TYPE_ORDER.length) {
      const base = "全部 " + eventsStore.length + " 条校史事件 · 点下方类型可多选筛选 · ";
      const tail = IS_TOUCH
        ? "点气泡看详情 · 拖动平移 · 双指或按钮缩放 · 自动滚动"
        : "悬停查看 · 拖拽平移 / 滚轮或按钮缩放 · 自动滚动";
      subEl.textContent = base + tail;
      return;
    }
    const n = activeTypes.size;
    const labels = [...activeTypes].map((t) => EVENT_TYPE[t].label).join("、");
    const cnt = eventsStore.filter((e) => activeTypes.has(e.event_type)).length;
    subEl.textContent = "已选 " + n + " 个类型（" + labels + "）· " + cnt + " 条事件 · 点「全部」恢复";
  }

  /* ---------- 点击图例筛选：多选 ----------
   *   - 点「全部」= 恢复显示全部类型
   *   - 全选态下点某类型 = 只看该类型（快速单选）
   *   - 其余情况点某类型 = 勾选 / 取消该类型，可叠加多个（多选）
   *   - 全部取消后自动恢复全部，避免时间轴空白
   */
  function onLegendClick(e) {
    const btn = e.target.closest ? e.target.closest(".tl-legend-item") : null;
    if (!btn) return;
    const t = btn.dataset.type;
    if (t === "*") {
      activeTypes = new Set(TYPE_ORDER);
    } else if (activeTypes.size === TYPE_ORDER.length) {
      activeTypes = new Set([t]); // 全选态下点某类型 = 只看它
    } else if (activeTypes.has(t)) {
      activeTypes.delete(t);
      if (activeTypes.size === 0) activeTypes = new Set(TYPE_ORDER); // 全不选 → 恢复全部
    } else {
      activeTypes.add(t); // 叠加勾选（多选）
    }
    syncLegendState();
    updateSubtitle();
    rebuildContent();
  }

  /* ---------- 提示 ---------- */
  function showTip(circle) {
    const idx = Number(circle.getAttribute("data-idx"));
    const ev = eventsStore[idx];
    if (!ev) return;
    const vpRect = viewportEl.getBoundingClientRect();
    const r = circle.getBoundingClientRect();
    const bx = r.left + r.width / 2 - vpRect.left;
    const by = r.top + r.height / 2 - vpRect.top;

    tipEl.textContent = "";
    const head = document.createElement("div");
    head.className = "tl-tip-head";
    head.textContent = (ev.event_year || "?") + " · " + (ev.school_name || "");
    tipEl.appendChild(head);

    const meta = EVENT_TYPE[ev.event_type] || { label: "其它", color: "#7d8895" };
    const tag = document.createElement("span");
    tag.className = "tl-tip-tag";
    tag.textContent = meta.label;
    tag.style.background = meta.color;
    tipEl.appendChild(tag);

    const body = document.createElement("p");
    body.className = "tl-tip-body";
    body.textContent = ev.event_text || "";
    tipEl.appendChild(body);

    tipEl.hidden = false;
    const tipW = tipEl.offsetWidth;
    const tipH = tipEl.offsetHeight;
    let left = bx - tipW / 2;
    left = Math.max(6, Math.min(vpRect.width - tipW - 6, left));
    const top = by > vpRect.height / 2 ? by - tipH - 10 : by + 10;
    tipEl.style.left = left + "px";
    tipEl.style.top = top + "px";
  }
  function hideTip() {
    tipEl.hidden = true;
  }

  /* ---------- 视口高度：按实际布局测量 ----------
   * CSS 视口高度随断点/全屏变化（桌面 320px / 移动端 240px / 全屏撑满），
   * 不再用常量参与垂直居中，避免移动端内容偏移与全屏时留白。
   */
  let viewH = VIEW_H_FIXED;
  function measureViewH() {
    const h = viewportEl ? Math.round(viewportEl.clientHeight) : 0;
    viewH = h > 0 ? h : VIEW_H_FIXED;
  }

  /* ---------- 变换：平移 + 缩放（无限循环） ----------
   * 缩放不改变容器；内容垂直居中，高倍时对称裁剪。
   * 渲染倍率 = zoom × BASE_SCALE（100% 即原 200% 尺寸）。
   */
  function applyTransform() {
    const scale = zoom * BASE_SCALE;
    // 纵向平移钳制：内容高于容器时可上下拖动，钳在可见范围附近
    const maxPan = Math.max(0, (VIEW_H * scale - viewH) / 2 + 40);
    panY = Math.max(-maxPan, Math.min(maxPan, panY));
    const ty = (viewH - VIEW_H * scale) / 2 + panY;
    trackEl.style.transform = "translate3d(" + (-offset * scale).toFixed(2) + "px," + ty.toFixed(2) + "px,0) scale(" + scale + ")";
    if (zoomScaleEl) zoomScaleEl.textContent = Math.round(zoom * 100) + "%";
  }

  /* ---------- 状态徽标：常显「播放中 / 已暂停」，点击切换自动滚动 ---------- */
  const PLAY_ICO  = '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M3.2 1.6v8.8L10.4 6z" fill="currentColor"/></svg>';
  const PAUSE_ICO = '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><rect x="2.3" y="1.6" width="2.6" height="8.8" rx="1" fill="currentColor"/><rect x="7.1" y="1.6" width="2.6" height="8.8" rx="1" fill="currentColor"/></svg>';
  function syncPausedBadge() {
    pausedEl.classList.toggle("paused", paused);
    pausedEl.setAttribute("aria-pressed", String(paused));
    // 图标展示「点击后会执行的动作」：播放中→显示暂停键；已暂停→显示播放键
    pausedEl.innerHTML = (paused ? PLAY_ICO : PAUSE_ICO) + "<span>" + (paused ? "已暂停" : "播放中") + "</span>";
  }

  /* ---------- 滚动（无限循环） ---------- */
  function frame(t) {
    if (last === null) last = t;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    if (!paused) {
      offset += SPEED_PX_PER_SEC * dt;
      if (offset >= CONTENT_W) offset -= CONTENT_W;
      applyTransform();
    }
    requestAnimationFrame(frame);
  }

  /* ---------- 缩放 ---------- */
  function setZoom(z) {
    zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    applyTransform();
  }

  /* ---------- 重建内容（形态切换 / 初次加载） ---------- */
  function rebuildContent() {
    if (!eventsStore.length) return;
    const laid = layoutEvents(eventsStore, mode);
    const svg1 = buildContentSvg(mode, laid);
    const svg2 = svg1.cloneNode(true);
    trackEl.textContent = "";
    trackEl.appendChild(svg1);
    trackEl.appendChild(svg2);
  }

  /* ---------- 启动 ---------- */
  async function init() {
    loadbarEl.hidden = false;
    loadbarEl.classList.remove("err");
    loadbarEl.textContent = "正在加载校史事件…";
    try {
      const res = await fetch("./data/events.json" + DATA_CACHE);
      if (!res.ok) throw new Error("events.json (" + res.status + ")");
      const data = await res.json();
      const events = (data.events || []).slice();
      events.sort((a, b) => Number(a.event_year) - Number(b.event_year));
      eventsStore = events;
      applyYearRange(events); // 分段边界与刻度范围由数据派生

      buildLegend();
      const leg = document.getElementById("tl-legend");
      if (!leg.dataset.bound) { leg.addEventListener("click", onLegendClick); leg.dataset.bound = "1"; } // 图例筛选（委托，一次）
      rebuildContent();
      measureViewH();
      applyTransform();
      syncPausedBadge();
      updateSubtitle();
      // 「全屏播放」所有设备均显示（悬浮于图表右上角），不再限于窄屏 / 触屏
      if (fsFloatEl) fsFloatEl.hidden = false;
      subEl.hidden = false;   /* 加载完成才显示副标题；加载期间仅保留居中的 tl-loadbar */
      loadbarEl.hidden = true;

      last = null;
      requestAnimationFrame(frame);
    } catch (e) {
      loadbarEl.classList.add("err");
      loadbarEl.textContent = "校史事件加载失败：" + e;
    }
  }

  /* ---------- 交互：悬停提示 / 暂停恢复 / 形态切换（Pointer Events，触屏+鼠标） ---------- */
  // 悬停提示仅对支持 hover 的设备（鼠标/触控板）；触屏用 tap 显示气泡
  if (CAN_HOVER) {
    viewportEl.addEventListener("mouseover", function (e) {
      const t = e.target;
      const b = t && t.closest ? t.closest(".tl-bubble") : null;
      if (b) showTip(b);
    });
    viewportEl.addEventListener("mouseout", function (e) {
      const t = e.target;
      const b = t && t.closest ? t.closest(".tl-bubble") : null;
      if (b) hideTip();
    });
    viewportEl.addEventListener("mouseenter", function () {
      paused = true;
      syncPausedBadge();
    });
    viewportEl.addEventListener("mouseleave", function () {
      paused = false;
      syncPausedBadge();
      hideTip();
    });
  }

  /* ---------- 拖动 / tap / 捏合：Pointer Events（统一触屏与鼠标） ----------
   * 触屏交互约定（配合 CSS touch-action: pan-y）：
   *   - 横向拖动 = 平移时间轴；纵向拖动 = 交给浏览器滚动页面（pointercancel 触发）
   *   - 轻点气泡 = 显示事件详情（并暂停）；轻点空白 = 收起详情
   *   - 双击 = 复位（100% + 纵向居中）；双指捏合 = 缩放
   *   - 松手后 2.5s 自动恢复滚动（若未在查看详情）
   */
  function twoTouchDist() {
    const arr = [...touches.values()];
    return arr.length >= 2 ? Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y) : 0;
  }
  function scheduleResume() {
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(function () {
      if (tipEl.hidden) {
        paused = false;
        syncPausedBadge();
      }
    }, 2500);
  }
  viewportEl.addEventListener("pointerdown", function (e) {
    // 悬浮控件（全屏 / 退出）为视口内独立按钮：不进入拖拽 / tap / 指针捕获，避免吞掉 click
    if (e.target && e.target.closest && e.target.closest(".tl-fs-float")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // 触屏：双指落下 → 进入捏合缩放模式
    if (e.pointerType === "touch") {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) {
        pinching = true;
        dragging = false;
        pinchStartDist = twoTouchDist();
        pinchStartZoom = zoom;
        viewportEl.classList.remove("dragging");
        hideTip();
        return;
      }
    }
    dragging = true;
    tapPoint = { x: e.clientX, y: e.clientY, t: Date.now() };
    tapDownEl = e.target;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartOffset = offset;
    dragStartPanY = panY;
    paused = true;
    syncPausedBadge();
    viewportEl.classList.add("dragging");
    hideTip();
    try { viewportEl.setPointerCapture(e.pointerId); } catch (err) {}
    if (e.cancelable) e.preventDefault();
  });
  viewportEl.addEventListener("pointermove", function (e) {
    // 触屏：更新触点位置；捏合中则缩放
    if (e.pointerType === "touch" && touches.has(e.pointerId)) {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinching) {
        const d = twoTouchDist();
        if (d > 0 && pinchStartDist > 0) {
          let z = pinchStartZoom * (d / pinchStartDist);
          z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
          zoom = z;
          applyTransform();
        }
        return;
      }
    }
    if (!dragging) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    offset = dragStartOffset - dx / (zoom * BASE_SCALE);
    offset = ((offset % CONTENT_W) + CONTENT_W) % CONTENT_W; // 循环回绕
    panY = dragStartPanY + dy; // 纵向平移（applyTransform 内钳制）
    applyTransform();
  });
  function endPointer(e) {
    // 触屏：移除触点；捏合结束则恢复滚动计时
    if (e.pointerType === "touch") {
      touches.delete(e.pointerId);
      if (pinching && touches.size < 2) {
        pinching = false;
        scheduleResume();
        return;
      }
    }
    if (!dragging) return;
    dragging = false;
    viewportEl.classList.remove("dragging");
    // 触屏 tap 判定：位移小、时间短 → 视为点击（气泡显示详情 / 空白收起）
    if (tapPoint && IS_TOUCH && e.pointerType === "touch") {
      const dt = Date.now() - tapPoint.t;
      const distPx = Math.hypot(e.clientX - tapPoint.x, e.clientY - tapPoint.y);
      if (dt < 500 && distPx < 8) {
        // 双击复位（两次轻点间隔 < 320ms）
        if (Date.now() - lastTapAt < 320) {
          zoom = 1;
          panY = 0;
          applyTransform();
          hideTip();
          lastTapAt = 0;
          return;
        }
        lastTapAt = Date.now();
        const b = tapDownEl && tapDownEl.closest ? tapDownEl.closest(".tl-bubble") : null;
        if (b) {
          showTip(b);
          paused = true;
          syncPausedBadge();
        } else {
          hideTip();
        }
      }
    }
    // 松手后恢复自动滚动：触屏延迟 2.5s；鼠标指针仍在视口内则保持暂停（便于查看）
    if (IS_TOUCH) {
      scheduleResume();
    } else if (!viewportEl.matches(":hover")) {
      paused = false;
      syncPausedBadge();
    }
  }
  viewportEl.addEventListener("pointerup", endPointer);
  viewportEl.addEventListener("pointercancel", function (e) {
    if (e.pointerType === "touch") touches.delete(e.pointerId);
    dragging = false;
    pinching = false;
    viewportEl.classList.remove("dragging");
    tapPoint = null;
  });

  /* ---------- 双击复位（鼠标；触屏双击已在 tap 逻辑处理） ---------- */
  viewportEl.addEventListener("dblclick", function (e) {
    if (IS_TOUCH) return;
    if (e.target && e.target.closest && e.target.closest(".tl-fs-float")) return;
    e.preventDefault();
    zoom = 1;
    panY = 0;
    applyTransform();
  });

  /* ---------- 缩放（按钮 / 滚轮；触屏另有双指捏合） ---------- */
  zoomInBtn.addEventListener("click", function () { setZoom(zoom * ZOOM_STEP); });
  zoomOutBtn.addEventListener("click", function () { setZoom(zoom / ZOOM_STEP); });
  viewportEl.addEventListener("wheel", function (e) {
    e.preventDefault();
    setZoom(e.deltaY < 0 ? zoom * ZOOM_STEP : zoom / ZOOM_STEP);
  }, { passive: false });

  /* ---------- 播放 / 暂停：点击状态徽标切换自动滚动（鼠标与触屏一致） ----------
   * 徽标在头部控件区，不属时间轴视口，故不会触发视口的拖拽 / tap 逻辑。
   * 点击时取消待触发的「松手自动恢复」计时，避免 2.5s 后自动恢复覆盖用户的手动暂停。 */
  pausedEl.addEventListener("click", function (e) {
    e.stopPropagation();
    clearTimeout(resumeTimer);
    paused = !paused;
    syncPausedBadge();
  });

  /* ---------- 全屏横屏播放（复用 fullscreen.js 通用模块） ----------
   * 进入全屏即自动开始滚动（paused=false）；退出恢复进入前的播放/暂停状态。
   */
  const fsEnterBtn = document.getElementById("tl-fullscreen");
  const fsExitBtn = document.getElementById("tl-exit-fullscreen");
  const fsFloatEl = document.getElementById("tl-fs-float");
  const sectionEl = document.querySelector(".timeline-section");
  let fsWasPaused = false;

  FullscreenEnhance.init({
    host: sectionEl,
    enterBtn: fsEnterBtn,
    exitBtn: fsExitBtn,
    floatEl: fsFloatEl,
    onEnter: function () {
      fsWasPaused = paused;
      clearTimeout(resumeTimer);
      paused = false;                 // 进入全屏即自动播放
      syncPausedBadge();
    },
    onLeave: function () {
      paused = fsWasPaused;
      syncPausedBadge();
    },
    onLayout: function () {
      measureViewH();
      applyTransform();
    }
  });

  modeBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      if (btn.dataset.mode === mode) return;
      mode = btn.dataset.mode;
      modeBtns.forEach(function (x) {
        x.classList.toggle("on", x === btn);
      });
      rebuildContent();
    });
  });
  // 页面隐藏时暂停，回到前台且未悬停时间轴时恢复
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      paused = true;
      syncPausedBadge();
    } else if (!CAN_HOVER || !viewportEl.matches(":hover")) {
      paused = false;
      syncPausedBadge();
    }
  });

  init();
})();
