/* 自定义下拉框 · 自动升级页面所有 <select>，保留原生值/事件以兼容既有业务代码 */
(function () {
  if (window.__ddReady) return;
  window.__ddReady = true;

  const CHEV = '<svg class="dd-arrow" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CHECK = '<svg class="dd-check" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.2 6.3 4.7 8.8 9.8 3.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  let active = null;

  function optsOf(sel) {
    const out = [];
    for (const node of sel.children) {
      if (node.tagName === "OPTION") {
        out.push({ value: node.value, text: node.textContent, group: "" });
      } else if (node.tagName === "OPTGROUP") {
        const g = node.label || "";
        for (const op of node.children) {
          if (op.tagName === "OPTION") out.push({ value: op.value, text: op.textContent, group: g });
        }
      }
    }
    return out;
  }

  function upgrade(sel) {
    if (!sel || sel.dataset.ddUpgraded || sel.hasAttribute("data-native-select")) return;
    sel.dataset.ddUpgraded = "1";
    sel.classList.add("dd-native");

    const host = document.createElement("span");
    host.className = "dd-host";
    const key = sel.id || Array.from(sel.classList).find(c => c !== "dd-native") || "";
    if (key) host.dataset.for = key;
    sel.parentNode.insertBefore(host, sel);
    host.appendChild(sel);

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "dd-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.innerHTML = '<span class="dd-text"></span>' + CHEV;
    host.appendChild(trigger);
    const textEl = trigger.querySelector(".dd-text");

    const menu = document.createElement("div");
    menu.className = "dd-menu";
    menu.setAttribute("role", "listbox");
    document.body.appendChild(menu);

    let dirty = true;
    let activeIdx = -1;

    function syncText() {
      const op = sel.selectedOptions[0];
      const t = op ? op.textContent : "";
      textEl.textContent = t;
      trigger.title = t;
      menu.querySelectorAll(".dd-opt").forEach(el => {
        el.classList.toggle("selected", el.dataset.value === sel.value);
      });
    }

    // 拦截 .value 赋值，使业务代码直接设置 select.value 时同步自定义按钮文本
    Object.defineProperty(sel, "value", {
      get() { return nativeValue.get.call(this); },
      set(v) { nativeValue.set.call(this, v); syncText(); },
      configurable: true
    });
    sel.addEventListener("change", syncText);

    function rebuild() {
      const opts = optsOf(sel);
      menu.textContent = "";
      if (opts.length > 10) {
        const s = document.createElement("input");
        s.type = "text";
        s.className = "dd-search";
        s.placeholder = "搜索…";
        s.autocomplete = "off";
        menu.appendChild(s);
        s.addEventListener("input", () => filter(s.value));
      }
      const list = document.createElement("div");
      list.className = "dd-list";
      let lastGroup = null, gid = 0, curGid = "0";
      for (const o of opts) {
        if (o.group && o.group !== lastGroup) {
          const g = document.createElement("div");
          g.className = "dd-group";
          g.dataset.gid = String(++gid);
          g.textContent = o.group;
          list.appendChild(g);
          lastGroup = o.group;
          curGid = g.dataset.gid;
        } else if (!o.group) {
          lastGroup = null;
          curGid = "0";
        }
        const item = document.createElement("div");
        item.className = "dd-opt" + (o.value === sel.value ? " selected" : "");
        item.dataset.value = o.value;
        item.dataset.gid = curGid;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", o.value === sel.value ? "true" : "false");
        item.innerHTML = '<span class="dd-opt-label"></span>' + CHECK;
        item.querySelector(".dd-opt-label").textContent = o.text;
        list.appendChild(item);
      }
      menu.appendChild(list);
      dirty = false;
      activeIdx = -1;
      syncText();
    }

    function visibleOpts() {
      return Array.from(menu.querySelectorAll(".dd-opt")).filter(el => el.style.display !== "none");
    }

    function filter(q) {
      const kw = (q || "").trim().toLowerCase();
      const items = Array.from(menu.querySelectorAll(".dd-opt"));
      const hasByGid = Object.create(null);
      for (const it of items) {
        const hit = !kw || it.querySelector(".dd-opt-label").textContent.toLowerCase().includes(kw);
        it.style.display = hit ? "" : "none";
        if (hit) hasByGid[it.dataset.gid] = true;
      }
      menu.querySelectorAll(".dd-group").forEach(g => {
        g.style.display = hasByGid[g.dataset.gid] ? "" : "none";
      });
      activeIdx = -1;
      setActive(-1);
      const empty = menu.querySelector(".dd-empty");
      const any = items.some(it => it.style.display !== "none");
      if (!any && kw) {
        if (!empty) {
          const e = document.createElement("div");
          e.className = "dd-empty";
          e.textContent = "无匹配项";
          menu.appendChild(e);
        }
      } else if (empty) empty.remove();
    }

    function setActive(i) {
      const vis = visibleOpts();
      if (i >= vis.length) i = vis.length - 1;
      if (i < 0) i = -1;
      menu.querySelectorAll(".dd-opt.active").forEach(el => el.classList.remove("active"));
      activeIdx = i;
      if (i >= 0) {
        vis[i].classList.add("active");
        vis[i].scrollIntoView({ block: "nearest" });
      }
    }

    function position() {
      const r = trigger.getBoundingClientRect();
      menu.style.minWidth = Math.max(r.width, 120) + "px";
      menu.style.maxWidth = Math.min(window.innerWidth - 16, Math.max(r.width, 280)) + "px";
      menu.style.left = "0px";
      menu.style.top = "0px";
      const mw = menu.offsetWidth, mh = menu.offsetHeight;
      let left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - mw - 8));
      let top = r.bottom + 6;
      if (top + mh > window.innerHeight - 8) {
        const above = r.top - mh - 6;
        top = above >= 8 ? above : Math.max(8, window.innerHeight - mh - 8);
      }
      menu.style.left = Math.round(left) + "px";
      menu.style.top = Math.round(top) + "px";
    }

    function close(restoreFocus) {
      if (active !== api) return;
      active = null;
      menu.classList.remove("open");
      host.classList.remove("open");
      trigger.setAttribute("aria-expanded", "false");
      setActive(-1);
      if (restoreFocus) trigger.focus();
    }

    function choose(item) {
      nativeValue.set.call(sel, item.dataset.value);
      syncText();
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      close(false);
    }

    function open() {
      if (active && active !== api) active.close(false);
      active = api;
      if (dirty) rebuild();
      const search = menu.querySelector(".dd-search");
      if (search) { search.value = ""; filter(""); }
      const selOpt = menu.querySelector(".dd-opt.selected");
      menu.classList.add("open");
      host.classList.add("open");
      trigger.setAttribute("aria-expanded", "true");
      position();
      if (selOpt) {
        activeIdx = visibleOpts().indexOf(selOpt);
        setActive(activeIdx);
      } else setActive(-1);
      if (search) search.focus();
    }

    trigger.addEventListener("click", () => {
      if (active === api) close(false); else open();
    });
    trigger.addEventListener("keydown", e => {
      if (active === api) return; // 已打开时交由 document 键盘导航处理
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        open();
        if (e.key === "ArrowUp") setActive(visibleOpts().length - 1);
      }
    });
    menu.addEventListener("click", e => {
      const item = e.target.closest(".dd-opt");
      if (item) choose(item);
    });
    menu.addEventListener("mousemove", e => {
      const item = e.target.closest(".dd-opt");
      if (!item) return;
      const vis = visibleOpts();
      const i = vis.indexOf(item);
      if (i >= 0 && i !== activeIdx) setActive(i);
    });
    document.addEventListener("keydown", e => {
      if (active !== api) return;
      if (e.key === "Escape") { e.preventDefault(); close(true); return; }
      if (e.key === "Tab") { close(false); return; }
      const search = menu.querySelector(".dd-search");
      if (e.target === search && e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
      if (e.key === "ArrowDown") { e.preventDefault(); setActive(activeIdx + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActive(activeIdx - 1); }
      else if (e.key === "Enter") {
        e.preventDefault();
        const vis = visibleOpts();
        if (activeIdx >= 0 && vis[activeIdx]) choose(vis[activeIdx]);
      }
    });

    const api = { close, open, rebuild, sel, trigger, host, menu };
    const mo = new MutationObserver(() => { dirty = true; if (active === api) { rebuild(); position(); } else syncText(); });
    mo.observe(sel, { childList: true, subtree: true, characterData: true });
    rebuild();
    syncText();

    if (sel.id) {
      const label = document.querySelector('label[for="' + CSS.escape(sel.id) + '"]');
      if (label) label.addEventListener("click", e => { e.preventDefault(); trigger.click(); });
    }
    return api;
  }

  const instances = [];
  function scan() {
    document.querySelectorAll("select:not(.dd-native):not([data-native-select])").forEach(sel => {
      const api = upgrade(sel);
      if (api) instances.push(api);
    });
  }
  scan();

  document.addEventListener("pointerdown", e => {
    if (!active) return;
    if (active.host.contains(e.target) || active.menu.contains(e.target)) return;
    active.close(false);
  }, true);
  window.addEventListener("resize", () => { if (active) active.position(); }, true);
  window.addEventListener("scroll", () => { if (active) active.position(); }, true);
  window.__ddInit = scan;
})();
