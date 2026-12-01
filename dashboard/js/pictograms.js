/* Shelfwatch pictograms (DESIGN.md section 8), ported from design-kit.html section 07. Exposes Shelf.pict.
   They draw the numbers and classes they are given; no business rule is worked out here. Load after charts.js. */
(function () {
  "use strict";

  var Shelf = window.Shelf, H = Shelf.el, U = Shelf.ui, S = U.S, num = U.num, C = Shelf.charts, M = Shelf.motion;
  var CARTON = "M3 9l12-6 12 6v13l-12 6-12-6z", MAX_CARTONS = 40;

  var put = C.put, text = C.text, line = C.line, rect = C.rect, still = C.still;
  function has(v) { return v !== null && v !== undefined && v !== "" && isFinite(Number(v)); }
  function count(n, one, many) { return num(n) + " " + (n === 1 ? one : many || one + "s"); }
  function onceSeen(host, fn) { if (still()) fn(); else M.once(host, fn); }

  function carton(share, i) {
    // A part carton is filled in proportion, held between 10% and 90% so both parts show; the number beside it is exact.
    var part = share < 1, w = part ? 3 + 24 * Math.max(0.1, Math.min(0.9, share)) : 30, edges = "M3 9l12 6 12-6M15 15v13M9 6l12 6";
    // The fill's own outline closes it, so the cut ends on the carton's outline. Its stroke (1.6) lies on the larger side of w.
    var c = part ? w + (share > 0.5 ? -0.8 : 0.8) : w;
    // The inner <svg> clips the lid and corner lines at the cut, so a part carton needs no clip path.
    return S("svg", { viewBox: "0 0 30 30", "class": still() ? "" : "pop", style: "--i:" + Math.min(i, 10), "data-test": part ? "carton-part" : "carton" }, [
      part ? S("path", { d: CARTON + edges, "class": "box-rest" }) : null,
      S("path", { "class": "box", d: part ? cutCarton(c) : CARTON }),
      S("svg", { width: c, height: 30 }, S("path", { "class": "box-l", d: edges }))
    ]);
  }

  // The carton outline left of x = c. Its top and bottom edges rise and fall 1 in 2 from the middle.
  function cutCarton(c) {
    var off = Math.abs(c - 15) / 2, past = c > 15;
    return "M3 9" + (past ? "L15 3" : "") + "L" + c + " " + (3 + off) + "L" + c + " " + (28 - off) + (past ? "L15 28" : "") + "L3 22Z";
  }

  // One carton is 100 units from 300 units up, else 10.
  function cartonSize(units) { return units >= 300 ? 100 : 10; }

  function cartons(units) {
    var n = Math.max(0, Number(units) || 0), per = cartonSize(n), full = Math.floor(n / per), part = n / per - full, list = [];
    for (var i = 0; i < Math.min(full, MAX_CARTONS); i++) list.push(carton(1, i));
    if (full > MAX_CARTONS) list.push(H("span", { class: "hint", text: "+ " + num(full - MAX_CARTONS) + " more" }));
    else if (part > 0.01) list.push(carton(part, full));
    var node = H("div", { class: "iso", role: "img", "data-test": "pict", "aria-label": num(units) + " units: " + count(full, "carton") + " of " + per + (part > 0.01 ? " and part of one" : "") }, list);
    node.per = per; // for a caption beside the row
    return node;
  }

  // A few small cartons beside a number that is already shown (at most five, then "+N"). per: the units one carton stands
  // for, so that a list can use one scale for all its lines; without it each number picks its own.
  function miniCartons(units, per) {
    per = per || cartonSize(units);
    var n = Math.max(0, Math.ceil(units / per)), shown = Math.min(n, 5), kids = [];
    for (var i = 0; i < shown; i++) kids.push(Shelf.icon("carton"));
    if (n > shown) kids.push(H("span", { text: "+" + (n - shown) }));
    return H("span", { class: "minis", "aria-hidden": "true", "data-test": "mini-cartons" }, kids);
  }

  // chanceGrid(0.18): 4 of 20 squares and node.sentence "About 4 in 20 weeks like this one would run out."
  function chanceGrid(p) {
    var known = !(p === null || p === undefined || p === "") && isFinite(p), k = known ? Math.max(0, Math.min(20, Math.round(Number(p) * 20))) : 0, cells = [];
    for (var i = 0; i < 20; i++) cells.push(H("i", { class: i < k ? "on" : null, "data-test": i < k ? "chance-on" : "chance-off" }));
    var sentence = !known ? "The chance of running out is not known." : (k ? "About " + k + " in 20" : "Fewer than 1 in 20") + " weeks like this one would run out.";
    var node = H("div", { class: "chance-box" }, [
      H("div", { class: "chance", role: "img", "aria-label": k + " of 20 squares filled. " + sentence, "data-test": "pict" }, cells), H("p", { "data-test": "chance-text", text: sentence })
    ]);
    node.sentence = sentence;
    return node;
  }

  // risk is the class the API returned; the three numbers only place the marks. Without a known class the fill is neutral.
  // height: 250 unless given (the small preview in an editor).
  function binGauge(o) {
    // A value the caller leaves out (null or missing) gets no tick and no label; nothing is filled in for it.
    var known = isRisk(o.risk), hand = Number(o.onHand) || 0, hasNeed = has(o.needed), hasRop = has(o.reorderPoint);
    var need = hasNeed ? Number(o.needed) : 0, rop = hasRop ? Number(o.reorderPoint) : 0;
    var ax = Shelf.niceTicks(Math.max(hand, need, rop) * 1.05);
    return C.frame(H("div", { class: "gauge" }), {
      aria: "Stock on hand " + num(o.onHand) + " units" + (hasNeed ? ", needed before delivery " + num(o.needed) : "") + (hasRop ? ", reorder point " + num(o.reorderPoint) : "") + "." + (known ? " " + o.risk.charAt(0) + o.risk.slice(1).toLowerCase() + " risk." : ""),
      height: o.height || 250, draw: function (svg, w) {
        var bx = w < 380 ? 50 : 70, bw = w < 380 ? 44 : 90, top = 18, bottom = (o.height || 250) - 32, y = C.linear(0, ax.top, bottom, top), lx = bx + bw;
        ax.ticks.forEach(function (t) { text(svg, bx - 16, y(t) + 4, num(t), "", "end"); });
        rect(svg, bx, top, bw, bottom - top, "g-tank");
        rect(svg, bx + 2, y(hand), bw - 4, Math.max(0, bottom - y(hand) - 1), "g-fill grow" + (known ? " " + o.risk : ""), { "data-test": "gauge-fill" });
        if (hasNeed) line(svg, bx - 6, y(need), lx + 6, y(need), "need");
        if (hasRop) rect(svg, bx - 8, y(rop) - 3, bw + 16, 6, "rop");
        rect(svg, bx - 12, bottom, bw + 24, 8, "g-base");
        var last = -Infinity;
        var rows = [[hand, "On hand · " + num(o.onHand), hasNeed && need > hand ? "short by " + num(need - hand) : ""]];
        if (hasRop) rows.push([rop, "Reorder point · " + num(o.reorderPoint), "forecast + safety stock"]);
        if (hasNeed) rows.push([need, "Needed · " + num(o.needed), "before the delivery"]);
        rows.sort(function (a, b) { return b[0] - a[0]; }).forEach(function (r, i) {
          last = Math.max(Math.min(y(r[0]), bottom - (rows.length - 1 - i) * 32), last + 32);
          put(svg, "path", { d: "M" + (lx + 10) + " " + y(r[0]) + "L" + (lx + 28) + " " + last, "class": "lead" });
          text(svg, lx + 34, last - 1, r[1], "t-strong");
          text(svg, lx + 34, last + 13, r[2]);
        });
      }
    });
  }

  function isRisk(r) { return /^(HIGH|MEDIUM|LOW)$/.test(r); }
  function days(n) { var whole = n >= 1 || n <= 0; return num(n, whole ? 0 : 1) + (whole && Math.round(n) === 1 ? " day" : " days"); }

  // leadRoad({daysCover, leadDays}): stock from today, then the empty days until the delivery.
  function leadRoad(o) {
    var lead = Math.max(1, Number(o.leadDays) || 7), cover = Math.max(0, Number(o.daysCover) || 0), held = Math.min(cover, lead), gap = lead - held;
    var enough = gap < 0.05, stock = enough ? "Stock lasts until the delivery" : "Stock lasts about " + days(held), empty = days(gap) + " with empty shelf", parked = still();
    var host = H("div", { class: "road" });
    C.frame(host, {
      aria: stock + ". The delivery arrives on day " + num(lead) + "." + (enough ? "" : " " + empty + "."), height: 168, draw: function (svg, w) {
        var x = C.linear(0, lead, 30, w - 30), narrow = w < 560, every = Math.ceil(lead * 52 / (w - 60));
        text(svg, x(0), narrow && !enough ? 16 : 34, stock, "t-strong");
        if (!enough) text(svg, x(lead), 34, empty, "t-strong t-bad", "end");
        rect(svg, x(0), 42, x(held) - x(0), 22, "stock grow grow-x", { "data-test": "road-stock" });
        if (!enough) rect(svg, x(held), 42, x(lead) - x(held), 22, "gap fade", { fill: C.hatch("r"), "data-test": "road-gap" });
        rect(svg, x(0), 76, x(lead) - x(0), 30, "asphalt");
        line(svg, x(0), 91, x(lead), 91, "lane");
        for (var d = 0; d <= lead; d++) if (!d || d >= every && (lead - d) % every === 0) text(svg, x(d), 126, d ? (narrow ? String(d) : "Day " + d) : "Today", "", d ? "middle" : "start");
        text(svg, x(lead), 148, "Delivery arrives (lead time " + days(lead) + ")", "t-strong", "end");
        var truck = put(svg, "g", { "class": "truck", "data-test": "truck" }, [
          S("path", { "class": "truck-body", d: "M0 -20h30v18H0zM30 -14h9l6 7v5H30z" }), S("circle", { cx: 9, cy: 0, r: 4.5, "class": "truck-w" }), S("circle", { cx: 36, cy: 0, r: 4.5, "class": "truck-w" })
        ]);
        host.drive = function () { truck.style.transform = "translate(" + (parked ? x(lead) - 46 : x(0)) + "px,100px)"; };
        host.drive();
      }
    });
    if (!parked) onceSeen(host, function () { parked = true; host.drive(); });
    return host;
  }

  var POLICY = {
    AX: "Automate, tight buffer", AY: "Review weekly", AZ: "Watch closely, bigger buffer", BX: "Automate, standard buffer", BY: "Standard review",
    BZ: "Order to demand", CX: "Bulk order, low effort", CY: "Periodic review", CZ: "Consider stopping"
  };

  // abcXyzMatrix({counts: {AX: 4}, onSelect(key or null)}); node.set(key or null) marks a cell silently.
  function abcXyzMatrix(o) {
    var max = 0, cells = {}, current = null;
    Object.keys(POLICY).forEach(function (k) { max = Math.max(max, Number(o.counts[k]) || 0); });
    var grid = H("div", { class: "matrix", role: "group", "aria-label": "Products by ABC value class and XYZ steadiness" }, [
      H("span"), [["X", "steady"], ["Y", "some variation"], ["Z", "erratic"]].map(function (h) { return H("span", { class: "hx" }, [H("b", { text: h[0] }), h[1]]); }),
      [["A", "80% revenue"], ["B", "next 15%"], ["C", "last 5%"]].map(function (r) {
        return [H("span", { class: "hy" }, [H("b", { text: r[0] }), r[1]])].concat(["X", "Y", "Z"].map(function (c) {
          var k = r[0] + c, n = Number(o.counts[k]) || 0, tint = n ? Math.round(10 + n / max * 70) : 0;
          if (tint > 52) tint = Math.max(70, tint); // between the two neither ink nor white reaches 4.5:1
          cells[k] = H("button", {
            type: "button", class: "mcell" + (n ? "" : " zero") + (tint >= 70 ? " dark" : ""), style: "--a:" + tint + "%", "data-test": "cell", dataset: { key: k },
            "aria-label": k + ": " + count(n, "product") + ". Common practice: " + POLICY[k] + ".", on: { click: function () { node.set(current === k ? null : k); if (o.onSelect) o.onSelect(current); } }
          }, [H("span", { class: "k", text: k }), H("span", { class: "cnt", text: num(n) }), H("span", { class: "pol", text: POLICY[k] })]);
          if (M) M.tilt(cells[k], { max: 3 });
          return cells[k];
        }));
      })
    ]);
    var node = H("div", { "data-test": "pict" }, [grid, H("p", { class: "hint", text: "The policy hints are common practice, not a rule from this data." })]);
    node.set = function (key) {
      current = key;
      Object.keys(cells).forEach(function (k) { cells[k].setAttribute("aria-pressed", k === key ? "true" : "false"); });
    };
    node.set(null);
    return node;
  }

  // The heavier side goes down, 10 degrees at most.
  function balance(o) {
    var over = Number(o.over) || 0, under = Number(o.under) || 0, angle = over + under ? Math.max(-10, Math.min(10, (under - over) / (over + under) * 80)) : 0, level = !still();
    var host = H("div", { class: "balance" });
    C.frame(host, {
      aria: "Over-forecast " + num(o.over) + " units, under-forecast " + num(o.under) + " units. " + (over === under ? "Both sides are equal." : "The model " + (over > under ? "over" : "under") + "-forecasts more."),
      height: 210, draw: function (svg, w) {
        var cx = w / 2, cy = 40, arm = Math.min(115, w / 2 - 50);
        put(svg, "path", { d: "M" + cx + " " + cy + "V150M" + (cx - 40) + " 152h80", "class": "post" });
        var beam = put(svg, "line", { x1: cx - arm, y1: cy, x2: cx + arm, y2: cy, "class": "beam", style: "transform-origin:" + cx + "px " + cy + "px", "data-test": "beam" });
        var pans = [["over", -1, over, "none"], ["under", 1, under, C.hatch()]].map(function (p) {
          var px = cx + p[1] * arm;
          text(svg, px, 178, num(p[2]), "t-strong", "middle");
          text(svg, px, 196, "units " + p[0], "", "middle");
          return put(svg, "g", { "class": "pan-g", "data-test": "pan-" + p[0] }, [
            S("path", { d: "M" + (px - 24) + " " + (cy + 42) + "L" + px + " " + cy + "l24 42", "class": "cord" }), S("path", { d: "M" + (px - 32) + " " + (cy + 42) + "h64l-8 12h-48z", "class": "pan" }),
            S("rect", { x: px - 13, y: cy + 27, width: 26, height: 15, "class": p[0], fill: p[3] })
          ]);
        });
        put(svg, "circle", { cx: cx, cy: cy, r: 6, "class": "rop" });
        host.tip = function () {
          var a = level ? 0 : angle, dy = Math.sin(a * Math.PI / 180) * arm;
          beam.style.transform = "rotate(" + a + "deg)";
          pans[0].style.transform = "translateY(" + -dy + "px)";
          pans[1].style.transform = "translateY(" + dy + "px)";
        };
        host.tip();
      }
    });
    if (level) onceSeen(host, function () { level = false; host.tip(); });
    return H("div", {}, [host, H("p", { class: "hint", text: "Under-forecasting leads to stockouts." })]);
  }

  // funnel([{label, sub, value}]): widths on a square-root scale, the cut per step.
  function funnel(steps) {
    var max = Math.max.apply(null, steps.map(function (s) { return Number(s.value) || 0; }).concat(1)), end = steps[steps.length - 1] || {};
    return H("div", { "data-test": "pict" }, [H("div", {
      class: "funnel", role: "img", "aria-label": steps.length ? "From " + num(steps[0].value) + " to " + num(end.value) + " rows in " + count(steps.length, "step") + ": " +
        steps.map(function (s) { return s.label + " " + num(s.value); }).join(", ") + "." : "No steps"
    }, steps.map(function (s, i) {
      var cut = i ? steps[i - 1].value - s.value : 0;
      return H("div", { class: "fstep", "data-test": "funnel-step" }, [
        H("span", { class: "nm" }, [s.label, s.sub ? H("small", { text: s.sub }) : null]),
        H("span", { class: "bar" }, H("b", { style: "--w:" + Math.max(6, Math.sqrt((Number(s.value) || 0) / max) * 100).toFixed(1) + "%" })),
        H("span", { class: "v" }, [num(s.value), cut > 0 ? H("span", { class: "cut", text: "−" + num(cut) }) : null])
      ]);
    })), H("p", { class: "hint", text: "Bar width uses a square-root scale so the last step stays visible." })]);
  }

  function wrap(str, max) {
    var lines = [""];
    String(str).split(" ").forEach(function (word) {
      var i = lines.length - 1;
      if (lines[i] && (lines[i] + " " + word).length > max) lines.push(word);
      else lines[i] = (lines[i] + " " + word).trim();
    });
    return lines.slice(0, 4);
  }

  // conveyor([{title, value}]), four stations. The parcel rides twice, then stops; Stop ends it early, Replay starts it again.
  function conveyor(stations) {
    var n = stations.length || 1, mover, stopped = false, host = H("div", { class: "belt" });
    C.frame(host, {
      aria: "How an output is made: " + stations.map(function (s) { return s.title + ": " + s.value; }).join(", "), height: 224, draw: function (svg, w, h) {
        var b = C.band(n, 0, w), box = Math.min(150, b.step - 8), fit = Math.max(6, Math.floor((box - 14) / 7));
        stations.forEach(function (s, i) {
          var cx = b.at(i), x = cx - box / 2;
          rect(svg, x, 4, box, 92, "stn");
          text(svg, x + 8, 28, "0" + (i + 1), "stn-n");
          wrap(s.title, fit).forEach(function (t, k) { text(svg, x + 8, 47 + k * 15, t, "stn-t"); });
          put(svg, "path", { d: "M" + (cx - 8) + " 96v12l8 8 8-8V96", "class": "chute" });
          wrap(s.value, fit).forEach(function (t, k) { text(svg, cx, 188 + k * 13, t, "stn-v", "middle"); });
        });
        rect(svg, 2, 150, w - 4, 9, "track");
        for (var k = 12; k < w - 4; k += 24) put(svg, "circle", { cx: k, cy: 165, r: 5.5, "class": "roller" });
        var x0 = b.at(0);
        host.style.setProperty("--step", b.step + "px");
        mover = put(svg, "g", { "class": still() || stopped ? "" : "mover", "data-test": "parcel" }, [S("rect", { x: x0 - 16, y: 124, width: 32, height: 26, "class": "parcel" }), S("path", { d: "M" + (x0 - 16) + " 131h32M" + x0 + " 124v7", "class": "box-l" })]);
      }
    });
    function ride(go) {
      stopped = !go;
      mover.classList.remove("mover");
      if (!go || still()) return;
      void mover.getBoundingClientRect();
      mover.classList.add("mover");
    }
    return H("div", {}, [host, H("div", { class: "btn-row" }, [
      U.button({ kind: "small", icon: "refresh", text: "Replay", test: "replay", onClick: function () { ride(true); } }),
      U.button({ kind: "small", icon: "x", text: "Stop", test: "stop", onClick: function () { ride(false); } })
    ])]);
  }

  // shelfBin(code): the bin button. node.paint({risk, fill, need, reorder, title, tip, mine}): shares of the bin in percent.
  function shelfBin(code) {
    var mine = H("span", { class: "mine", text: "your stock", hidden: true }), tip = H("span", { class: "tip", "aria-hidden": "true", hidden: true });
    var node = H("button", { type: "button", class: "bin", dataset: { id: code }, "data-test": "bin" }, [
      mine, H("span", { class: "tank" }, [H("i", { class: "fill" }), H("u", { class: "rp" }), H("u", { class: "lt" })]),
      H("span", { class: "lbl" }, ["HIGH", "MEDIUM", "LOW"].map(function (r, i) { return Shelf.icon(["tri", "dia", "dot"][i], "ico i-" + r); }).concat(H("span", { text: code }))), tip
    ]);
    if (M) M.tilt(node, { max: 3 });
    node.paint = function (o) {
      node.className = "bin" + (isRisk(o.risk) ? " " + o.risk : "");
      [["--h", o.fill], ["--lt", o.need], ["--rp", o.reorder]].forEach(function (p) { node.style.setProperty(p[0], Math.max(0, Math.min(100, Number(p[1]) || 0)) + "%"); });
      node.setAttribute("aria-label", o.title);
      mine.hidden = !o.mine;
      tip.hidden = !o.tip;
      Shelf.replace(tip, [].concat(o.tip || []).map(function (t) { return H("span", { text: t }); }));
    };
    return node;
  }

  Shelf.pict = {
    cartons: cartons, cartonSize: cartonSize, miniCartons: miniCartons, chanceGrid: chanceGrid, binGauge: binGauge, leadRoad: leadRoad, abcXyzMatrix: abcXyzMatrix, balance: balance, funnel: funnel,
    conveyor: conveyor, shelfBin: shelfBin
  };
})();
