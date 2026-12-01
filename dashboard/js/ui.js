/* Shelfwatch component kit (DESIGN.md section 6), ported from design-kit.html sections 02 to 05 and 08. Exposes Shelf.ui.
   Every function returns a DOM node; text only ever reaches the page as text nodes. The styles are in css/components.css and
   apply on pages with <body class="kit">. Load after config.js, icons.js, motion.js, labels.js and common.js. */
(function () {
  "use strict";

  var Shelf = window.Shelf, H = Shelf.el, icon = Shelf.icon;
  var NS = "http://www.w3.org/2000/svg", uid = 0;

  function S(tag, attrs, children) {
    var node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    [].concat(children || []).forEach(function (c) {
      if (c !== null && c !== undefined) node.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    });
    return node;
  }

  function nextId(prefix) { uid += 1; return prefix + "-" + uid; }
  function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }
  function missing(v) { return v === null || v === undefined || v === "" || (typeof v === "number" && !isFinite(v)); }
  function bool(v) { return v ? "true" : "false"; }

  var num = Shelf.formatNumber; // one formatter for every page (js/common.js)

  // withUnit("6.4", "%") -> "6.4%"; withUnit("902", "units") -> "902 units"
  function withUnit(text, unit) { return !unit || text === "n/a" ? text : text + (unit === "%" ? "" : " ") + unit; }

  /* ---------- card, stat strip ---------- */

  // "Sample data" in mock mode, the MySQL tables otherwise. Asked when the card is built.
  function sourceStamp(source, tables) {
    if ((window.SHELFWATCH || {}).apiBase === "mock") {
      return H("span", { class: "src mock", "data-test": "source" }, [icon("db"), "Sample data · mock mode"]);
    }
    var list = [].concat(tables || []).join(", ");
    return H("span", { class: "src", "data-test": "source" }, [icon("db"), H("span", {}, ["Source · " + (source || "MySQL"), list ? [" · ", H("b", { text: list })] : null])]);
  }

  // card({loc, title, level, actions, body, source, sourceTables, foot}); foot is for secondary actions beside the stamp.
  // level: the heading level, 2 unless the card sits under an h2.
  // source: false for a card that shows no data (it then has no stamp).
  function card(o) {
    var id = nextId("card");
    return H("section", { class: "card", "aria-labelledby": id, "data-test": "card" }, [
      H("div", { class: "card-tape" }, [
        o.loc ? H("span", { class: "loc", text: o.loc }) : null,
        H("h3", { id: id, "aria-level": o.level || 2, text: o.title }),
        o.actions ? H("div", { class: "act" }, o.actions) : null
      ]),
      H("div", { class: "card-body" }, o.body),
      o.source === false && !o.foot ? null : H("div", { class: "card-foot" }, [o.source === false ? null : sourceStamp(o.source, o.sourceTables), o.foot])
    ]);
  }

  // The drawn number holds its final value and counts up from 0 when revealed. Screen readers and tests get a copy that
  // never moves, which carries the unit. value: a number, or a text such as a time (no count-up). prefix: "£".
  // still: no count-up, for a figure that is redrawn after a change.
  function stat(o) {
    var isText = typeof o.value === "string" && !missing(o.value) && !isFinite(Number(o.value));
    var text = isText ? o.value : num(o.value, o.decimals), number = !isText && text !== "n/a", counts = number && !o.still, prefix = number && o.prefix ? o.prefix : "";
    return H("div", { class: o.accent ? "stat accent" : "stat", "data-test": "stat" }, [
      H("span", { class: "lbl micro" }, [o.icon ? icon(o.icon) : null, H("span", { text: o.label })]),
      H("span", { class: "val" }, [
        H("span", { class: "sr", "data-test": "stat-value", text: withUnit(prefix + text, o.unit) }),
        prefix ? H("small", { "aria-hidden": "true", text: prefix }) : null,
        H("span", { "aria-hidden": "true", "data-count": counts ? o.value : null, "data-dec": counts ? o.decimals || 0 : null, "data-test": "stat-drawn", text: text }),
        o.unit && text !== "n/a" ? H("small", { "aria-hidden": "true", text: o.unit }) : null
      ]),
      o.note || o.delta ? H("span", { class: "note" }, [
        o.delta ? H("span", { class: "delta " + (o.delta.tone || "flat"), text: o.delta.text }) : null, o.note
      ]) : null
    ]);
  }

  function statStrip(items) {
    var strip = H("div", { class: "stats", "data-test": "stats" }, items.map(stat));
    if (Shelf.motion) {
      Array.prototype.forEach.call(strip.children, function (tile) { Shelf.motion.tilt(tile, { max: 3 }); });
      Shelf.motion.reveal(strip);
    }
    return strip;
  }

  /* ---------- reading aids ---------- */

  var CALLOUT_ICONS = { insight: "flag", caution: "alert", fair: "scale" };

  // text and details: a string, a node, or an array of both
  function callout(o) {
    var kind = has(CALLOUT_ICONS, o.kind) ? o.kind : "insight";
    return H("div", { class: kind === "insight" ? "callout" : "callout " + kind, "data-test": "callout" }, [
      H("span", { class: "badge" }, icon(CALLOUT_ICONS[kind])),
      H("p", {}, o.text),
      o.details ? H("details", {}, [H("summary", { text: o.summary || "Details" }), H("div", {}, o.details)]) : null
    ]);
  }

  function guide(o) {
    function step(title, text, cls) { return text ? H("li", { class: cls }, [H("b", { text: title }), H("span", {}, text)]) : null; }
    return H("aside", { class: "guide", "aria-label": "Reading guide", "data-test": "guide" }, [
      H("div", { class: "guide-h" }, [icon("book"), H("b", { text: "Reading guide" })]),
      H("ol", {}, [step("What it shows", o.shows), step("How to read it", o.read), step("Watch out", o.watch, "warn")]),
      o.spec && o.spec.length ? H("details", { class: "spec" }, [
        H("summary", {}, [icon("chev"), "Method details"]),
        H("dl", {}, o.spec.map(function (kv) { return [H("dt", { text: kv[0] }), H("dd", {}, kv[1])]; }))
      ]) : null
    ]);
  }

  /* ---------- vocabulary: values as the API sends them; one that is not known stays a plain word ---------- */

  function plain(v) { return H("span", { class: "muted", "data-test": "badge", text: missing(v) ? "n/a" : String(v) }); }
  function badge(cls, kids, title) { return H("span", { class: cls, title: title, "data-test": "badge" }, kids); }

  var RISKS = { HIGH: ["r-hi", "tri", "High"], MEDIUM: ["r-me", "dia", "Medium"], LOW: ["r-lo", "dot", "Low"] };
  function risk(level) {
    if (!has(RISKS, level)) return plain(level);
    var r = RISKS[level];
    return badge("risk " + r[0], [icon(r[1]), r[2]]);
  }

  var STAMPS = { ORDER_NOW: ["now", "Order now"], ORDER_SOON: ["soon", "Order soon"], REVIEW_STOP: ["stop", "Review to stop"], HOLD: ["hold", "Hold"] };
  function stamp(action, o) {
    if (!has(STAMPS, action)) return plain(action);
    return badge("stamp" + (o && o.small ? " sm" : "") + " " + STAMPS[action][0] + (o && o.thunk ? " thunk" : ""), STAMPS[action][1]);
  }

  var ABC = { A: "A: first 80% of revenue", B: "B: next 15% of revenue", C: "C: last 5% of revenue" };
  function cls(abc) { return has(ABC, abc) ? badge("cls " + abc, abc, ABC[abc]) : plain(abc); }

  var XYZ = {
    X: ["M1 6h20", "X: steady sales"], Y: ["M1 6c3-5 5-5 7 0s4 5 6 0 4-5 7 0", "Y: some variation"],
    Z: ["M1 9l3-7 3 9 3-10 3 8 3-6 3 8 2-4", "Z: erratic sales"]
  };
  function xyz(k) {
    if (!has(XYZ, k)) return plain(k);
    return badge("xyz", [S("svg", { viewBox: "0 0 22 12", "aria-hidden": "true" }, S("path", { d: XYZ[k][0] })), k], XYZ[k][1]);
  }

  var PATTERNS = { smooth: [8, 8, 8, 8], erratic: [4, 12, 6, 10], intermittent: [8, 0, 8, 0], lumpy: [3, 0, 12, 0] };
  function patternGlyph(k) {
    return S("svg", { viewBox: "0 0 22 14", "class": "bars", "aria-hidden": "true" }, PATTERNS[k].map(function (h, i) {
      return h ? S("rect", { x: i * 5.6, y: 14 - h, width: 4, height: h }) : null;
    }));
  }
  function pattern(k) { return has(PATTERNS, k) ? badge("glyph", [patternGlyph(k), k]) : plain(k); }

  var LIFE = {
    "new": "M2 7h6v6H2zM11 9l6-6M12 3h5v5", growing: "M2 12C8 12 12 9 19 3M14 3h5v5", mature: "M2 10c4-6 8-6 12-6h6M17 1l3 3-3 3",
    declining: "M2 3c6 0 10 3 17 9M14 12h5V7", inactive: "M2 7h4M9 7h4M16 7h4"
  };
  function lifecycleGlyph(k) { return has(LIFE, k) ? S("svg", { viewBox: "0 0 22 14", "aria-hidden": "true" }, S("path", { d: LIFE[k], "class": "ln" })) : null; }
  function lifecycle(k) { return has(LIFE, k) ? badge("glyph", [lifecycleGlyph(k), k]) : plain(k); }

  function group(code) {
    var labels = window.ShelfLabels, short = labels && labels.groupShort(code);
    return short ? badge(code === "base" ? "grp" : "grp " + code, short, labels.groupMeaning(code)) : plain(code);
  }

  var ORDERS = { Pending: "clock", Approved: "check", Received: "carton", Cancelled: null };
  function orderStatus(s) {
    if (!has(ORDERS, s)) return plain(s);
    return badge("ostat " + s.toLowerCase(), [ORDERS[s] ? icon(ORDERS[s]) : null, s]);
  }

  var PLANS = { Draft: "clock", Approved: "check", Cancelled: null };
  function planStatus(s) {
    if (!has(PLANS, s)) return plain(s);
    return badge("ostat " + s.toLowerCase(), [PLANS[s] ? icon(PLANS[s]) : null, s]);
  }

  var HTTP = {
    200: "OK", 201: "Created", 204: "No content", 400: "Bad request", 401: "No key", 404: "Not found", 405: "Not allowed",
    409: "Conflict", 422: "Invalid", 429: "Too many", 500: "Error", 503: "Down"
  };
  function httpChip(code) {
    var family = Math.floor(Number(code) / 100), words = { 2: "OK", 3: "Redirect", 4: "Client error", 5: "Server error" };
    if (!has(words, family)) return plain(code);
    return badge("http s" + family, code + " " + (HTTP[code] || words[family]));
  }

  var GAINS = { yes: ["yes", "Yes", "check"], flat: ["flat", "≈ No real change"], worse: ["worse", "Worse", "x"], reference: ["flat", "Reference"] };
  function gain(kind) {
    if (!has(GAINS, kind)) return plain(kind);
    var g = GAINS[kind];
    return badge("gain " + g[0], [g[2] ? icon(g[2]) : null, g[1]]);
  }

  function flag(text) { return badge("flag", [icon("flag"), text || "Served"]); }
  function notServed() { return badge("tag-ns", "Not in served set"); }

  // Decorative: generated from the stock code, not a scannable code.
  function barcode(text) {
    var w = 60, h = 12, x = 0, bits = [1, 0, 1], svg = S("svg", { viewBox: "0 0 " + w + " " + h, width: w, height: h, "class": "barcode", "aria-hidden": "true" });
    for (var i = 0; i < text.length; i++) for (var b = 0; b < 5; b++) bits.push((text.charCodeAt(i) >> b) & 1);
    bits.concat([1, 0, 1]).forEach(function (bit, n) {
      var width = bit ? 2 : 1;
      if (x < w && (bit || n % 2 === 0)) svg.appendChild(S("rect", { x: x, y: 0, width: width, height: h, fill: "currentColor" }));
      x += width + 1;
    });
    return svg;
  }
  function code(stockCode) {
    if (missing(stockCode)) return plain(stockCode);
    return badge("code", [H("span", { text: stockCode }), barcode(String(stockCode))]);
  }

  /* ---------- controls ---------- */

  // kind: "primary", "small", "ghost" or a mix ("primary small"); without one it is the secondary button.
  // A disabled button should say why in title. href makes it a link.
  function button(o) {
    var parts = String(o.kind || "").split(" "), names = { primary: "btn-primary", small: "btn-sm", ghost: "btn-ghost" };
    var node = H(o.href ? "a" : "button", {
      type: o.href ? null : "button", href: o.href, disabled: !!o.disabled, title: o.title, "aria-label": o.label, "data-test": o.test || "button",
      class: ["btn"].concat(parts.filter(function (p) { return has(names, p); }).map(function (p) { return names[p]; })).join(" ")
    }, [o.icon ? icon(o.icon) : null, o.text]);
    if (o.onClick) node.addEventListener("click", o.onClick);
    return node;
  }

  // segmented({label, options: ["a"] or [{value, label}], value, onChange(value)}); node.set(value) changes it silently.
  function segmented(o) {
    var current = o.value;
    var node = H("div", { class: "seg", role: "group", "aria-label": o.label, "data-test": "segmented" }, o.options.map(function (opt) {
      var value = typeof opt === "object" ? opt.value : opt;
      return H("button", {
        type: "button", dataset: { value: value }, on: { click: function () { if (value !== current) { node.set(value); if (o.onChange) o.onChange(value); } } }
      }, typeof opt === "object" ? opt.label : opt);
    }));
    node.set = function (value) {
      current = value;
      Array.prototype.forEach.call(node.children, function (b) { b.setAttribute("aria-pressed", bool(b.dataset.value === String(value))); });
    };
    node.set(current);
    return node;
  }

  // ticks: numbers or {value, label}; each sits at its real place on the track. onInput(value) runs on every change;
  // node.set(value) changes it silently (Reset).
  function slider(o) {
    var id = o.id || nextId("slider"), unit = o.unit || "", span = o.max - o.min;
    var out = H("output", { class: "readout", "for": id, "data-test": "readout" });
    var input = H("input", { class: "range", id: id, type: "range", min: o.min, max: o.max, step: o.step, value: o.value, "data-test": "range" });
    function paint() {
      var v = Number(input.value);
      input.style.setProperty("--p", (v - o.min) / span * 100 + "%");
      input.setAttribute("aria-valuetext", withUnit(String(v), unit));
      out.replaceChildren(String(v), H("small", { text: unit === "%" || !unit ? unit : " " + unit }));
    }
    input.addEventListener("input", function () { paint(); if (o.onInput) o.onInput(Number(input.value)); });
    var node = H("div", { class: "slider", "data-test": "slider" }, [
      H("div", { class: "top" }, [o.icon ? icon(o.icon) : null, H("label", { "for": id, text: o.label }), out]),
      input,
      o.ticks && o.ticks.length ? H("div", { class: "ticks", "aria-hidden": "true" }, o.ticks.map(function (t) {
        var value = typeof t === "object" ? t.value : t, at = (value - o.min) / span;
        return H("span", { class: at <= 0 ? "a" : at >= 1 ? "z" : null, style: "--at:" + at.toFixed(4), "data-test": "tick", text: typeof t === "object" ? t.label : t });
      })) : null
    ]);
    node.input = input;
    node.set = function (value) { input.value = value; paint(); };
    paint();
    return node;
  }

  // Several chips can be pressed. onChange(pressed keys, key); node.set(keys) changes them silently.
  function filterChips(o) {
    var pressed = {};
    function keys() { return o.items.map(function (i) { return i.key; }).filter(function (k) { return pressed[k]; }); }
    var chips = o.items.map(function (item) {
      var glyph = typeof item.glyph === "string" ? patternGlyph(item.glyph) : item.glyph;
      return H("button", {
        type: "button", class: "fchip", "data-test": "chip", on: {
          click: function () { pressed[item.key] = !pressed[item.key]; paint(); if (o.onChange) o.onChange(keys(), item.key); }
        }
      , "aria-label": item.aria }, [glyph, item.label, missing(item.count) ? null : H("span", { class: "n", text: num(item.count) })]);
    });
    function paint() { chips.forEach(function (c, i) { c.setAttribute("aria-pressed", bool(pressed[o.items[i].key])); }); }
    var node = H("div", { class: "fchips", role: o.label ? "group" : null, "aria-label": o.label, "data-test": "chips" }, chips);
    node.set = function (list) { pressed = {}; list.forEach(function (k) { pressed[k] = true; }); paint(); };
    node.set(o.value || []);
    return node;
  }

  // A strip of classes: word with its glyph, a bar scaled to the total, and "k of N". items: [{node, count}]
  function glyphStrip(o) {
    return H("ul", { class: "gstrip", "aria-label": o.label, "data-test": "strip" }, o.items.map(function (item) {
      var share = o.total ? item.count / o.total : 0;
      return H("li", { "data-test": "strip-row" }, [
        H("span", { "data-test": "strip-name" }, item.node),
        H("span", { class: "trk", "aria-hidden": "true", "data-test": "strip-track" }, H("b", { style: "--w:" + (share * 100).toFixed(2) + "%", "data-test": "strip-fill" })),
        H("span", { class: "of", "data-test": "strip-count", text: num(item.count) + " of " + num(o.total) })
      ]);
    }));
  }

  // Active filters, each removed by its own button. onRemove(key, index); node.set([{key, label}]) redraws.
  function pills(o) {
    var node = H("div", { class: "pills", role: "group", "aria-label": o.label, "data-test": "pills" });
    node.set = function (items) {
      Shelf.replace(node, items.map(function (item, i) {
        return H("button", {
          type: "button", class: "pill", "data-test": "pill", "aria-label": "Remove filter " + item.label,
          on: { click: function () { o.onRemove(item.key, i); } }
        }, [item.label, icon("x")]);
      }));
    };
    return node;
  }

  // items: [{label, node, text}]
  function classTiles(items) {
    return H("div", { class: "ctiles", "data-test": "class-tiles" }, items.map(function (t) {
      return H("div", { "data-test": "class-tile" }, [H("span", { class: "micro", text: t.label }), t.node, t.text ? H("p", { text: t.text }) : null]);
    }));
  }

  // A line from zero to the largest value; a missing value leaves a gap. Returns null when there is nothing to draw.
  function spark(values, label) {
    var known = values.filter(function (v) { return !missing(v); }), top = Math.max.apply(null, known.concat([0])), pen = false, d = "";
    if (!known.length) return null;
    values.forEach(function (v, i) {
      if (missing(v)) { pen = false; return; }
      var x = values.length > 1 ? i / (values.length - 1) * 398 + 1 : 200, y = 68 - (top ? v / top * 66 : 0);
      d += (pen ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1) + (pen ? "" : "h.1");
      pen = true;
    });
    return S("svg", { viewBox: "0 0 400 70", "class": "spark", style: "height:70px", preserveAspectRatio: "none", role: "img", "aria-label": label, "data-test": "spark" },
      S("path", { d: d, "vector-effect": "non-scaling-stroke" }));
  }

  // Buttons around a number field the caller made: whole units, one at a time, never below min. From a decimal or a blank
  // the first press goes to the next whole number. The field fires "input" as if it had been typed in.
  function stepper(input, o) {
    var min = o.min || 0;
    function bump(dir) {
      var raw = input.value.trim(), now = Number(raw);
      var next = raw === "" || !isFinite(now) ? min : dir > 0 ? Math.floor(now) + 1 : Math.ceil(now) - 1;
      input.value = String(Math.max(min, next));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    function key(sign, dir, word) {
      return H("button", { type: "button", "aria-label": word + " " + o.label.toLowerCase(), "data-test": o.test + (dir < 0 ? "-minus" : "-plus"), on: { click: function () { bump(dir); } } }, sign);
    }
    return H("div", { class: "stepper" }, [key("−", -1, "Decrease"), input, key("+", 1, "Increase")]);
  }

  // coverBar({weeks, lead, max, below}): weeks of cover as a bar, the lead time as a mark on it. weeks null: no demand is
  // forecast. below is the caller's (the API's) answer, never worked out here; it is hatched and said in words.
  function coverBar(o) {
    var max = o.max || 8, none = missing(o.weeks);
    function at(v) { return (Math.max(0, Math.min(1, v / max)) * 100).toFixed(1) + "%"; }
    var text = none ? "No forecast demand" : num(o.weeks, 1) + " wk";
    var against = missing(o.lead) ? "" : "lead " + num(o.lead) + " wk";
    return H("span", {
      class: o.below ? "cover below" : "cover", role: "img", "data-test": "cover", dataset: { below: bool(o.below) },
      "aria-label": (none ? text : "Cover " + num(o.weeks, 1) + " weeks") + (missing(o.lead) ? "" : ", lead time " + num(o.lead) + (o.lead === 1 ? " week" : " weeks")) + (o.below ? ", below the lead time" : "")
    }, [
      H("span", { class: "trk" }, [H("b", { style: "--w:" + (none ? "100%" : at(o.weeks)) }), missing(o.lead) ? null : H("i", { style: "--at:" + at(o.lead) })]),
      H("span", { class: "txt", text: text }),
      H("small", { text: (o.below ? "below " : "") + against })
    ]);
  }

  // docket({code, name, facts: [[label, value]], status, note, actions, idle, attrs}): one order as a card; note is one
  // short sentence above the buttons; idle is said when there is no action.
  function docket(o) {
    return H("article", Object.assign({ class: "ocard", "data-test": "docket" }, o.attrs), [
      H("div", { class: "ocard-h" }, [code(o.code), o.status]),
      H("b", { class: "ocard-name", text: o.name }),
      H("dl", {}, o.facts.map(function (f) { return H("div", {}, [H("dt", { text: f[0] }), H("dd", {}, f[1])]); })),
      o.note ? H("p", { class: "ocard-note", "data-test": "docket-note", text: o.note }) : null,
      o.actions && o.actions.length ? H("div", { class: "ocard-act" }, o.actions) : H("p", { class: "hint", text: o.idle || "No further actions" })
    ]);
  }

  // board({label, columns: [{key, title, items, empty, fold, open}]}): columns of dockets; a fold column is closed under its
  // title and count until opened.
  function board(o) {
    return H("div", { class: "board", role: "group", "aria-label": o.label, "aria-describedby": o.describedBy, "data-test": "board" }, o.columns.map(function (c) {
      var count = H("span", { class: "n", "data-test": "column-count", text: num(c.items.length) });
      var list = H("div", { class: "bcol-list" }, c.items.length ? c.items : H("p", { class: "hint", text: c.empty || "None" }));
      var attrs = { class: c.fold ? "bcol fold" : "bcol", "data-test": "column", dataset: { column: c.key } };
      var title = H("h4", { "aria-level": 3 }, [c.title, count]);
      if (!c.fold) return H("section", attrs, [title, list]);
      return H("details", Object.assign(attrs, { open: !!c.open }), [H("summary", { "data-test": "column-toggle" }, [icon("chev"), title]), list]);
    }));
  }

  // ticket({title, status, body, actions, attrs}): a plan as a pick ticket with a perforated top edge.
  function ticket(o) {
    return H("section", Object.assign({ class: "ticket", "data-test": "ticket" }, o.attrs), [
      H("div", { class: "ticket-perf", "aria-hidden": "true" }),
      H("div", { class: "ticket-h" }, [H("h4", { "aria-level": 3, text: o.title }), o.status]),
      o.body,
      o.actions && o.actions.length ? H("div", { class: "ticket-act" }, o.actions) : null
    ]);
  }

  // timeline({label, items: [{title, status, note, attrs}]}): events in the order given, each with its status.
  function timeline(o) {
    return H("ol", { class: "timeline", "aria-label": o.label, "data-test": "timeline" }, o.items.map(function (i) {
      return H("li", Object.assign({ "data-test": "timeline-item" }, i.attrs), [H("b", { text: i.title }), i.status, H("span", { class: "hint", text: i.note })]);
    }));
  }

  var searches = [];

  // The "/" key focuses the newest search box on the page, unless the user is typing or a drawer or dialog is open.
  function slash(e) {
    var at = document.activeElement;
    if (e.key !== "/" || !window.Shelf.shortcutsOn() || e.ctrlKey || e.metaKey || e.altKey || openDrawer || openDialog) return;
    if (at && (/^(input|textarea|select)$/i.test(at.tagName) || at.isContentEditable)) return;
    searches = searches.filter(function (s) { return s.isConnected; });
    if (!searches.length) return;
    e.preventDefault();
    searches[searches.length - 1].focus();
  }

  function search(o) {
    var input = H("input", { class: "input", type: "search", placeholder: o.placeholder, "aria-keyshortcuts": window.Shelf.shortcutsOn() ? "/" : null, "data-test": "search" });
    if (o.onInput) input.addEventListener("input", function () { o.onInput(input.value); });
    if (!searches.length) document.addEventListener("keydown", slash); // the same function is only ever added once
    searches.push(input);
    var node = H("label", { class: "field" }, [
      H("span", { text: o.label || "Search" }),
      H("span", { class: "search" }, [icon("lens"), input, H("kbd", { "aria-hidden": "true", text: "/" })])
    ]);
    node.input = input;
    return node;
  }

  /* ---------- ledger ---------- */

  var DENSITY_KEY = "shelfwatch-density";
  function savedDensity() { try { return window.localStorage.getItem(DENSITY_KEY); } catch (e) { return null; } }
  function saveDensity(v) { try { window.localStorage.setItem(DENSITY_KEY, v); } catch (e) { /* storage blocked */ } }

  // What a class column draws when it has no render function, by column key (the API field names).
  var CLASS_CELLS = {
    risk_level: risk, action: function (v) { return stamp(v, { small: true }); }, abc_class: cls, xyz_class: xyz, pattern_class: pattern,
    lifecycle_stage: lifecycle, status: orderStatus, group: group
  };

  function barCell(col, value, text, max) {
    var width = Math.max(0, Math.min(1, max > 0 ? value / max : 0)) * 100;
    var hot = !missing(col.hotAbove) && value >= col.hotAbove;
    return H("span", { class: hot ? "cellbar hot" : "cellbar", "data-test": hot ? "bar-hot" : "bar" }, [
      H("i", { "aria-hidden": "true" }, H("b", { style: "--w:" + width.toFixed(1) + "%" })), H("span", { text: text })
    ]);
  }

  // columns: [{key, label, group, type, sort, max, hotAbove, decimals, unit, format(v, row), render(v, row), text, href(row)}]
  //   type: code | name | class | num | bar | action. sort: false, or a function (row) -> the value to sort by.
  //   max: where an in-cell bar is full (default: the largest value). hotAbove: from this value the bar is yellow.
  // rows, total, sortKey, sortDir ("asc" | "desc"), naturalSort, onRow(row, tr), rowKey, density, countLabel ("products"), caption, hint,
  // empty: {title, text, action}. node.update(rows, total) shows other rows; node.select(row or null) marks one.
  // rowAttrs(row) adds attributes to a row (a data-test replaces "row"). node.expand(key, content, attrs) opens one full-width
  // row under the row with that rowKey; it keeps its content through sorting and updates. node.collapse() removes it.
  function ledger(o) {
    var cols = o.columns, rows = o.rows || [], total = o.total, noun = o.countLabel || "rows";
    var sortKey = o.sortKey, dir = o.sortDir === "asc" ? 1 : -1, selected = null, shown = [], detail = null;
    var tableId = nextId("ledger"), sortId = nextId("sort");

    function colOf(key) { return cols.filter(function (c) { return c.key === key; })[0]; }
    function isNumber(c) { return c.type === "num" || c.type === "bar"; }
    function canSort(c) { return c.sort !== false && c.type !== "action"; }
    function keyOf(row) { return o.rowKey ? row[o.rowKey] : row; }
    function valueOf(c, row) { return typeof c.sort === "function" ? c.sort(row) : row[c.key]; }

    function compare(a, b) {
      var c = colOf(sortKey), x = valueOf(c, a), y = valueOf(c, b);
      if (missing(x) || missing(y)) return missing(x) - missing(y) || tie(a, b); // missing values stay last in both directions
      return (typeof x === "number" && typeof y === "number" ? x - y : alpha(x, y)) * dir || tie(a, b);
    }
    function alpha(x, y) { return String(x).localeCompare(String(y), "en-GB", o.naturalSort ? { numeric: true, sensitivity: "base" } : undefined); }
    // naturalSort: numbers inside text count as numbers ("9" before "10"), and equal values go by row key in either direction.
    function tie(a, b) { return o.naturalSort && o.rowKey ? alpha(a[o.rowKey], b[o.rowKey]) : 0; }

    function sortBy(key) {
      dir = key === sortKey ? -dir : isNumber(colOf(key)) ? -1 : 1;
      sortKey = key;
      paint();
    }

    function groupRow() {
      var runs = [];
      cols.forEach(function (c) {
        var last = runs[runs.length - 1];
        if (last && last.name === (c.group || "")) last.n += 1;
        else runs.push({ name: c.group || "", n: 1 });
      });
      return H("tr", { class: "groups", role: "row" }, runs.map(function (g, i) {
        return H("th", { colspan: g.n, scope: "colgroup", role: "columnheader", class: i ? "gs" : null }, g.name ? H("span", { text: g.name }) : null);
      }));
    }
    function starts(i) { return i > 0 && (cols[i].group || "") !== (cols[i - 1].group || ""); }

    function headTitle(c) {
      if (c.title) return c.title;
      var parts = [];
      if (c.type === "bar" && !missing(c.max)) parts.push("Bars are full at " + withUnit(num(c.max), c.unit) + ".");
      if (c.type === "bar" && !missing(c.hotAbove)) parts.push("Yellow from " + withUnit(num(c.hotAbove), c.unit) + ".");
      return parts.join(" ") || null;
    }

    var heads = cols.map(function (c, i) {
      return H("th", { scope: "col", role: "columnheader", title: headTitle(c), "data-test": "th", dataset: { key: c.key }, class: ((isNumber(c) ? "num" : "") + (starts(i) ? " gs" : "")).trim() || null },
        canSort(c) ? H("button", { type: "button", class: "sortbtn", "data-test": "sort", dataset: { key: c.key }, on: { click: function () { sortBy(c.key); } } }, [c.label, icon("sort")])
          : H("span", { class: c.label && c.type !== "action" ? null : "sr", text: c.label || "Open" }));
    });

    function cell(c, i, row, max) {
      var v = row[c.key], text = c.format ? c.format(v, row) : withUnit(num(v, c.decimals), c.unit), kids;
      if (c.render) kids = c.render(v, row);
      else if (c.type === "code") kids = code(v);
      else if (c.type === "class") kids = has(CLASS_CELLS, c.key) ? CLASS_CELLS[c.key](v) : plain(v);
      else if (c.type === "bar") kids = missing(v) ? "n/a" : barCell(c, Number(v), text, max);
      else if (c.type === "action") kids = H("a", { class: "go", href: c.href(row), "aria-label": c.linkLabel ? c.linkLabel(row) : null, "data-test": "go" }, [c.text || c.label, icon("arrow")]);
      else kids = isNumber(c) ? text : missing(v) ? "n/a" : String(v);
      var names = [c.type === "name" ? "name" : "", isNumber(c) ? "num" : "", starts(i) ? "gs" : ""].filter(Boolean).join(" ");
      return H("td", { role: "cell", class: names || null, "data-label": c.label || c.text, "data-test": "cell", dataset: { key: c.key } }, kids);
    }

    function open(row, tr) { if (o.onRow) o.onRow(row, tr); }
    function rowNode(row, maxes) {
      var tr = H("tr", Object.assign({ role: "row", "data-test": "row", "data-id": o.rowKey ? row[o.rowKey] : null, tabindex: o.onRow ? 0 : null, "aria-selected": o.onRow ? bool(selected !== null && keyOf(row) === selected) : null },
        o.rowAttrs && o.rowAttrs(row)),
        cols.map(function (c, i) { return cell(c, i, row, maxes[i]); }));
      if (!o.onRow) return tr;
      tr.addEventListener("click", function (e) { if (!e.target.closest("a, button, input, select, label")) open(row, tr); });
      tr.addEventListener("keydown", function (e) {
        if (e.target !== tr || (e.key !== "Enter" && e.key !== " ")) return; // keys on a link inside the row belong to the link
        e.preventDefault();
        open(row, tr);
      });
      return tr;
    }

    var body = H("tbody", { role: "rowgroup" });
    var table = H("table", { class: "ledger", id: tableId, role: "table", "data-test": "ledger" }, [
      H("caption", { class: "sr", text: o.caption || "Table of " + noun + "." }),
      H("thead", { role: "rowgroup" }, [cols.some(function (c) { return c.group; }) ? groupRow() : null, H("tr", { role: "row" }, heads)]),
      body
    ]);
    var count = H("span", { class: "hint", "aria-live": "polite", "data-test": "count" });
    var box = H("div", { class: "tscroll" }, table);

    // Phones hide the header row, so they sort here. Same state, same functions.
    var pick = H("select", { class: "select", id: sortId, "data-test": "sort-select", on: { change: function () { sortBy(pick.value); } } },
      [o.sortKey ? null : H("option", { value: "", disabled: true, text: "As listed" })].concat(cols.filter(canSort).map(function (c) { return H("option", { value: c.key, text: c.label }); })));
    var turn = H("button", { type: "button", class: "btn btn-sm", "data-test": "sort-dir", on: { click: function () { sortBy(sortKey); } } });
    var sorter = H("div", { class: "tsort" }, [H("label", { "for": sortId, text: "Sort by" }), pick, turn]);

    var density = savedDensity() || o.density || "comfortable";
    function setDensity(v) { density = v; table.classList.toggle("compact", v === "compact"); }
    var toggle = segmented({
      label: "Row density", value: density, options: [{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }],
      onChange: function (v) { setDensity(v); saveDensity(v); }
    });
    toggle.classList.add("tdens");
    setDensity(density);

    function lower(label) { return /^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label; }

    function paint() {
      var by = colOf(sortKey);
      shown = by ? rows.slice().sort(compare) : rows.slice();
      heads.forEach(function (th, i) {
        if (by && cols[i] === by) th.setAttribute("aria-sort", dir > 0 ? "ascending" : "descending");
        else th.removeAttribute("aria-sort");
      });
      pick.value = by ? sortKey : "";
      turn.disabled = !by;
      turn.hidden = !by;
      turn.textContent = dir > 0 ? "Ascending" : "Descending";
      turn.setAttribute("aria-label", "Sort direction: " + turn.textContent.toLowerCase());
      var maxes = cols.map(function (c) {
        return c.type !== "bar" ? 0 : !missing(c.max) ? c.max : Math.max.apply(null, [0].concat(rows.map(function (r) { return Number(r[c.key]) || 0; })));
      });
      if (shown.length) Shelf.replace(body, shown.map(function (row) { return rowNode(row, maxes); }));
      else Shelf.replace(body, H("tr", { class: "none", role: "row" }, H("td", { colspan: cols.length, role: "cell" },
        state(Object.assign({ kind: "empty", text: "No " + noun + " to show." }, o.empty)))));
      place();
      count.textContent = "Showing " + num(shown.length) + " of " + num(missing(total) ? rows.length : total) + " " + noun + (by && shown.length ? ", sorted by " + lower(by.label) : "") + ".";
    }

    function place() {
      if (!detail) return;
      var at = shown.map(keyOf).indexOf(detail.key);
      if (at >= 0) body.insertBefore(detail.row, body.children[at].nextSibling);
    }

    // A table wider than its box scrolls inside the box, so the box must be reachable from the keyboard.
    function fit() {
      var wide = table.offsetWidth > box.clientWidth + 1;
      box.classList.toggle("wide", wide);
      ["tabindex", "role", "aria-label"].forEach(function (name, i) {
        if (wide) box.setAttribute(name, ["0", "region", o.caption || "Table of " + noun][i]);
        else box.removeAttribute(name);
      });
    }
    if (window.ResizeObserver) new ResizeObserver(fit).observe(box);

    var node = H("div", { "data-test": "ledger-block" }, [
      H("div", { class: "tbar" }, [count, o.hint ? H("span", { class: "hint", text: o.hint }) : null, toggle]), sorter, box
    ]);
    node.update = function (nextRows, nextTotal) { rows = nextRows; if (nextTotal !== undefined) total = nextTotal; paint(); fit(); };
    node.select = function (row) {
      selected = row ? keyOf(row) : null;
      Array.prototype.filter.call(body.children, function (tr) { return !detail || tr !== detail.row; }).forEach(function (tr, i) {
        if (tr.hasAttribute("aria-selected")) tr.setAttribute("aria-selected", bool(selected !== null && keyOf(shown[i]) === selected));
      });
    };
    node.expand = function (key, content, attrs) {
      node.collapse();
      detail = { key: key, row: H("tr", Object.assign({ class: "detail", role: "row" }, attrs), H("td", { colspan: cols.length, role: "cell" }, content)) };
      place();
      fit();
      return detail.row;
    };
    node.collapse = function () {
      if (detail) detail.row.remove();
      detail = null;
    };
    paint();
    return node;
  }

  /* ---------- drawer ---------- */

  var openDrawer = null;

  // Makes everything on the page inert and returns what it changed, so that closing can undo exactly that.
  function freeze() {
    return Array.prototype.filter.call(document.body.children, function (n) {
      if (n.inert || n === toastBox || /^(SCRIPT|STYLE)$/.test(n.tagName)) return false;
      n.inert = true;
      return true;
    });
  }

  var FOCUSABLE = 'button:not([disabled]),a[href],input,select,textarea,summary,[tabindex="0"]';

  // Tab and Shift+Tab go round the stops inside node, so the focus never leaves it.
  function keepTab(e, node) {
    if (e.key !== "Tab") return;
    var stops = Array.prototype.filter.call(node.querySelectorAll(FOCUSABLE), function (n) { return n.getClientRects().length; });
    var at = stops.indexOf(document.activeElement);
    var next = at < 0 ? (e.shiftKey ? stops.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length;
    e.preventDefault();
    (stops[next] || node).focus();
  }

  // Opens at once. One drawer at a time: the rest of the page is inert while it is open. node.close() closes it.
  // Focus goes back to returnTo, or to what had it. onClose runs after closing.
  function drawer(o) {
    var back = o.returnTo || document.activeElement;
    if (openDrawer) { back = o.returnTo || openDrawer.returnTo; openDrawer.close(true); }
    var titleId = nextId("drawer"), closed = false, hidden;
    var node = H("aside", { class: "drawer", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, tabindex: "-1", "data-test": "drawer" }, [
      H("div", { class: "drawer-h" }, [
        H("div", { style: "flex:1;min-width:0" }, [o.code ? H("span", { class: "micro", text: o.code }) : null, H("h3", { id: titleId, "aria-level": 2, text: o.title })]),
        button({ kind: "small", icon: "x", label: o.closeLabel || "Close", test: "drawer-close", onClick: function () { node.close(); } })
      ]),
      H("div", { class: "drawer-b" }, o.body)
    ]);
    var scrim = H("div", { class: "scrim", "data-test": "scrim", on: { click: function () { node.close(); } } });
    function onKey(e) {
      if (e.defaultPrevented) return; // a dialog above has had this key
      if (e.key === "Escape") { e.preventDefault(); node.close(); } else keepTab(e, node);
    }

    node.returnTo = back;
    node.close = function (replaced) {
      if (closed) return;
      closed = true;
      openDrawer = null;
      document.removeEventListener("keydown", onKey);
      hidden.forEach(function (n) { n.inert = false; });
      [node, scrim].forEach(function (n) { n.classList.remove("on"); n.inert = true; });
      setTimeout(function () { node.remove(); scrim.remove(); }, 340); // after the slide (css .32s)
      if (!replaced && back && back.isConnected) back.focus();
      if (o.onClose) o.onClose();
    };

    hidden = freeze();
    document.body.append(scrim, node);
    void node.offsetWidth; // so that the slide starts from the closed position
    [node, scrim].forEach(function (n) { n.classList.add("on"); });
    document.addEventListener("keydown", onKey);
    openDrawer = node;
    node.focus();
    return node;
  }

  /* ---------- dialog ---------- */

  var openDialog = null;

  // dialog({title, body, test}): a small window in the middle, over everything, an open drawer included. Tab stays
  // inside it, Esc closes only it, and the focus goes back to what had it. node.close() closes it.
  function dialog(o) {
    if (openDialog) openDialog.close();
    var back = document.activeElement, titleId = nextId("dialog"), hidden;
    var node = H("div", { class: "dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, tabindex: "-1", "data-test": o.test || "dialog" }, [
      H("div", { class: "drawer-h" }, [
        H("h3", { id: titleId, "aria-level": 2, style: "flex:1", text: o.title }),
        button({ kind: "small", icon: "x", label: "Close", test: "dialog-close", onClick: function () { node.close(); } })
      ]),
      H("div", { class: "drawer-b" }, o.body)
    ]);
    var scrim = H("div", { class: "scrim on over", "data-test": "dialog-scrim", on: { click: function () { node.close(); } } });
    // On the window in the capture phase: this runs first, so the Esc never reaches a drawer underneath.
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); node.close(); return; }
      keepTab(e, node);
    }
    node.close = function () {
      if (openDialog !== node) return;
      openDialog = null;
      window.removeEventListener("keydown", onKey, true);
      hidden.forEach(function (n) { n.inert = false; });
      node.remove();
      scrim.remove();
      if (back && back.isConnected) back.focus();
    };
    hidden = freeze();
    document.body.append(scrim, node);
    window.addEventListener("keydown", onKey, true);
    openDialog = node;
    node.focus();
    return node;
  }

  /* ---------- toast, states ---------- */

  var toastBox = null, TOAST_MS = 3200, TONES = { ok: "check", warn: "alert", error: "x" };

  // quiet: not announced, for a text the page already puts in its own live region.
  function toast(text, tone, quiet) {
    var t = has(TONES, tone) ? tone : "ok";
    if (!toastBox || !toastBox.isConnected) document.body.appendChild(toastBox = H("div", { class: "toasts" }));
    var node = H("div", { class: "toast", role: quiet ? null : "status", "aria-hidden": quiet ? "true" : null, dataset: { tone: t }, "data-test": "toast" });
    toastBox.appendChild(node);
    // Filled after it is in the page: a screen reader announces a change of a status, not one that arrives full.
    setTimeout(function () { Shelf.replace(node, icon(TONES[t]), H("span", { text: text })); }, 30);
    setTimeout(function () { node.classList.add("out"); }, TOAST_MS);
    setTimeout(function () { node.remove(); }, TOAST_MS + 260);
    return node;
  }

  var STATES = {
    loading: { title: "Loading", role: "status" },
    empty: { title: "Nothing on this shelf", role: "status", icon: "empty" },
    error: { title: "The data could not be loaded", role: "alert", icon: "plug" }
  };

  // action: {text, onClick}, or just a function. On an error the button reads "Retry" unless text says otherwise.
  function state(o) {
    var kind = has(STATES, o.kind) ? o.kind : "loading", s = STATES[kind];
    var act = typeof o.action === "function" ? { onClick: o.action } : o.action, isError = kind === "error";
    // Retry usually replaces its own state, so the focus first moves to the box that holds it.
    function retry() {
      var home = node.parentNode;
      if (home) { home.tabIndex = -1; home.focus(); }
      act.onClick();
    }
    var node = H("div", { class: isError ? "state err" : "state", role: s.role, "data-test": "state", dataset: { kind: kind } }, [
      s.icon ? icon(s.icon, "big") : H("div", { class: "skel", "aria-hidden": "true" }, [H("i"), H("i"), H("i")]),
      H("b", { text: o.title || s.title }),
      o.text ? H("p", { text: o.text }) : null,
      act ? button({
        kind: isError ? "primary small" : "small", icon: isError ? "refresh" : null, text: act.text || (isError ? "Retry" : "Clear"),
        onClick: isError && act.onClick ? retry : act.onClick, href: act.href, test: isError ? "retry" : "state-action"
      }) : null
    ]);
    return node;
  }

  Shelf.ui = {
    S: S, num: num, card: card, statStrip: statStrip, callout: callout, guide: guide, risk: risk, stamp: stamp, cls: cls, xyz: xyz,
    pattern: pattern, lifecycle: lifecycle, lifecycleGlyph: lifecycleGlyph, group: group, orderStatus: orderStatus, httpChip: httpChip, gain: gain, flag: flag,
    notServed: notServed, barcode: barcode, code: code, button: button, segmented: segmented, slider: slider, stepper: stepper, coverBar: coverBar,
    docket: docket, board: board, planStatus: planStatus, ticket: ticket, timeline: timeline, filterChips: filterChips,
    glyphStrip: glyphStrip, pills: pills, classTiles: classTiles, spark: spark, search: search, ledger: ledger, drawer: drawer, dialog: dialog, toast: toast, state: state
  };
})();
