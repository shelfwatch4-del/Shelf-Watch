/* Smoke tests for js/api.js in mock mode. Defines window.runApiSmoke(report) -> Promise<boolean>.
   report(name, passed, detail) is called once per check. */
(function () {
  "use strict";

  window.runApiSmoke = async function (report) {
    var A = window.ShelfApi;
    var allPassed = true;

    async function check(name, fn) {
      try {
        var problem = await fn();
        var passed = !problem;
        if (!passed) allPassed = false;
        report(name, passed, problem || "");
      } catch (e) {
        allPassed = false;
        report(name, false, "threw: " + (e && e.message ? e.message : e));
      }
    }
    function need(r, test, msg) { return !r.ok ? "not ok: " + r.error : (test(r.data) ? "" : msg); }
    function fails(r, status, text) {
      if (r.ok) return "expected a failure but it succeeded";
      if (r.status !== status) return "expected status " + status + ", got " + r.status;
      return text && r.error !== text ? 'expected "' + text + '", got "' + r.error + '"' : "";
    }
    function keys(o, list) { return list.filter(function (k) { return !(k in o); }); }

    var riskKeys = ["product_id", "description", "forecast_weekly", "forecast_p10", "forecast_p90", "forecast_lead_time", "on_hand",
      "on_hand_source", "safety_stock", "reorder_point", "days_of_cover", "stockout_probability", "on_order",
      "recommended_order_qty", "days_to_reorder", "revenue_at_risk", "risk_level", "action"];
    var summaryKeys = ["n_high", "n_medium", "n_low", "n_order_now", "n_order_soon", "n_review_stop", "n_hold", "share_at_risk", "avg_days_of_cover", "total_revenue_at_risk"];

    var pid = "85123A";

    await check("getHealth", async function () {
      return need(await A.getHealth(), function (d) { return d.status === "ok" && d.database.connected === true; }, "unexpected health body");
    });
    await check("getDisclaimer", async function () {
      return need(await A.getDisclaimer(), function (d) { return typeof d.text === "string" && /simulated/i.test(d.text); }, "no disclaimer text");
    });
    await check("getModelInfo", async function () {
      return need(await A.getModelInfo(), function (d) {
        return !keys(d, ["model_name", "target_mode", "feature_groups", "trained_on", "test_start", "headline_metrics", "ablation",
          "interval_coverage", "policy_backtest", "library_versions", "kaggle", "features", "components", "data_version",
          "data_to", "forecast_week", "fold_scores"]).length && !!d.kaggle.model_url;
      }, "missing model-info fields");
    });
    await check("getModelInfo (features, weights, data dates)", async function () {
      return need(await A.getModelInfo(), function (d) {
        var w = Object.keys(d.components).map(function (k) { return d.components[k]; });
        return d.features.length === 16 && d.features[0] === "lag_1" && d.features[15] === "yoy_available" &&
          d.components.ridge_raw === 0.8 && d.components.moving_avg_4 === 0.2 && Math.abs(w[0] + w[1] - 1) < 1e-9 &&
          d.data_version === "3.2" && d.trained_on === "2011-10-03" && d.data_to === "2011-11-28" && d.forecast_week === "2011-12-05";
      }, "wrong features, weights or dates");
    });
    await check("getModelInfo (fold scores)", async function () {
      return need(await A.getModelInfo(), function (d) {
        var f = d.fold_scores, served = f.candidates.filter(function (c) { return c.served; });
        return f.metric === "WAPE" && f.split === "validation" && !!f.note && f.candidates.length === 7 &&
          served.length === 1 && served[0].candidate === "ensemble" && served[0].source === "rebuilt" &&
          f.candidates.every(function (c) {
            var mean = c.folds.reduce(function (a, b) { return a + b; }, 0) / c.folds.length;
            return c.folds.length === 5 && Math.abs(c.fold_mean_wape - mean) < 1e-9 && Math.abs(c.pooled_wape - c.fold_mean_wape) > 1e-4;
          });
      }, "wrong fold scores");
    });
    await check("getProducts (30, ordered by total_units)", async function () {
      return need(await A.getProducts(), function (d) {
        for (var i = 1; i < d.length; i++) if (d[i].total_units > d[i - 1].total_units) return false;
        return d.length === 30 && !keys(d[0], ["product_id", "description", "total_units", "pattern_class"]).length;
      }, "wrong count, order or fields");
    });
    await check("getForecast (52 weeks, one null)", async function () {
      return need(await A.getForecast(pid), function (d) {
        var nulls = d.history.filter(function (h) { return h.units === null; });
        return d.history.length === 52 && nulls.length === 1 && nulls[0].week_start === "2010-12-27" &&
          d.test_predictions.length === 8 && d.next_week_forecast.forecast_p10 <= d.next_week_forecast.forecast_p90;
      }, "history or forecast shape is wrong");
    });
    await check("getForecast unknown product gives 404", async function () {
      return fails(await A.getForecast("NOPE"), 404, "Product not found");
    });
    await check("predict", async function () {
      return need(await A.predict({ product_id: pid, lead_time_weeks: 1, service_level: 0.95, on_hand: null }), function (d) {
        return !keys(d, ["product_id", "week_start", "forecast_weekly", "forecast_p10", "forecast_p90", "risk_level", "action", "on_hand",
          "on_hand_source", "reorder_point", "days_of_cover", "stockout_probability", "recommended_order_qty", "days_to_reorder", "revenue_at_risk"]).length;
      }, "missing predict fields");
    });
    await check("predictCustom", async function () {
      return need(await A.predictCustom({ recent_units: [30, 42, 38, 51, 47, 40, 55, 60], recent_prices: null, recent_orders: null, recent_customers: null, target_week: "2011-12-05" }),
        function (d) { return d.forecast_p10 <= d.forecast_weekly && d.forecast_weekly <= d.forecast_p90 && Array.isArray(d.features_used) && typeof d.notes === "string"; },
        "bad custom forecast");
    });
    await check("predictCustom with 3 numbers gives 422", async function () {
      return fails(await A.predictCustom({ recent_units: [1, 2, 3] }), 422, "Those values are out of range");
    });
    await check("getRisk (30 items, summary adds up)", async function () {
      return need(await A.getRisk({ lead_time_weeks: 1, service_level: 0.95, initial_stock_weeks: 3 }), function (d) {
        var s = d.summary;
        return d.items.length === 30 && !keys(d.items[0], riskKeys).length && !keys(s, summaryKeys).length &&
          s.n_high + s.n_medium + s.n_low === 30 && s.n_order_now + s.n_order_soon + s.n_review_stop + s.n_hold === 30;
      }, "risk items or summary are wrong");
    });
    await check("getRisk out of range gives 422", async function () {
      return fails(await A.getRisk({ lead_time_weeks: 9 }), 422, "Those values are out of range");
    });
    await check("getRisk debounce: the older call is aborted, the newer one answers", async function () {
      var first = A.getRisk({ lead_time_weeks: 2, service_level: 0.9, initial_stock_weeks: 2 });
      var second = A.getRisk({ lead_time_weeks: 3, service_level: 0.9, initial_stock_weeks: 2 });
      var a = await first, b = await second;
      if (!a.aborted) return "first call was not aborted";
      if (!b.ok || b.data.params.lead_time_weeks !== 3) return "second call did not return its own answer";
      return "";
    });
    await check("getRisk cache: same parameters answer from memory", async function () {
      var p = { lead_time_weeks: 3, service_level: 0.9, initial_stock_weeks: 2 };
      var a = await A.getRisk(p), b = await A.getRisk(p);
      return a.ok && a === b ? "" : "second call was not the cached result";
    });
    await check("simulate", async function () {
      return need(await A.simulate({ lead_time_weeks: 2, delay_weeks: 1, service_level: 0.95, initial_stock_weeks: 3 }), function (d) {
        return d.params.lead_time_weeks === 3 && d.params.delay_weeks === 1 && !keys(d.summary, summaryKeys).length &&
          !keys(d.baseline_summary, summaryKeys).length && Array.isArray(d.changed);
      }, "bad simulate body");
    });
    await check("getSensitivity (4 x 3 grid)", async function () {
      return need(await A.getSensitivity({ lead_times: [1, 2, 3, 4], service_levels: [0.9, 0.95, 0.99] }), function (d) {
        return d.length === 12 && d.every(function (r) { return r.n_high + r.n_medium + r.n_low === 30; });
      }, "bad sensitivity grid");
    });
    await check("getMetrics", async function () {
      return need(await A.getMetrics(), function (d) { return d.length > 0 && !keys(d[0], ["model_name", "split", "MAE", "RMSE", "WAPE", "bias"]).length; }, "bad metrics rows");
    });
    await check("getErrorAnalysis", async function () {
      return need(await A.getErrorAnalysis(), function (d) { return !keys(d, ["segments", "weeks", "products", "note"]).length && d.weeks.length > 0; }, "bad error analysis");
    });
    await check("getIntelligence (30 rows)", async function () {
      return need(await A.getIntelligence(), function (d) {
        return d.length === 30 && !keys(d[0], ["product_id", "description", "adi", "cv2", "pattern_class", "abc_class", "xyz_class", "lifecycle_stage",
          "weeks_since_last_sale", "return_rate", "export_share", "top3_customer_share", "known_customer_coverage", "revenue_share"]).length;
      }, "bad intelligence rows");
    });
    await check("getIntelligenceFor", async function () {
      return need(await A.getIntelligenceFor(pid), function (d) {
        return d.profile.product_id === pid && Array.isArray(d.companions) && d.companions.length <= 3;
      }, "bad profile");
    });
    await check("getInventory (2 records)", async function () {
      return need(await A.getInventory(), function (d) { return d.length === 2 && !keys(d[0], ["product_id", "on_hand", "lead_time_weeks", "service_level", "updated_at"]).length; }, "expected 2 records");
    });
    await check("getOrders (3 orders) and filter", async function () {
      var all = await A.getOrders({});
      var one = await A.getOrders({ status: "Pending" });
      return need(all, function (d) { return d.length === 3 && d.every(function (o) { return o.plan_id === null; }); }, "expected 3 orders with plan_id null") ||
        need(one, function (d) { return d.length === 1 && d[0].status === "Pending"; }, "status filter is wrong");
    });
    await check("getLogs (newest first)", async function () {
      return need(await A.getLogs(5, 0), function (d) {
        return d.length === 5 && d[0].id > d[1].id && !keys(d[0], ["id", "request_id", "method", "path", "status", "duration_ms", "created_at"]).length;
      }, "bad log rows");
    });

    await check("getLineage", async function () {
      return need(await A.getLineage(), function (d) {
        return d.datasets.length === 2 && d.funnel.length > 0 && !keys(d.split, ["train", "val", "test"]).length && typeof d.overlap_check.ok === "boolean" && !!d.source;
      }, "bad lineage");
    });
    await check("getFeatureAnalysis", async function () {
      return need(await A.getFeatureAnalysis(), function (d) {
        return d.importance.length > 0 && !keys(d.importance[0], ["feature", "group", "gain_importance"]).length && d.ablation.length > 0 && !!d.sources.ablation;
      }, "bad feature analysis");
    });
    await check("getTuning (one best trial per candidate)", async function () {
      return need(await A.getTuning(), function (d) {
        return d.candidates.length > 0 && d.candidates.every(function (c) { return d.trials.filter(function (t) { return t.candidate === c.candidate && t.is_best; }).length === 1 && !!d.best_params[c.candidate]; });
      }, "bad tuning");
    });
    await check("getEvaluation", async function () {
      return need(await A.getEvaluation(), function (d) {
        return !keys(d, ["metrics", "by_week", "by_segment", "by_pattern", "over_under", "coverage"]).length && d.coverage.every(function (c) { return c.target_coverage === 0.8; });
      }, "bad evaluation");
    });
    await check("getBacktest summary and replay", async function () {
      var a = await A.getBacktest(), b = await A.getBacktest(pid);
      return need(a, function (d) { return d.summary.length > 0 && d.replay.length === 0; }, "bad summary") ||
        need(b, function (d) { return d.product_id === pid && d.replay.length > 0 && !keys(d.replay[0], ["policy", "lead_time_weeks", "week_start", "order_qty", "unmet", "on_hand_end"]).length; }, "bad replay");
    });
    await check("getBacktest unknown product gives 404", async function () { return fails(await A.getBacktest("NOPE"), 404, "Product not found"); });
    await check("getExplain: base + contributions = model output", async function () {
      return need(await A.getExplain(pid), function (d) {
        var sum = d.features.reduce(function (a, f) { return a + f.contribution; }, d.base_value);
        return d.history_used.length === 12 && Math.abs(sum - d.model_output) < 0.05 && d.interval.p10 <= d.interval.p90 && d.target_week === "2011-12-05";
      }, "explain identity or shape is wrong");
    });
    await check("getExplain for a test week and bad weeks", async function () {
      var t = await A.getExplain(pid, "2011-10-17");
      if (!t.ok || t.data.interval.p10 !== null) return "test week should explain without an interval";
      return fails(await A.getExplain(pid, "2011-10-18"), 422) || fails(await A.getExplain(pid, "2012-01-02"), 422) || fails(await A.getExplain("NOPE"), 404, "Product not found");
    });

    await check("getTransactions: the six invoice fields, adding up to the week, no customer field", async function () {
      var week = (await A.getForecast(pid)).data.history.slice(-1)[0];
      return need(await A.getTransactions(pid, week.week_start), function (d) {
        var want = "country,invoice_date,invoice_no,is_cancelled,quantity,unit_price";
        var sum = d.lines.reduce(function (a, l) { return a + l.quantity; }, 0);
        return d.lines.length > 0 && d.lines.every(function (l) { return Object.keys(l).sort().join() === want && /^MOCK-/.test(l.invoice_no); }) &&
          d.limit === 200 && (d.truncated ? d.lines.length === 200 : Math.abs(sum - week.units) < 0.5) && /sample/i.test(d.source);
      }, "bad transaction lines");
    });
    await check("getTransactions: an empty week, an unknown product, no week", async function () {
      var none = await A.getTransactions(pid, "2005-01-03");
      if (!none.ok || none.data.lines.length || none.data.total_lines !== 0) return "empty week " + none.error;
      return fails(await A.getTransactions("NOPE", "2011-11-28"), 404, "Product not found") || fails(await A.getTransactions(pid), 422, "Those values are out of range");
    });
    await check("getPredictionHistory: logged predictions, newest first, limit 1 to 200", async function () {
      await A.predict({ product_id: "22423", lead_time_weeks: 1, service_level: 0.95 });
      return need(await A.getPredictionHistory(200), function (d) {
        return d.length >= 2 && d[0].product_id === "22423" && d[0].id > d[1].id && !keys(d[0], ["id", "request_id", "endpoint", "product_id", "inputs", "outputs", "model_name", "created_at"]).length &&
          d[0].outputs.week_start === "2011-12-05" && d.some(function (r) { return r.endpoint === "/api/predict/custom" && r.product_id === null; });
      }, "bad history") || fails(await A.getPredictionHistory(201), 422);
    });

    // Writes. Order matters because the mock keeps state in memory.
    await check("putInventory creates (201) then replaces (200)", async function () {
      var body = { on_hand: 75, lead_time_weeks: 2, service_level: 0.95 };
      var a = await A.putInventory("22423", body), b = await A.putInventory("22423", { on_hand: 90, lead_time_weeks: 2, service_level: 0.95 });
      if (a.status !== 201 || b.status !== 200) return "statuses were " + a.status + " and " + b.status;
      return need(await A.getInventory(), function (d) { return d.length === 3 && d.find(function (r) { return r.product_id === "22423"; }).on_hand === 90; }, "record not stored");
    });
    await check("putInventory out of range gives 422", async function () {
      return fails(await A.putInventory("22423", { on_hand: -1, lead_time_weeks: 2, service_level: 0.95 }), 422, "Those values are out of range");
    });
    await check("a write clears the risk cache", async function () {
      var p = { lead_time_weeks: 1, service_level: 0.95, initial_stock_weeks: 3 };
      var before = await A.getRisk(p);
      await A.putInventory("22423", { on_hand: 5, lead_time_weeks: 1, service_level: 0.95 });
      var after = await A.getRisk(p);
      if (before === after) return "cached result survived a write";
      var row = after.data.items.find(function (i) { return i.product_id === "22423"; });
      return row && row.on_hand === 5 && row.on_hand_source === "db" ? "" : "new stock level is not in the risk result";
    });
    await check("deleteInventory (204)", async function () {
      var r = await A.deleteInventory("22423");
      return r.ok && r.status === 204 ? "" : "expected 204, got " + r.status + " " + r.error;
    });
    await check("createOrder, patchOrder, deleteOrder", async function () {
      var c = await A.createOrder({ product_id: pid, quantity: 120, supplier_note: "Smoke test", plan_id: 1 });
      if (c.status !== 201 || c.data.status !== "Pending") return "create did not return 201 Pending";
      if (c.data.plan_id !== null) return "an order made by hand has plan_id " + c.data.plan_id;
      var id = c.data.id;
      var ap = await A.patchOrder(id, { status: "Approved" });
      if (!ap.ok || ap.data.status !== "Approved") return "approve failed: " + ap.error;
      var bad = await A.deleteOrder(id);
      var msg = fails(bad, 409);
      if (msg) return "deleting an Approved order: " + msg;
      var cn = await A.patchOrder(id, { status: "Cancelled" });
      if (!cn.ok) return "cancel failed: " + cn.error;
      var del = await A.deleteOrder(id);
      return del.ok && del.status === 204 ? "" : "delete failed: " + del.error;
    });
    await check("patchOrder bad transition gives 409 with the server message", async function () {
      var r = await A.patchOrder(2, { status: "Received" }); // order 2 is Pending
      return fails(r, 409) || (/Pending/.test(r.error) ? "" : "message did not come from the server: " + r.error);
    });
    await check("receiving an order adds stock", async function () {
      var inv = await A.getInventory();
      var before = inv.data.find(function (r) { return r.product_id === "85099B"; });
      var made = await A.createOrder({ product_id: "85099B", quantity: 100 });
      await A.patchOrder(made.data.id, { status: "Approved" });
      var rec = await A.patchOrder(made.data.id, { status: "Received" });
      var after = (await A.getInventory()).data.find(function (r) { return r.product_id === "85099B"; });
      if (!rec.ok) return "receive failed: " + rec.error;
      return after && after.on_hand === (before ? before.on_hand : 0) + 100 ? "" : "stock did not increase by 100";
    });
    await check("receiving with no stock record starts from the simulated stock", async function () {
      async function row() { return (await A.getRisk({})).data.items.find(function (i) { return i.product_id === pid; }); }
      if ((await A.getInventory()).data.some(function (r) { return r.product_id === pid; })) return pid + " already has a record";
      var before = await row();
      var made = await A.createOrder({ product_id: pid, quantity: 300 });
      await A.patchOrder(made.data.id, { status: "Approved" });
      var rec = await A.patchOrder(made.data.id, { status: "Received" });
      if (!rec.ok) return "receive failed: " + rec.error;
      var saved = (await A.getInventory()).data.find(function (r) { return r.product_id === pid; });
      var after = await row(), rank = { LOW: 1, MEDIUM: 2, HIGH: 3 }, want = Math.round(before.on_hand) + 300;
      if (before.on_hand_source !== "simulated") return "stock was not simulated before the receive";
      if (!saved || saved.on_hand !== want) return "expected " + want + " on hand, got " + (saved && saved.on_hand);
      return rank[after.risk_level] <= rank[before.risk_level] ? "" : "risk went from " + before.risk_level + " to " + after.risk_level;
    });
    await check("missing API key on a write gives 401", async function () {
      var cfg = window.SHELFWATCH, kept = cfg.apiKey;
      cfg.apiKey = "";
      try { return fails(await A.createOrder({ product_id: pid, quantity: 1 }), 401, "Missing or wrong API key"); }
      finally { cfg.apiKey = kept; }
    });

    // Weekly plans, in the order of the workflow (docs/CONTRACTS, api/crud_plans.py).
    var planKeys = ["id", "week_start", "status", "note", "created_at", "approved_at", "orders"];
    var lineKeys = ["id", "product_id", "description", "quantity", "status"];
    var draft, approved;
    await check("getPlans starts empty", async function () { return need(await A.getPlans(), function (d) { return d.length === 0; }, "expected no plans"); });
    await check("generatePlan: 201 Draft with a line per Order now or Order soon product, no orders yet", async function () {
      var wanted = (await A.getRisk({})).data.items.filter(function (i) { return (i.action === "ORDER_NOW" || i.action === "ORDER_SOON") && i.recommended_order_qty > 0; });
      var before = (await A.getOrders({})).data.length;
      var r = await A.generatePlan();
      if (r.status !== 201) return "status " + r.status + " " + r.error;
      draft = r.data;
      if (keys(draft, planKeys).length || draft.status !== "Draft" || draft.week_start !== "2011-12-05" || draft.approved_at !== null) return "plan " + JSON.stringify(draft).slice(0, 200);
      if (!wanted.length || draft.orders.length !== wanted.length) return draft.orders.length + " lines, expected " + wanted.length;
      var bad = draft.orders.filter(function (l, i) { return keys(l, lineKeys).length || l.id !== null || l.status !== "Draft" || l.product_id !== wanted[i].product_id || l.quantity !== wanted[i].recommended_order_qty; });
      if (bad.length) return "line " + JSON.stringify(bad[0]);
      return (await A.getOrders({})).data.length === before ? "" : "generating created purchase orders";
    });
    await check("a second draft for the week gives 409", async function () {
      var r = await A.generatePlan();
      return fails(r, 409) || (r.error === "A Draft plan (#" + draft.id + ") already exists for week 2011-12-05." ? "" : r.error);
    });
    await check("patchPlan: another status gives 422, an unknown plan 404", async function () {
      return fails(await A.patchPlan(draft.id, { status: "Received" }), 422) || fails(await A.patchPlan(999, { status: "Cancelled" }), 404, "Plan #999 not found.");
    });
    await check("cancelling a draft creates no orders; a second change gives 409", async function () {
      var before = (await A.getOrders({})).data.length;
      var r = await A.patchPlan(draft.id, { status: "Cancelled" });
      if (!r.ok || r.data.status !== "Cancelled" || r.data.orders.some(function (l) { return l.id !== null || l.status !== "Cancelled"; })) return "cancel " + r.error;
      if ((await A.getOrders({})).data.length !== before) return "orders changed";
      return fails(await A.patchPlan(draft.id, { status: "Approved" }), 409);
    });
    await check("approving creates one Approved order per line with its plan_id, then 409", async function () {
      var before = (await A.getOrders({})).data.length;
      var g = await A.generatePlan();
      if (g.status !== 201) return "generate " + g.error;
      var r = await A.patchPlan(g.data.id, { status: "Approved" });
      if (!r.ok) return "approve " + r.error;
      approved = r.data;
      var all = (await A.getOrders({})).data;
      if (approved.status !== "Approved" || !approved.approved_at || all.length !== before + g.data.orders.length) return "status or order count";
      var bad = approved.orders.filter(function (l, i) {
        var o = all.find(function (x) { return x.id === l.id; });
        return !o || o.status !== "Approved" || l.status !== "Approved" || o.plan_id !== approved.id || o.quantity !== g.data.orders[i].quantity || o.product_id !== l.product_id;
      });
      if (bad.length) return "line " + JSON.stringify(bad[0]);
      return fails(await A.patchPlan(approved.id, { status: "Cancelled" }), 409);
    });
    await check("getOrders filters by plan_id", async function () {
      var ids = function (list) { return list.map(function (o) { return o.id; }).sort().join(); };
      var mine = await A.getOrders({ plan_id: approved.id });
      if (!mine.ok || ids(mine.data) !== ids(approved.orders)) return "plan's orders: " + (mine.error || ids(mine.data));
      var open = await A.getOrders({ plan_id: approved.id, status: "Approved" }), waiting = await A.getOrders({ plan_id: approved.id, status: "Pending" });
      if (!open.ok || open.data.length !== mine.data.length || !waiting.ok || waiting.data.length) return "with a status";
      var none = await A.getOrders({ plan_id: 999999 });
      if (!none.ok || none.data.length) return "an unknown plan should list nothing";
      return fails(await A.getOrders({ plan_id: "abc" }), 422);
    });
    await check("an order made by hand: Receive is 409 until it is Approved", async function () {
      var made = await A.createOrder({ product_id: pid, quantity: 5 });
      if (!made.ok || made.data.status !== "Pending" || made.data.plan_id !== null) return "create " + JSON.stringify(made.data);
      var early = fails(await A.patchOrder(made.data.id, { status: "Received" }), 409);
      if (early) return "receiving a Pending order: " + early;
      var ap = await A.patchOrder(made.data.id, { status: "Approved" });
      if (!ap.ok) return "approve " + ap.error;
      var rec = await A.patchOrder(made.data.id, { status: "Received" });
      return rec.ok && rec.data.status === "Received" ? "" : "receive " + rec.error;
    });
    await check("a plan order can be received at once and adds its quantity to stock", async function () {
      var line = approved.orders[0];
      var saved = (await A.getInventory()).data.find(function (r) { return r.product_id === line.product_id; });
      var risk = (await A.getRisk({})).data.items.find(function (i) { return i.product_id === line.product_id; });
      var from = saved ? saved.on_hand : Math.round(risk.on_hand);
      var rec = await A.patchOrder(line.id, { status: "Received" });
      if (!rec.ok) return "receive " + rec.error;
      var after = (await A.getInventory()).data.find(function (r) { return r.product_id === line.product_id; });
      if (!after || after.on_hand !== from + line.quantity) return "expected " + (from + line.quantity) + ", got " + (after && after.on_hand);
      return (await A.getPlans()).data[0].orders[0].status === "Received" ? "" : "the plan line does not show the live status";
    });
    await check("plan history is newest first", async function () {
      return need(await A.getPlans(), function (d) { return d.length === 2 && d[0].id > d[1].id && d[0].status === "Approved" && d[1].status === "Cancelled"; }, "wrong history");
    });
    await check("missing API key on a plan write gives 401; reading needs none", async function () {
      var cfg = window.SHELFWATCH, kept = cfg.apiKey, said = "Missing or wrong API key";
      cfg.apiKey = "";
      try {
        return fails(await A.generatePlan(), 401, said) || fails(await A.patchPlan(approved.id, { status: "Cancelled" }), 401, said) ||
          need(await A.getPlans(), function (d) { return d.length === 2; }, "history changed");
      } finally { cfg.apiKey = kept; }
    });

    // The mock cannot answer 503, so a second copy of the real js/api.js runs in a hidden frame in server mode,
    // with fetch replaced by one that gives the status and body under test.
    var frame = document.createElement("iframe");
    frame.hidden = true;
    frame.srcdoc = "<scr" + 'ipt>window.SHELFWATCH={apiBase:"",apiKey:""};' +
      "window.fetch=function(){return Promise.resolve(new Response(window.reply.body,{status:window.reply.status}))};</scr" + "ipt>" +
      "<scr" + 'ipt src="../js/api.js"></scr' + "ipt>";
    await new Promise(function (r) { frame.onload = r; document.body.appendChild(frame); });
    function answered(status, body) {
      frame.contentWindow.reply = { status: status, body: body };
      return frame.contentWindow.ShelfApi.predictCustom({ recent_units: [] });
    }
    var DOWN = "The server is not reachable";
    var WHY = "Quantile model file missing: models/q10.joblib. Run 'python -m src.quantiles' to create it.";

    await check("503 with a detail shows the server's text", async function () {
      return fails(await answered(503, JSON.stringify({ detail: WHY })), 503, WHY);
    });
    await check("503 without a usable detail keeps the usual message", async function () {
      var bodies = [JSON.stringify({ detail: "" }), JSON.stringify({}), JSON.stringify({ detail: [{ msg: "x" }] }), "<html>Service Unavailable</html>", ""];
      for (var i = 0; i < bodies.length; i++) {
        var problem = fails(await answered(503, bodies[i]), 503, DOWN);
        if (problem) return "body " + i + ": " + problem;
      }
      return "";
    });
    await check("other 5xx with a detail keep the usual message", async function () {
      var codes = [500, 502, 504];
      for (var i = 0; i < codes.length; i++) {
        var problem = fails(await answered(codes[i], JSON.stringify({ detail: WHY })), codes[i], DOWN);
        if (problem) return problem;
      }
      return "";
    });
    // Every page shows r.error. These are the messages it had before failed results also carried detail.
    await check("messages: each status keeps its text, and the server's words travel in detail", async function () {
      var said = "Server words.";
      var table = [[401, said, "Missing or wrong API key"], [404, said, said], [404, "", "Not found"], [409, said, said], [409, "", "That change conflicts with the current data"],
        [422, said, "Those values are out of range"], [429, said, "Too many requests, wait a moment"], [500, said, DOWN], [503, said, said], [503, "", DOWN],
        [400, said, said], [400, "", "The server did not accept that request"]];
      for (var i = 0; i < table.length; i++) {
        var t = table[i], r = await answered(t[0], JSON.stringify({ detail: t[1] }));
        var problem = fails(r, t[0], t[2]) || (r.detail === t[1] ? "" : "detail was " + r.detail);
        if (problem) return t[0] + ": " + problem;
      }
      return "";
    });
    frame.remove();

    // The API key rule (FR-MW-4), seen on the wire: another server-mode copy of js/api.js, with a fetch that records each
    // request. Only writes carry the key; a POST that only works something out is a read.
    var KEY = "smoke-key-not-real";
    var wire = document.createElement("iframe");
    wire.hidden = true;
    wire.srcdoc = "<scr" + 'ipt>window.SHELFWATCH={apiBase:"",apiKey:"' + KEY + '"};window.sent=[];' +
      'window.fetch=function(url,init){window.sent.push({url:String(url),method:init.method,headers:init.headers,body:init.body||""});' +
      'return Promise.resolve(new Response("{}",{status:200}))};</scr' + "ipt>" +
      "<scr" + 'ipt src="../js/api.js"></scr' + "ipt>";
    await new Promise(function (r) { wire.onload = r; document.body.appendChild(wire); });
    var W = wire.contentWindow;
    var READS = { getHealth: [], getDisclaimer: [], getModelInfo: [], getProducts: [], getForecast: [pid], getMetrics: [], getErrorAnalysis: [],
      getIntelligence: [], getIntelligenceFor: [pid], getInventory: [], getOrders: [{ status: "Pending" }], getLineage: [], getFeatureAnalysis: [],
      getTuning: [], getEvaluation: [], getBacktest: [pid], getExplain: [pid], getLogs: [], getPlans: [],
      getPredictionHistory: [200], getTransactions: [pid, "2011-11-28"] };
    var READ_POSTS = { predict: [{ product_id: pid }], predictCustom: [{ recent_units: [] }], getRisk: [{}], simulate: [{}], getSensitivity: [{}] };
    var WRITES = { putInventory: ["PUT", [pid, { on_hand: 1 }]], deleteInventory: ["DELETE", [pid]], createOrder: ["POST", [{ product_id: pid, quantity: 1 }]],
      patchOrder: ["PATCH", [1, { status: "Approved" }]], deleteOrder: ["DELETE", [1]], generatePlan: ["POST", []],
      patchPlan: ["PATCH", [1, { status: "Approved" }]] };
    async function sentBy(name, args) {
      W.sent.length = 0;
      await W.ShelfApi[name].apply(null, args);
      if (W.sent.length !== 1) throw new Error(name + " sent " + W.sent.length + " requests");
      return W.sent[0];
    }
    function keyOf(req) { var h = Object.keys(req.headers).filter(function (k) { return k.toLowerCase() === "x-api-key"; }); return h.length ? req.headers[h[0]] : null; }
    function leaks(req) { return req.url.indexOf(KEY) >= 0 || req.body.indexOf(KEY) >= 0; }

    await check("key rule: every ShelfApi function is covered", async function () {
      var known = Object.keys(READS).concat(Object.keys(READ_POSTS), Object.keys(WRITES)).sort().join(), have = Object.keys(W.ShelfApi).sort().join();
      return known === have ? "" : "the client has " + have;
    });
    await check("key rule: no GET carries the key", async function () {
      var wrong = [];
      for (var name in READS) {
        var q = await sentBy(name, READS[name]);
        if (q.method !== "GET" || keyOf(q) !== null || leaks(q)) wrong.push(name + " " + q.method);
      }
      return wrong.join(", ");
    });
    await check("key rule: no read-only POST carries the key", async function () {
      var wrong = [];
      for (var name in READ_POSTS) {
        var q = await sentBy(name, READ_POSTS[name]);
        if (q.method !== "POST" || keyOf(q) !== null || leaks(q)) wrong.push(name + " " + q.method);
      }
      return wrong.join(", ");
    });
    for (var write in WRITES) {
      await check("key rule: " + write + " sends " + WRITES[write][0] + " with the key header only", async function () {
        var q = await sentBy(write, WRITES[write][1]);
        if (q.method !== WRITES[write][0]) return "method " + q.method;
        if (keyOf(q) !== KEY) return "X-API-Key header was " + keyOf(q);
        return leaks(q) ? "the key is in the address or the body" : "";
      });
    }
    wire.remove();

    return allPassed;
  };
})();
