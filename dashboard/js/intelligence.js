/* Product intelligence page: the ABC x XYZ matrix, demand pattern and lifecycle strips with the filters, a ledger of product
   profiles and a profile drawer with bought-together companions. Built with the kit (Shelf.ui, Shelf.pict), so
   intelligence.html has body.kit. All data comes from ShelfApi (js/api.js). Classes and lifecycle stages are shown
   exactly as the API sent them: this file counts them and never works one out. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber, U = Shelf.ui, P = Shelf.pict;
  var root = document.getElementById("page-content");
  var RETURN_HOT = 0.05; // display rule only (DESIGN.md 6.6)
  var SOURCE = "product_intelligence.csv";
  var MATRIX_KEY = /^[ABC][XYZ]$/;

  // The classification dimensions. Chips, pills and strips show the values found in the data, in this order.
  var DIMS = [
    { key: "pattern_class", label: "Demand pattern", order: ["smooth", "erratic", "intermittent", "lumpy"] },
    { key: "abc_class", label: "ABC class", short: "ABC", order: ["A", "B", "C"] },
    { key: "xyz_class", label: "XYZ class", short: "XYZ", order: ["X", "Y", "Z"] },
    { key: "lifecycle_stage", label: "Lifecycle", order: ["new", "growing", "mature", "declining", "inactive"] }
  ];

  // Plain-words meanings. A value not listed here is shown as it is, without a made-up explanation.
  var MEANING = {
    pattern_class: {
      smooth: "Sells steadily, week after week, in similar amounts.",
      erratic: "Sells most weeks, but the amount swings a lot.",
      intermittent: "Sells in only some weeks, in similar amounts when it does.",
      lumpy: "Sells in only some weeks, in very different amounts."
    },
    abc_class: {
      A: "One of the products bringing in the most revenue.",
      B: "A mid-range revenue product.",
      C: "A lower-revenue product."
    },
    xyz_class: {
      X: "Demand is steady and easy to forecast.",
      Y: "Demand varies moderately.",
      Z: "Demand is hard to forecast."
    },
    lifecycle_stage: {
      "new": "First sale within the last 12 training weeks.",
      growing: "Sales are rising.",
      mature: "Sales are steady.",
      declining: "Sales are falling.",
      inactive: "No sales in the last 8 training weeks."
    }
  };
  var DRAW = { pattern_class: U.pattern, abc_class: U.cls, xyz_class: U.xyz, lifecycle_stage: U.lifecycle };

  var state = { rows: [], query: "", filters: {}, request: 0 };
  var ui = {};          // the parts that follow the filters
  var histories = {};   // product_id -> promise of its weekly history (successful answers stay)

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
  function dimOf(key) { return DIMS.filter(function (d) { return d.key === key; })[0]; }

  // The values in the data with their counts: known values in their usual order, then any other.
  function valuesOf(d) {
    var seen = Object.create(null);
    state.rows.forEach(function (r) { if (!missing(r[d.key])) seen[r[d.key]] = (seen[r[d.key]] || 0) + 1; });
    function rank(v) { var i = d.order.indexOf(v); return i < 0 ? d.order.length : i; }
    return Object.keys(seen).sort(function (a, b) { return rank(a) - rank(b) || a.localeCompare(b); })
      .map(function (v) { return { value: v, count: seen[v] }; });
  }

  // The values that share the largest count.
  function leaders(items) {
    var top = Math.max.apply(null, [0].concat(items.map(function (i) { return i.count; })));
    return { count: top, names: items.filter(function (i) { return i.count === top; }).map(function (i) { return i.value; }) };
  }
  function listed(names) { return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1]; }

  function visibleRows() {
    var q = state.query.trim().toLowerCase();
    return state.rows.filter(function (r) {
      if (q && String(r.product_id).toLowerCase().indexOf(q) < 0 && String(r.description || "").toLowerCase().indexOf(q) < 0) return false;
      return DIMS.every(function (d) {
        var chosen = state.filters[d.key];
        return !chosen.length || chosen.indexOf(String(r[d.key])) >= 0;
      });
    });
  }

  /* ---------- one filter state: matrix, chips, search and pills all end here ---------- */

  // The cell that is selected: only when ABC and XYZ are exactly one value each.
  function matrixKey() {
    var a = state.filters.abc_class, x = state.filters.xyz_class, key = a.length === 1 && x.length === 1 ? a[0] + x[0] : "";
    return MATRIX_KEY.test(key) ? key : null;
  }

  function activeFilters() {
    var list = [];
    if (state.query.trim()) list.push({ key: { dim: "query" }, label: "Search: " + state.query.trim() });
    DIMS.forEach(function (d) {
      state.filters[d.key].forEach(function (v) { list.push({ key: { dim: d.key, value: v }, label: (d.short || d.label) + " " + v }); });
    });
    return list;
  }

  function apply() {
    DIMS.forEach(function (d) { ui.chips[d.key].set(state.filters[d.key]); });
    ui.matrix.set(matrixKey());
    ui.pills.set(activeFilters());
    ui.table.update(visibleRows(), state.rows.length);
  }

  function reset() {
    state.query = "";
    ui.search.input.value = "";
    DIMS.forEach(function (d) { state.filters[d.key] = []; });
  }

  function clearAll() {
    reset();
    apply();
    ui.search.input.focus();
  }

  function removeFilter(key, index) {
    if (key.dim === "query") { state.query = ""; ui.search.input.value = ""; }
    else state.filters[key.dim] = state.filters[key.dim].filter(function (v) { return v !== key.value; });
    apply();
    (ui.pills.children[index] || ui.search.input).focus(); // the pill that moved into this place, else the search box
  }

  /* ---------- matrix and strips (all products, before any filter) ---------- */

  function matrixCard() {
    var counts = {}, outside = 0;
    state.rows.forEach(function (r) {
      var k = String(r.abc_class) + String(r.xyz_class);
      if (MATRIX_KEY.test(k)) counts[k] = (counts[k] || 0) + 1; else outside++;
    });
    var top = leaders(Object.keys(counts).sort().map(function (k) { return { value: k, count: counts[k] }; }));
    var headline = !top.count ? "No product has both an ABC and an XYZ class."
      : top.names.length > 1 ? listed(top.names) + " tie as the largest groups, with " + fmt(top.count) + " products each."
        : top.names[0] + " is the largest group: " + fmt(top.count) + " of " + fmt(state.rows.length) + " products.";
    ui.matrix = P.abcXyzMatrix({
      counts: counts,
      onSelect: function (key) {
        state.filters.abc_class = key ? [key.charAt(0)] : [];
        state.filters.xyz_class = key ? [key.charAt(1)] : [];
        apply();
      }
    });
    var card = U.card({
      loc: "I1-01", title: "ABC × XYZ matrix", source: SOURCE,
      body: [el("p", { class: "headline", "data-test": "matrix-headline", text: headline }), ui.matrix,
        el("p", { class: "hint pi-note", text: "Select a cell to filter the table; select it again to clear." }),
        outside ? el("p", { class: "hint pi-note", "data-test": "matrix-outside", text: fmt(outside) + (outside === 1 ? " product is" : " products are") + " not placed: no recognised ABC and XYZ class." }) : null]
    });
    card.classList.add("pi-7");
    return card;
  }

  // The strips and, under them, the filter.
  function stripsCard(filter) {
    var total = state.rows.length;
    var parts = ["pattern_class", "lifecycle_stage"].map(function (key) {
      var d = dimOf(key), values = valuesOf(d);
      return { d: d, values: values, top: leaders(values) };
    });
    var said = parts.filter(function (p) { return p.top.count; }).map(function (p) {
      return p.d.label.toLowerCase() + " " + listed(p.top.names) + " (" + fmt(p.top.count) + " of " + fmt(total) + (p.top.names.length > 1 ? " each" : "") + ")";
    });
    var card = U.card({
      loc: "I1-02", title: "How they sell", source: SOURCE,
      body: [el("p", { class: "headline", "data-test": "strips-headline", text: said.length ? "Most common: " + said.join("; ") + "." : "No demand pattern or lifecycle stage is recorded." }),
        parts.map(function (p) {
          return el("div", { "data-test": "strip-group" }, [el("h4", { class: "pi-sub", "aria-level": 3, "data-test": "strip-title", text: p.d.label }),
            U.glyphStrip({ label: p.d.label, total: total, items: p.values.map(function (v) { return { node: DRAW[p.d.key](v.value), count: v.count }; }) })]);
        }),
        el("p", { class: "hint pi-note", "data-test": "strip-note", text: "Counts are over all " + fmt(total) + " products, before any filter. A full bar is all " + fmt(total) + "." }), filter]
    });
    card.classList.add("pi-5");
    return card;
  }

  /* ---------- filter (a section of the "How they sell" card) ---------- */

  function chipGlyph(key, v) {
    if (key === "pattern_class") return v;                       // the kit draws the bar glyph from the word
    if (key === "lifecycle_stage") return U.lifecycleGlyph(v);
    return DRAW[key](v);                                          // ABC tile, XYZ line and letter
  }

  function filterSection() {
    ui.search = U.search({ label: "Search products", placeholder: "Code or description", onInput: function (v) { state.query = v; apply(); } });
    ui.search.classList.add("pi-search");
    ui.chips = {};
    var groups = DIMS.map(function (d) {
      var drawn = d.key === "abc_class" || d.key === "xyz_class"; // the glyph already shows the letter
      ui.chips[d.key] = U.filterChips({
        label: d.label,
        items: valuesOf(d).map(function (v) {
          return { key: v.value, glyph: chipGlyph(d.key, v.value), label: drawn ? null : v.value, count: v.count, aria: d.label + " " + v.value + ", " + fmt(v.count) + (v.count === 1 ? " product" : " products") };
        }),
        onChange: function (keys) { state.filters[d.key] = keys; apply(); }
      });
      return el("div", { "data-test": "filter-group", dataset: { dim: d.key } }, [el("span", { class: "micro", text: d.label }), ui.chips[d.key]]);
    });
    ui.pills = U.pills({ label: "Active filters", onRemove: removeFilter });
    return el("div", { class: "pi-filter", role: "group", "aria-labelledby": "pi-filter-title", "data-test": "filter" }, [
      el("h4", { class: "pi-sub", "aria-level": 3, id: "pi-filter-title", text: "Filter" }), ui.search, el("div", { class: "pi-chips" }, groups),
      el("div", { class: "pi-active" }, [ui.pills, U.button({ kind: "small", icon: "x", text: "Clear filters", test: "clear", onClick: clearAll })])
    ]);
  }

  /* ---------- ledger ---------- */

  // A share or rate as a bar; full is the largest value of all products, so filtering never rescales it.
  function share(key, label, group, extra) {
    var max = Math.max.apply(null, [0].concat(state.rows.map(function (r) { return Number(r[key]) || 0; })));
    return Object.assign({
      key: key, label: label, group: group, type: "bar", max: max, format: pct,
      title: "Bars are full at " + pct(max) + ", the highest of all products."
    }, extra);
  }

  function ledgerCard() {
    var returns = share("return_rate", "Return rate", "Behaviour", { hotAbove: RETURN_HOT });
    returns.title += " Yellow from " + fmt(RETURN_HOT * 100) + "%.";
    var columns = [
      { key: "product_id", label: "Code", group: "Product", type: "code" },
      { key: "description", label: "Product", group: "Product", type: "name" },
      { key: "pattern_class", label: "Pattern", group: "Class", type: "class" },
      { key: "abc_class", label: "ABC", group: "Class", type: "class" },
      { key: "xyz_class", label: "XYZ", group: "Class", type: "class" },
      { key: "lifecycle_stage", label: "Lifecycle", group: "Class", type: "class" },
      returns,
      share("export_share", "Export share", "Behaviour"),
      share("revenue_share", "Revenue share", "Value"),
      { key: "forecast", label: "Forecast", type: "action", href: function (r) { return productUrl(r.product_id); }, linkLabel: function (r) { return "Forecast for " + r.product_id; } }
    ];
    ui.table = U.ledger({
      columns: columns, rows: state.rows, total: state.rows.length, countLabel: "products", rowKey: "product_id", naturalSort: true,
      sortKey: "revenue_share", sortDir: "desc", caption: "Product profiles", hint: "Select a row for its profile.",
      empty: { title: "No products match", text: "No products match the search and filters. Clear a filter or change the search.", action: { text: "Clear filters", onClick: clearAll } },
      onRow: open
    });
    var known = state.rows.filter(function (r) { return !missing(r.revenue_share); });
    var best = Math.max.apply(null, known.map(function (r) { return Number(r.revenue_share); }));
    var first = known.filter(function (r) { return Number(r.revenue_share) === best; });
    var headline = !first.length ? "No revenue share is recorded."
      : first.length > 1 ? listed(first.map(function (r) { return String(r.product_id); })) + " tie for the largest share of revenue, " + pct(best) + " each."
        : text(first[0].description) + " brings in the largest share of revenue: " + pct(best) + ".";
    var card = U.card({ loc: "I2-01", title: "Product ledger", source: SOURCE, body: [el("p", { class: "headline", "data-test": "ledger-headline", text: headline }), ui.table] });
    card.classList.add("pi-ledger");
    return card;
  }

  /* ---------- profile drawer ---------- */

  // "A mature product with smooth demand, ABC class A, XYZ class Y." Only the values the API sent.
  function sentence(p) {
    var lead = (missing(p.lifecycle_stage) ? "" : p.lifecycle_stage + " ") + "product";
    var out = (/^[aeiou]/i.test(lead) ? "An " : "A ") + lead;
    if (!missing(p.pattern_class)) out += " with " + p.pattern_class + " demand";
    if (!missing(p.abc_class)) out += ", ABC class " + p.abc_class;
    if (!missing(p.xyz_class)) out += ", XYZ class " + p.xyz_class;
    return out + ".";
  }

  function facts(p) {
    function two(v) { return fmt(v, 2); }
    var list = [
      ["weeks_since_last_sale", "Weeks since last sale", fmt], ["revenue_share", "Share of total revenue", pct], ["return_rate", "Return rate", pct],
      ["export_share", "Export share", pct], ["top3_customer_share", "Share from top 3 customers", pct], ["known_customer_coverage", "Sales with a known customer", pct],
      ["adi", "Average gap between sales, weeks (ADI)", two], ["cv2", "Variation in order size (CV²)", two]
    ].filter(function (f) { return !missing(p[f[0]]); });
    return list.length ? el("div", { class: "kv", "data-test": "facts" }, list.map(function (f) {
      return el("div", { "data-test": "fact" }, [el("span", { class: "micro", text: f[1] }), el("b", { text: f[2](p[f[0]]) })]);
    })) : null;
  }

  function companions(list) {
    var head = el("span", { class: "micro", text: "Bought together (lift)" });
    if (!Array.isArray(list) || !list.length) {
      return el("div", { "data-test": "companions" }, [head, U.state({ kind: "empty", title: "No companions", text: "No companion products were found for this product." })]);
    }
    var rows = list.slice().sort(function (a, b) { return (Number(b.lift) || 0) - (Number(a.lift) || 0); });
    var top = Number(rows[0].lift) || 0;
    return el("div", { class: "pairs", "data-test": "companions" }, [head, rows.map(function (c) {
      var width = top > 0 ? Math.max(0, Number(c.lift) || 0) / top * 100 : 0;
      return el("div", { class: "pair", "data-test": "pair" }, [
        el("span", {}, [el("a", { href: productUrl(c.companion_id), text: c.companion_id }), " " + text(c.companion_description),
          el("small", { text: fmt(c.n_invoices) + " invoices together · confidence " + pct(c.confidence) })]),
        el("i", { "aria-hidden": "true" }, el("b", { style: "--w:" + width.toFixed(1) + "%", "data-test": "lift-fill" })),
        el("b", { class: "mono", "data-test": "lift", text: missing(c.lift) ? "n/a" : fmt(c.lift, 2) + "×" })
      ]);
    }), el("p", { class: "note", text: "Lift above 1 means the two products share an invoice more often than chance would predict; 1 means no link. A full bar is the largest lift here. Confidence is the share of invoices with this product that also have the companion. Source: basket_pairs.csv." })]);
  }

  // One request per product. A failure is forgotten, so the next opening asks again.
  function history(id) {
    if (!histories[id]) {
      histories[id] = ShelfApi.getForecast(id).then(function (res) {
        if (res.ok && res.data && Array.isArray(res.data.history)) return res.data.history;
        delete histories[id];
        return null;
      });
    }
    return histories[id];
  }

  // With nothing to draw the block stays empty.
  function drawHistory(slot, weeks) {
    var last = (weeks || []).slice(-12), values = last.map(function (w) { return w.units; });
    var known = values.filter(function (v) { return !missing(v); });
    if (!known.length) return;
    var range = "From " + Shelf.formatDate(last[0].week_start) + " to " + Shelf.formatDate(last[last.length - 1].week_start) + ": low " +
      fmt(Math.min.apply(null, known)) + ", high " + fmt(Math.max.apply(null, known)) + " units.";
    Shelf.replace(slot, el("span", { class: "micro", text: "Weekly units, last " + last.length + " weeks" }),
      U.spark(values, "Weekly units. " + range),
      el("p", { class: "spark-note", "data-test": "spark-note", text: range + " The line starts at zero" + (known.length < values.length ? "; a gap is a week without a figure." : ".") }));
  }

  function forecastButton(id) {
    var button = U.button({ kind: "primary", text: "Forecast this product", href: productUrl(id), test: "forecast-this" });
    button.appendChild(Shelf.icon("arrow"));
    return button;
  }

  function open(row, tr) {
    var id = String(row.product_id), host = el("div", { class: "pi-profile", "data-test": "profile" });
    ui.table.select(row);
    U.drawer({
      code: id, title: missing(row.description) ? id : row.description, returnTo: tr, body: [host],
      onClose: function () { state.request++; ui.table.select(null); }
    });
    load();

    function load() {
      var mine = ++state.request;
      function current() { return mine === state.request; } // false once the drawer is closed or shows another product
      host.replaceChildren(U.state({ kind: "loading", title: "Loading the profile of " + id + "..." }));
      var weeks = history(id);
      ShelfApi.getIntelligenceFor(id).then(function (res) {
        if (!current()) return;
        if (!res.ok) { host.replaceChildren(U.state({ kind: "error", text: "The profile of " + id + " could not be loaded: " + res.error, action: load })); return; }
        var d = res.data || {}, p = d.profile && Object.keys(d.profile).length ? d.profile : { product_id: id };
        var slot = el("div", { "data-test": "history" });
        Shelf.replace(host,
          el("p", { class: "pi-sentence", "data-test": "profile-sentence", text: sentence(p) }),
          U.classTiles(DIMS.map(function (dim) {
            var v = p[dim.key], known = MEANING[dim.key];
            return { label: dim.label, node: DRAW[dim.key](v), text: Object.prototype.hasOwnProperty.call(known, v) ? known[v] : null };
          })),
          slot,
          facts(p),
          companions(d.companions),
          forecastButton(id)
        );
        weeks.then(function (list) { if (current()) drawHistory(slot, list); });
      });
    }
  }

  /* ---------- load ---------- */

  function start() {
    root.replaceChildren(U.state({ kind: "loading", title: "Loading product profiles..." }));
    ShelfApi.getIntelligence().then(function (res) {
      if (!res.ok) { root.replaceChildren(U.state({ kind: "error", text: "Product profiles could not be loaded: " + res.error, action: start })); return; }
      var rows = Array.isArray(res.data) ? res.data : [];
      if (!rows.length) { root.replaceChildren(U.state({ kind: "empty", text: "No product profiles are available yet." })); return; }
      state.rows = rows;
      DIMS.forEach(function (d) { state.filters[d.key] = []; });
      var matrix = matrixCard(), strips = stripsCard(filterSection()), table = ledgerCard();
      root.replaceChildren(el("div", { class: "pi-grid" }, [matrix, strips]), table);
      apply();
      var wanted = new URLSearchParams(window.location.search).get("product");
      if (!wanted) return;
      var row = rows.filter(function (r) { return String(r.product_id) === wanted; })[0];
      if (row) open(row, Array.prototype.filter.call(table.querySelectorAll('[data-test="row"]'), function (t) { return t.dataset.id === wanted; })[0]);
    });
  }

  start();
})();
