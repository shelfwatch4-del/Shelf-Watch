# JavaScript guide

This explains 17 JavaScript concepts used in the Shelfwatch dashboard, using its own code in [dashboard/js](../dashboard/js). Excerpts are copied exactly from the files they cite, and [tests/test_js_guide.py](../tests/test_js_guide.py) fails if one no longer matches.

[dashboard/config.js](../dashboard/config.js) currently sets `apiBase: "mock"`, so the dashboard reads the sample files in `dashboard/mock/` and does not call the API.

## Contents

- [1. Event listeners](#1-event-listeners)
- [2. fetch with async/await](#2-fetch-with-asyncawait)
- [3. JSON](#3-json)
- [4. try/catch and response.ok](#4-trycatch-and-responseok)
- [5. DOM updates with textContent](#5-dom-updates-with-textcontent)
- [6. Event delegation](#6-event-delegation)
- [7. Debouncing](#7-debouncing)
- [8. AbortController](#8-abortcontroller)
- [9. URLSearchParams](#9-urlsearchparams)
- [10. CSS variables set from JavaScript](#10-css-variables-set-from-javascript)
- [11. IntersectionObserver](#11-intersectionobserver)
- [12. requestAnimationFrame](#12-requestanimationframe)
- [13. Pointer events](#13-pointer-events)
- [14. matchMedia](#14-matchmedia)
- [15. localStorage and sessionStorage with try/catch](#15-localstorage-and-sessionstorage-with-trycatch)
- [16. ResizeObserver](#16-resizeobserver)
- [17. Building SVG with createElementNS](#17-building-svg-with-createelementns)
- [Not used in our code](#not-used-in-our-code)
- [Trace one click](#trace-one-click)
- [Trace one hover](#trace-one-hover)
- [All viva questions](#all-viva-questions)

## 1. Event listeners

An event listener is a function the browser calls when something happens to an element, such as a change, a key press or a form submit. We attach one with `addEventListener(name, function)`. On the Predict form, `submit` runs the forecast, `input` re-checks a field that already shows an error, and `change` refreshes a result that is already on screen.

**Code:** [dashboard/js/predict.js](../dashboard/js/predict.js), function `buildProductPanel`
```js
    function paintTag() { tag.replaceChildren(select.value ? U.code(select.value) : ""); }
    select.addEventListener("change", paintTag);
    form.addEventListener("submit", function (e) { e.preventDefault(); run(); });
    // Live feedback while typing, and a refresh when a choice changes after a first result.
    [fStock, fLead, fService].forEach(function (f) { f.input.addEventListener("input", function () { if (f.err.textContent) validate(); }); });
    [select, fStock.input, fLead.input, fService.input].forEach(function (c) {
      c.addEventListener("change", function () { if (ran) run(); });
    });
```

**Viva question:** Why does the `submit` listener call `e.preventDefault()`?

**Model answer:** By default a submitted form reloads the page and sends its fields as a new request. We stop that, then call `run()` so the page asks for the forecast itself and updates in place.

## 2. fetch with async/await

`fetch` asks for a URL and returns a promise, which is a value that arrives later. Inside an `async` function, `await` pauses that function until the value is there, while the rest of the page keeps working. In mock mode `fixture` fetches a JSON file from `dashboard/mock/` once, keeps it in `fixtureCache` and hands out copies.

**Code:** [dashboard/js/api.js](../dashboard/js/api.js), function `fixture`
```js
  async function fixture(name, signal) {
    if (!fixtureCache[name]) {
      var res = await fetch(MOCK_ROOT + name + ".json", { signal: signal });
      if (!res.ok) throw Object.assign(new Error("missing fixture " + name), { status: res.status });
      fixtureCache[name] = await res.json();
    }
    return JSON.parse(JSON.stringify(fixtureCache[name])); // copy, so callers cannot change the cache
  }
```

**Viva question:** Why are there two `await`s, one on `fetch` and one on `res.json()`?

**Model answer:** The first waits for the response status and headers to arrive. The second waits for the body to be read and parsed as JSON.

## 3. JSON

JSON is a text format for objects, lists, strings, numbers, true, false and null. `JSON.stringify` turns a JavaScript value into that text, and `JSON.parse` or `res.json()` turns the text back into a value. In `network` a request body is stringified and sent with the header `Content-Type: application/json`.

**Code:** [dashboard/js/api.js](../dashboard/js/api.js), function `network`
```js
  async function network(method, path, opts) {
    var headers = { Accept: "application/json", "ngrok-skip-browser-warning": "true" };
    var init = { method: method, headers: headers, signal: opts.signal };
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
```

**Viva question:** Why does `fixture` return `JSON.parse(JSON.stringify(...))` of the cached data?

**Model answer:** The round trip makes a deep copy of plain data. A caller can then change the result without changing the cache.

## 4. try/catch and response.ok

`fetch` only throws when no usable response arrives, for example when the network is down or the request is aborted. A 404 or 500 is still a response, so the code checks `res.ok`, which is true only for status 200 to 299. `network` turns both kinds of failure into one result object, `{ok, data, error, status}`, so page code never needs its own `try` around an API call. A refused request also carries `detail`, the server's own words, which `refused` adds.

**Code:** [dashboard/js/api.js](../dashboard/js/api.js), function `network`
```js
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
```

Do not mix up two properties: `res.ok` belongs to the browser's `Response`, while `r.ok` in the page files is the field of our own result object, built by `done`.

**Viva question:** What happens in `network` when the server answers 422?

**Model answer:** `fetch` does not throw, so `res.ok` is false and `refused` returns `done(false, ...)` with the server's `detail` added. `messageFor(422, ...)` supplies the text "Those values are out of range".

## 5. DOM updates with textContent

The DOM is the browser's tree of page elements, and changing it changes what the user sees. Our helper `el` (called `H` in `ui.js`, `charts.js` and `pictograms.js`, all meaning `Shelf.el`) builds an element and sets its text with `textContent` or a text node. Text set this way is never read as HTML, so a product description containing `<script>` is shown as characters.

**Code:** [dashboard/js/common.js](../dashboard/js/common.js), function `el`
```js
    Object.keys(attrs || {}).forEach(function (key) {
      var val = attrs[key];
      if (val === null || val === undefined || val === false) return;
      if (key === "class") node.className = val;
      else if (key === "text") node.textContent = val;
      else if (key === "dataset") Object.keys(val).forEach(function (k) { node.dataset[k] = val[k]; });
      else if (key === "on") Object.keys(val).forEach(function (ev) { node.addEventListener(ev, val[ev]); });
      else if (val === true) node.setAttribute(key, "");
      else node.setAttribute(key, val);
    });
```

The SVG helper `S` (see [createElementNS](#17-building-svg-with-createelementns)) follows the same rule and adds strings as text nodes.

**Viva question:** Why do we use `textContent` and not `innerHTML` for data from the API?

**Model answer:** `innerHTML` parses the string as markup, so data containing tags or event attributes could run code (cross-site scripting). `textContent` inserts it only as text.

## 6. Event delegation

Event delegation means putting one listener on a parent instead of one on every child. It works because an event bubbles from the element that was clicked up through its ancestors. The shelf wall has one `click` listener, which uses `closest(".bin")` to find the bin that was clicked, even when the click landed on an icon or label inside it.

**Code:** [dashboard/js/home.js](../dashboard/js/home.js), function `buildWall`
```js
    // One click listener for every bin. Bins are buttons, so Enter and Space also fire click.
    ui.wall.addEventListener("click", function (e) {
      var bin = e.target.closest(".bin");
      if (bin && ui.wall.contains(bin)) window.location.href = predictUrl(bin.dataset.id);
    });
```

**Viva question:** What is the benefit of one listener on the wall instead of one on each bin?

**Model answer:** Bins can be created, reordered or replaced without attaching listeners again. It also keeps one function in memory instead of one per product.

## 7. Debouncing

Debouncing means waiting until calls stop arriving for a short time before doing the work. `live` clears the previous timer on every call and starts a new one of `DEBOUNCE_MS` (150 ms), so dragging a slider does not send a request for every step. Only `getRisk` and `simulate` are made with `live`; `predict` is sent at once.

**Code:** [dashboard/js/api.js](../dashboard/js/api.js), function `live`
```js
      // A newer call replaces any older one that is waiting or in flight.
      if (timer) { clearTimeout(timer); timer = null; }
      if (ctl) { ctl.abort(); ctl = null; }
      if (release) { release({ ok: false, data: null, error: null, status: 0, aborted: true }); release = null; }
      if (liveCache[key]) return Promise.resolve(liveCache[key]);
      return new Promise(function (resolve) {
        release = resolve;
        timer = setTimeout(async function () {
```

**Viva question:** What happens to the promise of a call that is replaced while it is still waiting?

**Model answer:** `release` resolves it with `aborted: true`, so its caller is not left waiting for ever. The caller sees `aborted` and ignores that result.

## 8. AbortController

An `AbortController` lets code cancel a request it has started. We pass its `signal` to `fetch`, and calling `abort()` on the controller makes that fetch reject with an `AbortError`. In `live` a newer call runs `ctl.abort()` (shown in the Debouncing excerpt), and the check `mine !== ctl` drops an answer that has been replaced.

**Code:** [dashboard/js/api.js](../dashboard/js/api.js), function `live`
```js
        timer = setTimeout(async function () {
          timer = null;
          var mine = ctl = new AbortController();
          var result = await call("POST", path, { body: params, signal: mine.signal });
          if (mine !== ctl) return; // superseded while waiting: its caller was already released
          ctl = null; release = null;
          if (result.ok) liveCache[key] = result;
          resolve(result);
```

In mock mode a file that is already cached is not fetched again, so there is nothing to cancel and the `mine !== ctl` check is what drops the old answer.

**Viva question:** How does our code treat an `AbortError`?

**Model answer:** `network` and `mock` catch it and return a result with `aborted: true` and no error message. The page ignores that result because a newer request is on its way.

## 9. URLSearchParams

The part of a URL after `?` is the query string, for example `predict.html?product=85123A`. `URLSearchParams` reads it, and `get("product")` returns the decoded value or `null`. The Predict page uses it to preselect and run the product that was chosen on another page.

**Code:** [dashboard/js/predict.js](../dashboard/js/predict.js), function `start`
```js
    var wanted = new URLSearchParams(window.location.search).get("product");
    if (wanted) {
      if (Object.prototype.hasOwnProperty.call(productNames, wanted)) { prod.select.value = wanted; prod.paintTag(); prod.run(); }
      else showError("Product " + wanted + " was not found. Choose one from the list.");
    }
```

**Viva question:** Why check `hasOwnProperty` on `productNames` before using the value?

**Model answer:** Anyone can type anything into the address bar. Only an id that is really in the product list is selected; any other gets a "not found" message.

## 10. CSS variables set from JavaScript

A CSS variable is a named value such as `--h` that style rules read with `var(--h)`. JavaScript sets it on one element with `element.style.setProperty`. A shelf bin gets three percentages (`--h` stock, `--lt` lead-time demand, `--rp` reorder point), and the style sheet decides how to draw them.

**Code:** [dashboard/js/pictograms.js](../dashboard/js/pictograms.js), function `shelfBin`
```js
    node.paint = function (o) {
      node.className = "bin" + (isRisk(o.risk) ? " " + o.risk : "");
      [["--h", o.fill], ["--lt", o.need], ["--rp", o.reorder]].forEach(function (p) { node.style.setProperty(p[0], Math.max(0, Math.min(100, Number(p[1]) || 0)) + "%"); });
      node.setAttribute("aria-label", o.title);
      mine.hidden = !o.mine;
      tip.hidden = !o.tip;
      Shelf.replace(tip, [].concat(o.tip || []).map(function (t) { return H("span", { text: t }); }));
    };
```

**Viva question:** Why set variables instead of setting the heights directly from JavaScript?

**Model answer:** JavaScript supplies only the numbers, and CSS keeps control of layout, colour and transitions. Updating the same bin's variables also lets the fill animate to its new value.

## 11. IntersectionObserver

An `IntersectionObserver` tells us when an element scrolls into view, without checking positions on every scroll event. `once` stores the job for an element in a `WeakMap` and asks one shared observer to watch it. When enough of the element is visible, `onIntersect` runs the job and stops watching, so each reveal or count-up happens once.

**Code:** [dashboard/js/motion.js](../dashboard/js/motion.js), function `once`
```js
  // once(el, fn) runs fn(el) the first time el is visible.
  function once(el, fn) {
    var jobs = waiting.get(el);
    if (jobs) { jobs.push(fn); return; }
    observer = observer || new IntersectionObserver(onIntersect, { threshold: STEPS });
    waiting.set(el, [fn]);
    observer.observe(el);
  }
```

**Viva question:** Why does `onIntersect` call `observer.unobserve`?

**Model answer:** The job must run only the first time the element is seen. Unobserving also stops the browser doing work for an element we no longer care about.

## 12. requestAnimationFrame

`requestAnimationFrame` asks the browser to run a function just before it next paints the screen. A pointer can move several times between two paints, so `scanner` stores the latest position and queues only one frame. Inside the frame it finds the nearest data point and updates the chart once.

**Code:** [dashboard/js/charts.js](../dashboard/js/charts.js), function `scanner`
```js
    host.addEventListener("pointermove", function (e) {
      last = e.clientX;
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () {
        queued = false;
        if (last !== null) host.scan.show(host.scan.near((last - host.getBoundingClientRect().left) / Shelf.zoomOf(host)));
      });
    });
```

**Viva question:** What is the `queued` flag for?

**Model answer:** It stops a second frame being requested while one is already waiting. However many `pointermove` events arrive, the drawing runs at most once per frame, with the newest position.

## 13. Pointer events

Pointer events cover mouse, pen and touch with one set of names, such as `pointermove`, `pointerleave` and `pointercancel`. The event gives the position (`clientX`, `clientY`) and the kind of device (`pointerType`). `followPointer` drives the small tilt and magnetic effects and ignores touch, devices without a fine pointer, and users who asked for reduced motion.

**Code:** [dashboard/js/motion.js](../dashboard/js/motion.js), function `followPointer`
```js
    function reset() { last = null; clear(); }
    el.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch" || !finePointer() || reducedMotion()) return;
      last = { x: e.clientX, y: e.clientY };
      if (!queued) { queued = true; requestAnimationFrame(paint); }
    });
    el.addEventListener("pointerleave", reset);
    el.addEventListener("pointercancel", reset);
```

**Viva question:** Why listen for `pointercancel` as well as `pointerleave`?

**Model answer:** The browser sends `pointercancel` when it takes the pointer over, for example to scroll. Resetting on both stops an element staying tilted.

## 14. matchMedia

`window.matchMedia` asks from JavaScript whether a CSS media query is true right now. We use it to respect the "reduce motion" system setting and to check for a mouse-like pointer that can hover. In `dashboard/js` it is not used for the theme: see [Not used in our code](#not-used-in-our-code).

**Code:** [dashboard/js/motion.js](../dashboard/js/motion.js), function `reducedMotion`
```js
  // Asked every time, so a change of the system setting applies at once.
  function reducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
  function finePointer() { return window.matchMedia("(hover: hover) and (pointer: fine)").matches; }
```

The theme button is handled by `toggleTheme` in `common.js`, which changes `document.documentElement.dataset.theme` and saves the choice in `localStorage`.

**Viva question:** Why is `matchMedia` called every time instead of once at start-up?

**Model answer:** The user can change the system setting while the page is open. Asking each time makes the new setting apply at once without a listener.

## 15. localStorage and sessionStorage with try/catch

Both store small strings in the browser: `localStorage` stays after the browser is closed, while `sessionStorage` lasts only for that tab. Reading or writing can throw when storage is blocked, so each access is inside `try`. The Inventory page keeps the API key in `sessionStorage` and falls back to a variable in memory if that fails.

**Code:** [dashboard/js/inventory.js](../dashboard/js/inventory.js), function `readKey`
```js
  function readKey() { try { return window.sessionStorage.getItem(KEY_STORE) || ""; } catch (e) { return memoryKey; } }
  var memoryKey = "";
  function storeKey(v) {
    memoryKey = v;
    try { if (v) window.sessionStorage.setItem(KEY_STORE, v); else window.sessionStorage.removeItem(KEY_STORE); } catch (e) { /* storage blocked */ }
    cfg.apiKey = v;
  }
```

`toggleTheme` and `toggleSize` in `common.js` use `localStorage` the same way for display choices.

**Viva question:** Why is the API key kept in `sessionStorage` and not `localStorage`?

**Model answer:** It disappears when the tab is closed, so it does not stay on a shared computer. Any script on the page could still read it, so it is not a secure vault.

## 16. ResizeObserver

A `ResizeObserver` calls a function when an element's size changes, whatever the cause. Charts are drawn to the width of their box, so `frame` watches that box and redraws when the width differs from the one last drawn. A 150 ms timer groups rapid size changes, so the redraw that follows a chart joining the page also comes after that short wait.

**Code:** [dashboard/js/charts.js](../dashboard/js/charts.js), function `frame`
```js
    var watch = window.ResizeObserver && new ResizeObserver(function () {
      clearTimeout(timer);
      if (guessed && host.clientWidth) { // first time in the page: drawn again before this frame is painted
        watch.unobserve(host);           // the redraw may change the height, which must not call back at once
        host.redraw();
        return setTimeout(function () { watch.observe(host); });
      }
      timer = setTimeout(function () { if (host.clientWidth && host.clientWidth !== width) host.redraw(); }, 150); // after a resize settles
    });
```

**Viva question:** Why not just listen for the window's `resize` event?

**Model answer:** A box can change width without the window changing, for example when it is first added to the page or a hidden panel is shown. `ResizeObserver` watches the element itself. The first time, the chart is redrawn at once; after a later resize it waits 150 ms until the width settles.

## 17. Building SVG with createElementNS

SVG is a drawing language whose elements belong to their own XML namespace. They must be created with `document.createElementNS` and the SVG namespace, held in `NS`. Our helper `S` creates the element, sets its attributes and appends its children, and the charts and pictograms are built with it.

**Code:** [dashboard/js/ui.js](../dashboard/js/ui.js), function `S`
```js
  function S(tag, attrs, children) {
    var node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    [].concat(children || []).forEach(function (c) {
      if (c !== null && c !== undefined) node.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    });
    return node;
  }
```

**Viva question:** What goes wrong if you create an SVG `rect` with `document.createElement`?

**Model answer:** You get an unknown HTML element that happens to be called `rect`. It appears in the DOM but draws nothing.

## Not used in our code

All 17 concepts above are used. Two related things are not in `dashboard/js`.

### Reading the system theme (`prefers-color-scheme`)

Search, run from the project root (no matches):

```bash
grep -rn "prefers-color-scheme" dashboard/js
```

The system theme is read by a small script inside the `<head>` of each HTML page, so that it applies before the first paint. It uses the saved choice if there is one, and otherwise asks `matchMedia`. This is the copy in the Home page:

**Code:** [dashboard/index.html](../dashboard/index.html), inline script in `<head>`
```html
<script>
/* Set the theme before first paint so there is no flash. */
(function(){var t;try{t=localStorage.getItem('shelfwatch-theme')}catch(e){}
if(t!=='light'&&t!=='dark'){t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}
document.documentElement.dataset.theme=t})();
try{if(localStorage.getItem('shelfwatch-size')==='large')document.documentElement.dataset.size='large'}catch(e){}
</script>
```

### A function or library called `debounce`

Search (no matches):

```bash
grep -rnE "function +debounce|debounce *[=(]" dashboard/js
```

The pattern itself is used: see [Debouncing](#7-debouncing).

## Trace one click

A click on a shelf bin on Home, through to the forecast on Predict.

### On Home

1. `shelfBin` (`pictograms.js`) has already made each bin a `<button>` with the product id in `data-id`.
2. The click listener added in `buildWall` (`home.js`) runs. `closest(".bin")` finds the bin and `contains` checks that it is on the wall.
3. `predictUrl` (`home.js`) builds `predict.html?product=<id>` with `encodeURIComponent`.
4. The listener assigns that address to `window.location.href`, so the URL changes and the browser leaves Home.

### Predict page load

5. The browser loads `predict.html`. The inline script in `<head>` sets the theme.
6. The scripts at the end of `<body>` run in order: `config.js`, `icons.js`, `motion.js`, `api.js`, `labels.js`, `common.js`, `ui.js`, `charts.js`, `pictograms.js`, `predict.js`.
7. `common.js` finds the document still loading, so its `init` (header, disclaimer, footer) waits for `DOMContentLoaded`.
8. The last line of `predict.js` calls `start`. It shows a loading state and awaits `ShelfApi.getProducts`, which goes through `call` to the mock path (`mock`, `mockRoute`, `fixture`).
9. `start` fills `productNames`, then calls `buildProductPanel` and `buildCustomPanel` and puts the page together.
10. On the way, `buildSimulator` starts its own `run`, which asks for `getRisk` through `live`. This is a side branch that fills the what-if card independently.
11. `start` reads `product` with `URLSearchParams`. For a known id it sets the select, calls `paintTag`, then calls `run` (the one inside `buildProductPanel`, returned as `prod.run`).

### Fetch

12. `run` calls `validate`, which returns the request body. It then raises `requestId`, calls `hold` to disable the button and `showLoading`.
13. `run` awaits `Promise.all` of `ShelfApi.predict(body)` and `ShelfApi.getForecast(body.product_id)`.
14. Both go to `call`, which picks `mock` or `network` according to `IS_MOCK`.

#### Mock path (active today)

`config.js` has `apiBase: "mock"`, so `IS_MOCK` is true.

| Step | Function | What it does |
|---|---|---|
| 1 | `mock` | Calls `mockRoute` inside `try` |
| 2 | `mockRoute` | For `POST /api/predict`, calls `mockInputs` |
| 3 | `mockInputs`, `state` | Collect the next-week forecast rows, saved stock and open orders |
| 4 | `fixture` | Runs `fetch` on `mock/<name>.json` if not cached, checks `res.ok`, reads `res.json()`, returns a copy |
| 5 | `riskParams`, `mockRisk` | Check the settings and work out the risk figures in the browser |
| 6 | `done` | Wraps the data as `{ok: true, data, error: null, status: 200}` |

For `getForecast`, `mockRoute` calls `fixture` for `mock/forecast/<id>.json`; a missing file becomes a 404 result.

#### Live path (not active)

This runs when `apiBase` is `""` or a server address.

| Step | Function | What it does |
|---|---|---|
| 1 | `network` | Sets the headers and turns the body into JSON with `JSON.stringify` |
| 2 | `queryString` | Adds any query parameters to the address |
| 3 | `network` | Awaits `fetch(BASE + path + ...)`, then `res.json()` |
| 4 | `network` | Checks `res.ok` |
| 5 | `done`, or `detailOf` and `refused` (which calls `messageFor`) | Wraps the data, or a plain error message |
| 6 | `network`, `catch` | Returns an aborted result, or "The server is not reachable" |

### Response handling

15. Back in `run`, an answer is dropped if `requestId` has moved on. Otherwise `hold(null)` releases the button.
16. If the forecast failed (`!out[0].ok`), `showError` shows the message with a retry.
17. Otherwise `run` saves the result in `sessionStorage` and calls `productResult`.

### Stamp thunk and DOM update

18. `productResult` builds the figures with `U.statStrip` and the card with `U.card`.
19. The card's actions include `U.risk` and `U.stamp(r.action, { thunk: true })`. `stamp` calls `badge`, which makes a `<span>` with the class `thunk`.
20. `productResult` also calls `drawHistory`, then `forecastChart`, `forecast`, `frame` and `scanner` to draw the chart.
21. `run` calls `showResult`, which uses `replaceChildren` to put the new nodes in the page and `say` to announce one sentence to screen readers.
22. Once the stamp is in the page, the CSS animation `@keyframes thunk` plays (no JavaScript, and none with reduced motion).
23. The `MutationObserver` in `wireMotion` (`common.js`) sees the new nodes and runs its `bind`. The `ResizeObserver` from `frame` redraws the chart at its real width.

## Trace one hover

The pointer moving over the history chart on Predict.

1. Earlier, `forecast` (`charts.js`) built one mark per week with a value, plus one for the forecast. Each has `x`, `y`, `value` and `text`.
2. `forecast` passed the marks to `scanner`, which made the dashed line, the dot and, on the first draw, the price tag `host.tag` and the listeners.
3. The pointer moves, and the `pointermove` listener added in `scanner` stores `e.clientX` in `last`.
4. If no frame is waiting, it sets `queued` and calls `requestAnimationFrame`; otherwise it returns.
5. In the frame callback, `getBoundingClientRect` gives the chart's left edge and `Shelf.zoomOf` corrects for Presenter zoom. The result is the pointer's position inside the chart.
6. `host.scan.near` returns the index of the mark whose `x` is closest.
7. `host.scan.show` moves the line (`rule`) and the dot to that mark.
8. `show` fills the price tag with `Shelf.replace(host.tag, H("b", { text: p.value }), " " + p.text)`: the value in bold, then the unit and week, or the unit and "forecast" with its date.
9. `show` places the tag to the right of the point, or to the left if it would not fit, and adds the class `scanning`.
10. CSS (`.chart.scanning`) makes the line, dot and tag visible.
11. When the pointer leaves, the `pointerleave` listener runs `hide`, which clears `last` and removes `scanning`.

## All viva questions

1. [Event listeners](#1-event-listeners): Why does the `submit` listener call `e.preventDefault()`?
2. [fetch with async/await](#2-fetch-with-asyncawait): Why are there two `await`s, one on `fetch` and one on `res.json()`?
3. [JSON](#3-json): Why does `fixture` return `JSON.parse(JSON.stringify(...))` of the cached data?
4. [try/catch and response.ok](#4-trycatch-and-responseok): What happens in `network` when the server answers 422?
5. [DOM updates with textContent](#5-dom-updates-with-textcontent): Why do we use `textContent` and not `innerHTML` for data from the API?
6. [Event delegation](#6-event-delegation): What is the benefit of one listener on the wall instead of one on each bin?
7. [Debouncing](#7-debouncing): What happens to the promise of a call that is replaced while it is still waiting?
8. [AbortController](#8-abortcontroller): How does our code treat an `AbortError`?
9. [URLSearchParams](#9-urlsearchparams): Why check `hasOwnProperty` on `productNames` before using the value?
10. [CSS variables set from JavaScript](#10-css-variables-set-from-javascript): Why set variables instead of setting the heights directly from JavaScript?
11. [IntersectionObserver](#11-intersectionobserver): Why does `onIntersect` call `observer.unobserve`?
12. [requestAnimationFrame](#12-requestanimationframe): What is the `queued` flag for?
13. [Pointer events](#13-pointer-events): Why listen for `pointercancel` as well as `pointerleave`?
14. [matchMedia](#14-matchmedia): Why is `matchMedia` called every time instead of once at start-up?
15. [localStorage and sessionStorage with try/catch](#15-localstorage-and-sessionstorage-with-trycatch): Why is the API key kept in `sessionStorage` and not `localStorage`?
16. [ResizeObserver](#16-resizeobserver): Why not just listen for the window's `resize` event?
17. [Building SVG with createElementNS](#17-building-svg-with-createelementns): What goes wrong if you create an SVG `rect` with `document.createElement`?
