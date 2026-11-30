/* Shelfwatch icon sprite: one <svg> of symbols, injected once per page, and Shelf.icon() to use it.
   Paths are the ones in design-kit.html: 24 px grid, 2 px stroke, square caps, currentColor. */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  var SPRITE_ID = "icon-sprite";

  // name: [shapes, viewBox]. A shape is a path string or [tag, attributes]; the default viewBox is "0 0 24 24".
  var ICONS = {
    shelf: [["M4 3v18M20 3v18M4 9h16M4 15h16M4 21h16M7 6h4v3H7zM13 12h5v3h-5zM7 18h3v3H7z"]],
    pin: [["M3 21h18M3 17l5-5 4 3 4-6", ["circle", {cx: "19", cy: "6", r: "2.5"}]]],
    lens: [[["circle", {cx: "10", cy: "10", r: "7"}], "M15 15l6 6M7.5 12.5v-2M10 12.5V7.5M12.5 12.5v-3"]],
    carton: [["M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4"]],
    clip: [["M9 3h6v3H9zM7 4.5H5V21h14V4.5h-2M8.5 13l2.5 2.5L16 10"]],
    truck: [["M2 6h12v10H2zM14 9h4l3 3.5V16h-7", ["circle", {cx: "6", cy: "18", r: "2"}], ["circle", {cx: "17", cy: "18", r: "2"}]]],
    target: [[["circle", {cx: "12", cy: "12", r: "9"}], ["circle", {cx: "12", cy: "12", r: "5"}], ["circle", {cx: "12", cy: "12", r: "1"}]]],
    boxes: [["M3 13h8v8H3zM13 13h8v8h-8zM8 4h8v9H8zM10.5 4v3M5.5 13v3M15.5 13v3"]],
    cal: [["M4 6h16v15H4zM4 10h16M8 3v5M16 3v5M8 14h3v3H8z"]],
    db: [[["ellipse", {cx: "12", cy: "5.5", rx: "7", ry: "2.5"}], "M5 5.5v13c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-13M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"]],
    alert: [["M12 3l10 18H2zM12 10v5M12 17.5v1"]],
    check: [["M4 12.5l5 5L20 6.5"]],
    x: [["M6 6l12 12M18 6L6 18"]],
    arrow: [["M4 12h15M13 6l6 6-6 6"]],
    chev: [["M9 5l7 7-7 7"]],
    flag: [["M5 21V3M5 4h13l-3 4.5 3 4.5H5"]],
    scale: [["M12 3v18M7 21h10M3 6h18M5 6l-3 7h6zM19 6l-3 7h6z"]],
    funnel: [["M3 4h18l-7 8v7l-4 2v-9z"]],
    book: [["M3 5h7l2 2 2-2h7v14h-7l-2 2-2-2H3zM12 7v14"]],
    sun: [[["circle", {cx: "12", cy: "12", r: "4"}], "M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"]],
    moon: [["M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"]],
    down: [["M12 3v12M7 10l5 5 5-5M4 20h16"]],
    refresh: [["M20 12a8 8 0 1 1-2.4-5.7M20 4v6h-6"]],
    pause: [["M8 5v14M16 5v14"]],
    clock: [[["circle", {cx: "12", cy: "12", r: "9"}], "M12 7v5l3.5 2"]],
    plug: [["M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5M3 3l18 18"]],
    empty: [["M3 10l9 4 9-4v9l-9 4-9-4zM3 10l3-5 9 3.5M21 10l-3-5-6 2.5M12 14v9"]],
    sort: [[["path", {d: "M5 12L0 6h10z", fill: "currentColor", stroke: "none"}]], "0 0 10 12"],
    tri: [["M6 .5L11.8 11.5H.2z"], "0 0 12 12"],
    dia: [["M6 .3L11.7 6 6 11.7.3 6z"], "0 0 12 12"],
    dot: [[["circle", {cx: "6", cy: "6", r: "5.5"}]], "0 0 12 12"],
    ext: [["M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"]],
    lock: [["M5 11h14v10H5zM8 11V8a4 4 0 0 1 8 0v3M12 15v3"]]
  };

  function svgEl(tag, attrs) {
    var node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    return node;
  }

  function inject() {
    if (document.getElementById(SPRITE_ID)) return;
    var svg = svgEl("svg", { id: SPRITE_ID, width: 0, height: 0, "aria-hidden": "true", focusable: "false", "data-test": "icon-sprite" });
    svg.style.position = "absolute";
    var defs = svgEl("defs");
    Object.keys(ICONS).forEach(function (name) {
      var symbol = svgEl("symbol", { id: "i-" + name, viewBox: ICONS[name][1] || "0 0 24 24" });
      if (ICONS[name][1] === "0 0 12 12") symbol.setAttribute("overflow", "visible"); // the risk shapes may be edged
      ICONS[name][0].forEach(function (shape) {
        symbol.appendChild(typeof shape === "string" ? svgEl("path", { d: shape }) : svgEl(shape[0], shape[1]));
      });
      defs.appendChild(symbol);
    });
    svg.appendChild(defs);
    document.body.insertBefore(svg, document.body.firstChild);
  }

  // icon("truck") -> decorative <svg class="ic"><use href="#i-truck"></use></svg>; pass cls for extra classes.
  function icon(name, cls) {
    var svg = svgEl("svg", { class: cls ? "ic " + cls : "ic", "aria-hidden": "true", focusable: "false" });
    svg.appendChild(svgEl("use", { href: "#i-" + name }));
    return svg;
  }

  window.Shelf = Object.assign(window.Shelf || {}, { icon: icon });
  if (document.body) inject();
  else document.addEventListener("DOMContentLoaded", inject);
})();
