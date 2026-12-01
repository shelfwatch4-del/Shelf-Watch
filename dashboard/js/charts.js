/* Shelfwatch charts (DESIGN.md section 7), ported from design-kit.html section 06. Exposes Shelf.charts.
   Every chart function returns a node. Colours come from CSS only. Load after ui.js. */
(function () {
  "use strict";

  var Shelf = window.Shelf, H = Shelf.el, U = Shelf.ui, S = U.S, num = U.num, M = Shelf.motion;
  var NARROW = 520, TIE = 0.5;

  function still() { return !M || M.reducedMotion(); }
  function missing(v) { return v === null || v === undefined || v === "" || !isFinite(Number(v)); }
  function values(rows, key) { return rows.map(function (r) { return r[key]; }).filter(function (v) { return !missing(v); }).map(Number); }
  function maxOf(list) { return Math.max.apply(null, list.concat(0)); }
  function unitText(v, d, unit) { var t = num(v, d); return t === "n/a" || !unit ? t : t + (unit === "%" ? "" : " ") + unit; }
  function signed(v, d, unit) { var t = unitText(v, d, unit); return Number(v) > 0 && /[1-9]/.test(t) ? "+" + t : t; }
  function delay(i) { return "--i:" + Math.min(i, 17); } // 17 x 35 ms: the last bar starts before 600 ms

  function linear(d0, d1, r0, r1) { var span = d1 - d0 || 1; return function (v) { return r0 + (v - d0) / span * (r1 - r0); }; }
  function band(n, r0, r1) { var step = (r1 - r0) / (n || 1); return { step: step, at: function (i) { return r0 + step * (i + 0.5); } }; }
  function span(lo, hi) {
    var step = Shelf.niceTicks(hi - lo || Math.abs(hi) || 1).ticks[1], a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, ticks = [];
    if (b === a) b = a + step;
    for (var v = a; v <= b + step / 2; v += step) ticks.push(Number(v.toFixed(6)));
    return { lo: a, hi: b, ticks: ticks, decimals: step < 1 ? Math.min(3, Math.ceil(-Math.log10(step))) : 0 };
  }

  // Hatch fills live once per page. hatch() grey, hatch("y") yellow, hatch("r") red.
  function hatch(kind) {
    if (!document.getElementById("hatch-")) {
      document.body.appendChild(S("svg", { width: 0, height: 0, "aria-hidden": "true", style: "position:absolute" }, ["", "y", "r"].map(function (k) {
        return S("pattern", { id: "hatch-" + k, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, S("line", { x1: 0, y1: 0, x2: 0, y2: 6, "class": "hl" + k }));
      })));
    }
    return "url(#hatch-" + (kind || "") + ")";
  }

  function put(parent, tag, attrs, kids) { return parent.appendChild(S(tag, attrs, kids)); }
  function text(svg, x, y, str, cls, anchor) { return put(svg, "text", { x: x, y: y, "class": cls || "ax", "text-anchor": anchor || "start" }, str); }
  function line(svg, x1, y1, x2, y2, cls) { return put(svg, "line", { x1: x1, y1: y1, x2: x2, y2: y2, "class": cls }); }
  function rect(svg, x, y, w, h, cls, attrs) { return put(svg, "rect", Object.assign({ x: x, y: y, width: Math.max(0, w), height: Math.max(0, h), "class": cls }, attrs)); }

  // frame(host, {aria, height: n or fn(width), draw(svg, width, height)}): draws at the width of its box; host.redraw() draws now.
  function frame(host, o) {
    var width = 0, guessed = false, timer;
    host.classList.add("chart", "reveal");
    host.setAttribute("role", "img");
    host.setAttribute("aria-label", o.aria);
    host.dataset.test = "chart";
    host.redraw = function () {
      if (host.clientWidth) guessed = false; else if (!width) guessed = true;
      width = host.clientWidth || width || 640; // a guess until it is in the page
      var h = typeof o.height === "function" ? o.height(width) : o.height;
      var svg = S("svg", { viewBox: "0 0 " + width + " " + h, "class": still() || host.classList.contains("in") ? "" : "draw", "data-test": "chart-svg" });
      if (host.firstChild) host.replaceChild(svg, host.firstChild); else host.appendChild(svg);
      o.draw(svg, width, h);
    };
    host.redraw();
    var watch = window.ResizeObserver && new ResizeObserver(function () {
      clearTimeout(timer);
      if (guessed && host.clientWidth) { // first time in the page: drawn again before this frame is painted
        watch.unobserve(host);           // the redraw may change the height, which must not call back at once
        host.redraw();
        return setTimeout(function () { watch.observe(host); });
      }
      timer = setTimeout(function () { if (host.clientWidth && host.clientWidth !== width) host.redraw(); }, 150); // after a resize settles
    });
    if (watch) watch.observe(host);
    if (M) M.reveal(host);
    return host;
  }
  function chart(o) { return frame(H("div"), o); }
  function dec(o, d) { return o.decimals === undefined ? d : o.decimals; }
  function axisNote(ax, o, unit) { return ax.lo > 0 ? "Axis starts at " + unitText(ax.lo, ax.decimals, unit || o.unit) + ", not zero." : ""; }
  function withNote(host, note) { return note ? H("div", {}, [host, H("p", { class: "hint", "data-test": "chart-note", text: note })]) : host; }

  function gridY(svg, x0, x1, y, ticks, unit) {
    ticks.forEach(function (t) {
      line(svg, x0, y(t), x1, y(t), t === 0 ? "base" : "gridl");
      text(svg, x0 - 8, y(t) + 4, num(t) + (unit === "%" ? unit : ""), "ax", "end");
    });
  }
  function gridX(svg, x, y0, y1, ax, unit) {
    ax.ticks.forEach(function (t, i) {
      line(svg, x(t), y0, x(t), y1, "gridl");
      if (ax.ticks.length < 7 || i % 2 === 0) text(svg, Math.max(14, x(t)), y1 + 18, num(t, ax.decimals) + (unit === "%" ? unit : ""), "ax", "middle");
    });
  }
  function labelsX(svg, x, labels, y, room) {
    var every = Math.max(1, Math.ceil(labels.length * 58 / room)), last = labels.length - 1;
    var end = svg.viewBox.baseVal.width - 21; // a centred label at the edge would be cut
    labels.forEach(function (l, i) { if ((last - i) % every === 0) text(svg, Math.min(end, x(i)), y, l, "ax", "middle"); });
  }

  // A line through [x, y] points; null leaves a gap. area: the y of the baseline, for the hatched area under it.
  function path(svg, pts, area) {
    var runs = [[]];
    pts.forEach(function (p) { if (p) runs[runs.length - 1].push(p); else runs.push([]); });
    runs.filter(function (r) { return r.length; }).forEach(function (r) {
      var d = "M" + r.map(function (p) { return p.join(" "); }).join("L");
      if (area !== undefined) put(svg, "path", { d: d + "V" + area + "H" + r[0][0] + "Z", "class": "area fade", fill: hatch() });
      put(svg, "path", { d: d, "class": "line", pathLength: 1, style: "--len:1" });
    });
  }

  function annotate(svg, x, y, str, anchor) {
    line(svg, x, y - 8, x, y - 18, "leader fade");
    text(svg, x + (anchor === "end" ? -6 : 6), y - 12, str, "annot fade", anchor);
  }

  // scanner(host, svg, [{x, y, value, text}], top, bottom): pointer and arrow keys; call it on every draw.
  function scanner(host, svg, points, top, bottom) {
    var rule = line(svg, 0, top, 0, bottom, "scan"), dot = put(svg, "circle", { r: 5, "class": "scan-dot" });
    var first = !host.scan;
    host.scan = { at: first ? null : host.scan.at };
    host.scan.show = function (i) {
      var p = points[i], w = host.clientWidth || 640;
      host.scan.at = i;
      rule.setAttribute("x1", p.x); rule.setAttribute("x2", p.x);
      dot.setAttribute("cx", p.x); dot.setAttribute("cy", p.y);
      Shelf.replace(host.tag, H("b", { text: p.value }), " " + p.text);
      var tw = host.tag.offsetWidth, left = p.x + 12 + tw > w ? p.x - 12 - tw : p.x + 12;
      host.tag.style.left = Math.max(0, Math.min(left, w - tw)) + "px";
      host.tag.style.top = p.y + "px";
      host.classList.add("scanning");
    };
    host.scan.near = function (px) {
      return points.reduce(function (best, p, i) { return Math.abs(p.x - px) < Math.abs(points[best].x - px) ? i : best; }, 0);
    };
    host.scan.count = points.length;
    if (!first || !points.length) return;

    var last = null, queued = false;
    host.tag = host.appendChild(H("div", { class: "ptag", "aria-hidden": "true", "data-test": "readout" }));
    host.tabIndex = 0;
    // A picture's own children are not read out, so the arrow keys say the readout in a live region outside it.
    var live = document.querySelector('[data-test="scan-live"]') || document.body.appendChild(H("div", { class: "sr", "aria-live": "polite", "data-test": "scan-live" }));
    function hide() { last = null; host.classList.remove("scanning"); }
    host.addEventListener("pointermove", function (e) {
      last = e.clientX;
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () {
        queued = false;
        if (last !== null) host.scan.show(host.scan.near((last - host.getBoundingClientRect().left) / Shelf.zoomOf(host)));
      });
    });
    host.addEventListener("pointerleave", hide);
    host.addEventListener("blur", hide);
    host.addEventListener("keydown", function (e) {
      var step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0, at = host.scan.at;
      if (!step) return;
      e.preventDefault();
      host.scan.show(at === null ? (step > 0 ? 0 : host.scan.count - 1) : Math.max(0, Math.min(host.scan.count - 1, at + step)));
      live.textContent = host.tag.textContent;
    });
  }

  // forecast({points: [{label, value or null}], next: {label, value, lo, hi}, unit, aria})
  function forecast(o) {
    var pts = o.points, next = o.next, n = pts.length, all = values(pts, "value").concat(values([next], "value"), values([next], "hi"));
    var ax = Shelf.niceTicks(maxOf(all) * 1.08), host = H("div");
    return frame(host, {
      aria: o.aria, height: 300, draw: function (svg, w, h) {
        var narrow = w < NARROW, l = 52, r = narrow ? 24 : 140, top = 22, bottom = h - 36;
        var x = linear(0, n, l, w - r), y = linear(0, ax.top, bottom, top), half = (x(1) - x(0)) / 2;
        rect(svg, x(n) - half, top, half * 2 + (narrow ? 0 : 20), bottom - top, "soon");
        gridY(svg, l, w - r + (narrow ? 0 : 20), y, ax.ticks);
        labelsX(svg, x, pts.concat(next).map(function (p) { return p.label; }), h - 12, w - l - r);
        text(svg, narrow ? w : x(n), top - 8, "Next week", "annot-mu", narrow ? "end" : "middle");
        var xy = pts.map(function (p, i) { return missing(p.value) ? null : [x(i), y(p.value)]; }), last = xy[n - 1];
        path(svg, xy, bottom);
        xy.forEach(function (p) { if (p) put(svg, "circle", { cx: p[0], cy: p[1], r: 3.5, "class": "dot fade" }); });
        var marks = pts.map(function (p, i) { return missing(p.value) ? null : { x: x(i), y: y(p.value), value: num(p.value), text: (o.unit || "units") + " · week of " + p.label }; }).filter(Boolean);
        var peak = marks.reduce(function (a, b) { return !a || b.y < a.y ? b : a; }, null);
        if (peak) annotate(svg, peak.x, peak.y, "Peak " + peak.value, peak.x > w * 0.6 ? "end" : "start");
        if (!missing(next.value)) {
          if (last) line(svg, last[0], last[1], x(n), y(next.value), "ahead fade");
          if (!missing(next.lo) && !missing(next.hi)) rect(svg, x(n) - 9, y(next.hi), 18, y(next.lo) - y(next.hi), "band fade", { fill: hatch("y"), "data-test": "band" });
          put(svg, "circle", { cx: x(n), cy: y(next.value), r: 7, "class": "pin fade", "data-test": "pin" });
          if (!narrow) {
            line(svg, x(n) + 12, y(next.value), x(n) + 24, y(next.value), "leader fade");
            text(svg, x(n) + 28, y(next.value) - 2, num(next.value) + " forecast", "annot fade");
            if (!missing(next.lo) && !missing(next.hi)) text(svg, x(n) + 28, y(next.value) + 13, "range " + num(next.lo) + " to " + num(next.hi), "annot-mu fade");
          }
          marks.push({ x: x(n), y: y(next.value), value: num(next.value), text: (o.unit || "units") + " · forecast, " + next.label });
        }
        scanner(host, svg, marks, top, bottom);
      }
    });
  }

  // Only a feature group has a colour; any other bar is a plain data mark.
  function groupColour(g) { return /^(base|g[1-4])$/.test(g) ? "var(--c-" + g + ")" : "var(--bar)"; }
  function htmlChart(cls, aria, kids) { return H("div", { class: cls + (still() ? "" : " draw"), role: "img", "aria-label": aria, "data-test": "chart" }, kids); }
  function shown(kids) { var node = H("div", { class: "reveal" }, kids); if (M) M.reveal(node); return node; }
  function bar(i, width, cls) { return H("b", { class: "grow grow-x" + (cls ? " " + cls : ""), style: delay(i) + ";--w:" + Math.max(0, Math.min(100, width)).toFixed(2) + "%", "data-test": "bar" }); }

  function scaleRow(list) { return H("div", { class: "scale-note", "aria-hidden": "true", "data-test": "scale" }, list.map(function (t) { return H("span", { text: t }); })); }

  // hbars({rows: [{label, sub, value, text, group, notServed, key}], unit, decimals, max, scaleLabel, legend: [{key, label}], aria})
  function hbars(o) {
    var max = o.max || Shelf.roundMax(maxOf(values(o.rows, "value"))), pressed = null, chips;
    var rows = o.rows.map(function (r, i) {
      return H("div", { class: r.notServed ? "hbar ns" : "hbar", style: "--c:" + groupColour(r.group), "data-test": "hbar" }, [
        H("span", { class: "nm" }, [r.label, r.notServed ? [" ", U.notServed()] : null, r.sub ? H("small", { text: r.sub }) : null]),
        H("span", { class: "trk" }, bar(i, missing(r.value) ? 0 : r.value / max * 100)),
        H("span", { class: "v", text: r.text || unitText(r.value, o.decimals, o.unit) })
      ]);
    });
    var list = htmlChart("hbars", o.aria, rows);
    function light(key) {
      list.classList.toggle("dim", key !== null);
      rows.forEach(function (node, i) { node.classList.toggle("hot", key !== null && o.rows[i].key === key); });
    }
    if (o.legend) {
      chips = U.filterChips({ label: "Highlight", items: o.legend, onChange: function (keys, key) { pressed = keys.length ? key : null; chips.set(pressed === null ? [] : [key]); light(pressed); } });
      Array.prototype.forEach.call(chips.children, function (c, i) {
        c.addEventListener("pointerenter", function () { light(o.legend[i].key); });
        c.addEventListener("pointerleave", function () { light(pressed); });
      });
    }
    return shown([chips, list, scaleRow(["0", o.scaleLabel || "", unitText(max, 0, o.unit)])]);
  }

  // diverging({rows: [{label, sub, delta, value, gain, served}], unit, format(delta), decimals, valueUnit, heads: [name, value, gain], aria}).
  // delta below zero is better and goes right. gain: yes | flat | worse | reference, decided by the caller. served: true, or
  // the words for the flag when "Served" alone would say too much.
  function diverging(o) {
    var max = maxOf(values(o.rows, "delta").map(Math.abs)) || 1, d = dec(o, 2), heads = o.heads || ["", "", ""];
    function micro(t) { return H("span", { class: "micro", text: t }); }
    return shown(htmlChart("div", o.aria, [
      H("div", { class: "div-row hd" }, [micro(heads[0]), H("div", { class: "axis-ends" }, ["← worse", "0", "better →"].map(function (t) { return H("span", { text: t }); })), micro(heads[1]), micro(heads[2])])
    ].concat(o.rows.map(function (r, i) {
      var v = missing(r.delta) ? 0 : Number(r.delta), f = Math.abs(v) / max, side = v > 0 ? "right" : "left"; // --room (charts.css) leaves space for the label
      return H("div", { class: r.served ? "div-row served" : "div-row", "data-test": "div-row", "data-mark": r.served ? "served" : null }, [
        H("span", { class: "nm" }, [r.label, r.served ? [" ", U.flag(r.served === true ? "Served" : r.served)] : null, r.sub ? H("small", {}, r.sub) : null]),
        H("div", { class: "dtrack", style: "--f:" + f.toFixed(4) }, [v ? bar(i, f * 100, v < 0 ? "better" : "worse grow-l") : null, H("em", { style: side + ":calc(50% + var(--f) * var(--room) + 6px)", text: o.format ? o.format(r.delta) : signed(r.delta, d, o.unit) })]),
        H("span", { class: "wape", text: unitText(r.value, d, o.valueUnit) }), H("span", { class: "g" }, r.gain ? U.gain(r.gain) : null)
      ]);
    }))));
  }

  function lane(svg, narrow, l, cy, label, cls) { return narrow ? text(svg, 0, cy - 12, label, cls) : text(svg, l - 10, cy + 4, label, cls, "end"); }

  // lollipop({rows: [{label, value, role: "served" | "baseline"}], unit, decimals, lane, aria}): lower is better. lane: the
  // width kept for the names on a wide chart (also in beeswarm).
  // The bracket joins the served model and the best baseline when they are less than 0.5 apart.
  function lollipop(o) {
    var rows = o.rows.filter(function (r) { return !missing(r.value); }).slice().sort(function (a, b) { return a.value - b.value; });
    var d = dec(o, 1), all = values(rows, "value"), ax = span(Math.min.apply(null, all.concat(all.length ? [] : 0)), maxOf(all));
    function find(role) { return rows.map(function (r) { return r.role; }).indexOf(role); }
    var s = find("served"), b = find("baseline"), gap = s < 0 || b < 0 ? Infinity : Math.round(Math.abs(rows[s].value - rows[b].value) * 1e6) / 1e6;
    return withNote(chart({
      aria: o.aria, height: function (w) { return 10 + rows.length * (w < NARROW ? 42 : 30) + 30; }, draw: function (svg, w, h) {
        var narrow = w < NARROW, rh = narrow ? 42 : 30, l = narrow ? 4 : o.lane || 150, x = linear(ax.lo, ax.hi, l, w - 110), ends = [], mid = function (i) { return 10 + rh * i + (narrow ? 30 : 15); };
        gridX(svg, x, 10, h - 30, ax, o.unit);
        rows.forEach(function (r, i) {
          var key = i === s || i === b, cy = mid(i);
          lane(svg, narrow, l, cy, r.label, key ? "ax strong" : "ax");
          line(svg, l, cy, x(r.value), cy, key ? "leader" : "stem");
          if (i === b) rect(svg, x(r.value) - 6, cy - 6, 12, 12, "fade mark", { "data-test": "dot" }); // the baseline is a square
          else put(svg, "circle", { cx: x(r.value), cy: cy, r: key ? 7 : 4.5, "class": "fade " + (i === s ? "best" : "other"), "data-test": "dot" });
          text(svg, x(r.value) + (key ? 12 : 9), cy + 4, unitText(r.value, d, o.unit), key ? "ax strong" : "ax");
          ends.push(x(r.value) + 60);
        });
        if (gap >= TIE) return;
        var bx = maxOf(ends.slice(Math.min(s, b), Math.max(s, b) + 1)), y0 = mid(s), y1 = mid(b);
        put(svg, "path", { d: "M" + (bx - 6) + " " + y0 + "H" + bx + "V" + y1 + "H" + (bx - 6), "class": "bracket fade", "data-test": "tie" });
        text(svg, bx + 5, (y0 + y1) / 2 + 4, "tied", "annot fade");
      }
    }), (axisNote(ax, o) + (gap < TIE ? " Tied: " + num(gap, d) + (o.unit === "%" ? " pts" : "") + " apart, less than " + TIE + "." : "")).trim());
  }

  // Greedy word wrap to lines of about `max` characters.
  function wrapText(str, max) {
    return String(str).split(" ").reduce(function (lines, word) {
      var i = lines.length - 1;
      if (lines[i] && (lines[i] + " " + word).length > max) lines.push(word);
      else lines[i] = lines[i] ? lines[i] + " " + word : word;
      return lines;
    }, [""]);
  }

  // waterfall({base, steps: [{label, value, title}], output, baseLabel, outputLabel, unit, decimals, lane, aria}). lane: the width
  // kept for the names on a wide chart. A name too long for its room wraps, and every row grows with the longest.
  function waterfall(o) {
    var run = Number(o.base), d = dec(o, 1), bars = [{ label: o.baseLabel || "Base value", to: run, kind: "base" }], all = [run, Number(o.output)];
    o.steps.forEach(function (s) { var from = run; run += Number(s.value); all.push(run); bars.push({ label: s.label, title: s.title, from: from, to: run, v: s.value, kind: s.value < 0 ? "down" : "up" }); });
    bars.push({ label: o.outputLabel || "Model output", to: Number(o.output), kind: "out" });
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), ax = span(lo - (hi - lo) * 0.08, hi), CLS = { base: "solid", out: "best", up: "mark", down: "hatched" };
    var wide = o.lane || 230;
    function layout(w) {
      var narrow = w < NARROW, chars = Math.floor((narrow ? w : wide - 10) / 7);
      var names = bars.map(function (b) { return wrapText(b.label, chars); }), most = Math.max.apply(null, names.map(function (n) { return n.length; }));
      return { narrow: narrow, names: names, most: most, rh: narrow ? 32 + most * 14 : Math.max(28, most * 14 + 8) };
    }
    return withNote(chart({
      aria: o.aria, height: function (w) { return bars.length * layout(w).rh + 38; }, draw: function (svg, w, h) {
        var g = layout(w), narrow = g.narrow, rh = g.rh, l = narrow ? 16 : wide, x = linear(ax.lo, ax.hi, l, w - 70);
        gridX(svg, x, 8, h - 30, ax);
        bars.forEach(function (b, i) {
          var total = b.from === undefined, a = total ? ax.lo : b.from, top = 8 + rh * i + (narrow ? 8 + g.most * 14 : (rh - 16) / 2), x0 = x(Math.min(a, b.to)), x1 = x(Math.max(a, b.to));
          if (!total) line(svg, x(a), top - (narrow ? 3 : rh - 16), x(a), top, "link"); // narrow: a tick, as the name sits above the bar
          var parts = g.names[i], up = (parts.length - 1) * (narrow ? 14 : 7);
          var t = lane(svg, narrow, l, top + 8 - up, parts.length > 1 ? "" : parts[0], total ? "annot" : "annot step");
          if (narrow) t.setAttribute("x", 2);
          if (parts.length > 1) parts.forEach(function (part, k) { put(t, "tspan", { x: t.getAttribute("x"), dy: k ? 14 : 0 }, k ? " " + part : part); });
          if (b.title) put(t, "title", {}, b.title);
          rect(svg, x0, top, Math.max(2, x1 - x0), 16, CLS[b.kind] + " grow grow-x" + (b.to < a ? " grow-l" : ""), { style: delay(i), fill: b.kind === "down" ? hatch() : "", "data-test": "wf-bar", "data-kind": b.kind });
          text(svg, x1 + 8, top + 12, total ? num(b.to, d) : signed(b.v, d), total ? "ax strong fade" : "ax fade");
        });
      }
    }), axisNote(ax, o, o.unit || "units"));
  }

  // beeswarm({rows: [{group, value, best, label, flag}], unit, decimals, lane, aria}): one lane per group, the best trial
  // flagged with its value, or with the words in flag.
  function beeswarm(o) {
    var rows = o.rows.filter(function (r) { return !missing(r.value); }), names = [], all = values(rows, "value"), d = dec(o, 1);
    rows.forEach(function (r) { if (names.indexOf(r.group) < 0) names.push(r.group); });
    var ax = span(Math.min.apply(null, all.concat(all.length ? [] : 0)), all.length ? Math.max.apply(null, all) : 1);
    return withNote(chart({
      // A lane holds the flag above the dots (they stack up to 36 px each way); on a narrow chart also the name above that.
      aria: o.aria, height: function (w) { return names.length * (w < NARROW ? 136 : 110) + 30; }, draw: function (svg, w, h) {
        var narrow = w < NARROW, l = narrow ? 12 : o.lane || 130, x = linear(ax.lo, ax.hi, l, w - 24);
        gridX(svg, x, 4, h - 30, ax, o.unit);
        names.forEach(function (g, k) {
          var cy = narrow ? 136 * k + 88 : 110 * k + 64, placed = [];
          text(svg, narrow ? 0 : l - 14, narrow ? cy - 66 : cy + 4, g, "ax strong", narrow ? "start" : "end");
          rows.filter(function (r) { return r.group === g; }).sort(function (a, b) { return (b.best ? 1 : 0) - (a.best ? 1 : 0); }).forEach(function (r) {
            var px = x(r.value), dy = 0, s = 1;
            while (s < 8 && placed.some(function (p) { return Math.hypot(p[0] - px, p[1] - dy) < 10; })) { dy = (s % 2 ? 1 : -1) * Math.ceil(s / 2) * 9; s += 1; }
            placed.push([px, dy]);
            put(put(svg, "circle", { cx: px, cy: cy + dy, r: r.best ? 7 : 4.5, "class": "fade " + (r.best ? "best" : "mark"), "data-test": r.best ? "best" : "dot" }), "title", {}, r.label || unitText(r.value, d, o.unit));
            if (r.best) { var half = r.flag ? 70 : 44; text(svg, Math.max(half, Math.min(w - half, px)), cy - 46, r.flag || "Best " + unitText(r.value, d, o.unit), "annot fade", "middle"); }
          });
        });
      }
    }), axisNote(ax, o));
  }

  // columns({rows: [{label, value or null, text, bias}], unit, decimals, max, noneText, aria}). With a bias, small bars underneath:
  // above the line over-forecast, below it (hatched) under-forecast. A null value is an empty dashed column.
  function columns(o) {
    var rows = o.rows, ax = Shelf.niceTicks(o.max || maxOf(values(rows, "value"))), biases = values(rows, "bias"), bm = maxOf(biases.map(Math.abs)), low = biases.length ? 74 : 0;
    return chart({
      aria: o.aria, height: 230 + low, draw: function (svg, w, h) {
        var l = 48, x = band(rows.length, l, w), bw = Math.min(46, x.step * 0.62), bottom = h - low - 28, y = linear(0, ax.top, bottom, 20), zero = h - 36;
        gridY(svg, l, w, y, ax.ticks, o.unit);
        labelsX(svg, x.at, rows.map(function (r) { return r.label; }), bottom + 18, w - l);
        if (low) { text(svg, l - 8, zero + 4, "Bias", "ax", "end"); line(svg, l, zero, w, zero, "base"); }
        rows.forEach(function (r, i) {
          var cx = x.at(i), bh = bm && !missing(r.bias) ? Math.abs(r.bias) / bm * 30 : 0, node;
          if (missing(r.value)) {
            node = rect(svg, cx - bw / 2, 20, bw, bottom - 20, "none", { "data-test": "col-none" });
            if (o.noneText && x.step > 38) text(svg, cx, bottom - 8, o.noneText, "ax", "middle");
          } else {
            node = rect(svg, cx - bw / 2, y(r.value), bw, bottom - y(r.value), "mark grow", { style: delay(i), "data-test": "col" });
            if (x.step > 38) text(svg, cx, y(r.value) - 6, r.text || unitText(r.value, o.decimals, o.unit === "%" ? "%" : ""), "ax strong fade", "middle");
          }
          put(node, "title", {}, r.label + ": " + (missing(r.value) ? o.noneText || "n/a" : unitText(r.value, o.decimals, o.unit)));
          if (bh) put(rect(svg, cx - bw / 2, r.bias > 0 ? zero - bh : zero, bw, bh, (r.bias > 0 ? "mark" : "hatched") + " fade", { fill: r.bias > 0 ? "" : hatch(), "data-test": "bias" }), "title", {}, r.label + ": bias " + signed(r.bias, 0, "units"));
        });
      }
    });
  }

  // bullet({rows: [{label, value, text}], target, max, unit, decimals, aria}): the words (within or below target) come from the caller.
  function bullet(o) {
    var max = o.max || Shelf.roundMax(maxOf(values(o.rows, "value").concat(o.target || 0)));
    return shown([htmlChart("bullets", o.aria, o.rows.map(function (r, i) {
      return H("div", { class: "bullet", "data-test": "bullet" }, [H("span", { text: r.label }),
        H("span", { class: "trk" }, [bar(i, missing(r.value) ? 0 : r.value / max * 100), missing(o.target) ? null : H("i", { style: "--at:" + (o.target / max * 100).toFixed(2) + "%", "data-test": "target" })]),
        H("span", { text: r.text || unitText(r.value, o.decimals, o.unit) })]);
    })), scaleRow(["0", missing(o.target) ? "" : "target " + unitText(o.target, 0, o.unit), unitText(max, 0, o.unit)])]);
  }

  // replay({rows: [{label, onHand, order, arrived, unmet}], aria})
  function replay(o) {
    var rows = o.rows, host = H("div"), ax = Shelf.niceTicks(maxOf(values(rows, "onHand").concat(values(rows, "order"), values(rows, "unmet"))));
    return frame(host, {
      aria: o.aria, height: 250, draw: function (svg, w, h) {
        var l = 52, bottom = h - 40, x = linear(0, Math.max(1, rows.length - 1), l + 12, w - 16), y = linear(0, ax.top, bottom, 16), bw = Math.max(3, Math.min(18, (w - l) / (rows.length || 1) * 0.6));
        gridY(svg, l, w, y, ax.ticks);
        rows.forEach(function (r, i) {
          if (r.unmet > 0) rect(svg, x(i) - bw / 2, y(r.unmet), bw, bottom - y(r.unmet), "unmet fade", { fill: hatch("r"), "data-test": "unmet" });
          if (r.arrived > 0) line(svg, x(i), bottom, x(i), bottom + 9, "tick2");
        });
        path(svg, rows.map(function (r, i) { return missing(r.onHand) ? null : [x(i), y(r.onHand)]; }));
        rows.forEach(function (r, i) { if (r.order > 0) put(svg, "path", { d: "M" + x(i) + " " + (y(r.order) - 7) + "l7 7-7 7-7-7z", "class": "best fade", "data-test": "order" }); });
        labelsX(svg, x, rows.map(function (r) { return r.label; }), h - 12, w - l - 40);
        scanner(host, svg, rows.map(function (r, i) {
          return { x: x(i), y: y(missing(r.onHand) ? 0 : r.onHand), value: num(r.onHand), text: "on hand · " + r.label + (r.unmet > 0 ? " · " + num(r.unmet) + " unmet" : "") };
        }), 16, bottom);
      }
    });
  }

  // calendar({rows: [{label, on}], onText, aria}): one square per week, a marked one is crossed as well as coloured.
  function calendar(o) {
    return H("div", { class: "cal", role: "img", "aria-label": o.aria, "data-test": "chart" }, o.rows.map(function (r) {
      return H("i", { class: r.on ? "on" : null, title: r.label + (r.on ? ": " + (o.onText || "stockout") : ""), text: r.on ? "×" : "", "data-test": r.on ? "week-on" : "week" });
    }));
  }

  // asTable(chart, rows, columns, {noun, caption}): adds "Show as table", which swaps the chart for a ledger of the same data.
  function asTable(host, rows, cols, o) {
    var pic = H("div", {}, host), tab = H("div", { hidden: true }), btn = U.button({
      kind: "small", text: "Show as table", test: "as-table", onClick: function () {
        if (!tab.firstChild) tab.appendChild(U.ledger({ columns: cols, rows: rows, countLabel: (o && o.noun) || "rows", caption: o && o.caption }));
        tab.hidden = !tab.hidden;
        pic.hidden = !tab.hidden;
        btn.textContent = tab.hidden ? "Show as table" : "Show chart";
        if (tab.hidden && host.redraw) host.redraw();
      }
    });
    return H("div", { "data-test": "chart-block" }, [pic, tab, H("div", { class: "chart-act" }, btn)]);
  }

  Shelf.charts = {
    put: put, text: text, line: line, rect: rect, still: still, linear: linear, band: band, hatch: hatch, frame: frame, scanner: scanner, asTable: asTable, forecast: forecast, hbars: hbars, diverging: diverging,
    lollipop: lollipop, waterfall: waterfall, beeswarm: beeswarm, columns: columns, bullet: bullet, replay: replay, calendar: calendar
  };
})();
