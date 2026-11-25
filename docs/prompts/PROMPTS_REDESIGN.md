# PROMPTS_REDESIGN.md: Stockroom v2 redesign, then F8 to F13 (updated)

## Before you start (do this yourself, about 5 minutes)

1. Copy `DESIGN.md` and `design-kit.html` into `C:\ShelfWatch\dashboard\`.
2. Open `design-kit.html` in Chrome and try both themes. This is what the agent will build.
3. In a terminal: `cd C:\ShelfWatch` → `git status` (it should be clean) → `git checkout -b redesign` (your own branch, so `main` stays safe).
4. Stop the old test server on port 8765 if it is still running: `netstat -ano | findstr 8765`, then `taskkill /PID <number> /F`.

## How to run these prompts

- **One prompt per new agent conversation**, in **Planning mode**. Paste the plan to me before approving it.
- Paste the **three blocks** below into every prompt in this order: Windows preface, Design preface, the task, then the Closing block.
- Run them in order: **R0 → R11** (R12 is optional), then **F8 → F13**.
- After each one, send me the agent's report and 2–3 screenshots (one dark).

### Windows preface (top of every prompt)
```
Environment: Windows. Use venv\Scripts\python.exe and venv\Scripts\pytest.exe for all commands. Project root is C:\ShelfWatch. Follow the workspace rules in .agent/rules. Do one task only. Do not change files outside this task's scope. Do not edit docs/SRS.md. Contract changes go in CHANGE_REQUESTS.md, never silently.
```

### Design preface (under the Windows preface)
```
Design source of truth: dashboard/DESIGN.md (rules) and dashboard/design-kit.html (reference implementation). Read both before planning, and open the kit in the browser. Port components from the kit; do not invent new visual styles. If something is missing, add it to the kit first, then use it. NEVER copy a number from the kit: every value on a page comes from api.js (fixtures in mock mode). Keep all page logic, the api.js contract, mock mode, labels.js and the API key box. Plain HTML/CSS/JS, no framework, no build step, no CDN except Google Fonts. API strings reach the DOM only through textContent or the kit's H()/S() helpers; no innerHTML with data, no eval, no inline event attributes. Both themes (Day shift / Night shift). Respect prefers-reduced-motion. Keep or add data-test hooks so smoke tests never depend on class names.
```

### Closing block (end of every prompt)
```
Before you finish:
1. Run venv\Scripts\pytest.exe -q and dashboard\tests\run_smoke.py (all smoke pages, 60-second timeout each). Paste the REAL output, not a summary. If a command is blocked by permissions, name the exact command and stop.
2. Screenshot every page you changed in Day and Night shift at 390, 1100 and 1440 px into docs/screens/after/<page>/ (file names <theme>-<width>.png). Report any horizontal overflow, clipped text or console error you saw.
3. List every file you created or changed, and anything in this task you did NOT do.
4. Commit locally with the message "<task id>: <short summary>". Do not push. Stop any server you started.
Do not claim success unless the tests ran and passed. Do not invent numbers: print them from files.
```

---

## R0: Baseline and safety net (no visual change)

```
Task R0: prepare for the redesign without changing how any page looks.
1. Sizes: report the size of every HTML, CSS and JS file in dashboard/ (excluding mock/ and fonts) and the total, uncompressed and gzip.
2. Before screenshots: every page in Day and Night shift at 390, 1100 and 1440 px into docs/screens/before/<page>/.
3. Test hooks: add data-test attributes to every element the existing smoke pages (api, common, inventory, analysis, intelligence) select or click, and change those tests to use [data-test="..."] selectors. Behaviour and counts must stay the same.
4. Runner: create dashboard/tests/run_smoke.py. It runs every *_smoke.html in headless Edge or Chrome (whichever is installed) from file:// with --allow-file-access-from-files and a 60-second timeout per page, then prints a table: page, passed, failed, exit status, seconds. Exit code 1 if anything failed or timed out. Same approach you used before, now in one script.
5. CHANGE_REQUESTS.md: add one entry "Stockroom v2 design system" listing: size budget 150 KB → 300 KB uncompressed (report gzip too); "no shadows" → "no blurred shadows; hard offset shadows on pressables"; system monospace font for codes and axes (no download); new tokens listed in DESIGN.md §2.
6. Confirm dashboard/DESIGN.md and dashboard/design-kit.html exist and the kit opens with no console errors except blocked fonts.
No visual changes in this task.
```

## R1: Foundations and shell (all five pages)

```
Task R1: tokens, base styles and the shared shell, from DESIGN.md §2–§5 and kit sections 01 and the header/footer.
1. Split styling into css/tokens.css (both themes, exactly the §2 values), css/base.css (reset, type scale §3, layout grid §4, shell), css/components.css, css/charts.css and css/pages.css (the last three may start nearly empty). Move the existing style.css rules into the right files; delete rules that the new ones replace. Link the five files from all five pages in that order.
2. Theme: the inline <head> script from the kit (localStorage key shelfwatch-theme, try/catch, prefers-color-scheme fallback). Replace the old toggle with the "Day shift / Night shift" button (sun/moon icon, aria-pressed).
3. js/icons.js: inject the kit's icon sprite once per page, built with createElementNS from a path table (no innerHTML). Replace any existing ad-hoc icons with <svg class="ic"><use href="#i-..."></use></svg>.
4. Header exactly as the kit: brand, nav with icons and the yellow pull-out hover, aria-current, sticky + shrink after 40 px + yellow scroll-progress line, data LED ("Mock data" amber when config apiBase is "mock", otherwise "Live" green pulsing), theme button. On phones the nav becomes a scrolling row under the brand.
5. Hazard-tape disclaimer (text still from /api/disclaimer with the static fallback) with the "Why?" disclosure. Skip link.
6. Page head on every page: yellow location tag "Step N of 7", micro label, H1, lead, and the routine route map (DESIGN.md §8.10; Predict marks 2, 3 and 5 with aria-current on 2). Keep each page's existing H1 wording unless DESIGN.md §10 gives a better one.
7. Footer "packing slip" (§5): four columns, health LED from /api/health, build stamp from /api/model-info, Kaggle links only when model-info returns real URLs (otherwise "Kaggle links appear once published"), and a "Design kit" link.
8. Body dot grid, focus ring, reduced-motion rule, print rule from the kit.
Page content below the page head is not restyled in this task, but must still work and must not overflow.
```

## R2: Motion layer

```
Task R2: create js/motion.js exposing window.Shelf.motion, ported from the kit's script. DESIGN.md §9.
Functions: reducedMotion() and finePointer() (matchMedia, live), reveal(root) (one IntersectionObserver; adds .in once at 12%; also triggers count-ups inside), countUp(el, {to, decimals, duration:900}) (rAF, ease-out, en-GB formatting, final value immediately under reduced motion), tilt(el, {max:3}) (pointermove → --rx/--ry in rAF, fine pointer only, resets on leave), magnetic(el) (max 4 px x / 3 px y via --mx/--my), headerScroll(header) (shrink + --scroll progress, passive listener, rAF), sectionSpy(links, sections) (aria-current on the visible section), once(el, fn) (run fn the first time el is visible).
CSS for pressable lift/sink, magnetic translate, tilt transform and reveal goes in components.css, copied from the kit.
Wire it in: headerScroll on all pages, reveal on all .card and .stats, magnetic on .btn-primary, tilt on .stat. Nothing else yet.
Add dashboard/tests/motion_smoke.html: check that with matchMedia stubbed to reduced motion, countUp sets the final value at once, tilt and magnetic set no variables, and reveal adds .in immediately; and that with motion allowed, reveal adds .in after the element scrolls into view.
```

## R3: Component kit

```
Task R3: create js/ui.js (window.Shelf.ui) and fill css/components.css, porting kit sections 02–05 and 08. DESIGN.md §6.
Build these as functions that return DOM nodes (H()/S() helpers, textContent only):
- card({loc, title, actions, body, source, sourceTables}): label tape + body + foot with the source stamp (mock: "Sample data · mock mode" hatched; live: "Source · MySQL · <tables>").
- statStrip([{label, icon, value, decimals, unit, note, delta:{text, tone}, spark, accent}]): count-up and tilt wired through Shelf.motion.
- callout({kind: insight|caution|fair, text, details}); guide({shows, read, watch, spec:[[key,value]]}).
- Vocabulary: risk(level), stamp(action, {small, thunk}), cls(abc), xyz(k), pattern(k), lifecycle(k), group(code) (short names Core / Last year / Order shape / Holidays / Returns from labels.js, full meaning in title), orderStatus(s), httpChip(code), gain(kind), flag(text), notServed(), code(stockCode) with the decorative barcode.
- Controls: button({kind, icon, text, magnetic}), segmented({label, options, value, onChange}), slider({id, label, icon, min, max, step, value, unit, ticks}) with the readout and real tick positions, filterChips({items:[{key, label, count, glyph}], onChange}), search({placeholder}) with the "/" shortcut.
- ledger({columns:[{key, label, group, type: code|name|class|num|bar|action, sort, max, hotAbove}], rows, sortKey, sortDir, onRow, density, countLabel}): grouped headers with group-start rules, sticky header, aria-sort sort buttons, in-cell bars, row scanner, focusable rows (Enter/Space), density toggle remembered in localStorage, mobile stock cards via data-label, empty state.
- drawer({title, code, body}) with focus, Esc, scrim and focus return; toast(text, tone) with role=status; state({kind: loading|empty|error, title, text, action}).
Add dashboard/tests/ui_smoke.html that renders each component in mock data and checks: ledger sorting and aria-sort, Enter opens the drawer and Esc returns focus, density persists, every badge has a text label, toast has role=status, error state has a Retry button, no innerHTML used (scan the source of ui.js for innerHTML and fail if present).
Do not restyle any page yet.
```

## R4: Charts and pictograms

```
Task R4: create js/charts.js (window.Shelf.charts) and js/pictograms.js (window.Shelf.pict), and fill css/charts.css, porting kit sections 06 and 07. DESIGN.md §7 and §8.
charts.js: niceTicks (reuse the existing Shelf.niceTicks, don't duplicate), linear and band scales, frame(host, {aria}) that renders at the container's CSS width and re-renders on resize (ResizeObserver, 150 ms debounce), hatch patterns, gridlines, axes, annotations with leader lines, line+area, band, pin, scanner (pointer + arrow keys, price-tag readout, snaps to points), hbars (group colour, not-served hatch, cross-highlight), diverging (better/worse, served flag), lollipop scoreboard (served yellow, best baseline steel, others grey, tie bracket when the gap < 0.5 pts), waterfall (connectors, base/output, raises solid, lowers hatched, non-zero axis note), beeswarm, columns, bullet (target line), replay (on-hand line, order diamonds, unmet hatched columns), calendar strip, asTable(host, rows, columns) toggle. Draw-in on reveal; instant under reduced motion. Every chart gets role=img and an aria-label sentence the caller passes in.
pictograms.js: cartons(units) (1 carton = 100 if units ≥ 300 else 10; partial carton clipped), chanceGrid(p) (rounded to 1/20, returns the sentence too), binGauge({onHand, needed, reorderPoint}), leadRoad({daysCover, leadDays}), abcXyzMatrix({counts, onSelect}) with "common practice" policy hints, balance({over, under}), funnel(steps) (square-root widths, note), conveyor(stations) (2 loops, Replay, still under reduced motion), routeMap(current, alsoHere), shelfBin(...) for Home, and glyphs used by ui.js.
Add dashboard/tests/charts_smoke.html: render every chart and pictogram from small inline test data (not kit numbers) and check: SVG present, aria-label present, scanner readout text changes with ArrowRight, tie bracket appears only when gap < 0.5, chanceGrid(0.18) gives 4 filled squares and "About 4 in 20", cartons(902) gives 9 full + 1 partial, no element wider than its container at 390 px.
Do not restyle any page yet.
```

## R5: Home

```
Task R5: rebuild the look of index.html with the kit. Blueprint: DESIGN.md §10 Home. Keep home.js logic and every API call as they are.
1. Page head: the headline sentence "In this simulation, N of M products run out before the next delivery." with N counting up (singular/zero wording kept), aria-live kept.
2. Stat strip: High, Medium, Low (risk shape icons), revenue at risk (£, from the summary), lead time in use.
3. Control panel card (4 cols) with the three kit sliders (truck / target / boxes icons, readouts, real ticks, Reset). Same debounce and API calls.
4. Pick list card (8 cols) replacing the action list: one section per action (ORDER NOW, ORDER SOON, REVIEW TO STOP, HOLD) with a stamp header and count, perforated docket rows: code + barcode, name, recommended quantity (big number + mini cartons), days-to-reorder chip, revenue-at-risk in-cell bar, Forecast →. HOLD collapsed. Order inside groups unchanged (revenue at risk descending). aria-live kept.
5. Shelf wall card: keep the bins and their CSS-variable animation; add shelf boards between rows, tilt on hover, a label-card tooltip (product, cover in weeks, risk), legend chips that filter by risk (cross-highlight), and a Units | Risk sort segmented control. Event delegation and keyboard kept.
6. "How it works" as 4 static conveyor stations; "Who it is for" as a persona docket; "Where it is used" beside it.
Acceptance: bins = products, bin classes = risk_level, sliders still animate, keyboard reaches every bin and pick-list row, both themes, 390/1100/1440 with no overflow.
```

## R6: Predict

```
Task R6: rebuild the look of predict.html with the kit. Blueprint: DESIGN.md §10 Predict. Keep predict.js logic, validation and both modes.
1. Order ticket card (4 cols): segmented tabs "Choose product | Enter your own sales"; product select showing code + name; overrides as compact steppers; Predict as the magnetic primary button. Custom mode: each weekly input has a live mini bar above it (updates on input), Add week / Remove week, errors under fields with aria-invalid.
2. Result (8 cols): stat strip (forecast units with count-up, range p10–p90, days of cover, stockout chance, recommended order), the action STAMP with the thunk on each new result, the risk badge, and the plain-words sentence.
3. Forecast chart (8 cols) with Shelf.charts: history line + hatched area, forecast pin, p10–p90 hatched band in a "Next week" column, scanner readout, "Show as table". Beside it (4 cols): binGauge and chanceGrid with its sentence. Then leadRoad full width (days of cover vs lead time in days).
4. What-if simulator: sliders (kit) on the left; on the right "Now vs What-if" stacked bars for High/Medium/Low counts with the change, and the products that changed class as chips "LOW → HIGH".
5. Custom-input notes about unavailable feature groups as a caution callout.
Acceptance: both modes work in mock mode with no console errors, invalid input blocked with messages, results update without reload, ?product=<id> still preselects and runs, both themes, three widths.
```

## R7: Product intelligence

```
Task R7: rebuild the look of intelligence.html with the kit. Blueprint: DESIGN.md §10 Product intelligence. Keep intelligence.js data flow, filters, sorting and the detail panel logic.
1. Replace the "Products by class" bars with: the ABC × XYZ matrix (7 cols, counts from the data, cell tint by count, "common practice" hints, clicking a cell filters the table and toggles off on second click) and, beside it (5 cols), demand pattern and lifecycle as glyph strips with counts out of the total. Use only classes present in the data.
2. Filter bar: search with icon and "/" shortcut, glyph filter chips with counts, active-filter pills with ✕, Clear filters. Matrix, chips and search all drive the same filter state; the count line says "Showing X of N products".
3. Ledger table: groups Product (code with barcode, name) | Class (pattern glyph, ABC tile, XYZ glyph, lifecycle glyph) | Behaviour (return rate, export share as in-cell bars; return rate ≥ 5% hot) | Value (revenue share in-cell bar) | Forecast →. Sticky header, aria-sort, row scanner, density toggle, stock cards on phones.
4. Detail panel becomes the drawer: profile sentence, class tiles with one-line meaning each, a sparkline if the API returns history (otherwise omit, don't invent), bought-together list with lift bars and the one-line explanation of lift, empty state if none, and "Forecast this product" primary button.
Acceptance: filters and sorting work from the keyboard, only real values shown, empty states handled, both themes, three widths, intelligence_smoke still passes (update hooks, not behaviour).
```

## R8: Inventory manager

```
Task R8: rebuild the look of inventory.html with the kit. Blueprint: DESIGN.md §10 Inventory. Keep inventory.js logic: API key box (sessionStorage), writes, no retries, busy flag, re-fetch after writes, CSV export with formula-injection protection, confirm before delete.
1. Stat strip: products below reorder point, open orders, units on order, last change (time).
2. API key box as a compact card with a lock icon, same behaviour and messages.
3. Stock ledger: product (code + barcode, name) | forecast | on hand | cover bar (weeks of cover against lead time, red when below) | risk badge | action stamp (small) | stock source | Edit stock / Reset to simulated. The inline editor row uses steppers (step 1, whole units) and shows a mini binGauge preview while editing.
4. Orders with a segmented "Board | Table" toggle (remember the choice). Board: Pending → Approved → Received columns of order dockets (Cancelled collapsed with a count); each docket has product, quantity, note, updated date, status badge and the allowed actions; after a successful write the docket slides to its new column. Table: the existing ledger with the same buttons. Both views use the SAME handlers and data-test hooks; disabled buttons keep their reason in title and aria-label.
5. Create order docket: product select, quantity stepper with a mini cartons preview, note, Create order. Toast after every successful write; friendly messages for 401, 409, 422 and network errors unchanged.
Acceptance: the full create → approve → receive → cancel → delete flow works in mock mode in BOTH views, the row badge changes when stock changes, inventory_smoke passes, both themes, three widths.
```

## R9: Analysis, part 1 (layout and sections 1–4)

```
Task R9: rebuild the look of analysis.html sections 1–4 with the kit. Blueprint: DESIGN.md §10 Analysis. Keep analysis.js data flow, lazy loading per section, retries, labels.js, the served-set logic, the run selector default (ridge raw) and every honesty note already added (tie headline, stored-run banner, selection-rule sentence, not-served tags, small-sample tags).
1. Layout: sticky aisle index (numbered, a status dot per section: loaded / empty / error), content on the right. Each section starts with a section band: outlined number, title, the computed takeaway sentence, and a 3–4 number stat strip (DESIGN.md §10 table).
2. Section 1: dataset dockets, cleaning funnel (square-root widths, note), split timeline as a track (test hatched), overlap check as a pass/fail stamp.
3. Section 2: group totes; importance hbars (8 cols) with the reading guide (4 cols) replacing the "How to read this" paragraph (method text moves into Method details); the stored-run banner becomes ONE caution callout with Details; ablation as diverging rows with the run segmented control (or select if more than 4 runs), served flag on base+g3_no_calendar, selection-rule sentence as a fair callout, "Show as table".
4. Section 3: beeswarm per candidate with the best trial flagged, best parameters as spec sheets, the sentence linking tuning to the served model.
5. Section 4: Validation | Test segmented; scoreboard lollipop with tie bracket; metrics ledger with "lowest" markers; WAPE per week as columns with bias as small diverging bars; segment errors as small multiples on one shared scale (keep "small sample" tags); coverage bullet against 80%; balance scale for over vs under units with "Under-forecasting leads to stockouts."
Every card keeps its source stamp (mock vs live wording).
Acceptance: analysis_smoke passes (update hooks, not behaviour), no number hard-coded, both themes, three widths.
```

## R10: Analysis, part 2 (sections 5–8)

```
Task R10: rebuild the look of analysis.html sections 5–8 with the kit. Same rules as R9.
1. Section 5 Business backtest: band stats (fill rate, stockout weeks, average on-hand); policy comparison as bullet bars; product replay with Shelf.charts.replay (on-hand line, order diamonds, unmet demand hatched) plus a stockout calendar strip; Product and Policy pickers; "Show as table".
2. Section 6 Explain: product and target-week pickers aligned; history columns; waterfall (8 cols) with the reading guide (4 cols); feature ledger (label + grey internal name, short group chip, value, contribution as a mini diverging bar); calendar and last-year docket; interval bar with pin and 0/max labels. Check in the console that contributions sum to output − base (±0.5) and show a caution callout if not.
3. Section 7 How to get an output: conveyor with the last prediction's real values from sessionStorage; empty state with a link to Predict when there is none.
4. Section 8 System log: log ledger (mono time, method, path, status chip, duration in-cell bar), auto-refresh toggle with a pulsing LED while on, row counts as database tiles, the middleware sentence.
Acceptance: analysis_smoke passes, both themes, three widths.
```

## R11: Consistency and polish sweep

```
Task R11: audit all five pages and the kit against DESIGN.md. Make a table: rule (DESIGN.md section) → page → pass/fail → fix.
Check: one headline sentence per card computed from data; colour used only for risk, feature groups and the accent; every class has word + shape; location codes unique and in the right format; every card has one source stamp; units on every number; minus signs; en-GB formatting; no grey paragraph over 3 lines outside a spec sheet; charts have aria-label and Show as table; motion matches §9 and stops under reduced motion; Night shift matches §11; no horizontal overflow at 390/1100/1440; no dead CSS from the old style.css (list what you removed); total size and gzip size within the 300 KB budget.
Fix every failure without inventing new components. Produce docs/screens/after/ for all pages and a side-by-side before/after contact sheet docs/screens/compare.png.
```

## R12 (optional): Presenter extras for the viva

```
Task R12: small extras for presenting on a projector. 1. "?" opens a keyboard-shortcuts dialog (/, Esc, arrows, ?, t for theme) with focus trap and Esc. 2. A "Presenter" toggle in the footer that sets data-size="large" (type and spacing +15%), remembered in localStorage. 3. Print stylesheet for analysis.html: one section per page, no nav, sources kept. 4. Deep links: #section-id opens that Analysis section; ?product=<id> on Intelligence opens the drawer. Keep everything keyboard accessible.
```

---

# Frontend F8 to F13 (updated for Stockroom v2)

Use the same three blocks (Windows preface, Design preface, Closing block) around each.

## F8: States, accessibility and motion audit

```
Task F8: audit all five pages against DESIGN.md §12 and §9. For each page list every issue and fix it:
- loading, empty and error states (kit states) on every async card, each with Retry where it makes sense;
- nothing by colour alone; every badge and chip has a word;
- keyboard order follows the visual order; visible focus everywhere; skip link; drawer focus in and back; Esc closes; arrows move chart scanners;
- aria-current (nav page, route step), aria-sort, aria-pressed on segmented controls and chips, aria-live on headline counts, table counts and status, role=status on toasts;
- every chart and pictogram has role=img and an aria-label sentence; charts have Show as table;
- WCAG AA contrast measured in BOTH themes for text, badges, chart labels and the -t risk colours (report the ratios; if you change a token, report old and new values and update DESIGN.md §2);
- reduced motion: no tilt, magnetic, count-up, draw-in, thunk, truck, balance or conveyor motion; nothing moves for more than 5 s without a stop control;
- touch targets at least 24×24 px.
```

## F9: Browser verification

```
Task F9: serve dashboard/ in mock mode (venv\Scripts\python.exe -m http.server 5173 --directory dashboard) and use the browser. For EACH page in Day and Night shift: open from the nav, screenshot at 390, 1100 and 1440 px, check the console, keyboard-only run-through. Then: every slider at min, default and max on Home and Predict; both Predict modes including invalid input; full create → approve → receive → cancel → delete in BOTH Board and Table views; edit and reset a stock record; matrix cell filter on/off; drawer open/close by mouse and keyboard; chart scanner by mouse and arrow keys; Show as table on every chart; Analysis log refresh and auto-refresh; reduced motion emulated in DevTools (nothing moves); stop the server (or set a wrong apiBase) and confirm every page shows the error state with Retry. Also open design-kit.html in both themes. Report a pass/fail table with evidence (screenshot names), fix every failure without changing the design, and stop the server.
```

## F10: Size and security audit

```
Task F10:
1. Report the size of each HTML, CSS and JS file and the total excluding fonts and mock data, uncompressed and gzip. Budget: 300 KB uncompressed (CHANGE_REQUESTS.md, R0). Remove dead code if over.
2. Search all JS for innerHTML, outerHTML, insertAdjacentHTML, eval, new Function, document.write and inline event attributes; justify or remove each (icons.js must use createElementNS).
3. Confirm every API string reaches the DOM through textContent or the H()/S() helpers; the API key lives only in the key box (sessionStorage) and is sent only on write requests; nothing sensitive is logged; config.js holds no real key.
4. Network: only the API and Google Fonts. Measure slider-to-update time in ms on Home and Predict, and the time from page load to the first chart drawn on Analysis.
```

## F11: Switch to the live API

```
Task F11: set config.js apiBase to "" and open http://localhost:8000/ with uvicorn api.main:app running and MySQL loaded. Do not edit the API; mismatches the UI cannot fix go to CHANGE_REQUESTS.md and are reported to me.
Check and report each item with evidence:
1. The LED shows "Live"; every source stamp reads "Source · MySQL · <tables>" (none says "Sample data").
2. Home headline count = summary.n_high; bin classes = risk_level; product counts read 100 everywhere (Intelligence "Showing X of 100").
3. Predict chart = /api/forecast/{id}; prev_orders, prev_customers and prev_avg_price show real values, not n/a.
4. Explain: "Same time last year" shows numbers for most products (CR-003 stitching reaches the explain endpoint); contributions sum to output − base within 0.5 units.
5. Inventory: orders and stock edits persist through reloads; the full order flow works with the real key entered in the key box; 401 shown with a wrong key.
6. Analysis log shows your own requests; health row counts match the database.
7. Footer: Kaggle links hidden unless model-info returns real URLs.
8. Both themes, three widths, no console errors.
Finally run scripts\reset_demo.py and confirm test orders and stock edits are gone.
```

## F12: JavaScript guide for the viva

```
Task F12: create docs/JS_GUIDE.md from OUR code. For each concept: event listeners, fetch with async/await, JSON, try/catch and response.ok, DOM updates with textContent (H()/S() helpers), event delegation, debouncing, AbortController, URLSearchParams, CSS variables set from JavaScript, IntersectionObserver, requestAnimationFrame, pointer events, matchMedia (theme and reduced motion), localStorage/sessionStorage with try/catch, ResizeObserver, building SVG with createElementNS. For each write: a 3-sentence plain explanation, the file and function where it is used, a 10-line excerpt copied from the real code, and a viva question with a 2-sentence model answer.
Add two traces naming the function at every step: "Trace one click" (a shelf bin on Home → URL change → Predict page load → fetch → response handling → stamp thunk and DOM update) and "Trace one hover" (pointer over the Predict chart → pointermove → rAF → scanner position → price-tag text).
```

## F13: Weekly plan workflow, explain panel and no-login check

```
Task F13 (SRS FR-W-1 to FR-W-6, FR-U-20), using kit components only:
1. inventory.html "Weekly plan" card: Generate plan (POST /api/plans/generate) → the plan as a pick ticket (perforated edge, location code V3-01) with a ledger of order lines (product, quantity with mini cartons, action stamp), Approve (primary) and Cancel, Export CSV, and a plan-history timeline (date, status stamp, line count). After approval show the created orders as dockets on the Board with Receive buttons that update stock. 409 and 401 in plain words via toast and inline message.
2. predict.html "How this forecast was made" (collapsible card): the 12 history weeks used (columns), the top contributing features from getExplain as a mini waterfall, the p10–p90 range, the conveyor with this prediction's values, "Open in Analysis" linking to analysis.html#explain with the product preselected, a prediction-history ledger (getPredictionHistory), and "Show underlying transactions" for a chosen week (getTransactions, max 200 rows, no customer fields) in the drawer.
3. Confirm there is no login page, no sign-in form and no stored credentials; the site opens on index.html. The API key is never in config.js: it is entered in the key box (sessionStorage) and sent only on writes.
4. Every fetch sends header ngrok-skip-browser-warning: true. The Live/Mock LED from R1 reflects config.js (verify, don't rebuild).
Verify in the browser at both the local URL and the ngrok URL; screenshots in docs/screens/.
```
