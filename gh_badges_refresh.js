/* 封面 GitHub 徽章异步刷新（2026-12-01 v2）
 * 静态徽章由 assets/data/gh_badges.js 同步注入到 #cover-gh-badges 作 fallback。
 * 本脚本异步拉 GitHub API，成功后只替换静态 SVG 里的 value 文本（保留 shields 原样式：
 * GitHub 图标 / 色块 / 字体 / textLength 全部沿用），失败则完全保留静态、不新增 DOM。
 */
(function () {
  var REPO = "JackieZheng/xueren-daxuexiaoshi";
  var API = "https://api.github.com/repos/" + REPO;

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function dec(s) { return decodeURIComponent(escape(atob(s))); }
  function enc(s) { return btoa(unescape(encodeURIComponent(s))); }

  function relTime(iso) {
    if (!iso) return "unknown";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "unknown";
    var diff = Math.floor((Date.now() - d.getTime()) / 86400000);
    if (diff <= 0) return "today";
    if (diff === 1) return "yesterday";
    if (diff < 30) return diff + " days ago";
    if (diff < 365) return Math.floor(diff / 30) + " months ago";
    return Math.floor(diff / 365) + " years ago";
  }

  // 只改 value：保留静态 SVG 的一切视觉属性，仅替换数值文本及必要的宽度
  function patchSvg(src, value) {
    var m = /^data:image\/svg\+xml;base64,(.*)$/.exec(src || "");
    if (!m) return src;
    var svg;
    try { svg = dec(m[1]); } catch (e) { return src; }
    value = String(value);

    // aria-label / title 里的 value 同步（last commit / open issues 徽章有）
    svg = svg.replace(/(aria-label="[^":]+:\s*)[^"]*(")/g, function (_, a, b) { return a + value + b; });
    svg = svg.replace(/(<title>[^<:]+:\s*)[^<]*(<\/title>)/g, function (_, a, b) { return a + value + b; });

    // 收集 <text>，第 2 个为 value（第 1 个是 label）
    var re = /<text\b([^>]*)>([^<]*)<\/text>/g;
    var texts = [], mm;
    while ((mm = re.exec(svg)) !== null) texts.push(mm);
    if (texts.length < 2) return src;
    var vt = texts[1], attrs = vt[1], old = vt[2];
    if (old === value) return src;

    var tl = /textLength="(\d+)"/.exec(attrs);
    var oldTL = tl ? parseInt(tl[1], 10) : 0;
    var newTL = oldTL;
    if (tl && old.length !== value.length) {
      var ctx = document.createElement("canvas").getContext("2d");
      ctx.font = "11px Verdana,Geneva,DejaVu Sans,sans-serif";
      var ow = ctx.measureText(old).width || old.length;
      var nw = ctx.measureText(value).width || value.length;
      newTL = Math.max(40, Math.round(oldTL * nw / ow));
      var dPx = (newTL - oldTL) / 10;
      svg = svg.replace(/<svg ([^>]*?)width="(\d+)"/, function (s0, p1, w) {
        return s0.replace('width="' + w + '"', 'width="' + (parseInt(w, 10) + dPx) + '"');
      });
      var rr = /<rect\b([^>]*)\/>/g, rects = [], rm;
      while ((rm = rr.exec(svg)) !== null) rects.push(rm);
      if (rects.length >= 2) {
        var vr = rects[1], wm = /width="(\d+)"/.exec(vr[1]);
        if (wm) {
          var nwRect = Math.max(17, parseInt(wm[1], 10) + dPx);
          svg = svg.replace(vr[0], vr[0].replace('width="' + wm[1] + '"', 'width="' + nwRect + '"'));
        }
      }
      var xm = /x="([\d.]+)"/.exec(attrs);
      // 2026-12-05 修单位错位：text x 是 scale(.1) 预缩放单位，色块中心移动 dPx/2 像素
      // → x 需移动 dPx/2*10 = dPx*5；旧代码 dPx/2 使文字中心偏右约 10px、尾字符被裁掉。
      if (xm) attrs = attrs.replace('x="' + xm[1] + '"', 'x="' + (parseFloat(xm[1]) + dPx * 5) + '"');
      attrs = attrs.replace(/textLength="\d+"/, 'textLength="' + newTL + '"');
    }
    svg = svg.replace(vt[0], "<text" + attrs + ">" + esc(value) + "</text>");
    return "data:image/svg+xml;base64," + enc(svg);
  }

  function refresh() {
    var host = document.getElementById("cover-gh-badges");
    if (!host) return;
    var imgs = host.querySelectorAll("img");
    if (imgs.length < 5) return; // 静态徽章未就绪：保留原样

    // 保存静态 SVG 模板，重复刷新始终基于原版，不累积变形
    if (!host.__gkBadgeTpl) {
      host.__gkBadgeTpl = [];
      for (var i = 0; i < imgs.length; i++) host.__gkBadgeTpl.push(imgs[i].getAttribute("src"));
    }
    function apply(d) {
      var vals = [
        d.stargazers_count != null ? d.stargazers_count : (d.stars != null ? d.stars : "-"),
        d.forks_count != null ? d.forks_count : (d.forks != null ? d.forks : "-"),
        relTime(d.pushed_at),
        d.open_issues_count != null ? d.open_issues_count : (d.issues != null ? d.issues : "-")
      ];
      for (var j = 0; j < vals.length && j < imgs.length; j++) {
        var patched = patchSvg(host.__gkBadgeTpl[j], vals[j]);
        imgs[j].setAttribute("src", patched);
      }
    }
    // 本地（127.0.0.1 宿主面板 CSP 禁连 api.github.com）走同源 JSON；线上直连 GitHub API。
    var LOCAL = "data/gh_live.json";
    var isLocal = /^(https?:)?\/\/(127\.0\.0\.1|localhost)/.test(location.href);
    try {
      fetch(isLocal ? LOCAL : API, { cache: "no-store" })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(apply)
        .catch(function () {
          // 线上 API 失败时回退同源 JSON；本地同源失败则保留静态
          if (isLocal) return;
          return fetch(LOCAL, { cache: "no-store" })
            .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
            .then(apply)
            .catch(function () {});
        });
    } catch (e) { /* 老浏览器无 fetch：保留静态徽章 */ }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", refresh);
  } else {
    refresh();
  }
})();
