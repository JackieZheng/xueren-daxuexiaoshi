/* 中国高校发展史 · 通用「自动滚动 + 缩放 + 拖拽」交互引擎（纯静态 · 零依赖）
 *
 * 首页横向时间轴与校史页时间轴共用此模块，交互口径一致：
 *   - requestAnimationFrame 无限循环自动滚动（双副本无缝衔接，offset 在 contentW 上回绕）
 *   - 缩放：按钮 / 滚轮 / 触屏双指捏合，双击复位 100% + 纵向居中
 *   - 拖拽：鼠标与触屏统一用 Pointer Events；触屏纵向拖动交给页面滚动
 *   - 悬停暂停（鼠标）、松手 2.5s 自动恢复（触屏）、播放/暂停徽标手动切换
 *   - 页面隐藏暂停；全屏进出由调用方通过 setPaused / getPaused 联动
 *
 * 用法：
 *   const ctrl = window.ScrollZoom.create({
 *     viewport: el, track: el, contentW: 10500, contentH: 200,
 *     baseScale: 2, speed: 105, zoomMin: .1, zoomMax: 5, zoomStep: 1.2,
 *     zoomScaleEl, zoomInBtn, zoomOutBtn, pausedEl,
 *     ignoreSelector: ".tl-fs-float",
 *     onTap: (e, downEl) => {}, onMouseLeave: () => {}, canResume: () => true
 *   });
 *   ctrl.setContent(w, h);   // 内容重排后刷新循环宽度与高度
 *   ctrl.syncBadge();        // 状态徽标重绘
 *   ctrl.refresh();          // 重新测量视口高度并应用变换
 *   ctrl.destroy();
 */
(function (global) {
  "use strict";

  const PLAY_ICO  = '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M3.2 1.6v8.8L10.4 6z" fill="currentColor"/></svg>';
  const PAUSE_ICO = '<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><rect x="2.3" y="1.6" width="2.6" height="8.8" rx="1" fill="currentColor"/><rect x="7.1" y="1.6" width="2.6" height="8.8" rx="1" fill="currentColor"/></svg>';

  function create(opts) {
    const viewportEl = opts.viewport;
    const trackEl = opts.track;
    if (!viewportEl || !trackEl) return null;

    const CAN_HOVER = window.matchMedia("(hover: hover)").matches;
    const IS_TOUCH = window.matchMedia("(pointer: coarse)").matches || !CAN_HOVER;

    const cfg = {
      contentW: opts.contentW || 1000,
      contentH: opts.contentH || 200,
      baseScale: opts.baseScale || 1,
      speed: opts.speed == null ? 60 : opts.speed,
      zoomMin: opts.zoomMin == null ? 0.1 : opts.zoomMin,
      zoomMax: opts.zoomMax == null ? 5 : opts.zoomMax,
      zoomStep: opts.zoomStep || 1.2,
      ignoreSelector: opts.ignoreSelector || null,
      zoomScaleEl: opts.zoomScaleEl || null,
      zoomInBtn: opts.zoomInBtn || null,
      zoomOutBtn: opts.zoomOutBtn || null,
      pausedEl: opts.pausedEl || null,
      onTap: opts.onTap || null,
      onDragStart: opts.onDragStart || null,
      onMouseLeave: opts.onMouseLeave || null,
      onPauseChange: opts.onPauseChange || null,
      canResume: opts.canResume || function () { return true; },
      onTransform: opts.onTransform || null
    };

    let offset = 0;
    let zoom = 1;
    let panY = 0;
    let viewH = Math.round(viewportEl.clientHeight) || 320;
    let last = null;
    let paused = false;
    let dragging = false;
    let resumeTimer = 0;
    let rafId = 0;
    let destroyed = false;

    let lastTapAt = 0;
    let tapPoint = null;
    let tapDownEl = null;
    const touches = new Map();
    let pinching = false;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let dragStartX = 0, dragStartY = 0, dragStartOffset = 0, dragStartPanY = 0;

    function wrapOffset(v) {
      const w = cfg.contentW;
      return w > 0 ? ((v % w) + w) % w : Math.max(0, v);
    }

    function measureViewH() {
      const h = Math.round(viewportEl.clientHeight);
      viewH = h > 0 ? h : (viewH || 320);
    }

    function syncBadge() {
      const el = cfg.pausedEl;
      if (!el) return;
      el.classList.toggle("paused", paused);
      el.setAttribute("aria-pressed", String(paused));
      // 图标展示「点击后会执行的动作」：播放中→暂停键；已暂停→播放键
      el.innerHTML = (paused ? PLAY_ICO : PAUSE_ICO) + "<span>" + (paused ? "已暂停" : "播放中") + "</span>";
    }

    function applyTransform() {
      const scale = zoom * cfg.baseScale;
      const maxPan = Math.max(0, (cfg.contentH * scale - viewH) / 2 + 40);
      panY = Math.max(-maxPan, Math.min(maxPan, panY));
      const ty = (viewH - cfg.contentH * scale) / 2 + panY;
      if (cfg.onTransform) {
        cfg.onTransform({ offset: offset, zoom: zoom, scale: scale, panY: panY, ty: ty, viewH: viewH });
      } else {
        trackEl.style.transform = "translate3d(" + (-offset * scale).toFixed(2) + "px," + ty.toFixed(2) + "px,0) scale(" + scale + ")";
      }
      if (cfg.zoomScaleEl) cfg.zoomScaleEl.textContent = Math.round(zoom * 100) + "%";
    }

    function setPaused(v) {
      paused = !!v;
      syncBadge();
      if (cfg.onPauseChange) cfg.onPauseChange(paused);
    }
    function getPaused() { return paused; }

    function setZoom(z) {
      zoom = Math.max(cfg.zoomMin, Math.min(cfg.zoomMax, z));
      applyTransform();
    }
    function getZoom() { return zoom; }

    function setContent(w, h) {
      if (w != null && w > 0) cfg.contentW = w;
      if (h != null && h > 0) cfg.contentH = h;
      offset = wrapOffset(offset);
      applyTransform();
    }

    function refresh() {
      measureViewH();
      applyTransform();
    }

    function reset() {
      zoom = 1;
      panY = 0;
      offset = 0;
      applyTransform();
    }

    function twoTouchDist() {
      const arr = [...touches.values()];
      return arr.length >= 2 ? Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y) : 0;
    }

    function scheduleResume() {
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(function () {
        if (cfg.canResume()) setPaused(false);
      }, 2500);
    }

    function ignoreEvent(e) {
      return !!(cfg.ignoreSelector && e.target && e.target.closest && e.target.closest(cfg.ignoreSelector));
    }

    function onMouseEnter() { setPaused(true); }
    function onMouseLeave() {
      setPaused(false);
      if (cfg.onMouseLeave) cfg.onMouseLeave();
    }

    function onPointerDown(e) {
      if (ignoreEvent(e)) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.pointerType === "touch") {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.size === 2) {
          pinching = true;
          dragging = false;
          pinchStartDist = twoTouchDist();
          pinchStartZoom = zoom;
          viewportEl.classList.remove("dragging");
          return;
        }
      }
      dragging = true;
      clearTimeout(resumeTimer);
      tapPoint = { x: e.clientX, y: e.clientY, t: Date.now() };
      tapDownEl = e.target;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragStartOffset = offset;
      dragStartPanY = panY;
      setPaused(true);
      if (cfg.onDragStart) cfg.onDragStart(e);
      viewportEl.classList.add("dragging");
      try { viewportEl.setPointerCapture(e.pointerId); } catch (err) {}
      if (e.cancelable) e.preventDefault();
    }

    function onPointerMove(e) {
      if (e.pointerType === "touch" && touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinching) {
          const d = twoTouchDist();
          if (d > 0 && pinchStartDist > 0) {
            setZoom(pinchStartZoom * (d / pinchStartDist));
          }
          return;
        }
      }
      if (!dragging) return;
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      offset = wrapOffset(dragStartOffset - dx / (zoom * cfg.baseScale));
      panY = dragStartPanY + dy;
      applyTransform();
    }

    function endPointer(e) {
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
      if (tapPoint && IS_TOUCH && e.pointerType === "touch") {
        const dt = Date.now() - tapPoint.t;
        const distPx = Math.hypot(e.clientX - tapPoint.x, e.clientY - tapPoint.y);
        if (dt < 500 && distPx < 8) {
          if (Date.now() - lastTapAt < 320) {
            zoom = 1;
            panY = 0;
            applyTransform();
            lastTapAt = 0;
            return;
          }
          lastTapAt = Date.now();
          if (cfg.onTap) cfg.onTap(e, tapDownEl);
        }
      }
      if (IS_TOUCH) {
        scheduleResume();
      } else if (!viewportEl.matches(":hover")) {
        setPaused(false);
      }
    }

    function onPointerCancel(e) {
      if (e.pointerType === "touch") touches.delete(e.pointerId);
      dragging = false;
      pinching = false;
      viewportEl.classList.remove("dragging");
      tapPoint = null;
    }

    function onDblClick(e) {
      if (IS_TOUCH) return;
      if (ignoreEvent(e)) return;
      e.preventDefault();
      zoom = 1;
      panY = 0;
      applyTransform();
    }

    function onWheel(e) {
      if (ignoreEvent(e)) return;
      e.preventDefault();
      setZoom(e.deltaY < 0 ? zoom * cfg.zoomStep : zoom / cfg.zoomStep);
    }

    function onTogglePaused(e) {
      e.stopPropagation();
      clearTimeout(resumeTimer);
      setPaused(!paused);
    }

    function onVisibility() {
      if (document.hidden) {
        setPaused(true);
      } else if (!CAN_HOVER || !viewportEl.matches(":hover")) {
        setPaused(false);
      }
    }

    if (CAN_HOVER) {
      viewportEl.addEventListener("mouseenter", onMouseEnter);
      viewportEl.addEventListener("mouseleave", onMouseLeave);
    }
    viewportEl.addEventListener("pointerdown", onPointerDown);
    viewportEl.addEventListener("pointermove", onPointerMove);
    viewportEl.addEventListener("pointerup", endPointer);
    viewportEl.addEventListener("pointercancel", onPointerCancel);
    viewportEl.addEventListener("dblclick", onDblClick);
    viewportEl.addEventListener("wheel", onWheel, { passive: false });
    if (cfg.zoomInBtn) cfg.zoomInBtn.addEventListener("click", function () { setZoom(zoom * cfg.zoomStep); });
    if (cfg.zoomOutBtn) cfg.zoomOutBtn.addEventListener("click", function () { setZoom(zoom / cfg.zoomStep); });
    if (cfg.pausedEl) cfg.pausedEl.addEventListener("click", onTogglePaused);
    document.addEventListener("visibilitychange", onVisibility);

    function frame(t) {
      if (destroyed) return;
      if (last === null) last = t;
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      if (!paused && cfg.contentW > 0) {
        offset += cfg.speed * dt;
        if (offset >= cfg.contentW) offset -= cfg.contentW;
        applyTransform();
      }
      rafId = requestAnimationFrame(frame);
    }

    syncBadge();
    measureViewH();
    applyTransform();
    rafId = requestAnimationFrame(frame);

    return {
      setContent: setContent,
      setPaused: setPaused,
      getPaused: getPaused,
      setZoom: setZoom,
      getZoom: getZoom,
      getOffset: function () { return offset; },
      setOffset: function (v) { offset = wrapOffset(v); applyTransform(); },
      syncBadge: syncBadge,
      refresh: refresh,
      reset: reset,
      destroy: function () {
        destroyed = true;
        cancelAnimationFrame(rafId);
        clearTimeout(resumeTimer);
        viewportEl.removeEventListener("mouseenter", onMouseEnter);
        viewportEl.removeEventListener("mouseleave", onMouseLeave);
        viewportEl.removeEventListener("pointerdown", onPointerDown);
        viewportEl.removeEventListener("pointermove", onPointerMove);
        viewportEl.removeEventListener("pointerup", endPointer);
        viewportEl.removeEventListener("pointercancel", onPointerCancel);
        viewportEl.removeEventListener("dblclick", onDblClick);
        viewportEl.removeEventListener("wheel", onWheel);
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }

  global.ScrollZoom = { create: create };
})(window);
