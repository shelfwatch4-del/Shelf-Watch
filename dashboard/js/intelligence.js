/* Product intelligence page: searchable, filterable, sortable table of product profiles,
   a distribution strip of the real class counts, and a detail panel with bought-together
   companions. All data comes from ShelfApi (js/api.js); nothing is invented here. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber;
  var root = document.getElementById("page-content");

  // The classification dimensions. Chips and the strip are built from the values found in the data.
  var DIMS = [
    { key: "pattern_class", label: "Demand pattern" },
    { key: "abc_class", label: "ABC class" },
    { key: "xyz_class", label: "XYZ class" },
    { key: "lifecycle_stage", label: "Lifecycle stage" }
  ];
  var FILTER_DIMS = ["pattern_class", "abc_class", "lifecycle_stage"];

  var COLUMNS = [
    { key: "product_id", label: "Code", type: "text" },
    { key: "description", label: "Product", type: "text" },
    { key: "pattern_class", label: "Pattern", type: "text" },
    { key: "abc_class", label: "ABC", type: "text" },
    { key: "xyz_class", label: "XYZ", type: "text" },
    { key: "lifecycle_stage", label: "Lifecycle", type: "text" },
    { key: "return_rate", label: "Return rate", type: "pct" },
    { key: "export_share", label: "Export share", type: "pct" },
    { key: "revenue_share", label: "Revenue share", type: "pct" }
  ];

  // Plain-words meanings. A value not listed here is shown as it is, without a made-up explanation.
  var MEANING = {
    pattern_class: {
      smooth: "sells steadily, week after week, in similar amounts",
      erratic: "sells most weeks, but the amount swings a lot",
      intermittent: "sells in only some weeks, in similar amounts when it does",
      lumpy: "sells in only some weeks, in very different amounts"
    },
    abc_class: {
      A: "one of the products bringing in the most revenue",
      B: "a mid-range revenue product",
      C: "a lower-revenue product"
    },
    xyz_class: {
      X: "demand is steady and easy to forecast",
      Y: "demand varies moderately",
      Z: "demand is hard to forecast"
    },
    lifecycle_stage: {
      growing: "sales are rising",
      mature: "sales are steady",
      declining: "sales are falling"
    }
  };

  var state = {
    rows: [], query: "", filters: {}, sortKey: "revenue_share", sortDir: "desc",
    selected: null, detailRequest: 0, regions: null
  };
  FILTER_DIMS.forEach(function (k) { state.filters[k] = {}; });

  /* ---------- helpers ---------- */

  function missing(v) { return v === null || v === undefined || v === "" || (typeof v === "number" && !isFinite(v)); }

  function pct(v) {
    if (missing(v)) return "n/a";
    var p = Number(v) * 100;
    if (p > 0 && p < 0.05) return "<0.1%";
    return fmt(p, 1) + "%";
  }

  function text(v) { return missing(v) ? "n/a" : String(v); }

  function productUrl(id) { return "predict.html?product=" + encodeURIComponent(id); }

  function valuesOf(key) {
    var seen = {};
    state.rows.forEach(function (r) { if (!missing(r[key])) seen[r[key]] = (seen[r[key]] || 0) + 1; });
    return Object.keys(seen).sort().map(function (v) { return { value: v, count: seen[v] }; });
  }

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    var rows = state.rows.filter(function (r) {
      if (q && String(r.product_id).toLowerCase().indexOf(q) < 0 && String(r.description || "").toLowerCase().indexOf(q) < 0) return false;
      return FILTER_DIMS.every(function (k) {
        var chosen = Object.keys(state.filters[k]);
        return !chosen.length || chosen.indexOf(String(r[k])) >= 0;
      });
    });
    var col = COLUMNS.filter(function (c) { return c.key === state.sortKey; })[0];
    var dir = state.sortDir === "asc" ? 1 : -1;
    rows.sort(function (a, b) {
      var x = a[col.key], y = b[col.key];
      if (missing(x) && missing(y)) return 0;
      if (missing(x)) return 1;           // missing values always last
      if (missing(y)) return -1;
      var c = col.type === "text"
        ? String(x).localeCompare(String(y), "en", { numeric: true, sensitivity: "base" })
        : Number(x) - Number(y);
      return c ? c * dir : String(a.product_id).localeCompare(String(b.product_id), "en", { numeric: true });
    });
    return rows;
  }

  /* ---------- distribution strip ---------- */

  function buildStrip() {
    var total = state.rows.length;
    var groups = DIMS.map(function (d) {
      var vals = valuesOf(d.key);
      var rows = vals.map(function (v) {
        var share = total ? v.count / total : 0;
        return el("li", { class: "cls-row", "data-test": "class-row", title: v.value + ": " + v.count + " of " + total + " (" + Math.round(share * 100) + "%)" }, [
          el("span", { class: "cls-name", "data-test": "class-name", text: v.value }),
          el("span", { class: "cls-track", "data-test": "class-track", "aria-hidden": "true" },
            el("span", { class: "cls-fill", "data-test": "class-fill", style: "--w:" + (share * 100).toFixed(2) + "%" })),
          el("span", { class: "cls-count", "data-test": "class-count", text: String(v.count) })
        ]);
      });
      return el("div", { class: "cls-group", "data-test": "class-group" }, [el("h3", { "data-test": "class-title", text: d.label }), el("ul", { class: "cls-rows" }, rows)]);
    });
    return el("section", { class: "panel", "data-test": "class-panel", "aria-labelledby": "dist-h" }, [
      el("h2", { id: "dist-h", text: "Products by class" }),
      el("div", { class: "cls-grid", "data-test": "class-grid" }, groups),
      el("p", { class: "note cls-note", "data-test": "class-note", text: "Counts across all " + fmt(total) + " products, before any filter. A full bar is all " + fmt(total) + " products." })
    ]);
  }

  /* ---------- controls ---------- */

  function buildControls() {
    var search = el("input", { type: "search", id: "q", autocomplete: "off", placeholder: "Code or description" });
    search.addEventListener("input", function () { state.query = search.value; renderTable(); });

    var chipGroups = FILTER_DIMS.map(function (k) {
      var dim = DIMS.filter(function (d) { return d.key === k; })[0];
      var chips = valuesOf(k).map(function (v) {
        var b = el("button", { type: "button", class: "chip", "aria-pressed": "false", dataset: { dim: k, value: v.value } },
          [v.value, el("span", { class: "chip-n", text: " " + v.count })]);
        b.addEventListener("click", function () {
          var on = !state.filters[k][v.value];
          if (on) state.filters[k][v.value] = true; else delete state.filters[k][v.value];
          b.setAttribute("aria-pressed", on ? "true" : "false");
          renderTable();
        });
        return b;
      });
      return el("div", { class: "chip-group", role: "group", "aria-label": dim.label }, [el("span", { class: "chip-label", text: dim.label }), chips]);
    });

    var clear = el("button", { type: "button", class: "btn", id: "clear" }, "Clear filters");
    clear.addEventListener("click", function () {
      search.value = ""; state.query = "";
      FILTER_DIMS.forEach(function (k) { state.filters[k] = {}; });
      root.querySelectorAll(".chip").forEach(function (c) { c.setAttribute("aria-pressed", "false"); });
      renderTable();
      search.focus();
    });

    return el("div", { class: "panel controls" }, [
      el("div", { class: "fld" }, [el("label", { for: "q", text: "Search products" }), search]),
      chipGroups,
      el("div", { class: "fbar" }, [clear, el("p", { class: "note", id: "count", role: "status", "aria-live": "polite" })])
    ]);
  }

  /* ---------- table ---------- */

  function buildHead() {
    var tr = el("tr", {}, COLUMNS.map(function (c) {
      var active = state.sortKey === c.key;
      var th = el("th", { scope: "col", "aria-sort": active ? (state.sortDir === "asc" ? "ascending" : "descending") : "none" });
      var btn = el("button", { type: "button", class: "sort", dataset: { key: c.key } },
        [c.label, el("span", { class: "arrow", "aria-hidden": "true", text: active ? (state.sortDir === "asc" ? " ▲" : " ▼") : "" })]);
      btn.addEventListener("click", function () {
        if (state.sortKey === c.key) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        else { state.sortKey = c.key; state.sortDir = c.type === "text" ? "asc" : "desc"; }
        renderTable();
        var again = root.querySelector('th .sort[data-key="' + c.key + '"]');
        if (again) again.focus();
      });
      th.appendChild(btn);
      return th;
    }));
    tr.appendChild(el("th", { scope: "col" }, el("span", { class: "sr-only", text: "Forecast" })));
    return el("thead", {}, tr);
  }

  function buildRow(r) {
    var sel = state.selected === r.product_id;
    var pick = el("button", { type: "button", class: "pick", "aria-pressed": sel ? "true" : "false", "aria-controls": "detail",
      "aria-label": "Show profile of " + r.product_id + " " + text(r.description) }, text(r.product_id));
    pick.addEventListener("click", function (e) { e.stopPropagation(); select(r.product_id, true); });
    var tr = el("tr", { class: sel ? "is-selected" : "", dataset: { id: r.product_id } }, [
      el("td", {}, pick),
      el("td", { class: "prod", text: text(r.description) }),
      el("td", { text: text(r.pattern_class) }),
      el("td", { text: text(r.abc_class) }),
      el("td", { text: text(r.xyz_class) }),
      el("td", { text: text(r.lifecycle_stage) }),
      el("td", { text: pct(r.return_rate) }),
      el("td", { text: pct(r.export_share) }),
      el("td", { text: pct(r.revenue_share) }),
      el("td", {}, el("a", { href: productUrl(r.product_id), "aria-label": "Forecast for " + r.product_id, text: "Forecast" }))
    ]);
    tr.addEventListener("click", function (e) { if (!e.target.closest("a")) select(r.product_id, false); });
    return tr;
  }

  function renderTable() {
    var rows = visibleRows();
    state.regions.count.textContent = "Showing " + fmt(rows.length) + " of " + fmt(state.rows.length) + " products.";
    var host = state.regions.table;
    if (!rows.length) {
      host.replaceChildren(Shelf.renderState({ empty: "No products match the search and filters. Clear a filter or change the search." }));
      return;
    }
    var col = COLUMNS.filter(function (c) { return c.key === state.sortKey; })[0];
    host.replaceChildren(el("div", { class: "scroll" }, el("table", {}, [
      el("caption", { class: "sr-only", text: "Product profiles, sorted by " + col.label + ", " + (state.sortDir === "asc" ? "ascending" : "descending") + "." }),
      buildHead(),
      el("tbody", {}, rows.map(buildRow))
    ])));
  }

  /* ---------- detail panel ---------- */

  function plainProfile(p) {
    var out = [el("p", { class: "plain", text: text(p.description) + " (" + p.product_id + ")" })];
    var bits = [];
    [["pattern_class", "Demand pattern"], ["abc_class", "ABC class"], ["xyz_class", "XYZ class"], ["lifecycle_stage", "Lifecycle"]].forEach(function (d) {
      if (missing(p[d[0]])) return;
      var m = MEANING[d[0]] && MEANING[d[0]][p[d[0]]];
      bits.push(el("li", {}, [el("strong", { text: d[1] + ": " + p[d[0]] }), m ? " – " + m + "." : ""]));
    });
    if (bits.length) out.push(el("ul", { class: "plainlist" }, bits));

    var facts = [];
    if (!missing(p.weeks_since_last_sale)) facts.push(["Weeks since last sale", fmt(p.weeks_since_last_sale)]);
    if (!missing(p.return_rate)) facts.push(["Return rate", pct(p.return_rate)]);
    if (!missing(p.export_share)) facts.push(["Export share", pct(p.export_share)]);
    if (!missing(p.revenue_share)) facts.push(["Share of total revenue", pct(p.revenue_share)]);
    if (!missing(p.top3_customer_share)) facts.push(["Share from top 3 customers", pct(p.top3_customer_share)]);
    if (!missing(p.known_customer_coverage)) facts.push(["Sales with a known customer", pct(p.known_customer_coverage)]);
    if (!missing(p.adi)) facts.push(["Average gap between sales, weeks (ADI)", fmt(p.adi, 2)]);
    if (!missing(p.cv2)) facts.push(["Variation in order size (CV²)", fmt(p.cv2, 2)]);
    if (facts.length) {
      out.push(el("dl", { class: "facts" }, facts.map(function (f) {
        return el("div", {}, [el("dt", { text: f[0] }), el("dd", { class: "num", text: f[1] })]);
      })));
    }
    return out;
  }

  function companionsBlock(list) {
    var head = el("h3", { text: "Bought together" });
    if (!Array.isArray(list) || !list.length) {
      return el("div", { class: "companions" }, [head,
        Shelf.renderState({ empty: "No companion products were found for this product." })]);
    }
    var rows = list.slice().sort(function (a, b) { return Number(b.lift) - Number(a.lift); });
    return el("div", { class: "companions" }, [
      head,
      el("p", { class: "note", text: "Lift: above 1 means the two products share an invoice more often than chance would predict; 1 means no link." }),
      el("div", { class: "scroll" }, el("table", {}, [
        el("thead", {}, el("tr", {}, [
          el("th", { scope: "col", text: "Companion" }),
          el("th", { scope: "col", text: "Invoices together" }),
          el("th", { scope: "col", text: "Confidence" }),
          el("th", { scope: "col", text: "Lift" })
        ])),
        el("tbody", {}, rows.map(function (c) {
          return el("tr", {}, [
            el("td", { class: "prod" }, [el("a", { href: productUrl(c.companion_id), text: c.companion_id }), " " + text(c.companion_description)]),
            el("td", { text: fmt(c.n_invoices) }),
            el("td", { text: pct(c.confidence) }),
            el("td", { text: fmt(c.lift, 2) })
          ]);
        }))
      ])),
      el("p", { class: "note", text: "Confidence: the share of invoices containing this product that also contain the companion." })
    ]);
  }

  function select(id, moveFocus) {
    state.selected = id;
    var mine = ++state.detailRequest;
    var panel = state.regions.detail;
    panel.hidden = false;
    panel.replaceChildren(Shelf.renderState({ loading: "Loading the profile of " + id + "..." }));
    root.querySelectorAll("tbody tr").forEach(function (tr) {
      var on = tr.dataset.id === id;
      tr.classList.toggle("is-selected", on);
      var b = tr.querySelector(".pick"); if (b) b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    if (moveFocus) panel.focus();
    ShelfApi.getIntelligenceFor(id).then(function (res) {
      if (mine !== state.detailRequest) return; // a newer selection won
      if (!res.ok) {
        panel.replaceChildren(Shelf.renderState({ error: "The profile of " + id + " could not be loaded: " + res.error }, function () { select(id, false); }));
        return;
      }
      var d = res.data || {};
      var profile = d.profile && Object.keys(d.profile).length ? d.profile : { product_id: id };
      var close = el("button", { type: "button", class: "btn", text: "Close" });
      close.addEventListener("click", function () {
        state.selected = null; state.detailRequest++;
        panel.hidden = true; panel.replaceChildren();
        root.querySelectorAll("tbody tr.is-selected").forEach(function (t) { t.classList.remove("is-selected"); });
        var pick = null;
        root.querySelectorAll(".pick").forEach(function (b) { b.setAttribute("aria-pressed", "false"); if (b.closest("tr").dataset.id === id) pick = b; });
        if (pick) pick.focus();
      });
      Shelf.replace(panel,
        el("div", { class: "rhead" }, [el("h2", { text: "Profile" }), el("div", { class: "fbar" }, [
          el("a", { class: "btn btn-primary", href: productUrl(id), text: "Open forecast" }), close])]),
        plainProfile(profile),
        companionsBlock(d.companions)
      );
    });
  }

  /* ---------- load ---------- */

  function load() {
    root.replaceChildren(Shelf.renderState({ loading: "Loading product profiles..." }));
    ShelfApi.getIntelligence().then(function (res) {
      if (!res.ok) { root.replaceChildren(Shelf.renderState({ error: "Product profiles could not be loaded: " + res.error }, load)); return; }
      var rows = Array.isArray(res.data) ? res.data : [];
      if (!rows.length) { root.replaceChildren(Shelf.renderState({ empty: "No product profiles are available yet." })); return; }
      state.rows = rows;
      state.selected = null;
      state.regions = {
        count: null,
        table: el("div", { id: "table-host" }),
        detail: el("section", { class: "panel detail results", id: "detail", tabindex: "-1", "aria-label": "Product detail", hidden: true })
      };
      var controls = buildControls();
      state.regions.count = controls.querySelector("#count");
      root.replaceChildren(buildStrip(), controls, el("div", { class: "panel" }, state.regions.table), state.regions.detail);
      renderTable();
      var wanted = new URLSearchParams(window.location.search).get("product");
      if (wanted && rows.some(function (r) { return String(r.product_id) === wanted; })) select(wanted, false);
    });
  }

  load();
})();
