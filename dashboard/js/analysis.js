/* Analysis page: eight sections that show where the numbers come from. Each section loads when it is
   first opened. All data comes from ShelfApi (js/api.js); a missing part gets an empty state, never a
   made-up number. Every card carries its source stamp. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber, root = document.getElementById("page-content");
  var U = Shelf.ui, C = Shelf.charts, P = Shelf.pict;
  var LAST_KEY = "shelfwatch-last-prediction";
  var LOG_REFRESH_MS = 10000;

  /* ---------- helpers ---------- */

  function missing(v) { return v === null || v === undefined || v === "" || (typeof v === "number" && !isFinite(v)); }
  function pct(v, d) { return missing(v) ? "n/a" : fmt(Number(v) * 100, d == null ? 1 : d) + "%"; }
  // A share (0..1) as the percentage number the kit charts draw.
  function per(v) { return missing(v) ? null : Number(v) * 100; }
  function signed(v, d) {
    if (missing(v)) return "n/a";
    var t = fmt(v, d == null ? 1 : d);
    return Number(v) > 0 && /[1-9]/.test(t) ? "+" + t : t;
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
  function arr(v) { return Array.isArray(v) ? v : []; }
  function byKey(list, key) { return arr(list).slice().sort(function (a, b) { return Number(b[key]) - Number(a[key]); }); }
  function lowestOf(list, key) { return list.reduce(function (m, r) { return !missing(r[key]) && (!m || r[key] < m[key]) ? r : m; }, null); }

  // The source the API sends for a card. `key` picks a per-block one, else the whole-response one.
  function sourceOf(data, key) {
    var s = data && ((data.sources && key && data.sources[key]) || data.source);
    return typeof s === "string" && s ? s : null;
  }

  // A kit card. No source from the API means no stamp.
  function kcard(loc, title, data, key, body) {
    return U.card({ loc: loc, title: title, level: 3, body: body, source: sourceOf(data, key) || false });
  }

  function empty(text) { return U.state({ kind: "empty", text: text }); }
  function loading(text) { return U.state({ kind: "loading", text: text }); }
  // A 422 carries the server's own reason ("Not enough history before ..."); the generic range message hides it.
  function whyNot(res) { return res.status === 422 && res.detail ? res.detail : res.error; }
  function failed(message, retry) { return U.state({ kind: "error", text: typeof message === "string" ? message : "Check that the API is running, then try again.", action: retry }); }
  function headline(text) { return el("p", { class: "headline", "data-test": "headline", text: text }); }
  function hint(text) { return el("p", { class: "hint", text: text }); }

  // The band that opens every section: outlined number, title, takeaway sentence and, where the section has numbers, a stat strip.
  function band(n, title, takeaway, stats) {
    return el("div", { class: "an-band", "data-test": "band" }, [
      el("div", { class: "an-band-h" }, [
        el("span", { class: "an-no", "aria-hidden": "true", text: "0" + n }),
        el("div", {}, [el("h2", { text: title }), el("p", { "data-test": "takeaway", text: takeaway })])
      ]),
      stats.length ? U.statStrip(stats) : null
    ]);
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
    var sel = el("select", { class: "select", id: id, "data-test": id });
    list.forEach(function (p) {
      sel.appendChild(el("option", { value: p.product_id, text: p.product_id + " " + (p.description || "") }));
    });
    if (selected) sel.value = selected;
    return sel;
  }

  // A labelled kit select.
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
          kcard("A1-01", "The two datasets", d, "datasets", ds.length ? [
            headline("Raw rows: " + ds.map(function (s) { return num(s.rows_raw) + " in " + txt(s.name); }).join(", ") + "."),
            el("div", { class: "an-sheets" }, ds.map(function (s) {
              return sheet(txt(s.name), txt(s.role), [["Raw rows", num(s.rows_raw) + " rows"], ["Period", shortDate(s.date_min) + " to " + shortDate(s.date_max)]], "dataset-card");
            }))
          ] : empty("No dataset records are stored.")),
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
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  // The served model's feature list ({name, group}) from /api/model-info "features". null if unavailable.
  function servedFeatures(info) {
    var names = arr(info && info.features);
    return names.length ? names.map(function (n) { return { name: n, group: LB.featureGroup(n) }; }) : null;
  }

  function features(body) {
    loadInto(body, "Loading the feature analysis...", function () {
      return Promise.all([ShelfApi.getFeatureAnalysis(), ShelfApi.getModelInfo()]).then(function (res) {
        var d = need(res[0]), info = res[1].ok ? res[1].data : null, servedList = servedFeatures(info);
        var served = servedList ? servedList.map(function (f) { return f.name; }) : null;
        var servedGroups = info && Array.isArray(info.feature_groups) ? info.feature_groups : null;
        var imp = byKey(d.importance, "gain_importance");
        var offRows = served ? imp.filter(function (i) { return served.indexOf(i.feature) < 0; }) : [];
        function total(list) { return list.reduce(function (t, i) { return t + (Number(i.gain_importance) || 0); }, 0); }
        var offShare = total(imp) > 0 ? total(offRows) / total(imp) : 0;
        // The stored rows describe the served model only when their names are exactly its features.
        var noRow = served ? served.filter(function (f) { return !imp.some(function (i) { return i.feature === f; }); }) : [];
        var state = !served ? "unknown" : offRows.length || noRow.length ? "old" : "current";
        var top = imp[0];

        // Chip counts come from the served feature list (model-info features) when it is available;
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
          : noRow.length ? "The stored importance chart has no row for " + plural(noRow.length, "served feature", "served features") + "."
          : "The importance chart covers all " + imp.length + " features of the served model.";

        return [
          band(2, "Features", takeaway, [
            { label: "Served features", value: served && served.length, note: "in the served model", accent: true },
            { label: "Served groups", value: servedGroups && servedGroups.length, note: servedGroups && servedGroups.map(function (g) { return LB.groupShort(g) || g; }).join(", ") },
            offRows.length
              ? { label: "Outside the served set", value: per(offShare), decimals: 1, unit: "%", note: "of the importance shown" }
              : { label: "Largest share", value: top && per(top.gain_importance), decimals: 1, unit: "%", note: top && (LB.feature(top.feature) || top.feature) }
          ]),
          kcard("A2-01", "Feature groups", d, "groups", chipGroups.length ? [
            headline(servedGroups ? "The served model uses " + plural(servedGroups.length, "feature group", "feature groups") + ": " + servedGroups.map(function (g) { return LB.groupShort(g) || g; }).join(", ") + "." : plural(chipGroups.length, "feature group is", "feature groups are") + " stored."),
            el("ul", { class: "an-totes" }, chipGroups.map(function (g) {
              var used = servedGroups ? servedGroups.indexOf(g.group) >= 0 : null;
              return el("li", { "data-test": "group-chip", style: "--c:" + groupColour(g.group), title: g.group }, [el("strong", { text: groupText(g.group) }), el("small", { class: "an-id", text: g.group }), el("span", { text: plural(g.count, "feature", "features") + (servedList ? " in the served set" : "") }),
                used === null ? null : el("small", { class: used ? "used" : null, text: used ? "used by the served model" : "not used by the served model" })]);
            })),
            servedGroups ? hint("The served model (" + txt(info.model_name) + ") uses these groups: " + servedGroups.map(function (g) { return groupText(g) + " (" + g + ")"; }).join(", ") + ".") : null
          ] : empty("No feature groups are stored.")),
          kcard("A2-02", "Feature importance" + (!imp.length || state === "unknown" ? "" : state === "old" ? " (stored data)" : " (served model)"), d, "importance",
            imp.length ? importance(imp, state, info, offRows, noRow, offShare) : empty("No feature importance is stored.")),
          kcard("A2-03", "Ablation: does adding a group help?", d, "ablation", ablation(arr(d.ablation), servedGroups, info && info.model_name, served))
        ];
      });
    });
  }

  // The blend weights of /api/model-info "components" as text, in plain words where `words` names a part.
  function blendParts(info, words) {
    var c = info && info.components;
    return c && typeof c === "object" ? Object.keys(c).map(function (k) { return words ? pct(c[k], 0) + " " + (words[k] || k) : k + " " + pct(c[k], 0); }).join(" + ") : "";
  }
  var BLEND_WORDS = { ridge_raw: "Ridge", moving_avg_4: "four-week moving average" };

  // The importance rows: a note on what they describe, the bars (8 columns) and the reading guide (4).
  // state: "current" (the served model's features), "old" (they differ) or "unknown" (no served list).
  function importance(imp, state, info, offRows, noRow, offShare) {
    function featText(f) { var l = LB.feature(f); return l ? l + " (" + f + ")" : f; }
    function groupOf(i) { return i.group || "base"; }
    var current = state === "current", outside = offRows.map(function (i) { return i.feature; });
    var note = null;
    if (state === "unknown") note = hint("The served feature list is not available.");
    else if (state === "old") {
      var says = [], bits = [];
      if (outside.length) {
        says.push("include " + outside.join(" and ") + ", which " + (outside.length === 1 ? "is" : "are") + " not served");
        bits.push(plural(outside.length, "of the " + imp.length + " rows here uses a feature", "of the " + imp.length + " rows here use features") + " that the served model does not use: " + outside.map(featText).join(", ") + ". Together they carry " + pct(offShare, 1) + " of the total importance shown.");
      }
      if (noRow.length) {
        var yoy = noRow.every(function (f) { return /^yoy_/.test(f); });
        says.push("lack " + (yoy ? "the " + noRow.length + " yoy features" : plural(noRow.length, "served feature", "served features")) + " (" + noRow.join(", ") + ")");
        bits.push(plural(noRow.length, "served feature has", "served features have") + " no importance row: " + noRow.map(featText).join(", ") + ".");
      }
      bits.push("The database may still hold an older importance file; reloading it brings in the current one.");
      note = U.callout({ kind: "caution", text: "These stored importance rows do not match the served model: they " + says.join(" and ") + ".", details: el("p", { "data-test": "banner", text: bits.join(" ") }) });
    }

    var groups = GROUP_ORDER.filter(function (g) { return imp.some(function (i) { return groupOf(i) === g; }); });
    var bars = C.hbars({
      unit: "%", aria: "Share of importance for " + imp.length + " features. Largest: " + featText(imp[0].feature) + ", " + pct(imp[0].gain_importance, 1) + ".",
      legend: groups.map(function (g) { return { key: g, glyph: el("i", { class: "an-chip-sw", style: "--c:" + groupColour(g), "aria-hidden": "true" }), label: LB.groupShort(g) || g, count: imp.filter(function (i) { return groupOf(i) === g; }).length }; }),
      rows: imp.map(function (i) {
        var g = groupOf(i), label = LB.feature(i.feature);
        return { label: el("span", { title: featText(i.feature) + " | " + groupText(g) + " (" + g + ")", text: label || i.feature }), sub: (LB.groupShort(g) || g) + (label ? " · " + i.feature : ""), value: per(i.gain_importance), text: pct(i.gain_importance, 1), group: g, key: g, notServed: outside.indexOf(i.feature) >= 0 };
      })
    });
    // Method text of contract C17 (src/explain.py). It is claimed only for rows that match the served model.
    var parts = blendParts(info, BLEND_WORDS);
    var guide = U.guide(current ? {
      shows: "Each feature's share of the average push on the saved served model's forecast.",
      read: "Longer bars matter more; colour is the group.",
      watch: "Correlated features share credit, and a share shows what the model leans on, not cause.",
      spec: [
        ["Model", "The saved served model: " + (parts ? "a blend of " + parts + "." : "its blend weights are not available.")],
        ["Features", "All " + imp.length + " served features."],
        ["Moving average", "Its term is measured from the training average. The per-forecast \"How this forecast was made\" waterfall uses its raw value instead."],
        ["Measure", "Share of the average absolute contribution to the blended forecast over the held-out test weeks. The bars share one scale."],
        ["Source file", "src/explain.py"]
      ]
    } : {
      shows: "Each feature's share in the stored importance rows.",
      read: "Longer bars matter more; colour is the group." + (outside.length ? " Hatched, tagged bars are not served." : ""),
      watch: "These rows are not confirmed to describe the served model, and correlated features share credit.",
      spec: [
        ["Method", "Not confirmed for these rows."],
        ["Measure", "The shares as stored. The bars share one scale."]
      ]
    });
    return [headline((LB.feature(imp[0].feature) || imp[0].feature) + " carries the largest share, " + pct(imp[0].gain_importance, 1) + "."), note, el("div", { class: "cols c-8-4 an-imp" }, [C.asTable(bars, imp, [
      { key: "feature", label: "Feature", type: "name" },
      { key: "gain_importance", label: "Share of importance", type: "num", format: function (v) { return pct(v, 1); } }
    ], { noun: "features" }), guide])];
  }

  // "base+g3 (raw)" -> {name: "base+g3", mode: "raw"}
  function splitGroups(label) {
    var m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(String(label));
    return m ? { name: m[1], mode: m[2] } : { name: String(label), mode: null };
  }

  // A WAPE change in points, rounded to two decimals, never "-0.00".
  function round2(v) { return Math.round(v * 100) / 100 || 0; }
  // Lower WAPE is better, so the direction is said in words: -1.19 -> "1.19 pts better".
  function wapeChange(diffPts) {
    if (missing(diffPts)) return "n/a";
    var r = round2(diffPts);
    return fmt(Math.abs(r), 2) + " pts" + (r < 0 ? " better" : r > 0 ? " worse" : "");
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
        format: wapeChange, valueUnit: "%", heads: ["Feature set", "Val. WAPE", "Gain?"], aria: "Change in validation WAPE against the base set, " + run + " run. " + say,
        rows: items.map(function (x) {
          return { label: x.label, sub: [setLabel(x.r.name) ? el("span", { "data-test": "internal-name", text: x.r.name }) : null, " · bias " + signed(x.r.bias, 1) + " units"],
            delta: x.diff === null ? null : round2(x.diff), value: per(x.r.wape), gain: x.kind, served: x.served };
        })
      });
      Shelf.replace(area, [
        headline(say),
        hint(run + " run: " + plural(mine.length, "set", "sets") + " against its base row. Right is better."),
        C.asTable(chart, items, [
          { key: "label", label: "Feature set", type: "name", sort: false, render: function (v, x) { return v + (x.served ? " (" + x.served.toLowerCase() + ")" : ""); } },
          { key: "wape", label: "Validation WAPE", type: "num", sort: false, format: function (v, x) { return pct(x.r.wape, 2); } },
          { key: "diff", label: "Change vs base", type: "num", sort: false, format: wapeChange },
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
    var flagNote = servedName && !servedAblated ? "The served model (" + servedModel + ") was not ablated itself, so the \"served groups\" flag marks the row that matches its feature set (" + servedName + ", " + served.length + " features) as scored on each run's model." : null;
    return [pick ? el("div", { class: "an-bar" }, pick) : null, area, servedName ? U.callout({ kind: "fair", text: WHY_SERVED, details: flagNote }) : null];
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
          kcard("A3-01", "Validation WAPE of every trial", d, "trials", trials.length ? [servedLine(info, metrics), tuneChart(trials)] : empty("No tuning trials are stored.")),
          kcard("A3-02", "Best parameters", d, "best_params", names.length ? [
            headline("Tuned settings are stored for " + plural(names.length, "candidate", "candidates") + "."),
            el("div", { class: "an-sheets an-params" }, names.map(function (c) {
              var p = bp[c] && typeof bp[c] === "object" ? bp[c] : {};
              return sheet(c, null, Object.keys(p).filter(function (k) { return !missing(p[k]); }).map(function (k) { return [k, typeof p[k] === "number" ? fmt(p[k], Number.isInteger(p[k]) ? 0 : 4) : p[k]]; }), "param-sheet");
            }))
          ] : empty("No best parameters are stored.")),
          foldCard(info)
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
    var parts = blendParts(info);
    return headline("The served model is " + name + (parts ? " (" + parts + ")" : "") + ". " +
      (lowest ? "It has the lowest validation WAPE of the " + val.length + " models compared (" + pct(mine.WAPE, 2) + (others.length ? ", against " + pct(others[0].WAPE, 2) + " for " + others[0].model_name : "") + "), which is how the best model is chosen (FR-M-7)."
        : "Its validation WAPE is " + pct(mine.WAPE, 2) + ", not the lowest of the " + val.length + " models compared (" + others[0].model_name + " has " + pct(others[0].WAPE, 2) + ")."));
  }

  // The validation fold scores of /api/model-info. The API sends no source field, so the endpoint is the stamp.
  function foldCard(info) {
    var f = (info && info.fold_scores) || {}, rows = arr(f.candidates);
    return U.card({ loc: "A3-03", title: "Validation fold scores", level: 3, source: rows.length ? "GET /api/model-info" : false,
      body: rows.length ? foldLedger(rows, f.note) : empty("Fold scores are not available.") });
  }

  function foldLedger(rows, note) {
    function score(key, label) { return { key: key, label: label, type: "num", format: function (v) { return pct(v, 2); } }; }
    return [
      headline("Fold mean and pooled WAPE are different measures."),
      hint("The mean of fold WAPEs averages the scores of the separate folds. The pooled WAPE is one score over all validation rows. Lower is better."),
      el("div", { class: "an-folds", "data-test": "fold-ledger" }, U.ledger({
        rows: rows, rowKey: "candidate", countLabel: "candidates", caption: "Validation WAPE of each candidate by fold",
        columns: [
          { key: "candidate", label: "Candidate", type: "name", render: function (v, r) { return v + (r.served ? " (served model)" : ""); } },
          { key: "folds", label: "Folds, oldest first", sort: false, render: function (v) { return arr(v).map(function (x) { return pct(x, 2); }).join(" · ") || "n/a"; } },
          score("fold_mean_wape", "Mean of fold WAPEs"),
          score("pooled_wape", "Pooled WAPE (all rows)")
        ]
      })),
      note ? hint("Note from the API: " + note) : null
    ];
  }

  function tuneChart(trials) {
    var chart = C.beeswarm({
      unit: "%", decimals: 2, lane: 190, aria: "Validation WAPE of each tuning trial, one row per candidate. Lower is better. Show as table lists every trial.",
      rows: trials.map(function (t) {
        return { group: t.candidate, value: per(t.mean_val_wape), best: t.is_best, label: "Trial " + t.trial_no + ": " + pct(t.mean_val_wape, 2), flag: "Best trial #" + t.trial_no + ": " + pct(t.mean_val_wape, 2) };
      })
    });
    return [hint("Each dot is one trial; the yellow dot is that candidate's best. Lower WAPE is better."), C.asTable(chart, trials, [
      { key: "candidate", label: "Candidate", type: "name" },
      { key: "trial_no", label: "Trial", type: "num" },
      { key: "mean_val_wape", label: "Validation WAPE", type: "num", format: function (v) { return pct(v, 2); } },
      { key: "is_best", label: "Candidate's best", render: function (v) { return v ? "Yes" : "No"; } }
    ], { noun: "trials" })];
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

  // The scoreboard's own sentence: who leads, and whether the best simple baseline is level with it.
  function boardText(r, splitName) {
    var top = r.rows[0], b = r.base, s = r.served;
    if (!top) return null;
    var lead = top.model_name + " has the lowest " + splitName + " WAPE of " + plural(r.rows.length, "model", "models");
    if (!s || !b) return lead + ".";
    var gap = Math.abs(s.WAPE - b.WAPE) * 100;
    if (gap < TIED_PTS) return lead + "; the bracket marks the tie.";
    return lead + (top === s ? ", " + fmt(gap, 2) + " pts ahead of the best baseline." : ".");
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
    var tie = served ? tieText(r, splitName) : null, said = boardText(r, splitName);
    var board = kcard("A4-01", "Scoreboard (" + splitName + ")", metricsData, "metrics", rows.length ? [
      headline(said),
      C.asTable(C.lollipop({ unit: "%", lane: 190, aria: "WAPE by model on " + splitName + " data, lowest first. " + (tie || said), rows: rows.map(function (m) { return { label: m.model_name, value: per(m.WAPE), role: role(m) }; }) }), rows, [
        { key: "model_name", label: "Model", type: "name" },
        { key: "WAPE", label: "WAPE", type: "num", format: function (v) { return pct(v, 1); } }
      ], { noun: "models" }),
      served || base ? el("p", { class: "legend", "data-test": "legend" }, [el("span", {}, [el("i", { class: "an-key served" }), "served model"]), base ? el("span", {}, [el("i", { class: "an-key base" }), "best baseline"]) : null]) : null
    ] : empty("No metrics are stored for this split."));

    // MAE, RMSE and WAPE are better when smaller, so their lowest is marked. Bias is signed, so it has no "lowest".
    function measure(key, label, format) {
      var low = lowestOf(rows, key);
      return { key: key, label: label, type: "num", render: function (v) { return [format(v), low && v === low[key] ? el("span", { class: "an-low", "data-test": "lowest", text: "lowest" }) : null]; } };
    }
    var lowMae = lowestOf(rows, "MAE"), lowRmse = lowestOf(rows, "RMSE");
    var ledger = kcard("A4-02", "Metrics (" + splitName + ")", metricsData, "metrics", rows.length ? [
      lowMae && lowRmse ? headline("Lowest average miss (MAE): " + lowMae.model_name + ", " + num(lowMae.MAE, 1) + " units; lowest RMSE: " + lowRmse.model_name + ", " + num(lowRmse.RMSE, 1) + " units.") : null,
      el("div", { class: "an-metrics", "data-test": "metrics-table" }, U.ledger({
        rows: rows, rowKey: "model_name", sortKey: "WAPE", sortDir: "asc", countLabel: "models", caption: "Metrics by model, " + splitName + " data.",
        rowAttrs: function (m) { return { "data-mark": role(m) }; },
        columns: [
          { key: "model_name", label: "Model", type: "name", render: function (v, m) { return [v, role(m) === "served" ? [" ", U.flag("served model")] : null, role(m) === "baseline" ? [" ", el("span", { class: "an-tag", text: "best baseline" })] : null]; } },
          measure("MAE", "MAE (units)", function (v) { return num(v, 1); }),
          measure("RMSE", "RMSE (units)", function (v) { return num(v, 1); }),
          measure("WAPE", "WAPE", function (v) { return pct(v, 1); }),
          { key: "bias", label: "Bias (units)", type: "num", format: function (v) { return signed(v, 1); } }
        ]
      })),
      hint("WAPE: total error as a share of sales. Bias above zero: forecast too high.")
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
        C.asTable(C.bullet({ rows: [{ label: name, value: per(c.coverage), text: pct(c.coverage, 1) }], target: per(target), max: 100, unit: "%", aria: name + " coverage " + pct(c.coverage, 1) + ", " + say + "." }), [c], [
          { key: "coverage", label: "Coverage", type: "num", format: function (v) { return pct(v, 1); } },
          { key: "target_coverage", label: "Target", type: "num", format: function () { return pct(target, 0); } }
        ], { noun: "rows" })];
    }) : empty("No interval coverage is stored for this split."));

    var o = arr(d.over_under).filter(function (x) { return (!split || x.split === split) && mine(x); })[0];
    var balCard = kcard("A4-06", "Over- and under-forecast units (" + splitName + ")", d, "over_under", o && !missing(o.over_forecast_units) ? [
      headline(num(o.over_forecast_units) + " units over-forecast against " + num(o.under_forecast_units) + " under-forecast."),
      P.balance({ over: o.over_forecast_units, under: o.under_forecast_units })
    ] : empty("No over- or under-forecast totals are stored for this selection."));

    return [board, ledger, weekCard, segCard, el("div", { class: "an-pair", "data-test": "pair" }, [covCard, balCard])];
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
      rows.length ? C.asTable(C.hbars({
        unit: "%", max: top, aria: "WAPE by " + title + ": " + rows.map(function (r) { return r.key + " " + pct(r.WAPE, 1); }).join(", ") + ".",
        rows: rows.map(function (r) {
          return { label: el("span", {}, [txt(r.key), isSmall(r) ? [" ", el("span", { class: "tag-ns", "data-test": "small-sample", text: "small sample" })] : null]), sub: "n=" + num(r.n) + ", bias " + signed(r.bias, 1) + " units", value: per(r.WAPE), text: pct(r.WAPE, 1) };
        })
      }), rows, [
        { key: "key", label: title, type: "name" },
        { key: "n", label: "n", type: "num" },
        { key: "WAPE", label: "WAPE", type: "num", format: function (v) { return pct(v, 1); } },
        { key: "bias", label: "Bias (units)", type: "num", format: function (v) { return signed(v, 1); } }
      ], { noun: "groups" }) : empty("Nothing is stored for this breakdown."),
      note ? hint(note) : null
    ]);
  }

  /* ---------- 5. business backtest ---------- */

  // A legend of swatches drawn by .an-sw (pages.css). items: [[kind, text]]
  function swatches(items) {
    return el("p", { class: "legend", "data-test": "legend" }, items.map(function (i) { return el("span", {}, [el("i", { class: "an-sw " + i[0] }), i[1]]); }));
  }

  function comboKey(r) { return r.policy + "|" + r.lead_time_weeks; }
  function combos(rows) { var keys = []; rows.forEach(function (r) { var k = comboKey(r); if (keys.indexOf(k) < 0) keys.push(k); }); return keys; }
  function weeksText(n) { return plural(Number(n), "week", "weeks"); }
  function comboText(k) { var p = k.split("|"); return p[0] + ", lead time " + weeksText(Number(p[1])); }
  var PREFERRED_COMBO = "best_model_safety|1";

  function backtest(body) {
    loadInto(body, "Loading the backtest...", function () {
      return Promise.all([ShelfApi.getBacktest(), products()]).then(function (res) {
        var d = need(res[0]);
        var summary = arr(d.summary), classes = [];
        summary.forEach(function (s) { if (s.abc_class && classes.indexOf(s.abc_class) < 0) classes.push(s.abc_class); });
        var shownClass = classes.indexOf("ALL") >= 0 ? "ALL" : classes[0];
        var keys = combos(summary), key = keys.indexOf(PREFERRED_COMBO) >= 0 ? PREFERRED_COMBO : keys[0], picked = false;
        var data = null, req = 0, tableView = false;
        var bandBox = el("div", {}), compareBox = el("div", {}), replayBox = el("div", {});
        function who() { return !shownClass || shownClass === "ALL" ? "all products" : "ABC class " + shownClass; }
        function inClass() { return summary.filter(function (s) { return !shownClass || s.abc_class === shownClass; }); }

        var polSel = el("select", { class: "select", id: "bt-policy", "data-test": "bt-policy" });
        function fillPolicies() {
          Shelf.replace(polSel, keys.map(function (k) { return el("option", { value: k, text: comboText(k) }); }));
          if (key) polSel.value = key;
          polSel.disabled = !keys.length;
        }
        fillPolicies();
        polSel.addEventListener("change", function () { key = polSel.value; picked = true; drawSummary(); drawReplay(); });
        var classSel = null;
        if (classes.length > 1) {
          classSel = el("select", { class: "select", id: "bt-class", "data-test": "bt-class" }, classes.map(function (c) { return el("option", { value: c, text: c === "ALL" ? "All products" : "ABC class " + c }); }));
          classSel.value = shownClass;
          classSel.addEventListener("change", function () { shownClass = classSel.value; drawSummary(); });
        }
        var pick = null, bar;

        // The band and the comparison show the API's summary rows as they are: nothing here is worked out again.
        function drawSummary() {
          var rows = inClass(), row = rows.filter(function (s) { return comboKey(s) === key; })[0] || {};
          var takeaway = missing(row.fill_rate) ? "No backtest result is stored for this policy."
            : "Across " + who() + ", " + row.policy + " with a lead time of " + weeksText(row.lead_time_weeks) + " met " + pct(row.fill_rate, 1) + " of demand from stock, with " + num(row.stockout_weeks) + " stockout weeks and " + num(row.avg_on_hand, 1) + " units on hand on average.";
          Shelf.replace(bandBox, band(5, "Business backtest", takeaway, [
            { label: "Fill rate", value: per(row.fill_rate), decimals: 1, unit: "%", note: who(), accent: true },
            { label: "Stockout weeks", value: row.stockout_weeks, note: who() },
            { label: "Average on hand", value: row.avg_on_hand, decimals: 1, unit: "units", note: who() }
          ]));
          Shelf.replace(compareBox, kcard("A5-01", "How each ordering policy would have done", d, "summary", rows.length ? comparison(rows, key, who()) : empty("No backtest results are stored.")));
        }

        var title = "Replay one product, week by week";
        function drawReplay() {
          if (!pick || !data) return;
          var rows = arr(data.replay).filter(function (r) { return comboKey(r) === key; }).sort(function (a, b) { return a.week_start < b.week_start ? -1 : 1; });
          var content = rows.length ? replayBody(rows) : empty("No weekly replay is stored for this product.");
          Shelf.replace(replayBox, kcard("A5-02", title, data, "replay", content));
          if (!rows.length) return;
          var toggle = replayBox.querySelector('[data-test="as-table"]');
          if (tableView) toggle.click();
          toggle.addEventListener("click", function () { tableView = !tableView; });
        }

        function load() {
          var mine = ++req;
          data = null;
          Shelf.replace(replayBox, loading("Loading the replay..."));
          markContent(body);
          ShelfApi.getBacktest(pick.value).then(function (r) {
            if (mine !== req) return;
            if (!r.ok) { Shelf.replace(replayBox, failed(r.error, load)); return markContent(body); }
            data = r.data;
            var have = combos(arr(data.replay));
            if (!keys.length) { keys = have; key = keys[0]; fillPolicies(); }
            else if (!picked && have.length && have.indexOf(key) < 0) { key = have[0]; polSel.value = key; drawSummary(); }
            drawReplay();
            markContent(body);
          });
        }

        // The replay needs the product list: its picker arrives with it, or an error with a Retry for the list alone.
        function usePlist(r) {
          if (!r.ok) return Shelf.replace(replayBox, failed(r.error, loadPlist));
          if (!arr(r.data).length) return Shelf.replace(replayBox, kcard("A5-02", title, null, null, empty("No products are available for the replay.")));
          pick = productSelect("bt-product", r.data);
          pick.addEventListener("change", load);
          bar.appendChild(kfield("Product for the replay", pick));
          load();
        }
        function loadPlist() {
          Shelf.replace(replayBox, loading("Loading the product list..."));
          markContent(body);
          products().then(function (r) { usePlist(r); markContent(body); });
        }

        drawSummary();
        bar = el("div", { class: "an-bar" }, [kfield("Policy and lead time", polSel), classSel ? kfield("Products in the summary", classSel) : null]);
        usePlist(res[1]);
        return [bandBox, bar, compareBox, replayBox];
      });
    });
  }

  // One group of bullet bars per measure, all from the summary rows; the chosen policy is named "(selected)".
  function comparison(rows, key, who) {
    function name(s) { return s.policy + " · " + num(s.lead_time_weeks) + " wk" + (comboKey(s) === key ? " (selected)" : ""); }
    function group(title, field, scale, unit, text, max) {
      return el("div", {}, [el("h4", { text: title }), C.bullet({
        unit: unit, max: max, aria: title + " by policy, " + who + ": " + rows.map(function (s) { return s.policy + " " + weeksText(s.lead_time_weeks) + " " + text(s[field]); }).join(", ") + ".",
        rows: rows.map(function (s) { return { label: name(s), value: scale ? scale(s[field]) : s[field], text: text(s[field]) }; })
      })]);
    }
    var best = rows.reduce(function (m, s) { return !missing(s.fill_rate) && (!m || s.fill_rate > m.fill_rate) ? s : m; }, null);
    var chart = el("div", { class: "an-compare", "data-test": "compare" }, [
      group("Fill rate (higher is better)", "fill_rate", per, "%", function (v) { return pct(v, 1); }, 100),
      group("Stockout weeks (lower is better)", "stockout_weeks", null, "weeks", function (v) { return num(v); }),
      group("Average on hand (units held)", "avg_on_hand", null, "units", function (v) { return num(v, 1); })
    ]);
    return [
      best ? headline("The highest fill rate for " + who + " is " + pct(best.fill_rate, 1) + ", from " + best.policy + " with a lead time of " + weeksText(best.lead_time_weeks) + ".") : null,
      hint("Each policy was replayed over the test weeks with the stated lead time. Fill rate is the share of demand met from stock. best_model and best_model_safety use the served blend (ensemble); the safety stock is sized from its validation errors."),
      C.asTable(chart, rows, [
        { key: "policy", label: "Policy", type: "name" },
        { key: "lead_time_weeks", label: "Lead time (weeks)", type: "num" },
        { key: "fill_rate", label: "Fill rate", type: "num", format: function (v) { return pct(v, 1); } },
        { key: "stockout_weeks", label: "Stockout weeks", type: "num" },
        { key: "avg_on_hand", label: "Average on hand (units)", type: "num", decimals: 1 },
        { key: "unmet_units", label: "Unmet units", type: "num" }
      ], { noun: "policies" })
    ];
  }

  function replayBody(rows) {
    // Counted from this product's weekly rows: the API's summary covers all products, not one.
    var short = rows.filter(function (r) { return r.unmet > 0; }).length, unmet = rows.reduce(function (a, r) { return a + (Number(r.unmet) || 0); }, 0);
    var say = "Over these " + rows.length + " weeks: " + plural(short, "stockout week", "stockout weeks") + " (demand above stock) and " + fmt(unmet, 0) + " units unmet, counted from this product's weekly rows.";
    var picture = el("div", {}, [
      C.replay({
        aria: "Weekly stock replay in units: on-hand stock at week end, orders placed and unmet demand. " + say + " Show as table lists every week.",
        rows: rows.map(function (r) { return { label: shortDate(r.week_start, true), onHand: r.on_hand_end, order: r.order_qty, arrived: r.arrived_qty, unmet: r.unmet }; })
      }),
      swatches([["line", "on hand at week end (units)"], ["order", "order placed"], ["unmet", "unmet demand"], ["tick", "order arrived"]]),
      el("h4", { class: "an-cal-h", text: "Stockout calendar" }),
      el("div", { "data-test": "calendar" }, C.calendar({
        onText: "unmet demand", aria: "One square for each of " + rows.length + " weeks; " + short + " had unmet demand.",
        rows: rows.map(function (r) { return { label: shortDate(r.week_start), on: r.unmet > 0 }; })
      })),
      hint("One square per week, oldest first. A cross marks a week with unmet demand.")
    ]);
    function column(key, label, d) { return { key: key, label: label, type: "num", decimals: d }; }
    return [headline(say), C.asTable(picture, rows, [
      { key: "week_start", label: "Week", type: "name", format: shortDate, render: function (v) { return shortDate(v); } },
      column("on_hand_start", "On hand at start (units)", 1), column("order_qty", "Order placed (units)"), column("arrived_qty", "Arrived (units)", 1), column("demand", "Demand (units)"),
      column("sold", "Sold (units)", 1), column("unmet", "Unmet (units)", 1), column("on_hand_end", "On hand at end (units)", 1)
    ], { noun: "weeks" })];
  }

  /* ---------- 6. explain a forecast ---------- */

  var SUM_TOLERANCE = 0.5;   // units: contributions should add up to model output minus base value

  function explain(body) {
    loadInto(body, "Loading the product list...", function () {
      return products().then(function (r) {
        var plist = need(r);
        if (!plist.length) return empty("No products are available.");
        // "Open in Analysis" on the Predict page names the product; an unknown one is ignored.
        var wanted = new URLSearchParams(window.location.search).get("product");
        var pick = productSelect("ex-product", plist, plist.some(function (p) { return p.product_id === wanted; }) ? wanted : undefined), weekSel = el("select", { class: "select", id: "ex-week", "data-test": "ex-week" });
        var bandBox = el("div", {}), area = el("div", { class: "stack" }), req = 0, weekReq = 0;

        function load() {
          var mine = ++req;
          Shelf.replace(area, loading("Working out the explanation..."));
          markContent(body);
          ShelfApi.getExplain(pick.value, weekSel.value || undefined).then(function (res) {
            if (mine !== req) return;
            Shelf.replace(bandBox, explainBand(res.ok ? res.data : null));
            Shelf.replace(area, res.ok ? explainCards(res.data) : failed(whyNot(res), load));
            markContent(body);
          });
        }
        function loadWeeks() {
          var mine = ++weekReq;
          req++;   // an explanation still on the way belongs to the product before
          Shelf.replace(weekSel, []); weekSel.disabled = true;
          Shelf.replace(bandBox, explainBand(null));
          Shelf.replace(area, loading("Loading the weeks..."));
          markContent(body);
          ShelfApi.getForecast(pick.value).then(function (res) {
            if (mine !== weekReq) return;
            if (!res.ok) { Shelf.replace(area, failed(res.error, loadWeeks)); return markContent(body); }
            var weeks = [];
            arr(res.data.test_predictions).forEach(function (t) { weeks.push({ w: t.week_start, label: shortDate(t.week_start) + " (test week)" }); });
            if (res.data.next_week_forecast) weeks.push({ w: res.data.next_week_forecast.week_start, label: shortDate(res.data.next_week_forecast.week_start) + " (next week)" });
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
        return [bandBox, el("div", { class: "an-bar" }, [kfield("Product", pick), kfield("Target week", weekSel, "Weeks the model has a prediction for.")]), area];
      });
    });
  }

  function explainBand(d) {
    var x = d || {}, iv = x.interval || {}, has = !missing(x.base_value) && !missing(x.model_output), range = !missing(iv.p10) && !missing(iv.p90);
    return band(6, "Explain a forecast", has ? "For the week of " + shortDate(x.target_week) + " the model starts from a base value of " + fmt(x.base_value, 1) + " units and ends at " + fmt(x.model_output, 1) + " units." : "Pick a product and a week to see how the forecast was built.", [
      { label: "Base value", value: x.base_value, decimals: 1, unit: "units", still: true },
      { label: "Model output", value: x.model_output, decimals: 1, unit: "units", accent: true, still: true },
      { label: "Interval (p10 to p90)", value: range ? fmt(iv.p10, 0) + "–" + fmt(iv.p90, 0) : null, unit: range ? "units" : null, note: d && !range ? "none stored for this week" : null }
    ]);
  }

  // 1050 -> "1,050"; 12.5 -> "12.50". Whole numbers never get decimals.
  function plainValue(v) { return missing(v) ? "n/a" : (Number.isInteger(Number(v)) ? fmt(v, 0) : fmt(v, 2)); }

  var CALENDAR_FACTS = ["uk_bank_holiday_count", "trading_days_expected", "is_christmas_week"];

  function explainCards(d) {
    var feats = arr(d.features), names = feats.map(function (f) { return f.name; }), hist = arr(d.history_used);
    var cal = d.calendar || {}, py = arr(d.prior_year), iv = d.interval || {};
    var unused = CALENDAR_FACTS.filter(function (c) { return names.indexOf(c) < 0; });
    var built = feats.length && !missing(d.base_value) && !missing(d.model_output);
    var noBuild = "No feature contributions are available for this product and week.";
    var calFacts = [["UK bank holidays", cal.uk_bank_holiday_count], ["Trading days expected", cal.trading_days_expected], ["Christmas week", missing(cal.is_christmas_week) ? null : (cal.is_christmas_week ? "yes" : "no")]].filter(function (f) { return !missing(f[1]); });
    return [
      kcard("A6-01", "The 12 weeks of history the model saw", d, null, hist.length ? [historyLine(hist), historyChart(hist)] : empty("No history is available.")),
      kcard("A6-02", "How the forecast was built", d, null, built ? [
        headline("Model " + txt(d.model_name) + " starts from a base value of " + fmt(d.base_value, 1) + " units and ends at " + fmt(d.model_output, 1) + " units for the week of " + shortDate(d.target_week) + "."),
        sumCheck(d, feats),
        el("div", { class: "cols c-8-4 an-imp" }, [waterfall(d, feats), U.guide({
          shows: "How the forecast moves from the base value to the model output, one step per feature.",
          read: "Solid bars raise the forecast, hatched bars lower it. The yellow bar is the output.",
          watch: "A contribution is the model's own accounting for this one week, not proof of cause.",
          spec: [
            ["Source", "GET /api/explain: base value, contributions and output as sent."],
            ["Steps", "The eight largest contributions by size; the rest are added into one step."],
            ["Check", "Base value plus all contributions should equal the output, within " + SUM_TOLERANCE + " units."]
          ]
        })])
      ] : empty(noBuild)),
      kcard("A6-03", "Every feature the served model uses" + (feats.length ? " (" + feats.length + ")" : ""), d, null, feats.length ? [
        headline("The largest push is " + (LB.feature(bySize(feats)[0].name) || bySize(feats)[0].name) + ": " + signed(bySize(feats)[0].contribution, 1) + " units."),
        featureLedger(feats)
      ] : empty(noBuild)),
      kcard("A6-04", "Calendar and prior-year context", d, null, [
        headline("Context for the week of " + shortDate(d.target_week) + ": " + plural(py.length, "prior-year week", "prior-year weeks") + (missing(cal.trading_days_expected) ? "." : " and " + num(cal.trading_days_expected) + " expected trading days.")),
        el("div", { class: "cols c-6-6" }, [
          calFacts.length ? sheet("Calendar, week of " + shortDate(cal.week_start), null, calFacts, "calendar-docket") : empty("No calendar data is stored for this week."),
          py.length ? sheet("Same time last year", null, py.map(function (p) { return [shortDate(p.week_start), num(p.units) + " units, " + num(p.orders) + " orders"]; }), "prior-docket") : empty("No prior-year weeks are stored for this target week.")
        ]),
        feats.length && unused.length ? hint("Shown for context only, not model features: " + unused.map(function (c) { return LB.feature(c) || c; }).join(", ") + ".") : null
      ]),
      kcard("A6-05", "Forecast interval (p10 to p90)", d, null, !missing(iv.p10) && !missing(iv.p90) ? intervalBar(iv, d.model_output) : empty("No interval is stored for this week."))
    ];
  }

  // The API's numbers are only compared, never changed. Silent on the page unless they do not add up.
  function sumCheck(d, feats) {
    var sum = feats.reduce(function (a, f) { return a + Number(f.contribution); }, 0), want = d.model_output - d.base_value, ok = Math.abs(sum - want) <= SUM_TOLERANCE;
    console[ok ? "info" : "warn"]("Explain check " + (ok ? "passed" : "FAILED") + ": contributions sum to " + sum.toFixed(4) + ", output minus base is " + want.toFixed(4) + " (tolerance " + SUM_TOLERANCE + ").");
    return ok ? null : el("div", { "data-test": "sum-warning" }, U.callout({ kind: "caution", text: "The contributions do not add up to the forecast: they sum to " + fmt(sum, 2) + " units, but output minus base value is " + fmt(want, 2) + " units. The values are shown as the API sent them." }));
  }

  function historyLine(hist) {
    var sold = hist.filter(function (h) { return !missing(h.units); }).map(function (h) { return Number(h.units); });
    return sold.length ? headline("Sales ran from " + fmt(Math.min.apply(null, sold)) + " to " + fmt(Math.max.apply(null, sold)) + " units a week before the target week.") : null;
  }

  function historyChart(hist) {
    var closed = hist.filter(function (h) { return missing(h.units); }).length;
    var chart = C.columns({
      unit: "units", decimals: 0, noneText: "closed",
      aria: "Units sold in each of the " + hist.length + " weeks before the target week." + (closed ? " Dashed columns are weeks with no sales recorded." : ""),
      rows: hist.map(function (h) { return { label: shortDate(h.week_start, true), value: missing(h.units) ? null : h.units }; })
    });
    return [C.asTable(chart, hist, [
      { key: "week_start", label: "Week", type: "name", render: function (v) { return shortDate(v); } },
      { key: "units", label: "Units sold", type: "num", format: function (v) { return missing(v) ? "closed" : num(v); } }
    ], { noun: "weeks" }),
    hint("Units sold per week, oldest on the left." + (closed ? " Dashed columns are weeks the shop was shut, with no sales recorded." : ""))];
  }

  // Base value, then the biggest signed contributions, then the rest lumped together, then the model output.
  function waterfall(d, feats) {
    var sorted = bySize(feats.filter(function (f) { return !missing(f.contribution); }));
    var TOP = 8, rest = sorted.slice(TOP);
    var steps = sorted.slice(0, TOP).map(function (f) { return { label: LB.feature(f.name) || f.name, title: f.name, value: f.contribution }; });
    if (rest.length) steps.push({ label: plural(rest.length, "other feature", "other features"), value: rest.reduce(function (a, f) { return a + f.contribution; }, 0) });
    var table = [{ label: "Base value", value: d.base_value }].concat(steps, { label: "Model output", value: d.model_output });
    return el("div", { "data-test": "waterfall" }, [
      C.asTable(C.waterfall({ base: d.base_value, output: d.model_output, steps: steps, lane: 260, unit: "units", aria: "Waterfall from the base value to the model output, one bar per feature. The table below lists every feature." }), table, [
        { key: "label", label: "Step", type: "name", sort: false },
        { key: "value", label: "Units", type: "num", sort: false, format: function (v, r) { return r.title || / other features?$/.test(r.label) ? signed(v, 1) : num(v, 1); } }
      ], { noun: "steps" }),
      swatches([["up", "raises the forecast (+)"], ["down", "lowers the forecast (−)"], ["out", "model output"]]),
      hint("The eight biggest features are shown; the rest are added together."),
      d.caption ? hint(d.caption) : null
    ]);
  }

  function bySize(list) { return list.slice().sort(function (a, b) { return Math.abs(b.contribution) - Math.abs(a.contribution); }); }

  function featureLedger(feats) {
    var top = feats.reduce(function (m, f) { return Math.max(m, Math.abs(f.contribution) || 0); }, 0) || 1;
    return el("div", { class: "an-features", "data-test": "explain-features" }, U.ledger({
      rows: bySize(feats), rowKey: "name", countLabel: "features", caption: "Features of the served model, largest contribution first.",
      columns: [
        { key: "name", label: "Feature", type: "name", render: function (v) { return LB.featureNode(v); } },
        { key: "group", label: "Group", type: "class" },
        { key: "value", label: "Value", type: "num", format: plainValue },
        { key: "contribution", label: "Contribution (units)", type: "num", render: function (v) {
          var w = missing(v) ? 0 : Math.abs(v) / top * 50;
          return el("span", { class: "an-mini" }, [el("i", { "aria-hidden": "true" }, el("b", { class: v < 0 ? "down" : "up", style: "--w:" + w.toFixed(1) + "%" })), el("span", { text: signed(v, 2) })]);
        } }
      ]
    }));
  }

  function intervalBar(iv, output) {
    var p10 = Number(iv.p10), p90 = Number(iv.p90), has = !missing(output), mark = Number(output), hi = Shelf.roundMax(Math.max(p90, has ? mark : 0));
    function at(v) { return Math.max(0, Math.min(100, v / hi * 100)).toFixed(2) + "%"; }
    var say = "The model expects between " + fmt(p10, 0) + " and " + fmt(p90, 0) + " units" + (has ? ", with " + fmt(output, 0) + " as its central value." : ".");
    return [headline(say),
      el("div", { class: "an-iv", role: "img", "aria-label": say + " The scale runs from 0 to " + fmt(hi, 0) + " units.", "data-test": "interval" }, [
        el("span", { class: "range", style: "left:" + at(p10) + ";width:" + ((p90 - p10) / hi * 100).toFixed(2) + "%" }),
        has ? el("span", { class: "pin", "data-test": "interval-pin", style: "left:" + at(mark) }) : null
      ]),
      el("div", { class: "scale-note", "data-test": "interval-ends", "aria-hidden": "true" }, [el("span", { text: "0" }), el("span", { text: fmt(hi, 0) + " units" })]),
      hint("p10: " + fmt(p10, 1) + " · p90: " + fmt(p90, 1) + ". About 8 in 10 real weeks should land inside this range.")];
  }

  /* ---------- 7. how to get an output ---------- */

  function readLast() {
    try { var v = JSON.parse(window.sessionStorage.getItem(LAST_KEY) || "null"); return v && v.result ? v : null; } catch (e) { return null; }
  }

  var RISK_WORDS = { HIGH: "High risk", MEDIUM: "Medium risk", LOW: "Low risk" };
  var ACTION_WORDS = { ORDER_NOW: "order now", ORDER_SOON: "order soon", REVIEW_STOP: "review to stop", HOLD: "hold" };

  function steps(body) {
    var last = readLast(), TITLE = "How one forecast is made";
    if (!last) {
      Shelf.replace(body, [
        band(7, "How to get an output", "Make a prediction first: this section then follows it through the four steps.", []),
        kcard("A7-01", TITLE, null, null, [
          empty("No prediction has been made in this browser tab yet."),
          el("p", {}, U.button({ kind: "primary", text: "Make a prediction", href: "predict.html", test: "predict-link" }))
        ])
      ]);
      markContent(body);
      return;
    }
    var r = last.result, q = last.request || {};
    var lead = missing(q.lead_time_weeks) ? null : weeksText(q.lead_time_weeks), service = missing(q.service_level) ? null : pct(q.service_level, 0);
    var units = missing(r.forecast_weekly) ? null : fmt(r.forecast_weekly, 0) + " units";
    var featBox = el("div", {});
    var modelBox = el("div", {});
    function drawModel(ex) {
      Shelf.replace(modelBox, kvList([["Model", ex && ex.model_name], ["Forecast for the week of", shortDate(r.week_start)], ["Forecast", units],
        ["Range (p10 to p90)", missing(r.forecast_p10) || missing(r.forecast_p90) ? null : fmt(r.forecast_p10, 0) + " to " + fmt(r.forecast_p90, 0) + " units"]]) || hint("n/a"));
    }
    drawModel(null);
    var verdict = [RISK_WORDS[r.risk_level] || r.risk_level, ACTION_WORDS[r.action] || r.action].filter(Boolean).join(", ");
    var stations = [
      { title: "Choose the product", value: txt(r.product_id) },
      { title: "Build the features", value: "for " + shortDate(r.week_start) },
      { title: "Run the model", value: units || "n/a" },
      { title: "Apply the risk rule", value: verdict || "n/a" }
    ];
    var contents = [
      kvList([["Product", r.product_id], ["Name", last.description], ["Lead time", lead], ["Service level", service], ["Stock entered", missing(q.on_hand) ? "not entered" : fmt(q.on_hand, 0)]]),
      featBox,
      modelBox,
      [
        kvList([["Stock on hand", missing(r.on_hand) ? null : fmt(r.on_hand, 0) + (r.on_hand_source ? " (" + r.on_hand_source + ")" : "")], ["Reorder point", missing(r.reorder_point) ? null : fmt(r.reorder_point, 0)],
          ["Days of cover", missing(r.days_of_cover) ? null : (r.days_of_cover >= 999 ? "no demand expected" : fmt(r.days_of_cover, 1))], ["Stockout chance", missing(r.stockout_probability) ? null : pct(r.stockout_probability, 0)],
          ["Suggested order", missing(r.recommended_order_qty) ? null : fmt(r.recommended_order_qty, 0) + " units"]]),
        r.risk_level ? el("p", { class: "an-verdict" }, [U.risk(r.risk_level), r.action ? U.stamp(r.action, { small: true }) : null]) : null,
        hint("Rule: risk is HIGH below lead-time demand, MEDIUM below the reorder point.")
      ]
    ];
    Shelf.replace(body, [
      band(7, "How to get an output", "The last prediction in this tab: product " + txt(r.product_id) + ", " + (units ? "a forecast of " + units : "no forecast value") + " for the week of " + shortDate(r.week_start) + ".", []),
      kcard("A7-01", TITLE, { source: "the last prediction in this browser tab" }, null, [
        headline("Product " + txt(r.product_id) + ": " + (units ? "a forecast of " + units : "no forecast value") + (verdict ? ", " + verdict.toLowerCase() : "") + "."),
        hint("These are the real values from the last prediction made in this tab" + (last.savedAt ? " (" + last.savedAt.replace("T", " ").slice(0, 19) + " UTC)" : "") + "."),
        P.conveyor(stations)
      ]),
      kcard("A7-02", "The four steps in detail", { source: "the last prediction in this tab and GET /api/explain" }, null, [
        headline(verdict ? "The risk rule ended at: " + verdict.toLowerCase() + "." : "The saved prediction has no risk class."),
        el("ol", { class: "an-steps" }, contents.map(function (c, i) {
          return el("li", { "data-test": "step-box" }, [el("span", { class: "micro", text: "Step " + (i + 1) }), el("h4", { text: stations[i].title }), c]);
        }))
      ])
    ]);
    function loadFeatures() {
      Shelf.replace(featBox, loading("Loading the features..."));
      markContent(body);
      ShelfApi.getExplain(r.product_id, r.week_start).then(function (res) {
        if (!res.ok) { Shelf.replace(featBox, failed("The feature details could not be loaded: " + (whyNot(res) || "unknown error"), loadFeatures)); return markContent(body); }
        var d = res.data, f = arr(d.features), top = bySize(f).slice(0, 3);
        var groups = []; f.forEach(function (x) { if (x.group && groups.indexOf(x.group) < 0) groups.push(x.group); });
        Shelf.replace(featBox, [kvList([["Features built", f.length || null], ["Feature groups", groups.map(groupText).join(", ")], ["History used", arr(d.history_used).length ? arr(d.history_used).length + " weeks" : null]]),
          top.length ? hint("Biggest pushes: " + top.map(function (t) { return t.name + " " + signed(t.contribution, 1); }).join(", ")) : null]);
        drawModel(d);
        markContent(body);
      });
    }
    loadFeatures();
  }

  /* ---------- 8. system log ---------- */

  var logTimer = null, resumeLogTimer = null; // set by systemLog: starts the timer again while the button is on
  function stopLogTimer() { if (logTimer) { clearInterval(logTimer); logTimer = null; } }
  window.addEventListener("pagehide", stopLogTimer);
  window.addEventListener("pageshow", function () { if (current === "log" && resumeLogTimer) resumeLogTimer(); }); // Back, from the page cache

  function median(list) {
    var s = list.slice().sort(function (a, b) { return a - b; }), mid = Math.floor(s.length / 2);
    return !s.length ? null : s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  // The band's numbers cover only the rows returned: the API sends no totals. null rows: the log could not be loaded;
  // no argument: it is on the way.
  function logBand(rows) {
    var times = arr(rows).filter(function (l) { return !missing(l.duration_ms); }).map(function (l) { return Number(l.duration_ms); });
    var errors = arr(rows).filter(function (l) { return Number(l.status) >= 400; }).length, n = arr(rows).length;
    var last = "of the last " + plural(n, "request", "requests");
    var say = rows === undefined ? "Loading the request log..." : !rows ? "The request log could not be loaded." : !n ? "No requests have been logged yet." : errors + " " + last + " ended in an error (status 400 or higher).";
    return band(8, "System log", say, [
      { label: "Requests in the log", value: rows ? n : null, note: "newest returned", accent: true, still: true },
      { label: "Median duration", value: median(times), decimals: 1, unit: "ms", note: n ? last : null, still: true },
      { label: "Error share", value: n ? errors / n * 100 : null, decimals: 1, unit: "%", note: n ? last : null, still: true }
    ]);
  }

  function logColumns() {
    function mono(v) { return el("span", { class: "mono", text: txt(v) }); }
    return [
      { key: "created_at", label: "Time", render: function (v) { return mono(missing(v) ? v : String(v).replace("T", " ")); } },
      { key: "method", label: "Method", render: mono },
      { key: "path", label: "Path", type: "name", render: mono },
      { key: "status", label: "Status", render: function (v) { return U.httpChip(v); } },
      { key: "duration_ms", label: "Duration", type: "bar", decimals: 1, unit: "ms" }
    ];
  }

  function systemLog(body) {
    var bandBox = el("div", {}, logBand()), tableBox = el("div", {}), countBox = el("div", {});
    var status = el("span", { class: "hint", role: "status" }), ledger = null, req = 0;
    var logLine = headline("Loading the log..."), countLine = headline("Counting the rows...");
    var refresh = U.button({ icon: "refresh", text: "Refresh", test: "log-refresh", onClick: load });
    var lamp = el("span", { class: "led", "data-test": "auto-led", "aria-hidden": "true", hidden: true }, el("i"));
    var word = el("span", { text: "Auto-refresh: off" });
    var auto = el("button", { type: "button", class: "btn an-auto", "data-test": "auto-refresh", "aria-pressed": "false" }, [lamp, word]);

    function load() {
      var mine = ++req;
      status.textContent = "Loading...";
      mark(body, "loading");
      // Only an empty or failed box shows loading: a refresh keeps what is on screen.
      [[tableBox, "Loading the log..."], [countBox, "Loading the row counts..."]].forEach(function (p) {
        if (!p[0].firstChild || p[0].querySelector('[data-kind="error"]')) Shelf.replace(p[0], loading(p[1]));
      });
      Promise.all([ShelfApi.getLogs(50, 0), ShelfApi.getHealth()]).then(function (res) {
        if (mine !== req) return;
        var logs = res[0], health = res[1], rows = logs.ok ? arr(logs.data) : null;
        status.textContent = logs.ok ? "Updated " + new Date().toLocaleTimeString("en-GB") : "";
        mark(body, !logs.ok ? "error" : rows.length ? "loaded" : "empty");
        Shelf.replace(bandBox, logBand(rows));
        var slow = arr(rows).reduce(function (m, l) { return Math.max(m, Number(l.duration_ms) || 0); }, 0);
        logLine.textContent = !rows ? "The log is not available." : !rows.length ? "The log is empty." : "The slowest of " + plural(rows.length, "request", "requests") + " shown took " + fmt(slow, 1) + " ms.";
        if (!rows || !rows.length) { ledger = null; Shelf.replace(tableBox, rows ? empty("No requests have been logged yet.") : failed(logs.error, load)); }
        else if (ledger) ledger.update(rows);   // the same table, so the chosen sort stays
        else { ledger = U.ledger({ columns: logColumns(), rows: rows, rowKey: "id", countLabel: "requests", caption: "Request log, newest first." }); Shelf.replace(tableBox, el("div", { class: "an-logtable", "data-test": "log-table" }, ledger)); }
        var tables = health.ok && health.data && health.data.database && health.data.database.tables, names = Object.keys(tables || {});
        countLine.textContent = names.length ? "The " + plural(names.length, "table holds", "tables hold") + " " + fmt(names.reduce(function (t, k) { return t + (Number(tables[k]) || 0); }, 0)) + " rows in all." : "No table counts are available.";
        Shelf.replace(countBox, names.length ? U.statStrip(names.map(function (k) { return { label: k, value: tables[k], icon: "db", note: "rows", still: true }; }))
          : (health.ok ? empty("The API did not report any table counts.") : failed(health.error, load)));
      });
    }
    auto.addEventListener("click", function () {
      var on = auto.getAttribute("aria-pressed") !== "true";
      auto.setAttribute("aria-pressed", String(on));
      word.textContent = "Auto-refresh: " + (on ? "on" : "off");
      lamp.hidden = !on;
      lamp.classList.toggle("live", on);
      resumeLogTimer();
    });
    resumeLogTimer = function () {
      stopLogTimer();
      if (auto.getAttribute("aria-pressed") === "true") logTimer = setInterval(load, LOG_REFRESH_MS);
    };
    Shelf.replace(body, [
      bandBox,
      el("div", { class: "an-bar an-logbar" }, [refresh, auto, status]),
      kcard("A8-01", "Request log", { source: "MySQL tables: api_logs" }, null, [logLine, hint("The request middleware writes one row to api_logs for every API call, so this table is the API's own record of what it served."), tableBox]),
      kcard("A8-02", "Rows in each table", { source: "GET /api/health (live row counts)" }, null, [countLine, countBox])
    ]);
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

  // A section is loading or failed while any part of it is; empty when every card in it (or the section itself) shows
  // only an empty state.
  function markContent(pane) {
    var part = ["loading", "error"].filter(function (k) { return pane.querySelector('[data-kind="' + k + '"]'); })[0];
    if (part) return mark(pane, part);
    var blocks = [].slice.call(pane.querySelectorAll('[data-test="card"]'));
    if (!blocks.length) blocks = [pane];
    mark(pane, blocks.every(function (c) { return c.querySelector('[data-kind="empty"]'); }) ? "empty" : "loaded");
  }

  function load(id) {
    loaded[id] = true;
    SECTIONS.filter(function (s) { return s.id === id; })[0].run(panes[id]);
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
    if (list.scrollWidth > list.clientWidth) list.scrollLeft += (b.getBoundingClientRect().left - list.getBoundingClientRect().left) / Shelf.zoomOf(list) - (list.clientWidth - b.offsetWidth) / 2;
    if (!loaded[id] || id === "output") load(id);   // "output" reads the latest prediction every time it is opened
    if (id === "log" && resumeLogTimer) resumeLogTimer(); // the button kept its state while the section was away
    if (focus && history.replaceState) history.replaceState(null, "", "#" + id);
  }

  /* ---------- printing: each section starts a page (css/pages.css) ---------- */

  var PRINT_LABEL = "Print all sections", PRINT_WAIT_MS = 15000, printing = null, waitTimer = null;

  function busy() {
    return SECTIONS.some(function (s) { return /^(idle|loading)$/.test(buttons[s.id].dataset.status); }) || !!root.querySelector('[data-kind="loading"]');
  }

  // Browsers do not wait for data once printing has started, so everything is loaded first.
  function printAll(button) {
    if (waitTimer) return;
    SECTIONS.forEach(function (s) { if (!loaded[s.id]) load(s.id); });
    var left = PRINT_WAIT_MS / 100, focused = document.activeElement === button;
    button.disabled = true;
    button.textContent = "Preparing...";
    waitTimer = setInterval(function () {
      if (busy() && --left > 0) return;
      clearInterval(waitTimer);
      waitTimer = null;
      button.disabled = false;
      button.textContent = PRINT_LABEL;
      // Disabling it dropped the focus; it comes back unless the user has moved on.
      if (focused && (!document.activeElement || document.activeElement === document.body)) button.focus();
      window.print();
    }, 100);
  }

  function redrawCharts() {
    [].forEach.call(root.querySelectorAll("*"), function (n) { if (n.redraw && !n.closest("[hidden]")) n.redraw(); });
  }

  // Runs on beforeprint, so it finishes at once: every pane shown, details open, draw-ins done, charts at page width.
  function preparePrint() {
    if (printing) return;
    printing = { details: [].filter.call(root.querySelectorAll("details"), function (d) { return !d.open; }), notes: [] };
    root.classList.add("an-printing");
    SECTIONS.forEach(function (s) {
      panes[s.id].hidden = false;
      if (loaded[s.id]) return;
      var note = el("p", { class: "hint", "data-test": "print-note", text: s.label + ": not loaded. Use the \"" + PRINT_LABEL + "\" button on the page, then print." });
      panes[s.id].appendChild(note);
      printing.notes.push(note);
    });
    printing.details.forEach(function (d) { d.open = true; });
    redrawCharts();
    if (Shelf.motion) Shelf.motion.finish(root);
  }

  function endPrint() {
    if (!printing) return;
    root.classList.remove("an-printing");
    SECTIONS.forEach(function (s) { panes[s.id].hidden = s.id !== current; });
    printing.details.forEach(function (d) { d.open = false; });
    printing.notes.forEach(function (n) { n.remove(); });
    printing = null;
    redrawCharts();
  }

  function build() {
    var list = el("nav", { class: "an-index", "aria-label": "Analysis sections" }, [el("span", { class: "micro", text: "Aisle index" }), el("ol", {}, SECTIONS.map(function (s, i) {
      var b = el("button", { type: "button", "data-test": "section-btn", "data-status": "idle", "data-label": s.label, on: { click: function () { show(s.id, true); } } }, [
        el("span", { class: "n", text: "0" + (i + 1) }), el("span", { text: s.label }), el("span", { class: "st", "aria-hidden": "true" }), el("span", { class: "sr-only", text: ", " + STATUS.idle })
      ]);
      buttons[s.id] = b;
      return el("li", {}, b);
    })), el("button", { type: "button", class: "btn btn-sm an-print", "data-test": "print-all", text: PRINT_LABEL, on: { click: function () { printAll(this); } } })]);
    var main = el("div", { class: "an-panes" }, SECTIONS.map(function (s, i) {
      panes[s.id] = el("div", { id: "pane-" + s.id, "data-test": "pane-" + s.id, "data-id": s.id, class: "apane stack", hidden: true });
      return panes[s.id];
    }));
    Shelf.replace(root, el("div", { class: "an-layout" }, [list, main]));
    show(location.hash.replace("#", ""), false);
    // Only a section's name changes the section: the skip link's "#main" and other anchors leave it alone.
    window.addEventListener("hashchange", function () {
      var id = location.hash.replace("#", "");
      if (panes[id]) show(id, false);
    });
    window.addEventListener("beforeprint", preparePrint);
    window.addEventListener("afterprint", endPrint);
    // Ctrl+P and Cmd+P go the same way as the button, so that every section is loaded.
    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === "p" || e.key === "P")) {
        e.preventDefault();
        printAll(root.querySelector('[data-test="print-all"]'));
      }
    });
  }

  build();
})();
