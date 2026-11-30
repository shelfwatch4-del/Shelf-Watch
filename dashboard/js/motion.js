/* Shelfwatch motion layer (DESIGN.md section 9), ported from design-kit.html. Exposes Shelf.motion.
   Nothing runs until a function is called; js/common.js does the wiring. */
(function () {
  "use strict";

  var REVEAL = ".card, .stats, .reveal";
  var SHARE = 0.12; // a block counts as visible at 12%
  var STEPS = [];
  for (var s = 1; s <= SHARE * 100; s++) STEPS.push(s / 100);

  // Asked every time, so a change of the system setting applies at once.
  function reducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
  function finePointer() { return window.matchMedia("(hover: hover) and (pointer: fine)").matches; }

  function each(list, fn) { Array.prototype.forEach.call(list, function (item) { fn(item); }); }

  /* ---------- visibility: one observer for reveal and once ---------- */

  var observer = null, waiting = new WeakMap();

  // A block taller than about eight screens can never show 12% of itself, so filling half the screen also counts.
  function isVisible(entry) {
    return entry.isIntersecting &&
      (entry.intersectionRatio >= SHARE || entry.intersectionRect.height >= window.innerHeight / 2);
  }

  function onIntersect(entries) {
    entries.forEach(function (entry) {
      if (!isVisible(entry)) return;
      var jobs = waiting.get(entry.target) || [];
      waiting.delete(entry.target);
      observer.unobserve(entry.target);
      jobs.forEach(function (fn) { fn(entry.target); });
    });
  }

  // once(el, fn) runs fn(el) the first time el is visible.
  function once(el, fn) {
    var jobs = waiting.get(el);
    if (jobs) { jobs.push(fn); return; }
    observer = observer || new IntersectionObserver(onIntersect, { threshold: STEPS });
    waiting.set(el, [fn]);
    observer.observe(el);
  }

  var revealed = new WeakSet();

  function show(block) {
    block.classList.add("in");
    each(block.querySelectorAll("[data-count]"), function (n) {
      if (n.closest(REVEAL) === block) countUp(n, { to: n.dataset.count, decimals: n.dataset.dec }); // nested blocks run their own
    });
  }

  // reveal(root) adds .in once to root and every block inside it, and runs the count-ups in them.
  function reveal(root) {
    var blocks = Array.prototype.slice.call(root.querySelectorAll(REVEAL));
    if (root.matches && root.matches(REVEAL)) blocks.unshift(root);
    blocks.forEach(function (block) {
      if (revealed.has(block)) return;
      revealed.add(block);
      if (reducedMotion()) show(block);
      else once(block, show);
    });
  }

  /* ---------- count-up ---------- */

  var runs = new WeakMap();

  // countUp(el, {to, decimals, duration}) counts from 0. A newer call on the same element replaces a running one.
  function countUp(el, opts) {
    var to = parseFloat(opts.to), decimals = Number(opts.decimals) || 0, duration = opts.duration || 900;
    if (!isFinite(to)) return;
    var run = {}, start = performance.now();
    runs.set(el, run);
    (function frame() {
      if (runs.get(el) !== run) return;
      var p = reducedMotion() ? 1 : Math.min(1, (performance.now() - start) / duration);
      el.textContent = window.Shelf.formatNumber(to * (1 - Math.pow(1 - p, 3)), decimals); // js/common.js
      if (p < 1) requestAnimationFrame(frame);
    })();
  }

  // finish(root): everything inside root takes its final state now, without waiting to be seen. For printing.
  function finish(root) {
    each(root.querySelectorAll("*"), function (n) {
      var jobs = waiting.get(n);
      if (!jobs) return;
      waiting.delete(n);
      observer.unobserve(n);
      jobs.forEach(function (fn) { fn(n); });
    });
    each(root.querySelectorAll(REVEAL), function (block) { block.classList.add("in"); });
    each(root.querySelectorAll("[data-count]"), function (n) {
      runs.set(n, {}); // stops a running count-up
      n.textContent = window.Shelf.formatNumber(parseFloat(n.dataset.count), Number(n.dataset.dec) || 0);
    });
  }

  /* ---------- pointer: tilt and magnetic ---------- */

  function half(value) { return Math.max(-0.5, Math.min(0.5, value)); }

  // Calls set(x, y) at most once per frame, x and y from -0.5 to 0.5 across the element.
  function followPointer(el, set, clear) {
    var last = null, queued = false;
    function paint() {
      queued = false;
      if (!last || reducedMotion()) return;
      var r = el.getBoundingClientRect();
      if (r.width && r.height) set(half((last.x - r.left) / r.width - 0.5), half((last.y - r.top) / r.height - 0.5));
    }
    function reset() { last = null; clear(); }
    el.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch" || !finePointer() || reducedMotion()) return;
      last = { x: e.clientX, y: e.clientY };
      if (!queued) { queued = true; requestAnimationFrame(paint); }
    });
    el.addEventListener("pointerleave", reset);
    el.addEventListener("pointercancel", reset);
  }

  function setVars(el, vars) { Object.keys(vars).forEach(function (k) { el.style.setProperty(k, vars[k]); }); }
  function clearVars(el, names) { names.forEach(function (k) { el.style.removeProperty(k); }); }

  var tilted = new WeakSet(), pulled = new WeakSet();

  // tilt(el, {max: 3}): up to max degrees per axis, through --rx and --ry.
  function tilt(el, opts) {
    if (tilted.has(el)) return;
    tilted.add(el);
    var max = (opts && opts.max) || 3;
    followPointer(el, function (x, y) {
      setVars(el, { "--rx": (-y * 2 * max).toFixed(2) + "deg", "--ry": (x * 2 * max).toFixed(2) + "deg" });
    }, function () { clearVars(el, ["--rx", "--ry"]); });
  }

  // magnetic(el): up to 4 px sideways and 3 px up or down, through --mx and --my.
  function magnetic(el) {
    if (pulled.has(el)) return;
    pulled.add(el);
    followPointer(el, function (x, y) {
      setVars(el, { "--mx": (x * 8).toFixed(2) + "px", "--my": (y * 6).toFixed(2) + "px" });
    }, function () { clearVars(el, ["--mx", "--my"]); });
  }

  /* ---------- scroll ---------- */

  // Shrinks above 40 px and grows back below 20 px. The gap is wider than the 14 px the header loses, so it
  // cannot flicker. Also draws the scroll-progress line.
  function headerScroll(header) {
    var queued = false, root = document.documentElement;
    function update() {
      var max = root.scrollHeight - window.innerHeight;
      header.style.setProperty("--scroll", (max > 0 ? Math.min(100, window.scrollY / max * 100) : 0) + "%");
      header.classList.toggle("shrunk", window.scrollY > (header.classList.contains("shrunk") ? 20 : 40));
      queued = false;
    }
    function queue() { if (!queued) { queued = true; requestAnimationFrame(update); } }
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue, { passive: true });
    queue();
  }

  // sectionSpy(links, sections): aria-current="true" on the link whose href is #<id of the section in view>.
  // It has its own observer because it watches a band of the screen, not the whole screen.
  function sectionSpy(links, sections) {
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        each(links, function (a) {
          if (a.getAttribute("href") === "#" + entry.target.id) a.setAttribute("aria-current", "true");
          else a.removeAttribute("aria-current");
        });
      });
    }, { rootMargin: "-30% 0px -60% 0px" });
    each(sections, function (section) { spy.observe(section); });
  }

  window.Shelf = Object.assign(window.Shelf || {}, {
    motion: {
      reducedMotion: reducedMotion, finePointer: finePointer, reveal: reveal, countUp: countUp, tilt: tilt,
      magnetic: magnetic, headerScroll: headerScroll, sectionSpy: sectionSpy, once: once, finish: finish
    }
  });
})();
