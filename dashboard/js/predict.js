/* Predict page: forecast and stock advice for one product, or for the user's own weekly sales,
   plus a what-if simulator. All data comes from ShelfApi (js/api.js). Built with the kit (Shelf.ui, Shelf.charts,
   Shelf.pict), so predict.html has body.kit. Risk class, action and stockout chance are shown exactly as the API
   sent them: this file never works them out. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber, U = Shelf.ui, P = Shelf.pict, C = Shelf.charts;
  var DEFAULT_TARGET = "2011-12-05";
  var MIN_WEEKS = 8, MAX_WEEKS = 12;
  var LAST_KEY = "shelfwatch-last-prediction";   // read by the Analysis page ("How to get an output")
  // Plain words for the parts of the served blend. The weights come from /api/model-info "components".
  var PART_WORDS = { ridge_raw: "the ridge model", moving_avg_4: "the 4-week moving average (roll_mean_4)" };
  var SUM_TOLERANCE = 0.5;   // units: base value plus contributions should reach the explained forecast
  var TOP_FEATURES = 5;      // waterfall steps; the other features are one further step

  var root = document.getElementById("page-content");
  var productNames = {};   // product_id -> description
  var requestId = 0;       // newest request wins; older answers are dropped
  var howOpen = false;     // "How this forecast was made" stays open when the result is redrawn

  /* ---------- small helpers ---------- */

  function describe(id) { return productNames[id] ? id + " " + productNames[id] : id; }

  function isIsoDate(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var d = new Date(v + "T00:00:00Z");
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }

  // Returns {value} or {error} for a text field holding a non-negative number.
  function parseNonNegative(raw, label) {
    var t = String(raw).trim();
    if (t === "") return { error: label + " is required" };
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return { error: "Enter a number, for example 12" };
    var n = Number(t);
    if (n < 0) return { error: "Cannot be negative" };
    return { value: n };
  }

  // A labelled control with its error line. tools: small buttons shown on the label row (the steppers).
  function field(id, label, input, hint, tools) {
    var err = el("p", { class: "ferr", id: id + "-err", role: "alert", "data-test": id + "-err" });
    var kids = [el("div", { class: "pr-lbl" }, [el("label", { for: id, text: label }), tools || null]), input];
    if (hint) kids.push(el("small", { class: "hint", id: id + "-hint", text: hint }));
    kids.push(err);
    return { wrap: el("div", { class: "field pr-field" }, kids), input: input, err: err };
  }

  function setError(f, message) {
    f.err.textContent = message || "";
    if (message) f.input.setAttribute("aria-invalid", "true"); else f.input.removeAttribute("aria-invalid");
    var d = [f.input.id + "-err"]; if (document.getElementById(f.input.id + "-hint")) d.unshift(f.input.id + "-hint");
    f.input.setAttribute("aria-describedby", d.join(" "));
    f.wrap.classList.toggle("bad", !!message);
  }

  // A text input with - and + buttons on its label row. A blank field steps from o.min.
  function stepper(o) {
    var input = el("input", { id: o.id, class: "input", type: "text", inputmode: "decimal", autocomplete: "off", value: o.value || "", placeholder: o.placeholder, "data-test": o.id });
    function bump(dir) {
      var raw = input.value.trim(), cur = raw === "" ? o.min : Number(raw);
      if (!isFinite(cur)) cur = o.min;
      var next = Math.min(o.max, Math.max(o.min, Math.round((cur + dir * o.step) * 1e4) / 1e4));
      input.value = o.decimals ? next.toFixed(o.decimals) : String(next);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    function btn(sign, dir, word) {
      return el("button", { type: "button", class: "btn btn-sm pr-step", text: sign, "aria-label": word + " " + o.label.toLowerCase(), "data-test": o.id + (dir < 0 ? "-minus" : "-plus"), on: { click: function () { bump(dir); } } });
    }
    return field(o.id, o.label, input, o.hint, el("span", { class: "pr-steps" }, [btn("−", -1, "Decrease"), btn("+", 1, "Increase")]));
  }

  // "12 Sep" for the chart axis, where a full date would not fit; the table keeps the year.
  function shortDate(v) { return Shelf.formatDate(v).replace(/ \d{4}$/, ""); }

  function sentence(r) {
    var qty = fmt(r.recommended_order_qty);
    if (r.action === "ORDER_NOW") return "Order about " + qty + " units now.";
    if (r.action === "ORDER_SOON") {
      var d = Math.max(1, Math.round(r.days_to_reorder));
      return "Order about " + qty + " units within " + d + (d === 1 ? " day." : " days.");
    }
    if (r.action === "REVIEW_STOP") return "Sales for this product have stopped. Review whether to stop stocking it.";
    return "No order needed this week.";
  }

  function cartonRow(units) {
    var row = P.cartons(units);
    return el("div", { class: "pr-cartons" }, [row, el("p", { class: "hint", "data-test": "carton-caption", text: "1 carton = " + row.per + " units" })]);
  }

  /* ---------- how this forecast was made ---------- */

  function missing(v) { return v === null || v === undefined; }
  function stamp(v) { var t = String(v || ""); return Shelf.formatDate(t.slice(0, 10)) + " " + t.slice(11, 16); }
  function sub(text) { return el("h4", { class: "pr-sub", "aria-level": 3, text: text }); }
  function para(text, test) { return el("p", { class: "hint", "data-test": test, text: text }); }

  // Loading, then draw(data, reload), or the reason in plain words with Retry. An answer for an older result is dropped.
  // plain: what a 422 means for this part; the server's own reason goes underneath.
  function part(box, words, ask, draw, plain) {
    var mine = requestId;
    function load() {
      box.replaceChildren(U.state({ kind: "loading", title: words }));
      ask().then(function (a) {
        if (mine !== requestId) return;
        box.replaceChildren.apply(box, a.ok ? [].concat(draw(a.data, load)) : [U.state({
          kind: "error", action: load,
          title: a.status === 422 ? plain : a.status === 503 ? "The server is missing something it needs." : "This part could not be loaded.",
          text: a.status === 422 ? a.detail || a.error : a.error
        })]);
      });
    }
    load();
  }

  // Nothing to show, in plain words, with Retry. The button goes away, so the focus first moves to its box.
  function nothing(box, title, text, retry) {
    return U.state({ kind: "empty", title: title, text: text, action: { text: "Retry", onClick: function () { box.tabIndex = -1; box.focus(); retry(); } } });
  }

  function section(title, test, kids) { return el("div", { "data-test": test }, [sub(title)].concat(kids)); }

  // "0.8 × the ridge model + ..." from {component: weight}, or null when no usable weights were sent.
  function blendWords(components) {
    var names = Object.keys(components || {});
    if (!names.length || !names.every(function (n) { return Number.isFinite(components[n]); })) return null;
    return names.map(function (n) { return components[n] + " × " + (PART_WORDS[n] || n); }).join(" + ");
  }

  function coverage(d, r, components) {
    var week = Shelf.formatDate(d.target_week), blend = blendWords(components);
    var what = d.model_name === "ensemble"
      ? "This explains the served forecast for the week of " + week + (blend ? ": " + blend + "." : ". The blend weights are not available.")
      : "This explains the " + d.model_name + " forecast for the week of " + week + ".";
    var differs = !missing(d.prediction) && Math.abs(d.prediction - r.forecast_weekly) > SUM_TOLERANCE;
    return section("What this explains", "how-covers", [
      el("p", { text: what + " It does not explain the p10 to p90 range, the risk class or the order advice. A contribution is the model's own accounting for this one week, not proof of cause." }),
      d.caption ? para(d.caption, "how-caption") : null,
      differs ? el("div", { "data-test": "how-differs" }, U.callout({ kind: "caution", text: "The explanation ends at " + fmt(d.prediction, 1) + " units, but the forecast above is " + fmt(r.forecast_weekly, 1) + " units. Both are shown as the API sent them." })) : null
    ]);
  }

  function historyPart(d, r, box, reload) {
    var hist = d.history_used || [], sold = hist.filter(function (h) { return !missing(h.units); });
    var kids = [], title = "The " + (hist.length || 12) + " weeks of history used";
    if (!sold.length) return section(title, "how-history", [nothing(box, "No sales history for these weeks", "The model had no weekly sales to show here.", reload)]);
    var chart = C.columns({
      unit: "units", decimals: 0, noneText: "closed",
      aria: "Units sold in each of the " + hist.length + " weeks before the forecast week. Dashed columns are weeks with no sales recorded.",
      rows: hist.map(function (h) { return { label: shortDate(h.week_start), value: missing(h.units) ? null : h.units }; })
    });
    kids.push(C.asTable(chart, hist, [
      { key: "week_start", label: "Week of", type: "name", sort: false, render: function (v) { return Shelf.formatDate(v); } },
      { key: "units", label: "Units sold", type: "num", sort: false, format: function (v) { return missing(v) ? "no sales recorded" : U.num(v); } }
    ], { noun: "weeks", caption: "Weekly units the model saw" }), para("Oldest week on the left. A dashed column is a week with no sales recorded."));

    var weeks = el("select", { id: "how-week", class: "select", "data-test": "how-week" }, hist.map(function (h) {
      return el("option", { value: h.week_start, text: Shelf.formatDate(h.week_start) + (missing(h.units) ? " (no sales recorded)" : ", " + U.num(h.units) + " units") });
    }));
    weeks.value = sold[sold.length - 1].week_start;
    var show = U.button({ kind: "small", text: "Show underlying transactions", test: "show-lines", onClick: function () { openLines(r.product_id, weeks.value, show); } });
    kids.push(el("div", { class: "pr-lines" }, [el("div", { class: "field" }, [el("label", { for: "how-week", text: "Week to look into" }), weeks]), show]));
    return section(title, "how-history", kids);
  }

  // The invoice lines behind one week, in the drawer. Only these six fields are ever read from the answer.
  function openLines(pid, week, button) {
    var mock = (window.SHELFWATCH || {}).apiBase === "mock", list = el("div", { class: "stack" });
    var box = el("div", { class: "stack", "data-test": "lines" }, [
      mock ? el("div", { "data-test": "lines-sample" }, U.callout({ kind: "caution", text: "Sample lines: mock mode makes them up from the week's total. They are not real invoices." })) : null,
      list
    ]);
    U.drawer({ code: pid, title: "Invoice lines, week of " + Shelf.formatDate(week), body: box, returnTo: button });
    part(list, "Loading the invoice lines...", function () { return ShelfApi.getTransactions(pid, week); }, function (d, reload) {
      var lines = (d.lines || []).slice(0, 200).map(function (l) {
        return { invoice_no: l.invoice_no, invoice_date: l.invoice_date, quantity: l.quantity, unit_price: l.unit_price, country: l.country, is_cancelled: l.is_cancelled };
      });
      if (!lines.length) return nothing(list, "No invoice lines for this week", "Invoice lines are stored for the top 100 products only.", reload);
      var total = Math.max(d.total_lines || 0, (d.lines || []).length);
      return [
        total > lines.length ? el("p", { "data-test": "lines-cut", text: "Only the first " + lines.length + " of " + U.num(total) + " lines are shown." }) : null,
        U.ledger({
          rows: lines, total: total, countLabel: "lines", naturalSort: true, caption: "Invoice lines of product " + pid + ", week of " + Shelf.formatDate(week),
          columns: [
            { key: "invoice_no", label: "Invoice", type: "name" },
            { key: "invoice_date", label: "Date", render: stamp },
            { key: "quantity", label: "Quantity", type: "num" },
            { key: "unit_price", label: "Unit price (£)", type: "num", format: function (v) { return missing(v) ? "n/a" : U.num(v, 2); } },
            { key: "country", label: "Country" },
            { key: "is_cancelled", label: "Cancelled", render: function (v) { return v ? "yes" : "no"; } }
          ]
        }),
        d.source ? para(d.source) : null
      ].filter(Boolean);
    }, "The server cannot list the lines for this week.");
  }

  function priorPart(d, box, reload) {
    var py = d.prior_year || [];
    return section("The same time last year", "how-prior", py.length ? [U.ledger({
      rows: py, countLabel: "weeks", naturalSort: true, caption: "Weeks about one year before the forecast week",
      columns: [
        { key: "week_start", label: "Week of", type: "name", render: function (v) { return Shelf.formatDate(v); } },
        { key: "units", label: "Units sold", type: "num" },
        { key: "orders", label: "Orders", type: "num" }
      ]
    })] : [nothing(box, "No prior-year weeks are stored", "Nothing is stored for this product about one year before the forecast week.", reload)]);
  }

  // A waterfall only when the contributions reach the forecast. When they do not, the API's note and the values as sent:
  // no total is worked out for the reader.
  function contributionPart(d, box, reload) {
    var title = "What pushed the forecast up or down";
    var feats = (d.features || []).filter(function (f) { return !missing(f.contribution); }).sort(function (a, b) { return Math.abs(b.contribution) - Math.abs(a.contribution); });
    if (!feats.length || missing(d.base_value) || missing(d.prediction)) return section(title, "how-parts", [nothing(box, "No contributions are available", "The server sent no feature contributions for this week.", reload)]);
    var name = function (f) { return ShelfLabels.feature(f.name) || f.name; };
    var total = feats.reduce(function (a, f) { return a + f.contribution; }, d.base_value);
    if (Math.abs(total - d.prediction) > SUM_TOLERANCE) return section(title, "how-parts", [
      el("div", { "data-test": "how-note" }, U.callout({ kind: "caution", text: "The contributions do not add up to the forecast, so no chart is drawn. The API's note: " + (d.caption || "none was sent.") })),
      U.ledger({
        rows: feats, countLabel: "features", naturalSort: true, caption: "Feature contributions as the API sent them",
        columns: [
          { key: "name", label: "Feature", type: "name", render: function (v, f) { return name(f); } },
          { key: "contribution", label: "Contribution (units)", type: "num", format: function (v) { return U.num(v, 2); } }
        ]
      })
    ]);
    var rest = feats.slice(TOP_FEATURES);
    var steps = feats.slice(0, TOP_FEATURES).map(function (f) { return { label: name(f), title: f.name, value: f.contribution }; });
    if (rest.length) steps.push({ label: rest.length + " other features", value: rest.reduce(function (a, f) { return a + f.contribution; }, 0) });
    var table = [{ label: "Base value", value: d.base_value }].concat(steps, { label: "Forecast", value: d.prediction });
    return section(title, "how-parts", [
      C.asTable(C.waterfall({ base: d.base_value, output: d.prediction, outputLabel: "Forecast", steps: steps, lane: 260, unit: "units", aria: "From the base value to the explained forecast, one bar for each of the largest features. Show as table lists the same numbers." }), table, [
        { key: "label", label: "Step", type: "name", sort: false },
        { key: "value", label: "Units", type: "num", sort: false, format: function (v) { return U.num(v, 1); } }
      ], { noun: "steps" }),
      para("Starts at the base value and ends at the forecast. Solid bars raise it, hatched bars lower it. The " + steps.slice(0, TOP_FEATURES).length + " largest features are named.")
    ]);
  }

  function rangePart(d, box, reload) {
    var iv = d.interval || {};
    return section("The likely range (p10 to p90)", "how-range", missing(iv.p10) || missing(iv.p90)
      ? [nothing(box, "No range is stored for this week", "The server has no p10 and p90 for it.", reload)]
      : [U.statStrip([
        { label: "Low (p10)", value: iv.p10, decimals: 0, unit: "units", still: true },
        { label: "Explained forecast", value: d.prediction, decimals: 0, unit: "units", accent: true, still: true },
        { label: "High (p90)", value: iv.p90, decimals: 0, unit: "units", still: true }
      ]), para("About 8 in 10 weeks should land inside this range. It comes from separate range models.")]);
  }

  function beltPart(d, r) {
    var RISK = { HIGH: "High risk", MEDIUM: "Medium risk", LOW: "Low risk" }, ACT = { ORDER_NOW: "order now", ORDER_SOON: "order soon", REVIEW_STOP: "review to stop", HOLD: "hold" };
    return section("From the product to the advice", "how-belt", [P.conveyor([
      { title: "Choose the product", value: r.product_id },
      { title: "Build the features", value: (d.features || []).length + " features" },
      { title: "Run the model", value: fmt(r.forecast_weekly) + " units" },
      { title: "Apply the risk rule", value: (RISK[r.risk_level] || r.risk_level) + ", " + (ACT[r.action] || r.action) }
    ])]);
  }

  function ledgerOfPast(r, box) {
    part(box, "Loading the prediction history...", function () { return ShelfApi.getPredictionHistory(200); }, function (list, reload) {
      var rows = (list || []).filter(function (x) { return x.endpoint === "/api/predict" && x.product_id === r.product_id && x.outputs; }).map(function (x) {
        var o = x.outputs;
        return { id: x.id, at: x.created_at, week: o.week_start, forecast: o.forecast_weekly, lo: o.forecast_p10, hi: o.forecast_p90, risk: o.risk_level, qty: o.recommended_order_qty };
      });
      if (!rows.length) return nothing(box, "No logged predictions for this product", "Looked at the latest 200 logged predictions.", reload);
      return [U.ledger({
        rows: rows, rowKey: "id", countLabel: "predictions", naturalSort: true, caption: "Predictions for " + r.product_id + " among the latest 200 logged predictions",
        columns: [
          { key: "at", label: "Made", type: "name", render: function (v) { return stamp(v); } },
          { key: "week", label: "For week of", render: function (v) { return Shelf.formatDate(v); } },
          { key: "forecast", label: "Forecast", type: "num" },
          { key: "lo", label: "Low (p10)", type: "num" },
          { key: "hi", label: "High (p90)", type: "num" },
          { key: "risk", label: "Risk", render: function (v) { return U.risk(v); } },
          { key: "qty", label: "Order", type: "num" }
        ]
      }), para("Among the latest 200 logged predictions, newest first.")];
    }, "The server cannot list the prediction history.");
  }

  // The card is closed at first, and asks the server only when it is opened.
  function howCard(r) {
    var explained = el("div", { class: "stack", "data-test": "how-explain" }), past = el("div", { "data-test": "how-past" }), loaded = false;
    function load() {
      if (loaded) return;
      loaded = true;
      var components = null;   // the blend weights; they stay null when model-info cannot be read
      part(explained, "Loading the explanation...", function () {
        return Promise.all([ShelfApi.getExplain(r.product_id, r.week_start), ShelfApi.getModelInfo()]).then(function (res) {
          components = res[1].ok && res[1].data ? res[1].data.components : null;
          return res[0];
        });
      }, function (d, reload) {
        return [coverage(d, r, components), historyPart(d, r, explained, reload), priorPart(d, explained, reload), contributionPart(d, explained, reload), rangePart(d, explained, reload), beltPart(d, r)];
      }, "This forecast cannot be explained for this product and week.");
      ledgerOfPast(r, past);
    }
    var box = el("details", { class: "spec pr-how", "data-test": "how" }, [
      el("summary", {}, [Shelf.icon("chev"), "Show the data and steps behind this forecast"]),
      el("div", { class: "stack" }, [
        el("p", {}, U.button({ kind: "small", text: "Open in Analysis", href: "analysis.html?product=" + encodeURIComponent(r.product_id) + "#explain", test: "open-analysis" })),
        explained,
        section("Earlier predictions for this product", "how-history-log", [past])
      ])
    ]);
    box.addEventListener("toggle", function () { howOpen = box.open; if (box.open) load(); });
    box.open = howOpen;
    var card = U.card({ loc: "P2-04", title: "How this forecast was made", source: "GET /api/explain", body: [box] });
    card.classList.add("pr-12");
    return card;
  }

  /* ---------- result area ---------- */

  var resultBox = el("div", { id: "result", class: "pr-8" });
  var detailBox = el("div", { id: "detail", class: "pr-detail" });

  // A screen reader hears one sentence from a line that is always in the page, not the whole redrawn result.
  // An error is announced by its own state (role="alert").
  function statusLine(test) { return el("p", { class: "sr", role: "status", "data-test": test }); }
  function say(line, text) { if (line.textContent !== text) line.textContent = text; }
  var resultStatus = statusLine("result-status");

  // The button of the request in flight. Releasing it, also when another request or a mode change has replaced that one,
  // enables it again and gives it back the focus it lost by being disabled.
  var held = null;
  function hold(button) {
    if (held) {
      var b = held.button, at = document.activeElement;
      b.disabled = false;
      if (held.focused && (!at || at === document.body || at === b)) b.focus();
    }
    held = button ? { button: button, focused: document.activeElement === button } : null;
    if (button) button.disabled = true;
  }

  function waiting() {
    return U.state({ kind: "empty", title: "No forecast yet", text: "Choose a product, or enter your own weekly sales, then press Predict." });
  }
  function clearResult() { requestId++; hold(null); showResult(waiting()); }
  function showResult(result, detail, words) { resultBox.replaceChildren(result); detailBox.replaceChildren.apply(detailBox, detail || []); say(resultStatus, words || ""); }
  function showError(message, retry) { showResult(U.state({ kind: "error", text: message, action: retry })); }
  function showLoading() { var words = "Working out the forecast..."; showResult(U.state({ kind: "loading", title: words }), null, words); }

  // The history chart with its "Show as table" alternative. points: [{label, value|null}], next: {label, value, lo, hi}.
  function forecastChart(points, next, aria, tableLabel) {
    var rows = points.map(function (p) { return { week: p.full || p.label, units: p.value, lo: null, hi: null }; });
    rows.push({ week: (next.full || next.label) + " (forecast)", units: next.value, lo: next.lo, hi: next.hi });
    return C.asTable(C.forecast({ points: points, next: next, unit: "units", aria: aria }), rows, [
      { key: "week", label: tableLabel, type: "name", sort: false },
      { key: "units", label: "Units", type: "num", sort: false },
      { key: "lo", label: "Low (p10)", type: "num", sort: false },
      { key: "hi", label: "High (p90)", type: "num", sort: false }
    ], { noun: "weeks", caption: "Weekly units and the forecast" });
  }

  function productResult(r, history, leadWeeks) {
    var cover = r.days_of_cover >= 999;
    var strip = U.statStrip([
      { label: "Forecast, next week", value: r.forecast_weekly, unit: "units", decimals: 0, accent: true, icon: "pin" },
      { label: "Likely range (p10 to p90)", value: U.num(r.forecast_p10) + "–" + U.num(r.forecast_p90), note: "Units; most weeks land in this range" },
      { label: "Days of cover", value: cover ? "999+" : r.days_of_cover, decimals: 1, unit: "days", note: "On hand: " + U.num(r.on_hand) + " units (" + r.on_hand_source + ")" },
      { label: "Stockout chance", value: r.stockout_probability * 100, decimals: 1, unit: "%", note: "Before the next delivery arrives" },
      { label: "Recommended order", value: r.recommended_order_qty, unit: "units", note: "Reorder point " + U.num(r.reorder_point) + " · £" + U.num(r.revenue_at_risk) + " at risk" }
    ]);
    strip.classList.add("pr-strip");
    var result = U.card({
      loc: "P1-02", title: describe(r.product_id), source: "POST /api/predict",
      actions: [U.risk(r.risk_level), U.stamp(r.action, { thunk: true })],
      body: [el("p", { class: "headline", "data-test": "plain", text: sentence(r) }), strip, cartonRow(r.forecast_weekly)]
    });
    result.dataset.kind = "product";

    var chartBox = el("div");
    var next = { label: shortDate(r.week_start), full: Shelf.formatDate(r.week_start), value: r.forecast_weekly, lo: r.forecast_p10, hi: r.forecast_p90 };
    // history: the answer of getForecast. A failure is an error with a Retry that asks for the history only.
    function drawHistory(answer) {
      if (!answer.ok) return chartBox.replaceChildren(U.state({ kind: "error", text: "The sales history for the chart could not be loaded.", action: reload }));
      var pts = (answer.data.history || []).slice(-12).map(function (h) { return { label: shortDate(h.week_start), full: Shelf.formatDate(h.week_start), value: h.units === undefined ? null : h.units }; });
      chartBox.replaceChildren(pts.length
        ? forecastChart(pts, next, "Recent weekly sales for " + describe(r.product_id) + ". Forecast " + fmt(r.forecast_weekly) + " units, likely range " + fmt(r.forecast_p10) + " to " + fmt(r.forecast_p90) + ".", "Week of")
        : U.state({ kind: "empty", title: "No sales history", text: "No past weeks are stored for this product." }));
    }
    function reload() {
      var mine = requestId;
      chartBox.replaceChildren(U.state({ kind: "loading", title: "Loading the sales history..." }));
      ShelfApi.getForecast(r.product_id).then(function (answer) { if (mine === requestId) drawHistory(answer); });
    }
    drawHistory(history);
    var chartCard = U.card({
      loc: "P2-01", title: "Recent weeks and next week", source: "GET /api/forecast",
      body: [el("p", { class: "headline", text: "Next week: about " + fmt(r.forecast_weekly) + " units, most likely " + fmt(r.forecast_p10) + " to " + fmt(r.forecast_p90) + "." }), chartBox]
    });
    chartCard.classList.add("pr-8");
    // Only values the API returned go to the gauge. /api/predict has no "needed before delivery" value, so that tick is left out (CR-007).
    var side = U.card({
      loc: "P2-02", title: "Stock against the rule", source: "POST /api/predict",
      body: [el("p", { class: "headline", text: "On hand " + fmt(r.on_hand) + " units against a reorder point of " + fmt(r.reorder_point) + "." }), P.binGauge({ onHand: r.on_hand, reorderPoint: r.reorder_point, risk: r.risk_level }), el("div", { class: "pr-chance" }, [P.chanceGrid(r.stockout_probability)])]
    });
    side.classList.add("pr-4");
    var road = U.card({
      loc: "P2-03", title: "Will stock last until the delivery?", source: "POST /api/predict",
      body: [el("p", { class: "headline", text: (cover ? "No demand is forecast, so stock lasts" : "Stock covers about " + fmt(r.days_of_cover, 1) + " days") + "; the delivery takes " + fmt(leadWeeks * 7) + " days." }), P.leadRoad({ daysCover: r.days_of_cover, leadDays: leadWeeks * 7 })]
    });
    road.classList.add("pr-12");
    return { result: result, detail: [chartCard, side, road, howCard(r)], words: describe(r.product_id) + ": " + sentence(r) };
  }

  function customResult(r, units, target) {
    var strip = U.statStrip([
      { label: "Forecast", value: r.forecast_weekly, unit: "units", decimals: 0, accent: true, icon: "pin", note: "For the week of " + Shelf.formatDate(target) },
      { label: "Low end (p10)", value: r.forecast_p10, unit: "units", note: "Only 1 week in 10 sells less" },
      { label: "High end (p90)", value: r.forecast_p90, unit: "units", note: "Only 1 week in 10 sells more" }
    ]);
    strip.classList.add("pr-strip");
    var features = r.features_used && r.features_used.length ? el("p", { class: "note", text: "Inputs used: " + r.features_used.join(", ") }) : null;
    var words = "Expect about " + fmt(r.forecast_weekly) + " units that week, most likely between " + fmt(r.forecast_p10) + " and " + fmt(r.forecast_p90) + ".";
    var result = U.card({
      loc: "P1-02", title: "Forecast for " + Shelf.formatDate(target), source: "POST /api/predict/custom",
      body: [
        el("p", { class: "headline", "data-test": "plain", text: words }),
        strip,
        cartonRow(r.forecast_weekly),
        U.callout({ kind: "caution", text: r.notes || "No notes.", summary: "What this forecast did not use", details: features }),
        el("p", { class: "note", text: "Stock advice (risk, days of cover, order quantity) needs a product with stock settings, so it is only shown in the \"Choose product\" tab." })
      ]
    });
    result.dataset.kind = "custom";
    var pts = units.map(function (u, i) { return { label: "Week " + (i + 1), value: u }; });
    var chartCard = U.card({
      loc: "P2-01", title: "The weeks you entered", source: "Your input",
      body: [el("p", { class: "headline", text: "You entered " + units.length + " weeks, from " + fmt(Math.min.apply(null, units)) + " to " + fmt(Math.max.apply(null, units)) + " units." }), forecastChart(pts, { label: shortDate(target), full: Shelf.formatDate(target), value: r.forecast_weekly, lo: r.forecast_p10, hi: r.forecast_p90 }, "The weeks you entered. Forecast " + fmt(r.forecast_weekly) + " units, likely range " + fmt(r.forecast_p10) + " to " + fmt(r.forecast_p90) + ".", "Week")]
    });
    chartCard.classList.add("pr-12");
    return { result: result, detail: [chartCard], words: words };
  }

  /* ---------- mode 1: choose a product ---------- */

  function buildProductPanel(products) {
    if (!products.length) return { form: U.state({ kind: "empty", title: "No products are available", text: "The product list is empty. You can still enter your own weekly sales." }) };
    var select = el("select", { id: "p-product", class: "select", name: "product", "data-test": "p-product" },
      [el("option", { value: "", text: "Choose a product..." })].concat(products.map(function (p) {
        return el("option", { value: p.product_id, text: p.product_id + " - " + p.description });
      })));
    var fProduct = field("p-product", "Product", select);
    var tag = el("div", { class: "pr-tag", "data-test": "p-code" });
    var fStock = stepper({ id: "p-stock", label: "Stock on hand (units, optional)", min: 0, max: 1e9, step: 10, placeholder: "Leave blank to use the saved value" });
    var fLead = stepper({ id: "p-lead", label: "Lead time", min: 1, max: 4, step: 1, value: "1", hint: "1 to 4 weeks" });
    var fService = stepper({ id: "p-service", label: "Service level", min: 0.8, max: 0.99, step: 0.01, decimals: 2, value: "0.95", hint: "0.80 to 0.99" });
    var button = U.button({ kind: "primary", text: "Predict", test: "predict" });
    button.type = "submit";
    var form = el("form", { id: "form-product", novalidate: true, class: "pr-form", "data-test": "form-product" }, [
      fProduct.wrap, tag, fStock.wrap, el("div", { class: "pr-two" }, [fLead.wrap, fService.wrap]), el("div", { class: "pr-bar" }, [button])
    ]);

    function validate() {
      var ok = true, body = {};
      if (!select.value) { setError(fProduct, "Choose a product"); ok = false; } else setError(fProduct, "");
      body.product_id = select.value;
      var stock = fStock.input.value.trim();
      if (stock === "") setError(fStock, "");
      else {
        var s = parseNonNegative(stock, "Stock on hand");
        if (s.error) { setError(fStock, s.error); ok = false; } else { setError(fStock, ""); body.on_hand = s.value; }
      }
      var lt = parseNonNegative(fLead.input.value, "Lead time");
      if (lt.error) { setError(fLead, lt.error); ok = false; }
      else if (lt.value !== Math.floor(lt.value) || lt.value < 1 || lt.value > 4) { setError(fLead, "Use a whole number from 1 to 4"); ok = false; }
      else { setError(fLead, ""); body.lead_time_weeks = lt.value; }
      var sl = parseNonNegative(fService.input.value, "Service level");
      if (sl.error) { setError(fService, sl.error); ok = false; }
      else if (sl.value < 0.8 || sl.value > 0.99) { setError(fService, "Use a value from 0.80 to 0.99"); ok = false; }
      else { setError(fService, ""); body.service_level = sl.value; }
      return ok ? body : null;
    }

    var ran = false;

    async function run() {
      var body = validate();
      if (!body) {
        var first = form.querySelector('[aria-invalid="true"]'); if (first) first.focus();
        clearResult();
        return;
      }
      var mine = ++requestId;
      hold(button);
      showLoading();
      var out = await Promise.all([ShelfApi.predict(body), ShelfApi.getForecast(body.product_id)]);
      if (mine !== requestId) return;
      hold(null);
      ran = true;
      if (!out[0].ok) return showError(out[0].error || "The forecast could not be made.", run);
      // Remembered for the Analysis page ("How to get an output"); lasts for this browser tab only.
      try { window.sessionStorage.setItem(LAST_KEY, JSON.stringify({ request: body, result: out[0].data, description: out[1].ok ? out[1].data.description : null, savedAt: new Date().toISOString() })); } catch (e) { /* storage blocked */ }
      var view = productResult(out[0].data, out[1], body.lead_time_weeks);
      showResult(view.result, view.detail, view.words);
    }

    function paintTag() { tag.replaceChildren(select.value ? U.code(select.value) : ""); }
    select.addEventListener("change", paintTag);
    form.addEventListener("submit", function (e) { e.preventDefault(); run(); });
    // Live feedback while typing, and a refresh when a choice changes after a first result.
    [fStock, fLead, fService].forEach(function (f) { f.input.addEventListener("input", function () { if (f.err.textContent) validate(); }); });
    [select, fStock.input, fLead.input, fService.input].forEach(function (c) {
      c.addEventListener("change", function () { if (ran) run(); });
    });

    return { form: form, select: select, run: run, paintTag: paintTag };
  }

  /* ---------- mode 2: enter your own sales ---------- */

  function buildCustomPanel() {
    var values = [];
    var prices = [];
    for (var i = 0; i < MIN_WEEKS; i++) { values.push(""); prices.push(""); }
    var grid = el("div", { class: "pr-weeks" });
    var weeksErr = el("p", { class: "ferr", id: "weeks-err", role: "alert", "data-test": "weeks-err" });
    var addBtn = U.button({ kind: "small", text: "Add week", test: "add-week" });
    var removeBtn = U.button({ kind: "small", text: "Remove week", test: "remove-week" });
    var count = el("span", { class: "note", "aria-live": "polite", "data-test": "week-count" });
    var fDate = field("c-date", "Forecast for the week of", el("input", { id: "c-date", class: "input", type: "date", value: DEFAULT_TARGET, "data-test": "c-date" }));
    var button = U.button({ kind: "primary", text: "Predict", test: "predict-custom" });
    button.type = "submit";
    var fields = [], priceFields = [], minis = [];

    function renderWeeks() {
      minis = values.map(function () { return el("i"); });
      fields = values.map(function (v, i) {
        return field("c-week-" + i, "Week " + (i + 1) + (i === 0 ? " (oldest)" : i === values.length - 1 ? " (latest)" : ""),
          el("input", { id: "c-week-" + i, class: "input", type: "text", inputmode: "decimal", autocomplete: "off", value: v, "data-i": i, "data-test": "c-week" }));
      });
      priceFields = prices.map(function (v, i) {
        return field("c-price-" + i, "Price in week " + (i + 1) + " (optional)",
          el("input", { id: "c-price-" + i, class: "input", type: "text", inputmode: "decimal", autocomplete: "off", value: v, "data-p": i, "data-test": "c-price" }));
      });
      grid.replaceChildren.apply(grid, fields.map(function (f, i) {
        return el("div", { class: "pr-week" }, [el("div", { class: "pr-mini", "aria-hidden": "true", "data-test": "mini" }, minis[i]), f.wrap, priceFields[i].wrap]);
      }));
      addBtn.disabled = values.length >= MAX_WEEKS;
      removeBtn.disabled = values.length <= MIN_WEEKS;
      count.textContent = values.length + " weeks (enter " + MIN_WEEKS + " to " + MAX_WEEKS + ")";
      paintMinis();
    }

    // Each bar shows its week against the largest week entered so far; a blank or invalid week shows no bar.
    function paintMinis() {
      var nums = fields.map(function (f) { var p = parseNonNegative(f.input.value, ""); return p.error ? 0 : p.value; });
      var top = Math.max.apply(null, nums.concat([0]));
      minis.forEach(function (m, i) { m.style.setProperty("--h", top > 0 ? (nums[i] / top * 100).toFixed(1) + "%" : "0%"); });
    }

    function syncValues() {
      fields.forEach(function (f, i) { values[i] = f.input.value; });
      priceFields.forEach(function (f, i) { prices[i] = f.input.value; });
    }

    // Returns {units, price, target} or null after showing errors next to the fields.
    function validate() {
      syncValues();
      var ok = true, units = [];
      if (values.length < MIN_WEEKS || values.length > MAX_WEEKS) { weeksErr.textContent = "Enter between " + MIN_WEEKS + " and " + MAX_WEEKS + " weeks"; ok = false; }
      else weeksErr.textContent = "";
      fields.forEach(function (f, i) {
        var p = parseNonNegative(values[i], "This week");
        if (p.error) { setError(f, p.error); ok = false; } else { setError(f, ""); units.push(p.value); }
      });
      // Prices are all or nothing: one per week, or none at all (then recent_prices is not sent).
      var filled = prices.filter(function (t) { return t.trim() !== ""; }).length;
      var priceList = [];
      priceFields.forEach(function (f, i) {
        if (filled === 0) { setError(f, ""); return; }
        var pr = parseNonNegative(prices[i], "Price");
        if (pr.error) { setError(f, filled < prices.length && prices[i].trim() === "" ? "Enter a price for every week, or clear all prices" : pr.error); ok = false; }
        else { setError(f, ""); priceList.push(pr.value); }
      });
      if (!isIsoDate(fDate.input.value)) { setError(fDate, "Enter a valid date"); ok = false; } else setError(fDate, "");
      return ok ? { units: units, prices: filled === 0 ? null : priceList, target: fDate.input.value } : null;
    }

    async function run() {
      var v = validate();
      if (!v) {
        var first = form.querySelector('[aria-invalid="true"]'); if (first) first.focus();
        clearResult();
        return;
      }
      var body = { recent_units: v.units, target_week: v.target };
      body.recent_prices = v.prices; // null unless the user entered a price for every week
      var mine = ++requestId;
      hold(button);
      showLoading();
      var r = await ShelfApi.predictCustom(body);
      if (mine !== requestId) return;
      hold(null);
      if (!r.ok) return showError(r.error || "The forecast could not be made.", run);
      var view = customResult(r.data, v.units, v.target);
      showResult(view.result, view.detail, view.words);
    }

    var form = el("form", { id: "form-custom", novalidate: true, class: "pr-form", "data-test": "form-custom" }, [
      el("p", { class: "note", text: "Enter units sold in each week, oldest first. At least " + MIN_WEEKS + " and at most " + MAX_WEEKS + " weeks. Prices are optional: fill in all weeks or leave them all blank." }),
      el("div", { role: "group", "aria-label": "Weekly units", "aria-describedby": "weeks-err" }, [grid, weeksErr]),
      el("div", { class: "pr-bar" }, [addBtn, removeBtn, count]),
      fDate.wrap,
      el("div", { class: "pr-bar" }, [button])
    ]);

    addBtn.addEventListener("click", function () {
      if (values.length >= MAX_WEEKS) return;
      syncValues(); values.push(""); prices.push(""); renderWeeks();
      fields[fields.length - 1].input.focus();
    });
    removeBtn.addEventListener("click", function () {
      if (values.length <= MIN_WEEKS) return;
      syncValues(); values.pop(); prices.pop(); renderWeeks();
      fields[fields.length - 1].input.focus();
    });
    form.addEventListener("submit", function (e) { e.preventDefault(); run(); });
    // Re-check a field as soon as it is edited, but only once it has shown an error. The mini bars follow every keystroke.
    form.addEventListener("input", function (e) {
      var t = e.target;
      if (t.dataset.i !== undefined) paintMinis();
      if (t === fDate.input || t.dataset.i !== undefined || t.dataset.p !== undefined) {
        var f = t === fDate.input ? fDate : t.dataset.i !== undefined ? fields[Number(t.dataset.i)] : priceFields[Number(t.dataset.p)];
        var anyErr = f && f.err.textContent;
        if (t.dataset.p !== undefined) anyErr = anyErr || priceFields.some(function (pf) { return pf.err.textContent; });
        if (anyErr) validate();
      }
    });
    fDate.input.addEventListener("change", function () { if (fDate.err.textContent) validate(); });

    renderWeeks();
    return { form: form };
  }

  /* ---------- what-if simulator ---------- */

  var LEVELS = [["HIGH", "n_high", "High", "tri"], ["MEDIUM", "n_medium", "Medium", "dia"], ["LOW", "n_low", "Low", "dot"]];

  function buildSimulator() {
    // service_level is shown as a percentage and sent as a fraction.
    var defs = [
      { key: "lead_time_weeks", label: "Lead time", min: 1, max: 4, step: 1, value: 2, unit: "weeks", ticks: [1, 2, 3, 4] },
      { key: "delay_weeks", label: "Delay shock (extra weeks)", min: 0, max: 2, step: 1, value: 0, unit: "weeks", ticks: [0, 1, 2] },
      { key: "service_level", label: "Service level", min: 80, max: 99, step: 1, value: 95, unit: "%", scale: 0.01, ticks: [80, 90, 99] },
      { key: "initial_stock_weeks", label: "Starting stock, in weeks of sales", min: 0.5, max: 8, step: 0.5, value: 3, unit: "weeks", ticks: [0.5, 4, 8] }
    ];
    var sliders = {}, dots = {}, simSeq = 0, basePromise = null;
    var output = el("div", { id: "sim-result", "data-test": "sim-result" }), status = statusLine("sim-status");

    function toParam(d, v) { return Math.round(Number(v) * (d.scale || 1) * 100) / 100; }
    function params() {
      var p = {};
      defs.forEach(function (d) { p[d.key] = toParam(d, sliders[d.key].input.value); });
      return p;
    }
    // The default settings are the Reset values; "Now" is always the API's answer for them, asked once and kept.
    var DEF = {};
    defs.forEach(function (d) { DEF[d.key] = toParam(d, d.value); });
    function riskBody(p, lead) { return { lead_time_weeks: lead, service_level: p.service_level, initial_stock_weeks: p.initial_stock_weeks }; }
    function baseline() {
      if (!basePromise) basePromise = ShelfApi.getRisk(riskBody(DEF, DEF.lead_time_weeks)).then(function (r) { if (!r.ok) basePromise = null; return r; });
      return basePromise;
    }
    function markChanged() {
      defs.forEach(function (d) { dots[d.key].hidden = Number(sliders[d.key].input.value) === d.value; });
    }

    function stackRow(name, s, total) {
      var segs = LEVELS.map(function (l) {
        var n = s[l[1]];
        return el("b", { class: "grow grow-x pr-seg " + l[0], style: "flex:" + n + " 1 0", hidden: n === 0, "data-test": "seg", dataset: { level: l[0] } }, n ? [Shelf.icon(l[3], "pr-shape"), el("span", { class: "pr-w", text: l[2] + " " }), U.num(n)] : null);
      });
      return el("div", { class: "pr-srow", "data-test": "srow" }, [
        el("span", { class: "pr-sname", text: name }),
        el("div", { class: "pr-stack", role: "img", "aria-label": name + ": " + LEVELS.map(function (l) { return U.num(s[l[1]]) + " " + l[2].toLowerCase(); }).join(", ") + " of " + U.num(total) + " products" }, segs)
      ]);
    }

    function changeList(base, sim) {
      return el("ul", { class: "pr-deltas", "data-test": "deltas" }, LEVELS.map(function (l) {
        var diff = sim[l[1]] - base[l[1]];
        return el("li", {}, [U.risk(l[0]), el("span", { text: " " + U.num(base[l[1]]) + " → " + U.num(sim[l[1]]) }),
          el("span", { class: "delta " + (diff === 0 ? "flat" : (l[0] === "LOW") === (diff > 0) ? "good" : "bad"), text: diff === 0 ? "no change" : (diff > 0 ? "+" : "−") + U.num(Math.abs(diff)) })]);
      }));
    }

    function chips(changed) {
      if (!changed.length) return el("p", { class: "note pr-none", "data-test": "no-change", text: "No product changes class under these assumptions." });
      return el("div", { class: "pr-chips", tabindex: "0", role: "group", "aria-label": "Products that changed class", "data-test": "chips" }, changed.map(function (c) {
        var from = c.from === undefined ? c.from_risk : c.from, to = c.to === undefined ? c.to_risk : c.to;
        return el("a", { class: "pr-chip", href: "predict.html?product=" + encodeURIComponent(c.product_id), "data-test": "chip", "aria-label": describe(c.product_id) + " changed from " + from + " to " + to + " risk" }, [
          el("b", { text: c.product_id }), el("span", { class: "pr-cname", text: productNames[c.product_id] || "" }), U.risk(from), " → ", U.risk(to)
        ]);
      }));
    }

    function fail(message) { output.removeAttribute("aria-busy"); output.replaceChildren(U.state({ kind: "error", text: message, action: run })); say(status, ""); }

    async function run() {
      var mine = ++simSeq, p = params();
      markChanged();
      output.setAttribute("aria-busy", "true");
      // Earlier figures stay while the next ones are on the way.
      if (!output.querySelector('[data-test="sim-headline"]')) output.replaceChildren(U.state({ kind: "loading", title: "Working out the what-if..." }));
      var base = await baseline();
      if (base.aborted) base = await baseline();
      if (mine !== simSeq) return;
      if (!base.ok) return fail(base.error || "The default settings could not be loaded.");
      // The risk rule takes the lead time plus any delay (SRS 6.2). /api/risk stops at 4 weeks; beyond that only the
      // counts are available, from /api/simulate.
      var eff = p.lead_time_weeks + p.delay_weeks, exact = eff <= 4;
      var atDefault = defs.every(function (d) { return Number(sliders[d.key].input.value) === d.value; });
      var cur = atDefault ? base : exact ? await ShelfApi.getRisk(riskBody(p, eff)) : await ShelfApi.simulate(p);
      if (cur.aborted || mine !== simSeq) return; // a newer slider move replaced this call
      if (!cur.ok) return fail(cur.error || "The simulation failed.");
      var was = {}, changed = null;
      if (exact) {
        base.data.items.forEach(function (i) { was[i.product_id] = i.risk_level; });
        changed = cur.data.items.filter(function (i) { return was[i.product_id] && was[i.product_id] !== i.risk_level; })
          .map(function (i) { return { product_id: i.product_id, from: was[i.product_id], to: i.risk_level }; });
      }
      var b = base.data.summary, w = cur.data.summary, total = b.n_high + b.n_medium + b.n_low;
      output.removeAttribute("aria-busy");
      if (!total) {
        output.replaceChildren(U.state({ kind: "empty", title: "No products to compare", text: "The risk check returned no products." }));
        return say(status, "No products to compare.");
      }
      var line = "What-if: " + fmt(w.n_high) + " of " + fmt(total) + " products at high risk, against " + fmt(b.n_high) + " now.";
      var moved = changed ? changed.length + (changed.length === 1 ? " product changed class" : " products changed class") : null;
      output.replaceChildren.apply(output, [
        el("p", { class: "headline", "data-test": "sim-headline", text: line }),
        el("div", { class: "draw" }, [stackRow("Now", b, total), stackRow("What-if", w, total)]),
        changeList(b, w),
        moved ? el("h4", { class: "pr-sub", "aria-level": 3, "data-test": "changed-count", text: moved }) : null,
        changed ? chips(changed) : el("p", { class: "note pr-none", "data-test": "no-list", text: "The list of products is not available when lead time plus delay is more than 4 weeks. The counts above still are." })
      ].filter(Boolean));
      say(status, moved ? line + " " + moved + "." : line);
    }

    var ctls = defs.map(function (d) {
      var s = U.slider({ id: "sim-" + d.key, label: d.label, min: d.min, max: d.max, step: d.step, value: d.value, unit: d.unit, ticks: d.ticks, onInput: run });
      s.input.addEventListener("change", run);
      var dot = el("span", { class: "pr-dot", hidden: true, role: "img", "aria-label": "Changed from the default", title: "Changed from the default", "data-test": "dot" });
      s.querySelector("label").after(dot);
      sliders[d.key] = s; dots[d.key] = dot;
      return s;
    });
    function reset() { defs.forEach(function (d) { sliders[d.key].set(d.value); }); run(); }
    function show(d) { return (d.unit === "%" ? d.value + "%" : d.value + " " + d.unit); }
    var caption = "Now = the default settings (lead time " + show(defs[0]) + ", no delay, service level " + show(defs[2]) + ", starting stock " + show(defs[3]) + "). What-if = your sliders.\nHome and the forecast form start at 1 week.";

    run();
    var resetBtn = U.button({ kind: "small", icon: "refresh", text: "Reset", test: "sim-reset", onClick: reset });
    var left = U.card({ loc: "P3-01", title: "What if?", source: false, actions: resetBtn, body: [el("p", { class: "note", text: "Move a slider to test an assumption across all products. A yellow dot marks a slider that is not at its default." }), el("div", { class: "pr-sliders" }, ctls)] });
    var right = U.card({ loc: "P3-02", title: "Now vs What-if", source: "POST /api/risk", body: [el("p", { class: "note pr-cap", "data-test": "sim-caption", text: caption }), output, status] });
    left.classList.add("pr-4"); right.classList.add("pr-8");
    return el("div", { class: "pr-grid pr-sim", "data-test": "sim" }, [left, right]);
  }

  /* ---------- start ---------- */

  async function start() {
    root.replaceChildren(U.state({ kind: "loading", title: "Loading products..." }));
    var res = await ShelfApi.getProducts();
    if (!res.ok) { root.replaceChildren(U.state({ kind: "error", text: res.error || "Products could not be loaded.", action: start })); return; }
    res.data.forEach(function (p) { productNames[p.product_id] = p.description; });

    var prod = buildProductPanel(res.data);
    var cust = buildCustomPanel();
    var panels = {
      product: el("div", { id: "panel-product", role: "group", "aria-labelledby": "mode-label", "data-test": "panel-product" }, prod.form),
      custom: el("div", { id: "panel-custom", role: "group", "aria-labelledby": "mode-label", hidden: true, "data-test": "panel-custom" }, cust.form)
    };
    var order = ["product", "custom"];
    var seg = U.segmented({
      label: "Forecast mode", value: "product",
      options: [{ value: "product", label: "Choose product" }, { value: "custom", label: "Enter your own sales" }],
      onChange: function (name) { selectTab(name); }
    });
    function selectTab(name) {
      seg.set(name);
      order.forEach(function (k) { panels[k].hidden = k !== name; });
      clearResult();
    }
    // Left and Right switch between the two modes, as in a tab list.
    seg.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      var cur = order.indexOf(seg.querySelector('[aria-pressed="true"]').dataset.value);
      var next = (cur + (e.key === "ArrowRight" ? 1 : order.length - 1)) % order.length;
      selectTab(order[next]);
      seg.children[next].focus();
      e.preventDefault();
    });

    var ticket = U.card({
      loc: "P1-01", title: "Forecast and order", source: false,
      body: [el("p", { class: "sr", id: "mode-label", text: "Forecast mode" }), seg, panels.product, panels.custom]
    });
    ticket.classList.add("pr-4");
    ticket.dataset.test = "ticket";

    resultBox.replaceChildren(waiting());
    root.replaceChildren(el("div", { class: "pr-grid" }, [ticket, resultBox, detailBox]), buildSimulator(), resultStatus);

    var wanted = new URLSearchParams(window.location.search).get("product");
    if (wanted) {
      if (Object.prototype.hasOwnProperty.call(productNames, wanted)) { prod.select.value = wanted; prod.paintTag(); prod.run(); }
      else showError("Product " + wanted + " was not found. Choose one from the list.");
    }
  }

  start();
})();
