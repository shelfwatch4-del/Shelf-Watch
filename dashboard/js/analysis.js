/* Analysis page: eight sections that show where the numbers come from. Each section loads when it is
   first opened. All data comes from ShelfApi (js/api.js); a missing part gets an empty state, never a
   made-up number. Every card carries its source stamp. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber, root = document.getElementById("page-content");
  var U = Shelf.ui, C = Shelf.charts, P = Shelf.pict;
  var SVGNS = "http://www.w3.org/2000/svg";
  var LAST_KEY = "shelfwatch-last-prediction";
  var LOG_REFRESH_MS = 10000;

  /* ---------- helpers ---------- */

  function missing(v) { return v === null || v === undefined || v === "" || (typeof v === "number" && !isFinite(v)); }
  function pct(v, d) { return missing(v) ? "n/a" : fmt(Number(v) * 100, d == null ? 1 : d) + "%"; }
  // A share (0..1) as the percentage number the kit charts draw.
  function per(v) { return missing(v) ? null : Number(v) * 100; }
  function signed(v, d) {
    if (missing(v)) return "n/a";
    var n = Number(v);
    return (n > 0 ? "+" : "") + fmt(n, d == null ? 1 : d);
  }
  function num(v, d) { return missing(v) ? "n/a" : fmt(v, d || 0); }
  function txt(v) { return missing(v) ? "n/a" : String(v); }
  // One date format everywhere: "5 Sep 2011". Written out so it never turns into "Sept" in some locales.
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function shortDate(v, noYear) {
    if (missing(v)) return "n/a";
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
    if (!m) return String(v);
    return Number(m[3]) + " " + MONTHS[Number(m[2]) - 1] + (noYear ? "" : " " + m[1]);
  }
  var IS_MOCK = (window.SHELFWATCH || {}).apiBase === "mock";
  function arr(v) { return Array.isArray(v) ? v : []; }
  function byKey(list, key) { return arr(list).slice().sort(function (a, b) { return Number(b[key]) - Number(a[key]); }); }
  function lowestOf(list, key) { return list.reduce(function (m, r) { return !missing(r[key]) && (!m || r[key] < m[key]) ? r : m; }, null); }

  function svg(tag, attrs, kids) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function lin(d0, d1, r0, r1) { var span = d1 - d0 || 1; return function (v) { return r0 + (v - d0) / span * (r1 - r0); }; }

  // The source the API sends for a card. `key` picks a per-block one, else the whole-response one.
  function sourceOf(data, key) {
    var s = data && ((data.sources && key && data.sources[key]) || data.source);
    return typeof s === "string" && s ? s : null;
  }

  // A kit card (sections 1 to 4). No source from the API means no stamp.
  function kcard(loc, title, data, key, body) {
    return U.card({ loc: loc, title: title, body: body, source: sourceOf(data, key) || false });
  }

  // The caption and card of sections 5 to 8.
  function sourceNote(data, key) {
    var s = sourceOf(data, key);
    return s ? el("p", { class: "note src", "data-test": "source-note", text: IS_MOCK ? "Sample data (mock mode)" : "Source: " + s }) : null;
  }

  function card(title, kids, data, key, id) {
    var h = el("h2", { text: title });
    if (id) h.id = id;
    return el("section", { class: "panel acard", "data-test": "card", "aria-labelledby": id || null }, [h, kids, sourceNote(data, key)]);
  }

  function empty(text) { return U.state({ kind: "empty", text: text }); }
  function loading(text) { return U.state({ kind: "loading", text: text }); }
  function failed(message, retry) { return U.state({ kind: "error", text: typeof message === "string" ? message : "Check that the API is running, then try again.", action: retry }); }
  function headline(text) { return el("p", { class: "headline", "data-test": "headline", text: text }); }
  function hint(text) { return el("p", { class: "hint", text: text }); }

  // The band that opens sections 1 to 4: outlined number, title, takeaway sentence, stat strip.
  function band(n, title, takeaway, stats) {
    return el("div", { class: "an-band", "data-test": "band" }, [
      el("div", { class: "an-band-h" }, [
        el("span", { class: "an-no", "aria-hidden": "true", text: "0" + n }),
        el("div", {}, [el("h2", { text: title }), el("p", { "data-test": "takeaway", text: takeaway })])
      ]),
      U.statStrip(stats)
    ]);
  }

  // heads: strings, or {t, l:1} for a left-aligned column. Cells: text, {t, n:1} numeric, or {node, l:1} left-aligned.
  // `test` is the data-test hook of the table.
  function table(heads, rows, cls, test) {
    return el("div", { class: "scroll", "data-test": "table-scroll" }, el("table", { class: cls || "", "data-test": test || "table" }, [
      el("thead", {}, el("tr", {}, heads.map(function (h) { return el("th", { scope: "col", class: h && h.l ? "l" : null, "data-test": "head-cell", "data-align": h && h.l ? "left" : null, text: h && h.t !== undefined ? h.t : h }); }))),
      el("tbody", {}, rows.map(function (r) {
        return el("tr", { "data-test": "table-row" }, r.cells.map(function (c) { return el("td", { class: c && c.l ? "l" : c && c.n ? "n" : null, "data-test": "cell", "data-align": c && c.l ? "left" : null }, c && c.node ? c.node : (c && c.t !== undefined ? c.t : c)); }));
      }))
    ]));
  }

  function kvList(pairs) {
    var shown = pairs.filter(function (p) { return !missing(p[1]); });
    if (!shown.length) return null;
    return el("dl", { class: "an-kv" }, shown.map(function (p) { return [el("dt", { text: p[0] }), el("dd", { text: String(p[1]) })]; }));
  }

  // A file docket or spec sheet: a name, an optional tag and label/value facts.
  function sheet(name, tag, facts, test) {
    return el("article", { class: "ocard", "data-test": test }, [
      el("div", { class: "ocard-h" }, [el("h4", { class: "ocard-name", text: name }), tag ? el("span", { class: "an-tag", text: tag }) : null]),
      facts.length ? el("dl", {}, facts.map(function (f) { return el("div", {}, [el("dt", { text: f[0] }), el("dd", { text: String(f[1]) })]); })) : hint("No values stored.")
    ]);
  }

  var productsPromise = null;
  function products() {
    if (!productsPromise) productsPromise = ShelfApi.getProducts().then(function (r) { if (!r.ok) productsPromise = null; return r; });
    return productsPromise;
  }

  function productSelect(id, list, selected) {
    var sel = el("select", { id: id, "data-test": id });
    list.forEach(function (p) {
      sel.appendChild(el("option", { value: p.product_id, text: p.product_id + " " + (p.description || "") }));
    });
    if (selected) sel.value = selected;
    return sel;
  }

  function field(label, input, note) {
    return el("div", { class: "fld" }, [el("label", { for: input.id, text: label }), input, note ? el("span", { class: "hint", text: note }) : null]);
  }

  // A labelled kit select (sections 2 and 4).
  function kfield(label, input, note) {
    return el("div", { class: "an-field" }, [el("label", { for: input.id, text: label }), input, note ? hint(note) : null]);
  }

  // Runs `work()` (async, returns nodes or throws a message) inside a section with loading and retry states.
  function loadInto(body, loadingText, work) {
    var run = function () {
      mark(body, "loading");
      Shelf.replace(body, loading(loadingText));
      work().then(function (nodes) { if (nodes !== undefined) Shelf.replace(body, nodes); markContent(body); }, function (err) {
        mark(body, "error");
        Shelf.replace(body, failed(err && err.message, run));
      });
    };
    run();
  }

  function need(r) { if (!r.ok) throw new Error(r.error || "The data could not be loaded."); return r.data; }

  /* ---------- 1. data and lineage ---------- */

  function lineage(body) {
    loadInto(body, "Loading the data lineage...", function () {
      return Promise.all([ShelfApi.getLineage(), products()]).then(function (res) {
        var d = need(res[0]), plist = res[1].ok ? arr(res[1].data) : [];
        var ds = arr(d.datasets), fun = arr(d.funnel), split = d.split || {}, o = d.overlap_check;
        var main = ds.filter(function (s) { return s.role === "primary"; })[0] || ds[0] || {}, first = fun[0], last = fun[fun.length - 1];
        var takeaway = first && last ? num(first.rows_remaining) + " rows at \"" + first.step + "\" become " + num(last.rows_remaining) + " after \"" + last.step + "\"" + (o ? "; the overlap check " + (o.ok ? "passed." : "found shared weeks.") : ".") : "No cleaning steps are stored.";
        return [
          band(1, "Data and lineage", takeaway, [
            { label: "Raw rows", value: main.rows_raw, note: main.name, accent: true },
            { label: "Modelling rows", value: last && last.rows_remaining, note: last && last.step },
            { label: "Products", value: plist.length || null, note: "in the product list" },
            { label: "Weeks", value: split.n_weeks, note: missing(split.first_week) ? null : shortDate(split.first_week) + " to " + shortDate(split.last_week) }
          ]),
          kcard("A1-01", "The two datasets", d, "datasets", ds.length ? el("div", { class: "an-sheets" }, ds.map(function (s) {
            return sheet(txt(s.name), txt(s.role), [["Raw rows", num(s.rows_raw)], ["Period", shortDate(s.date_min) + " to " + shortDate(s.date_max)]], "dataset-card");
          })) : empty("No dataset records are stored.")),
          kcard("A1-02", "Cleaning funnel", d, "funnel", fun.length
            ? [headline("Rows remaining after each of the " + fun.length + " cleaning steps."), P.funnel(fun.map(function (f) { return { label: txt(f.step), sub: f.note || null, value: f.rows_remaining }; }))]
            : empty("No cleaning steps are stored.")),
          kcard("A1-03", "Train, validation and test weeks", d, "split", timeline(d.split)),
          kcard("A1-04", "Overlap check", d, "overlap_check", o ? [
            el("div", { class: "an-check" }, [
              el("span", { class: "stamp " + (o.ok ? "pass" : "fail"), "data-test": "overlap-stamp" }, [Shelf.icon(o.ok ? "check" : "x"), o.ok ? "Passed" : "Overlap found"]),
              headline(o.ok ? "No week appears in both the prior-year data and the demand weeks, so a feature never reads the target year." : "Some weeks appear in both the prior-year data and the demand weeks.")
            ]),
            kvList([["Shared weeks", num(o.shared_weeks)], ["Prior-year weeks", num(o.prior_year_weeks)], ["Demand weeks", num(o.demand_weeks)],
              ["Raw files overlap", missing(o.raw_overlap_days) ? null : num(o.raw_overlap_days) + " days" + (o.raw_overlap_from ? " (" + shortDate(o.raw_overlap_from) + " to " + shortDate(o.raw_overlap_to) + ")" : "")]])
          ] : empty("No overlap check result is stored."))
        ];
      });
    });
  }

  function timeline(split) {
    var parts = ["train", "val", "test"].filter(function (k) { return split && split[k] && Number(split[k].n_weeks) > 0; });
    if (!parts.length) return empty("The week split is not stored yet.");
    var names = { train: "Train", val: "Validation", test: "Test" };
    return [
      headline("In date order: " + parts.map(function (k) { return num(split[k].n_weeks) + " " + names[k].toLowerCase() + " weeks"; }).join(", ") + "."),
      el("ol", { class: "weeks" }, parts.map(function (k) {
        var p = split[k];
        return el("li", { class: "seg-" + k, "data-test": "tl-seg", "data-kind": k, style: "flex-grow:" + Number(p.n_weeks) }, [
          el("strong", { text: names[k] }),
          el("span", { text: num(p.n_weeks) + " weeks" }),
          el("small", { text: shortDate(p.first_week) + " to " + shortDate(p.last_week) })
        ]);
      })),
      split.rule ? hint("Rule: " + split.rule) : null,
      arr(split.closed_weeks).length ? hint("Closed weeks (shop shut, no sales): " + split.closed_weeks.map(shortDate).join(", ")) : null
    ];
  }

  /* ---------- 2. features ---------- */

  var MEANINGFUL_PTS = 0.10;   // a WAPE change smaller than this many percentage points is "no meaningful change"

  var GROUP_ORDER = ["base", "g1", "g2", "g3", "g4"];
  function groupColour(g) { return GROUP_ORDER.indexOf(g) < 0 ? "var(--bar)" : "var(--c-" + g + ")"; }
  // Display labels (js/labels.js) are a view layer: the internal name stays as a tooltip and small grey text.
  var LB = window.ShelfLabels;
  function groupText(g) { return LB.groupMeaning(g) || String(g); }
  // Colour chip plus a short group name; the full meaning and the internal code are in the tooltip.
  function groupTag(g) {
    var name = missing(g) ? "n/a" : String(g), meaning = LB.groupMeaning(name), short = LB.groupShort(name) || meaning || name;
    return el("span", { class: "gtag", "data-test": "group-tag", title: meaning ? meaning + " [" + name + "]" : name }, [el("i", { class: "sw-box", "data-test": "group-swatch", style: "background:" + groupColour(name) }), short]);
  }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  // The served model's feature list ({name, group}), read from one explain response. null if unavailable.
  function servedFeatures() {
    return products().then(function (r) {
      var list = r.ok ? arr(r.data) : [];
      if (!list.length) return null;
      return ShelfApi.getExplain(list[0].product_id).then(function (x) {
        return x.ok && arr(x.data.features).length ? arr(x.data.features).map(function (f) { return { name: f.name, group: f.group || "base" }; }) : null;
      });
    }).catch(function () { return null; });
  }

  function features(body) {
    loadInto(body, "Loading the feature analysis...", function () {
      return Promise.all([ShelfApi.getFeatureAnalysis(), ShelfApi.getModelInfo(), servedFeatures()]).then(function (res) {
        var d = need(res[0]), info = res[1].ok ? res[1].data : null, servedList = res[2];
        var served = servedList ? servedList.map(function (f) { return f.name; }) : null;
        var servedGroups = info && Array.isArray(info.feature_groups) ? info.feature_groups : null;
        var imp = byKey(d.importance, "gain_importance");
        var offRows = served ? imp.filter(function (i) { return served.indexOf(i.feature) < 0; }) : [];
        function total(list) { return list.reduce(function (t, i) { return t + (Number(i.gain_importance) || 0); }, 0); }
        var offShare = total(imp) > 0 ? total(offRows) / total(imp) : 0;

        // Chip counts come from the served feature list (feature_list.json, via explain) when it is available;
        // the importance file only covers the features it happened to score, so it is the fallback.
        var chipGroups = arr(d.groups).map(function (g) { return { group: g.group, count: arr(g.features).length }; });
        if (servedList) {
          var counts = {};
          servedList.forEach(function (f) { counts[f.group] = (counts[f.group] || 0) + 1; });
          chipGroups = Object.keys(counts).map(function (g) { return { group: g, count: counts[g] }; });
          arr(d.groups).forEach(function (g) { if (!(g.group in counts)) chipGroups.push({ group: g.group, count: 0 }); });
          chipGroups.sort(function (a, b) { return GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group); });
        }
        var takeaway = !imp.length ? "No feature importance is stored."
          : !served ? "The served feature list is not available, so the stored importance chart cannot be compared with it."
          : offRows.length ? pct(offShare, 1) + " of the importance in the stored chart belongs to features the served model does not use."
          : "Every feature in the stored importance chart is in the served set.";

        return [
          band(2, "Features", takeaway, [
            { label: "Served features", value: served && served.length, note: "in the served model", accent: true },
            { label: "Served groups", value: servedGroups && servedGroups.length, note: servedGroups && servedGroups.map(function (g) { return LB.groupShort(g) || g; }).join(", ") },
            { label: "Outside the served set", value: served && imp.length ? per(offShare) : null, decimals: 1, unit: "%", note: "of the importance shown" }
          ]),
          kcard("A2-01", "Feature groups", d, "groups", chipGroups.length ? [
            el("ul", { class: "an-totes" }, chipGroups.map(function (g) {
              var used = servedGroups ? servedGroups.indexOf(g.group) >= 0 : null;
              return el("li", { "data-test": "group-chip", style: "--c:" + groupColour(g.group), title: g.group }, [el("strong", { text: groupText(g.group) }), el("small", { class: "an-id", text: g.group }), el("span", { text: plural(g.count, "feature", "features") + (servedList ? " in the served set" : "") }),
                used === null ? null : el("small", { class: used ? "used" : null, text: used ? "used by the served model" : "not used by the served model" })]);
            })),
            servedGroups ? hint("The served model (" + txt(info.model_name) + ") uses these groups: " + servedGroups.map(function (g) { return groupText(g) + " (" + g + ")"; }).join(", ") + ".") : null
          ] : empty("No feature groups are stored.")),
          kcard("A2-02", "Feature importance (stored run)", d, "importance", imp.length ? importance(imp, served, offRows, offShare) : empty("No feature importance is stored.")),
          kcard("A2-03", "Ablation: does adding a group help?", d, "ablation", ablation(arr(d.ablation), servedGroups, info && info.model_name, served))
        ];
      });
    });
  }

  // The stored importance run: the honesty note, the bars (8 columns) and the reading guide (4).
  function importance(imp, served, offRows, offShare) {
    function featText(f) { var l = LB.feature(f); return l ? l + " (" + f + ")" : f; }
    function groupOf(i) { return i.group || "base"; }
    var outside = offRows.map(function (i) { return i.feature; });
    var noRow = served ? served.filter(function (f) { return !imp.some(function (i) { return i.feature === f; }); }) : [];
    var kind = imp.every(function (i) { return groupOf(i) === "base"; }) ? "core features" : "features";
    var note;
    if (!served) note = hint("The served feature list is not available.");
    else if (outside.length || noRow.length) {
      var says = [], bits = [];
      if (outside.length) {
        says.push("includes " + outside.join(" and ") + ", which " + (outside.length === 1 ? "is" : "are") + " not served");
        bits.push(plural(outside.length, "of the " + imp.length + " rows here uses a feature", "of the " + imp.length + " rows here use features") + " that the served model does not use: " + outside.map(featText).join(", ") + ". Together they carry " + pct(offShare, 1) + " of the total importance shown, so this chart describes a stored run, not the served model.");
      }
      if (noRow.length) {
        var yoy = noRow.every(function (f) { return /^yoy_/.test(f); });
        says.push("lacks " + (yoy ? "the " + noRow.length + " yoy features" : plural(noRow.length, "served feature", "served features")) + " (" + noRow.join(", ") + ")");
        bits.push(plural(noRow.length, "served feature has", "served features have") + " no importance row: " + noRow.map(featText).join(", ") + ".");
      }
      note = U.callout({ kind: "caution", text: "Not the served model: this chart is a refit on " + imp.length + " " + kind + " that " + says.join(" and ") + ".", details: el("p", { "data-test": "banner", text: bits.join(" ") }) });
    } else note = hint("All " + imp.length + " importance rows are in the served feature set (" + served.length + " features).");

    var groups = GROUP_ORDER.filter(function (g) { return imp.some(function (i) { return groupOf(i) === g; }); });
    var bars = C.hbars({
      unit: "%", aria: "Share of importance for " + imp.length + " features. Largest: " + featText(imp[0].feature) + ", " + pct(imp[0].gain_importance, 1) + ".",
      legend: groups.map(function (g) { return { key: g, label: LB.groupShort(g) || g, count: imp.filter(function (i) { return groupOf(i) === g; }).length }; }),
      rows: imp.map(function (i) {
        var g = groupOf(i), label = LB.feature(i.feature);
        return { label: el("span", { title: featText(i.feature) + " | " + groupText(g) + " (" + g + ")", text: label || i.feature }), sub: label ? i.feature : null, value: per(i.gain_importance), text: pct(i.gain_importance, 1), group: g, key: g, notServed: outside.indexOf(i.feature) >= 0 };
      })
    });
    // Method text written from src/explain.py (generate_feature_importance_csv -> compute_feature_importance), the script that stores these rows.
    var guide = U.guide({
      shows: "Each feature's share of the average push on the forecast, in one stored run.",
      read: "Longer bars matter more; colour is the group. Hatched, tagged bars are not served.",
      watch: "A separate refit, so it is not the served model's own importance.",
      spec: [
        ["Model", "A Ridge regression was refitted on the training weeks, then blended 80/20 with the 4-week moving average, the same weighting the served ensemble uses."],
        ["Features", imp.length + " " + kind + ", not the served feature list."],
        ["Measure", "Share of the average absolute contribution to the forecast over the held-out test weeks (coefficient times the standardised value, scaled by the blend weights). The bars add up to 100% and share one scale."],
        ["Source file", "src/explain.py"]
      ]
    });
    return [headline((LB.feature(imp[0].feature) || imp[0].feature) + " carries the largest share, " + pct(imp[0].gain_importance, 1) + "."), note, el("div", { class: "cols c-8-4 an-imp" }, [bars, guide])];
  }

  // "base+g3 (raw)" -> {name: "base+g3", mode: "raw"}
  function splitGroups(label) {
    var m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(String(label));
    return m ? { name: m[1], mode: m[2] } : { name: String(label), mode: null };
  }

  // A WAPE change in points, rounded to two decimals, never "-0.00".
  function round2(v) { return Math.round(v * 100) / 100 || 0; }
  function wapeChange(diffPts) {
    var r = round2(diffPts);
    return (r === 0 ? "0.00" : signed(r, 2)) + " pts";
  }

  // Display label for an ablation row name, or null when any part is unknown (the caller then shows the raw name only).
  var SET_PARTS = { base: "Core features", g1: "Order shape and trend", g2: "Holidays and trading days", g3: "Same period last year", g4: "Returns and customer mix" };
  function setLabel(name) {
    var named = LB.setName(String(name));
    if (named) return named;
    var n = String(name), noCal = /_no_calendar$/.test(n);
    if (noCal) n = n.replace(/_no_calendar$/, "");
    var out = [];
    var parts = n === "base_plus_christmas" ? ["base", "+christmas"] : n.split("+");
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p === "+christmas") out.push("Weeks until Christmas");
      else if (Object.prototype.hasOwnProperty.call(SET_PARTS, p)) out.push(SET_PARTS[p]);
      else return null;
    }
    return out.join(" + ") + (noCal ? ", without month and week of year" : "");
  }

  // Source: models/chosen_groups.json (decision_rule), written by src/ablation.py decide_chosen_groups.
  var WHY_SERVED = "Why this set: it was picked by the rule \"lowest mean validation WAPE among sets that improve at least 4 of 5 folds over base\", applied to the random forest (raw) run, where it scored lowest. The stored files do not say why it was kept over the best row of the other runs.";

  function ablation(list, servedGroups, servedModel, served) {
    var rows = list.filter(function (a) { return !missing(a.val_wape); }).map(function (a) {
      var g = splitGroups(a.feature_groups);
      return { name: g.name, run: txt(a.model_name) + (g.mode ? " (" + g.mode + ")" : ""), model: a.model_name, wape: a.val_wape, bias: a.val_bias };
    });
    if (!rows.length) return empty("No ablation results are stored.");
    var runs = [];
    rows.forEach(function (r) { if (runs.indexOf(r.run) < 0) runs.push(r.run); });
    // The served feature set is the served groups, minus month and week_of_year when the served list lacks them
    // (base+g3_no_calendar: 13 core + 3 prior-year = 16). Without the served list, no row is tagged.
    var servedName = null;
    if (servedGroups && servedGroups.length && served) {
      var hasCal = served.indexOf("month") >= 0 || served.indexOf("week_of_year") >= 0;
      servedName = servedGroups.join("+") + (hasCal ? "" : "_no_calendar");
    }
    // Open on "ridge (raw)" when it is stored; otherwise on the run where the served feature groups score best.
    var run = runs[0], bestW = Infinity;
    if (servedName) rows.forEach(function (r) { if (r.name === servedName && r.wape < bestW) { bestW = r.wape; run = r.run; } });
    if (runs.indexOf("ridge (raw)") >= 0) run = "ridge (raw)";

    var area = el("div", {}), models = [];
    rows.forEach(function (r) { if (models.indexOf(r.model) < 0) models.push(r.model); });
    var servedAblated = servedModel && models.indexOf(servedModel) >= 0;

    function draw() {
      var mine = rows.filter(function (r) { return r.run === run; }), baseRow = mine.filter(function (r) { return r.name === "base"; })[0];
      var base = baseRow ? baseRow.wape : null, sorted = mine.slice().sort(function (a, b) { return a.wape - b.wape; });
      var others = mine.filter(function (r) { return r !== baseRow; });
      var best = lowestOf(others, "wape"), say;
      if (base === null) say = "This run has no plain \"base\" row, so no comparison is shown.";
      else {
        var gain = (base - best.wape) * 100, flat = others.filter(function (r) { return Math.abs((r.wape - base) * 100) < MEANINGFUL_PTS; }).map(function (r) { return r.name; });
        say = (gain >= MEANINGFUL_PTS ? "Best gain: " + (setLabel(best.name) || best.name) + " lowers validation WAPE by " + fmt(gain, 2) + " pts, from " + pct(base, 2) + " to " + pct(best.wape, 2) + ". " : "No feature set lowers validation WAPE by " + MEANINGFUL_PTS.toFixed(2) + " pts or more. ")
          + (flat.length ? "No meaningful gain (under " + MEANINGFUL_PTS.toFixed(2) + " pts either way): " + flat.map(function (n) { return setLabel(n) || n; }).join(", ") + "." : "Every other set changed WAPE by " + MEANINGFUL_PTS.toFixed(2) + " pts or more.");
      }
      var items = sorted.map(function (r) {
        var diff = base === null ? null : (r.wape - base) * 100, kind = null;
        if (r === baseRow) kind = "reference";
        else if (diff !== null) kind = diff <= -MEANINGFUL_PTS ? "yes" : diff >= MEANINGFUL_PTS ? "worse" : "flat";
        return { r: r, label: setLabel(r.name) || r.name, diff: diff, kind: kind, verdict: { reference: "reference", yes: "yes", worse: "no, worse", flat: "no meaningful change" }[kind] || "n/a",
          served: servedName && r.name === servedName ? (servedAblated ? "Served model" : "Served groups") : null };
      });
      var chart = C.diverging({
        unit: "pts", valueUnit: "%", heads: ["Feature set", "Val. WAPE", "Gain?"], aria: "Change in validation WAPE against the base set, " + run + " run. " + say,
        rows: items.map(function (x) {
          return { label: x.label, sub: [setLabel(x.r.name) ? el("span", { "data-test": "internal-name", text: x.r.name }) : null, " · bias " + signed(x.r.bias, 1) + " units"],
            delta: x.diff === null ? null : round2(x.diff), value: per(x.r.wape), gain: x.kind, served: x.served };
        })
      });
      Shelf.replace(area, [
        headline(say),
        hint("This is the " + run + " run: " + plural(mine.length, "feature set", "feature sets") + " scored on validation data, each compared with that run's own base row. Bars to the right are better." +
          (servedModel && !servedAblated ? " The served model (" + servedModel + ") was not ablated itself, so the \"served groups\" flag marks the row that matches its feature set (" + servedName + ", " + (served ? served.length : "?") + " features) as scored on this run's model." : "")),
        C.asTable(chart, items, [
          { key: "label", label: "Feature set", type: "name", sort: false, render: function (v, x) { return v + (x.served ? " (" + x.served.toLowerCase() + ")" : ""); } },
          { key: "wape", label: "Validation WAPE", type: "num", sort: false, format: function (v, x) { return pct(x.r.wape, 2); } },
          { key: "diff", label: "Change vs base", type: "num", sort: false, format: function (v) { return v === null ? "n/a" : wapeChange(v); } },
          { key: "bias", label: "Bias (units)", type: "num", sort: false, format: function (v, x) { return signed(x.r.bias, 1); } },
          { key: "verdict", label: "Meaningful gain?", sort: false }
        ], { noun: "feature sets" })
      ]);
    }
    var pick = null;
    if (runs.length > 4) {
      var sel = el("select", { class: "select", id: "abl-run", "data-test": "ablation-run" }, runs.map(function (r) { return el("option", { value: r, text: r }); }));
      sel.value = run;
      sel.addEventListener("change", function () { run = sel.value; draw(); });
      pick = kfield("Ablation run (model and target mode)", sel, runs.length + " runs are stored; each has its own base row.");
    } else if (runs.length > 1) pick = U.segmented({ label: "Ablation run", options: runs, value: run, onChange: function (v) { run = v; draw(); } });
    draw();
    return [pick ? el("div", { class: "an-bar" }, pick) : null, area, servedName ? U.callout({ kind: "fair", text: WHY_SERVED }) : null];
  }

  /* ---------- 3. tuning ---------- */

  function tuning(body) {
    loadInto(body, "Loading the tuning trials...", function () {
      return Promise.all([ShelfApi.getTuning(), ShelfApi.getModelInfo(), ShelfApi.getMetrics()]).then(function (res) {
        var d = need(res[0]), info = res[1].ok ? res[1].data : null, metrics = res[2].ok ? arr(res[2].data) : [];
        var trials = arr(d.trials).filter(function (t) { return !missing(t.mean_val_wape); });
        var cands = arr(d.candidates), best = lowestOf(cands, "best_mean_val_wape");
        var bp = d.best_params || {}, names = Object.keys(bp);
        return [
          band(3, "Tuning", best ? "The lowest validation WAPE found in tuning is " + pct(best.best_mean_val_wape, 2) + ", by " + best.candidate + "." : "No tuning results are stored.", [
            { label: "Trials", value: arr(d.trials).length || null },
            { label: "Candidates", value: cands.length || null },
            { label: "Best validation WAPE", value: best && per(best.best_mean_val_wape), decimals: 2, unit: "%", note: best && best.candidate, accent: true }
          ]),
          kcard("A3-01", "Validation WAPE of every trial", d, "trials", trials.length ? [servedLine(info, metrics), tuneChart(trials, cands)] : empty("No tuning trials are stored.")),
          kcard("A3-02", "Best parameters", d, "best_params", names.length ? el("div", { class: "an-sheets an-params" }, names.map(function (c) {
            var p = bp[c] && typeof bp[c] === "object" ? bp[c] : {};
            return sheet(c, null, Object.keys(p).filter(function (k) { return !missing(p[k]); }).map(function (k) { return [k, p[k]]; }), "param-sheet");
          })) : empty("No best parameters are stored."))
        ];
      });
    });
  }

  // Which model is served and why, from /api/model-info and the validation metrics. Says nothing it cannot back up.
  function servedLine(info, metrics) {
    var name = info && info.model_name, val = metrics.filter(function (m) { return m.split === "val" && !missing(m.WAPE); });
    var mine = val.filter(function (m) { return m.model_name === name; })[0];
    if (!name || !mine) return null;
    var others = val.filter(function (m) { return m.model_name !== name; }).sort(function (a, b) { return a.WAPE - b.WAPE; });
    var lowest = !others.length || mine.WAPE <= others[0].WAPE;
    var parts = info.components && typeof info.components === "object" ? Object.keys(info.components).map(function (k) { return k + " " + pct(info.components[k], 0); }).join(" + ") : null;
    return headline("The served model is " + name + (parts ? " (" + parts + ")" : "") + ". " +
      (lowest ? "It has the lowest validation WAPE of the " + val.length + " models compared (" + pct(mine.WAPE, 2) + (others.length ? ", against " + pct(others[0].WAPE, 2) + " for " + others[0].model_name : "") + "), which is how the best model is chosen (FR-M-7)."
        : "Its validation WAPE is " + pct(mine.WAPE, 2) + ", not the lowest of the " + val.length + " models compared (" + others[0].model_name + " has " + pct(others[0].WAPE, 2) + ")."));
  }

  function tuneChart(trials, cands) {
    var chart = C.beeswarm({
      unit: "%", decimals: 2, lane: 190, aria: "Validation WAPE of each tuning trial, one row per candidate. Lower is better. Show as table lists the best value for each candidate.",
      rows: trials.map(function (t) {
        return { group: t.candidate, value: per(t.mean_val_wape), best: t.is_best, label: "Trial " + t.trial_no + ": " + pct(t.mean_val_wape, 2), flag: "Best trial #" + t.trial_no + ": " + pct(t.mean_val_wape, 2) };
      })
    });
    return [hint("Each dot is one trial; the yellow dot is that candidate's best. Lower WAPE is better."), cands.length ? C.asTable(chart, cands, [
      { key: "candidate", label: "Candidate", type: "name" },
      { key: "n_trials", label: "Trials", type: "num" },
      { key: "best_mean_val_wape", label: "Best validation WAPE", type: "num", format: function (v) { return pct(v, 2); } }
    ], { noun: "candidates" }) : chart];
  }

  /* ---------- 4. evaluation ---------- */

  var SMALL_SAMPLE = 30;   // fewer rows than this and a WAPE is shaky
  var TIED_PTS = 0.5;      // served model and best baseline closer than this many WAPE points are "effectively tied"

  function isBaseline(name) { return /^(naive|moving_avg)/.test(String(name)); }
  function isSmall(r) { return !missing(r.n) && Number(r.n) < SMALL_SAMPLE; }
  // The rows of one split, lowest WAPE first, with the served model's row and the best other baseline.
  function ranked(metrics, split, served) {
    var rows = metrics.filter(function (m) { return !split || m.split === split; }).sort(function (a, b) { return a.WAPE - b.WAPE; });
    return {
      rows: rows, served: rows.filter(function (m) { return m.model_name === served; })[0],
      base: rows.filter(function (m) { return isBaseline(m.model_name) && m.model_name !== served; })[0]
    };
  }

  // One sentence, from the metrics rows only: is the served model clearly ahead of the best simple baseline?
  function tieText(r, splitName) {
    var s = r.served, b = r.base;
    if (!s || !b || missing(s.WAPE) || missing(b.WAPE)) return null;
    var diff = (s.WAPE - b.WAPE) * 100, abs = Math.abs(diff);
    var lead = "On " + splitName + " data the served model (" + s.model_name + ", " + pct(s.WAPE, 1) + " WAPE) and the best baseline (" + b.model_name + ", " + pct(b.WAPE, 1) + ") differ by " + fmt(abs, 2) + " pts WAPE";
    return abs < TIED_PTS ? lead + ": effectively tied (under " + TIED_PTS.toFixed(1) + " pts)."
      : lead + "; the served model is " + (diff < 0 ? "better" : "worse") + ".";
  }

  function evaluation(body) {
    loadInto(body, "Loading the evaluation...", function () {
      return Promise.all([ShelfApi.getEvaluation(), ShelfApi.getMetrics(), ShelfApi.getModelInfo()]).then(function (res) {
        var d = need(res[0]), info = res[2].ok ? res[2].data : null, served = info && info.model_name;
        var metrics = arr(d.metrics).length ? arr(d.metrics) : (res[1].ok ? arr(res[1].data) : []);
        var metricsData = arr(d.metrics).length ? d : null;
        var splits = [];
        metrics.concat(arr(d.over_under), arr(d.coverage)).forEach(function (m) { if (m.split && splits.indexOf(m.split) < 0) splits.push(m.split); });
        splits.sort(function (a, b) { return a === "val" ? -1 : b === "val" ? 1 : a < b ? -1 : 1; });
        if (!metrics.length && !arr(d.by_week).length && !arr(d.over_under).length) return empty("No evaluation results are stored.");

        var split = splits.indexOf("test") >= 0 ? "test" : splits[0];
        var models = [];
        arr(d.by_week).concat(arr(d.by_segment), arr(d.by_pattern), metrics).forEach(function (r) { if (r.model_name && models.indexOf(r.model_name) < 0) models.push(r.model_name); });
        var fallback = lowestOf(ranked(metrics, split).rows, "WAPE");
        var model = served && models.indexOf(served) >= 0 ? served : (fallback ? fallback.model_name : models[0]);

        var area = el("div", { class: "stack" });
        function draw() { Shelf.replace(area, evalCards(d, metrics, metricsData, split, model, served)); }
        var sw = U.segmented({
          label: "Data split", value: split, onChange: function (s) { split = s; draw(); },
          options: splits.map(function (s) { return { value: s, label: s === "val" ? "Validation" : s === "test" ? "Test" : s }; })
        });
        var modelSel = el("select", { class: "select", id: "eval-model", "data-test": "eval-model" }, models.map(function (m) { return el("option", { value: m, text: m }); }));
        if (model) modelSel.value = model;
        modelSel.addEventListener("change", function () { model = modelSel.value; draw(); });
        draw();

        // The band always speaks about the test weeks (the held-out result); the cards follow the split picked.
        var test = ranked(metrics, "test", served), s = test.served, b = test.base;
        var gap = s && b ? Math.abs(s.WAPE - b.WAPE) * 100 : null;
        var cover = arr(d.coverage).filter(function (c) { return c.split === "test"; })[0];
        return [
          band(4, "Evaluation", tieText(test, "test") || "No test comparison with a simple baseline is stored.", [
            { label: "Served test WAPE", value: s && per(s.WAPE), decimals: 1, unit: "%", note: s && s.model_name, accent: true },
            { label: "Best baseline", value: b && per(b.WAPE), decimals: 1, unit: "%", note: b && b.model_name },
            { label: "Gap", value: gap, decimals: 2, unit: "pts", note: gap === null ? null : gap < TIED_PTS ? "tied" : s.WAPE < b.WAPE ? "served is better" : "served is worse" },
            { label: "Test coverage", value: cover && per(cover.coverage), decimals: 1, unit: "%", note: "of weeks inside the range" }
          ]),
          el("div", { class: "an-bar" }, [el("div", { class: "an-field" }, [el("span", { class: "micro", text: "Data split" }), sw]), models.length ? kfield("Model for the breakdowns", modelSel) : null]),
          area
        ];
      });
    });
  }

  function evalCards(d, metrics, metricsData, split, model, served) {
    var splitName = split === "val" ? "validation" : split || "", r = ranked(metrics, split, served), rows = r.rows, base = r.base;
    function role(m) { return m.model_name === served ? "served" : base && m.model_name === base.model_name ? "baseline" : null; }
    var tie = served ? tieText(r, splitName) : null;
    var board = kcard("A4-01", "Scoreboard (" + splitName + ")", metricsData, "metrics", rows.length ? [
      tie ? headline(tie) : null,
      C.lollipop({ unit: "%", lane: 190, aria: "WAPE by model on " + splitName + " data, lowest first. " + (tie || ""), rows: rows.map(function (m) { return { label: m.model_name, value: per(m.WAPE), role: role(m) }; }) }),
      served || base ? el("p", { class: "legend", "data-test": "legend" }, [el("span", {}, [el("i", { class: "an-key served" }), "served model"]), base ? el("span", {}, [el("i", { class: "an-key base" }), "best baseline"]) : null]) : null
    ] : empty("No metrics are stored for this split."));

    // MAE, RMSE and WAPE are better when smaller, so their lowest is marked. Bias is signed, so it has no "lowest".
    function measure(key, label, format) {
      var low = lowestOf(rows, key);
      return { key: key, label: label, type: "num", render: function (v) { return [format(v), low && v === low[key] ? el("span", { class: "an-low", "data-test": "lowest", text: "lowest" }) : null]; } };
    }
    var ledger = kcard("A4-02", "Metrics (" + splitName + ")", metricsData, "metrics", rows.length ? [
      el("div", { class: "an-metrics", "data-test": "metrics-table" }, U.ledger({
        rows: rows, rowKey: "model_name", sortKey: "WAPE", sortDir: "asc", countLabel: "models", caption: "Metrics by model, " + splitName + " data.",
        rowAttrs: function (m) { return { "data-mark": role(m) }; },
        columns: [
          { key: "model_name", label: "Model", type: "name", render: function (v, m) { return [v, role(m) === "served" ? [" ", U.flag("served model")] : null, role(m) === "baseline" ? [" ", el("span", { class: "an-tag", text: "best baseline" })] : null]; } },
          measure("MAE", "MAE", function (v) { return num(v, 1); }),
          measure("RMSE", "RMSE", function (v) { return num(v, 1); }),
          measure("WAPE", "WAPE", function (v) { return pct(v, 1); }),
          { key: "bias", label: "Bias (units)", type: "num", format: function (v) { return signed(v, 1); } }
        ]
      })),
      hint("WAPE is the total error as a share of total sales; lower is better. Bias is the average error in units: positive means the forecast is too high, negative too low.")
    ] : empty("No metrics are stored for this split."));

    // Every WAPE bar in this section (weeks, volume, ABC, pattern) shares one scale.
    function mine(x) { return !model || x.model_name === model; }
    var weeks = arr(d.by_week).filter(mine).sort(function (a, b) { return a.key < b.key ? -1 : 1; });
    var seg = arr(d.by_segment).filter(mine), pat = arr(d.by_pattern).filter(mine);
    var top = Shelf.roundMax(weeks.concat(seg, pat).reduce(function (m, x) { return Math.max(m, per(x.WAPE) || 0); }, 0));

    var weekCard = kcard("A4-03", "WAPE for each test week", d, "by_week", weeks.length ? weekColumns(weeks, top, model) : empty("No per-week errors are stored for this model."));

    var segCard = kcard("A4-04", "Error by sales volume, ABC class and demand pattern", d, "by_segment", seg.length || pat.length ? [
      headline("WAPE of " + txt(model) + " by group of rows, all on one scale."),
      el("div", { class: "cols c-4-4-4 an-multi" }, [
        errorBars("Volume segment", seg.filter(function (x) { return x.level === "segment"; }), top),
        errorBars("ABC class", seg.filter(function (x) { return x.level === "abc_class"; }), top, "A = the products that make the first 80% of revenue, B = the next 15%, C = the last 5%."),
        errorBars("Demand pattern", pat, top)
      ])
    ] : empty("No segment errors are stored for this model."));

    var cov = arr(d.coverage).filter(function (c) { return !split || c.split === split; });
    var covCard = kcard("A4-05", "Interval coverage (" + splitName + ")", d, "coverage", cov.length ? cov.map(function (c) {
      var target = missing(c.target_coverage) ? 0.8 : c.target_coverage, say = (Number(c.coverage) >= target ? "meets" : "below") + " the " + pct(target, 0) + " target";
      var name = c.model_name || "forecast interval";
      return [headline(pct(c.coverage, 1) + " of weeks fell inside the range: " + say + "."),
        C.bullet({ rows: [{ label: name, value: per(c.coverage), text: pct(c.coverage, 1) }], target: per(target), max: 100, unit: "%", aria: name + " coverage " + pct(c.coverage, 1) + ", " + say + "." })];
    }) : empty("No interval coverage is stored for this split."));

    var o = arr(d.over_under).filter(function (x) { return (!split || x.split === split) && mine(x); })[0];
    var balCard = kcard("A4-06", "Over- and under-forecast units (" + splitName + ")", d, "over_under", o && !missing(o.over_forecast_units) ? [
      headline(num(o.over_forecast_units) + " units over-forecast against " + num(o.under_forecast_units) + " under-forecast."),
      P.balance({ over: o.over_forecast_units, under: o.under_forecast_units })
    ] : empty("No over- or under-forecast totals are stored for this selection."));

    return [board, ledger, weekCard, segCard, el("div", { class: "cols c-6-6" }, [covCard, balCard])];
  }

  function weekColumns(weeks, top, model) {
    var worst = weeks.reduce(function (m, w) { return !m || w.WAPE > m.WAPE ? w : m; }, null), few = weeks.filter(isSmall);
    var chart = C.columns({
      unit: "%", decimals: 1, max: top, aria: "WAPE of " + txt(model) + " for each of " + weeks.length + " test weeks, with the bias under each column. Highest: week of " + shortDate(worst.key) + ", " + pct(worst.WAPE, 1) + ".",
      rows: weeks.map(function (w) { return { label: shortDate(w.key, true), value: per(w.WAPE), bias: w.bias }; })
    });
    return [
      headline("The highest error was in the week of " + shortDate(worst.key) + ": " + pct(worst.WAPE, 1) + " WAPE, bias " + signed(worst.bias, 1) + " units."),
      C.asTable(chart, weeks, [
        { key: "key", label: "Week", type: "name", render: function (v) { return shortDate(v); } },
        { key: "n", label: "n", type: "num" },
        { key: "WAPE", label: "WAPE", type: "num", format: function (v) { return pct(v, 1); } },
        { key: "bias", label: "Bias (units)", type: "num", format: function (v) { return signed(v, 1); } }
      ], { noun: "weeks" }),
      hint("Small bars under the columns are the bias: above the line the forecast was too high, below it (hatched) too low."),
      few.length ? hint("Small sample (fewer than " + SMALL_SAMPLE + " rows): " + few.map(function (w) { return shortDate(w.key); }).join(", ") + ".") : null
    ];
  }

  // One small multiple: n and bias under each name, a tag when n is under 30.
  function errorBars(title, rows, top, note) {
    return el("div", {}, [
      el("h4", { text: title }),
      rows.length ? C.hbars({
        unit: "%", max: top, aria: "WAPE by " + title + ": " + rows.map(function (r) { return r.key + " " + pct(r.WAPE, 1); }).join(", ") + ".",
        rows: rows.map(function (r) {
          return { label: el("span", {}, [txt(r.key), isSmall(r) ? [" ", el("span", { class: "tag-ns", "data-test": "small-sample", text: "small sample" })] : null]), sub: "n=" + num(r.n) + ", bias " + signed(r.bias, 1) + " units", value: per(r.WAPE), text: pct(r.WAPE, 1) };
        })
      }) : empty("Nothing is stored for this breakdown."),
      note ? hint(note) : null
    ]);
  }

  /* ---------- 5. business backtest ---------- */

  function backtest(body) {
    loadInto(body, "Loading the backtest...", function () {
      return Promise.all([ShelfApi.getBacktest(), products()]).then(function (res) {
        var d = need(res[0]), plist = res[1].ok ? arr(res[1].data) : [], out = [];
        var summary = arr(d.summary);
        var classes = [];
        summary.forEach(function (s) { if (s.abc_class && classes.indexOf(s.abc_class) < 0) classes.push(s.abc_class); });
        var shownClass = classes.indexOf("ALL") >= 0 ? "ALL" : classes[0];
        var sumArea = el("div", {});
        function drawSummary() {
          var rows = summary.filter(function (s) { return !shownClass || s.abc_class === shownClass; });
          Shelf.replace(sumArea, rows.length ? table(["Policy", "Lead time", "Fill rate", "Stockout weeks", "Average on hand", "Unmet units"], rows.map(function (s) {
            return { cells: [s.policy, { t: num(s.lead_time_weeks) + (s.lead_time_weeks === 1 ? " week" : " weeks"), n: 1 }, { t: pct(s.fill_rate, 1), n: 1 }, { t: num(s.stockout_weeks), n: 1 }, { t: num(s.avg_on_hand, 1), n: 1 }, { t: num(s.unmet_units), n: 1 }] };
          }), "", "backtest-summary") : empty("No backtest results are stored."));
        }
        var classSel = null;
        if (classes.length > 1) {
          classSel = el("select", { id: "bt-class" }, classes.map(function (c) { return el("option", { value: c, text: c === "ALL" ? "All products" : "ABC class " + c }); }));
          classSel.value = shownClass;
          classSel.addEventListener("change", function () { shownClass = classSel.value; drawSummary(); });
        }
        drawSummary();
        out.push(card("How each ordering policy would have done", el("div", {}, [
          el("p", { class: "note", text: "Each policy was replayed over the test weeks with the stated lead time. Fill rate is the share of demand met from stock." }),
          classSel ? field("Show", classSel) : null, sumArea]), d, "summary"));
        out.push(replayCard(plist));
        return out;
      });
    });
  }

  function replayCard(plist) {
    var box = el("div", {}), area = el("div", {}), req = 0;
    if (!plist.length) { Shelf.replace(box, empty("The product list is not available.")); return card("Replay one product, week by week", box, null); }
    var pick = productSelect("bt-product", plist), polSel = el("select", { id: "bt-policy" });
    var data = null, source = null, table_view = false;
    var toggle = el("button", { type: "button", class: "btn btn-sm", "aria-pressed": "false", text: "Show as table" });

    function draw() {
      var key = polSel.value, rows = arr(data && data.replay).filter(function (r) { return r.policy + "|" + r.lead_time_weeks === key; });
      if (!rows.length) return Shelf.replace(area, empty("No weekly replay is stored for this product."));
      rows = rows.slice().sort(function (a, b) { return a.week_start < b.week_start ? -1 : 1; });
      var stock = rows.filter(function (r) { return r.unmet > 0; }).length, unmet = rows.reduce(function (a, r) { return a + (Number(r.unmet) || 0); }, 0);
      Shelf.replace(area, el("p", { class: "plain" }, "Over these " + rows.length + " weeks: " + plural(stock, "stockout week", "stockout weeks") + " (demand above stock) and " + fmt(unmet, 0) + " units unmet."), table_view ? replayTable(rows) : replayChart(rows));
    }
    function load() {
      var mine = ++req;
      Shelf.replace(area, loading("Loading the replay..."));
      ShelfApi.getBacktest(pick.value).then(function (r) {
        if (mine !== req) return;
        if (!r.ok) return Shelf.replace(area, failed(r.error, load));
        data = r.data;
        var combos = [];
        arr(data.replay).forEach(function (x) { var k = x.policy + "|" + x.lead_time_weeks; if (combos.indexOf(k) < 0) combos.push(k); });
        Shelf.replace(polSel, combos.map(function (k) { var p = k.split("|"); return el("option", { value: k, text: p[0] + ", lead time " + p[1] + (p[1] === "1" ? " week" : " weeks") }); }));
        polSel.disabled = !combos.length; toggle.disabled = !combos.length;
        if (source) Shelf.replace(source, sourceText());
        draw();
      });
    }
    function sourceText() { var s = data && ((data.sources && data.sources.replay) || data.source); return s ? (IS_MOCK ? "Sample data (mock mode)" : "Source: " + s) : ""; }
    pick.addEventListener("change", load);
    polSel.addEventListener("change", draw);
    toggle.addEventListener("click", function () { table_view = !table_view; toggle.setAttribute("aria-pressed", String(table_view)); toggle.textContent = table_view ? "Show as chart" : "Show as table"; draw(); });
    box.appendChild(el("div", { class: "fgrid2" }, [field("Product", pick), field("Policy and lead time", polSel), el("div", { class: "fld viewfld" }, [el("span", { class: "label", text: "View" }), toggle])]));
    box.appendChild(area);
    source = el("p", { class: "note src", "data-test": "source-note" });
    box.appendChild(source);
    var c = el("section", { class: "panel acard", "data-test": "card", "aria-labelledby": "bt-replay-h" }, [el("h2", { id: "bt-replay-h", text: "Replay one product, week by week" }), box]);
    load();
    return c;
  }

  function replayChart(rows) {
    var W = 720, H = 280, L = 52, R = 14, T = 16, B = 34, n = rows.length;
    var maxV = rows.reduce(function (m, r) { return Math.max(m, r.on_hand_start || 0, r.order_qty || 0, r.unmet || 0, r.on_hand_end || 0); }, 0) || 1;
    var sc = Shelf.niceTicks(maxV), x = function (i) { return L + (n === 1 ? (W - L - R) / 2 : i * (W - L - R) / (n - 1)); }, y = lin(0, sc.top, H - B, T);
    var bw = Math.max(4, Math.min(22, (W - L - R) / n * 0.5)), g = svg("g", {});
    sc.ticks.forEach(function (v) {
      g.appendChild(svg("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
      g.appendChild(svg("text", { class: "tick", "data-test": "axis-tick", x: L - 6, y: y(v) + 4, "text-anchor": "end", text: fmt(v, 0) }));
    });
    rows.forEach(function (r, k) {
      if (r.unmet > 0) g.appendChild(svg("rect", { class: "unmet", x: x(k) - bw / 2, y: y(r.unmet), width: bw, height: y(0) - y(r.unmet) }, [svg("title", { text: "Unmet demand " + fmt(r.unmet, 0) + " units in week of " + r.week_start })]));
    });
    g.appendChild(svg("polyline", { class: "hist", points: rows.map(function (r, k) { return x(k) + "," + y(r.on_hand_end || 0); }).join(" ") }));
    rows.forEach(function (r, k) {
      g.appendChild(svg("circle", { class: "dot", cx: x(k), cy: y(r.on_hand_end || 0), r: 3 }));
      if (r.order_qty > 0) g.appendChild(svg("path", { class: "ord", d: "M" + x(k) + " " + (y(r.order_qty) - 6) + " l5 6 l-5 6 l-5 -6 z" }, [svg("title", { text: "Order " + fmt(r.order_qty, 0) + " units placed in week of " + r.week_start })]));
    });
    [0, Math.floor((n - 1) / 2), n - 1].filter(function (v, k, a) { return a.indexOf(v) === k; }).forEach(function (k) {
      g.appendChild(svg("text", { class: "tick", "data-test": "axis-tick", x: x(k), y: H - 12, "text-anchor": k === 0 ? "start" : k === n - 1 ? "end" : "middle", text: shortDate(rows[k].week_start) }));
    });
    return el("figure", { class: "chartbox" }, [
      svg("svg", { class: "chart", "data-test": "chart", "data-chart": "replay", viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Weekly stock replay: on-hand stock at week end, orders placed and unmet demand. Use Show as table for the numbers." }, [g]),
      el("figcaption", { class: "legend" }, [el("span", {}, [el("i", { class: "sw-line-i" }), "on hand at week end"]), el("span", {}, [el("i", { class: "sw-diamond" }), "order placed (units)"]), el("span", {}, [el("i", { class: "sw-box unmet-sw" }), "unmet demand (units)"])])
    ]);
  }

  function replayTable(rows) {
    return table(["Week", "On hand at start", "Order placed", "Arrived", "Demand", "Sold", "Unmet", "On hand at end"], rows.map(function (r) {
      return { cells: [shortDate(r.week_start), { t: num(r.on_hand_start, 1), n: 1 }, { t: num(r.order_qty), n: 1 }, { t: num(r.arrived_qty, 1), n: 1 }, { t: num(r.demand), n: 1 }, { t: num(r.sold, 1), n: 1 }, { t: num(r.unmet, 1), n: 1 }, { t: num(r.on_hand_end, 1), n: 1 }] };
    }));
  }

  /* ---------- 6. explain a forecast ---------- */

  function explain(body) {
    loadInto(body, "Loading the product list...", function () {
      return products().then(function (r) {
        var plist = need(r);
        if (!plist.length) return empty("No products are available.");
        var pick = productSelect("ex-product", plist), weekSel = el("select", { id: "ex-week", "data-test": "ex-week" }), area = el("div", {}), req = 0, weekReq = 0;

        function load() {
          var mine = ++req;
          Shelf.replace(area, loading("Working out the explanation..."));
          ShelfApi.getExplain(pick.value, weekSel.value || undefined).then(function (res) {
            if (mine !== req) return;
            if (!res.ok) return Shelf.replace(area, failed(res.error, load));
            Shelf.replace(area, explainCards(res.data));
          });
        }
        function loadWeeks() {
          var mine = ++weekReq;
          Shelf.replace(weekSel, []); weekSel.disabled = true;
          ShelfApi.getForecast(pick.value).then(function (res) {
            if (mine !== weekReq) return;
            var weeks = [];
            if (res.ok) {
              arr(res.data.test_predictions).forEach(function (t) { weeks.push({ w: t.week_start, label: shortDate(t.week_start) + " (test week)" }); });
              if (res.data.next_week_forecast) weeks.push({ w: res.data.next_week_forecast.week_start, label: shortDate(res.data.next_week_forecast.week_start) + " (next week)" });
            }
            // Newest first, so the next forecast week is the default.
            weeks.reverse();
            Shelf.replace(weekSel, weeks.map(function (x) { return el("option", { value: x.w, text: x.label }); }));
            weekSel.disabled = !weeks.length;
            load();
          });
        }
        pick.addEventListener("change", loadWeeks);
        weekSel.addEventListener("change", load);
        loadWeeks();
        return [el("div", { class: "panel" }, el("div", { class: "fgrid2" }, [field("Product", pick), field("Target week", weekSel, "Weeks the model has a prediction for.")])), area];
      });
    });
  }

  // 1050 -> "1,050"; 12.5 -> "12.50". Whole numbers never get decimals.
  function plainValue(v) { return missing(v) ? "n/a" : (Number.isInteger(Number(v)) ? fmt(v, 0) : fmt(v, 2)); }

  var CALENDAR_FACTS = ["uk_bank_holiday_count", "trading_days_expected", "is_christmas_week"];

  function explainCards(d) {
    var out = [], feats = arr(d.features), names = feats.map(function (f) { return f.name; });
    var hist = arr(d.history_used);
    out.push(card("The 12 weeks of history the model saw", historyChart(hist), d, null));
    out.push(card("How the forecast was built", feats.length && !missing(d.base_value) && !missing(d.model_output) ? el("div", {}, [
      el("p", { class: "plain" }, "Model " + txt(d.model_name) + " starts from a base value of " + fmt(d.base_value, 1) + " units and ends at " + fmt(d.model_output, 1) + " units for the week of " + shortDate(d.target_week) + "."),
      waterfall(d), d.caption ? el("p", { class: "note", text: d.caption }) : null,
      el("h3", { class: "sub", text: "Every feature the served model uses (" + feats.length + ")" }),
      table(["Feature", { t: "Group", l: 1 }, "Value", "Contribution (units)"], feats.slice().sort(function (a, b) { return Math.abs(b.contribution) - Math.abs(a.contribution); }).map(function (f) {
        return { cells: [{ node: LB.featureNode(f.name), l: 1 }, { node: groupTag(f.group), l: 1 }, { t: plainValue(f.value), n: 1 }, { t: signed(f.contribution, 2), n: 1 }] };
      }), "ex", "explain-features")
    ]) : empty("No feature contributions are available for this product and week."), d, null));

    var cal = d.calendar, py = arr(d.prior_year), iv = d.interval || {};
    var unused = CALENDAR_FACTS.filter(function (c) { return names.indexOf(c) < 0; });
    out.push(card("Calendar and prior-year context", el("div", {}, [el("div", { class: "two" }, [
      el("div", {}, [el("h3", { text: "Calendar, week of " + shortDate(cal && cal.week_start) }), cal && (!missing(cal.uk_bank_holiday_count) || !missing(cal.trading_days_expected))
        ? kvList([["UK bank holidays", missing(cal.uk_bank_holiday_count) ? null : cal.uk_bank_holiday_count], ["Trading days expected", missing(cal.trading_days_expected) ? null : cal.trading_days_expected], ["Christmas week", missing(cal.is_christmas_week) ? null : (cal.is_christmas_week ? "yes" : "no")]])
        : empty("No calendar data is stored for this week.")]),
      el("div", {}, [el("h3", { text: "Same time last year" }), py.length ? table(["Week", "Units", "Orders"], py.map(function (p) { return { cells: [shortDate(p.week_start), { t: num(p.units), n: 1 }, { t: num(p.orders), n: 1 }] }; })) : empty("No prior-year weeks are stored for this target week.")])
    ]),
      feats.length && unused.length ? el("p", { class: "note", text: "Calendar facts are shown for context only: the served model does not take " + unused.map(function (c) { return LB.feature(c) || c; }).join(", ") + " as " + (unused.length === 1 ? "a feature" : "features") + "." }) : null]), d, null));

    out.push(card("Forecast interval (p10 to p90)", !missing(iv.p10) && !missing(iv.p90) ? intervalBar(iv, d.model_output) : empty("No interval is stored for this week."), d, null));
    return out;
  }

  function historyChart(hist) {
    if (!hist.length) return empty("No history is available.");
    var W = 720, H = 200, L = 48, R = 10, T = 12, B = 34, n = hist.length;
    var maxV = hist.reduce(function (m, h) { return Math.max(m, h.units || 0); }, 0) || 1;
    var sc = Shelf.niceTicks(maxV), y = lin(0, sc.top, H - B, T), slot = (W - L - R) / n, bw = slot * 0.6, g = svg("g", {});
    var closed = hist.filter(function (h) { return h.units === null || h.units === undefined; }).length;
    sc.ticks.forEach(function (v) { g.appendChild(svg("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) })); g.appendChild(svg("text", { class: "tick", x: L - 6, y: y(v) + 4, "text-anchor": "end", text: fmt(v, 0) })); });
    hist.forEach(function (h, k) {
      var cx = L + slot * k + slot / 2;
      if (h.units === null || h.units === undefined) {
        g.appendChild(svg("rect", { class: "closedbar", x: cx - bw / 2, y: y(sc.top), width: bw, height: y(0) - y(sc.top) }, [svg("title", { text: shortDate(h.week_start) + ": closed, no sales recorded" })]));
        g.appendChild(svg("text", { class: "tick", x: cx, y: y(0) - 8, "text-anchor": "middle", text: "closed" }));
      } else g.appendChild(svg("rect", { class: "hbar", x: cx - bw / 2, y: y(h.units), width: bw, height: y(0) - y(h.units) }, [svg("title", { text: shortDate(h.week_start) + ": " + fmt(h.units, 0) + " units" })]));
      if (k % 3 === 0 || k === n - 1) g.appendChild(svg("text", { class: "tick", x: cx, y: H - 12, "text-anchor": "middle", text: shortDate(h.week_start, true) }));
    });
    return el("figure", { class: "chartbox" }, [
      svg("svg", { class: "chart", "data-test": "chart", "data-chart": "history", viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Units sold in each of the 12 weeks before the target week." + (closed ? " Dashed columns marked closed are weeks with no sales." : "") }, [g]),
      el("figcaption", { class: "legend", text: "Units sold per week, oldest on the left." + (closed ? " Dashed columns marked \"closed\" are weeks the shop was shut, with no sales recorded." : "") })
    ]);
  }

  // Word-wrap to at most two lines of about `max` characters; the second line is cut with "..." only if it still does not fit.
  function wrapLabel(text, max) {
    var words = String(text).split(" "), lines = [""];
    words.forEach(function (w) {
      var cur = lines[lines.length - 1];
      if (cur && (cur + " " + w).length > max && lines.length < 2) lines.push(w);
      else lines[lines.length - 1] = cur ? cur + " " + w : w;
    });
    if (lines[1] && lines[1].length > max + 6) lines[1] = lines[1].slice(0, max + 3) + "...";
    return lines;
  }

  // Base value, then the biggest signed contributions, then the rest lumped together, then the model output.
  function waterfall(d) {
    var feats = arr(d.features).filter(function (f) { return !missing(f.contribution); }).slice().sort(function (a, b) { return Math.abs(b.contribution) - Math.abs(a.contribution); });
    var TOP = 8, shown = feats.slice(0, TOP), rest = feats.slice(TOP), steps = [];
    shown.forEach(function (f) { steps.push({ label: LB.feature(f.name) || f.name, internal: f.name, c: f.contribution, group: f.group }); });
    if (rest.length) steps.push({ label: plural(rest.length, "other feature", "other features"), c: rest.reduce(function (a, f) { return a + f.contribution; }, 0) });
    var cum = d.base_value, bars = [{ label: "Base value", from: 0, to: d.base_value, kind: "base", text: fmt(d.base_value, 1) }];
    steps.forEach(function (s) { var from = cum; cum += s.c; bars.push({ label: s.label, from: from, to: cum, kind: s.c >= 0 ? "up" : "down", text: signed(s.c, 1), sub: s.group, internal: s.internal }); });
    bars.push({ label: "Model output", from: 0, to: d.model_output, kind: "out", text: fmt(d.model_output, 1) });
    // The axis does not start at zero: the steps are small next to the base value, so the scale is cut to the range they cover.
    var lo = Infinity, hi = -Infinity;
    bars.forEach(function (b, i) { if (i > 0 && i < bars.length - 1) { lo = Math.min(lo, b.from, b.to); hi = Math.max(hi, b.from, b.to); } });
    lo = Math.min(lo, d.base_value, d.model_output); hi = Math.max(hi, d.base_value, d.model_output);
    var padW = (hi - lo) * 0.08 || 1; lo -= padW; hi += padW;
    bars[0].from = lo; bars[bars.length - 1].from = lo;
    // Labels wrap to at most two lines; the gutter is sized from the longest wrapped line (about 7.6 px per character at 14 px).
    var WRAP = 30, CH = 7.6;
    bars.forEach(function (b) { b.lines = wrapLabel(b.label, WRAP); });
    var longest = bars.reduce(function (m, b) { return b.lines.reduce(function (mm, l) { return Math.max(mm, l.length); }, m); }, 0);
    var W = 720, L = Math.ceil(longest * CH) + 20, R = 80, rowH = 38, T = 8, H = T + bars.length * rowH + 28, x = lin(lo, hi, L, W - R);
    var g = svg("g", {}, [svg("defs", {}, [svg("pattern", { id: "wf-hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
      [svg("line", { class: "wf-hatch", x1: 0, y1: 0, x2: 0, y2: 6 })])])]);
    bars.forEach(function (b, i) {
      var cy = T + i * rowH, x1 = x(Math.min(b.from, b.to)), x2 = x(Math.max(b.from, b.to));
      var lab = svg("text", { class: "tick lab", "data-test": "chart-label", x: L - 8, y: cy + (b.lines.length > 1 ? 15 : 21), "text-anchor": "end" }, [svg("title", { text: b.label + (b.internal ? " [" + b.internal + "]" : "") + (b.sub ? " (" + b.sub + ")" : "") })]);
      b.lines.forEach(function (ln, k) { lab.appendChild(svg("tspan", { x: L - 8, dy: k ? 15 : 0, text: ln })); });
      g.appendChild(lab);
      g.appendChild(svg("rect", { class: "wf-" + b.kind, "data-test": "wf-bar", "data-kind": b.kind, fill: b.kind === "down" ? "url(#wf-hatch)" : null, x: x1, y: cy + 5, width: Math.max(2, x2 - x1), height: 20 }));
      g.appendChild(svg("text", { class: "tick val", x: x2 + 6, y: cy + 21, text: b.text }));
      if (i > 0 && i < bars.length - 1) g.appendChild(svg("line", { class: "wf-link", x1: x(b.from), x2: x(b.from), y1: cy - 1, y2: cy + 5 }));
    });
    g.appendChild(svg("text", { class: "tick", x: x(lo), y: H - 6, "text-anchor": "start", text: fmt(lo, 0) + " units" }));
    g.appendChild(svg("text", { class: "tick", x: x(hi), y: H - 6, "text-anchor": "end", text: fmt(hi, 0) + " units" }));
    return el("figure", { class: "chartbox" }, [
      svg("svg", { class: "chart tall", "data-test": "chart", "data-chart": "waterfall", viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Waterfall from the base value to the model output, one bar per feature. The table below lists every feature." }, [g]),
      el("figcaption", { class: "legend" }, [el("span", {}, [el("i", { class: "sw-box wf-up-sw" }), "raises the forecast (+)"]), el("span", {}, [el("i", { class: "sw-box wf-down-sw" }), "lowers the forecast (-)"]), el("span", { text: "The axis starts at " + fmt(lo, 0) + " units, not zero. The eight biggest features are shown; the rest are added together." })])
    ]);
  }

  function intervalBar(iv, output) {
    var p10 = Number(iv.p10), p90 = Number(iv.p90), mark = Number(output), hi = Shelf.roundMax(Math.max(p90, isFinite(mark) ? mark : 0));
    return el("div", {}, [
      el("p", { class: "plain", text: "The model expects between " + fmt(p10, 0) + " and " + fmt(p90, 0) + " units, with " + (missing(output) ? "" : fmt(output, 0) + " as its central value.") }),
      el("div", { class: "ivbar", "aria-hidden": "true" }, [el("span", { class: "iv-range", style: "left:" + (p10 / hi * 100).toFixed(2) + "%;width:" + ((p90 - p10) / hi * 100).toFixed(2) + "%" }),
        missing(output) ? null : el("span", { class: "iv-mark", style: "left:" + Math.max(0, Math.min(100, mark / hi * 100)).toFixed(2) + "%" })]),
      el("div", { class: "iv-ends", "data-test": "interval-ends", "aria-hidden": "true" }, [el("span", { text: "0" }), el("span", { text: fmt(hi, 0) + " units" })]),
      el("p", { class: "note", text: "p10: " + fmt(p10, 1) + "  |  p90: " + fmt(p90, 1) + ". About 8 in 10 real weeks should land inside this range." })
    ]);
  }

  /* ---------- 7. how to get an output ---------- */

  function readLast() {
    try { var v = JSON.parse(window.sessionStorage.getItem(LAST_KEY) || "null"); return v && v.result ? v : null; } catch (e) { return null; }
  }

  function steps(body) {
    var last = readLast();
    if (!last) {
      Shelf.replace(body, card("How one forecast is made", el("div", {}, [
        empty("No prediction has been made in this browser tab yet."),
        el("p", {}, el("a", { class: "btn btn-primary", "data-test": "predict-link", href: "predict.html", text: "Make a prediction" }))
      ]), null));
      markContent(body);
      return;
    }
    var r = last.result, q = last.request || {};
    var featBox = el("div", {}, el("p", { class: "note", text: "Loading the features..." }));
    var modelBox = el("div", {});
    function drawModel(ex) {
      Shelf.replace(modelBox, kvList([["Model", ex && ex.model_name], ["Forecast for the week of", shortDate(r.week_start)], ["Forecast", missing(r.forecast_weekly) ? null : fmt(r.forecast_weekly, 0) + " units"],
        ["Range (p10 to p90)", missing(r.forecast_p10) || missing(r.forecast_p90) ? null : fmt(r.forecast_p10, 0) + " to " + fmt(r.forecast_p90, 0) + " units"]]) || el("p", { class: "note", text: "n/a" }));
    }
    drawModel(null);
    mark(body, "loaded");
    var cards = [
      stepBox(1, "Choose the product", kvList([["Product", r.product_id], ["Name", last.description], ["Lead time", missing(q.lead_time_weeks) ? null : q.lead_time_weeks + (q.lead_time_weeks === 1 ? " week" : " weeks")],
        ["Service level", missing(q.service_level) ? null : pct(q.service_level, 0)], ["Stock entered", q.on_hand === null || q.on_hand === undefined ? "not entered" : fmt(q.on_hand, 0)]])),
      stepBox(2, "Build the features", featBox),
      stepBox(3, "Run the model", modelBox),
      stepBox(4, "Apply the risk rule", el("div", {}, [
        kvList([["Stock on hand", missing(r.on_hand) ? null : fmt(r.on_hand, 0) + (r.on_hand_source ? " (" + r.on_hand_source + ")" : "")], ["Reorder point", missing(r.reorder_point) ? null : fmt(r.reorder_point, 0)],
          ["Days of cover", missing(r.days_of_cover) ? null : (r.days_of_cover >= 999 ? "no demand expected" : fmt(r.days_of_cover, 1))], ["Stockout chance", missing(r.stockout_probability) ? null : pct(r.stockout_probability, 0)],
          ["Suggested order", missing(r.recommended_order_qty) ? null : fmt(r.recommended_order_qty, 0) + " units"]]),
        r.risk_level ? el("p", { class: "an-verdict" }, [U.risk(r.risk_level), r.action ? U.stamp(r.action, { small: true }) : null]) : null,
        el("p", { class: "note", text: "Rule: risk is HIGH when stock is below the forecast demand over the lead time, and MEDIUM when it is below the reorder point." })
      ]))
    ];
    Shelf.replace(body, card("How one forecast is made", el("div", {}, [
      el("p", { class: "note", text: "These are the real values from the last prediction made in this tab" + (last.savedAt ? " (" + last.savedAt.replace("T", " ").slice(0, 19) + " UTC)" : "") + "." }),
      el("ol", { class: "steps" }, cards)
    ]), null));
    ShelfApi.getExplain(r.product_id, r.week_start).then(function (res) {
      if (!res.ok) { Shelf.replace(featBox, el("p", { class: "note", text: "The feature details could not be loaded: " + (res.error || "unknown error") })); return; }
      var d = res.data, f = arr(d.features), top = f.slice().sort(function (a, b) { return Math.abs(b.contribution) - Math.abs(a.contribution); }).slice(0, 3);
      var groups = []; f.forEach(function (x) { if (x.group && groups.indexOf(x.group) < 0) groups.push(x.group); });
      Shelf.replace(featBox, [kvList([["Features built", f.length || null], ["Feature groups", groups.map(groupText).join(", ")], ["History used", arr(d.history_used).length ? arr(d.history_used).length + " weeks" : null]]),
        top.length ? el("p", { class: "note", text: "Biggest pushes: " + top.map(function (t) { return t.name + " " + signed(t.contribution, 1); }).join(", ") }) : null,
        sourceNote(d, null)]);
      drawModel(d);
    });
  }

  function stepBox(n, title, content) {
    return el("li", { class: "step-box", "data-test": "step-box" }, [el("span", { class: "step-no num", text: String(n) }), el("h3", { text: title }), content]);
  }

  /* ---------- 8. system log ---------- */

  var logTimer = null;
  function stopLogTimer() { if (logTimer) { clearInterval(logTimer); logTimer = null; } }
  window.addEventListener("pagehide", stopLogTimer);

  function systemLog(body) {
    var tableBox = el("div", {}), countBox = el("div", {}), status = el("p", { class: "note", role: "status" });
    var refresh = el("button", { type: "button", class: "btn", text: "Refresh" });
    var auto = el("button", { type: "button", class: "btn", "data-test": "auto-refresh", "aria-pressed": "false", text: "Auto-refresh: off" });
    var req = 0;

    function load() {
      var mine = ++req;
      status.textContent = "Loading...";
      mark(body, "loading");
      Promise.all([ShelfApi.getLogs(50, 0), ShelfApi.getHealth()]).then(function (res) {
        if (mine !== req) return;
        var logs = res[0], health = res[1];
        status.textContent = logs.ok ? "Updated " + new Date().toLocaleTimeString("en-GB") : "";
        mark(body, !logs.ok ? "error" : arr(logs.data).length ? "loaded" : "empty");
        if (!logs.ok) Shelf.replace(tableBox, failed(logs.error, load));
        else {
          var rows = arr(logs.data);
          Shelf.replace(tableBox, rows.length ? table(["Time", "Method", "Path", "Status", "Duration (ms)"], rows.map(function (l) {
            return { cells: [txt(l.created_at).replace("T", " "), { t: txt(l.method), n: 1 }, { t: txt(l.path), n: 1 }, { t: txt(l.status), n: 1 }, { t: num(l.duration_ms, 1), n: 1 }] };
          }), "logs", "log-table") : empty("No requests have been logged yet."));
        }
        var tables = health.ok && health.data && health.data.database && health.data.database.tables;
        Shelf.replace(countBox, tables && Object.keys(tables).length ? table(["Table", "Rows"], Object.keys(tables).map(function (k) { return { cells: [k, { t: num(tables[k]), n: 1 }] }; }))
          : (health.ok ? empty("The API did not report any table counts.") : failed(health.error, load)));
      });
    }
    refresh.addEventListener("click", load);
    auto.addEventListener("click", function () {
      var on = auto.getAttribute("aria-pressed") !== "true";
      auto.setAttribute("aria-pressed", String(on));
      auto.textContent = "Auto-refresh: " + (on ? "on" : "off");
      stopLogTimer();
      if (on) logTimer = setInterval(load, LOG_REFRESH_MS);
    });
    Shelf.replace(body,
      card("Request log", el("div", {}, [
        el("p", { class: "note", text: "The request middleware writes one row to api_logs for every API call, so this table is the API's own record of what it served." }),
        el("div", { class: "fbar" }, [refresh, auto, status]), tableBox]), { source: "MySQL tables: api_logs" }),
      card("Rows in each table", countBox, { source: "GET /api/health (live row counts)" }));
    load();
  }

  /* ---------- shell: aisle index ---------- */

  var SECTIONS = [
    { id: "lineage", label: "Data and lineage", run: lineage },
    { id: "features", label: "Features", run: features },
    { id: "tuning", label: "Tuning", run: tuning },
    { id: "evaluation", label: "Evaluation", run: evaluation },
    { id: "backtest", label: "Business backtest", run: backtest },
    { id: "explain", label: "Explain a forecast", run: explain },
    { id: "output", label: "How to get an output", run: steps },
    { id: "log", label: "System log", run: systemLog }
  ];

  var loaded = {}, panes = {}, buttons = {}, current = null;
  var STATUS = { idle: "not opened yet", loading: "loading", loaded: "loaded", empty: "no data", error: "could not be loaded" };

  // The status dot of a section in the index: its shape changes and the word is read out.
  function mark(pane, status) {
    var b = buttons[pane.dataset.id];
    b.dataset.status = status;
    b.title = b.dataset.label + ": " + STATUS[status];
    b.lastChild.textContent = ", " + STATUS[status];
  }

  // A section is empty when every card in it (or the section itself) shows only an empty state.
  function markContent(pane) {
    var blocks = [].slice.call(pane.querySelectorAll('[data-test="card"]'));
    if (!blocks.length) blocks = [pane];
    mark(pane, blocks.every(function (c) { return c.querySelector('[data-kind="empty"]'); }) ? "empty" : "loaded");
  }

  function show(id, focus) {
    if (!panes[id]) id = SECTIONS[0].id;
    if (current === "log" && id !== "log") stopLogTimer();
    current = id;
    SECTIONS.forEach(function (s) {
      panes[s.id].hidden = s.id !== id;
      if (s.id === id) buttons[s.id].setAttribute("aria-current", "true"); else buttons[s.id].removeAttribute("aria-current");
    });
    // On narrow screens the index scrolls sideways: keep the current entry in view without moving the page.
    var b = buttons[id], list = b.parentNode.parentNode;
    if (list.scrollWidth > list.clientWidth) list.scrollLeft += b.getBoundingClientRect().left - list.getBoundingClientRect().left - (list.clientWidth - b.offsetWidth) / 2;
    if (!loaded[id] || id === "output") {   // "output" reads the latest prediction every time it is opened
      loaded[id] = true;
      SECTIONS.filter(function (s) { return s.id === id; })[0].run(panes[id]);
    }
    if (focus && history.replaceState) history.replaceState(null, "", "#" + id);
  }

  function build() {
    var list = el("nav", { class: "an-index", "aria-label": "Analysis sections" }, [el("span", { class: "micro", text: "Aisle index" }), el("ol", {}, SECTIONS.map(function (s, i) {
      var b = el("button", { type: "button", "data-test": "section-btn", "data-status": "idle", "data-label": s.label, on: { click: function () { show(s.id, true); } } }, [
        el("span", { class: "n", text: "0" + (i + 1) }), el("span", { text: s.label }), el("span", { class: "st", "aria-hidden": "true" }), el("span", { class: "sr-only", text: ", " + STATUS.idle })
      ]);
      buttons[s.id] = b;
      return el("li", {}, b);
    }))]);
    var main = el("div", { class: "an-panes" }, SECTIONS.map(function (s, i) {
      panes[s.id] = el("div", { id: "pane-" + s.id, "data-test": "pane-" + s.id, "data-id": s.id, class: i < 4 ? "apane stack" : "apane apane-v1", hidden: true });
      return panes[s.id];
    }));
    Shelf.replace(root, el("div", { class: "an-layout" }, [list, main]));
    show(location.hash.replace("#", ""), false);
    window.addEventListener("hashchange", function () { show(location.hash.replace("#", ""), false); });
  }

  build();
})();
