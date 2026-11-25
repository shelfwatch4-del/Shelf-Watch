/* Analysis page: eight sections that show where the numbers come from. Each section loads when it is
   first opened. All data comes from ShelfApi (js/api.js); a missing part gets an empty state, never a
   made-up number. Every card ends with the "Source:" caption the API sends. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber, root = document.getElementById("page-content");
  var SVGNS = "http://www.w3.org/2000/svg";
  var LAST_KEY = "shelfwatch-last-prediction";
  var LOG_REFRESH_MS = 10000;

  /* ---------- helpers ---------- */

  function missing(v) { return v === null || v === undefined || v === "" || (typeof v === "number" && !isFinite(v)); }
  function pct(v, d) { return missing(v) ? "n/a" : fmt(Number(v) * 100, d == null ? 1 : d) + "%"; }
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

  // The caption a card ends with. `key` picks a per-block caption, else the whole-response one.
  function sourceNote(data, key) {
    var s = data && ((data.sources && key && data.sources[key]) || data.source);
    return typeof s === "string" && s ? el("p", { class: "note src", "data-test": "source-note", text: IS_MOCK ? "Sample data (mock mode)" : "Source: " + s }) : null;
  }

  function card(title, kids, data, key, id) {
    var h = el("h2", { text: title });
    if (id) h.id = id;
    return el("section", { class: "panel acard", "data-test": "card", "aria-labelledby": id || null }, [h, kids, sourceNote(data, key)]);
  }

  function empty(text) { return Shelf.renderState({ empty: text }); }

  // Bars share ONE scale per list: the track ends at the next round number above the largest value, and that
  // end is printed under the list. A track is full only when its value is that maximum.
  // barList(rows, fmtTop) where each row is {label, value, text, opts}.
  function barList(rows, fmtTop, scaleTop) {
    var top = scaleTop || Shelf.roundMax(rows.reduce(function (m, r) { return Math.max(m, Number(r.value) || 0); }, 0));
    return el("ul", { class: "abars" }, rows.map(function (r) { return barRow(r.label, (Number(r.value) || 0) / top, r.text, r.opts); }).concat(
      el("li", { class: "abar abar-scale", "data-test": "bar-scale" }, [el("span", {}), el("span", { class: "abar-ends", "data-test": "bar-ends" }, [el("span", { text: "0" }), el("span", { text: fmtTop(top) })]), el("span", {})])));
  }

  // A horizontal bar row: label, track with fill (0..1 of the track), value text. `cls` colours the fill.
  function barRow(label, share, valueText, opts) {
    opts = opts || {};
    var s = Math.max(0, Math.min(1, share || 0));
    return el("li", { class: "abar", "data-test": "bar-row", title: opts.title || null }, [
      el("span", { class: "abar-label" }, [label, opts.sub ? el("small", { text: opts.sub }) : null]),
      el("span", { class: "abar-track", "data-test": "bar-track", "aria-hidden": "true" },
        [el("span", { class: "abar-fill " + (opts.cls || ""), "data-test": "bar-fill", style: "--w:" + (s * 100).toFixed(2) + "%;" + (opts.color ? "--c:" + opts.color : "") }),
          opts.mark != null ? el("span", { class: "abar-mark", style: "left:" + (Math.max(0, Math.min(1, opts.mark)) * 100).toFixed(2) + "%" }) : null]),
      el("span", { class: "abar-val num", text: valueText })
    ]);
  }

  // heads: strings, or {t, l:1} for a left-aligned column. Cells: text, {t, n:1} numeric, or {node, l:1} left-aligned.
  // `test` is the data-test hook of the table; a row's `mark` ("served" or "baseline") becomes data-mark.
  function table(heads, rows, cls, test) {
    return el("div", { class: "scroll", "data-test": "table-scroll" }, el("table", { class: cls || "", "data-test": test || "table" }, [
      el("thead", {}, el("tr", {}, heads.map(function (h) { return el("th", { scope: "col", class: h && h.l ? "l" : null, "data-test": "head-cell", "data-align": h && h.l ? "left" : null, text: h && h.t !== undefined ? h.t : h }); }))),
      el("tbody", {}, rows.map(function (r) {
        return el("tr", { class: r.cls || null, "data-test": "table-row", "data-mark": r.mark || null }, r.cells.map(function (c) { return el("td", { class: c && c.l ? "l" : c && c.n ? "n" : null, "data-test": "cell", "data-align": c && c.l ? "left" : null }, c && c.node ? c.node : (c && c.t !== undefined ? c.t : c)); }));
      }))
    ]));
  }

  function kvList(pairs) {
    var shown = pairs.filter(function (p) { return !missing(p[1]); });
    if (!shown.length) return null;
    return el("dl", { class: "kv" }, shown.map(function (p) { return [el("dt", { text: p[0] }), el("dd", { text: String(p[1]) })]; }));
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

  function field(label, input, hint) {
    return el("div", { class: "fld" }, [el("label", { for: input.id, text: label }), input, hint ? el("span", { class: "hint", text: hint }) : null]);
  }

  // Runs `fill(body)` (async, returns nodes or throws a message) inside a section with loading and retry states.
  function loadInto(body, loadingText, work) {
    var run = function () {
      Shelf.replace(body, Shelf.renderState({ loading: loadingText }));
      work().then(function (nodes) { if (nodes !== undefined) Shelf.replace(body, nodes); }, function (err) {
        Shelf.replace(body, Shelf.renderState({ error: (err && err.message) || true }, run));
      });
    };
    run();
  }

  function need(r) { if (!r.ok) throw new Error(r.error || "The data could not be loaded."); return r.data; }

  /* ---------- 1. data and lineage ---------- */

  function lineage(body) {
    loadInto(body, "Loading the data lineage...", function () {
      return ShelfApi.getLineage().then(function (r) {
        var d = need(r), out = [];
        var ds = arr(d.datasets);
        out.push(card("The two datasets", ds.length ? el("div", { class: "dgrid" }, ds.map(function (s) {
          return el("div", { class: "dcard", "data-test": "dataset-card" }, [
            el("h3", { text: txt(s.name) }),
            el("span", { class: "badge", text: txt(s.role) }),
            el("p", { class: "num dnum", text: num(s.rows_raw) }),
            el("p", { class: "note", text: "raw rows" }),
            el("p", { class: "note", text: shortDate(s.date_min) + " to " + shortDate(s.date_max) })
          ]);
        })) : empty("No dataset records are stored."), d, "datasets"));

        var fun = arr(d.funnel);
        out.push(card("Cleaning funnel: rows remaining after each step", fun.length
          ? barList(fun.map(function (f) { return { label: txt(f.step), value: f.rows_remaining, text: num(f.rows_remaining), opts: { sub: f.note || null } }; }), function (t) { return num(t); })
          : empty("No cleaning steps are stored."), d, "funnel"));

        out.push(card("Train, validation and test weeks", timeline(d.split), d, "split"));

        var o = d.overlap_check;
        out.push(card("Overlap check", o ? el("div", {}, [
          el("p", { class: "plain" }, [el("span", { class: "badge " + (o.ok ? "ok-b" : "bad-b"), text: o.ok ? "Passed" : "Overlap found" }),
            " " + (o.ok ? "No week appears in both the prior-year data and the demand weeks, so a feature never reads the target year." : "Some weeks appear in both the prior-year data and the demand weeks.")]),
          kvList([["Shared weeks", num(o.shared_weeks)], ["Prior-year weeks", num(o.prior_year_weeks)], ["Demand weeks", num(o.demand_weeks)],
            ["Raw files overlap", missing(o.raw_overlap_days) ? null : num(o.raw_overlap_days) + " days" + (o.raw_overlap_from ? " (" + shortDate(o.raw_overlap_from) + " to " + shortDate(o.raw_overlap_to) + ")" : "")]])
        ]) : empty("No overlap check result is stored."), d, "overlap_check"));
        return out;
      });
    });
  }

  function timeline(split) {
    var parts = ["train", "val", "test"].filter(function (k) { return split && split[k] && Number(split[k].n_weeks) > 0; });
    if (!parts.length) return empty("The week split is not stored yet.");
    var names = { train: "Train", val: "Validation", test: "Test" };
    return el("div", {}, [
      split.rule ? el("p", { class: "note", text: "Rule: " + split.rule }) : null,
      el("ol", { class: "tl" }, parts.map(function (k) {
        var p = split[k];
        return el("li", { class: "tl-seg tl-" + k, "data-test": "tl-seg", "data-kind": k, style: "flex-grow:" + Number(p.n_weeks) }, [
          el("strong", { text: names[k] }),
          el("span", { text: num(p.n_weeks) + " weeks" }),
          el("small", { text: shortDate(p.first_week) + " to " + shortDate(p.last_week) })
        ]);
      })),
      arr(split.closed_weeks).length ? el("p", { class: "note", text: "Closed weeks (shop shut, no sales): " + split.closed_weeks.map(shortDate).join(", ") }) : null
    ]);
  }

  /* ---------- 2. features ---------- */

  // Written from src/explain.py (generate_feature_importance_csv -> compute_feature_importance), the script that stores these rows.
  var IMPORTANCE_METHOD = "How to read this: a Ridge regression was refitted on the training weeks, using the 15 core features rather than the served feature list, " +
    "and blended 80/20 with the 4-week moving average, the same weighting the served ensemble uses. Each bar is that feature's share of the average absolute " +
    "contribution to the forecast over the held-out test weeks (coefficient times the standardised value, scaled by the blend weights). The bars add up to 100% and share one scale, printed under the chart.";

  var MEANINGFUL_PTS = 0.10;   // a WAPE change smaller than this many percentage points is "no meaningful change"

  // A group keeps the same colour on every page section: base, g1..g4 are fixed, anything else follows.
  var GROUP_ORDER = ["base", "g1", "g2", "g3", "g4"];
  function groupColors(list) {
    var order = [], map = {};
    list.forEach(function (g) { if (order.indexOf(g) < 0) order.push(g); });
    order.sort(function (a, b) { var x = GROUP_ORDER.indexOf(a), y = GROUP_ORDER.indexOf(b); return (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || (a < b ? -1 : 1); });
    order.forEach(function (g) {
      var i = GROUP_ORDER.indexOf(g);
      map[g] = "var(--g" + (((i < 0 ? GROUP_ORDER.length + order.indexOf(g) : i)) % 6 + 1) + ")";
    });
    return { order: order, map: map };
  }
  // Display labels (js/labels.js) are a view layer: the internal name stays as a tooltip and small grey text.
  var LB = window.ShelfLabels || { feature: function () { return null; }, groupMeaning: function () { return null; }, groupShort: function () { return null; }, setName: function () { return null; }, group: function () { return null; }, featureNode: function (n) { return document.createTextNode(n); } };
  function groupText(g) { return LB.groupMeaning(g) || String(g); }
  // Colour chip plus a short group name; the full meaning and the internal code are in the tooltip.
  function groupTag(g) {
    var name = missing(g) ? "n/a" : String(g), meaning = LB.groupMeaning(name), short = LB.groupShort(name) || meaning || name;
    return el("span", { class: "gtag", "data-test": "group-tag", title: meaning ? meaning + " [" + name + "]" : name }, [el("i", { class: "sw-box", "data-test": "group-swatch", style: "background:" + groupColors([name]).map[name] }), short]);
  }
  // "base+g3" -> "Recent sales and product history + Same period last year"
  function comboText(name) { return String(name).split("+").map(function (p) { return LB.groupMeaning(p.trim()) || p.trim(); }).join(" + "); }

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
        var d = need(res[0]), info = res[1].ok ? res[1].data : null, servedList = res[2], out = [];
        var served = servedList ? servedList.map(function (f) { return f.name; }) : null;
        var servedGroups = info && Array.isArray(info.feature_groups) ? info.feature_groups : null;
        var imp = byKey(d.importance, "gain_importance");
        var gc = groupColors(imp.map(function (i) { return i.group || "base"; }).concat(arr(d.groups).map(function (g) { return g.group; })));

        // Chip counts come from the served feature list (feature_list.json, via explain) when it is available;
        // the importance file only covers the features it happened to score, so it is the fallback.
        var chipGroups = arr(d.groups).map(function (g) { return { group: g.group, count: arr(g.features).length }; });
        if (servedList) {
          var counts = {};
          servedList.forEach(function (f) { counts[f.group] = (counts[f.group] || 0) + 1; });
          chipGroups = Object.keys(counts).map(function (g) { return { group: g, count: counts[g] }; });
          arr(d.groups).forEach(function (g) { if (!(g.group in counts)) chipGroups.push({ group: g.group, count: 0 }); });
          chipGroups.sort(function (a, b) { var x = GROUP_ORDER.indexOf(a.group), y = GROUP_ORDER.indexOf(b.group); return (x < 0 ? 99 : x) - (y < 0 ? 99 : y); });
        }
        chipGroups.forEach(function (c) { if (!gc.map[c.group]) gc.map[c.group] = groupColors([c.group]).map[c.group]; });
        out.push(card("Feature groups", chipGroups.length ? el("div", {}, [
          el("ul", { class: "chips" }, chipGroups.map(function (g) {
            var used = servedGroups ? servedGroups.indexOf(g.group) >= 0 : null;
            return el("li", { class: "chip", "data-test": "group-chip", style: "--c:" + gc.map[g.group], title: g.group }, [el("strong", { text: groupText(g.group) }), el("small", { class: "lbl-id", text: g.group }), el("small", { text: plural(g.count, "feature", "features") + (servedList ? " in the served set" : "") }),
              used === null ? null : el("small", { class: used ? "tagok" : "", text: used ? "used by the served model" : "not used by the served model" })]);
          })),
          servedGroups ? el("p", { class: "note", text: "The served model (" + txt(info.model_name) + ") uses these groups: " + servedGroups.map(function (g) { return groupText(g) + " (" + g + ")"; }).join(", ") + "." }) : null
        ]) : empty("No feature groups are stored."), d, "groups"));

        var inSet = served ? function (f) { return served.indexOf(f) >= 0; } : null;
        var outside = inSet ? imp.filter(function (i) { return !inSet(i.feature); }).map(function (i) { return i.feature; }) : [];
        var noRow = served ? served.filter(function (f) { return !imp.some(function (i) { return i.feature === f; }); }) : [];
        var totalImp = imp.reduce(function (t, i) { return t + (Number(i.gain_importance) || 0); }, 0);
        var offRows = inSet ? imp.filter(function (i) { return !inSet(i.feature); }) : [];
        var offShare = totalImp > 0 ? offRows.reduce(function (t, i) { return t + (Number(i.gain_importance) || 0); }, 0) / totalImp : 0;
        function featText(f) { var l = LB.feature(f); return l ? l + " (" + f + ")" : f; }
        var mergedBanner = null;
        if (served) {
          var bits = [];
          if (outside.length) bits.push(plural(outside.length, "of the " + imp.length + " rows here uses a feature", "of the " + imp.length + " rows here use features") + " that the served model does not use: " + outside.map(featText).join(", ") + ". Together they carry " + pct(offShare, 1) + " of the total importance shown, so this chart describes a stored run, not the served model.");
          if (noRow.length) bits.push(plural(noRow.length, "served feature has", "served features have") + " no importance row: " + noRow.map(featText).join(", ") + ".");
          mergedBanner = bits.length ? el("p", { class: "notes alert", "data-test": "banner", "data-tone": "alert", text: bits.join(" ") }) : el("p", { class: "note", text: "All " + imp.length + " importance rows are in the served feature set (" + served.length + " features)." });
        }
        out.push(card("Feature importance (stored run)", imp.length ? el("div", { class: "imp" }, [
          mergedBanner,
          el("p", { class: "note", text: IMPORTANCE_METHOD }),
          barList(imp.map(function (i) {
            var g = i.group || "base", off = inSet && !inSet(i.feature), label = LB.feature(i.feature);
            return { label: el("span", { title: groupText(g) }, [
                el("span", { class: "imp-name" }, [label || i.feature, off ? el("span", { class: "badge amber", "data-test": "tag-outside", text: "not in served set" }) : null]),
                label ? el("small", { class: "lbl-id", text: i.feature }) : null]),
              value: i.gain_importance, text: pct(i.gain_importance, 1),
              opts: { color: gc.map[g], title: (label || i.feature) + " [" + i.feature + "] | " + groupText(g) + " (" + g + ")" + (off ? " | not in the served feature set" : "") } };
          }), function (t) { return pct(t, 0); }),
          el("p", { class: "legend", "data-test": "legend" }, gc.order.map(function (g) { return el("span", {}, [el("i", { class: "sw-box", style: "background:" + gc.map[g] }), groupText(g)]); }))
        ]) : empty("No feature importance is stored."), d, "importance"));

        out.push(card("Ablation: does adding a group help?", ablation(arr(d.ablation), servedGroups, info && info.model_name, served), d, "ablation"));
        return out;
      });
    });
  }

  // "base+g3 (raw)" -> {name: "base+g3", mode: "raw"}
  function splitGroups(label) {
    var m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(String(label));
    return m ? { name: m[1], mode: m[2] } : { name: String(label), mode: null };
  }

  function wapeChange(diffPts) {
    var r = Math.round(diffPts * 100) / 100;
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
      return { name: g.name, run: txt(a.model_name) + (g.mode ? " (" + g.mode + ")" : ""), model: a.model_name, wape: a.val_wape, bias: a.val_bias, note: a.note };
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

    var area = el("div", {}), sel = el("select", { id: "abl-run", "data-test": "ablation-run" }, runs.map(function (r) { return el("option", { value: r, text: r }); }));
    sel.value = run;
    var models = [];
    rows.forEach(function (r) { if (models.indexOf(r.model) < 0) models.push(r.model); });
    var servedAblated = servedModel && models.indexOf(servedModel) >= 0;

    function draw() {
      var mine = rows.filter(function (r) { return r.run === sel.value; }), baseRow = mine.filter(function (r) { return r.name === "base"; })[0];
      var base = baseRow ? baseRow.wape : null, sorted = mine.slice().sort(function (a, b) { return a.wape - b.wape; });
      var others = mine.filter(function (r) { return r !== baseRow; });
      var best = others.reduce(function (m, r) { return !m || r.wape < m.wape ? r : m; }, null);
      var headline;
      if (base === null) headline = "This run has no plain \"base\" row, so no comparison is shown.";
      else {
        var gain = (base - best.wape) * 100, flat = others.filter(function (r) { return Math.abs((r.wape - base) * 100) < MEANINGFUL_PTS; }).map(function (r) { return r.name; });
        headline = (gain >= MEANINGFUL_PTS ? "Best gain: " + (setLabel(best.name) || best.name) + " lowers validation WAPE by " + fmt(gain, 2) + " pts, from " + pct(base, 2) + " to " + pct(best.wape, 2) + ". " : "No feature set lowers validation WAPE by " + MEANINGFUL_PTS.toFixed(2) + " pts or more. ")
          + (flat.length ? "No meaningful gain (under " + MEANINGFUL_PTS.toFixed(2) + " pts either way): " + flat.map(function (n) { return setLabel(n) || n; }).join(", ") + "." : "Every other set changed WAPE by " + MEANINGFUL_PTS.toFixed(2) + " pts or more.");
      }
      Shelf.replace(area, [
        el("p", { class: "plain", text: headline }),
        el("p", { class: "note", text: "This table is the " + sel.value + " run: " + plural(mine.length, "feature set", "feature sets") + " scored on validation data, each compared with that run's own base row." +
          (servedModel ? (servedAblated ? "" : " The served model (" + servedModel + ") was not ablated itself, so the \"served groups\" tag marks the row that matches its feature set (" + servedName + ", " + (served ? served.length : "?") + " features) as scored on this run's model.") : "") }),
        servedName ? el("p", { class: "note", text: WHY_SERVED }) : null,
        table(["Feature set", "Validation WAPE", "Change vs base", "Bias (units)", "Meaningful gain?"], sorted.map(function (r) {
          var diff = base === null ? null : (r.wape - base) * 100, verdict;
          if (r === baseRow) verdict = "reference";
          else if (diff === null) verdict = "n/a";
          else if (diff <= -MEANINGFUL_PTS) verdict = "yes";
          else if (diff >= MEANINGFUL_PTS) verdict = "no, worse";
          else verdict = "no meaningful change";
          var tag = servedName && r.name === servedName ? el("span", { class: "badge", text: servedAblated ? "served model" : "served groups" }) : null;
          return { cls: tag ? "sel" : null, mark: tag ? "served" : null, cells: [{ node: el("span", { title: r.name }, [setLabel(r.name) || r.name, tag ? " " : null, tag, setLabel(r.name) ? el("small", { class: "lbl-id", "data-test": "internal-name", text: r.name }) : null]) }, { t: pct(r.wape, 2), n: 1 }, { t: diff === null ? "n/a" : wapeChange(diff), n: 1 }, { t: signed(r.bias, 1), n: 1 }, { t: verdict, n: 1 }] };
        }), "abl")
      ]);
    }
    sel.addEventListener("change", draw);
    draw();
    return el("div", {}, [runs.length > 1 ? field("Ablation run (model and target mode)", sel, runs.length + " runs are stored; each has its own base row.") : null, area]);
  }

  /* ---------- 3. tuning ---------- */

  function tuning(body) {
    loadInto(body, "Loading the tuning trials...", function () {
      return Promise.all([ShelfApi.getTuning(), ShelfApi.getModelInfo(), ShelfApi.getMetrics()]).then(function (res) {
        var d = need(res[0]), info = res[1].ok ? res[1].data : null, metrics = res[2].ok ? arr(res[2].data) : [], out = [];
        var trials = arr(d.trials).filter(function (t) { return !missing(t.mean_val_wape); });
        out.push(card("Validation WAPE of every trial", trials.length ? el("div", {}, [servedLine(info, metrics), tuneChart(trials), tuneTable(d)]) : empty("No tuning trials are stored."), d, "trials"));
        var bp = d.best_params || {}, names = Object.keys(bp);
        out.push(card("Best parameters", names.length ? el("div", { class: "dgrid" }, names.map(function (c) {
          var p = bp[c] && typeof bp[c] === "object" ? bp[c] : {};
          return el("div", { class: "dcard" }, [el("h3", { text: c }), kvList(Object.keys(p).map(function (k) { return [k, p[k]]; })) || el("p", { class: "note", text: "No parameters stored." })]);
        })) : empty("No best parameters are stored."), d, "best_params"));
        return out;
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
    return el("p", { class: "plain" }, "The served model is " + name + (parts ? " (" + parts + ")" : "") + ". " +
      (lowest ? "It has the lowest validation WAPE of the " + val.length + " models compared (" + pct(mine.WAPE, 2) + (others.length ? ", against " + pct(others[0].WAPE, 2) + " for " + others[0].model_name : "") + "), which is how the best model is chosen (FR-M-7)."
        : "Its validation WAPE is " + pct(mine.WAPE, 2) + ", not the lowest of the " + val.length + " models compared (" + others[0].model_name + " has " + pct(others[0].WAPE, 2) + ")."));
  }

  function tuneChart(trials) {
    var names = [], lo = Infinity, hi = -Infinity;
    trials.forEach(function (t) { if (names.indexOf(t.candidate) < 0) names.push(t.candidate); lo = Math.min(lo, t.mean_val_wape); hi = Math.max(hi, t.mean_val_wape); });
    var W = 720, L = 190, R = 40, rowH = 66, T = 14, H = T + names.length * rowH + 34, x = lin(lo, hi === lo ? lo + 0.01 : hi, L + 8, W - R);
    var g = svg("g", {}), labels = svg("g", {});
    for (var i = 0; i <= 4; i++) {
      var v = lo + (hi - lo) * i / 4;
      g.appendChild(svg("line", { class: "grid", x1: x(v), x2: x(v), y1: T, y2: H - 28 }));
      g.appendChild(svg("text", { class: "tick", x: x(v), y: H - 10, "text-anchor": "middle", text: pct(v, 1) }));
    }
    names.forEach(function (c, row) {
      var cy = T + row * rowH + rowH / 2 + 8;
      g.appendChild(svg("text", { class: "tick lab", x: L - 10, y: cy + 4, "text-anchor": "end", text: c }));
      g.appendChild(svg("line", { class: "grid", x1: L, x2: W - R, y1: cy, y2: cy }));
      var mine = trials.filter(function (t) { return t.candidate === c; });
      mine.filter(function (t) { return !t.is_best; }).forEach(function (t) {
        g.appendChild(svg("circle", { class: "dot", cx: x(t.mean_val_wape), cy: cy + ((t.trial_no % 3) - 1) * 8, r: 3.5 }, [svg("title", { text: "Trial " + t.trial_no + ": " + pct(t.mean_val_wape, 2) })]));
      });
      // Best markers are drawn last, in one style, and their labels sit above the strip clear of the other rows.
      mine.filter(function (t) { return t.is_best; }).forEach(function (t) {
        var bx = x(t.mean_val_wape);
        g.appendChild(svg("circle", { class: "dot best", "data-test": "best-trial", cx: bx, cy: cy, r: 7 }, [svg("title", { text: "Best trial " + t.trial_no + ": " + pct(t.mean_val_wape, 2) })]));
        labels.appendChild(svg("text", { class: "tick bestlab", x: bx, y: cy - 20, "text-anchor": bx > W - 130 ? "end" : bx < L + 90 ? "start" : "middle", text: "Best trial #" + t.trial_no + ": " + pct(t.mean_val_wape, 2) }));
      });
    });
    g.appendChild(labels);
    return el("figure", { class: "chartbox" }, [
      svg("svg", { class: "chart tall", "data-test": "chart", "data-chart": "tuning", viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": "Validation WAPE of each tuning trial, one row per candidate. Lower is better. The table below lists the best value for each candidate." }, [g]),
      el("figcaption", { class: "legend" }, [el("span", {}, [el("i", { class: "sw-dot" }), "trial"]), el("span", {}, [el("i", { class: "sw-dot big" }), "best trial"]),
        el("span", { text: "Lower WAPE is better. The axis starts at " + pct(lo, 2) + ", the lowest value shown, not at zero." })])
    ]);
  }

  function tuneTable(d) {
    var c = arr(d.candidates);
    if (!c.length) return null;
    return table(["Candidate", "Trials", "Best validation WAPE"], c.map(function (x) { return { cells: [x.candidate, { t: num(x.n_trials), n: 1 }, { t: pct(x.best_mean_val_wape, 2), n: 1 }] }; }), "rnum");
  }

  /* ---------- 4. evaluation ---------- */

  var SMALL_SAMPLE = 30;   // fewer rows than this and a WAPE is shaky
  var TIED_PTS = 0.5;      // served model and best baseline closer than this many WAPE points are "effectively tied"

  function isBaseline(name) { return /^(naive|moving_avg)/.test(String(name)); }

  // "n=272, bias +3.6 units" plus a "small sample" tag when n is under 30.
  function errSub(r, showN) {
    var small = !missing(r.n) && Number(r.n) < SMALL_SAMPLE;
    return el("small", {}, [(showN ? "n=" + num(r.n) + ", " : "") + "bias " + signed(r.bias, 1) + " units", small ? " " : null, small ? el("span", { class: "badge small", text: "small sample" }) : null]);
  }

  function errorBars(rows, firstHead, top) {
    if (!rows.length) return empty("Nothing is stored for this breakdown.");
    return barList(rows.map(function (r) { return { label: el("span", {}, [txt(r.key), errSub(r, true)]), value: r.WAPE, text: pct(r.WAPE, 1), opts: { title: firstHead + " " + r.key } }; }), function (t) { return pct(t, 0); }, top);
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
        var model = served && models.indexOf(served) >= 0 ? served : (bestModel(metrics, split) || models[0]);

        var sw = el("div", { class: "tabs", role: "group", "aria-label": "Data split" });
        var modelSel = el("select", { id: "eval-model", "data-test": "eval-model" }, models.map(function (m) { return el("option", { value: m, text: m }); }));
        if (model) modelSel.value = model;
        var area = el("div", {});
        function draw() {
          sw.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.split === split ? "true" : "false"); });
          Shelf.replace(area, evalCards(d, metrics, metricsData, split, model, served));
        }
        splits.forEach(function (s) {
          sw.appendChild(el("button", { type: "button", class: "tab", "data-test": "split-tab", "aria-pressed": "false", dataset: { split: s }, text: s === "val" ? "Validation" : s === "test" ? "Test" : s,
            on: { click: function () { split = s; draw(); } } }));
        });
        modelSel.addEventListener("change", function () { model = modelSel.value; draw(); });
        draw();
        return [el("div", { class: "panel evbar" }, [el("div", {}, [el("p", { class: "label", text: "Data split" }), sw]), models.length ? field("Model for the breakdowns", modelSel) : null]), area];
      });
    });
  }

  function bestModel(metrics, split) {
    var rows = metrics.filter(function (m) { return m.split === split && !missing(m.WAPE); });
    if (!rows.length) return null;
    return rows.reduce(function (a, b) { return b.WAPE < a.WAPE ? b : a; }).model_name;
  }

  // One sentence, from the metrics rows only: is the served model clearly ahead of the best simple baseline?
  function tieHeadline(rows, served, splitName) {
    var s = rows.filter(function (m) { return m.model_name === served; })[0];
    var b = rows.filter(function (m) { return isBaseline(m.model_name) && m.model_name !== served; })[0];   // rows are sorted by WAPE
    if (!s || !b || missing(s.WAPE) || missing(b.WAPE)) return null;
    var diff = (s.WAPE - b.WAPE) * 100, abs = Math.abs(diff);
    var lead = "On " + splitName + " data the served model (" + s.model_name + ", " + pct(s.WAPE, 1) + " WAPE) and the best baseline (" + b.model_name + ", " + pct(b.WAPE, 1) + ") differ by " + fmt(abs, 2) + " pts WAPE";
    return el("p", { class: "plain" }, abs < TIED_PTS ? lead + ": effectively tied (under " + TIED_PTS.toFixed(1) + " pts)."
      : lead + "; the served model is " + (diff < 0 ? "better" : "worse") + ".");
  }

  function evalCards(d, metrics, metricsData, split, model, served) {
    var out = [], splitName = split === "val" ? "validation" : split || "";
    var rows = metrics.filter(function (m) { return !split || m.split === split; }).sort(function (a, b) { return a.WAPE - b.WAPE; });
    var baseRow = rows.filter(function (m) { return isBaseline(m.model_name) && m.model_name !== served; })[0];
    out.push(card("Metrics (" + splitName + ")", rows.length ? el("div", {}, [
      served ? tieHeadline(rows, served, splitName) : null,
      el("p", { class: "note", text: "WAPE is the total error as a share of total sales; lower is better. Bias is the average error in units: positive means the forecast is too high, negative too low." }),
      served || baseRow ? el("p", { class: "legend", "data-test": "legend" }, [el("span", {}, [el("i", { class: "sw-box sel-sw" }), "served model"]), baseRow ? el("span", {}, [el("i", { class: "sw-box base-sw" }), "best baseline"]) : null]) : null,
      table(["Model", "MAE", "RMSE", "WAPE", "Bias (units)"], rows.map(function (m) {
        var isServed = m.model_name === served, isBase = baseRow && m.model_name === baseRow.model_name;
        return { cls: isServed ? "sel" : isBase ? "base-row" : null, mark: isServed ? "served" : isBase ? "baseline" : null, cells: [{ node: el("span", {}, [m.model_name, isServed ? " " : null, isServed ? el("span", { class: "badge", text: "served model" }) : null, isBase ? " " : null, isBase ? el("span", { class: "badge", text: "best baseline" }) : null]), l: 1 },
          { t: num(m.MAE, 1), n: 1 }, { t: num(m.RMSE, 1), n: 1 }, { t: pct(m.WAPE, 1), n: 1 }, { t: signed(m.bias, 1), n: 1 }] };
      }), "", "metrics-table")]) : empty("No metrics are stored for this split."), metricsData, "metrics"));

    // Every WAPE bar in this section (weeks, volume, ABC, pattern) shares one scale.
    var weeks = arr(d.by_week).filter(function (w) { return !model || w.model_name === model; }).sort(function (a, b) { return a.key < b.key ? -1 : 1; });
    var seg = arr(d.by_segment).filter(function (r) { return !model || r.model_name === model; });
    var pat = arr(d.by_pattern).filter(function (r) { return !model || r.model_name === model; });
    var top = Shelf.roundMax(weeks.concat(seg, pat).reduce(function (m, r) { return Math.max(m, Number(r.WAPE) || 0); }, 0));

    out.push(card("WAPE for each test week", weeks.length ? barList(weeks.map(function (w) {
      return { label: el("span", {}, [shortDate(w.key), errSub(w, false)]), value: w.WAPE, text: pct(w.WAPE, 1) };
    }), function (t) { return pct(t, 0); }, top) : empty("No per-week errors are stored for this model."), d, "by_week"));

    out.push(card("Error by sales volume", el("div", { class: "two" }, [
      el("div", {}, [el("h3", { text: "Volume segment" }), errorBars(seg.filter(function (r) { return r.level === "segment"; }), "segment", top)]),
      el("div", {}, [el("h3", { text: "ABC class" }), el("p", { class: "note", text: "A = the products that make the first 80% of revenue, B = the next 15%, C = the last 5%." }), errorBars(seg.filter(function (r) { return r.level === "abc_class"; }), "ABC class", top)])
    ]), d, "by_segment"));

    out.push(card("Error by demand pattern", errorBars(pat, "pattern", top), d, "by_pattern"));

    var cov = arr(d.coverage).filter(function (c) { return !split || c.split === split; });
    out.push(card("Interval coverage (" + splitName + ")", cov.length ? barList(cov.map(function (c) {
      var target = missing(c.target_coverage) ? 0.8 : c.target_coverage, ok = Number(c.coverage) >= target;
      return { label: el("span", {}, [c.model_name || "forecast interval", el("small", { text: (ok ? "meets" : "below") + " the " + pct(target, 0) + " target" })]), value: c.coverage, text: pct(c.coverage, 1), opts: { mark: target, cls: ok ? "" : "warn" } };
    }), function (t) { return pct(t, 0); }, 1) : empty("No interval coverage is stored for this split."), d, "coverage"));

    var o = arr(d.over_under).filter(function (x) { return (!split || x.split === split) && (!model || x.model_name === model); })[0];
    out.push(card("Over- and under-forecast units (" + splitName + ")", o && !missing(o.over_forecast_units) ? el("div", {}, [
      barList([{ label: "Over-forecast", value: o.over_forecast_units, text: num(o.over_forecast_units) + " units" },
        { label: "Under-forecast", value: o.under_forecast_units, text: num(o.under_forecast_units) + " units", opts: { cls: "warn" } }], function (t) { return num(t) + " units"; }),
      el("p", { class: "plain", text: "Under-forecasting leads to stockouts." })
    ]) : empty("No over- or under-forecast totals are stored for this selection."), d, "over_under"));
    return out;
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
    var toggle = el("button", { type: "button", class: "btn sm", "aria-pressed": "false", text: "Show as table" });

    function draw() {
      var key = polSel.value, rows = arr(data && data.replay).filter(function (r) { return r.policy + "|" + r.lead_time_weeks === key; });
      if (!rows.length) return Shelf.replace(area, empty("No weekly replay is stored for this product."));
      rows = rows.slice().sort(function (a, b) { return a.week_start < b.week_start ? -1 : 1; });
      var stock = rows.filter(function (r) { return r.unmet > 0; }).length, unmet = rows.reduce(function (a, r) { return a + (Number(r.unmet) || 0); }, 0);
      Shelf.replace(area, el("p", { class: "plain" }, "Over these " + rows.length + " weeks: " + plural(stock, "stockout week", "stockout weeks") + " (demand above stock) and " + fmt(unmet, 0) + " units unmet."), table_view ? replayTable(rows) : replayChart(rows));
    }
    function load() {
      var mine = ++req;
      Shelf.replace(area, Shelf.renderState({ loading: "Loading the replay..." }));
      ShelfApi.getBacktest(pick.value).then(function (r) {
        if (mine !== req) return;
        if (!r.ok) return Shelf.replace(area, Shelf.renderState({ error: r.error || true }, load));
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
          Shelf.replace(area, Shelf.renderState({ loading: "Working out the explanation..." }));
          ShelfApi.getExplain(pick.value, weekSel.value || undefined).then(function (res) {
            if (mine !== req) return;
            if (!res.ok) return Shelf.replace(area, Shelf.renderState({ error: res.error || true }, load));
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
    var cards = [
      stepBox(1, "Choose the product", kvList([["Product", r.product_id], ["Name", last.description], ["Lead time", missing(q.lead_time_weeks) ? null : q.lead_time_weeks + (q.lead_time_weeks === 1 ? " week" : " weeks")],
        ["Service level", missing(q.service_level) ? null : pct(q.service_level, 0)], ["Stock entered", q.on_hand === null || q.on_hand === undefined ? "not entered" : fmt(q.on_hand, 0)]])),
      stepBox(2, "Build the features", featBox),
      stepBox(3, "Run the model", modelBox),
      stepBox(4, "Apply the risk rule", el("div", {}, [
        kvList([["Stock on hand", missing(r.on_hand) ? null : fmt(r.on_hand, 0) + (r.on_hand_source ? " (" + r.on_hand_source + ")" : "")], ["Reorder point", missing(r.reorder_point) ? null : fmt(r.reorder_point, 0)],
          ["Days of cover", missing(r.days_of_cover) ? null : (r.days_of_cover >= 999 ? "no demand expected" : fmt(r.days_of_cover, 1))], ["Stockout chance", missing(r.stockout_probability) ? null : pct(r.stockout_probability, 0)],
          ["Suggested order", missing(r.recommended_order_qty) ? null : fmt(r.recommended_order_qty, 0) + " units"]]),
        r.risk_level ? el("p", {}, [el("span", { class: "badge " + r.risk_level, text: r.risk_level + " risk" }), " ", r.action ? el("span", { class: "badge action", text: String(r.action).replace(/_/g, " ") }) : null]) : null,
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
      Promise.all([ShelfApi.getLogs(50, 0), ShelfApi.getHealth()]).then(function (res) {
        if (mine !== req) return;
        var logs = res[0], health = res[1];
        status.textContent = logs.ok ? "Updated " + new Date().toLocaleTimeString("en-GB") : "";
        if (!logs.ok) Shelf.replace(tableBox, Shelf.renderState({ error: logs.error || true }, load));
        else {
          var rows = arr(logs.data);
          Shelf.replace(tableBox, rows.length ? table(["Time", "Method", "Path", "Status", "Duration (ms)"], rows.map(function (l) {
            return { cells: [txt(l.created_at).replace("T", " "), { t: txt(l.method), n: 1 }, { t: txt(l.path), n: 1 }, { t: txt(l.status), n: 1 }, { t: num(l.duration_ms, 1), n: 1 }] };
          }), "logs", "log-table") : empty("No requests have been logged yet."));
        }
        var tables = health.ok && health.data && health.data.database && health.data.database.tables;
        Shelf.replace(countBox, tables && Object.keys(tables).length ? table(["Table", "Rows"], Object.keys(tables).map(function (k) { return { cells: [k, { t: num(tables[k]), n: 1 }] }; }))
          : (health.ok ? empty("The API did not report any table counts.") : Shelf.renderState({ error: health.error || true }, load)));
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

  /* ---------- shell: section list ---------- */

  var SECTIONS = [
    { id: "lineage", label: "1. Data and lineage", run: lineage },
    { id: "features", label: "2. Features", run: features },
    { id: "tuning", label: "3. Tuning", run: tuning },
    { id: "evaluation", label: "4. Evaluation", run: evaluation },
    { id: "backtest", label: "5. Business backtest", run: backtest },
    { id: "explain", label: "6. Explain a forecast", run: explain },
    { id: "output", label: "7. How to get an output", run: steps },
    { id: "log", label: "8. System log", run: systemLog }
  ];

  var loaded = {}, panes = {}, buttons = {}, current = null;

  function show(id, focus) {
    if (!panes[id]) id = SECTIONS[0].id;
    if (current === "log" && id !== "log") stopLogTimer();
    current = id;
    SECTIONS.forEach(function (s) {
      panes[s.id].hidden = s.id !== id;
      if (s.id === id) buttons[s.id].setAttribute("aria-current", "true"); else buttons[s.id].removeAttribute("aria-current");
    });
    if (!loaded[id] || id === "output") {   // "output" reads the latest prediction every time it is opened
      loaded[id] = true;
      SECTIONS.filter(function (s) { return s.id === id; })[0].run(panes[id]);
    }
    if (focus && history.replaceState) history.replaceState(null, "", "#" + id);
  }

  function build() {
    var list = el("nav", { class: "arail", "aria-label": "Analysis sections" }, el("ul", {}, SECTIONS.map(function (s) {
      var b = el("button", { type: "button", class: "arail-btn", "data-test": "section-btn", text: s.label, on: { click: function () { show(s.id, true); } } });
      buttons[s.id] = b;
      return el("li", {}, b);
    })));
    var main = el("div", { class: "apanes" }, SECTIONS.map(function (s) {
      panes[s.id] = el("div", { id: "pane-" + s.id, "data-test": "pane-" + s.id, class: "apane", hidden: true });
      return panes[s.id];
    }));
    Shelf.replace(root, el("div", { class: "analysis-layout" }, [list, main]));
    show(location.hash.replace("#", ""), false);
    window.addEventListener("hashchange", function () { show(location.hash.replace("#", ""), false); });
  }

  build();
})();
