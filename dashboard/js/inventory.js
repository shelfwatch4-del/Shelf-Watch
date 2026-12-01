/* Inventory manager: edit stock, raise and move purchase orders, run the weekly plan, with risk refreshed in place after
   every successful write. All data comes from ShelfApi (js/api.js). Writes are sent once and never
   retried; a busy flag blocks a second submit while one is in flight. Built with the kit (Shelf.ui,
   Shelf.pict), so inventory.html has body.kit. Risk, actions and cover are the API's: none is worked out here. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber, U = Shelf.ui, P = Shelf.pict;
  var KEY_STORE = "shelfwatch-api-key";   // sessionStorage: lasts for this browser tab only
  var VIEW_STORE = "shelfwatch-orders-view"; // localStorage: "board" or "table"
  var LEAD_MIN = 1, LEAD_MAX = 6;
  var SL_MIN = 0.8, SL_MAX = 0.99;
  var COVER_MAX = 8;                      // weeks: the full width of a cover bar

  var RISK_WORDS = { HIGH: "High risk", MEDIUM: "Medium risk", LOW: "Low risk" };
  var RISK_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3 };

  // One table drives which order buttons are enabled and what the title says when they are not.
  var OPS = {
    approve: { label: "Approve", from: ["Pending"], to: "Approved",
      why: { Approved: "Already approved", Received: "Received orders cannot be approved", Cancelled: "Cancelled orders cannot be approved" } },
    receive: { label: "Receive", from: ["Approved"], to: "Received",
      why: { Pending: "Approve the order first", Received: "Already received", Cancelled: "Cancelled orders cannot be received" } },
    cancel: { label: "Cancel", from: ["Pending", "Approved"], to: "Cancelled",
      why: { Received: "Received orders cannot be cancelled", Cancelled: "Already cancelled" } },
    delete: { label: "Delete", from: ["Pending", "Cancelled"], to: null,
      why: { Approved: "Only Pending or Cancelled orders can be deleted", Received: "Only Pending or Cancelled orders can be deleted" } }
  };
  var OP_ORDER = ["approve", "receive", "cancel", "delete"];
  var NO_ORDERS = "No purchase orders yet";
  var COLUMNS = ["Pending", "Approved", "Received", "Cancelled"];
  var PLAN_EXISTS = "A draft plan already exists for this week. Approve or cancel it first.";
  var PLAN_STALE = "This plan is no longer a draft, so it cannot be changed. The latest plans are shown.";
  var PLAN_WAIT = "Approve it first; Receive appears next."; // on a Pending order that came from a plan

  var root = document.getElementById("page-content");
  var cfg = window.SHELFWATCH = window.SHELFWATCH || { apiBase: "", apiKey: "" };
  var isMock = cfg.apiBase === "mock";

  var names = {};        // product_id -> description
  var items = [];        // latest risk items, API order
  var riskById = {};
  var riskParams = {};   // the settings the API used where a product has no saved ones
  var records = [];      // saved stock records
  var invById = {};      // the same, by product (lead time and service level for the edit form)
  var orders = [];
  var plans = [];        // newest first
  var planOf = {};       // order id -> the plan that made it
  var busy = false;
  var refocus = null;
  var lastWrite = null;  // "14:05" of the last successful write in this tab
  var sigs = {};         // product_id -> what its stock row last showed
  var orderSigs = {};    // order id -> the same
  var editor = null;     // the open edit form
  var view = savedView();
  var cancelledOpen = false;

  var ui = {};           // the parts that follow the data
  var statusEl, alertEl, keyInput, keyNote, createForm, createBtn, productSel, qtyField, noteInput, fProduct;

  /* ---------- API key (kept per tab, never written to config.js) ---------- */

  function readKey() {
    if (memoryKey !== null) return memoryKey; // saved or cleared here: the same value cfg.apiKey sends
    try { return window.sessionStorage.getItem(KEY_STORE) || ""; } catch (e) { return ""; }
  }
  var memoryKey = null;
  function storeKey(v) {
    memoryKey = v;
    try { if (v) window.sessionStorage.setItem(KEY_STORE, v); else window.sessionStorage.removeItem(KEY_STORE); } catch (e) { /* storage blocked */ }
    cfg.apiKey = v;
  }
  (function initKey() {
    var stored = readKey();
    if (stored) cfg.apiKey = stored;
    else if (!isMock) cfg.apiKey = ""; // outside mock mode the config.js placeholder is not a real key
  })();

  function keyState() {
    var stored = readKey();
    if (stored) return "A key is saved for this tab.";
    if (isMock && cfg.apiKey) return "Mock mode: the demo key is in use.";
    return "No key set. Saving changes will fail until you enter one.";
  }

  /* ---------- small helpers ---------- */

  function describe(id) { return names[id] ? id + " " + names[id] : id; }

  function safeId(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, "_"); }

  function q(v) { return window.CSS && CSS.escape ? CSS.escape(String(v)) : String(v).replace(/"/g, '\\"'); }

  function missing(v) { return v === null || v === undefined || v === ""; }

  function parseNonNegative(raw, label) {
    var t = String(raw).trim();
    if (t === "") return { error: label + " is required" };
    if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return { error: /^-/.test(t) ? "Cannot be negative" : "Enter a number, for example 12" };
    return { value: Number(t) };
  }

  // control: what to show for the input when it sits inside something else (the stepper).
  function field(id, label, input, control) {
    var hook = input.getAttribute("data-test");
    var err = el("p", { class: "iv-err", id: id + "-err", role: "alert", "data-test": hook ? hook + "-err" : null });
    return { wrap: el("div", { class: "iv-fld" }, [el("label", { for: id, text: label }), control || input, err]), input: input, err: err };
  }

  function setError(f, message) {
    f.err.textContent = message || "";
    if (message) f.input.setAttribute("aria-invalid", "true"); else f.input.removeAttribute("aria-invalid");
    f.input.setAttribute("aria-describedby", f.input.id + "-err");
    f.wrap.classList.toggle("bad", !!message);
  }

  function submitButton(text, test, kind) {
    var b = U.button({ kind: kind, text: text, test: test });
    b.type = "submit";
    return b;
  }

  // A button the delegated click handlers recognise by data-act.
  function actButton(act, options) {
    var b = U.button(Object.assign({ test: "act-" + act }, options));
    b.dataset.act = act;
    return b;
  }

  function rowButton(act, label, aria, disabled, why) {
    return actButton(act, { kind: "small", text: label, disabled: disabled, title: disabled ? why : null,
      label: disabled && why ? aria + " (unavailable: " + why + ")" : aria });
  }

  function productCell(id, name) { return el("span", { class: "iv-prod" }, [U.code(id), el("span", { text: name })]); }

  /* ---------- messages ---------- */

  function say(text) { alertEl.textContent = ""; statusEl.textContent = text; }
  function warn(text) { statusEl.textContent = ""; alertEl.textContent = text; }

  // say409: plain words for a conflict, where the page knows better than the server's sentence.
  function friendly(r, say409) {
    if (r.status === 401) return "The API key is missing or wrong. Enter it in the key box above.";
    if (r.status === 409) return say409 || (r.error || "That change conflicts with the current data").replace(/\.+$/, "") + ". The tables have been refreshed.";
    if (r.status === 422) return "Those values are out of range. Check the highlighted fields.";
    if (r.status === 0 || r.status >= 500) return "The server did not confirm the change, so it may or may not have been saved. Refresh the page to check before trying again.";
    return r.error || "The server did not accept that request.";
  }

  /* ---------- data ---------- */

  function setData(risk, inventory, orderList, planList) {
    items = risk.items;
    riskParams = risk.params || {};
    riskById = {};
    items.forEach(function (i) { riskById[i.product_id] = i; });
    records = inventory;
    invById = {};
    inventory.forEach(function (r) { invById[r.product_id] = r; });
    orders = orderList.slice().sort(function (a, b) { return b.id - a.id; });
    plans = planList.slice().sort(function (a, b) { return b.id - a.id; });
    planOf = {};
    plans.forEach(function (p) { p.orders.forEach(function (line) { if (line.id !== null) planOf[line.id] = p.id; }); });
  }

  async function fetchAll() {
    var out = await Promise.all([ShelfApi.getRisk({}), ShelfApi.getInventory(), ShelfApi.getOrders(), ShelfApi.getPlans()]);
    var bad = out.filter(function (r) { return !r.ok; })[0];
    if (bad) return { ok: false, error: bad.error };
    return { ok: true, risk: out[0].data, inventory: out[1].data, orders: out[2].data, plans: out[3].data };
  }

  // Re-fetch everything and update the page in place. Never throws.
  async function refresh() {
    var r = await fetchAll();
    if (!r.ok) return r;
    setData(r.risk, r.inventory, r.orders, r.plans);
    syncStats();
    syncStock();
    syncOrders();
    syncPlan();
    return { ok: true };
  }

  function levels() {
    var m = {};
    items.forEach(function (i) { m[i.product_id] = i.risk_level; });
    return m;
  }

  function riskNote(pid, before) {
    var now = riskById[pid];
    if (!now || !before[pid]) return "";
    if (now.risk_level === before[pid]) return " Risk for " + pid + " stays " + RISK_WORDS[now.risk_level].toLowerCase() + ".";
    return " Risk for " + pid + " changed from " + RISK_WORDS[before[pid]].toLowerCase() + " to " + RISK_WORDS[now.risk_level].toLowerCase() + ".";
  }

  /* ---------- write wrapper: one request, never retried ---------- */

  function setBusy(b) {
    busy = b;
    root.classList.toggle("is-busy", b);
    root.setAttribute("aria-busy", b ? "true" : "false");
    [].forEach.call(root.querySelectorAll("button[type=submit]"), function (btn) { btn.disabled = b; });
  }

  function clock() {
    var d = new Date();
    return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }

  // opts: ok(result, before) -> message; after(result) runs before the refresh; unsure = message for a network error;
  // say409 = message for a conflict.
  async function write(call, opts) {
    if (busy) return null;
    setBusy(true);
    var before = levels();
    var r = await call();
    if (!r.ok) {
      var problem = r.status === 0 && opts.unsure ? opts.unsure : friendly(r, opts.say409);
      warn(problem);
      if (r.status === 401 || r.status === 409) U.toast(problem, "error", true); // quiet: the alert line announces it
      if (r.status === 409 || r.status === 404 || r.status === 0 || r.status >= 500) await refresh();
      setBusy(false);
      if (r.status === 401) { refocus = null; keyInput.focus(); }
      else if (opts.failFocus) { refocus = null; opts.failFocus(); }
      else runRefocus();
      return r;
    }
    lastWrite = clock();
    if (opts.after) opts.after(r);
    var f = await refresh();
    if (f.ok) {
      var message = opts.ok(r, before);
      say(message);
      U.toast(message, "ok", true); // quiet: the status line has just announced the same words
    } else {
      warn("The change was saved, but the latest figures could not be loaded (" + (f.error || "unknown error") + "). Reload the page to see them.");
      U.toast("Saved. The latest figures could not be loaded.", "warn", true);
    }
    setBusy(false);
    runRefocus();
    return r;
  }

  function runRefocus() { var f = refocus; refocus = null; if (f) f(); }

  function rowOf(host, hook, id) { return host.querySelector('[data-test="' + hook + '"][data-id="' + q(id) + '"]'); }

  // Back to the button that was used, wherever the row is shown now. In a closed column, to that column's title.
  function focusRow(host, hook, id, act, fallback) {
    return function () {
      var row = rowOf(host, hook, id);
      var closed = row && row.closest("details:not([open])");
      if (closed) { closed.querySelector("summary").focus(); return; }
      var btn = row && (row.querySelector('button[data-act="' + q(act) + '"]:not(:disabled)') || row.querySelector("button:not(:disabled)"));
      if (btn) btn.focus(); else if (fallback) fallback.focus();
    };
  }

  function flash(node) {
    node.classList.add("flash");
    setTimeout(function () { node.classList.remove("flash"); }, 1800);
  }

  // A card with the page's spacing and its own hook.
  function block(hook, options) {
    var card = U.card(options);
    card.classList.add("iv-block");
    card.setAttribute("data-test", hook);
    card.title3 = card.querySelector("h3");
    card.title3.setAttribute("tabindex", "-1");
    return card;
  }

  /* ---------- stat strip ---------- */

  function openOrders() { return orders.filter(function (o) { return o.status === "Pending" || o.status === "Approved"; }); }
  function unitsOnOrder() { return items.reduce(function (sum, i) { return sum + (Number(i.on_order) || 0); }, 0); }
  function countRisk(levelsWanted) { return items.filter(function (i) { return levelsWanted.indexOf(i.risk_level) >= 0; }).length; }

  // After a write in this tab: its time. Before that: the newest saved record, with the time as the API wrote it (no time
  // zone change). A delete leaves no record behind, which is why the two differ.
  function lastChange() {
    if (lastWrite) return { value: lastWrite, note: "In this tab" };
    var newest = records.concat(orders).map(function (r) { return String(r.updated_at || ""); }).sort().pop();
    if (!newest || newest.length < 16) return { value: "None", note: "No saved records" };
    return { value: newest.slice(11, 16), note: "Newest saved record, " + Shelf.formatDate(newest.slice(0, 10)) };
  }

  // The figures count up once; a redrawn strip shows them at once.
  function syncStats() {
    var still = !!ui.stats, change = lastChange();
    var strip = U.statStrip([
      { label: "Below reorder point", icon: "alert", value: countRisk(["HIGH", "MEDIUM"]), unit: "products", note: "High or medium risk, of " + fmt(items.length), accent: true, still: still },
      { label: "Open orders", icon: "clip", value: openOrders().length, note: "Pending or approved", still: still },
      { label: "Units on order", icon: "boxes", value: unitsOnOrder(), unit: "units", note: "In open orders", still: still },
      { label: "Last change", icon: "clock", value: change.value, note: change.note, still: still }
    ]);
    strip.classList.add("iv-block");
    if (ui.stats) ui.stats.replaceWith(strip);
    ui.stats = strip;
  }

  /* ---------- stock ledger ---------- */

  function isUserSource(i) { return i.on_hand_source !== "simulated"; }

  // The settings behind a product's risk: its saved record, else what the API used for everyone else.
  function leadOf(i) { var r = invById[i.product_id]; return r ? r.lead_time_weeks : riskParams.lead_time_weeks; }
  function serviceOf(i) { var r = invById[i.product_id]; return r ? r.service_level : riskParams.service_level; }

  function stockSig(i) { return [i.forecast_weekly, i.on_hand, i.on_hand_source, i.risk_level, i.action, i.days_of_cover, leadOf(i)].join("|"); }

  function stockColumns() {
    return [
      { key: "product_id", label: "Product", type: "name", render: function (v, i) { return productCell(v, i.description || names[v] || ""); } },
      { key: "forecast_weekly", label: "Forecast (units)", type: "num", title: "Forecast for next week, in units." },
      { key: "on_hand", label: "On hand (units)", type: "num" },
      { key: "days_of_cover", label: "Cover", title: "Weeks of cover on a scale of 0 to " + COVER_MAX + " weeks. The mark is the lead time.",
        render: function (v, i) {
          // Cover is below the lead time exactly when the API calls the risk high (SRS 6.2), so its class decides the red.
          return U.coverBar({ weeks: missing(v) || v >= 999 ? null : v / 7, lead: leadOf(i), max: COVER_MAX, below: i.risk_level === "HIGH" });
        } },
      { key: "risk_level", label: "Risk", sort: function (i) { return RISK_RANK[i.risk_level]; }, render: function (v) { return U.risk(v); } },
      { key: "action", label: "Action", render: function (v) { return U.stamp(v, { small: true }); } },
      { key: "on_hand_source", label: "Stock source", render: function (v, i) { return isUserSource(i) ? "Your entry" : "Simulated"; } },
      { key: "tools", label: "Change", sort: false, render: function (v, i) {
        var id = i.product_id;
        return el("span", { class: "iv-tools" }, [
          rowButton("edit", "Edit stock", "Edit stock for " + id, false),
          rowButton("reset", "Reset to simulated", "Reset " + id + " to simulated stock", !isUserSource(i), "Already simulated")
        ]);
      } }
    ];
  }

  // A headline count is a live region: written only when it changes, so it is not read out again for nothing.
  function headline(test, text) { return el("p", { class: "headline", "data-test": test, "aria-live": "polite", "aria-atomic": "true", text: text }); }
  function retell(node, text) { if (node.textContent !== text) node.textContent = text; }

  function stockHeadline() {
    if (!items.length) return "No stock to show yet.";
    var high = countRisk(["HIGH"]);
    if (!high) return "No product has less stock than its forecast demand over the lead time.";
    return fmt(high) + " of " + fmt(items.length) + " products " + (high === 1 ? "has" : "have") + " less stock than the forecast demand over the lead time.";
  }

  /* The search box and the risk chips only choose which rows are drawn: the headline and the figures cover every product. */

  var query = "", risks = [];

  // The row being edited always stays, so its open form is never filtered away.
  function shownStock() {
    var want = query.trim().toLowerCase();
    return items.filter(function (i) {
      if (editor && editor.dataset.id === i.product_id) return true;
      if (risks.length && risks.indexOf(i.risk_level) < 0) return false;
      return !want || (i.product_id + " " + (i.description || names[i.product_id] || "")).toLowerCase().indexOf(want) >= 0;
    });
  }

  // What the empty ledger says: nothing came back at all, or the search and chips hide every row.
  var stockEmpty = {};
  function sayEmpty() {
    Object.assign(stockEmpty, items.length
      ? { title: "No products match", text: "Clear the search or the risk filter.", action: { text: "Clear filters", onClick: function () { ui.clearFilters(); } } }
      : { title: "No stock to show", text: "The risk check returned no products.", action: null });
  }

  function filterStock() { sayEmpty(); ui.stock.update(shownStock(), items.length); }

  function stockFilter() {
    var search = U.search({ label: "Search stock", placeholder: "Code or description", onInput: function (v) { query = v; filterStock(); } });
    var chips = U.filterChips({
      label: "Filter the stock by risk",
      items: ["HIGH", "MEDIUM", "LOW"].map(function (k, n) { return { key: k, label: RISK_WORDS[k], glyph: el("span", { class: "hm-gl " + k }, Shelf.icon(["tri", "dia", "dot"][n])) }; }),
      onChange: function (keys) { risks = keys; filterStock(); }
    });
    ui.clearFilters = function () { query = search.input.value = ""; risks = []; chips.set(risks); filterStock(); search.input.focus(); };
    return el("div", { class: "iv-filter", "data-test": "stock-filter" }, [search, chips]);
  }

  function rememberStock() {
    sigs = {};
    items.forEach(function (i) { sigs[i.product_id] = stockSig(i); });
  }

  function stockCard() {
    rememberStock();
    sayEmpty();
    ui.stock = U.ledger({
      columns: stockColumns(), rows: items, total: items.length, countLabel: "products", rowKey: "product_id", naturalSort: true,
      caption: "Stock, forecast, cover, risk and recommended action for every product",
      empty: stockEmpty,
      rowAttrs: function (i) { return { "data-test": "stock-row", dataset: { sig: stockSig(i) } }; }
    });
    ui.stockHeadline = headline("stock-headline", stockHeadline());
    var card = ui.stockCard = block("stock-panel", {
      loc: "V2-01", title: "Stock ledger", source: "MySQL and CSV", sourceTables: ["inventory_levels", "next_week_forecast.csv"],
      body: [ui.stockHeadline, el("p", { class: "hint iv-lead", text: "Forecast is for next week. Edit stock to enter what is really on the shelf; the risk badge updates straight away." }), stockFilter(), ui.stock]
    });
    card.classList.add("iv-stock");
    card.addEventListener("click", onStockClick);
    card.addEventListener("submit", onStockSubmit);
    return card;
  }

  function syncStock() {
    var changed = items.filter(function (i) { return sigs[i.product_id] !== stockSig(i); }).map(function (i) { return i.product_id; });
    filterStock();
    changed.forEach(function (id) {
      var row = rowOf(ui.stockCard, "stock-row", id);
      if (row) flash(row);
    });
    rememberStock();
    retell(ui.stockHeadline, stockHeadline());
    if (editor) editor.preview();
  }

  function closeEdit() {
    ui.stock.collapse();
    editor = null;
  }

  function editForm(i) {
    var id = i.product_id, sid = safeId(id), inv = invById[id];
    var onHand = Math.round(inv ? inv.on_hand : i.on_hand);
    var lead = inv ? inv.lead_time_weeks : 1;
    var sl = inv ? inv.service_level : 0.95;

    var leadOpts = [];
    for (var n = LEAD_MIN; n <= LEAD_MAX; n++) leadOpts.push(n);
    if (leadOpts.indexOf(lead) < 0) leadOpts.push(lead); // keep a stored value the list cannot show, never change it silently
    var leadSel = el("select", { id: "e-" + sid + "-lead", class: "select", "data-test": "edit-lead" }, leadOpts.map(function (n) {
      return el("option", { value: n, selected: n === lead, text: n + (n === 1 ? " week" : " weeks") + (n < LEAD_MIN || n > LEAD_MAX ? " (stored)" : "") });
    }));
    var onInput = el("input", { id: "e-" + sid + "-on", class: "input", "data-test": "edit-on-hand", type: "text", inputmode: "numeric", autocomplete: "off", value: String(onHand) });
    var fOn = field("e-" + sid + "-on", "Stock on hand (units)", onInput, U.stepper(onInput, { label: "Stock on hand", test: "edit-on-hand" }));
    var fLead = field("e-" + sid + "-lead", "Lead time", leadSel);
    var fSl = field("e-" + sid + "-sl", "Service level (0.80 to 0.99)", el("input", { id: "e-" + sid + "-sl", class: "input", "data-test": "edit-service", type: "text", inputmode: "decimal", autocomplete: "off", value: String(sl) }));

    var gauge = el("div", { "data-test": "preview-gauge" });
    var caption = el("p", { class: "hint", "data-test": "preview-note" });
    var shown = null;
    var form = el("form", { class: "iv-edit", "data-id": id, "data-test": "edit-form", novalidate: true, "aria-label": "Edit stock for " + id }, [
      el("div", { class: "iv-edit-fields" }, [
        el("div", { class: "iv-fields" }, [fOn.wrap, fLead.wrap, fSl.wrap]),
        el("p", { class: "hint", text: inv ? "Saving updates your stock entry for this product." : "Saving replaces the simulated stock with the value you enter." }),
        el("div", { class: "btn-row" }, [submitButton("Save stock", "save-edit", "primary"), actButton("cancel-edit", { text: "Cancel", test: "act-cancel-edit" })])
      ]),
      el("div", { class: "iv-preview" }, [el("span", { class: "micro", text: "Preview" }), gauge, caption])
    ]);

    // The gauge follows the typed figure. The API's risk colour and its two lines belong to the saved figures, so the
    // colour is dropped once any figure differs and the lines once the lead time or service level does.
    form.preview = function () {
      var now = riskById[id], typed = parseNonNegative(onInput.value, "Stock on hand");
      if (!now || typed.error) {
        shown = null;
        gauge.replaceChildren(el("p", { class: "hint", text: "Enter a number to see the preview." }));
        caption.textContent = "";
        return;
      }
      var unchanged = typed.value === Math.round(now.on_hand) || typed.value === now.on_hand;
      var sameSettings = Number(leadSel.value) === leadOf(now) && Number(fSl.input.value) === serviceOf(now);
      var spec = {
        onHand: unchanged ? now.on_hand : typed.value, risk: unchanged && sameSettings ? now.risk_level : null,
        needed: sameSettings ? now.forecast_lead_time : null, reorderPoint: sameSettings ? now.reorder_point : null, height: 180
      };
      var key = JSON.stringify(spec);
      if (key !== shown) {
        shown = key;
        gauge.replaceChildren(P.binGauge(spec));
        if (spec.risk) gauge.prepend(el("p", { "data-test": "preview-risk" }, U.risk(spec.risk))); // the word and shape of the fill colour
      }
      caption.textContent = (sameSettings ? "Lines are for the saved lead time and service level. " : "The lines are hidden: they belong to the saved lead time and service level. ") +
        "Risk is worked out again when you save.";
    };

    // Returns the request body, or null after marking the fields that are wrong.
    form.validate = function () {
      var ok = true, body = {};
      var o = parseNonNegative(fOn.input.value, "Stock on hand");
      if (o.error) { setError(fOn, o.error); ok = false; } else { setError(fOn, ""); body.on_hand = o.value; }
      var l = Number(leadSel.value);
      if (!Number.isInteger(l) || l < LEAD_MIN || l > LEAD_MAX) { setError(fLead, "Choose " + LEAD_MIN + " to " + LEAD_MAX + " weeks"); ok = false; }
      else { setError(fLead, ""); body.lead_time_weeks = l; }
      var s = parseNonNegative(fSl.input.value, "Service level");
      if (s.error) { setError(fSl, s.error); ok = false; }
      else if (s.value < SL_MIN || s.value > SL_MAX) { setError(fSl, "Use a value from 0.80 to 0.99"); ok = false; }
      else { setError(fSl, ""); body.service_level = s.value; }
      return ok ? body : null;
    };
    form.addEventListener("input", function (e) {
      if (e.target.getAttribute("aria-invalid") === "true") form.validate();
      form.preview();
    });
    form.preview();
    return form;
  }

  function openEdit(id) {
    var i = riskById[id];
    if (!i) return;
    closeEdit();
    editor = editForm(i);
    ui.stock.expand(id, editor, { "data-test": "edit-row", dataset: { edit: id } });
    editor.querySelector("input").focus();
  }

  function onStockClick(e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn || busy || btn.disabled) return;
    var act = btn.dataset.act;
    var tr = btn.closest("tr");
    if (act === "cancel-edit") {
      var eid = tr.dataset.edit;
      closeEdit();
      focusRow(ui.stockCard, "stock-row", eid, "edit", ui.stockCard.title3)();
      return;
    }
    var id = tr.dataset.id;
    if (act === "edit") return openEdit(id);
    if (act === "reset") {
      if (!window.confirm("Reset " + describe(id) + " to simulated stock? The stock, lead time and service level you saved for this product will be removed.")) return;
      refocus = focusRow(ui.stockCard, "stock-row", id, "edit", ui.stockCard.title3);
      write(function () { return ShelfApi.deleteInventory(id); }, {
        ok: function (r, before) { return id + " is back to simulated stock." + riskNote(id, before); }
      });
    }
  }

  function onStockSubmit(e) {
    e.preventDefault();
    var form = e.target, tr = form.closest("tr");
    if (busy || !tr || !tr.dataset.edit) return;
    var id = tr.dataset.edit;
    var body = form.validate();
    if (!body) { var bad = form.querySelector('[aria-invalid="true"]'); if (bad) bad.focus(); return; }
    refocus = focusRow(ui.stockCard, "stock-row", id, "edit", ui.stockCard.title3);
    // A failed save keeps the form open with the user's values so they can fix and retry.
    write(function () { return ShelfApi.putInventory(id, body); }, {
      failFocus: function () { var s = form.querySelector("button[type=submit]"); if (s) s.focus(); },
      after: closeEdit,
      ok: function (r, before) { return "Stock for " + id + " saved: " + fmt(body.on_hand) + " units on hand." + riskNote(id, before); }
    });
  }

  /* ---------- purchase orders ---------- */

  function orderSig(o) { return [o.id, o.product_id, o.quantity, o.supplier_note, o.status, o.updated_at].join("|"); }

  function canDo(act, status) { return OPS[act].from.indexOf(status) >= 0; }

  // The table shows all four buttons, each disabled one with its reason; a docket shows only the allowed ones.
  function orderButtons(o, allowedOnly) {
    return OP_ORDER.filter(function (act) { return !allowedOnly || canDo(act, o.status); }).map(function (act) {
      var ok = canDo(act, o.status);
      return rowButton(act, OPS[act].label, OPS[act].label + " order " + o.id, !ok, OPS[act].why[o.status] || "Not available for a " + o.status + " order");
    });
  }

  function updated(o) { return el("span", { title: o.updated_at || "", text: Shelf.formatDate(o.updated_at) }); }

  function orderTable() {
    return U.ledger({
      columns: [
        { key: "id", label: "ID", type: "num" },
        { key: "product_id", label: "Product", type: "name", render: function (v) { return productCell(v, names[v] || ""); } },
        { key: "quantity", label: "Quantity (units)", type: "num" },
        { key: "supplier_note", label: "Note", render: function (v) { return el("span", { class: "iv-note", text: v || "" }); } },
        { key: "status", label: "Status", render: function (v) { return U.orderStatus(v); } },
        { key: "updated_at", label: "Updated", render: function (v, o) { return updated(o); } },
        { key: "tools", label: "Change", sort: false, render: function (v, o) { return el("span", { class: "iv-tools" }, orderButtons(o, false)); } }
      ],
      rows: orders, total: orders.length, countLabel: "orders", rowKey: "id", naturalSort: true, caption: "Purchase orders, newest first",
      rowAttrs: function (o) { return { "data-test": "order-row", dataset: { sig: orderSig(o) } }; },
      empty: { title: NO_ORDERS, text: NO_ORDERS + ". Create one below." }
    });
  }

  function orderDocket(o) {
    var plan = planOf[o.id];
    return U.docket({
      code: o.product_id, name: names[o.product_id] || o.product_id, status: U.orderStatus(o.status),
      facts: [["Quantity", fmt(o.quantity) + " units"], ["Order", "No. " + o.id]].concat(plan ? [["Plan", "No. " + plan]] : [], [["Note", o.supplier_note || "None"], ["Updated", updated(o)]]),
      note: plan && o.status === "Pending" ? PLAN_WAIT : null,
      actions: orderButtons(o, true),
      attrs: { "data-test": "order-row", "aria-label": "Order " + o.id + ", " + o.status, dataset: { id: o.id, sig: orderSig(o) } }
    });
  }

  function orderBoard() {
    return U.board({
      label: "Purchase orders by status", describedBy: "iv-board-note",
      columns: COLUMNS.map(function (status) {
        return {
          key: status, title: status, fold: status === "Cancelled", open: cancelledOpen,
          items: orders.filter(function (o) { return o.status === status; }).map(orderDocket),
          empty: orders.length ? "No " + status.toLowerCase() + " orders" : "None"
        };
      })
    });
  }

  function ordersHeadline() {
    var open = openOrders().length;
    if (!orders.length) return "No purchase orders yet.";
    if (!open) return "No open orders.";
    return fmt(open) + (open === 1 ? " open order" : " open orders") + " for " + fmt(unitsOnOrder()) + " units.";
  }

  // Where each order sits, measured from the view, so that page scrolling does not count as movement.
  function places() {
    var found = {}, base = ui.ordersHost.getBoundingClientRect();
    [].forEach.call(ui.ordersHost.querySelectorAll('[data-test="order-row"]'), function (n) {
      var r = n.getBoundingClientRect();
      if (r.width) found[n.dataset.id] = { x: r.left - base.left, y: r.top - base.top, sig: n.dataset.sig };
    });
    return found;
  }

  // A docket that changed slides from where it was to where it is now.
  function slide(before) {
    var after = places();
    Object.keys(after).forEach(function (id) {
      var a = before[id], b = after[id];
      if (!a || a.sig === b.sig || Shelf.motion.reducedMotion()) return;
      var node = rowOf(ui.ordersHost, "order-row", id);
      var z = Shelf.zoomOf(ui.ordersHost), dx = Math.round((a.x - b.x) / z), dy = Math.round((a.y - b.y) / z);
      if (!dx && !dy) return;
      node.dataset.slid = dx + "," + dy;
      node.animate([{ transform: "translate(" + dx + "px," + dy + "px)" }, { transform: "none" }], { duration: 360, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
  }

  function rememberOrders() {
    orderSigs = {};
    orders.forEach(function (o) { orderSigs[o.id] = orderSig(o); });
  }

  // Draws the chosen view. Only that one is in the page, so each order has one set of buttons.
  function drawOrders() {
    var fold = ui.ordersHost.querySelector("details");
    if (fold) cancelledOpen = fold.open;
    ui.table = view === "table" ? orderTable() : null;
    ui.ordersHost.replaceChildren(ui.table || orderBoard());
    // The table says it in its own empty row; the board gets one state above its columns.
    if (!ui.table && !orders.length) ui.ordersHost.prepend(U.state({ kind: "empty", title: NO_ORDERS, text: "Create one below." }));
    ui.boardNote.hidden = view !== "board";
  }

  function syncOrders() {
    var before = view === "board" ? places() : null;
    var changed = orders.filter(function (o) { return orderSigs[o.id] !== orderSig(o); }).map(function (o) { return o.id; });
    if (ui.table) ui.table.update(orders, orders.length); else drawOrders();
    changed.forEach(function (id) {
      var row = rowOf(ui.ordersHost, "order-row", id);
      if (row) flash(row);
    });
    if (before) slide(before);
    rememberOrders();
    retell(ui.ordersHeadline, ordersHeadline());
  }

  function savedView() {
    var v = null;
    try { v = window.localStorage.getItem(VIEW_STORE); } catch (e) { /* storage blocked */ }
    return v === "table" ? "table" : "board";
  }

  function setView(v) {
    view = v;
    try { window.localStorage.setItem(VIEW_STORE, v); } catch (e) { /* storage blocked */ }
    drawOrders();
  }

  function onOrdersClick(e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn || busy || btn.disabled) return;
    var act = btn.dataset.act, id = Number(btn.closest("[data-id]").dataset.id);
    var o = orders.filter(function (x) { return x.id === id; })[0];
    if (!o || !OPS[act] || !canDo(act, o.status)) return;
    var label = "order " + id + " for " + o.product_id + " (" + fmt(o.quantity) + " units)";
    refocus = focusRow(ui.ordersHost, "order-row", id, act, ui.ordersCard.title3);

    if (act === "delete") {
      if (!window.confirm("Delete " + label + "? This cannot be undone.")) return;
      write(function () { return ShelfApi.deleteOrder(id); }, { ok: function () { return "Order " + id + " deleted."; } });
      return;
    }
    if (act === "cancel" && !window.confirm("Cancel " + label + "?")) return;
    var verb = { approve: "approved", receive: "received", cancel: "cancelled" }[act];
    write(function () { return ShelfApi.patchOrder(id, { status: OPS[act].to }); }, {
      ok: function (r, before) {
        var extra = "";
        if (act === "receive" && riskById[o.product_id]) extra = " On hand for " + o.product_id + " is now " + fmt(riskById[o.product_id].on_hand) + " units.";
        return "Order " + id + " " + verb + "." + extra + riskNote(o.product_id, before);
      }
    });
  }

  function ordersCard() {
    var toggle = U.segmented({
      label: "Orders view", value: view, options: [{ value: "board", label: "Board" }, { value: "table", label: "Table" }], onChange: setView
    });
    toggle.setAttribute("data-test", "view-toggle");
    ui.ordersHost = el("div", { "data-test": "orders-view" });
    ui.ordersHeadline = headline("orders-headline", ordersHeadline());
    ui.boardNote = el("p", { class: "hint iv-lead", id: "iv-board-note", "data-test": "board-note", text: "The Table view lists the same orders as a table, with the same actions." });
    ui.viewToggle = toggle;
    var card = ui.ordersCard = block("orders-panel", {
      loc: "V4-01", title: "Purchase orders", sourceTables: "purchase_orders",
      actions: [toggle, U.button({ kind: "small", icon: "down", text: "Export orders to CSV", test: "export-orders", onClick: exportCsv })],
      body: [ui.ordersHeadline, ui.boardNote, ui.ordersHost]
    });
    card.addEventListener("click", onOrdersClick);
    rememberOrders();
    drawOrders();
    return card;
  }

  /* ---------- weekly plan ---------- */

  function counted(n, noun) { return fmt(n) + " " + noun + (n === 1 ? "" : "s"); }
  function weekOf(p) { return "week of " + Shelf.formatDate(p.week_start); }

  function planHeadline() {
    var p = plans[0];
    if (!p) return "No weekly plan yet.";
    var n = p.orders.length, units = p.orders.reduce(function (sum, l) { return sum + l.quantity; }, 0);
    var size = counted(n, "line") + ", " + counted(units, "unit");
    if (p.status === "Cancelled") return "The plan for the " + weekOf(p) + " was cancelled. No orders were created from it.";
    if (p.status === "Approved") return "The plan for the " + weekOf(p) + " is approved: " + size + ".";
    if (!n) return "The draft plan for the " + weekOf(p) + " has no lines: no product needs ordering.";
    return "Draft plan for the " + weekOf(p) + ": " + size + " to order.";
  }

  // A draft's lines carry no action in the API, so the stamp is today's risk check. Afterwards a line shows its status,
  // because the ordered products would then mostly read Hold.
  function planLedger(p) {
    // One carton scale for the whole ticket, from its largest line: a smaller quantity never shows more cartons.
    var per = P.cartonSize(Math.max.apply(null, p.orders.map(function (l) { return l.quantity; }).concat(0)));
    var last = p.status === "Draft"
      ? { key: "action", label: "Action now", sort: false, render: function (v, line) { var i = riskById[line.product_id]; return U.stamp(i && i.action, { small: true }); } }
      : { key: "status", label: "Order status", render: function (v) { return U.orderStatus(v); } };
    var table = U.ledger({
      columns: [
        { key: "product_id", label: "Product", type: "name", render: function (v, line) { return productCell(v, line.description || names[v] || ""); } },
        { key: "quantity", label: "Quantity (units)", type: "num", render: function (v) { return el("span", { class: "iv-qty" }, [el("span", { text: fmt(v) }), P.miniCartons(v, per)]); } },
        last
      ],
      rows: p.orders, total: p.orders.length, countLabel: "lines", rowKey: "product_id", naturalSort: true, caption: "Lines of plan " + p.id,
      rowAttrs: function () { return { "data-test": "plan-line" }; },
      empty: { title: "No lines", text: p.status === "Draft" ? "No product needed ordering when this plan was generated." : "This plan has no order lines." }
    });
    return [table, p.orders.length ? el("p", { class: "hint", "data-test": "carton-legend", text: "1 carton = " + per + " units" }) : null];
  }

  function planTicket(p) {
    var draft = p.status === "Draft", none = !p.orders.length;
    var actions = draft ? [
      actButton("approve-plan", { kind: "primary", text: "Approve plan", disabled: none, title: none ? "No lines to approve" : null }),
      actButton("cancel-plan", { text: "Cancel plan" })
    ] : [];
    if (!none) actions.push(actButton("export-plan", { icon: "down", text: "Export plan to CSV" }));
    return U.ticket({
      title: "Plan No. " + p.id + ", " + weekOf(p), status: U.planStatus(p.status), body: planLedger(p), actions: actions,
      attrs: { "aria-label": "Plan " + p.id + ", " + p.status, dataset: { id: p.id } }
    });
  }

  function planHistory() {
    return U.timeline({
      label: "Plan history, newest first",
      items: plans.map(function (p) {
        return {
          title: Shelf.formatDate(p.created_at), status: U.planStatus(p.status),
          note: "Plan No. " + p.id + ", " + weekOf(p) + ", " + counted(p.orders.length, "line"), attrs: { dataset: { id: p.id } }
        };
      })
    });
  }

  // Redrawn only when what it shows has changed, so that a stock edit does not reset the ledger's sorting for nothing.
  function drawPlan() {
    var p = plans[0];
    var sig = JSON.stringify([plans, p && p.orders.map(function (l) { var i = riskById[l.product_id]; return i && i.action; })]);
    if (sig === ui.planSig) return;
    ui.planSig = sig;
    if (!p) { ui.planHost.replaceChildren(U.state({ kind: "empty", title: "No weekly plan yet", text: "Generate a plan to list what to order this week." })); return; }
    ui.planHost.replaceChildren(planTicket(p), el("h4", { class: "micro", "aria-level": 3, text: "Plan history" }), planHistory());
  }

  function syncPlan() {
    drawPlan();
    retell(ui.planHeadline, planHeadline());
  }

  // Back to the button that was used; if it has gone, to the card's title.
  function focusPlan(act) {
    return function () {
      var b = ui.planCard.querySelector('button[data-act="' + q(act) + '"]:not(:disabled)');
      (b || ui.planCard.title3).focus();
    };
  }

  // The new orders are shown on the Board. The saved choice of view is left as it is.
  function showBoard() {
    if (view === "board") return;
    view = "board";
    ui.viewToggle.set(view);
    drawOrders();
  }

  function onApproved(r) {
    var ids = r.data.orders.map(function (l) { return l.id; });
    if (!ids.length) return;
    showBoard();
    refocus = focusRow(ui.ordersHost, "order-row", Math.max.apply(null, ids), "approve", ui.ordersCard.title3); // the top new docket
  }

  function approvedMessage(r) {
    var made = r.data.orders, pending = made.every(function (l) { return l.status === "Pending"; });
    return "Plan " + r.data.id + " approved: " + counted(made.length, "order") + (pending ? " created as Pending. Approve each one on the board, then receive it." : " created. They are on the board.");
  }

  function onPlanClick(e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn || busy || btn.disabled) return;
    var act = btn.dataset.act, p = plans[0];
    if (act === "export-plan") return exportPlan(p);
    if (act === "cancel-plan" && !window.confirm("Cancel plan No. " + p.id + "? No orders will be created from it.")) return;
    refocus = focusPlan(act);
    if (act === "generate-plan") {
      write(function () { return ShelfApi.generatePlan(); }, {
        say409: PLAN_EXISTS,
        unsure: "No answer from the server, so the plan may or may not have been created. The plans have been refreshed: check before trying again.",
        ok: function (r) { return "Draft plan " + r.data.id + " generated with " + counted(r.data.orders.length, "line") + ". Check it, then approve or cancel it."; }
      });
    } else if (act === "cancel-plan") {
      write(function () { return ShelfApi.patchPlan(p.id, { status: "Cancelled" }); }, {
        say409: PLAN_STALE, ok: function () { return "Plan " + p.id + " cancelled. No orders were created."; }
      });
    } else if (act === "approve-plan") {
      write(function () { return ShelfApi.patchPlan(p.id, { status: "Approved" }); }, { say409: PLAN_STALE, after: onApproved, ok: approvedMessage });
    }
  }

  function planCard() {
    ui.planHost = el("div", { class: "iv-plan", "data-test": "plan-view" });
    ui.planHeadline = headline("plan-headline", planHeadline());
    var card = ui.planCard = block("plan-panel", {
      loc: "V3-01", title: "Weekly plan", sourceTables: ["replenishment_plans", "plan_lines", "purchase_orders"],
      actions: [actButton("generate-plan", { kind: "small", text: "Generate plan" })],
      body: [ui.planHeadline, el("p", { class: "hint iv-lead", text: "A plan lists every product to order now or soon. Approving it creates one Pending order for each line." }), ui.planHost]
    });
    card.addEventListener("click", onPlanClick);
    drawPlan();
    return card;
  }

  /* ---------- create order ---------- */

  // A quantity the form accepts, or null.
  function wholeQuantity(text) {
    var n = Number(text);
    return /^\d+$/.test(text) && Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  function drawCartons() {
    var qty = wholeQuantity(qtyField.input.value.trim());
    if (qty === null) { ui.cartons.replaceChildren(el("p", { class: "hint", text: "Enter a quantity to see it as cartons." })); return; }
    var row = P.cartons(qty);
    ui.cartons.replaceChildren(row, el("p", { class: "hint", "data-test": "carton-caption", text: "1 carton = " + row.per + " units" }));
  }

  function onCreate(e) {
    e.preventDefault();
    if (busy) return;
    var ok = true, body = {};
    if (!productSel.value) { setError(fProduct, "Choose a product"); ok = false; } else { setError(fProduct, ""); body.product_id = productSel.value; }
    var qtxt = qtyField.input.value.trim();
    var qty = wholeQuantity(qtxt);
    if (qty === null) { setError(qtyField, qtxt === "" ? "Quantity is required" : "Enter a whole number above zero, for example 120"); ok = false; }
    else { setError(qtyField, ""); body.quantity = qty; }
    var note = noteInput.value.trim();
    if (note) body.supplier_note = note;
    if (!ok) { var bad = createForm.querySelector('[aria-invalid="true"]'); if (bad) bad.focus(); return; }

    refocus = function () { createBtn.focus(); };
    write(function () { return ShelfApi.createOrder(body); }, {
      unsure: "No answer from the server, so the order may or may not have been saved. The list has been refreshed: check it before trying again.",
      after: function () { qtyField.input.value = ""; noteInput.value = ""; drawCartons(); },
      ok: function (r) { return "Order " + r.data.id + " created for " + describe(body.product_id) + ": " + fmt(body.quantity) + " units, Pending."; }
    });
  }

  function createCard(products) {
    productSel = el("select", { id: "o-product", class: "select", "data-test": "order-product" }, [el("option", { value: "", text: "Choose a product..." })].concat(products.map(function (p) {
      return el("option", { value: p.product_id, text: p.product_id + " - " + p.description });
    })));
    fProduct = field("o-product", "Product", productSel);
    var qty = el("input", { id: "o-qty", class: "input", "data-test": "order-qty", type: "text", inputmode: "numeric", autocomplete: "off" });
    qtyField = field("o-qty", "Quantity (units)", qty, U.stepper(qty, { label: "Quantity", min: 1, test: "order-qty" }));
    noteInput = el("input", { id: "o-note", class: "input", "data-test": "order-note", type: "text", autocomplete: "off" });
    var fNote = field("o-note", "Note for the supplier (optional)", noteInput);
    createBtn = submitButton("Create order", "create-order", "primary");
    ui.cartons = el("div", { class: "iv-cartons", "data-test": "carton-preview" });
    createForm = el("form", { class: "iv-create", novalidate: true, "aria-label": "Create purchase order" }, [
      el("div", { class: "iv-fields" }, [fProduct.wrap, qtyField.wrap, fNote.wrap]),
      ui.cartons,
      el("div", { class: "btn-row" }, [createBtn])
    ]);
    createForm.addEventListener("submit", onCreate);
    createForm.addEventListener("input", function (e) {
      if (e.target.getAttribute("aria-invalid") === "true") e.target.removeAttribute("aria-invalid");
      if (e.target === qty) drawCartons();
    });
    drawCartons();
    var card = block("create-panel", { loc: "V5-01", title: "Create order", source: false, body: createForm });
    card.classList.add("iv-docket");
    return card;
  }

  /* ---------- CSV export ---------- */

  // Quotes fields, doubles quotes, and defuses cells a spreadsheet would read as a formula.
  function csvCell(v) {
    var s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function saveCsv(file, cols, rows) {
    var lines = [cols.join(",")].concat(rows.map(function (row) {
      return cols.map(function (c) { return csvCell(row[c]); }).join(",");
    }));
    var blob = new Blob(["﻿" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = el("a", { href: url, download: file });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function exportCsv() {
    if (!orders.length) { warn("There are no orders to export yet."); return; }
    var rows = orders.slice().sort(function (a, b) { return a.id - b.id; }).map(function (o) { return Object.assign({}, o, { description: names[o.product_id] }); });
    saveCsv("shelfwatch-orders-" + new Date().toISOString().slice(0, 10) + ".csv",
      ["id", "product_id", "description", "quantity", "supplier_note", "status", "created_at", "updated_at"], rows);
    say("Exported " + counted(orders.length, "order") + " to CSV.");
  }

  // The columns of FR-W-4. Built here, not taken from the server's export, so that formula cells are defused.
  function exportPlan(p) {
    var rows = p.orders.map(function (l) { return Object.assign({}, l, { description: l.description || names[l.product_id] }); });
    saveCsv("shelfwatch-plan-" + p.id + ".csv", ["product_id", "description", "quantity", "status"], rows);
    say("Exported plan " + p.id + " (" + counted(rows.length, "line") + ") to CSV.");
  }

  /* ---------- page ---------- */

  function keyCard() {
    keyInput = el("input", { id: "api-key", class: "input", "data-test": "api-key", type: "password", autocomplete: "off", spellcheck: "false", "aria-describedby": "api-key-note" });
    keyNote = el("p", { class: "hint", id: "api-key-note", "data-test": "key-note", text: keyState() });
    var form = el("form", { class: "iv-keyform", novalidate: true }, [
      el("div", { class: "iv-fld" }, [el("label", { for: "api-key", text: "API key (needed to save changes)" }), keyInput]),
      submitButton("Save key", "save-key"),
      U.button({ text: "Clear key", test: "clear-key", onClick: function () {
        storeKey(""); keyInput.value = ""; keyNote.textContent = keyState(); say("API key cleared.");
      } })
    ]);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = keyInput.value.trim();
      if (!v) { warn("Enter a key first."); keyInput.focus(); return; }
      storeKey(v);
      keyInput.value = "";
      keyNote.textContent = keyState();
      say("API key saved for this tab.");
    });
    return block("key-panel", {
      loc: "V1-01", title: "API key", source: false,
      body: el("div", { class: "iv-key" }, [
        el("span", { class: "iv-lock" }, Shelf.icon("lock")),
        el("div", {}, [form, keyNote, el("p", { class: "hint", text: "Kept in this browser tab only and sent with changes. It is never stored in the page files." })])
      ])
    });
  }

  async function start() {
    root.replaceChildren(U.state({ kind: "loading", title: "Loading stock and orders..." }));
    var res = await Promise.all([ShelfApi.getProducts(), fetchAll()]);
    if (!res[0].ok) { root.replaceChildren(U.state({ kind: "error", text: res[0].error || "Products could not be loaded.", action: start })); return; }
    if (!res[1].ok) { root.replaceChildren(U.state({ kind: "error", text: res[1].error || "Stock data could not be loaded.", action: start })); return; }
    res[0].data.forEach(function (p) { names[p.product_id] = p.description; });
    setData(res[1].risk, res[1].inventory, res[1].orders, res[1].plans);

    statusEl = el("div", { class: "iv-msg ok", id: "inv-status", "data-test": "inv-status", role: "status", "aria-live": "polite" });
    alertEl = el("div", { class: "iv-msg err", id: "inv-alert", "data-test": "inv-alert", role: "alert" });
    syncStats();
    root.replaceChildren(
      el("div", { class: "iv-live" }, [statusEl, alertEl]),
      ui.stats,
      keyCard(),
      stockCard(),
      planCard(),
      ordersCard(),
      createCard(res[0].data)
    );
  }

  start();
})();
