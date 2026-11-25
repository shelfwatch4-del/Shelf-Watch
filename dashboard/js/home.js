/* Home page: headline, Action list and the shelf wall (FR-U-11, FR-U-12, FR-U-18, FR-U-21).
   Data comes only from ShelfApi.getRisk() (POST /api/risk). Risk class and action are read from the
   response; this file never works them out. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber;
  var DEFAULTS = { lead: 1, level: 95, stock: 3 };
  var MAX_WEEKS = 6;       // a full bin is 6 weeks of forecast sales
  var GROUPS = [
    { key: "ORDER_NOW", label: "Order now" },
    { key: "ORDER_SOON", label: "Order soon" },
    { key: "REVIEW_STOP", label: "Review to stop" },
    { key: "HOLD", label: "Hold" }
  ];
  var RISK_LABEL = { HIGH: "High risk", MEDIUM: "Medium risk", LOW: "Low risk" };
  var SVG_NS = "http://www.w3.org/2000/svg";
  var ICON_PATH = {
    HIGH: "M6 1 L11.5 11 H0.5 Z",                  // triangle
    MEDIUM: "M6 0.5 L11.5 6 L6 11.5 L0.5 6 Z",     // diamond
    LOW: "M6 0.5 A5.5 5.5 0 1 1 5.99 0.5 Z"        // circle
  };

  var $headline = document.getElementById("headline");
  var $subline = document.getElementById("subline");
  var $content = document.getElementById("page-content");

  var ui = {};            // element references, filled by build()
  var bins = {};          // product_id -> bin button
  var groupEls = {};      // action key -> {details, count, body}
  var order = null;       // product_id -> rank from getProducts (total_units order)
  var wallBuilt = false;
  var seq = 0;
  var lastSummaryText = "";

  /* ---------- small helpers ---------- */

  function plural(n, one, many) { return n === 1 ? one : many; }
  function money(v) { return "£" + fmt(v); }
  function clampPct(weeks) { return Math.max(0, Math.min(MAX_WEEKS, weeks)) / MAX_WEEKS * 100; }

  // Weeks of forecast sales for a quantity. A product forecast at zero is full if it has any stock.
  function weeks(qty, forecastWeekly) {
    if (!(forecastWeekly > 0)) return qty > 0 ? MAX_WEEKS : 0;
    return qty / forecastWeekly;
  }

  function icon(kind) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 12 12");
    svg.setAttribute("class", "ico i-" + kind);
    svg.setAttribute("aria-hidden", "true");
    var path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", ICON_PATH[kind]);
    svg.appendChild(path);
    return svg;
  }

  function predictUrl(id) { return "predict.html?product=" + encodeURIComponent(id); }

  /* ---------- controls ---------- */

  function slider(id, label, min, max, step, value) {
    var input = el("input", { type: "range", id: id, min: min, max: max, step: step, value: value });
    var out = el("output", { for: id });
    return { wrap: el("div", { class: "ctl" }, [el("label", { for: id, text: label }), out, input]), input: input, out: out };
  }

  function describe(c) {
    var v = Number(c.input.value);
    var text = c.fmt(v);
    c.out.textContent = text;
    c.input.setAttribute("aria-valuetext", text);
  }

  function params() {
    return {
      lead_time_weeks: Number(ui.lead.input.value),
      service_level: Number(ui.level.input.value) / 100,
      initial_stock_weeks: Number(ui.stock.input.value)
    };
  }

  function buildRail() {
    ui.lead = slider("ctl-lead", "How long a delivery takes", 1, 4, 1, DEFAULTS.lead);
    ui.lead.fmt = function (v) { return v + " " + plural(v, "week", "weeks"); };
    ui.level = slider("ctl-level", "Chance of not running out", 80, 99, 1, DEFAULTS.level);
    ui.level.fmt = function (v) { return v + " percent"; };
    ui.stock = slider("ctl-stock", "Starting stock in weeks of sales", 0.5, 8, 0.5, DEFAULTS.stock);
    ui.stock.fmt = function (v) { return fmt(v, v % 1 ? 1 : 0) + " " + plural(v, "week", "weeks"); };

    [ui.lead, ui.level, ui.stock].forEach(function (c) {
      describe(c);
      c.input.addEventListener("input", function () { describe(c); refresh(); });
    });

    var reset = el("button", { type: "button", class: "btn", text: "Reset", on: { click: function () {
      ui.lead.input.value = DEFAULTS.lead;
      ui.level.input.value = DEFAULTS.level;
      ui.stock.input.value = DEFAULTS.stock;
      [ui.lead, ui.level, ui.stock].forEach(describe);
      refresh();
    } } });

    return el("form", { class: "rail", "aria-label": "Simulation controls", on: { submit: function (e) { e.preventDefault(); } } }, [
      el("h3", { text: "What if" }),
      ui.lead.wrap, ui.level.wrap, ui.stock.wrap, reset
    ]);
  }

  /* ---------- action list ---------- */

  function buildActions() {
    ui.summary = el("p", { class: "live-summary", "aria-live": "polite", "aria-atomic": "true" });
    var list = el("div", { id: "action-groups" });
    GROUPS.forEach(function (g) {
      var count = el("span", { class: "num", text: "0" });
      var body = el("div");
      var details = el("details", { class: "agroup " + g.key }, [
        el("summary", {}, [count, el("span", { text: g.label })]),
        body
      ]);
      if (g.key !== "HOLD") details.setAttribute("open", "");
      groupEls[g.key] = { details: details, count: count, body: body, label: g.label };
      list.appendChild(details);
    });
    return el("section", { class: "panel actions", "aria-labelledby": "actions-h" }, [
      el("h2", { id: "actions-h", text: "Action list" }),
      ui.summary,
      list
    ]);
  }

  function actionRow(item) {
    var due = item.days_to_reorder;
    var days = due >= 999 ? "Not needed" : due <= 0 ? "Now" : fmt(due, 1) + " days";
    return el("tr", {}, [
      el("td", { class: "prod" }, [el("strong", { text: item.product_id }), el("small", { text: item.description || "" })]),
      el("td", { text: fmt(item.recommended_order_qty) }),
      el("td", { text: days }),
      el("td", { text: money(item.revenue_at_risk) }),
      el("td", {}, el("a", {
        href: predictUrl(item.product_id),
        text: "Predict",
        "aria-label": "Open Predict for " + item.product_id
      }))
    ]);
  }

  function renderActions(items, summary) {
    var by = {};
    GROUPS.forEach(function (g) { by[g.key] = []; });
    items.forEach(function (it) { if (by[it.action]) by[it.action].push(it); });

    var parts = [];
    GROUPS.forEach(function (g) {
      var rows = by[g.key].sort(function (a, b) {
        return (b.revenue_at_risk - a.revenue_at_risk) || (a.days_to_reorder - b.days_to_reorder);
      });
      var ref = groupEls[g.key];
      ref.count.textContent = String(rows.length);
      if (!rows.length) {
        ref.body.replaceChildren(el("p", { class: "none", text: "No products in this group." }));
      } else {
        ref.body.replaceChildren(el("div", { class: "scroll" }, el("table", {}, [
          el("thead", {}, el("tr", {}, ["Product", "Order quantity", "Days to reorder", "Revenue at risk", ""].map(function (h) {
            return el("th", { scope: "col", text: h });
          }))),
          el("tbody", {}, rows.map(actionRow))
        ])));
      }
      parts.push(rows.length + " " + g.label.toLowerCase());
    });

    var text = parts.join(", ") + ".";
    if (text !== lastSummaryText) { ui.summary.textContent = text; lastSummaryText = text; }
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

  function makeBin(it) {
    var btn = el("button", { type: "button", class: "bin", dataset: { id: it.product_id } }, [
      el("span", { class: "mine", text: "your stock", hidden: true }),
      el("span", { class: "tank" }, [el("i", { class: "fill" }), el("u", { class: "rp" }), el("u", { class: "lt" })]),
      el("span", { class: "lbl" }, [icon("HIGH"), icon("MEDIUM"), icon("LOW"), el("span", { text: it.product_id })])
    ]);
    return btn;
  }

  function paintBin(btn, it) {
    var fw = it.forecast_weekly;
    btn.className = "bin " + it.risk_level;
    btn.style.setProperty("--h", clampPct(weeks(it.on_hand, fw)) + "%");
    btn.style.setProperty("--lt", clampPct(weeks(it.forecast_lead_time, fw)) + "%");
    btn.style.setProperty("--rp", clampPct(weeks(it.reorder_point, fw)) + "%");
    var title = binTitle(it);
    btn.setAttribute("title", title);
    btn.setAttribute("aria-label", title);
    btn.querySelector(".mine").hidden = it.on_hand_source !== "user";
  }

  function sorted(items) {
    if (!order) return items.slice();
    return items.slice().sort(function (a, b) {
      var ra = order[a.product_id], rb = order[b.product_id];
      return (ra === undefined ? 1e9 : ra) - (rb === undefined ? 1e9 : rb);
    });
  }

  function sameProducts(items) {
    var keys = Object.keys(bins);
    return keys.length === items.length && items.every(function (it) { return bins[it.product_id]; });
  }

  function renderWall(items) {
    var firstPaint = !wallBuilt || !sameProducts(items);
    var list = sorted(items);

    if (firstPaint) {
      bins = {};
      ui.wall.classList.remove("live");
      var nodes = list.map(function (it, i) {
        var b = makeBin(it);
        b.style.setProperty("--d", Math.min(i * 20, 1200) + "ms");
        bins[it.product_id] = b;
        return b;
      });
      ui.wall.replaceChildren.apply(ui.wall, nodes);
      wallBuilt = true;
      // Paint the empty bins first, then set the values so the fill transitions in.
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          list.forEach(function (it) { paintBin(bins[it.product_id], it); });
          setTimeout(function () { ui.wall.classList.add("live"); }, 1200 + 700 + 50);
        });
      });
      return;
    }
    list.forEach(function (it) { paintBin(bins[it.product_id], it); });
  }

  /* ---------- data ---------- */

  function setStatus(node) { ui.status.replaceChildren.apply(ui.status, node ? [node] : []); }

  function renderAll(data) {
    var items = data.items || [];
    var s = data.summary || {};
    var m = items.length;
    var n = s.n_high || 0;

    $headline.textContent = n === 0
      ? "In this simulation, no product runs out before the next delivery."
      : "In this simulation, " + n + " of " + m + " " + plural(m, "product", "products") + " " +
        plural(n, "runs", "run") + " out before the next delivery.";
    $subline.textContent = (s.n_medium || 0) + " at medium risk and " + (s.n_low || 0) +
      " at low risk. Revenue at risk: " + money(s.total_revenue_at_risk) + ".";

    renderActions(items, s);
    renderWall(items);
  }

  async function refresh() {
    var mine = ++seq;
    ui.wall.setAttribute("aria-busy", "true");
    var res = await ShelfApi.getRisk(params());
    if (res.aborted || mine !== seq) return;
    ui.wall.removeAttribute("aria-busy");

    if (!res.ok) {
      if (!wallBuilt) $headline.textContent = "The shelf could not be loaded.";
      setStatus(Shelf.renderState({ error: res.error || true }, refresh));
      return;
    }
    setStatus(null);
    renderAll(res.data);
  }

  /* ---------- links ---------- */

  function fillLinks() {
    var cfg = window.SHELFWATCH || {};
    var docsHref = cfg.apiBase === "mock" ? "/docs" : String(cfg.apiBase || "").replace(/\/+$/, "") + "/docs";
    var list = document.getElementById("home-links");
    var note = document.getElementById("home-links-note");
    var docsLi = list.querySelector('[data-key="docs"]');
    docsLi.replaceChildren(el("a", { href: docsHref, text: "API documentation" }));

    ShelfApi.getModelInfo().then(function (r) {
      if (!r.ok) { note.textContent = "The Kaggle links could not be loaded because the API is not reachable."; return; }
      var k = (r.data && r.data.kaggle) || {};
      var missing = 0;
      ["model_url", "notebook_url", "dataset_url"].forEach(function (key) {
        var li = list.querySelector('[data-key="' + key + '"]');
        if (k[key]) li.replaceChildren(el("a", { href: k[key], target: "_blank", rel: "noopener", text: li.textContent }));
        else missing++;
      });
      note.textContent = missing ? "Some Kaggle links are not published yet." : "";
    });
  }

  /* ---------- start ---------- */

  function build() {
    ui.status = el("div", { id: "status" });
    ui.wall = el("div", { class: "wall", id: "wall", role: "group", "aria-label": "Shelf: one bin per product" });

    // One click listener for every bin. Bins are buttons, so Enter and Space also fire click.
    ui.wall.addEventListener("click", function (e) {
      var bin = e.target.closest(".bin");
      if (bin && ui.wall.contains(bin)) window.location.href = predictUrl(bin.dataset.id);
    });

    var key = el("div", { class: "key" }, [
      el("span", { class: "k-HIGH" }, [icon("HIGH"), "High risk"]),
      el("span", { class: "k-MEDIUM" }, [icon("MEDIUM"), "Medium risk"]),
      el("span", { class: "k-LOW" }, [icon("LOW"), "Low risk"]),
      el("span", {}, [el("s", { class: "k-rp" }), "Reorder point"]),
      el("span", {}, [el("s", { class: "k-lt" }), "Demand while the delivery is on its way"])
    ]);

    var shelf = el("section", { "aria-labelledby": "shelf-h" }, [
      el("h2", { id: "shelf-h", class: "shelf-title", text: "The shelf" }),
      el("div", { class: "shelf-layout" }, [
        buildRail(),
        el("div", {}, [
          ui.wall, key,
          el("p", { class: "key", text: "Each bin is one product, filled to its stock in weeks of sales (up to 6). Bins are ordered by total units sold. Select a bin to open its forecast." })
        ])
      ])
    ]);

    $content.replaceChildren(ui.status, buildActions(), shelf);
    setStatus(Shelf.renderState({ loading: "Loading the shelf..." }));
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
