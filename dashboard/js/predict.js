/* Predict page: forecast and stock advice for one product, or for the user's own weekly sales,
   plus a what-if simulator. All data comes from ShelfApi (js/api.js). */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber;
  var SVGNS = "http://www.w3.org/2000/svg";
  var DEFAULT_TARGET = "2011-12-05";
  var MIN_WEEKS = 8, MAX_WEEKS = 12;

  var ACTIONS = {
    ORDER_NOW: "Order now", ORDER_SOON: "Order soon", REVIEW_STOP: "Review to stop", HOLD: "Hold"
  };
  var RISK_WORDS = { HIGH: "High risk", MEDIUM: "Medium risk", LOW: "Low risk" };

  var root = document.getElementById("page-content");
  var productNames = {};   // product_id -> description
  var requestId = 0;       // newest request wins; older answers are dropped

  /* ---------- small helpers ---------- */

  function svg(tag, attrs, children) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    [].concat(children || []).forEach(function (c) { n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  function riskIcon(level) {
    var shape = level === "HIGH"
      ? svg("path", { d: "M6 1 L11.5 11 H0.5 Z" })
      : level === "MEDIUM" ? svg("path", { d: "M6 0.5 L11.5 6 L6 11.5 L0.5 6 Z" }) : svg("circle", { cx: 6, cy: 6, r: 5 });
    return svg("svg", { viewBox: "0 0 12 12", width: 12, height: 12, "aria-hidden": "true", class: "ico-inline" }, shape);
  }

  function riskBadge(level) {
    return el("span", { class: "badge " + level }, [riskIcon(level), " " + (RISK_WORDS[level] || level)]);
  }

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

  function field(id, label, input, hint) {
    var err = el("p", { class: "ferr", id: id + "-err", role: "alert" });
    var kids = [el("label", { for: id, text: label }), input];
    if (hint) kids.push(el("small", { class: "hint", id: id + "-hint", text: hint }));
    kids.push(err);
    return { wrap: el("div", { class: "fld" }, kids), input: input, err: err };
  }

  function setError(f, message) {
    f.err.textContent = message || "";
    if (message) f.input.setAttribute("aria-invalid", "true"); else f.input.removeAttribute("aria-invalid");
    var d = [f.input.id + "-err"]; if (document.getElementById(f.input.id + "-hint")) d.unshift(f.input.id + "-hint");
    f.input.setAttribute("aria-describedby", d.join(" "));
    f.wrap.classList.toggle("bad", !!message);
  }

  /* ---------- SVG chart: recent weeks, forecast point, p10 to p90 band ---------- */

  function buildChart(points, fc, label) {
    // points: [{label, value|null}] oldest first; fc: {label, value, p10, p90}
    var W = 560, H = 210, L = 44, R = 16, T = 14, B = 34;
    var vals = points.map(function (p) { return p.value; }).filter(function (v) { return v !== null; });
    var scale = Shelf.niceTicks(Math.max.apply(null, vals.concat([fc.p90, fc.value, 1])));
    var max = scale.top;
    var n = points.length + 1;
    function x(i) { return L + (n === 1 ? 0 : (W - L - R) * i / (n - 1)); }
    function y(v) { return T + (H - T - B) * (1 - v / max); }

    var s = svg("svg", { viewBox: "0 0 " + W + " " + H, class: "chart", role: "img",
      "aria-label": label + " Forecast " + fmt(fc.value) + " units, likely range " + fmt(fc.p10) + " to " + fmt(fc.p90) + "." });
    // axes
    scale.ticks.forEach(function (t) {
      s.appendChild(svg("line", { x1: L, x2: W - R, y1: y(t), y2: y(t), class: "grid" }));
      s.appendChild(svg("text", { x: L - 6, y: y(t) + 4, class: "tick", "text-anchor": "end" }, fmt(t)));
    });
    // band at the forecast week
    var fx = x(n - 1);
    s.appendChild(svg("rect", { x: fx - 9, y: y(fc.p90), width: 18, height: Math.max(1, y(fc.p10) - y(fc.p90)), class: "band" }));
    // history line, broken where a week has no value
    var d = "", pen = false;
    points.forEach(function (p, i) {
      if (p.value === null) { pen = false; return; }
      d += (pen ? "L" : "M") + x(i).toFixed(1) + " " + y(p.value).toFixed(1) + " ";
      pen = true;
    });
    s.appendChild(svg("path", { d: d, class: "hist" }));
    points.forEach(function (p, i) {
      if (p.value === null) return;
      s.appendChild(svg("circle", { cx: x(i), cy: y(p.value), r: 3, class: "dot" }, svg("title", {}, p.label + ": " + fmt(p.value) + " units")));
    });
    // dashed link from the last known week to the forecast
    for (var k = points.length - 1; k >= 0; k--) {
      if (points[k].value !== null) {
        s.appendChild(svg("line", { x1: x(k), y1: y(points[k].value), x2: fx, y2: y(fc.value), class: "link" }));
        break;
      }
    }
    s.appendChild(svg("circle", { cx: fx, cy: y(fc.value), r: 5.5, class: "fc" },
      svg("title", {}, "Forecast " + fc.label + ": " + fmt(fc.value) + " units (" + fmt(fc.p10) + " to " + fmt(fc.p90) + ")")));
    // x labels
    s.appendChild(svg("text", { x: x(0), y: H - 12, class: "tick", "text-anchor": "start" }, points[0].label));
    s.appendChild(svg("text", { x: fx, y: H - 12, class: "tick", "text-anchor": "end" }, "Forecast: " + fc.label));
    return el("figure", { class: "chartbox" }, [
      s,
      el("figcaption", { class: "legend" }, [
        el("span", {}, [el("i", { class: "sw sw-line" }), " Weekly units sold"]),
        el("span", {}, [el("i", { class: "sw sw-fc" }), " Forecast"]),
        el("span", {}, [el("i", { class: "sw sw-band" }), " Likely range (p10 to p90)"])
      ])
    ]);
  }

  /* ---------- result cards ---------- */

  function card(title, value, sub) {
    return el("div", { class: "rcard" }, [
      el("span", { class: "rlabel", text: title }),
      el("span", { class: "num rvalue", text: value }),
      sub ? el("span", { class: "rsub", text: sub }) : null
    ]);
  }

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

  function coverText(days) { return days >= 999 ? "No demand expected" : fmt(days, 1) + " days"; }

  function renderProductResult(r, history) {
    var cards = [
      card("Forecast, next week", fmt(r.forecast_weekly) + " units", "Likely " + fmt(r.forecast_p10) + " to " + fmt(r.forecast_p90) + " units"),
      card("Days of cover", days(r.days_of_cover), "On hand: " + fmt(r.on_hand) + " units (" + r.on_hand_source + ")"),
      card("Stockout probability", fmt(r.stockout_probability * 100, 1) + "%", "Before the next delivery arrives"),
      card("Recommended order", fmt(r.recommended_order_qty) + " units", "Reorder point: " + fmt(r.reorder_point) + " units"),
      card("Days to reorder", r.days_to_reorder >= 999 ? "Not needed" : fmt(r.days_to_reorder, 1), r.days_to_reorder >= 999 ? "Stock is well above the reorder point" : "Until stock reaches the reorder point"),
      card("Revenue at risk", "£" + fmt(r.revenue_at_risk), "Sales lost if stock runs out")
    ];
    function days(v) { return v >= 999 ? "999+" : fmt(v, 1); }

    var pts = (history || []).slice(-12).map(function (h) { return { label: Shelf.formatDate(h.week_start), value: h.units === undefined ? null : h.units }; });
    var chart = pts.length
      ? buildChart(pts, { label: Shelf.formatDate(r.week_start), value: r.forecast_weekly, p10: r.forecast_p10, p90: r.forecast_p90 },
        "Recent weekly sales for " + describe(r.product_id) + ".")
      : el("p", { class: "note", text: "The sales history for the chart could not be loaded." });

    return el("section", { class: "panel results", "aria-label": "Forecast result" }, [
      el("div", { class: "rhead" }, [
        el("h2", { text: describe(r.product_id) }),
        el("div", { class: "rbadges" }, [riskBadge(r.risk_level), el("span", { class: "badge action " + r.action, text: ACTIONS[r.action] || r.action })])
      ]),
      el("p", { class: "plain", text: sentence(r) }),
      el("div", { class: "rgrid" }, cards),
      chart
    ]);
  }

  function renderCustomResult(r, units, target) {
    var pts = units.map(function (u, i) { return { label: "Week " + (i + 1), value: u }; });
    return el("section", { class: "panel results", "aria-label": "Forecast result" }, [
      el("div", { class: "rhead" }, [el("h2", { text: "Forecast for " + Shelf.formatDate(target) })]),
      el("p", { class: "plain", text: "Expect about " + fmt(r.forecast_weekly) + " units that week, most likely between " + fmt(r.forecast_p10) + " and " + fmt(r.forecast_p90) + "." }),
      el("div", { class: "rgrid" }, [
        card("Forecast", fmt(r.forecast_weekly) + " units", "Likely " + fmt(r.forecast_p10) + " to " + fmt(r.forecast_p90) + " units"),
        card("Low end (p10)", fmt(r.forecast_p10) + " units", "Only 1 week in 10 sells less"),
        card("High end (p90)", fmt(r.forecast_p90) + " units", "Only 1 week in 10 sells more")
      ]),
      buildChart(pts, { label: Shelf.formatDate(target), value: r.forecast_weekly, p10: r.forecast_p10, p90: r.forecast_p90 }, "The weeks you entered."),
      el("div", { class: "notes" }, [
        el("h3", { text: "What this forecast did not use" }),
        el("p", { text: r.notes || "No notes." }),
        r.features_used && r.features_used.length ? el("p", { class: "note", text: "Inputs used: " + r.features_used.join(", ") }) : null
      ]),
      el("p", { class: "note", text: "Stock advice (risk, days of cover, order quantity) needs a product with stock settings, so it is only shown in the \"Choose a product\" tab." })
    ]);
  }

  /* ---------- page skeleton and tabs ---------- */

  var resultBox = el("div", { id: "result", "aria-live": "polite" });

  function showResult(node) { resultBox.replaceChildren(node); }

  function showError(message, retry) { showResult(Shelf.renderState({ error: message }, retry)); }

  var tabs = {}, panels = {};

  function selectTab(name, focus) {
    Object.keys(tabs).forEach(function (k) {
      var on = k === name;
      tabs[k].setAttribute("aria-selected", on ? "true" : "false");
      tabs[k].tabIndex = on ? 0 : -1;
      panels[k].hidden = !on;
    });
    resultBox.replaceChildren();
    if (focus) tabs[name].focus();
  }

  function buildTabs() {
    var list = el("div", { class: "tabs", role: "tablist", "aria-label": "Forecast mode" });
    [["product", "Choose a product"], ["custom", "Enter your own sales"]].forEach(function (t) {
      var b = el("button", { type: "button", role: "tab", id: "tab-" + t[0], "aria-controls": "panel-" + t[0], class: "tab", text: t[1],
        on: { click: function () { selectTab(t[0]); } } });
      tabs[t[0]] = b; list.appendChild(b);
    });
    list.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      var names = Object.keys(tabs), cur = names.indexOf(document.activeElement && document.activeElement.id.replace("tab-", ""));
      if (cur < 0) return;
      selectTab(names[(cur + (e.key === "ArrowRight" ? 1 : names.length - 1)) % names.length], true);
      e.preventDefault();
    });
    return list;
  }

  /* ---------- mode 1: choose a product ---------- */

  function buildProductPanel(products) {
    var select = el("select", { id: "p-product", name: "product" },
      [el("option", { value: "", text: "Choose a product..." })].concat(products.map(function (p) {
        return el("option", { value: p.product_id, text: p.product_id + " - " + p.description });
      })));
    var fProduct = field("p-product", "Product", select);
    var fStock = field("p-stock", "Stock on hand (units, optional)", el("input", { id: "p-stock", type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "Leave blank to use the saved value" }));
    var fLead = field("p-lead", "Lead time", el("select", { id: "p-lead" }, [1, 2, 3, 4].map(function (n) {
      return el("option", { value: n, text: n + (n === 1 ? " week" : " weeks"), selected: n === 1 });
    })));
    var fService = field("p-service", "Service level (0.80 to 0.99)", el("input", { id: "p-service", type: "text", inputmode: "decimal", value: "0.95", autocomplete: "off" }));
    var button = el("button", { type: "submit", class: "btn btn-primary", text: "Predict" });
    var form = el("form", { id: "form-product", novalidate: true, class: "form" }, [
      el("div", { class: "fgrid" }, [fProduct.wrap, fStock.wrap, fLead.wrap, fService.wrap]),
      el("div", { class: "fbar" }, [button])
    ]);

    function validate() {
      var ok = true, body = { lead_time_weeks: Number(fLead.input.value) };
      if (!select.value) { setError(fProduct, "Choose a product"); ok = false; } else setError(fProduct, "");
      body.product_id = select.value;
      var stock = fStock.input.value.trim();
      if (stock === "") setError(fStock, "");
      else {
        var s = parseNonNegative(stock, "Stock on hand");
        if (s.error) { setError(fStock, s.error); ok = false; } else { setError(fStock, ""); body.on_hand = s.value; }
      }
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
        resultBox.replaceChildren();
        return;
      }
      var mine = ++requestId;
      button.disabled = true;
      showResult(Shelf.renderState({ loading: "Working out the forecast..." }));
      var out = await Promise.all([ShelfApi.predict(body), ShelfApi.getForecast(body.product_id)]);
      if (mine !== requestId) return;
      button.disabled = false;
      ran = true;
      if (!out[0].ok) return showError(out[0].error || "The forecast could not be made.", run);
      // Remembered for the Analysis page ("How to get an output"); lasts for this browser tab only.
      try { window.sessionStorage.setItem("shelfwatch-last-prediction", JSON.stringify({ request: body, result: out[0].data, description: out[1].ok ? out[1].data.description : null, savedAt: new Date().toISOString() })); } catch (e) { /* storage blocked */ }
      showResult(renderProductResult(out[0].data, out[1].ok ? out[1].data.history : null));
    }

    form.addEventListener("submit", function (e) { e.preventDefault(); run(); });
    // Live feedback while typing, and a refresh when a choice changes after a first result.
    [fStock, fService].forEach(function (f) { f.input.addEventListener("input", function () { if (f.err.textContent) validate(); }); });
    [select, fLead.input, fStock.input, fService.input].forEach(function (c) {
      c.addEventListener("change", function () { if (ran) run(); });
    });

    return { form: form, select: select, run: run };
  }

  /* ---------- mode 2: enter your own sales ---------- */

  function buildCustomPanel() {
    var values = [];
    var prices = [];
    for (var i = 0; i < MIN_WEEKS; i++) { values.push(""); prices.push(""); }
    var grid = el("div", { class: "weeks" });
    var weeksErr = el("p", { class: "ferr", id: "weeks-err", role: "alert" });
    var addBtn = el("button", { type: "button", class: "btn", text: "Add week" });
    var removeBtn = el("button", { type: "button", class: "btn", text: "Remove week" });
    var count = el("span", { class: "note", "aria-live": "polite" });
    var fDate = field("c-date", "Forecast for the week of", el("input", { id: "c-date", type: "date", value: DEFAULT_TARGET }));
    var button = el("button", { type: "submit", class: "btn btn-primary", text: "Predict" });
    var fields = [], priceFields = [];

    function renderWeeks() {
      fields = values.map(function (v, i) {
        var f = field("c-week-" + i, "Week " + (i + 1) + (i === 0 ? " (oldest)" : i === values.length - 1 ? " (latest)" : ""),
          el("input", { id: "c-week-" + i, type: "text", inputmode: "decimal", autocomplete: "off", value: v, "data-i": i }));
        return f;
      });
      priceFields = prices.map(function (v, i) {
        return field("c-price-" + i, "Price in week " + (i + 1) + " (optional)",
          el("input", { id: "c-price-" + i, type: "text", inputmode: "decimal", autocomplete: "off", value: v, "data-p": i }));
      });
      grid.replaceChildren.apply(grid, fields.map(function (f, i) {
        return el("div", { class: "week" }, [f.wrap, priceFields[i].wrap]);
      }));
      addBtn.disabled = values.length >= MAX_WEEKS;
      removeBtn.disabled = values.length <= MIN_WEEKS;
      count.textContent = values.length + " weeks (enter " + MIN_WEEKS + " to " + MAX_WEEKS + ")";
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
        resultBox.replaceChildren();
        return;
      }
      var body = { recent_units: v.units, target_week: v.target };
      body.recent_prices = v.prices; // null unless the user entered a price for every week
      var mine = ++requestId;
      button.disabled = true;
      showResult(Shelf.renderState({ loading: "Working out the forecast..." }));
      var r = await ShelfApi.predictCustom(body);
      if (mine !== requestId) return;
      button.disabled = false;
      if (!r.ok) return showError(r.error || "The forecast could not be made.", run);
      showResult(renderCustomResult(r.data, v.units, v.target));
    }

    var form = el("form", { id: "form-custom", novalidate: true, class: "form" }, [
      el("p", { class: "note", text: "Enter units sold in each week, oldest first. At least " + MIN_WEEKS + " and at most " + MAX_WEEKS + " weeks. Prices are optional: fill in all weeks or leave them all blank." }),
      el("div", { class: "fgrp", role: "group", "aria-describedby": "weeks-err" }, [grid, weeksErr]),
      el("div", { class: "fbar" }, [addBtn, removeBtn, count]),
      el("div", { class: "fgrid" }, [fDate.wrap]),
      el("div", { class: "fbar" }, [button])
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
    // Re-check a field as soon as it is edited, but only once it has shown an error.
    form.addEventListener("input", function (e) {
      var t = e.target;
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

  function buildSimulator() {
    var defs = [
      { key: "lead_time_weeks", label: "Lead time (weeks)", min: 1, max: 4, step: 1, value: 2, show: function (v) { return v + (v === 1 ? " week" : " weeks"); } },
      { key: "delay_weeks", label: "Delay shock (extra weeks)", min: 0, max: 2, step: 1, value: 0, show: function (v) { return v === 0 ? "No delay" : "+" + v + (v === 1 ? " week" : " weeks"); } },
      { key: "service_level", label: "Service level", min: 0.8, max: 0.99, step: 0.01, value: 0.95, show: function (v) { return Math.round(v * 100) + "%"; } },
      { key: "initial_stock_weeks", label: "Starting stock, in weeks of sales", min: 0.5, max: 8, step: 0.5, value: 3, show: function (v) { return fmt(v, 1) + " weeks"; } }
    ];
    var inputs = {};
    var ctls = defs.map(function (d) {
      var out = el("output", { id: "sim-" + d.key + "-out", text: d.show(d.value) });
      var inp = el("input", { type: "range", id: "sim-" + d.key, min: d.min, max: d.max, step: d.step, value: d.value, "aria-describedby": "sim-" + d.key + "-out" });
      inputs[d.key] = { def: d, input: inp, out: out };
      return el("div", { class: "ctl" }, [el("label", { for: "sim-" + d.key, text: d.label }), out, inp]);
    });
    var output = el("div", { id: "sim-result", "aria-live": "polite" });

    function params() {
      var p = {};
      defs.forEach(function (d) { p[d.key] = Number(inputs[d.key].input.value); });
      return p;
    }

    function counts(base, sim) {
      function tile(level, b, s) {
        var diff = s - b;
        return el("div", { class: "simtile " + level }, [
          riskBadge(level),
          el("span", { class: "num", text: fmt(s) }),
          el("span", { class: "rsub", text: "Now: " + fmt(b) + (diff === 0 ? ", no change" : ", " + (diff > 0 ? "+" : "") + fmt(diff)) })
        ]);
      }
      return el("div", { class: "simtiles" }, [
        tile("HIGH", base.n_high, sim.n_high), tile("MEDIUM", base.n_medium, sim.n_medium), tile("LOW", base.n_low, sim.n_low)
      ]);
    }

    function changedList(changed) {
      if (!changed.length) return el("p", { class: "note", text: "No product changes class under these assumptions." });
      var rows = changed.map(function (c) {
        return el("tr", {}, [
          el("td", {}, el("a", { href: "predict.html?product=" + encodeURIComponent(c.product_id), text: describe(c.product_id) })),
          el("td", {}, [riskBadge(c.from === undefined ? c.from_risk : c.from), " → ", riskBadge(c.to === undefined ? c.to_risk : c.to)])
        ]);
      });
      return el("div", { class: "scroll" }, el("table", {}, [
        el("caption", { class: "sr-only", text: "Products whose risk class changed" }),
        el("thead", {}, el("tr", {}, [el("th", { scope: "col", text: "Product" }), el("th", { scope: "col", text: "Class change" })])),
        el("tbody", {}, rows)
      ]));
    }

    async function run() {
      var p = params();
      output.setAttribute("aria-busy", "true");
      var r = await ShelfApi.simulate(p);
      if (r.aborted) return; // a newer slider move replaced this call
      output.removeAttribute("aria-busy");
      if (!r.ok) { output.replaceChildren(Shelf.renderState({ error: r.error || "The simulation failed." }, run)); return; }
      var d = r.data;
      output.replaceChildren(
        counts(d.baseline_summary, d.summary),
        el("h3", { class: "sim-sub", text: d.changed.length + (d.changed.length === 1 ? " product changed class" : " products changed class") }),
        changedList(d.changed)
      );
    }

    defs.forEach(function (d) {
      var i = inputs[d.key];
      i.input.addEventListener("input", function () { i.out.textContent = d.show(Number(i.input.value)); run(); });
      i.input.addEventListener("change", run);
    });

    run();
    return el("section", { class: "panel", "aria-labelledby": "sim-title" }, [
      el("h2", { id: "sim-title", text: "What if?" }),
      el("p", { class: "note", text: "Move a slider to test an assumption across all products. \"Now\" is the same settings with no delay." }),
      el("div", { class: "simctls" }, ctls),
      output
    ]);
  }

  /* ---------- start ---------- */

  async function start() {
    root.replaceChildren(Shelf.renderState({ loading: "Loading products..." }));
    var res = await ShelfApi.getProducts();
    if (!res.ok) { root.replaceChildren(Shelf.renderState({ error: res.error || "Products could not be loaded." }, start)); return; }
    res.data.forEach(function (p) { productNames[p.product_id] = p.description; });

    var prod = buildProductPanel(res.data);
    var cust = buildCustomPanel();
    panels.product = el("div", { id: "panel-product", role: "tabpanel", "aria-labelledby": "tab-product" }, prod.form);
    panels.custom = el("div", { id: "panel-custom", role: "tabpanel", "aria-labelledby": "tab-custom", hidden: true }, cust.form);

    root.replaceChildren(
      el("div", { class: "panel" }, [buildTabs(), panels.product, panels.custom]),
      resultBox,
      buildSimulator()
    );
    selectTab("product");

    var wanted = new URLSearchParams(window.location.search).get("product");
    if (wanted) {
      if (Object.prototype.hasOwnProperty.call(productNames, wanted)) { prod.select.value = wanted; prod.run(); }
      else showError("Product " + wanted + " was not found. Choose one from the list.");
    }
  }

  start();
})();
