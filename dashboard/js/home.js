/* Home page: headline, stat strip, controls, pick list and the shelf wall (FR-U-11, FR-U-12, FR-U-18, FR-U-21).
   Data comes only from ShelfApi.getRisk() (POST /api/risk). Risk class and action are read from the
   response; this file never works them out. Built with the kit (Shelf.ui, Shelf.pict), so index.html has body.kit. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber, U = Shelf.ui, P = Shelf.pict, M = Shelf.motion, icon = Shelf.icon;
  var DEFAULTS = { lead: 1, level: 95, stock: 3 };
  var MAX_WEEKS = 6;       // a full bin is 6 weeks of forecast sales
  var GROUPS = [
    { key: "ORDER_NOW", label: "Order now", tone: "now" },
    { key: "ORDER_SOON", label: "Order soon", tone: "soon" },
    { key: "REVIEW_STOP", label: "Review to stop" },
    { key: "HOLD", label: "Hold" }
  ];
  var RISK_LABEL = { HIGH: "High risk", MEDIUM: "Medium risk", LOW: "Low risk" };
  var RISK_ICON = { HIGH: "tri", MEDIUM: "dia", LOW: "dot" };   // triangle, diamond, circle
  var RISK_RANK = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  var KAGGLE_PENDING = "Kaggle links appear once published";
  var PAD = 8;             // smallest gap between a bin's label card and the screen edge

  var $headline = document.getElementById("headline-text");
  var $drawn = document.getElementById("headline-drawn");
  var $live = document.getElementById("headline-live");
  var $subline = document.getElementById("subline");
  var $content = document.getElementById("page-content");

  var ui = {};            // element references, filled by build()
  var bins = {};          // product_id -> bin button
  var groupEls = {};      // action key -> {details, count, body}
  var order = null;       // product_id -> rank from getProducts (total_units order)
  var wallBuilt = false;
  var painted = false;    // the first answer has been drawn: from now on numbers change without counting up
  var seq = 0;
  var lastSummaryText = "";
  var lastHeadline = "";
  var lastItems = [];
  var sortMode = "units";
  var riskFilter = [];

  /* ---------- small helpers ---------- */

  function plural(n, one, many) { return n === 1 ? one : many; }
  function money(v) { return "£" + fmt(v); }
  function clampPct(weeks) { return Math.max(0, Math.min(MAX_WEEKS, weeks)) / MAX_WEEKS * 100; }

  // Weeks of forecast sales for a quantity. A product forecast at zero is full if it has any stock.
  function weeks(qty, forecastWeekly) {
    if (!(forecastWeekly > 0)) return qty > 0 ? MAX_WEEKS : 0;
    return qty / forecastWeekly;
  }

  // Next animation frame. A hidden or throttled page may never get one, so a timer runs it anyway.
  function frame(fn) {
    var done = false;
    function go() { if (!done) { done = true; fn(); } }
    requestAnimationFrame(go);
    setTimeout(go, 80);
  }

  function predictUrl(id) { return "predict.html?product=" + encodeURIComponent(id); }

  /* ---------- controls ---------- */

  // The kit slider writes a fixed unit; a week is "1 week" but "2 weeks".
  function relabel(node, unit) {
    var v = Number(node.input.value), word = plural(v, "week", "weeks"), small = node.querySelector("output small");
    if (unit !== "weeks") return;
    if (small) small.textContent = " " + word;
    node.input.setAttribute("aria-valuetext", fmt(v, v % 1 ? 1 : 0) + " " + word);
  }

  function params() {
    return {
      lead_time_weeks: Number(ui.lead.input.value),
      service_level: Number(ui.level.input.value) / 100,
      initial_stock_weeks: Number(ui.stock.input.value)
    };
  }

  function buildControls() {
    function make(o) {
      var node = U.slider(Object.assign({ onInput: function () { relabel(node, o.unit); refresh(); } }, o));
      relabel(node, o.unit);
      return node;
    }
    ui.lead = make({ id: "ctl-lead", label: "How long a delivery takes", icon: "truck", min: 1, max: 4, step: 1, value: DEFAULTS.lead, unit: "weeks", ticks: [1, 2, 3, 4] });
    ui.level = make({ id: "ctl-level", label: "Chance of not running out", icon: "target", min: 80, max: 99, step: 1, value: DEFAULTS.level, unit: "%", ticks: [80, 90, 95, 99] });
    ui.stock = make({ id: "ctl-stock", label: "Starting stock in weeks of sales", icon: "boxes", min: 0.5, max: 8, step: 0.5, value: DEFAULTS.stock, unit: "weeks", ticks: [0.5, 2, 4, 6, 8] });

    var reset = U.button({ kind: "small", icon: "refresh", text: "Reset", test: "reset", onClick: function () {
      ui.lead.set(DEFAULTS.lead); ui.level.set(DEFAULTS.level); ui.stock.set(DEFAULTS.stock);
      relabel(ui.lead, "weeks"); relabel(ui.stock, "weeks");
      refresh();
    } });

    var form = el("form", { "aria-label": "Simulation controls", on: { submit: function (e) { e.preventDefault(); } } }, [ui.lead, ui.level, ui.stock, reset]);
    return el("div", { class: "hm-ctl" }, U.card({ loc: "H1-01", title: "What if", body: form, source: false }));
  }

  /* ---------- stat strip ---------- */

  function statSpecs(s, m, p) {
    var of = "of " + m + " " + plural(m, "product", "products");
    return [
      { label: "High risk", icon: "tri", value: s.n_high || 0, note: of },
      { label: "Medium risk", icon: "dia", value: s.n_medium || 0, note: of },
      { label: "Low risk", icon: "dot", value: s.n_low || 0, note: of },
      { label: "Revenue at risk", value: s.total_revenue_at_risk || 0, prefix: "£", accent: true, note: "in this simulation" },
      { label: "Lead time in use", icon: "truck", value: p.lead_time_weeks, unit: plural(p.lead_time_weeks, "week", "weeks"), note: "from the delivery slider" }
    ];
  }

  function renderStats(s, m) {
    var specs = statSpecs(s, m, params());
    if (!ui.strip) {
      ui.strip = U.statStrip(specs);
      ui.stats.replaceChildren(ui.strip);
      return;
    }
    // Same tiles, new numbers: no count-up on every slider move.
    Array.prototype.forEach.call(ui.strip.children, function (tile, i) {
      var spec = specs[i], drawn = tile.querySelector('[data-test="stat-drawn"]'), unit = spec.unit ? tile.querySelector(".val small") : null;
      tile.querySelector('[data-test="stat-value"]').textContent = (spec.prefix || "") + U.num(spec.value) + (spec.unit ? " " + spec.unit : "");
      drawn.textContent = U.num(spec.value);
      drawn.dataset.count = spec.value;
      if (unit) unit.textContent = spec.unit;
      tile.querySelector(".note").textContent = spec.note;
    });
  }

  /* ---------- pick list ---------- */

  // A few small cartons beside the number (one carton is 100 units from 300 units up, else 10); the number is the answer.
  function miniCartons(qty) {
    var per = qty >= 300 ? 100 : 10, n = Math.max(0, Math.ceil(qty / per)), shown = Math.min(n, 5);
    var kids = [];
    for (var i = 0; i < shown; i++) kids.push(icon("carton"));
    if (n > shown) kids.push(el("span", { text: "+" + (n - shown) }));
    return el("span", { class: "hm-mini", "aria-hidden": "true", "data-test": "mini-cartons" }, kids);
  }

  function buildPick() {
    ui.summary = el("p", { class: "headline", "aria-live": "polite", "aria-atomic": "true", "data-test": "pick-summary" });
    var list = el("div", { id: "action-groups", "data-test": "pick-list" });
    GROUPS.forEach(function (g) {
      var count = el("span", { class: "n", "data-test": "group-count", text: "0" });
      var body = el("div");
      var details = el("details", { class: "hm-group", "data-test": "group", dataset: { action: g.key } }, [
        el("summary", {}, [U.stamp(g.key), count, icon("chev")]),
        body
      ]);
      if (g.key !== "HOLD") details.setAttribute("open", "");
      groupEls[g.key] = { details: details, count: count, body: body, label: g.label, tone: g.tone };
      list.appendChild(details);
    });

    // One listener pair for every row. A row opens its forecast; a link or button inside keeps its own job.
    function open(row) { window.location.href = predictUrl(row.dataset.id); }
    list.addEventListener("click", function (e) {
      var row = e.target.closest("tr[data-id]");
      if (row && !e.target.closest("a, button")) open(row);
    });
    list.addEventListener("keydown", function (e) {
      var row = e.target.closest && e.target.closest("tr[data-id]");
      if (!row || e.target !== row || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      open(row);
    });

    ui.pickState = el("div");
    ui.pickData = el("div", { hidden: true }, list);
    return el("div", { class: "hm-pick" }, U.card({ loc: "H1-02", title: "What to order", body: [ui.summary, ui.pickState, ui.pickData], source: "POST /api/risk" }));
  }

  function actionRow(item, tone, maxRev) {
    var due = item.days_to_reorder;
    var days = due >= 999 ? "Not needed" : due <= 0 ? "Now" : fmt(due, 1) + " days";
    var share = maxRev > 0 ? Math.max(0, Math.min(1, item.revenue_at_risk / maxRev)) * 100 : 0;
    var id = item.product_id;
    return el("tr", { tabindex: "0", "data-test": "pick-row", dataset: { id: id, risk: item.risk_level || "" } }, [
      el("td", { class: "cd", "data-label": "Product" }, U.code(id)),
      el("td", { class: "nm", "data-label": "Name" }, el("span", { text: item.description || "" })),
      el("td", { class: "num", "data-label": "Order quantity (units)" }, el("span", { class: "hm-qty" }, [el("b", { text: fmt(item.recommended_order_qty) }), miniCartons(item.recommended_order_qty)])),
      el("td", { "data-label": "Days to reorder" }, el("span", { class: "hm-due" + (tone ? " " + tone : ""), text: days })),
      el("td", { class: "num", "data-label": "Revenue at risk" }, el("span", { class: "cellbar", "data-test": "bar" }, [
        el("i", { "aria-hidden": "true" }, el("b", { style: "--w:" + share.toFixed(1) + "%" })), el("span", { text: money(item.revenue_at_risk) })
      ])),
      el("td", { class: "go-cell" }, el("a", { class: "go", href: predictUrl(id), "data-test": "go", "aria-label": "Open Predict for " + id }, ["Forecast", icon("arrow")]))
    ]);
  }

  var HEADS = [["Product", ""], ["Name", ""], ["Order quantity (units)", "num"], ["Days to reorder", ""], ["Revenue at risk", "num"], ["", ""]];

  function renderActions(items) {
    var by = {}, maxRev = 0;
    GROUPS.forEach(function (g) { by[g.key] = []; });
    items.forEach(function (it) {
      if (by[it.action]) by[it.action].push(it);
      maxRev = Math.max(maxRev, Number(it.revenue_at_risk) || 0);
    });

    var parts = [];
    GROUPS.forEach(function (g) {
      var rows = by[g.key].sort(function (a, b) {
        return (b.revenue_at_risk - a.revenue_at_risk) || (a.days_to_reorder - b.days_to_reorder);
      });
      var ref = groupEls[g.key];
      ref.count.textContent = String(rows.length);
      if (!rows.length) {
        ref.body.replaceChildren(el("p", { class: "hm-none", text: "No products in this group." }));
      } else {
        ref.body.replaceChildren(el("table", { class: "docket", "data-test": "docket" }, [
          el("caption", { class: "sr", text: g.label + ": products, highest revenue at risk first." }),
          el("thead", {}, el("tr", {}, HEADS.map(function (h) {
            return el("th", { scope: "col", class: h[1] || null, text: h[0] || null }, h[0] ? null : el("span", { class: "sr", text: "Open forecast" }));
          }))),
          el("tbody", {}, rows.map(function (it) { return actionRow(it, ref.tone, maxRev); }))
        ]));
      }
      parts.push(rows.length + " " + g.label.toLowerCase());
    });

    var text = parts.join(", ") + ".";
    if (text !== lastSummaryText) { ui.summary.textContent = text; lastSummaryText = text; }
    applyFilter();
  }

  /* ---------- shelf wall ---------- */

  function binTitle(it) {
    var cover = weeks(it.on_hand, it.forecast_weekly);
    var need = weeks(it.forecast_lead_time, it.forecast_weekly);
    return it.product_id + (it.description ? " " + it.description : "") + ". " +
      (RISK_LABEL[it.risk_level] || it.risk_level) + ": stock covers " + fmt(cover, 1) +
      " weeks of sales, the delivery needs " + fmt(need, 1) + "." +
      (it.on_hand_source === "user" ? " Your stock figure." : "");
  }

  // The class is the one the API returned; a value this page does not know leaves the bin neutral (Shelf.pict.shelfBin).
  function paintBin(btn, it) {
    var fw = it.forecast_weekly;
    btn.paint({
      risk: it.risk_level,
      fill: clampPct(weeks(it.on_hand, fw)),
      need: clampPct(weeks(it.forecast_lead_time, fw)),
      reorder: clampPct(weeks(it.reorder_point, fw)),
      title: binTitle(it),
      tip: [it.product_id + (it.description ? " " + it.description : ""),
        "Cover: " + fmt(weeks(it.on_hand, fw), 1) + " weeks (delivery needs " + fmt(weeks(it.forecast_lead_time, fw), 1) + ")",
        RISK_LABEL[it.risk_level] || "Risk not known"],
      mine: it.on_hand_source === "user"
    });
  }

  function sorted(items) {
    var rank = function (it) { var r = order ? order[it.product_id] : undefined; return r === undefined ? 1e9 : r; };
    return items.slice().sort(function (a, b) {
      if (sortMode === "risk") {
        var d = (RISK_RANK[a.risk_level] === undefined ? 3 : RISK_RANK[a.risk_level]) - (RISK_RANK[b.risk_level] === undefined ? 3 : RISK_RANK[b.risk_level]);
        if (d) return d;
      }
      return rank(a) - rank(b);
    });
  }

  function sameProducts(items) {
    var keys = Object.keys(bins);
    return keys.length === items.length && items.every(function (it) { return bins[it.product_id]; });
  }

  // Risk chips pressed: bins and pick-list rows of the other classes dim. None pressed: nothing dims.
  function applyFilter() {
    var on = riskFilter.length > 0;
    function mark(node, risk) { node.classList.toggle("dim", on && riskFilter.indexOf(risk) < 0); }
    lastItems.forEach(function (it) { if (bins[it.product_id]) mark(bins[it.product_id], it.risk_level); });
    Array.prototype.forEach.call(ui.pick.querySelectorAll("tr[data-id]"), function (tr) { mark(tr, tr.dataset.risk); });
  }

  function renderWall(items) {
    var firstPaint = !wallBuilt || !sameProducts(items);
    var list = sorted(items);

    if (firstPaint) {
      var made = bins = {};
      ui.wall.classList.remove("live");
      var nodes = list.map(function (it, i) {
        var b = P.shelfBin(it.product_id);
        b.style.setProperty("--d", Math.min(i * 20, 1200) + "ms");
        made[it.product_id] = b;
        return b;
      });
      ui.wall.replaceChildren.apply(ui.wall, nodes);
      wallBuilt = true;
      // Paint the empty bins first, then set the values so the fill transitions in.
      frame(function () {
        frame(function () {
          if (bins !== made) return;   // the set of products changed meanwhile: the newer build paints itself
          list.forEach(function (it) { paintBin(made[it.product_id], it); });
          applyFilter();
          setTimeout(function () { if (bins === made) ui.wall.classList.add("live"); }, 1200 + 700 + 50);
        });
      });
      return;
    }
    list.forEach(function (it) { paintBin(bins[it.product_id], it); });
    ui.wall.replaceChildren.apply(ui.wall, list.map(function (it) { return bins[it.product_id]; }));
    applyFilter();
  }

  // Keeps a bin's label card on the screen: slides it sideways, or opens it under the bin when there is no room above.
  function placeTip(bin) {
    var tip = bin.querySelector(".tip");
    if (!tip || tip.hidden) return;
    frame(function () {
      tip.classList.remove("below");
      tip.style.removeProperty("--dx");
      var r = tip.getBoundingClientRect(), vw = document.documentElement.clientWidth;
      if (!r.width) return;   // not shown (the pointer left, or the bin lost focus)
      var dx = r.left < PAD ? PAD - r.left : r.right > vw - PAD ? vw - PAD - r.right : 0;
      if (dx) tip.style.setProperty("--dx", Math.round(dx / Shelf.zoomOf(bin)) + "px");
      var head = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hdr-h")) || 0;
      if (r.top < head + PAD) tip.classList.add("below");
    });
  }

  function buildWall() {
    ui.wall = el("div", { class: "hm-wall", id: "wall", role: "group", "aria-label": "Shelf: one bin per product", "data-test": "wall" });

    // One click listener for every bin. Bins are buttons, so Enter and Space also fire click.
    ui.wall.addEventListener("click", function (e) {
      var bin = e.target.closest(".bin");
      if (bin && ui.wall.contains(bin)) window.location.href = predictUrl(bin.dataset.id);
    });
    ["mouseover", "focusin"].forEach(function (name) {
      ui.wall.addEventListener(name, function (e) {
        var bin = e.target.closest && e.target.closest(".bin");
        if (bin && ui.wall.contains(bin)) placeTip(bin);
      });
    });

    var chips = U.filterChips({
      label: "Filter the shelf by risk",
      items: ["HIGH", "MEDIUM", "LOW"].map(function (k) {
        return { key: k, label: RISK_LABEL[k], glyph: el("span", { class: "hm-gl " + k }, icon(RISK_ICON[k])) };
      }),
      onChange: function (keys) { riskFilter = keys; applyFilter(); }
    });
    var sort = U.segmented({
      label: "Sort the shelf by", value: sortMode, options: [{ value: "units", label: "Units" }, { value: "risk", label: "Risk" }],
      onChange: function (v) { sortMode = v; if (lastItems.length) renderWall(lastItems); }
    });

    var marks = el("div", { class: "hm-marks" }, [
      el("span", {}, [el("s", { class: "k-rp" }), "Reorder point"]),
      el("span", {}, [el("s", { class: "k-lt" }), "Demand while the delivery is on its way"])
    ]);
    ui.shelfLine = el("p", { class: "headline", "data-test": "shelf-headline" });
    ui.wallState = el("div");
    ui.wallData = el("div", { hidden: true }, [
      ui.shelfLine,
      el("div", { class: "hm-bar" }, [chips, el("div", {}, [el("span", { class: "hint", text: "Sort by" }), sort])]),
      ui.wall, marks,
      el("p", { class: "hint", text: "A bin fills with weeks of stock (up to 6). Select one for its forecast; a risk chip dims the rest." })
    ]);
    return U.card({ loc: "H1-03", title: "The shelf", body: [ui.wallState, ui.wallData], source: "POST /api/risk" });
  }

  /* ---------- data ---------- */

  function setStatus(node) { ui.status.replaceChildren.apply(ui.status, node ? [node] : []); }

  // Before the first answer, the stat strip, the pick list and the shelf each show their own loading or error state.
  function eachPart(kind, text) {
    [[ui.stats, "totals"], [ui.pickState, "pick list"], [ui.wallState, "shelf"]].forEach(function (p) {
      p[0].replaceChildren(U.state(kind === "error" ? { kind: kind, text: text, action: refresh } : { kind: kind, title: "Loading the " + p[1] + "..." }));
    });
  }

  function showHeadline(text, n, m) {
    $headline.textContent = text;
    if (!painted && n > 0) {
      var rest = " of " + m + " " + plural(m, "product", "products") + " " + plural(n, "runs", "run") + " out before the next delivery.";
      var num = el("span", { "data-test": "headline-n", text: String(n) });
      $drawn.replaceChildren("In this simulation, ", num, rest);
      if (M) M.countUp(num, { to: n, decimals: 0 });
    } else {
      $drawn.textContent = text;
    }
    if (painted && text !== lastHeadline) $live.textContent = text;
    lastHeadline = text;
  }

  function renderAll(data) {
    var items = data.items || [];
    var s = data.summary || {};
    var m = items.length;
    var n = s.n_high || 0;

    var text = !m ? "In this simulation, there are no products on the shelf." : n === 0
      ? "In this simulation, no product runs out before the next delivery."
      : "In this simulation, " + n + " of " + m + " " + plural(m, "product", "products") + " " +
        plural(n, "runs", "run") + " out before the next delivery.";
    showHeadline(text, n, m);
    $subline.textContent = !m ? "" : (s.n_medium || 0) + " at medium risk and " + (s.n_low || 0) +
      " at low risk. Revenue at risk: " + money(s.total_revenue_at_risk) + ".";

    lastItems = items;
    renderStats(s, m);
    [[ui.pickState, ui.pickData, "No products to order"], [ui.wallState, ui.wallData, "No bins to show"]].forEach(function (p) {
      p[0].replaceChildren.apply(p[0], m ? [] : [U.state({ kind: "empty", title: p[2], text: "The risk check returned no products." })]);
      p[1].hidden = !m;
    });
    painted = true;
    if (!m) {
      // Nothing old stays behind the empty states, and the next products build the shelf again.
      ui.summary.textContent = lastSummaryText = "";
      GROUPS.forEach(function (g) { groupEls[g.key].body.replaceChildren(); });
      ui.wall.replaceChildren();
      bins = {};
      wallBuilt = false;
      return;
    }
    ui.shelfLine.textContent = "Of " + fmt(m) + " " + plural(m, "bin", "bins") + ", " + fmt(n) + " " + plural(n, "is", "are") + " high risk and " + fmt(s.n_medium || 0) + " medium.";
    renderActions(items);
    renderWall(items);
  }

  async function refresh() {
    var mine = ++seq;
    ui.wall.setAttribute("aria-busy", "true");
    if (!painted) eachPart("loading");
    var res = await ShelfApi.getRisk(params());
    if (res.aborted || mine !== seq) return;
    ui.wall.removeAttribute("aria-busy");

    if (!res.ok) {
      var why = res.error || "The data could not be loaded. Check that the API is running, then try again.";
      if (!painted) { showHeadline("The shelf could not be loaded.", 0, 0); eachPart("error", why); }
      // Once there are figures they stay, with one message and one Retry above them.
      else setStatus(U.state({ kind: "error", title: "The figures could not be updated", text: why, action: refresh }));
      return;
    }
    setStatus(null);
    renderAll(res.data);
  }

  /* ---------- links ---------- */

  // Same rule as the footer: only a published Kaggle page is a link; a placeholder stays plain text.
  function fillLinks() {
    var cfg = window.SHELFWATCH || {};
    var docsHref = cfg.apiBase === "mock" ? "/docs" : String(cfg.apiBase || "").replace(/\/+$/, "") + "/docs";
    var list = document.getElementById("home-links");
    var note = document.getElementById("home-links-note");
    var docsLi = list.querySelector('[data-key="docs"]');
    docsLi.replaceChildren(el("a", { href: docsHref, text: "API documentation" }));
    note.textContent = KAGGLE_PENDING;
    var box = note.parentNode.appendChild(el("div"));   // the failure and its Retry

    function load() {
      ShelfApi.getModelInfo().then(function (r) {
        if (!r.ok) {
          note.textContent = "";
          box.replaceChildren(U.state({ kind: "error", text: "The Kaggle links could not be loaded because the API is not reachable.", action: function () {
            box.replaceChildren(U.state({ kind: "loading", title: "Loading the links..." }));
            load();
          } }));
          return;
        }
        box.replaceChildren();
        var k = (r.data && r.data.kaggle) || {};
        var missing = 0;
        ["model_url", "notebook_url", "dataset_url"].forEach(function (key) {
          var li = list.querySelector('[data-key="' + key + '"]');
          if (Shelf.isPublishedUrl(k[key])) li.replaceChildren(el("a", { href: k[key], target: "_blank", rel: "noopener", text: li.textContent }));
          else { missing++; li.classList.add("muted"); }
        });
        note.textContent = missing ? KAGGLE_PENDING : "";
      });
    }
    load();
  }

  /* ---------- start ---------- */

  function build() {
    ui.status = el("div", { id: "status" });
    ui.stats = el("div", { class: "hm-stats", "data-test": "stat-strip" });
    ui.pick = buildPick();
    $content.replaceChildren(
      ui.status,
      ui.stats,
      el("div", { class: "hm-grid" }, [buildControls(), ui.pick]),
      el("div", { class: "hm-section" }, buildWall())
    );
    eachPart("loading");
  }

  async function start() {
    build();
    fillLinks();
    var p = await ShelfApi.getProducts();
    if (p.ok && Array.isArray(p.data)) {
      order = {};
      p.data.forEach(function (row, i) { order[row.product_id] = i; });
    }
    refresh();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
