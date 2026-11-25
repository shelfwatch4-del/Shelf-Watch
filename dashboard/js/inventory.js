/* Inventory manager: edit stock, raise and move purchase orders, with risk refreshed in place after
   every successful write. All data comes from ShelfApi (js/api.js). Writes are sent once and never
   retried; a busy flag blocks a second submit while one is in flight. */
(function () {
  "use strict";

  var el = Shelf.el, fmt = Shelf.formatNumber;
  var SVGNS = "http://www.w3.org/2000/svg";
  var KEY_STORE = "shelfwatch-api-key";   // sessionStorage: lasts for this browser tab only
  var LEAD_MIN = 1, LEAD_MAX = 6;
  var SL_MIN = 0.8, SL_MAX = 0.99;

  var ACTIONS = { ORDER_NOW: "Order now", ORDER_SOON: "Order soon", REVIEW_STOP: "Review to stop", HOLD: "Hold" };
  var RISK_WORDS = { HIGH: "High risk", MEDIUM: "Medium risk", LOW: "Low risk" };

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

  var root = document.getElementById("page-content");
  var cfg = window.SHELFWATCH = window.SHELFWATCH || { apiBase: "", apiKey: "" };
  var isMock = cfg.apiBase === "mock";

  var names = {};        // product_id -> description
  var items = [];        // latest risk items, API order
  var riskById = {};
  var invById = {};      // saved stock records (lead time and service level for the edit form)
  var orders = [];
  var busy = false;
  var refocus = null;

  var statusEl, alertEl, keyInput, keyNote, stockBody, ordersBody, ordersHead, stockHead, createForm, createBtn, productSel, qtyField, noteInput;

  /* ---------- API key (kept per tab, never written to config.js) ---------- */

  function readKey() { try { return window.sessionStorage.getItem(KEY_STORE) || ""; } catch (e) { return memoryKey; } }
  var memoryKey = "";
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

  function svg(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

  function riskIcon(level) {
    var shape = level === "HIGH" ? svg("path", { d: "M6 1 L11.5 11 H0.5 Z" })
      : level === "MEDIUM" ? svg("path", { d: "M6 0.5 L11.5 6 L6 11.5 L0.5 6 Z" }) : svg("circle", { cx: 6, cy: 6, r: 5 });
    var s = svg("svg", { viewBox: "0 0 12 12", width: 12, height: 12, "aria-hidden": "true", class: "ico-inline" });
    s.appendChild(shape);
    return s;
  }

  function riskBadge(level) { return el("span", { class: "badge " + level }, [riskIcon(level), " " + (RISK_WORDS[level] || level)]); }

  function describe(id) { return names[id] ? id + " " + names[id] : id; }

  function safeId(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, "_"); }

  function q(v) { return window.CSS && CSS.escape ? CSS.escape(String(v)) : String(v).replace(/"/g, '\\"'); }

  function parseNonNegative(raw, label) {
    var t = String(raw).trim();
    if (t === "") return { error: label + " is required" };
    if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return { error: /^-/.test(t) ? "Cannot be negative" : "Enter a number, for example 12" };
    return { value: Number(t) };
  }

  function field(id, label, input, hint) {
    var hook = input.getAttribute("data-test");
    var err = el("p", { class: "ferr", id: id + "-err", role: "alert", "data-test": hook ? hook + "-err" : null });
    var kids = [el("label", { for: id, text: label }), input];
    if (hint) kids.push(el("small", { class: "hint", id: id + "-hint", text: hint }));
    kids.push(err);
    return { wrap: el("div", { class: "fld" }, kids), input: input, err: err, hasHint: !!hint };
  }

  function setError(f, message) {
    f.err.textContent = message || "";
    if (message) f.input.setAttribute("aria-invalid", "true"); else f.input.removeAttribute("aria-invalid");
    f.input.setAttribute("aria-describedby", (f.hasHint ? f.input.id + "-hint " : "") + f.input.id + "-err");
    f.wrap.classList.toggle("bad", !!message);
  }

  /* ---------- messages ---------- */

  function say(text) { alertEl.textContent = ""; statusEl.textContent = text; }
  function warn(text) { statusEl.textContent = ""; alertEl.textContent = text; }

  function friendly(r) {
    if (r.status === 401) return "The API key is missing or wrong. Enter it in the key box above.";
    if (r.status === 409) return (r.error || "That change conflicts with the current data") + ". The tables have been refreshed.";
    if (r.status === 422) return "Those values are out of range. Check the highlighted fields.";
    if (r.status === 0 || r.status >= 500) return "The server is not reachable. Nothing was changed, try again.";
    return r.error || "The server did not accept that request.";
  }

  /* ---------- data ---------- */

  function setData(risk, inventory, orderList) {
    items = risk;
    riskById = {};
    items.forEach(function (i) { riskById[i.product_id] = i; });
    invById = {};
    inventory.forEach(function (r) { invById[r.product_id] = r; });
    orders = orderList.slice().sort(function (a, b) { return b.id - a.id; });
  }

  async function fetchAll() {
    var out = await Promise.all([ShelfApi.getRisk({}), ShelfApi.getInventory(), ShelfApi.getOrders()]);
    var bad = out.filter(function (r) { return !r.ok; })[0];
    if (bad) return { ok: false, error: bad.error };
    return { ok: true, risk: out[0].data.items, inventory: out[1].data, orders: out[2].data };
  }

  // Re-fetch everything and update the tables in place. Never throws.
  async function refresh() {
    var r = await fetchAll();
    if (!r.ok) return r;
    setData(r.risk, r.inventory, r.orders);
    syncStock();
    syncOrders();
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

  // opts: ok(result, before) -> message; after() runs before the refresh; unsure = message for a network error.
  async function write(call, opts) {
    if (busy) return null;
    setBusy(true);
    var before = levels();
    var r = await call();
    if (!r.ok) {
      warn(r.status === 0 && opts.unsure ? opts.unsure : friendly(r));
      if (r.status === 409 || r.status === 404 || r.status === 0 || r.status >= 500) await refresh();
      setBusy(false);
      if (r.status === 401) { refocus = null; keyInput.focus(); }
      else if (opts.failFocus) { refocus = null; opts.failFocus(); }
      else runRefocus();
      return r;
    }
    if (opts.after) opts.after(r);
    var f = await refresh();
    if (f.ok) say(opts.ok(r, before));
    else warn("The change was saved, but the latest figures could not be loaded (" + (f.error || "unknown error") + "). Reload the page to see them.");
    setBusy(false);
    runRefocus();
    return r;
  }

  function runRefocus() { var f = refocus; refocus = null; if (f) f(); }

  function focusRow(body, id, act, fallback) {
    return function () {
      var row = body.querySelector('tr[data-id="' + q(id) + '"]');
      var btn = row && (row.querySelector('button[data-act="' + q(act) + '"]:not(:disabled)') || row.querySelector("button:not(:disabled)"));
      if (btn) btn.focus(); else if (fallback) fallback.focus();
    };
  }

  /* ---------- stock table ---------- */

  function isUserSource(i) { return i.on_hand_source !== "simulated"; }

  function stockSig(i) { return [i.forecast_weekly, i.on_hand, i.on_hand_source, i.risk_level, i.action].join("|"); }

  function rowButton(act, label, aria, disabled, why) {
    return el("button", { type: "button", class: "btn sm", "data-act": act, "data-test": "act-" + act, text: label,
      disabled: disabled, title: disabled ? why : null, "aria-label": disabled && why ? aria + " (unavailable: " + why + ")" : aria });
  }

  function stockRow(i) {
    var id = i.product_id, user = isUserSource(i);
    var tr = el("tr", { "data-test": "stock-row", dataset: { id: id, sig: stockSig(i) } }, [
      el("td", { class: "prod" }, [el("strong", { text: id }), el("small", { text: i.description || names[id] || "" })]),
      el("td", { class: "n", text: fmt(i.forecast_weekly) }),
      el("td", { class: "n", text: fmt(i.on_hand) }),
      el("td", {}, riskBadge(i.risk_level)),
      el("td", {}, el("span", { class: "badge action " + i.action, text: ACTIONS[i.action] || i.action })),
      el("td", { text: user ? "Your entry" : "Simulated" }),
      el("td", { class: "n" }, el("div", { class: "rowbtns" }, [
        rowButton("edit", "Edit stock", "Edit stock for " + id, false),
        rowButton("reset", "Reset to simulated", "Reset " + id + " to simulated stock", !user, "Already simulated")
      ]))
    ]);
    return tr;
  }

  function flash(node) {
    node.classList.add("flash");
    setTimeout(function () { node.classList.remove("flash"); }, 1800);
  }

  function syncStock() {
    var existing = {};
    [].forEach.call(stockBody.querySelectorAll("tr[data-id]"), function (tr) { existing[tr.dataset.id] = tr; });
    var first = !stockBody.children.length;
    items.forEach(function (i) {
      var tr = existing[i.product_id];
      if (!tr) { stockBody.appendChild(stockRow(i)); return; }
      if (tr.dataset.sig === stockSig(i)) return;
      var fresh = stockRow(i);
      tr.replaceWith(fresh);
      if (!first) flash(fresh);
    });
  }

  function closeEdit() {
    var open = stockBody.querySelector("tr.edit-row");
    if (open) open.remove();
  }

  function editRow(i) {
    var id = i.product_id, sid = safeId(id), inv = invById[id];
    var onHand = Math.round(inv ? inv.on_hand : i.on_hand);
    var lead = inv ? inv.lead_time_weeks : 1;
    var sl = inv ? inv.service_level : 0.95;

    var leadOpts = [];
    for (var n = LEAD_MIN; n <= LEAD_MAX; n++) leadOpts.push(n);
    if (leadOpts.indexOf(lead) < 0) leadOpts.push(lead); // keep a stored value the list cannot show, never change it silently
    var leadSel = el("select", { id: "e-" + sid + "-lead", "data-test": "edit-lead" }, leadOpts.map(function (n) {
      return el("option", { value: n, selected: n === lead, text: n + (n === 1 ? " week" : " weeks") + (n < LEAD_MIN || n > LEAD_MAX ? " (stored)" : "") });
    }));
    var fOn = field("e-" + sid + "-on", "Stock on hand (units)", el("input", { id: "e-" + sid + "-on", "data-test": "edit-on-hand", type: "number", step: "1", min: "0", inputmode: "numeric", autocomplete: "off", value: String(onHand) }));
    var fLead = field("e-" + sid + "-lead", "Lead time", leadSel);
    var fSl = field("e-" + sid + "-sl", "Service level (0.80 to 0.99)", el("input", { id: "e-" + sid + "-sl", "data-test": "edit-service", type: "text", inputmode: "decimal", autocomplete: "off", value: String(sl) }));

    var form = el("form", { class: "form", "data-test": "edit-form", novalidate: true, "aria-label": "Edit stock for " + id }, [
      el("div", { class: "fgrid" }, [fOn.wrap, fLead.wrap, fSl.wrap]),
      el("p", { class: "note", text: inv ? "Saving updates your stock entry for this product." : "Saving replaces the simulated stock with the value you enter." }),
      el("div", { class: "fbar" }, [
        el("button", { type: "submit", class: "btn btn-primary", "data-test": "save-edit", text: "Save stock" }),
        el("button", { type: "button", class: "btn", "data-act": "cancel-edit", "data-test": "act-cancel-edit", text: "Cancel" })
      ])
    ]);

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
    });

    return el("tr", { class: "edit-row", "data-test": "edit-row", dataset: { edit: id } }, el("td", { colspan: 7 }, form));
  }

  function openEdit(id) {
    var i = riskById[id];
    if (!i) return;
    closeEdit();
    var row = stockBody.querySelector('tr[data-id="' + q(id) + '"]');
    var er = editRow(i);
    row.after(er);
    er.querySelector("input").focus();
  }

  function onStockClick(e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn || busy || btn.disabled) return;
    var act = btn.dataset.act;
    var tr = btn.closest("tr");
    if (act === "cancel-edit") {
      var eid = tr.dataset.edit;
      closeEdit();
      var rb = stockBody.querySelector('tr[data-id="' + q(eid) + '"] button[data-act="edit"]');
      if (rb) rb.focus();
      return;
    }
    var id = tr.dataset.id;
    if (act === "edit") return openEdit(id);
    if (act === "reset") {
      if (!window.confirm("Reset " + describe(id) + " to simulated stock? The stock, lead time and service level you saved for this product will be removed.")) return;
      refocus = focusRow(stockBody, id, "edit", stockHead);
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
    refocus = focusRow(stockBody, id, "edit", stockHead);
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

  function orderRow(o) {
    var buttons = OP_ORDER.map(function (act) {
      var ok = canDo(act, o.status);
      return rowButton(act, OPS[act].label, OPS[act].label + " order " + o.id, !ok, OPS[act].why[o.status] || "Not available for a " + o.status + " order");
    });
    return el("tr", { "data-test": "order-row", dataset: { id: o.id, sig: orderSig(o) } }, [
      el("td", { class: "n", text: String(o.id) }),
      el("td", { class: "prod" }, [el("strong", { text: o.product_id }), el("small", { text: names[o.product_id] || "" })]),
      el("td", { class: "n", text: fmt(o.quantity) }),
      el("td", { class: "wrapcell", text: o.supplier_note || "" }),
      el("td", {}, el("span", { class: "badge st-" + o.status, text: o.status })),
      el("td", { title: o.updated_at || "", text: Shelf.formatDate(o.updated_at) }),
      el("td", { class: "n" }, el("div", { class: "rowbtns" }, buttons))
    ]);
  }

  function emptyRow() {
    return el("tr", { class: "none-row" }, el("td", { colspan: 7, text: "No purchase orders yet. Create one above." }));
  }

  function syncOrders() {
    var existing = {};
    [].forEach.call(ordersBody.querySelectorAll("tr[data-id]"), function (tr) { existing[tr.dataset.id] = tr; });
    var first = ordersBody.dataset.ready !== "1";
    ordersBody.dataset.ready = "1";
    var rows = orders.map(function (o) {
      var tr = existing[o.id];
      if (tr && tr.dataset.sig === orderSig(o)) return tr;
      var fresh = orderRow(o);
      if (!first) flash(fresh);
      return fresh;
    });
    ordersBody.replaceChildren.apply(ordersBody, rows.length ? rows : [emptyRow()]);
  }

  function onOrdersClick(e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn || busy || btn.disabled) return;
    var act = btn.dataset.act, id = Number(btn.closest("tr").dataset.id);
    var o = orders.filter(function (x) { return x.id === id; })[0];
    if (!o || !OPS[act] || !canDo(act, o.status)) return;
    var label = "order " + id + " for " + o.product_id + " (" + fmt(o.quantity) + " units)";
    refocus = focusRow(ordersBody, id, act, ordersHead);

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

  /* ---------- create order ---------- */

  function onCreate(e) {
    e.preventDefault();
    if (busy) return;
    var ok = true, body = {};
    if (!productSel.value) { setError(fProduct, "Choose a product"); ok = false; } else { setError(fProduct, ""); body.product_id = productSel.value; }
    var qtxt = qtyField.input.value.trim();
    var qty = Number(qtxt);
    if (!/^\d+$/.test(qtxt) || !Number.isSafeInteger(qty) || qty <= 0) { setError(qtyField, qtxt === "" ? "Quantity is required" : "Enter a whole number above zero, for example 120"); ok = false; }
    else { setError(qtyField, ""); body.quantity = qty; }
    var note = noteInput.value.trim();
    if (note) body.supplier_note = note;
    if (!ok) { var bad = createForm.querySelector('[aria-invalid="true"]'); if (bad) bad.focus(); return; }

    refocus = function () { createBtn.focus(); };
    write(function () { return ShelfApi.createOrder(body); }, {
      unsure: "No answer from the server, so the order may or may not have been saved. The list has been refreshed: check it before trying again.",
      after: function () { qtyField.input.value = ""; noteInput.value = ""; },
      ok: function (r) { return "Order " + r.data.id + " created for " + describe(body.product_id) + ": " + fmt(body.quantity) + " units, Pending."; }
    });
  }

  var fProduct;

  /* ---------- CSV export ---------- */

  // Quotes fields, doubles quotes, and defuses cells a spreadsheet would read as a formula.
  function csvCell(v) {
    var s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportCsv() {
    if (!orders.length) { warn("There are no orders to export yet."); return; }
    var cols = ["id", "product_id", "description", "quantity", "supplier_note", "status", "created_at", "updated_at"];
    var lines = [cols.join(",")].concat(orders.slice().sort(function (a, b) { return a.id - b.id; }).map(function (o) {
      return cols.map(function (c) { return csvCell(c === "description" ? names[o.product_id] : o[c]); }).join(",");
    }));
    var blob = new Blob(["﻿" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = el("a", { href: url, download: "shelfwatch-orders-" + new Date().toISOString().slice(0, 10) + ".csv" });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    say("Exported " + orders.length + (orders.length === 1 ? " order" : " orders") + " to CSV.");
  }

  /* ---------- page ---------- */

  function buildKeyPanel() {
    keyInput = el("input", { id: "api-key", "data-test": "api-key", type: "password", autocomplete: "off", spellcheck: "false", "aria-describedby": "api-key-note" });
    keyNote = el("p", { class: "note", id: "api-key-note", text: keyState() });
    var form = el("form", { class: "form keyform", novalidate: true }, [
      el("div", { class: "fld" }, [el("label", { for: "api-key", text: "API key (needed to save changes)" }), keyInput]),
      el("button", { type: "submit", class: "btn", "data-test": "save-key", text: "Save key" }),
      el("button", { type: "button", class: "btn", "data-test": "clear-key", text: "Clear key", on: { click: function () {
        storeKey(""); keyInput.value = ""; keyNote.textContent = keyState(); say("API key cleared.");
      } } })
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
    return el("section", { class: "panel", "aria-labelledby": "key-title" }, [
      el("h2", { id: "key-title", text: "API key" }),
      form,
      keyNote,
      el("p", { class: "note", text: "Kept in this browser tab only and sent with changes. It is never stored in the page files." })
    ]);
  }

  function th(text, num) { return el("th", { scope: "col", class: num ? "n" : null, text: text }); }

  function buildStockPanel() {
    stockHead = el("h2", { id: "stock-title", tabindex: "-1", text: "Stock" });
    stockBody = el("tbody", {});
    stockBody.addEventListener("click", onStockClick);
    stockBody.addEventListener("submit", onStockSubmit);
    return el("section", { class: "panel", "data-test": "stock-panel", "aria-labelledby": "stock-title" }, [
      stockHead,
      el("p", { class: "note", text: "Forecast is for next week, in units. Edit stock to enter what is really on the shelf; the risk badge updates straight away." }),
      el("div", { class: "scroll" }, el("table", { class: "inv" }, [
        el("caption", { class: "sr-only", text: "Stock, forecast, risk and recommended action for every product" }),
        el("thead", {}, el("tr", {}, [th("Product"), th("Forecast", true), th("On hand", true), th("Risk"), th("Action"), th("Stock source"), th("", true)])),
        stockBody
      ]))
    ]);
  }

  function buildOrdersPanel(products) {
    ordersHead = el("h2", { id: "orders-title", tabindex: "-1", text: "Purchase orders" });
    productSel = el("select", { id: "o-product", "data-test": "order-product" }, [el("option", { value: "", text: "Choose a product..." })].concat(products.map(function (p) {
      return el("option", { value: p.product_id, text: p.product_id + " - " + p.description });
    })));
    fProduct = field("o-product", "Product", productSel);
    qtyField = field("o-qty", "Quantity (units)", el("input", { id: "o-qty", "data-test": "order-qty", type: "text", inputmode: "numeric", autocomplete: "off" }));
    noteInput = el("input", { id: "o-note", "data-test": "order-note", type: "text", autocomplete: "off" });
    var fNote = field("o-note", "Note for the supplier (optional)", noteInput);
    createBtn = el("button", { type: "submit", class: "btn btn-primary", "data-test": "create-order", text: "Create order" });
    createForm = el("form", { class: "form", novalidate: true, "aria-label": "Create purchase order" }, [
      el("div", { class: "fgrid" }, [fProduct.wrap, qtyField.wrap, fNote.wrap]),
      el("div", { class: "fbar" }, [createBtn])
    ]);
    createForm.addEventListener("submit", onCreate);
    createForm.addEventListener("input", function (e) { if (e.target.getAttribute("aria-invalid") === "true") e.target.removeAttribute("aria-invalid"); });

    ordersBody = el("tbody", {});
    ordersBody.addEventListener("click", onOrdersClick);
    return el("section", { class: "panel", "data-test": "orders-panel", "aria-labelledby": "orders-title" }, [
      ordersHead,
      createForm,
      el("div", { class: "fbar" }, [
        el("h3", { text: "All orders" }),
        el("button", { type: "button", class: "btn", "data-test": "export-orders", text: "Export orders to CSV", on: { click: exportCsv } })
      ]),
      el("div", { class: "scroll" }, el("table", { class: "inv" }, [
        el("caption", { class: "sr-only", text: "Purchase orders, newest first" }),
        el("thead", {}, el("tr", {}, [th("ID", true), th("Product"), th("Quantity", true), th("Note"), th("Status"), th("Updated"), th("", true)])),
        ordersBody
      ]))
    ]);
  }

  async function start() {
    root.replaceChildren(Shelf.renderState({ loading: "Loading stock and orders..." }));
    var res = await Promise.all([ShelfApi.getProducts(), fetchAll()]);
    if (!res[0].ok) { root.replaceChildren(Shelf.renderState({ error: res[0].error || "Products could not be loaded." }, start)); return; }
    if (!res[1].ok) { root.replaceChildren(Shelf.renderState({ error: res[1].error || "Stock data could not be loaded." }, start)); return; }
    res[0].data.forEach(function (p) { names[p.product_id] = p.description; });
    setData(res[1].risk, res[1].inventory, res[1].orders);

    statusEl = el("div", { class: "msg ok", id: "inv-status", "data-test": "inv-status", role: "status", "aria-live": "polite" });
    alertEl = el("div", { class: "msg err", id: "inv-alert", "data-test": "inv-alert", role: "alert" });
    root.replaceChildren(
      el("div", { class: "livebox" }, [statusEl, alertEl]),
      buildKeyPanel(),
      buildStockPanel(),
      buildOrdersPanel(res[0].data)
    );
    syncStock();
    syncOrders();
  }

  start();
})();
