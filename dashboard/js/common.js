/* Shelfwatch shared shell: header, navigation, disclaimer strip, route map, footer, theme button, helpers.
   No page logic here. Exposes window.Shelf. */
(function () {
  "use strict";

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  var PAGES = [
    { file: "index.html", label: "Home", icon: "shelf" },
    { file: "predict.html", label: "Predict", icon: "pin" },
    { file: "intelligence.html", label: "Product intelligence", icon: "lens" },
    { file: "inventory.html", label: "Inventory manager", icon: "carton" },
    { file: "analysis.html", label: "Analysis", icon: "clip" }
  ];

  // The weekly routine (DESIGN.md 8.10): stations 1 to 7 and the page that serves each.
  var STATIONS = [
    { label: "See what needs attention", file: "index.html" },
    { label: "Understand one product", file: "predict.html" },
    { label: "Decide the order", file: "predict.html" },
    { label: "Act", file: "inventory.html" },
    { label: "Test assumptions", file: "predict.html" },
    { label: "Set policy", file: "intelligence.html" },
    { label: "Trust the numbers", file: "analysis.html" }
  ];

  var KAGGLE_LINKS = [
    ["model_url", "Model on Kaggle"],
    ["notebook_url", "Training notebook on Kaggle"],
    ["dataset_url", "Dataset on Kaggle"]
  ];
  var KAGGLE_PENDING = "Kaggle links appear once published";

  // Same wording as /api/disclaimer, used when the API cannot be reached.
  var FALLBACK_DISCLAIMER =
    "Inventory levels are simulated. The dataset contains sales only, not stock-on-hand. " +
    "Risk flags show how the rule behaves under the stated assumptions, not real stock positions.";

  var cfg = window.SHELFWATCH || { apiBase: "", apiKey: "" };
  var IS_MOCK = cfg.apiBase === "mock";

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

  // The one number formatter: en-GB with the real minus, never "−0".
  // formatNumber(1234.5) -> "1,235"; formatNumber(-1.19, 2) -> "−1.19"; missing or not a number -> "n/a"
  function formatNumber(value, digits) {
    var d = digits || 0, n = Number(value);
    if (value === null || value === undefined || value === "" || !isFinite(n)) return "n/a";
    var t = n.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
    return /[1-9]/.test(t) ? t.replace("-", "−") : t.replace("-", ""); // a rounded zero has no sign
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

  /* ---------- shell ---------- */

  // Shelf.icon comes from js/icons.js; without it (bare test pages) the shell simply has no icons.
  function icon(name) { return window.Shelf && window.Shelf.icon ? window.Shelf.icon(name) : null; }
  // The same for Shelf.motion from js/motion.js: without it the shell simply does not move.
  function motion() { return window.Shelf && window.Shelf.motion; }

  // The inline script in <head> set data-theme before the first paint. If storage is blocked the choice
  // lasts for the current page.
  var THEME_KEY = "shelfwatch-theme";
  function isDark() { return document.documentElement.dataset.theme === "dark"; }

  // The name is the visible word, the theme in use (WCAG 2.5.3), so the button has no pressed state: a name that changes
  // and a state would contradict each other. The title says what a press does.
  function paintThemeButton(button) {
    var dark = isDark();
    button.title = "Switch to " + (dark ? "Day shift" : "Night shift");
    replace(button, icon(dark ? "moon" : "sun"), el("span", { text: dark ? "Night shift" : "Day shift" }));
  }

  function toggleTheme(button) {
    var next = isDark() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { window.localStorage.setItem(THEME_KEY, next); } catch (e) { /* storage blocked */ }
    paintThemeButton(button);
  }

  /* ---------- presenter mode and keyboard shortcuts ---------- */

  var SIZE_KEY = "shelfwatch-size", KEYS_KEY = "shelfwatch-shortcuts", help = null, keysOn = true;
  try { keysOn = window.localStorage.getItem(KEYS_KEY) !== "off"; } catch (e) { /* storage blocked */ }
  var SHORTCUTS = [
    [["/"], "Go to the search box (pages that have one)"],
    [["Esc"], "Close this window or the open panel"],
    [["\u2190", "\u2192"], "Move along a focused chart, or between the forecast modes"],
    [["?"], "Open or close this list"],
    [["t"], "Switch between Day shift and Night shift"]
  ];

  // The large size is CSS zoom (css/base.css). A browser without it keeps the normal size and gets no button.
  function canZoom() { return !!(window.CSS && window.CSS.supports && window.CSS.supports("zoom", "1.15")); }

  function toggleSize(button) {
    var root = document.documentElement, large = root.dataset.size !== "large";
    if (large) root.dataset.size = "large"; else delete root.dataset.size;
    try {
      if (large) window.localStorage.setItem(SIZE_KEY, "large"); else window.localStorage.removeItem(SIZE_KEY);
    } catch (e) { /* storage blocked: the choice lasts for this page */ }
    button.setAttribute("aria-pressed", large ? "true" : "false");
  }

  // Screen pixels per CSS pixel inside node: 1, or the presenter zoom. For maths that mixes pointer or
  // getBoundingClientRect values with offsetWidth, scrollLeft or style lengths.
  function zoomOf(node) {
    var css = node.offsetWidth, screen = node.getBoundingClientRect().width;
    return document.documentElement.dataset.size === "large" && css && screen ? screen / css : 1;
  }

  // The single-key shortcuts /, ? and t can be turned off (WCAG 2.1.4).
  function shortcutsOn() { return keysOn; }

  // Their hints go with them: the "/" badge (css/components.css, by data-keys) and aria-keyshortcuts.
  function paintKeyHints() {
    if (keysOn) delete document.documentElement.dataset.keys; else document.documentElement.dataset.keys = "off";
    [["search", "/"], ["shortcuts-open", "?"]].forEach(function (hint) {
      document.querySelectorAll('[data-test="' + hint[0] + '"]').forEach(function (n) {
        if (keysOn) n.setAttribute("aria-keyshortcuts", hint[1]); else n.removeAttribute("aria-keyshortcuts");
      });
    });
  }

  // A button, not a checkbox, so that "?" still closes the list while the switch has the focus.
  function shortcutSwitch() {
    var word = el("b", { "aria-hidden": "true" });
    var button = el("button", { type: "button", class: "btn btn-sm switch", role: "switch", "data-test": "shortcuts-switch" },
      [el("span", { text: "Single-key shortcuts" }), word]);
    function paint() {
      button.setAttribute("aria-checked", keysOn ? "true" : "false");
      word.textContent = keysOn ? "On" : "Off";
    }
    button.addEventListener("click", function () {
      keysOn = !keysOn;
      try {
        if (keysOn) window.localStorage.removeItem(KEYS_KEY); else window.localStorage.setItem(KEYS_KEY, "off");
      } catch (e) { /* storage blocked: the choice lasts for this page */ }
      paint();
      paintKeyHints();
    });
    paint();
    return button;
  }

  function showShortcuts() {
    var U = window.Shelf.ui;
    if (!U) return;
    if (help && help.isConnected) { help.close(); return; }
    help = U.dialog({
      title: "Keyboard shortcuts", test: "shortcuts",
      body: [
        el("dl", { class: "keys" }, SHORTCUTS.map(function (row) {
          return el("div", { "data-test": "shortcut" }, [el("dt", {}, row[0].map(function (k) { return el("kbd", { text: k }); })), el("dd", { text: row[1] })]);
        })),
        shortcutSwitch(),
        el("p", { class: "hint", text: "The switch covers /, ? and t. Shortcuts are also off while you type in a field." })
      ]
    });
  }

  // "/" belongs to the search box (js/ui.js) and Esc to whatever is open.
  function onShortcut(e) {
    if (!keysOn || e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    var at = document.activeElement;
    if (at && (/^(input|textarea|select)$/i.test(at.tagName) || at.isContentEditable)) return;
    if (e.key === "?") { e.preventDefault(); showShortcuts(); }
    else if (e.key === "t" || e.key === "T") {
      var button = document.querySelector('[data-test="theme-toggle"]');
      if (button) { e.preventDefault(); toggleTheme(button); }
    }
  }

  function footerTools() {
    var tools = [];
    if (canZoom()) {
      var size = el("button", {
        type: "button", class: "btn btn-sm", "data-test": "presenter-toggle", title: "Larger text and spacing, for a projector",
        "aria-pressed": document.documentElement.dataset.size === "large" ? "true" : "false", text: "Presenter"
      });
      size.addEventListener("click", function () { toggleSize(size); });
      tools.push(size);
    }
    if (window.Shelf.ui) {
      var keys = el("button", { type: "button", class: "btn btn-sm", "data-test": "shortcuts-open", "aria-keyshortcuts": keysOn ? "?" : null, text: "Keyboard shortcuts" });
      keys.addEventListener("click", showShortcuts);
      tools.push(keys);
    }
    return el("div", { class: "foot-tools" }, tools);
  }

  function svgNode(tag, attrs, children) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    appendChildren(node, children);
    return node;
  }

  function logo() {
    return svgNode("svg", { viewBox: "0 0 26 28", "aria-hidden": "true" }, [
      svgNode("path", { d: "M2 0v28M24 0v28", stroke: "currentColor", "stroke-width": "3.2" }),
      svgNode("rect", { x: 2, y: 7, width: 22, height: 5, fill: "var(--y)" }),
      svgNode("rect", { x: 2, y: 18, width: 22, height: 5, fill: "var(--y)" })
    ]);
  }

  // kind: "" amber, "live" green, "down" red. The word is always there, so colour is never the only signal.
  function led(kind, text, hook, title) {
    return el("span", { class: kind ? "led " + kind : "led", title: title, "data-test": hook }, [el("i"), el("span", {}, text)]);
  }

  function dataLed() {
    var title = "Data source: " + (IS_MOCK ? "sample files (mock mode)"
      : "live API" + (cfg.apiBase ? " at " + cfg.apiBase : ", same address as this page"));
    // Phones hide " data", so a word still names the state.
    var node = led(IS_MOCK ? "" : "live", IS_MOCK ? ["Mock", el("span", { class: "more", text: " data" })] : "Live", "led", title);
    node.setAttribute("role", "img"); // phones show only the lamp, so the name must not depend on the text
    node.setAttribute("aria-label", title);
    return node;
  }

  function buildHeader() {
    var themeBtn = el("button", { type: "button", class: "btn btn-sm", "data-test": "theme-toggle" });
    paintThemeButton(themeBtn);
    themeBtn.addEventListener("click", function () { toggleTheme(themeBtn); });
    var nav = el("nav", { class: "nav", "aria-label": "Pages", "data-test": "nav" }, PAGES.map(function (p) {
      return el("a", { href: p.file, "data-test": "nav-link" }, [icon(p.icon), el("span", { text: p.label })]);
    }));
    var header = el("header", { class: "hdr", "data-test": "header" }, el("div", { class: "wrap" }, [
      el("a", { class: "brand", href: "index.html", "aria-label": "Shelfwatch home" }, [logo(), el("span", { text: "Shelfwatch" })]),
      nav,
      el("div", { class: "hdr-tools" }, [dataLed(), themeBtn])
    ]));
    watchHeader(header);
    return header;
  }

  // Where CSS puts the nav on its own row (order: 3), the tools move before it, so Tab follows what is seen.
  function orderTools(header) {
    var wrap = header.firstChild, nav = wrap.querySelector(".nav"), tools = wrap.querySelector(".hdr-tools");
    var below = window.getComputedStyle(nav).order === "3";
    if (below === (tools.nextElementSibling === nav)) return;
    var had = document.activeElement;
    if (below) wrap.insertBefore(tools, nav); else wrap.appendChild(tools);
    if (tools.contains(had)) had.focus();
  }

  // Publishes the header height for sticky content below it; the shrinking itself is in js/motion.js.
  function watchHeader(header) {
    if (motion()) motion().headerScroll(header);
    window.addEventListener("resize", function () { orderTools(header); });
    if (window.ResizeObserver) {
      new ResizeObserver(function () {
        orderTools(header);
        document.documentElement.style.setProperty("--hdr-off", header.offsetHeight + "px");
      }).observe(header);
    }
  }

  // Motion for the page and for everything the pages add later.
  function wireMotion() {
    var m = motion();
    if (!m) return;
    function bind(root) {
      m.reveal(root);
      [[".btn-primary", m.magnetic], [".stat", m.tilt]].forEach(function (rule) {
        if (root.matches(rule[0])) rule[1](root);
        root.querySelectorAll(rule[0]).forEach(function (n) { rule[1](n); });
      });
    }
    bind(document.body);
    new MutationObserver(function (records) {
      records.forEach(function (r) {
        r.addedNodes.forEach(function (n) { if (n.nodeType === 1) bind(n); });
      });
    }).observe(document.body, { childList: true, subtree: true });
  }

  // On phones the nav scrolls sideways: bring the current tab into view without moving the page.
  function revealCurrentTab() {
    var nav = document.querySelector(".nav"), tab = nav && nav.querySelector('[aria-current="page"]');
    if (!tab || nav.scrollWidth <= nav.clientWidth) return;
    var shift = tab.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    nav.scrollLeft += shift / zoomOf(nav) - (nav.clientWidth - tab.offsetWidth) / 2;
  }

  function buildDisclaimer() {
    var strip = el("div", { class: "tape", role: "note", id: "disclaimer", "data-test": "disclaimer" }, [
      el("b", { text: "Simulated stock." }),
      el("span", { id: "disclaimer-text", "data-test": "disclaimer-text", text: FALLBACK_DISCLAIMER }),
      el("details", { "data-test": "disclaimer-why" }, [
        el("summary", { text: "Why?" }),
        el("span", {
          class: "hint", text: "The sales records never say how much was on the shelf. Stock is worked out from each " +
            "product's average weekly sales, unless you enter a real count in Inventory manager."
        })
      ])
    ]);
    if (window.ShelfApi) {
      window.ShelfApi.getDisclaimer().then(function (r) {
        if (r.ok && r.data && r.data.text) strip.querySelector("#disclaimer-text").textContent = r.data.text;
      }); // on failure keep the static wording
    }
    return strip;
  }

  // The routine route map. The first station of this page is the current one; its other stations are marked too.
  function buildRoute(file) {
    var current = 0;
    STATIONS.forEach(function (s, i) { if (!current && s.file === file) current = i + 1; });
    return el("ol", { class: "route", "data-test": "route" }, STATIONS.map(function (s, i) {
      var n = i + 1, here = n === current, also = !here && s.file === file;
      return el("li", {
        class: also ? "also" : null, "aria-current": here ? "step" : null,
        "data-test": here ? "route-current" : also ? "route-also" : "route-station"
      }, [
        here ? el("span", { class: "here", text: "You are here" }) : null,
        el("a", {
          href: s.file, "aria-current": here ? "page" : null,
          "aria-label": "Step " + n + ": " + s.label + (also ? " (also on this page)" : "")
        }, [el("i", { text: n }), el("span", { text: s.label })])
      ]);
    }));
  }

  // Only a published Kaggle page counts: the mock fixture carries placeholder addresses under /example/.
  function isPublishedUrl(url) {
    return /^https:\/\/(www\.)?kaggle\.com\/\S+$/.test(String(url || "")) && !/\/example\//.test(url);
  }

  // Uses only what /api/model-info holds. It has no last data week or forecast week (CR-006).
  function buildStampText(info) {
    var parts = ["Model " + (info.model_name || "n/a")];
    if (formatDate(info.trained_on) !== "n/a") parts.push("Training data: ends " + formatDate(info.trained_on));
    if (formatDate(info.test_start) !== "n/a") parts.push("Test data: from " + formatDate(info.test_start));
    return parts.join(" · ");
  }

  function healthLines() {
    var lamp = el("li", {}, led("", "Checking the API", "health-led"));
    var detail = el("li", { class: "muted stampline", "data-test": "health-detail", text: "GET /api/health" });
    if (window.ShelfApi) {
      var t0 = performance.now();
      window.ShelfApi.getHealth().then(function (r) {
        var ms = Math.round(performance.now() - t0);
        var h = r.data || {}, dbUp = h.status === "ok" && !!(h.database && h.database.connected);
        var kind = !r.ok ? "down" : IS_MOCK || !dbUp ? "" : "live";
        var text = !r.ok ? (IS_MOCK ? "Sample file missing" : "API not reachable")
          : IS_MOCK ? "Mock health response"
          : dbUp ? "API healthy" : "API up, database not connected";
        lamp.replaceChildren(led(kind, text, "health-led"));
        detail.textContent = "GET /api/health · " + (IS_MOCK ? "sample file" : ms + " ms");
      });
    }
    return [lamp, detail];
  }

  function buildFooter() {
    var docsHref = IS_MOCK ? "/docs" : String(cfg.apiBase || "").replace(/\/+$/, "") + "/docs";
    var kaggle = el("ul", { class: "kaggle", "data-test": "kaggle" }, el("li", { class: "muted", text: KAGGLE_PENDING }));
    var stamp = el("li", { class: "stampline", "data-test": "build-stamp", text: "Loading the model details..." });

    if (window.ShelfApi) window.ShelfApi.getModelInfo().then(function (r) {
      if (!r.ok) { stamp.textContent = "The model details could not be loaded."; return; }
      var info = r.data || {}, urls = info.kaggle || {};
      stamp.textContent = buildStampText(info);
      var links = KAGGLE_LINKS.filter(function (l) { return isPublishedUrl(urls[l[0]]); }).map(function (l) {
        return el("li", {}, el("a", { href: urls[l[0]], target: "_blank", rel: "noopener", text: l[1] }));
      });
      if (links.length < KAGGLE_LINKS.length) links.push(el("li", { class: "muted", text: KAGGLE_PENDING }));
      replace(kaggle, links);
    });

    function column(title, content) { return el("div", {}, [el("h2", { text: title }), content]); }

    return el("footer", { class: "foot", "data-test": "footer" }, [
      el("div", { class: "perf", "aria-hidden": "true" }),
      el("div", { class: "wrap" }, [
        column("About", el("p", { text: "Shelfwatch: weekly demand forecast and stockout risk for a retail inventory manager." })),
        column("Pages", el("ul", {}, PAGES.map(function (p) { return el("li", {}, el("a", { href: p.file, text: p.label })); }))),
        column("Model and data", [el("ul", {}, el("li", {}, el("a", { href: docsHref, text: "API documentation" }))), kaggle]),
        column("System", el("ul", {}, [
          healthLines(), stamp,
          el("li", {}, el("a", { href: "design-kit.html", "data-test": "design-kit-link", text: "Design kit" }))
        ])),
        footerTools()
      ])
    ]);
  }

  function init() {
    paintKeyHints();
    var file = currentFile();
    var top = document.getElementById("shell-top");
    var tape = document.getElementById("shell-tape");
    var route = document.getElementById("shell-route");
    var foot = document.getElementById("shell-foot");
    if (top) { top.replaceChildren(buildHeader()); setActiveNav(file); revealCurrentTab(); }
    if (tape) tape.replaceChildren(buildDisclaimer());
    if (route) route.replaceChildren(buildRoute(file));
    if (foot) foot.replaceChildren(buildFooter());
    if (top || foot) document.addEventListener("keydown", onShortcut);
    if (top || tape || route || foot) wireMotion(); // a page without the shell wires its own motion
  }

  // Added to window.Shelf, not replacing it: js/icons.js and js/motion.js may be there already.
  window.Shelf = Object.assign(window.Shelf || {}, {
    el: el,
    shortcutsOn: shortcutsOn,
    replace: replace,
    formatNumber: formatNumber,
    formatDate: formatDate,
    niceTicks: niceTicks,
    roundMax: roundMax,
    isPublishedUrl: isPublishedUrl,
    zoomOf: zoomOf
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
