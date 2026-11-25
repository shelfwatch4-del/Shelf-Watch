/* Shelfwatch shared shell: header, navigation, disclaimer strip, footer, theme toggle, helpers.
   No page logic here. Exposes window.Shelf. */
(function () {
  "use strict";

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var PAGES = [
    { file: "index.html", label: "Home" },
    { file: "predict.html", label: "Predict" },
    { file: "intelligence.html", label: "Product intelligence" },
    { file: "inventory.html", label: "Inventory manager" },
    { file: "analysis.html", label: "Analysis" }
  ];

  // Same wording as /api/disclaimer, used when the API cannot be reached.
  var FALLBACK_DISCLAIMER =
    "Inventory levels are simulated. The dataset contains sales only, not stock-on-hand. " +
    "Risk flags show how the rule behaves under the stated assumptions, not real stock positions.";

  var cfg = window.SHELFWATCH || { apiBase: "", apiKey: "" };

  /* ---------- helpers ---------- */

  // el("a", {href: "x", class: "btn", on: {click: fn}, dataset: {id: 1}}, ["text", node])
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var val = attrs[key];
      if (val === null || val === undefined || val === false) return;
      if (key === "class") node.className = val;
      else if (key === "text") node.textContent = val;
      else if (key === "dataset") Object.keys(val).forEach(function (k) { node.dataset[k] = val[k]; });
      else if (key === "on") Object.keys(val).forEach(function (ev) { node.addEventListener(ev, val[ev]); });
      else if (val === true) node.setAttribute(key, "");
      else node.setAttribute(key, val);
    });
    appendChildren(node, children);
    return node;
  }

  // Appends a child, or an array of children nested to any depth. Null, undefined and false are skipped;
  // Nodes are appended as they are; anything else (string, number) becomes a text node.
  function appendChildren(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { appendChildren(node, c); }); return; }
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  // replace(parent, content...) swaps parent's children for the given content. Unlike the native
  // replaceChildren, arrays (nested to any depth) are flattened instead of being turned into text.
  function replace(parent) {
    var fresh = document.createDocumentFragment();
    for (var i = 1; i < arguments.length; i++) appendChildren(fresh, arguments[i]);
    parent.replaceChildren(fresh);
  }

  function esc(text) {
    return String(text === null || text === undefined ? "" : text).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // formatNumber(1234.5) -> "1,235"; formatNumber(0.8123, 2) -> "0.81"; missing -> "n/a"
  function formatNumber(value, digits) {
    var n = Number(value);
    if (value === null || value === undefined || value === "" || !isFinite(n)) return "n/a";
    var d = digits || 0;
    return n.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  // formatDate("2010-12-06") -> "6 Dec 2010". Date-only strings are read as UTC so the day never shifts.
  function formatDate(value) {
    if (!value) return "n/a";
    var d = value instanceof Date ? value : new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T00:00:00Z" : value);
    if (isNaN(d.getTime())) return "n/a";
    // Month names are written out: some browsers print "Sept" for en-GB, and the page must read "Sep" everywhere.
    return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear();
  }

  // niceTicks(2340) -> {top: 2500, ticks: [0, 500, 1000, 1500, 2000, 2500]}. Round-number y-axis for every chart.
  function niceTicks(max) {
    if (!(max > 0)) return { top: 1, ticks: [0, 1] };
    var raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    var step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p, top = Math.ceil(max / step - 1e-9) * step, ticks = [];
    for (var v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v / step * 1e6) / 1e6 * step);
    return { top: top, ticks: ticks };
  }

  // roundMax(62.6) -> 70: the next round number at or above max, for the full-width end of a bar track.
  function roundMax(max) {
    if (!(max > 0)) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(max))), steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10];
    for (var i = 0; i < steps.length; i++) if (steps[i] * p >= max * (1 - 1e-9)) return Math.round(steps[i] * p * 1e9) / 1e9;
    return 10 * p;
  }

  function currentFile() {
    var name = location.pathname.split("/").pop();
    return name || "index.html";
  }

  function setActiveNav(file) {
    var target = file || currentFile();
    document.querySelectorAll(".nav a").forEach(function (a) {
      if (a.getAttribute("href") === target) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  // renderState({loading: "text"} | {error: "text"} | {empty: "text"}, retryFn) -> element to mount.
  // Pass a string for your own wording, or true for the default wording.
  function renderState(opts, retryFn) {
    opts = opts || {};
    if (opts.error) {
      var msg = opts.error === true
        ? "The data could not be loaded. Check that the API is running, then try again."
        : opts.error;
      var kids = [el("p", { text: msg })];
      if (typeof retryFn === "function") {
        kids.push(el("button", { type: "button", class: "btn btn-primary", on: { click: retryFn } }, "Try again"));
      }
      return el("div", { class: "state is-error", role: "alert" }, kids);
    }
    if (opts.loading) {
      return el("div", { class: "state is-loading", role: "status", "aria-live": "polite" },
        el("p", { text: opts.loading === true ? "Loading..." : opts.loading }));
    }
    if (opts.empty) {
      return el("div", { class: "state is-empty", role: "status" },
        el("p", { text: opts.empty === true ? "Nothing to show yet." : opts.empty }));
    }
    return el("div", { class: "state", hidden: true });
  }

  /* ---------- shell ---------- */

  // "light" | "dark" | null (follow the system). Remembered across pages in localStorage;
  // if storage is blocked the choice simply lasts for the current page.
  var THEME_KEY = "shelfwatch-theme";
  var theme = null;
  try {
    var saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") theme = saved;
  } catch (e) { /* storage blocked */ }
  if (theme) document.documentElement.setAttribute("data-theme", theme); // before first paint of the shell

  function systemIsDark() {
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }

  function effectiveTheme() { return theme || (systemIsDark() ? "dark" : "light"); }

  function labelThemeButton(button) {
    var dark = effectiveTheme() === "dark";
    button.textContent = dark ? "Switch to light" : "Switch to dark";
    button.setAttribute("aria-pressed", dark ? "true" : "false");
  }

  function toggleTheme(button) {
    theme = effectiveTheme() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", theme);
    try { window.localStorage.setItem(THEME_KEY, theme); } catch (e) { /* storage blocked */ }
    labelThemeButton(button);
  }

  function logo() {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 28");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML =
      '<rect x="3" y="6" width="18" height="4"/><rect x="3" y="19" width="18" height="4"/>' +
      '<path d="M1.5 0V28M22.5 0V28" stroke-width="3"/>';
    return svg;
  }

  function buildHeader(file) {
    var themeBtn = el("button", { type: "button", class: "btn" });
    labelThemeButton(themeBtn);
    themeBtn.addEventListener("click", function () { toggleTheme(themeBtn); });
    var nav = el("nav", { class: "nav", "aria-label": "Main" }, PAGES.map(function (p) {
      return el("a", { href: p.file, text: p.label, "data-test": "nav-link" });
    }));
    return el("header", { class: "top" }, [
      el("a", { class: "brand", href: "index.html", "aria-label": "Shelfwatch home" }, [logo(), "Shelfwatch"]),
      nav,
      themeBtn
    ]);
  }

  function buildDisclaimer() {
    var strip = el("div", { class: "tape", role: "note", id: "disclaimer" }, [
      el("strong", { text: "Simulated stock. " }),
      el("span", { id: "disclaimer-text", text: FALLBACK_DISCLAIMER })
    ]);
    if (window.ShelfApi) {
      window.ShelfApi.getDisclaimer().then(function (r) {
        if (r.ok && r.data && r.data.text) strip.querySelector("#disclaimer-text").textContent = r.data.text;
      }); // on failure keep the static wording
    }
    return strip;
  }

  function buildFooter() {
    var docsHref = cfg.apiBase === "mock" ? "/docs" : String(cfg.apiBase || "").replace(/\/+$/, "") + "/docs";
    var list = el("ul", {});
    var labels = [
      ["model_url", "Model on Kaggle"],
      ["notebook_url", "Training notebook on Kaggle"],
      ["dataset_url", "Dataset on Kaggle"]
    ];
    var note = el("p", { class: "note", text: "Loading the Kaggle links..." });
    labels.forEach(function (l) { list.appendChild(el("li", { dataset: { key: l[0] } }, l[1])); });
    list.appendChild(el("li", {}, el("a", { href: docsHref, text: "API documentation" })));

    if (!window.ShelfApi) { note.textContent = "The Kaggle links could not be loaded."; }
    else window.ShelfApi.getModelInfo().then(function (r) {
      if (!r.ok) { note.textContent = "The Kaggle links could not be loaded because the API is not reachable."; return; }
      var k = (r.data && r.data.kaggle) || {};
      var missing = 0;
      labels.forEach(function (l) {
        var li = list.querySelector('[data-key="' + l[0] + '"]');
        if (k[l[0]]) li.replaceChildren(el("a", { href: k[l[0]], target: "_blank", rel: "noopener", text: l[1] }));
        else missing++;
      });
      note.textContent = missing ? "Some Kaggle links are not published yet." : "";
    });

    return el("footer", { class: "foot" }, [
      list,
      note,
      el("p", { class: "note", text: "Shelfwatch: weekly demand forecast and stockout risk for a retail inventory manager." })
    ]);
  }

  function init() {
    var file = currentFile();
    var top = document.getElementById("shell-top");
    var foot = document.getElementById("shell-foot");
    if (top) { top.replaceChildren(buildHeader(file), buildDisclaimer()); setActiveNav(file); }
    if (foot) foot.replaceChildren(buildFooter());
  }

  window.Shelf = {
    el: el,
    replace: replace,
    esc: esc,
    formatNumber: formatNumber,
    formatDate: formatDate,
    niceTicks: niceTicks,
    roundMax: roundMax,
    setActiveNav: setActiveNav,
    renderState: renderState
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
