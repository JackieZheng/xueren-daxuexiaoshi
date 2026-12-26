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
  const CONTENT_W = 4200;      // 单个循环副本内容宽度（px），需 ≥ 视口宽
  const VIEW_H = 200;          // 时间轴高度（px）
  const RIVER_AMP = 30;        // 河流曲线振幅（px）
  const RIVER_WAVELEN = 520;   // 河流曲线波长（px）
  const SCATTER_AMP = 46;      // 气泡纵向散布幅度（±px）
  const YEAR_SPACING = 5;      // 同年份事件散开成「时间段」时，相邻事件的水平间距（px）
  const MAX_YEAR_SPAN = 220;   // 单年时间段最大宽度（px），防止极端密集年份过度拉宽
  const X_JITTER = 2;          // 气泡横向微抖动（±px），避免完全共线
  const SPEED_PX_PER_SEC = 42; // 自动滚动速度（px/s）
  const AXIS_STEP = 8;         // 河流曲线采样步长（px）
  const ZOOM_MIN = 0.1;        // 缩放下限（10%）
  const ZOOM_MAX = 5.0;        // 缩放上限（500%）
  const ZOOM_STEP = 1.2;       // 每次缩放系数（按钮 / 滚轮）
  const BASE_SCALE = 2.0;      // 基础渲染倍率：100% 即原「200%」尺寸（气泡更大更清晰）
  const VIEW_H_FIXED = 320;    // 视口容器固定高度（px），缩放时不缩放容器、内容垂直居中
  const SEAM_PAD = 26;         // 循环接缝留白（content px）：首/末年份的气泡与刻度向内收，避免接缝处互相重叠

  /* ---------- 年份分段线性映射 ----------
   * 1648 条事件年份分布严重偏斜（1900 前仅 15 条 / 1900-49 355 / 1950-99 719 / 2000-25 559）。
   * 按事件密度给每段分配水平宽度占比，段内按年份线性插值，使气泡密度整体均匀。
   */
  const SEGS = [
    { from: 976,  to: 1899, weight: 0.08 },
    { from: 1900, to: 1949, weight: 0.24 },
    { from: 1950, to: 1999, weight: 0.34 },
    { from: 2000, to: 2025, weight: 0.34 },
  ];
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
    return CONTENT_W; // 越界（>2025）钳到末端
  }

  /* ---------- 刻度 x：循环接缝留白 ----------
   * 首/末刻度（1000 / 2025）本身贴近内容边缘，若留在原位，循环副本的首尾刻度
   * 会在接缝处重叠。这里把刻度 x 向内收进 [SEAM_PAD, CONTENT_W-SEAM_PAD]。
   */
  function tickX(year) {
    return Math.max(SEAM_PAD, Math.min(CONTENT_W - SEAM_PAD, yearToX(year)));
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
   * 候选刻度年从远古到现代（远古步长 50、现代步长 10/5），再按内容像素间距
   * MIN_GAP 过滤：压缩的远古段自动跳过年份，避免 1800-1860 这类标签重叠。
   */
  function ticks() {
    const candidates = [];
    for (let y = 1000; y <= 1800; y += 50) candidates.push(y);
    for (let y = 1850; y <= 1990; y += 10) candidates.push(y);
    for (let y = 1995; y <= 2025; y += 5) candidates.push(y);
    const MIN_GAP = 36; // content px（100% 渲染 ≈ 72px 屏宽）
    const out = [];
    let lastX = -Infinity;
    for (const y of candidates) {
      const x = tickX(y);
      if (x - lastX >= MIN_GAP) {
        out.push(y);
        lastX = x;
      }
    }
    return out;
  }

  /* ---------- 事件类型 → 类别（配色与图例） ---------- */
  const TYPE_CAT = {
    founded:         { cat: "found",  label: "创办" },
    renamed:         { cat: "rename", label: "更名/复办" },
    reopened:        { cat: "rename", label: "更名/复办" },
    merged_into:     { cat: "merge",  label: "合并/调整" },
    absorbed_into:   { cat: "merge",  label: "合并/调整" },
    split_off:       { cat: "merge",  label: "合并/调整" },
    dept_in:         { cat: "merge",  label: "合并/调整" },
    dept_out:        { cat: "merge",  label: "合并/调整" },
    relocated:       { cat: "merge",  label: "合并/调整" },
    campus_established: { cat: "merge", label: "合并/调整" },
    subject_ranked:  { cat: "rank",   label: "学科评估/认证" },
    accredited:      { cat: "rank",   label: "学科评估/认证" },
    closed:          { cat: "other",  label: "其它" },
    other:           { cat: "other",  label: "其它" },
  };
  const CAT_COLOR = {
    found: "#b03a2e",
    rename: "#d2762a",
    merge: "#2b6ca3",
    rank: "#1f8a70",
    other: "#7d8895",
  };
  const CAT_LABEL = {
    found: "创办",
    rename: "更名/复办",
    merge: "合并/调整",
    rank: "学科评估/认证",
    other: "其它",
  };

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
      const x = item.x + (hashStr(ev.event_id + "x") * 2 - 1) * X_JITTER;
      const y = item.y;
      const cat = TYPE_CAT[ev.event_type] || { cat: "other" };
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("class", "tl-bubble");
      c.setAttribute("cx", x.toFixed(1));
      c.setAttribute("cy", y.toFixed(1));
      c.setAttribute("r", "3");
      c.setAttribute("fill", CAT_COLOR[cat.cat]);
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
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartOffset = 0;
  let dragStartPanY = 0;

  /* ---------- 图例 ---------- */
  function buildLegend() {
    const leg = document.getElementById("tl-legend");
    leg.textContent = "";
    for (const k of Object.keys(CAT_COLOR)) {
      const item = document.createElement("span");
      item.className = "tl-legend-item";
      const dot = document.createElement("i");
      dot.style.background = CAT_COLOR[k];
      item.appendChild(dot);
      item.appendChild(document.createTextNode(CAT_LABEL[k]));
      leg.appendChild(item);
    }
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

    const cat = TYPE_CAT[ev.event_type] || { cat: "other", label: "其它" };
    const tag = document.createElement("span");
    tag.className = "tl-tip-tag";
    tag.textContent = cat.label;
    tag.style.background = CAT_COLOR[cat.cat];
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

  /* ---------- 变换：平移 + 缩放（无限循环） ----------
   * 容器高度固定（VIEW_H_FIXED），缩放不改变容器；内容垂直居中，
   * 高倍时对称裁剪。渲染倍率 = zoom × BASE_SCALE（100% 即原 200% 尺寸）。
   */
  function applyTransform() {
    const scale = zoom * BASE_SCALE;
    // 纵向平移钳制：内容高于容器时可上下拖动，钳在可见范围附近
    const maxPan = Math.max(0, (VIEW_H * scale - VIEW_H_FIXED) / 2 + 40);
    panY = Math.max(-maxPan, Math.min(maxPan, panY));
    const ty = (VIEW_H_FIXED - VIEW_H * scale) / 2 + panY;
    trackEl.style.transform = "translate3d(" + (-offset * scale).toFixed(2) + "px," + ty.toFixed(2) + "px,0) scale(" + scale + ")";
    if (zoomScaleEl) zoomScaleEl.textContent = Math.round(zoom * 100) + "%";
  }

  /* ---------- 状态徽标：常显「播放中 / 已暂停」 ---------- */
  function syncPausedBadge() {
    pausedEl.classList.toggle("paused", paused);
    pausedEl.textContent = paused ? "已暂停" : "播放中";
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

      buildLegend();
      rebuildContent();
      applyTransform();
      syncPausedBadge();
      subEl.textContent = "全部 " + events.length + " 条校史事件 · 悬停查看 · 拖拽平移 / 滚轮或按钮缩放 · 自动滚动";
      loadbarEl.hidden = true;

      last = null;
      requestAnimationFrame(frame);
    } catch (e) {
      loadbarEl.classList.add("err");
      loadbarEl.textContent = "校史事件加载失败：" + e;
    }
  }

  /* ---------- 交互：悬停提示 / 暂停恢复 / 形态切换 ---------- */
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

  /* ---------- 拖动（左右平移 + 上下平移） ---------- */
  viewportEl.addEventListener("mousedown", function (e) {
    if (e.button !== 0) return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragStartOffset = offset;
    dragStartPanY = panY;
    paused = true;
    syncPausedBadge();
    viewportEl.classList.add("dragging");
    hideTip();
    e.preventDefault();
  });
  document.addEventListener("mousemove", function (e) {
    if (!dragging) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    offset = dragStartOffset - dx / (zoom * BASE_SCALE);
    offset = ((offset % CONTENT_W) + CONTENT_W) % CONTENT_W; // 循环回绕
    panY = dragStartPanY + dy; // 纵向平移（applyTransform 内钳制）
    applyTransform();
  });
  document.addEventListener("mouseup", function () {
    if (!dragging) return;
    dragging = false;
    viewportEl.classList.remove("dragging");
    // 松开后：指针仍在视口内则保持暂停（便于查看），否则恢复自动滚动
    if (!viewportEl.matches(":hover")) {
      paused = false;
      syncPausedBadge();
    }
  });

  /* ---------- 双击：恢复默认（100% + 纵向复位） ---------- */
  viewportEl.addEventListener("dblclick", function (e) {
    e.preventDefault();
    zoom = 1;
    panY = 0;
    applyTransform();
  });

  /* ---------- 缩放（按钮 / 滚轮） ---------- */
  zoomInBtn.addEventListener("click", function () { setZoom(zoom * ZOOM_STEP); });
  zoomOutBtn.addEventListener("click", function () { setZoom(zoom / ZOOM_STEP); });
  viewportEl.addEventListener("wheel", function (e) {
    e.preventDefault();
    setZoom(e.deltaY < 0 ? zoom * ZOOM_STEP : zoom / ZOOM_STEP);
  }, { passive: false });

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
    } else if (!viewportEl.matches(":hover")) {
      paused = false;
      syncPausedBadge();
    }
  });

  init();
})();
