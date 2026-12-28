/* ============================================================
 * 通用区块全屏模块 · fullscreen.js
 * 供 index.html 主时间轴、school.html 院校历史时间轴等复用。
 *
 * 用法：
 *   const ctrl = FullscreenEnhance.init({
 *     host: "#my-section",            // 必填，全屏时铺满视口的宿主
 *     enterBtn: "#my-enter",          // 可选，默认取宿主内 [data-fs-enter]
 *     exitBtn: "#my-exit",            // 可选，默认取宿主内 [data-fs-exit]
 *     floatEl: "#my-float",           // 可选，默认取宿主内 [data-fs-float]
 *     onEnter: fn, onLeave: fn,       // 可选，进入/退出回调
 *     onLayout: fn,                   // 可选，全屏布局变化后的重测回调
 *     rotateOnPortrait: true          // 可选，竖屏自动旋转 90°（默认 true）
 *   });
 *   ctrl.enter() / ctrl.leave() / ctrl.isActive()
 *
 * 横屏策略（按设备能力自动降级）：
 *   - Android Chrome：系统全屏 + screen.orientation.lock("landscape") → 物理转横屏；
 *   - iOS Safari / 系统全屏不可用：竖屏 CSS 旋转 90° 按横屏布局；
 *   - 按 Esc / 系统返回退出系统全屏 → 同步退出 CSS 全屏。
 * ============================================================ */
(function (global) {
  "use strict";

  function q(x) { return typeof x === "string" ? document.querySelector(x) : (x || null); }

  function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null;
  }
  function requestFullscreen(el) {
    if (!el) return null;
    const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
    if (!fn) return null;
    try {
      const p = fn.call(el);
      if (p && p.catch) p.catch(function () {});
      return p;
    } catch (e) { return null; }
  }
  function exitFullscreen() {
    if (!getFullscreenElement()) return;
    const fn = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
    if (!fn) return;
    try {
      const p = fn.call(document);
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  function init(opts) {
    const host = q(opts && opts.host);
    if (!host) return null;
    const onEnter = typeof opts.onEnter === "function" ? opts.onEnter : function () {};
    const onLeave = typeof opts.onLeave === "function" ? opts.onLeave : function () {};
    const onLayout = typeof opts.onLayout === "function" ? opts.onLayout : function () {};
    const fsClass = opts.fsClass || "is-fs";

    host.classList.add("fs-host");
    if (opts.rotateOnPortrait !== false) host.classList.add("fs-rotate-portrait");

    const enterBtn = q(opts.enterBtn) || host.querySelector("[data-fs-enter]");
    const exitBtn = q(opts.exitBtn) || host.querySelector("[data-fs-exit]");
    const floatEl = q(opts.floatEl) || host.querySelector("[data-fs-float]");
    if (floatEl) floatEl.hidden = false;

    let active = false;
    let lockTried = false;

    function tryLockLandscape() {
      if (lockTried || !screen.orientation || !screen.orientation.lock) return;
      lockTried = true;
      try {
        const p = screen.orientation.lock("landscape");
        if (p && p.catch) p.catch(function () {});
      } catch (e) {}
    }
    function layout() { onLayout(); }
    function enterFs() {
      if (active) return;
      active = true;
      lockTried = false;
      host.classList.add(fsClass);
      if (enterBtn) enterBtn.hidden = true;
      if (exitBtn) exitBtn.hidden = false;
      requestFullscreen(host);
      onEnter();
      setTimeout(layout, 0);
    }
    function leaveFs() {
      if (!active) return;
      active = false;
      lockTried = false;
      host.classList.remove(fsClass);
      if (enterBtn) enterBtn.hidden = false;
      if (exitBtn) exitBtn.hidden = true;
      if (getFullscreenElement()) exitFullscreen();
      onLeave();
      setTimeout(layout, 0);
    }
    function onFsChange() {
      const fe = getFullscreenElement();
      if (active && fe) tryLockLandscape();
      else if (!fe && active) leaveFs();
    }

    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);
    if (enterBtn) enterBtn.addEventListener("click", function (e) { e.stopPropagation(); enterFs(); });
    if (exitBtn) exitBtn.addEventListener("click", function (e) { e.stopPropagation(); leaveFs(); });
    window.addEventListener("resize", function () { if (active) layout(); });
    window.addEventListener("orientationchange", function () { if (active) setTimeout(layout, 60); });

    return {
      enter: enterFs,
      leave: leaveFs,
      isActive: function () { return active; }
    };
  }

  global.FullscreenEnhance = { init: init };
})(window);
