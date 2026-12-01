/* Shelfwatch API client. The ONLY module that talks to the API (FR-U-1).
   Every function resolves to {ok, data, error, status} and never throws.
   apiBase: "mock" reads dashboard/mock/*.json, "" is same origin, or a full URL.
   Exposed as window.ShelfApi. */
(function () {
  "use strict";

  var cfg = window.SHELFWATCH || { apiBase: "", apiKey: "" };
  var IS_MOCK = cfg.apiBase === "mock";
  // "" means same origin (paths like /api/products); a full address loses any trailing slash.
  var BASE = IS_MOCK ? "" : String(cfg.apiBase || "").replace(/\/+$/, "");
  var DEBOUNCE_MS = 150;

  // Folder of the mock files, resolved from this script's own address so any page depth works.
  var MOCK_ROOT = (function () {
    var s = document.currentScript && document.currentScript.src;
    return s ? new URL("../mock/", s).href : "mock/";
  })();

  /* ---------- result and error mapping ---------- */

  function done(ok, data, error, status) { return { ok: ok, data: data, error: error, status: status || 0 }; }

  function messageFor(status, detail) {
    if (status === 401) return "Missing or wrong API key";
    if (status === 409) return detail || "That change conflicts with the current data";
    if (status === 422) return "Those values are out of range";
    if (status === 429) return "Too many requests, wait a moment";
    if (status === 404) return detail || "Not found";
    if (status === 503 && detail) return detail; // the server answered and says what is missing (CR-012)
    if (status >= 500 || status === 0) return "The server is not reachable";
    return detail || "The server did not accept that request";
  }

  function detailOf(body) {
    if (body && typeof body.detail === "string") return body.detail;
    return "";
  }

  // A refused request: the usual message, and the server's own words in detail for a page that wants to say why.
  function refused(status, detail) { return Object.assign(done(false, null, messageFor(status, detail), status), { detail: detail }); }

  /* ---------- real server ---------- */

  function queryString(q) {
    var parts = [];
    Object.keys(q || {}).forEach(function (k) {
      if (q[k] !== undefined && q[k] !== null && q[k] !== "") {
        parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(q[k]));
      }
    });
    return parts.length ? "?" + parts.join("&") : "";
  }

  async function network(method, path, opts) {
    var headers = { Accept: "application/json", "ngrok-skip-browser-warning": "true" };
    var init = { method: method, headers: headers, signal: opts.signal };
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    if (opts.write) headers["X-API-Key"] = cfg.apiKey || "";
    try {
      var res = await fetch(BASE + path + queryString(opts.query), init);
      var body = null;
      if (res.status !== 204) {
        try { body = await res.json(); } catch (e) { body = null; }
      }
      if (!res.ok) return refused(res.status, detailOf(body));
      return done(true, body, null, res.status);
    } catch (err) {
      if (err && err.name === "AbortError") return { ok: false, data: null, error: null, status: 0, aborted: true };
      return done(false, null, messageFor(0), 0);
    }
  }

  /* ---------- mock adapter (only used when apiBase is "mock") ---------- */

  var fixtureCache = {};
  var mockState = null; // inventory, orders, plans and the prediction log, changed in memory by mock calls

  async function fixture(name, signal) {
    if (!fixtureCache[name]) {
      var res = await fetch(MOCK_ROOT + name + ".json", { signal: signal });
      if (!res.ok) throw Object.assign(new Error("missing fixture " + name), { status: res.status });
      fixtureCache[name] = await res.json();
    }
    return JSON.parse(JSON.stringify(fixtureCache[name])); // copy, so callers cannot change the cache
  }

  async function state(signal) {
    if (!mockState) {
      mockState = { inventory: await fixture("inventory", signal), orders: await fixture("orders", signal), plans: [], predictions: [] };
    }
    return mockState;
  }

  // Standard normal functions for mockRisk (Acklam inverse CDF; erf approximation for the CDF).
  function normPpf(p) {
    var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    var b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    var c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    var d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    var lo = 0.02425, q, r;
    if (p < lo) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - lo) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  function normCdf(x) {
    var t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x / 2);
    return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
  }
  function r2(v) { return Math.round(v * 100) / 100; }

  // SRS 6.2 risk rule applied to the C4 fixture. MOCK MODE ONLY: never called when apiBase is not "mock".
  function mockRisk(rows, params, overrides, openOrders) {
    var L0 = params.lead_time_weeks, sl0 = params.service_level, isw = params.initial_stock_weeks;
    return rows.map(function (f) {
      var ov = overrides[f.product_id] || {};
      var L = ov.lead_time_weeks != null ? ov.lead_time_weeks : L0;
      var sl = ov.service_level != null ? ov.service_level : sl0;
      var fw = f.forecast_weekly, sigma = f.sigma_error;
      var simulated = ov.on_hand == null;
      var onHand = simulated ? isw * f.avg_weekly_units_train * f.stock_noise : ov.on_hand;
      var flt = fw * L, z = normPpf(sl), ss = z * sigma * Math.sqrt(L), rop = flt + ss;
      var perDay = fw / 7;
      var cover = fw <= 0 ? 999 : onHand / perDay;
      var level = onHand < flt ? "HIGH" : onHand < rop ? "MEDIUM" : "LOW";
      var onOrder = openOrders[f.product_id] || 0;
      var upTo = fw * (L + 1) + z * sigma * Math.sqrt(L + 1);
      var qty = Math.max(0, Math.ceil(upTo - (onHand + onOrder)));
      var dtr = fw <= 0 ? (onHand >= rop ? 999 : 0) : Math.max(0, (onHand - rop) / perDay);
      var denom = sigma * Math.sqrt(L);
      var prob = denom === 0 ? (onHand < flt ? 1 : 0) : 1 - normCdf((onHand - flt) / denom);
      var action;
      if (f.lifecycle_stage === "inactive") { action = "REVIEW_STOP"; qty = 0; }
      else if (level === "HIGH" || (dtr === 0 && qty > 0)) action = "ORDER_NOW";
      else if (dtr <= 7 && qty > 0) action = "ORDER_SOON";
      else action = "HOLD";
      return {
        product_id: f.product_id, description: f.description,
        forecast_weekly: f.forecast_weekly, forecast_p10: f.forecast_p10, forecast_p90: f.forecast_p90,
        forecast_lead_time: r2(flt), on_hand: r2(onHand), on_hand_source: simulated ? "simulated" : "db",
        safety_stock: r2(ss), reorder_point: r2(rop), days_of_cover: r2(cover),
        stockout_probability: Math.round(prob * 10000) / 10000, on_order: onOrder,
        recommended_order_qty: qty, days_to_reorder: r2(dtr),
        revenue_at_risk: r2(Math.max(0, flt - onHand) * f.last_avg_price),
        risk_level: level, action: action
      };
    });
  }

  function summarize(items) {
    var n = items.length, c = function (k, v) { return items.filter(function (i) { return i[k] === v; }).length; };
    var cover = items.map(function (i) { return i.days_of_cover; }).filter(function (v) { return v < 999; });
    return {
      n_high: c("risk_level", "HIGH"), n_medium: c("risk_level", "MEDIUM"), n_low: c("risk_level", "LOW"),
      n_order_now: c("action", "ORDER_NOW"), n_order_soon: c("action", "ORDER_SOON"),
      n_review_stop: c("action", "REVIEW_STOP"), n_hold: c("action", "HOLD"),
      share_at_risk: n ? Math.round((c("risk_level", "HIGH") + c("risk_level", "MEDIUM")) / n * 10000) / 10000 : 0,
      avg_days_of_cover: cover.length ? r2(cover.reduce(function (a, b) { return a + b; }, 0) / cover.length) : 0,
      total_revenue_at_risk: r2(items.reduce(function (a, i) { return a + i.revenue_at_risk; }, 0))
    };
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function fail(status, detail) { return { status: status, detail: detail }; }

  async function mockInputs(signal) {
    var st = await state(signal);
    var overrides = {}, open = {};
    st.inventory.forEach(function (r) { overrides[r.product_id] = r; });
    st.orders.forEach(function (o) {
      if (o.status === "Pending" || o.status === "Approved") open[o.product_id] = (open[o.product_id] || 0) + o.quantity;
    });
    return { rows: await fixture("next-week-forecast", signal), overrides: overrides, open: open };
  }

  function inRange(v, lo, hi) { return typeof v === "number" && v >= lo && v <= hi; }

  function riskParams(b) {
    var p = {
      lead_time_weeks: b.lead_time_weeks == null ? 1 : b.lead_time_weeks,
      service_level: b.service_level == null ? 0.95 : b.service_level,
      initial_stock_weeks: b.initial_stock_weeks == null ? 3 : b.initial_stock_weeks
    };
    var ok = Number.isInteger(p.lead_time_weeks) && inRange(p.lead_time_weeks, 1, 4) &&
      inRange(p.service_level, 0.8, 0.99) && inRange(p.initial_stock_weeks, 0.5, 8);
    return ok ? p : null;
  }

  function nextId(list) { return list.reduce(function (m, r) { return Math.max(m, r.id); }, 0) + 1; }
  function now() { return new Date().toISOString().slice(0, 19); }

  // Explain a forecast from the C-forecast fixture. MOCK ONLY: never called when apiBase is not "mock".
  // The contributions are a fixed split of (model output - base value), so the SHAP identity holds exactly.
  var GROUP_OVERRIDES = { is_christmas_week: "g2" };   // mirrors api/explain_service.py _group_of: calendar facts live in g2
  async function mockExplain(pid, targetWeek, signal) {
    var f;
    try { f = await fixture("forecast/" + pid, signal); }
    catch (e) { if (e.name === "AbortError") throw e; return fail(404, "Product not found"); }
    var units = {}, closed = {};
    f.history.forEach(function (h) { if (h.units !== null) units[h.week_start] = h.units; });
    f.closed_weeks.forEach(function (w) { closed[w] = true; });
    var pred = {};
    f.test_predictions.forEach(function (t) { units[t.week_start] = t.actual; pred[t.week_start] = t.predicted; });
    var next = f.next_week_forecast, target = targetWeek || next.week_start;
    var day = new Date(target + "T00:00:00Z");
    if (isNaN(day.getTime()) || day.getUTCDay() !== 1) return fail(422, "target_week must be a Monday (week_start).");
    if (target > next.week_start) return fail(422, "target_week is beyond the next forecast week " + next.week_start + ".");
    if (target !== next.week_start && pred[target] === undefined) return fail(422, "No prediction stored for that week.");
    var hist = [], vals = [];
    for (var i = 12; i >= 1; i--) {
      var w = new Date(day.getTime() - i * 7 * 86400000).toISOString().slice(0, 10);
      var u = closed[w] || units[w] === undefined ? null : units[w];
      hist.push({ week_start: w, units: u });
      if (u !== null) vals.push(u);
    }
    var out = target === next.week_start ? next.forecast_weekly : pred[target];
    var mean = vals.length ? vals.reduce(function (a, b) { return a + b; }, 0) / vals.length : 0;
    var base = r2(mean * 0.8), diff = out - base;
    var tail = function (n) { var t = vals.slice(-n); return t.length ? r2(t.reduce(function (a, b) { return a + b; }, 0) / t.length) : null; };
    var xmas = target.slice(5) >= "12-19";
    var sd = function (a) { if (a.length < 2) return null; var m = a.reduce(function (x, y) { return x + y; }, 0) / a.length; return r2(Math.sqrt(a.reduce(function (x, y) { return x + (y - m) * (y - m); }, 0) / a.length)); };
    var lag = function (k) { return vals.length >= k ? vals[vals.length - k] : null; };
    var spec = [   // the served feature list (models/feature_list.json); values that need other tables are null in mock mode
      ["lag_1", "base", lag(1), 0.3], ["lag_2", "base", lag(2), 0.08], ["lag_3", "base", lag(3), -0.04], ["lag_4", "base", lag(4), 0.05],
      ["roll_mean_4", "base", tail(4), 0.25], ["roll_std_4", "base", sd(vals.slice(-4)), -0.03], ["roll_mean_8", "base", tail(8), 0.1],
      ["roll_std_8", "base", sd(vals.slice(-8)), -0.02], ["prev_avg_price", "base", null, 0.01], ["prev_orders", "base", null, 0.02],
      ["prev_customers", "base", null, 0.02], ["prod_past_mean", "base", r2(mean), 0.12], ["prod_past_std", "base", sd(vals), -0.05],
      ["yoy_mean_5w", "g3", 0, 0.03], ["yoy_seasonal_index", "g3", 0, 0.02], ["yoy_available", "g3", 0, 0.0]
    ];
    var used = 0, features = spec.map(function (r, k) {
      var c = k === spec.length - 1 ? diff - used : diff * r[3];
      used += c;
      return { name: r[0], group: GROUP_OVERRIDES[r[0]] || r[1], value: r[2], contribution: Math.round(c * 10000) / 10000 };
    });
    var sumC = features.reduce(function (a, x) { return a + x.contribution; }, 0);
    return { status: 200, data: {
      product_id: pid, target_week: target, model_name: "ensemble", history_used: hist, features: features,
      base_value: base, model_output: r2(base + sumC), prediction: Math.max(r2(base + sumC), 0),
      calendar: { week_start: target, uk_bank_holiday_count: 0, trading_days_expected: 5, is_christmas_week: xmas },
      prior_year: [],
      interval: target === next.week_start ? { p10: next.forecast_p10, p90: next.forecast_p90 } : { p10: null, p90: null },
      scaling: null, caption: "Mock mode: contributions are a fixed split of the gap between the base value and the model output.",
      source: "MySQL tables: products, weekly_demand, closed_weeks, calendar_weekly, prior_year_weekly, next_week_forecast"
    } };
  }

  /* Weekly plans, as api/crud_plans.py keeps them: a Draft holds proposed lines; approving it creates one Approved order
     per line, carrying the plan's plan_id. MOCK MODE ONLY. */

  // A plan as the API returns it. An Approved plan lists its orders that still exist; any other lists its proposed lines.
  function planView(st, p) {
    var names = {}, made = p.status === "Approved";
    p.lines.forEach(function (l) { names[l.product_id] = l.description; });
    var rows = made ? p.made.filter(function (o) { return st.orders.indexOf(o) >= 0; }) : p.lines;
    return {
      id: p.id, week_start: p.week_start, status: p.status, note: null, created_at: p.created_at, approved_at: p.approved_at,
      orders: rows.map(function (r) {
        return { id: made ? r.id : null, product_id: r.product_id, description: names[r.product_id], quantity: r.quantity, status: made ? r.status : p.status };
      })
    };
  }

  async function mockGenerate(signal) {
    var inp = await mockInputs(signal), st = await state(signal), week = inp.rows[0].week_start;
    var draft = st.plans.find(function (p) { return p.week_start === week && p.status === "Draft"; });
    if (draft) return fail(409, "A Draft plan (#" + draft.id + ") already exists for week " + week + ".");
    var lines = mockRisk(inp.rows, riskParams({}), inp.overrides, inp.open).filter(function (i) {
      return (i.action === "ORDER_NOW" || i.action === "ORDER_SOON") && i.recommended_order_qty > 0;
    }).map(function (i) { return { product_id: i.product_id, description: i.description, quantity: i.recommended_order_qty }; });
    var plan = { id: nextId(st.plans), week_start: week, status: "Draft", created_at: now(), approved_at: null, lines: lines, made: [] };
    st.plans.push(plan);
    return { status: 201, data: planView(st, plan) };
  }

  async function mockPatchPlan(id, body, signal) {
    var st = await state(signal), to = body && body.status;
    if (to !== "Approved" && to !== "Cancelled") return fail(422, "Out of range");
    var plan = st.plans.find(function (p) { return p.id === id; });
    if (!plan) return fail(404, "Plan #" + id + " not found.");
    if (plan.status !== "Draft") return fail(409, "Invalid plan status transition from '" + plan.status + "' to '" + to + "'. Only a Draft plan can become Approved or Cancelled.");
    if (to === "Approved") {
      plan.lines.forEach(function (l) {
        var t = now(), order = { id: nextId(st.orders), plan_id: plan.id, product_id: l.product_id, quantity: l.quantity, supplier_note: null, status: "Approved", created_at: t, updated_at: t };
        st.orders.push(order);
        plan.made.push(order);
      });
      plan.approved_at = now();
    }
    plan.status = to;
    return { status: 200, data: planView(st, plan) };
  }

  /* Prediction log and invoice lines, in the shapes of api/main.py and api/crud_analysis.py. MOCK MODE ONLY. */

  async function mockLog(endpoint, body, outputs, signal) {
    var st = await state(signal);
    st.predictions.unshift({ id: st.predictions.length + 1, request_id: null, endpoint: endpoint, product_id: outputs.product_id || null,
      inputs: clone(body), outputs: clone(outputs), model_name: "ensemble", created_at: now() });
  }

  // There are no invoice fixtures: the week's units from the forecast fixture are split into made-up lines of up to 12.
  async function mockTransactions(pid, week, signal) {
    if (!pid || !/^\d{4}-\d{2}-\d{2}$/.test(week || "")) return fail(422, "product_id and week_start are required");
    var f;
    try { f = await fixture("forecast/" + pid, signal); }
    catch (e) { if (e.name === "AbortError") throw e; return fail(404, "Product not found"); }
    var units = 0;
    f.history.forEach(function (h) { if (h.week_start === week && h.units !== null) units = h.units; });
    f.test_predictions.forEach(function (t) { if (t.week_start === week) units = t.actual; });
    var row = (await fixture("next-week-forecast", signal)).find(function (r) { return r.product_id === pid; });
    var total = Math.ceil(units / 12), lines = [], start = Date.parse(week + "T09:00:00Z");
    for (var i = 0; i < Math.min(total, 200); i++) {
      lines.push({ invoice_no: "MOCK-" + (1001 + i), invoice_date: new Date(start + Math.floor(i * 5 / total) * 86400000).toISOString().slice(0, 19),
        quantity: Math.min(12, r2(units - i * 12)), unit_price: row ? row.last_avg_price : 1, country: "United Kingdom", is_cancelled: false });
    }
    return { status: 200, data: { product_id: pid, week_start: week, lines: lines, total_lines: total, limit: 200, truncated: total > lines.length,
      source: "Mock mode: sample lines, not real invoices" } };
  }

  // Returns {status, data} or {status, detail}. Mirrors the status codes in CONTRACTS_ADDENDUM.md.
  async function mockRoute(method, path, query, body, write, signal) {
    var m;
    if (write && !cfg.apiKey) return fail(401, "Missing or wrong API key");

    if (method === "GET") {
      if (path === "/api/health") return { status: 200, data: await fixture("health", signal) };
      if (path === "/api/disclaimer") return { status: 200, data: await fixture("disclaimer", signal) };
      if (path === "/api/model-info") return { status: 200, data: await fixture("model-info", signal) };
      if (path === "/api/products") return { status: 200, data: await fixture("products", signal) };
      if (path === "/api/metrics") return { status: 200, data: await fixture("metrics", signal) };
      if (path === "/api/error-analysis") return { status: 200, data: await fixture("error-analysis", signal) };
      if (path === "/api/intelligence") return { status: 200, data: await fixture("intelligence", signal) };
      if ((m = path.match(/^\/api\/(forecast|intelligence)\/([^/]+)$/))) {
        try { return { status: 200, data: await fixture(m[1] + "/" + decodeURIComponent(m[2]), signal) }; }
        catch (e) { if (e.name === "AbortError") throw e; return fail(404, "Product not found"); }
      }
      if (path === "/api/inventory") return { status: 200, data: clone((await state(signal)).inventory) };
      if (path === "/api/orders") {
        var ofPlan = query.plan_id == null || query.plan_id === "" ? null : Number(query.plan_id);
        if (ofPlan !== null && !Number.isInteger(ofPlan)) return fail(422, "Out of range");
        var orders = (await state(signal)).orders.filter(function (o) {
          return (!query.status || o.status === query.status) && (!query.product_id || o.product_id === query.product_id) &&
            (ofPlan === null || o.plan_id === ofPlan);
        });
        return { status: 200, data: clone(orders) };
      }
      if (path === "/api/plans") {
        var kept = await state(signal);
        return { status: 200, data: kept.plans.map(function (p) { return planView(kept, p); }).reverse() };
      }
      if (path === "/api/analysis/lineage") return { status: 200, data: await fixture("analysis/lineage", signal) };
      if (path === "/api/analysis/features") return { status: 200, data: await fixture("analysis/features", signal) };
      if (path === "/api/analysis/tuning") return { status: 200, data: await fixture("analysis/tuning", signal) };
      if (path === "/api/analysis/evaluation") return { status: 200, data: await fixture("analysis/evaluation", signal) };
      if (path === "/api/analysis/backtest") {
        if (!query.product_id) return { status: 200, data: await fixture("analysis/backtest", signal) };
        try { return { status: 200, data: await fixture("analysis/backtest/" + query.product_id, signal) }; }
        catch (e) { if (e.name === "AbortError") throw e; return fail(404, "Product not found"); }
      }
      if ((m = path.match(/^\/api\/explain\/([^/]+)$/))) return mockExplain(decodeURIComponent(m[1]), query.target_week, signal);
      if (path === "/api/predictions/history") {
        var most = query.limit == null ? 50 : Number(query.limit);
        if (!Number.isInteger(most) || most < 1 || most > 200) return fail(422, "Out of range");
        return { status: 200, data: clone((await state(signal)).predictions.slice(0, most)) };
      }
      if (path === "/api/data/transactions") return mockTransactions(query.product_id, query.week_start, signal);
      if (path === "/api/logs") {
        var logs = await fixture("logs", signal), off = Number(query.offset) || 0, lim = Number(query.limit) || 50;
        return { status: 200, data: logs.slice(off, off + lim) };
      }
    }

    if (method === "POST") {
      if (path === "/api/risk" || path === "/api/simulate") {
        var rp = riskParams(body || {});
        var inp = await mockInputs(signal);
        if (path === "/api/risk") {
          if (!rp) return fail(422, "Out of range");
          var items = mockRisk(inp.rows, rp, inp.overrides, inp.open);
          return { status: 200, data: { params: Object.assign({}, rp, { seed: 42 }), summary: summarize(items), items: items } };
        }
        var delay = body.delay_weeks == null ? 0 : body.delay_weeks;
        if (!rp || !Number.isInteger(delay) || delay < 0 || delay > 2) return fail(422, "Out of range");
        var base = mockRisk(inp.rows, rp, inp.overrides, inp.open);
        var sp = Object.assign({}, rp, { lead_time_weeks: rp.lead_time_weeks + delay });
        var sim = mockRisk(inp.rows, sp, inp.overrides, inp.open);
        var changed = [];
        base.forEach(function (b, i) { if (b.risk_level !== sim[i].risk_level) changed.push({ product_id: b.product_id, from: b.risk_level, to: sim[i].risk_level }); });
        return { status: 200, data: { params: Object.assign({}, sp, { delay_weeks: delay, seed: 42 }), summary: summarize(sim), baseline_summary: summarize(base), changed: changed } };
      }
      if (path === "/api/sensitivity") {
        var lts = (body && body.lead_times) || [1, 2, 3, 4], sls = (body && body.service_levels) || [0.9, 0.95, 0.99];
        if (!lts.length || !sls.length || lts.some(function (v) { return !inRange(v, 1, 4); }) || sls.some(function (v) { return !inRange(v, 0.8, 0.99); })) return fail(422, "Out of range");
        var si = await mockInputs(signal), out = [];
        lts.forEach(function (L) { sls.forEach(function (sl) {
          var s = summarize(mockRisk(si.rows, { lead_time_weeks: L, service_level: sl, initial_stock_weeks: 3 }, si.overrides, si.open));
          out.push({ lead_time_weeks: L, service_level: sl, n_high: s.n_high, n_medium: s.n_medium, n_low: s.n_low });
        }); });
        return { status: 200, data: out };
      }
      if (path === "/api/predict") {
        if (!body || !body.product_id) return fail(422, "Out of range");
        var pi = await mockInputs(signal);
        var row = pi.rows.filter(function (r) { return r.product_id === body.product_id; });
        if (!row.length) return fail(404, "Product not found");
        var pp = riskParams(body);
        if (!pp) return fail(422, "Out of range");
        var ov = Object.assign({}, pi.overrides);
        if (body.on_hand != null) ov[body.product_id] = Object.assign({}, ov[body.product_id], { on_hand: body.on_hand });
        var it = mockRisk(row, pp, ov, pi.open)[0];
        if (body.on_hand != null) it.on_hand_source = "user";
        var answer = {
          product_id: it.product_id, week_start: row[0].week_start, forecast_weekly: it.forecast_weekly,
          forecast_p10: it.forecast_p10, forecast_p90: it.forecast_p90, risk_level: it.risk_level, action: it.action,
          on_hand: it.on_hand, on_hand_source: it.on_hand_source, reorder_point: it.reorder_point,
          days_of_cover: it.days_of_cover, stockout_probability: it.stockout_probability,
          recommended_order_qty: it.recommended_order_qty, days_to_reorder: it.days_to_reorder, revenue_at_risk: it.revenue_at_risk };
        await mockLog(path, body, answer, signal);
        return { status: 200, data: answer };
      }
      if (path === "/api/predict/custom") {
        var u = body && body.recent_units;
        if (!Array.isArray(u) || u.length < 8 || u.length > 12 || u.some(function (v) { return typeof v !== "number" || v < 0; })) return fail(422, "Out of range");
        // Mock only: 4-week moving average with a spread taken from the recent weeks.
        var last4 = u.slice(-4), mean = last4.reduce(function (a, b) { return a + b; }, 0) / 4;
        var avg = u.reduce(function (a, b) { return a + b; }, 0) / u.length;
        var sd = Math.sqrt(u.reduce(function (a, b) { return a + (b - avg) * (b - avg); }, 0) / u.length);
        var own = {
          forecast_weekly: r2(mean), forecast_p10: r2(Math.max(0, mean - 1.28 * sd)), forecast_p90: r2(mean + 1.28 * sd),
          features_used: ["units_lag_1", "units_lag_2", "units_lag_3", "units_lag_4", "rolling_mean_4"],
          notes: "Mock mode: 4-week moving average. Prices, orders and customers were not used." };
        await mockLog(path, body, own, signal);
        return { status: 200, data: own };
      }
      if (path === "/api/plans/generate") return mockGenerate(signal);
      if (path === "/api/orders") {
        if (!body || !body.product_id || !Number.isInteger(body.quantity) || body.quantity <= 0) return fail(422, "Out of range");
        var st1 = await state(signal), t = now();
        var created = { id: nextId(st1.orders), plan_id: null, product_id: body.product_id, quantity: body.quantity, supplier_note: body.supplier_note || null, status: "Pending", created_at: t, updated_at: t };
        st1.orders.push(created);
        return { status: 201, data: clone(created) };
      }
    }

    if (method === "PUT" && (m = path.match(/^\/api\/inventory\/([^/]+)$/))) {
      var pid = decodeURIComponent(m[1]);
      if (!body || !(body.on_hand >= 0) || !Number.isInteger(body.lead_time_weeks) || !inRange(body.lead_time_weeks, 1, 6) || !inRange(body.service_level, 0.8, 0.99)) return fail(422, "Out of range");
      var st2 = await state(signal);
      var rec = { product_id: pid, on_hand: body.on_hand, lead_time_weeks: body.lead_time_weeks, service_level: body.service_level, updated_at: now() };
      var at = st2.inventory.findIndex(function (r) { return r.product_id === pid; });
      if (at >= 0) { st2.inventory[at] = rec; return { status: 200, data: clone(rec) }; }
      st2.inventory.push(rec);
      return { status: 201, data: clone(rec) };
    }

    if (method === "DELETE" && (m = path.match(/^\/api\/inventory\/([^/]+)$/))) {
      var st3 = await state(signal), k = st3.inventory.findIndex(function (r) { return r.product_id === decodeURIComponent(m[1]); });
      if (k < 0) return fail(404, "No stock record for that product");
      st3.inventory.splice(k, 1);
      return { status: 204, data: null };
    }

    if (method === "PATCH" && (m = path.match(/^\/api\/plans\/(\d+)$/))) return mockPatchPlan(Number(m[1]), body, signal);

    if ((method === "PATCH" || method === "DELETE") && (m = path.match(/^\/api\/orders\/(\d+)$/))) {
      var st4 = await state(signal), idx = st4.orders.findIndex(function (o) { return o.id === Number(m[1]); });
      if (idx < 0) return fail(404, "Order not found");
      var o = st4.orders[idx];
      if (method === "DELETE") {
        if (o.status !== "Pending" && o.status !== "Cancelled") return fail(409, "Only Pending or Cancelled orders can be deleted");
        st4.orders.splice(idx, 1);
        return { status: 204, data: null };
      }
      if (!body || (body.status == null && body.quantity == null)) return fail(422, "Out of range");
      if (body.quantity != null) {
        if (!Number.isInteger(body.quantity) || body.quantity <= 0) return fail(422, "Out of range");
        o.quantity = body.quantity;
      }
      if (body.status != null) {
        var allowed = { Pending: ["Approved", "Cancelled"], Approved: ["Received", "Cancelled"] };
        if (!(allowed[o.status] || []).includes(body.status)) return fail(409, "An order that is " + o.status + " cannot be set to " + body.status);
        o.status = body.status;
        if (body.status === "Received") {
          var inv = st4.inventory.find(function (r) { return r.product_id === o.product_id; });
          if (inv) { inv.on_hand += o.quantity; inv.updated_at = now(); }
          else { // no record yet: start from the simulated stock the inventory list shows (SRS 7.3)
            var fr = (await fixture("next-week-forecast", signal)).filter(function (r) { return r.product_id === o.product_id; });
            var sim = fr.length ? mockRisk(fr, riskParams({}), {}, {})[0].on_hand : 0;
            st4.inventory.push({ product_id: o.product_id, on_hand: Math.round(sim) + o.quantity, lead_time_weeks: 1, service_level: 0.95, updated_at: now() });
          }
        }
      }
      o.updated_at = now();
      return { status: 200, data: clone(o) };
    }

    return fail(404, "Not found");
  }

  async function mock(method, path, opts) {
    try {
      var r = await mockRoute(method, path, opts.query || {}, opts.body, !!opts.write, opts.signal);
      if (r.detail !== undefined) return refused(r.status, r.detail);
      return done(true, r.data, null, r.status);
    } catch (err) {
      if (err && err.name === "AbortError") return { ok: false, data: null, error: null, status: 0, aborted: true };
      return done(false, null, messageFor(err && err.status === 404 ? 404 : 0, "Not found"), err && err.status === 404 ? 404 : 0);
    }
  }

  /* ---------- one entry point ---------- */

  var liveCache = {}; // results of getRisk and simulate, per parameter set

  async function call(method, path, opts) {
    opts = opts || {};
    var result = await (IS_MOCK ? mock : network)(method, path, opts);
    // Any write, even a failed one, may have changed the data, so forget cached results.
    if (opts.write) liveCache = {};
    return result;
  }

  // Debounced, abortable, cached calls for slider-driven requests.
  function live(name, path) {
    var timer = null, ctl = null, release = null;
    return function (params) {
      params = params || {};
      var key = name + ":" + JSON.stringify(Object.keys(params).sort().map(function (k) { return [k, params[k]]; }));
      // A newer call replaces any older one that is waiting or in flight.
      if (timer) { clearTimeout(timer); timer = null; }
      if (ctl) { ctl.abort(); ctl = null; }
      if (release) { release({ ok: false, data: null, error: null, status: 0, aborted: true }); release = null; }
      if (liveCache[key]) return Promise.resolve(liveCache[key]);
      return new Promise(function (resolve) {
        release = resolve;
        timer = setTimeout(async function () {
          timer = null;
          var mine = ctl = new AbortController();
          var result = await call("POST", path, { body: params, signal: mine.signal });
          if (mine !== ctl) return; // superseded while waiting: its caller was already released
          ctl = null; release = null;
          if (result.ok) liveCache[key] = result;
          resolve(result);
        }, DEBOUNCE_MS);
      });
    };
  }

  var enc = encodeURIComponent;

  window.ShelfApi = {
    getHealth: function () { return call("GET", "/api/health"); },
    getDisclaimer: function () { return call("GET", "/api/disclaimer"); },
    getModelInfo: function () { return call("GET", "/api/model-info"); },
    getProducts: function () { return call("GET", "/api/products"); },
    getForecast: function (id) { return call("GET", "/api/forecast/" + enc(id)); },
    predict: function (body) { return call("POST", "/api/predict", { body: body }); },
    predictCustom: function (body) { return call("POST", "/api/predict/custom", { body: body }); },
    getRisk: live("risk", "/api/risk"),
    simulate: live("simulate", "/api/simulate"),
    getSensitivity: function (params) { return call("POST", "/api/sensitivity", { body: params || {} }); },
    getMetrics: function () { return call("GET", "/api/metrics"); },
    getErrorAnalysis: function () { return call("GET", "/api/error-analysis"); },
    getIntelligence: function () { return call("GET", "/api/intelligence"); },
    getIntelligenceFor: function (id) { return call("GET", "/api/intelligence/" + enc(id)); },
    getInventory: function () { return call("GET", "/api/inventory"); },
    putInventory: function (id, body) { return call("PUT", "/api/inventory/" + enc(id), { body: body, write: true }); },
    deleteInventory: function (id) { return call("DELETE", "/api/inventory/" + enc(id), { write: true }); },
    getOrders: function (filters) { return call("GET", "/api/orders", { query: filters }); },
    createOrder: function (body) { return call("POST", "/api/orders", { body: body, write: true }); },
    patchOrder: function (id, body) { return call("PATCH", "/api/orders/" + enc(id), { body: body, write: true }); },
    deleteOrder: function (id) { return call("DELETE", "/api/orders/" + enc(id), { write: true }); },
    getPlans: function () { return call("GET", "/api/plans"); },
    generatePlan: function () { return call("POST", "/api/plans/generate", { write: true }); },
    patchPlan: function (id, body) { return call("PATCH", "/api/plans/" + enc(id), { body: body, write: true }); },
    getLineage: function () { return call("GET", "/api/analysis/lineage"); },
    getFeatureAnalysis: function () { return call("GET", "/api/analysis/features"); },
    getTuning: function () { return call("GET", "/api/analysis/tuning"); },
    getEvaluation: function () { return call("GET", "/api/analysis/evaluation"); },
    getBacktest: function (id) { return call("GET", "/api/analysis/backtest", { query: { product_id: id } }); },
    getExplain: function (id, week) { return call("GET", "/api/explain/" + enc(id), { query: { target_week: week } }); },
    getPredictionHistory: function (limit) { return call("GET", "/api/predictions/history", { query: { limit: limit } }); },
    getTransactions: function (id, week) { return call("GET", "/api/data/transactions", { query: { product_id: id, week_start: week } }); },
    getLogs: function (limit, offset) { return call("GET", "/api/logs", { query: { limit: limit == null ? 50 : limit, offset: offset || 0 } }); }
  };
})();
