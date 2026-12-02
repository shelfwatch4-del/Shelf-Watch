# JavaScript guide

This is the viva guide to the Shelfwatch dashboard: how it fits together, 17 JavaScript concepts, three traces, questions about the whole dashboard and a live demo, all based on its own code in [dashboard/js](../dashboard/js). Excerpts are copied exactly from the files they cite, and [tests/test_js_guide.py](../tests/test_js_guide.py) fails if one no longer matches.

[dashboard/config.js](../dashboard/config.js) chooses the data source from how the page is opened. A page served over http or https (the API at `http://127.0.0.1:8000/`, or the ngrok address) is **live** (`apiBase: ""`, the same address as the page). A file opened by double-click (the browser then blocks the sample files, so serve the folder, see "Before you start" in the demo section), and the frames of the smoke pages, are **mock** (`apiBase: "mock"`): the dashboard reads the sample files in `dashboard/mock/` and does not call the API. Add `?api=mock` or `?api=live` to the address to force a mode for the tab, and `?api=auto` to go back to the automatic choice.

## Contents

- [How the dashboard fits together](#how-the-dashboard-fits-together)
- [Glossary](#glossary)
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
- [Trace one write](#trace-one-write)
- [Questions about the whole dashboard](#questions-about-the-whole-dashboard)
- [Find it in the code](#find-it-in-the-code)
- [Cheat sheet](#cheat-sheet)
- [Who presents what](#who-presents-what)
- [Five-minute live demo](#five-minute-live-demo)
- [All viva questions](#all-viva-questions)

## How the dashboard fits together

- **No framework.** The pages are plain HTML, CSS and JavaScript, with no build step. The browser runs the files as they are written.
- **Five pages:** Home (`index.html`), Predict (`predict.html`), Product intelligence (`intelligence.html`), Inventory manager (`inventory.html`) and Analysis (`analysis.html`).
- **One shared object, `window.Shelf`.** `icons.js`, `motion.js` and `common.js` add to it with `Object.assign`; `ui.js`, `charts.js` and `pictograms.js` then add `Shelf.ui`, `Shelf.charts` and `Shelf.pict`. Three other globals sit beside it: `window.SHELFWATCH` (settings), `window.ShelfApi` (the API client) and `window.ShelfLabels` (display names).

### Script order

Every page loads the same scripts at the end of `<body>`, then its own page file. The order matters because a later file uses what an earlier one made.

```text
config.js -> js/icons.js -> js/motion.js -> js/api.js -> js/labels.js -> js/common.js -> js/ui.js -> js/charts.js -> js/pictograms.js -> the page file
```

### One line per file

| File | What it does |
|---|---|
| [config.js](../dashboard/config.js) | Settings: picks mock or live from how the page is opened (`apiBase`) and holds the key placeholder |
| [icons.js](../dashboard/js/icons.js) | The icon sprite and `Shelf.icon` |
| [motion.js](../dashboard/js/motion.js) | Reveal, count-up, tilt, and the reduced-motion check |
| [api.js](../dashboard/js/api.js) | The only file that talks to the API, with the mock version |
| [labels.js](../dashboard/js/labels.js) | Readable names for features, groups and tables |
| [common.js](../dashboard/js/common.js) | Header, footer, theme, shortcuts, `Shelf.el` and number and date formats |
| [ui.js](../dashboard/js/ui.js) | The parts pages are built from: cards, tables, drawer, toast, states |
| [charts.js](../dashboard/js/charts.js) | The charts, drawn as SVG or HTML |
| [pictograms.js](../dashboard/js/pictograms.js) | The pictures: cartons, shelf bins, gauges |
| [home.js](../dashboard/js/home.js) | Home: headline, what-if sliders, pick list and shelf wall |
| [predict.js](../dashboard/js/predict.js) | Predict: one forecast, its explanation and the what-if simulator |
| [intelligence.js](../dashboard/js/intelligence.js) | Product intelligence: product classes, table and profile drawer |
| [inventory.js](../dashboard/js/inventory.js) | Inventory manager: stock, weekly plan, orders and CSV export |
| [analysis.js](../dashboard/js/analysis.js) | Analysis: the sections that show where the numbers come from |

### The data path

```text
page -> ShelfApi -> call -> mock or network -> done -> render
```

1. A page function asks for data through `window.ShelfApi`, for example `ShelfApi.getProducts()`.
2. `call` picks `mock` (sample files) or `network` (the real API). `getRisk` and `simulate` pass through `live` first.
3. Both answer through `done`, directly or inside `refused`, so a page always gets `{ok, data, error, status}`. A cancelled request is the exception: it carries `aborted: true`.
4. The page checks `ok` (and `aborted` where it matters), then builds the screen.

## Glossary

| Word | Meaning |
|---|---|
| DOM | The browser's tree of objects for the page, which JavaScript reads and changes. |
| Promise | An object that stands for a result that will arrive later, or fail. |
| Callback | A function handed to other code to be run at the right moment. |
| Bubbling | An event passing from the element where it happened up through that element's ancestors. |
| Namespace | A label that says which language an element name belongs to, such as HTML or SVG. |
| Closure | A function together with the variables around it, which it can still use later. |
| IIFE | A function that is run as soon as it is written, used here to keep a file's variables private. |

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

**Why we did it this way:** `addEventListener` keeps behaviour in the script files and lets one element have several listeners. We did not write `onclick="..."` attributes in the HTML, which would mix code into markup.

**Follow-up question:** `drawer` in [dashboard/js/ui.js](../dashboard/js/ui.js) adds its `keydown` listener to `document`. Why is `onKey` a named function, and why does closing remove it?

**Model answer:** `removeEventListener` only removes the very same function, so it needs a name to pass again. If it stayed, a closed drawer would still handle Tab and Esc; closing also puts the focus back on the element that opened it.

**Common wrong answer:** "The listener goes away by itself when the drawer element is removed." It is attached to `document`, which stays.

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

**Why we did it this way:** `fetch` is built into the browser, and `await` lets the steps read from top to bottom. We did not use the older `XMLHttpRequest` or add a request library.

**Follow-up question:** Why does `run` in [dashboard/js/predict.js](../dashboard/js/predict.js) use `Promise.all` for the forecast and the history?

**Model answer:** Both requests start at once and `run` waits for both, so the waits overlap instead of adding up. Each answers with a result object rather than throwing, so `run` stops if the forecast failed, while a failed history only affects the chart.

**Common wrong answer:** "`Promise.all` runs the two requests on two JavaScript threads." The browser waits for the network; our code still runs one piece at a time.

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

**Why we did it this way:** The API sends and receives JSON, and JavaScript reads it without extra code. We did not use form-encoded bodies or XML.

**Follow-up question:** Where does the Predict page get the blend weights in "How this forecast was made", and what happens if they are missing?

**Model answer:** `howCard` asks for the explanation and `/api/model-info` together, and keeps the `components` object of the model-info answer. `coverage` puts it into words. If `components` is missing or cannot be read, the sentence says that the blend weights are not available, and no number is made up.

**Common wrong answer:** "The browser uses the weights to compute the forecast." They are only used in the sentence that explains the forecast.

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

**Why we did it this way:** One result object means each page checks `ok` in the same way. We did not let `network` throw, which would need a `try` around every call in every page.

**Follow-up question:** Why does `network` have a second `try` around `res.json()`?

**Model answer:** A reply may have no body or a body that is not JSON, such as an HTML error page. The inner `catch` sets `body` to `null` so the status is still handled; otherwise the outer `catch` would report that the server is not reachable.

**Common wrong answer:** "It sends the request again if the first one fails." Nothing is sent again.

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

**Why we did it this way:** Building nodes and setting `textContent` means data can never turn into markup. We did not build HTML strings for `innerHTML`, which would need every value escaped by hand.

**Follow-up question:** Is `textContent` enough to make a link address from data safe?

**Model answer:** No: `href` is an attribute, and `el` passes it to `setAttribute` unchanged, so a `javascript:` address would become a link. Our footer and Home links check `isPublishedUrl`, and product ids are encoded into a fixed page address.

**Common wrong answer:** "`el` escapes every attribute, so any address is safe." `el` does not check addresses.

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

**Why we did it this way:** One listener on the parent keeps working when the children are redrawn. We did not add a listener to each bin.

**Follow-up question:** In `buildPick` in [dashboard/js/home.js](../dashboard/js/home.js), a row and the link inside it can both be clicked. How is the row stopped from acting twice?

**Model answer:** The click listener ignores a click whose target is inside an `a` or `button`, so the link does its own job. The `keydown` listener acts only when the row itself has the focus.

**Common wrong answer:** "The link calls `stopPropagation`." The link has no listener of ours; the list's listener checks the target.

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

**Why we did it this way:** A debounce sends only the value the user stops on. We did not throttle, which would also send some of the values passed on the way.

**Follow-up question:** Can a call to `getRisk` cancel a waiting call to `simulate`?

**Model answer:** No: each use of `live` makes its own `timer`, `ctl` and `release`, held in a closure. A newer `getRisk` does replace an older `getRisk`, even from another part of the same page, which is why the simulator asks for its baseline again if it was aborted.

**Common wrong answer:** "There is one timer for the whole API client." There is one for each function made by `live`.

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

**Why we did it this way:** Aborting stops waiting for an answer nobody wants, and the `mine !== ctl` check drops one that still arrives. We did not let every answer through, because a slow old answer could overwrite a newer one.

**Follow-up question:** Does `abort()` undo the work on the server?

**Model answer:** No: it only makes the browser stop waiting, and the server may still finish the request. We only abort `getRisk` and `simulate`, which change no stock or orders.

**Common wrong answer:** "Aborting cancels the request on the server." The browser cannot take back what it has sent.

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

**Why we did it this way:** `URLSearchParams` finds and decodes the value for us. We did not split `location.search` by hand.

**Follow-up question:** Why does `predictUrl` in [dashboard/js/home.js](../dashboard/js/home.js) call `encodeURIComponent`, when `get` decodes on the other side?

**Model answer:** Characters such as `&`, `#` or a space would otherwise cut or change the query string. Encoding keeps the whole id as one value, and `get` returns it decoded.

**Common wrong answer:** "It hides the product id." Encoding is not encryption.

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

**Why we did it this way:** JavaScript hands over numbers and the style sheet decides the look. We did not set `element.style.height` and colours one by one.

**Follow-up question:** What does `shelfBin` in [dashboard/js/pictograms.js](../dashboard/js/pictograms.js) set if a value is not a number?

**Model answer:** `Number(p[1]) || 0` turns it into 0. `Math.max` and `Math.min` also hold every value between 0 and 100 before the percent sign is added.

**Common wrong answer:** "The whole bin disappears." Only that value becomes 0%.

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

**Why we did it this way:** The browser tells us when an element becomes visible. We did not listen to every scroll event and measure each element.

**Follow-up question:** Why is `waiting` a `WeakMap`, and what happens if `once` is called twice for one element?

**Model answer:** A `WeakMap` can use the element as a key without keeping a removed element in memory. The second call adds its function to the same list and does not observe the element again.

**Common wrong answer:** "A `WeakMap` is used because it is faster and keeps order." It cannot even be looped over.

## 12. requestAnimationFrame

`requestAnimationFrame` asks the browser to run a function just before it next paints the screen. A pointer can move several times between two paints, so `scanner` stores the latest position and queues only one frame. Inside the frame it finds the nearest data point and updates the chart once. If the pointer has left in the meantime, `hide` has set `last` to `null` and the frame does nothing.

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

**Why we did it this way:** A frame callback runs just before the screen is painted, so we draw at most once per paint. We did not redraw on every `pointermove` or use a fixed `setTimeout`.

**Follow-up question:** `countUp` in [dashboard/js/motion.js](../dashboard/js/motion.js) also uses frames. What stops two count-ups on one element from fighting?

**Model answer:** Each call stores a new token for the element in the `runs` map. A frame whose token is no longer the stored one returns without drawing or asking for another frame.

**Common wrong answer:** "The old one is stopped with `cancelAnimationFrame`." Our code does not call it.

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

**Model answer:** The browser sends `pointercancel` when it takes the pointer over, for example to scroll. Resetting on both stops an element staying tilted; `followPointer` already ignores touch moves, so here it is a safety net.

**Why we did it this way:** One set of events covers mouse, pen and touch, and says which it is. We did not write separate mouse and touch listeners.

**Follow-up question:** Why does `followPointer` ignore touch, while the chart's `scanner` does not check the pointer type?

**Model answer:** Tilt and magnetic movement are decoration that only makes sense with a hovering pointer. The scanner shows data, so it takes any pointer and also works from the arrow keys.

**Common wrong answer:** "Pointer events do not fire for touch." They do, with `pointerType` set to `touch`.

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

**Why we did it this way:** Asking at the moment of use is always up to date and needs little code. We did not read the setting once at start-up or add a change listener.

**Follow-up question:** Does `reducedMotion` replace the CSS media query for reduced motion?

**Model answer:** No: the style sheets turn off CSS animation, such as the stamp's, by their own media query. JavaScript must ask for the movement it drives itself, such as count-ups, tilt and sliding dockets.

**Common wrong answer:** "One JavaScript check stops all animation." CSS animations do not run through it.

## 15. localStorage and sessionStorage with try/catch

Both store small strings in the browser: `localStorage` stays after the browser is closed, while `sessionStorage` lasts only for that tab. Reading or writing can throw when storage is blocked, so each access is inside `try`. The Inventory page keeps the API key in `sessionStorage` and in a variable in memory; after Save key or Clear key, `readKey` answers from the variable, so a failed write to storage cannot make the key note disagree with the key that is sent.

**Code:** [dashboard/js/inventory.js](../dashboard/js/inventory.js), function `readKey`
```js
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
```

`toggleTheme` and `toggleSize` in `common.js` use `localStorage` the same way for display choices.

**Viva question:** Why is the API key kept in `sessionStorage` and not `localStorage`?

**Model answer:** It disappears when the tab is closed, so it does not stay on a shared computer. Any script on the page could still read it, so it is not a secure vault.

**Why we did it this way:** `sessionStorage` forgets the key when the tab closes. We did not use `localStorage`, which keeps it, or a cookie, which the browser would send by itself.

**Follow-up question:** What happens to the theme button when storage is blocked?

**Model answer:** `toggleTheme` changes the theme on the page first and only then tries to save it. The save fails inside `try`, so the button still works and the choice is not remembered.

**Common wrong answer:** "The button stops working because storage throws." The error is caught.

## 16. ResizeObserver

A `ResizeObserver` calls a function when an element's size changes, whatever the cause. Charts are drawn to the width of their box, so `frame` watches that box and redraws when the width differs from the one last drawn. A chart is often drawn before it is in the page, at a guessed width; when it first gets a real width it is redrawn at once. After that, a 150 ms timer waits for resizing to settle before redrawing.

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

**Why we did it this way:** A `ResizeObserver` reports a change in the chart's own box, whatever caused it. We did not listen only for the window's `resize` event.

**Follow-up question:** Why does `frame` stop observing before the first redraw and observe again in a timeout?

**Model answer:** That redraw can change the chart's height, which would call the observer back at once. Observing again a moment later lets the redraw finish first.

**Common wrong answer:** "It stops watching for good after the first draw." The timeout starts the watching again.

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

**Why we did it this way:** Creating real SVG elements keeps data as text and lets us change single parts. We did not paste SVG strings into `innerHTML` or draw on a canvas.

**Follow-up question:** Why does `S` set a class with `setAttribute` and not with `node.className`?

**Model answer:** On an SVG element `className` is not a plain string, so assigning a string to it does not set the class. `setAttribute("class", ...)` works, and `S` uses `setAttribute` for every attribute.

**Common wrong answer:** "SVG elements cannot have CSS classes." They can, and our charts are styled with them.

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

12. `run` calls `validate`, which returns the request body. It then raises `requestId`, calls `hold` to disable the button, and calls `showLoading`.
13. `run` awaits `Promise.all` of `ShelfApi.predict(body)` and `ShelfApi.getForecast(body.product_id)`.
14. Both go to `call`, which picks `mock` or `network` according to `IS_MOCK`.

#### Mock path (file pages, the smoke pages, or `?api=mock`)

`config.js` sets `apiBase: "mock"` there, so `IS_MOCK` is true.

| Step | Function | What it does |
|---|---|---|
| 1 | `mock` | Calls `mockRoute` inside `try` |
| 2 | `mockRoute` | For `POST /api/predict`, calls `mockInputs` |
| 3 | `mockInputs`, `state` | Collect the next-week forecast rows, saved stock and open orders |
| 4 | `fixture` | Runs `fetch` on `mock/<name>.json` if not cached, checks `res.ok`, reads `res.json()`, returns a copy |
| 5 | `riskParams`, `mockRisk` | Check the settings and work out the risk figures in the browser |
| 6 | `mockLog` | Adds the request and answer to the mock prediction log |
| 7 | `done` | Wraps the data as `{ok: true, data, error: null, status: 200}` |

For `getForecast`, `mockRoute` calls `fixture` for `mock/forecast/<id>.json`; a missing file becomes a 404 result.

#### Live path (pages served by the API)

This runs when `apiBase` is `""` or a server address, which is what `config.js` picks for a page opened over http or https.

| Step | Function | What it does |
|---|---|---|
| 1 | `network` | Sets the headers and turns the body into JSON with `JSON.stringify` |
| 2 | `queryString` | Adds any query parameters to the address |
| 3 | `network` | Awaits `fetch(BASE + path + ...)`, then `res.json()` |
| 4 | `network` | Checks `res.ok` |
| 5 | `done`, or `detailOf` and `refused` (which calls `messageFor`) | Wraps the data, or a plain error message |
| 6 | `network`, `catch` | Returns an aborted result, or "The server is not reachable" |

### Response handling

15. Back in `run`, an answer is dropped if `requestId` has moved on. Otherwise `hold(null)` releases the button and `ran` becomes true.
16. If the forecast failed (`!out[0].ok`), `showError` shows the message with a retry.
17. Otherwise `run` saves the result in `sessionStorage` and calls `productResult`.

### Stamp thunk and DOM update

18. `productResult` builds the figures with `U.statStrip` and the card with `U.card`.
19. The card's actions include `U.risk` and `U.stamp(r.action, { thunk: true })`. `stamp` calls `badge`, which makes a `<span>` with the class `thunk`.
20. `productResult` also calls `drawHistory`, then `forecastChart`, `forecast`, `frame` and `scanner` to draw the chart.
21. `productResult` also calls `howCard`, which builds the "How this forecast was made" panel. It starts closed and asks for nothing until it is opened.
22. `run` calls `showResult`, which uses `replaceChildren` to put the new nodes in the page and `say` to announce one sentence to screen readers.
23. Once the stamp is in the page, the CSS animation `@keyframes thunk` plays (no JavaScript, and none with reduced motion).
24. The `MutationObserver` in `wireMotion` (`common.js`) sees the new nodes and runs its `bind`. The `ResizeObserver` from `frame` redraws the chart at its real width.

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

## Trace one write

The user clicks **Approve plan** on the Inventory manager page, for a plan that is still a Draft.

### The click

1. `planCard` added one `click` listener to the plan card. The listener is `onPlanClick`.
2. `onPlanClick` finds the button with `closest("button[data-act]")`. It stops if there is none, if `busy` is true or if the button is disabled.
3. It reads `data-act` (`approve-plan`) and takes the newest plan, `plans[0]`. Approving asks for no confirmation; cancelling does.
4. It sets `refocus = focusPlan(act)`, so the focus has somewhere to go afterwards, and calls `write`.

**Code:** [dashboard/js/inventory.js](../dashboard/js/inventory.js), function `onPlanClick`
```js
      write(function () { return ShelfApi.patchPlan(p.id, { status: "Approved" }); }, { say409: PLAN_STALE, after: onApproved, ok: approvedMessage });
```

### write: one request, never retried

5. `write` returns at once if `busy` is true. Otherwise `setBusy(true)` marks the page busy and disables the submit buttons.
6. `levels` notes each product's risk level, so the message afterwards can say what changed.
7. `write` calls the function it was given once. There is no loop and no retry.

**Code:** [dashboard/js/inventory.js](../dashboard/js/inventory.js), function `write`
```js
  async function write(call, opts) {
    if (busy) return null;
    setBusy(true);
    var before = levels();
    var r = await call();
```

8. `ShelfApi.patchPlan` calls `call("PATCH", "/api/plans/<id>", ...)` with the body and `write: true`.
9. `call` picks `mock` or `network`. After any write, even a failed one, it empties `liveCache`.

### Mock and live, side by side

| Step | Mock (active today) | Live (not active) |
|---|---|---|
| 1 | `mock` calls `mockRoute` inside `try` | `network` sets the headers and turns the body into JSON |
| 2 | `mockRoute` refuses a write with 401 if no key is set | `network` adds `X-API-Key`, only because `opts.write` is true |
| 3 | `mockRoute` sends the request to `mockPatchPlan` | `fetch` sends it; on the server `ApiKeyMiddleware` refuses a missing or wrong key with 401 |
| 4 | `mockPatchPlan` answers 404 or 409, or creates one Approved order per line, with the plan's `plan_id` | The server answers with the plan, or with an error status |
| 5 | `mock` returns `done`, or `refused` | `network` returns `done`, or `refused` with `detailOf` |

**Code:** [dashboard/js/api.js](../dashboard/js/api.js), function `network`
```js
    if (opts.write) headers["X-API-Key"] = cfg.apiKey || "";
```

Reads never carry the key. The server's own check is `dispatch` in [api/middleware.py](../api/middleware.py).

### On success

10. `write` records the time in `lastWrite`, then runs `opts.after`, which is `onApproved`: it shows the Board and aims the focus at the Receive button of the top new order.
11. `refresh` calls `fetchAll` (risk, stock, orders and plans), then `setData`, `syncStats`, `syncStock`, `syncOrders` and `syncPlan` redraw in place.
12. If that worked, `say` puts the words from `approvedMessage` in the status line, and a quiet toast shows the same words.
13. If the reload failed, `warn` says the change was saved but the latest figures could not be loaded.
14. `setBusy(false)` and `runRefocus` finish.

### On 401 and 409

| | 401: the key is missing or wrong | 409: the plan is no longer a draft |
|---|---|---|
| Message | `friendly` asks for the key in the key box | `friendly` uses `PLAN_STALE` |
| Alert | `warn` writes it in the alert line (`role="alert"`) | The same |
| Toast | `U.toast(..., "error", true)`: quiet, so it is not read out twice | The same |
| Reload | None | `refresh`, so the latest plans are shown |
| Focus | The key box | Back to the plan: the same button, or the card title if it has gone |

For any other failure, `friendly` turns it into a plain message.

**Viva question:** Why is a failed write never retried automatically?

**Model answer:** A write that got no answer may still have been applied, so sending it again could change the data twice, for example by creating a second order. The user sees the message, checks the page and decides whether to try again.

## Questions about the whole dashboard

### What happens when the API is down?

- `network` catches the failed `fetch` and returns a result with the message from `messageFor`, so nothing throws. (`network`, `messageFor` in [dashboard/js/api.js](../dashboard/js/api.js))
- A page that cannot load shows an error state; its button reads Retry and the focus is moved to the box that holds it. (`state` in [dashboard/js/ui.js](../dashboard/js/ui.js))
- Predict and Inventory manager retry by running `start` again. (`start` in [dashboard/js/predict.js](../dashboard/js/predict.js); `start` in [dashboard/js/inventory.js](../dashboard/js/inventory.js))
- Home keeps the figures it already has and adds one message with Retry. (`refresh` in [dashboard/js/home.js](../dashboard/js/home.js))
- The footer says the API is not reachable, and the disclaimer keeps its built-in wording. (`healthLines`, `buildDisclaimer` in [dashboard/js/common.js](../dashboard/js/common.js))
- On a failed write, `friendly` turns the failure into a plain message. (`friendly`, `write` in [dashboard/js/inventory.js](../dashboard/js/inventory.js))

### What is mock mode for?

- With `apiBase: "mock"` (a file opened by double-click, a smoke page, or `?api=mock`) the dashboard works with no server, for building pages offline and for the smoke pages. (`call`, `fixture` in [dashboard/js/api.js](../dashboard/js/api.js))
- Reads come from JSON files; writes change a copy held in memory, so reloading the page resets them. (`mockRoute`, `state` in [dashboard/js/api.js](../dashboard/js/api.js))
- Some answers are stand-ins and say so, such as the explanation and the invoice lines. They are not model output or real invoices. (`mockExplain`, `mockTransactions` in [dashboard/js/api.js](../dashboard/js/api.js))

### How is the dashboard protected against cross-site scripting?

- Text reaches the page as text: through `textContent` or text nodes. (`el`, `appendChildren` in [dashboard/js/common.js](../dashboard/js/common.js); `S` in [dashboard/js/ui.js](../dashboard/js/ui.js))
- The product files have no HTML-writing code: no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`, `new Function`, `document.write` or inline `on...=` attributes. The test for this guide checks it, ignoring comments. The search below, run from the project root, finds nothing:

```bash
grep -rnE "innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|DOMParser|srcdoc|\beval *\(|new Function|document\.write|set(Timeout|Interval)\([[:space:]]*[\"']|<[^>]*[[:space:]]on[a-z]+=|setAttribute\([[:space:]]*[\"']on" dashboard/js dashboard/config.js dashboard/*.html
```

- A Kaggle address from the API becomes a link only if it is a published Kaggle page. (`isPublishedUrl` in [dashboard/js/common.js](../dashboard/js/common.js))
- Product ids put into page addresses are encoded. (`predictUrl` in [dashboard/js/home.js](../dashboard/js/home.js); `productUrl` in [dashboard/js/intelligence.js](../dashboard/js/intelligence.js))
- In the CSV export, a cell that a spreadsheet would read as a formula gets a leading apostrophe. (`csvCell` in [dashboard/js/inventory.js](../dashboard/js/inventory.js))

### How is the API key handled?

- The user types it into a password box; it is kept in `sessionStorage` for this tab, with a variable in memory as a fallback. (`keyCard`, `readKey`, `storeKey` in [dashboard/js/inventory.js](../dashboard/js/inventory.js))
- Outside mock mode the placeholder in `config.js` is not treated as a key. (`initKey` in [dashboard/js/inventory.js](../dashboard/js/inventory.js))
- It is sent only with writes, in the `X-API-Key` header. (`network` in [dashboard/js/api.js](../dashboard/js/api.js))
- The server does the real check. (`requires_api_key`, `dispatch` in [api/middleware.py](../api/middleware.py))
- Mock mode only checks that some key is set. (`mockRoute` in [dashboard/js/api.js](../dashboard/js/api.js))
- Limit: any script running on the page could read the key, so the browser is not a vault.

### What is the size guideline and how is it measured?

- The limits are in [docs/SRS.md](SRS.md), requirement NFR-12, and in [dashboard/DESIGN.md](../dashboard/DESIGN.md), section 13.
- It counts the HTML, CSS, JavaScript and config that the product ships. `design-kit.html`, `tests/`, `prototype/`, fonts and `mock/` are left out.
- Two totals are reported: raw bytes with LF line endings, and the sum of the files gzipped one by one at level 9. 1 KB is 1,000 bytes.
- Run the measurement with the project's own Python (`venv`), because another Python version can give a different gzip size.
- [scripts/dashboard_size.py](../scripts/dashboard_size.py) does the measurement. It prints each file, the two totals and the headroom, and returns a failing exit code if either limit is exceeded. It warns when the Python is not 3.11 or uses zlib-ng. (`measure`, `main` in [scripts/dashboard_size.py](../scripts/dashboard_size.py))
- A test runs the same measurement on the real dashboard, so `pytest` fails if it grows past a limit. ([tests/test_dashboard_size.py](../tests/test_dashboard_size.py))

Run it from the project root (on macOS or Linux, use `venv/bin/python`):

```bash
venv/Scripts/python.exe scripts/dashboard_size.py
```

### How is the dashboard tested?

- Smoke pages in `dashboard/tests/` load the real scripts and pages in mock mode and check them in the browser. [dashboard/tests/run_smoke.py](../dashboard/tests/run_smoke.py) runs them in headless Edge or Chrome.
- It finds the pages, opens each one, reads the checks from `data-test` hooks and returns a failing exit code if any page fails. (`find_pages`, `run_browser`, `evaluate`, `main` in [dashboard/tests/run_smoke.py](../dashboard/tests/run_smoke.py))
- [dashboard/tests/api_smoke.js](../dashboard/tests/api_smoke.js) records the requests and checks that every write call sends the key header and that reads do not.
- [dashboard/tests/a11y_smoke.html](../dashboard/tests/a11y_smoke.html) checks accessibility across the pages.

### How do keyboard and screen-reader users manage?

- Each page starts with a "Skip to content" link, for example in [dashboard/index.html](../dashboard/index.html).
- A drawer or dialog keeps Tab inside it, makes the page behind inert, closes on Esc and returns the focus. (`keepTab`, `freeze`, `drawer`, `dialog` in [dashboard/js/ui.js](../dashboard/js/ui.js))
- Charts with a readout move with the arrow keys and speak it in a live region. (`scanner` in [dashboard/js/charts.js](../dashboard/js/charts.js))
- Rows in the Home pick list open with Enter or Space. (`buildPick` in [dashboard/js/home.js](../dashboard/js/home.js))
- The single-key shortcuts can be switched off and do nothing while the user types. (`onShortcut`, `shortcutSwitch` in [dashboard/js/common.js](../dashboard/js/common.js))
- On narrow screens the header's Tab order follows what is seen. (`orderTools` in [dashboard/js/common.js](../dashboard/js/common.js))
- Results and errors are announced once: a status line, an alert line and quiet toasts. (`say`, `warn` in [dashboard/js/inventory.js](../dashboard/js/inventory.js); `toast`, `state` in [dashboard/js/ui.js](../dashboard/js/ui.js))
- Movement driven by JavaScript respects the reduced-motion setting. (`reducedMotion` in [dashboard/js/motion.js](../dashboard/js/motion.js))

## Find it in the code

Try each one in the editor before reading the answer.

1. Find where Tab is kept inside a drawer or dialog. **Answer:** `keepTab` in [dashboard/js/ui.js](../dashboard/js/ui.js)
2. Find where the focus returns when a drawer closes. **Answer:** `drawer` in [dashboard/js/ui.js](../dashboard/js/ui.js)
3. Find where the explanation is requested only when its panel is first opened. **Answer:** `howCard` in [dashboard/js/predict.js](../dashboard/js/predict.js)
4. Find where the blend weights from model-info are put into words. **Answer:** `blendWords` in [dashboard/js/predict.js](../dashboard/js/predict.js)
5. Find where the API key header is added to a request. **Answer:** `network` in [dashboard/js/api.js](../dashboard/js/api.js)
6. Find where a second write is blocked while one is running. **Answer:** `write` in [dashboard/js/inventory.js](../dashboard/js/inventory.js)
7. Find where a CSV cell that looks like a formula is made harmless. **Answer:** `csvCell` in [dashboard/js/inventory.js](../dashboard/js/inventory.js)
8. Find where the code decides whether a Kaggle address may be a link. **Answer:** `isPublishedUrl` in [dashboard/js/common.js](../dashboard/js/common.js)

## Cheat sheet

1. **Event listeners:** `addEventListener` runs our function when something happens.
2. **fetch with async/await:** `fetch` returns a promise; `await` waits without freezing the page.
3. **JSON:** the text format for data; `stringify` writes it, `parse` and `res.json()` read it.
4. **try/catch and response.ok:** `fetch` throws on no answer, so check `res.ok` for error statuses.
5. **textContent:** puts data on the page as text, never as markup.
6. **Event delegation:** one listener on the parent, `closest` finds the child.
7. **Debouncing:** wait until calls stop, then send only the last one.
8. **AbortController:** cancels a request that a newer one has replaced.
9. **URLSearchParams:** reads values from the part of the address after `?`.
10. **CSS variables:** JavaScript sets numbers, CSS draws them.
11. **IntersectionObserver:** runs a job the first time an element is seen.
12. **requestAnimationFrame:** draw at most once before each paint.
13. **Pointer events:** one set of events for mouse, pen and touch.
14. **matchMedia:** asks whether a CSS media query is true now.
15. **localStorage and sessionStorage:** small saved strings, always inside `try`.
16. **ResizeObserver:** redraws a chart when its box changes width.
17. **createElementNS:** SVG elements need the SVG namespace.

## Who presents what

Hard concepts are in bold.

| Presenter | Name | Trace or demo | Concepts |
|---|---|---|---|
| 1 |  | [Trace one click](#trace-one-click) | 1, 6, 9, **11** |
| 2 |  | [Trace one hover](#trace-one-hover) | 10, **12**, 13, 17 |
| 3 |  | [Trace one write](#trace-one-write) | 3, 4, 15, **16** |
| 4 |  | [Five-minute live demo](#five-minute-live-demo) | 2, 5, **7**, **8**, 14 |

## Five-minute live demo

### Before you start

Run this from the project root. The pages must be served: opened as a file, the browser does not let them fetch the mock JSON files.

```bash
venv/Scripts/python.exe -m http.server 8765 --bind 127.0.0.1 --directory dashboard
```

This server is not the API, so the page must be forced into mock mode: open `http://127.0.0.1:8765/index.html?api=mock` (the footer lamp says "Mock data") and press F12. Without `?api=mock` a page served over http is live and finds no API at that address. In DevTools, Ctrl+P opens a file by name and Ctrl+F finds the line to click for a breakpoint.

### Minute 1: the Network tab

1. Open the Network tab, tick **Disable cache**, choose **Fetch/XHR** and reload Home.
2. Point at the JSON files: `next-week-forecast.json`, `inventory.json` and `orders.json` feed the risk figures; `products.json`, `health.json`, `disclaimer.json` and `model-info.json` feed the rest.
3. Say: the page asked `ShelfApi`, and in mock mode that fetched these files.

### Minute 2: delegation, in buildWall

In `home.js`, set a breakpoint on this line, then click any bin.

**Code:** [dashboard/js/home.js](../dashboard/js/home.js), function `buildWall`
```js
      if (bin && ui.wall.contains(bin)) window.location.href = predictUrl(bin.dataset.id);
```

When it pauses, hover `e.target` and `bin`: the click may have landed inside the bin. Press F8 to continue to Predict.

### Minute 3: the address, in start

On Predict, in `predict.js`, set a breakpoint on this line, then reload the page. The address still holds `?product=`.

**Code:** [dashboard/js/predict.js](../dashboard/js/predict.js), function `start`
```js
    var wanted = new URLSearchParams(window.location.search).get("product");
```

Press F10 once and show the value of `wanted`. Press F8.

### Minute 4: one frame, in scanner

In `charts.js`, set a breakpoint on this line, then move the pointer over the chart "Recent weeks and next week".

**Code:** [dashboard/js/charts.js](../dashboard/js/charts.js), function `scanner`
```js
        if (last !== null) host.scan.show(host.scan.near((last - host.getBoundingClientRect().left) / Shelf.zoomOf(host)));
```

When it pauses, show `last`. Remove the breakpoint, press F8 and move the pointer to show the price tag following.

### Minute 5: writes, 409 and 401

1. Open **Inventory manager** from the header. Clear the Network list.
2. Click **Generate plan**. A Draft plan appears.
3. Click **Generate plan** again. The alert line says a draft plan already exists: that is a 409.
4. Click **Clear key**, then **Approve plan**. The alert asks for the key and the focus jumps to the key box: that is a 401.
5. Type any word in the key box, click **Save key**, then **Approve plan**. Orders appear on the board.
6. Show the Network tab: the writes added no request, because mock mode answers them in memory.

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
18. [Trace one write](#trace-one-write): Why is a failed write never retried automatically?
