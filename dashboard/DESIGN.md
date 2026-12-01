# Shelfwatch design system: "Stockroom" v2

This file and `dashboard/design-kit.html` together define how every Shelfwatch page looks and behaves. The kit is the **reference implementation**: when this file and the kit disagree, the kit wins for visuals and this file wins for rules. Port components from the kit; do not invent new styles. If a page needs something the kit does not have, add it to the kit first, then use it.

> **Numbers in the kit are sample values.** Never copy a number from the kit into a page. Every number on a page comes from the API (or a mock fixture in mock mode).

---

## 1. The idea

Shelfwatch is a tool for one person: the Retail Inventory and Replenishment Manager. It should feel like a well-run stockroom: labelled shelves, safety yellow, stencilled numbers, dockets and stamps. It is **not** a generic analytics dashboard.

Each card follows the same order: a few numbers you can scan, one plain sentence saying what they mean, the picture or chart, then a short guide to reading it, placed beside the chart rather than under it.

### Seven rules

1. **One story per card.** Every card that shows data opens with a headline sentence computed from that data ("Next week is forecast at 902 units, below the 12-week average of 1,205"). Never a generic sentence. A sentence is said once on a page: where a section band already says it, the card under it says something shorter. Cards that show no data (fixed text, forms, controls: H1-01, H2-01 to H2-04, P1-01, P3-01, V1-01, V5-01) need none.
2. **Colour has three jobs only:** risk (red, orange, green), feature groups (five fixed hues, only where features are discussed), and the accent (safety yellow = "this one", the served model, the thing to act on). Everything else is ink, steel and shape.
3. **Word plus shape for every class.** Risk has ▲ ◆ ●, ABC has solid, underlined and dashed tiles, XYZ has a line glyph, demand pattern has a bar glyph, lifecycle has an arrow. Nothing depends on colour alone.
4. **Use the width.** Pages run up to 1440 px on a 12-column grid. Charts take 8 columns and the reading guide takes 4. There are no thin columns of text in the middle of empty space.
5. **Numbers are for scanning.** Use stat strips, tabular figures, right-aligned numeric columns, bars inside cells, and a unit on every value.
6. **Motion explains a change.** It is small (at most 3 degrees of tilt, 4 px of pull), plays once, and stops completely under `prefers-reduced-motion`.
7. **Be honest about the data.** Every card that shows data has one source stamp, mock data is hatched, non-zero axes are labelled, small samples are tagged, ties are called ties, and anything that comes from a stored run rather than the served model is flagged.

### Avoid these (they make a site look AI-generated)

Purple or blue gradients, glass, glows, blurred drop shadows, emoji as icons, stock icon packs, 12–16 px rounded corners, every card the same size in a grid, centred everything, a page titled "Dashboard", donut and pie charts, needle gauges, 3D charts, legends that could be direct labels, more than two typefaces for text, lorem ipsum, "Insights" with a lightbulb, sparkles, confetti and decorative blobs.

---

## 2. Tokens

Light theme = **Day shift**, dark theme = **Night shift**. Set `data-theme` on `<html>` before the first paint (inline script in `<head>`, key `shelfwatch-theme` in `localStorage`, wrapped in try/catch; fall back to `prefers-color-scheme`).

| Token | Day shift | Night shift | Use |
|---|---|---|---|
| `--bg` | #E4E9ED | #0E1821 | page floor (with an 18 px dot grid at `--dot`) |
| `--pn` | #F6F8F9 | #152230 | panels, cards |
| `--pn2` | #ECF0F3 | #1A2938 | card label tape, table header, hover row |
| `--ink` | #16212B | #E8EEF3 | text, strong lines |
| `--pl` | #2B3C4B | #4A6074 | steel: structure (borders of tanks, rails), never data marks |
| `--solid` / `--on-solid` | #16212B / #F6F8F9 | #3B5A76 / #F2F6F9 | **selected and solid emphasis**: current nav tab, pressed segment or chip, ABC "A" tile, active index item, toast, fair badge, waterfall base bar |
| `--solid-edge` | #16212B | #7E9AB4 | 1 px edge on solid elements (keeps them visible on dark panels, 5.5:1) |
| `--bar` | #2B3C4B | #7E9AB4 | **data marks**: in-cell bars, "better" bars, waterfall raises, slider fill, funnel, sparklines, glyph bars |
| `--asphalt` | #2B3C4B | #08111A | the lead-time road (dark in both themes) |
| `--mark` | = `--ysoft` | transparent | highlighter fill; Night shift uses a 2 px yellow underline instead |
| `--mu` | #55636F | #93A4B3 | secondary text (AA on `--pn`) |
| `--ln` / `--ln2` | #BFC9D1 / #D8DFE5 | #2D3F50 / #213140 | rules / faint rules |
| `--bin` | #D3DAE0 | #1D2D3B | empty tracks, tank background |
| `--y` / `--on-y` | #FFC72C / #16212B | #FFCB3D / #16212B | safety yellow and the text on it |
| `--ysoft` | #FFF3CC | #2F3530 | selected row, served row (always with the 4 px yellow edge) |
| `--shadow` | #16212B | #3A4F63 | hard "pallet" shadow (never blurred) |
| `--dot` | rgba(22,33,43,.085) | rgba(232,238,243,.05) | background dot grid |
| `--hi` `--me` `--lo` | #D93A2F #E8791A #1F8F5F | #EF5A4D #F0892F #2FB37A | risk **fills** (bars, icons, badges' borders) |
| `--hi-t` `--me-t` `--lo-t` | #B42318 #9A4A08 #13704A | #F7867B #F5A759 #4CCB96 | risk **text** on panels (AA) |
| `--c-base` | #2F6DB5 | #4F8FDB | feature group: Core |
| `--c-g3` | #8A4FA0 | #B07ACB | Last year |
| `--c-g1` | #148F84 | #2BB0A3 | Order shape |
| `--c-g2` | #B23A6B | #D65C8E | Holidays and trading days |
| `--c-g4` | #6B7F2A | #94AD45 | Returns and customer mix |
| `--hatch` / `--grid` | #93A2AF / #C9D2DA | #5A7186 / #253646 | hatch strokes / chart gridlines |
| `--mx-c` / `--mx-on` | #2B3C4B / #FFF | #4F7FAE / #FFF | matrix cell tint (more products = deeper steel in both themes) / text on deep cells |

Other tokens: radius `--r: 2px` (never more), spacing `4 8 12 16 24 32 48 64`, easing `--ease: cubic-bezier(.2,.8,.2,1)` and `--ease-pop: cubic-bezier(.3,1.45,.55,1)`, durations `--t-fast 120ms`, `--t-mid 220ms`, `--t-slow 650ms`, page width `--page: 1440px`, gutter `clamp(16px, 3vw, 40px)`, header height `--hdr-h: 64px`.

**Measured contrast** (WCAG, on `--pn` / `--bg`): Day shift: ink 15.3 / 13.4, muted 5.8 / 5.1, high text 6.2 / 5.4, medium text 5.9 / 5.1, low text 5.7 / 5.0. Night shift: ink 13.8 / 15.3, muted 6.3 / 7.0, high text 6.6, medium text 8.1, low text 7.9; text on `--solid` 6.6; `--bar` and every group colour at least 4.4 against the panel. Ink on yellow 10.5. Labels on fills and tints (Day / Night): "Received" is `--pn` on `--lo-t` (see 6.4); text on a deep matrix cell is `--mx-on` at full opacity, at least 4.7 / 5.6; a marked week in the stockout calendar is `--pn` on `--hi-t`; text on a what-if bar segment is `--pn` on the risk text colour; text on an empty matrix cell (BZ, CX, CZ: `--mu` at full opacity) 5.80 / 6.29 on the panel and 4.59 / 5.20 on the hatch stripes. All pass AA for body text; re-measure any token or label you change. **Measured on the pages (Task R11)**, lowest ratio of any small text, Day / Night: Home 4.99 / 6.29, Predict 4.70 / 5.90, Product intelligence 4.76 / 5.47, Inventory manager 5.03 / 5.78, Analysis 4.99 / 4.90. The outlined section numbers are decoration (`aria-hidden`) and are not counted. **Measured by `a11y_smoke` (Task F8, round 1)**, lowest ratio of any small text the walk finds, Day / Night: Home 4.59 / 5.20, Predict 4.59 / 5.20, Product intelligence 4.59 / 5.20, Inventory manager 4.59 / 5.20, Analysis 4.59 / 4.90. No token changed. **Risk edges**: the Day medium fill is 2.75:1 on a panel and 2.07:1 on an empty bin, so bin fills, bin icons and the gauge fill have a 2 px edge in the `-t` colour. **Focus ring** (see section 9): Day shift ink line 15.32 on the panel and 13.35 on the page, 10.46 against yellow (the yellow outline alone is 1.46 / 1.28); Night shift yellow 10.64 / 11.83.

`css/tokens.css` also holds the three font stacks (`--f-display`, `--f-body`, `--f-mono`) and the spacing steps `--s1` to `--s8`. No page rule uses a colour that is not a token, except the text and edges on yellow (`#16212B`), the hazard stripe (`#141414`) and white paper in print.

**Added over the first design system** (recorded in CR-005): `--pn2 --ln2 --ysoft --shadow --dot`, text variants of the risk colours (the old orange failed AA as text), group colours, hatch and grid colours. The rule "no shadows" becomes "no blurred shadows; hard offset shadows only on things you can press."

---

## 3. Type

| Role | Font | Size and weight |
|---|---|---|
| Page title | Big Shoulders Display | clamp(40px, 5vw, 72px), 800, `max-width: 30ch`, balanced wrapping |
| Section title | Big Shoulders Display | 38px, 800, with an outlined section number (64px, `-webkit-text-stroke`) |
| Card title | Big Shoulders Display | 23px, 800 |
| Big numbers (stats, forecasts) | Big Shoulders Display | 48px, 800, tabular |
| Headline sentence | Public Sans | 19px, 700 |
| Body | Public Sans | 16px / 1.55 |
| Table numbers | Public Sans | 14.5px, `font-variant-numeric: tabular-nums` |
| Codes, axis labels, location codes, micro labels | system mono `ui-monospace, 'Cascadia Mono', Consolas, monospace` | 11–13.5px; micro labels uppercase with 0.09em tracking |

Rules: sentence case everywhere. **Every number a page prints goes through `Shelf.formatNumber`** (`js/common.js`; `Shelf.ui.num` and the count-up are the same function): `en-GB` thousands separators, the real minus (−) and never "−0". Input fields and the CSV export keep plain values. Every value carries its unit ("units", "%", "pts", "weeks"), in the cell or in the column header. Percentages have one decimal place. A WAPE difference has two decimals and says its direction in words, with no sign: "1.19 pts better", "0.12 pts worse", "0.00 pts". No mono font is downloaded: the system mono is enough.

---

## 4. Layout

- **Page**: `max-width: 1440px`, gutter as above, a 12-column grid with 24 px gaps.
- **Page head**: one column at every width, 44 px between its two parts. First the overline (yellow location tag "Step 4 of 7" plus a micro label), the H1 and a lead paragraph (at most 38em wide, so lines stay readable). Below them, the **routine route map** (see 8.10) as a full-width strip.
- **H1 size**: *superseded; section 3 now holds the page-title size and width.* Why 30ch: it is the narrowest measure at which Home's live sentence fits in 2 lines at 1440 px (4 at 390 px) for every wording, up to "100 of 100 products".
- **Common splits**: `8 + 4` (chart + reading guide), `6 + 6` (two related pictures), `4 + 4 + 4` (states, small multiples), full width (tables, long charts).
- **Analysis**: a sticky "aisle index" on the left (230 px) and the content on the right.
- **One pair that stays side by side**: Interval coverage and Over/under-forecast (A4-05, A4-06) are two equal-height columns from 900 px up; the coverage bar grows to fill its card.
- **Breakpoints**:
  - At 1240 px and below, the nav gets tighter: 13 px text, 16 px icons and smaller gaps.
  - At 1100 px and below, every split stacks and the aisle index becomes a horizontal scroller.
  - At 1099 px and below, the nav becomes its own scrolling row under the brand. The page itself still never scrolls sideways.
  - At 760 px and below, nav tabs go back to 14 px text, section numbers sit above their titles, ledger rows become stock cards, and bar rows put the bar on its own line.
  - At 420 px and below, the brand drops to 26 px and the header gaps, lamp and theme button tighten, so brand, lamp and button share one row (checked at 360 and 390 px).
- **No horizontal page scroll** at 390, 1100 or 1440 px. Every grid child gets `min-width: 0`.

---

## 5. Shell (every page)

| Part | Spec |
|---|---|
| Header | Sticky, with a 2 px ink bottom rule. It shrinks from 64 to 50 px above 40 px of scroll and grows back below 20 px; the gap between the two is wider than the 14 px the header loses, so it cannot flicker. At 1099 px and below it has two rows, with the nav on the second; the lamp and theme button then also come before the nav in the page, so Tab follows what is seen. A 2 px yellow **scroll-progress line** runs along the bottom edge. |
| Brand | The shelf logo (two uprights, two yellow boards) and "Shelfwatch". |
| Nav | Five tabs with icon and label. A yellow 5 px tab on the left **pulls out to fill the tab on hover** (width transition). The current page is ink-filled and has `aria-current="page"`. The focus ring is drawn **inside** the tab, because the scrolling row clips anything drawn outside it. In Night shift the current tab's ring runs into its yellow left tab, which closes that side. Sizes per width: section 4. |
| Data LED | "Mock data" (amber square, steady; "Mock" on phones) or "Live" (green circle, two pulses, then steady), from `config.js apiBase`. A tooltip names the source. A third state, a red diamond (`.led.down`, `--hi`, steady), means not reachable; the footer health LED uses it. Word and shape say the state, so colour is never the only signal. |
| Theme switch | Button "Day shift" (sun) / "Night shift" (moon): the word is the theme in use and is the button's whole name (WCAG 2.5.3). It has no `aria-pressed`, because the name changes; its `title` says what a press does ("Switch to Night shift"). Stored in `localStorage` with try/catch. |
| Page head | One column: tag row, H1 and lead, then the route strip (section 4). |
| Route strip | Full content width. Seven 28 px stations spread evenly (`display: flex; justify-content: space-between`), with the dashed line running behind them from the first station to the last. Labels are centred under their station, except the first (left-aligned) and the last (right-aligned), so the strip meets both page edges; label width `clamp(80px, 10.5vw, 150px)`. "You are here" sits above the current station, aligned the same way, and never wraps. A station that is also on this page has an ink border and a 5 px yellow bottom edge. At 760 px and below only the current station keeps its label, 150 px wide: left-aligned at the first station, right-aligned at the last, centred at the others. |
| Disclaimer | Hazard-tape strip with a bold lead-in and the text from `/api/disclaimer` (static fallback). It always shows, with an optional "Why?" disclosure. |
| Footer | A "packing slip": perforated top edge and four columns (About, Pages, Model and data, System). The System column has an API health LED and the build stamp ("Model ensemble · data to 28 Nov 2011 · forecast week 5 Dec 2011", from `/api/model-info`). Kaggle links appear **only** when `/api/model-info` returns real URLs. |
| Skip link | "Skip to content", visible on focus. |
| Icons | One sprite (`js/icons.js` injects `<svg><symbol>` once per page). 24 px grid, 2 px stroke, square caps, miter joins, `currentColor`. The icon set is listed in the kit. |

**Location codes**: every card has a small mono tag. The format is `<page letter><section>-<card>`: H = Home, P = Predict, I = Intelligence, V = Inventory, A = Analysis (for example "A2-03"). A code is used for one card on a page; a card that replaces another in the same place (the two Predict result modes, the empty and filled A7-01) keeps its code. It ties the stockroom idea together and lets you point to a card in the viva ("look at card P1-02").

| Page | Codes |
|---|---|
| Home | H1-01 What if, H1-02 What to order, H1-03 The shelf; H2-01 How it works, H2-02 Who this is for, H2-03 Where it is used, H2-04 Live API and Kaggle |
| Predict | P1-01 Forecast and order, P1-02 result; P2-01 weekly chart, P2-02 Stock against the rule, P2-03 delivery; P3-01 What if?, P3-02 Now vs What-if |
| Product intelligence | I1-01, I1-02, I2-01 |
| Inventory manager | V1-01 API key, V2-01 Stock ledger, V3-01 Weekly plan, V4-01 Purchase orders, V5-01 Create order |
| Analysis | A1-01 to A8-02, the first digit is the section |

Pages declare an empty icon (`<link rel="icon" href="data:,">`), so the browser asks for no file.

---

**Footer buttons** (Task R12): "Presenter" and "Keyboard shortcuts", under the four columns.
- **Presenter mode** (the pressed button is yellow and reads "(on)") makes everything 15% larger for a projector: `data-size="large"` on `<html>`, remembered in localStorage (`shelfwatch-size`) and applied by the inline `<head>` script before the first paint. It is CSS `zoom: 1.15`, so type, spacing, borders, icons and chart text grow together.
- Every large-size rule sits inside `@supports (zoom:1.15)` and `@media screen`. A browser without zoom gets the normal size and no button; print never uses it.
- Media queries do not see the zoom, so `base.css` and `pages.css` repeat the narrow layouts at wider screens (header and nav, Home, Predict, the two wide ledgers).
- Maths that mixes pointer or `getBoundingClientRect` values with CSS lengths divides by `Shelf.zoomOf(node)`.
- **Single-key shortcuts switch** (Task R12b, WCAG 2.1.4): in the shortcuts dialog, a button with `role="switch"`, the label "Single-key shortcuts" and the word On or Off; on is yellow. On by default; "off" is remembered in localStorage (`shelfwatch-shortcuts`, in try/catch). Off: `/`, `?` and `t` do nothing, and their hints go (the `/` badge in search boxes, by `data-keys="off"` on `<html>`, and `aria-keyshortcuts`). The footer button still opens the dialog, and its key list stays. Esc, Tab, the arrow keys and Ctrl or Cmd shortcuts do not change.

## 6. Components (kit section in brackets)

### 6.1 Card [04]
`card` → `card-tape` (location code, title, optional actions on the right) → `card-body` (headline sentence, content) → `card-foot` (**source stamp** on the left, secondary actions on the right).
- **Source stamp**: live mode shows "Source · " and where the figures come from, with a database icon: MySQL and its tables (Inventory), the file or source the API names (Product intelligence, Analysis), the endpoint that worked the figures out (Home and Predict, for example "POST /api/risk"), or "Your input". Mock mode shows "Sample data · mock mode" on a hatched background. One stamp per card that shows data, always in the footer; a card with no data has none, because the stamp would be false.

### 6.2 Stat strip [04]
A row of tiles joined by 1 px rules. Each tile has a micro label (with an icon if useful), a big number that **counts up** once when revealed, a small unit, and a note line with an optional **delta chip** (▲/▼ plus value; `good` uses the low-risk text colour, `bad` the high-risk text colour, `flat` uses muted). The first or most important tile gets the yellow inset edge (`accent`). Tiles tilt toward the pointer.

### 6.3 Controls [02]
- **Buttons**: primary (yellow, ink border), secondary (panel), small, ghost. Pressables have the hard shadow: they lift 1 px on hover and sink to 0 when pressed. Primary buttons are **magnetic** (move up to 4 px toward the pointer). Disabled buttons drop the shadow and get a `title` with the reason.
- **Segmented control**: for exclusive choices (Validation / Test, view modes, ablation run), using `aria-pressed`.
- **Inputs**: 2 px ink border; focus shows the ring of section 9, and in Night shift also a yellow 3 px offset shadow. Search has an icon and a `/` shortcut hint (hidden while single-key shortcuts are off). Errors sit under the field with an alert icon and `aria-invalid` + `aria-describedby`.
- **Sliders**: icon, label, a value **readout** in a stencil box, a thick track filled up to the value (`--p`), a yellow tab thumb, and real tick labels underneath.
- **Filter chips**: glyph + word + count, toggled with `aria-pressed`. Pressed chips are ink with the count in yellow.
- **Stepper**: − and + beside a number field. Whole units, one at a time, never below the minimum; from a decimal the first press goes to the next whole number. Typing is checked by the page, as for any field.

**Filtering and profile parts** [05]
- **Active-filter pills**: one per active filter value, each a button with ✕. After removal the focus goes to the next pill, else the search box.
- **Glyph strip**: word with its glyph, a bar scaled to the total, and "k of N". Display only; lists only the classes in the data.
- **Class tiles**: a label, the class glyph and one line of meaning. A value without a known meaning gets none.
- **Sparkline**: starts at zero, leaves a gap for a missing week, has the range in words under it, and is left out when there is no history.

### 6.4 Vocabulary of labels [03]
| Thing | Look |
|---|---|
| Risk | `risk r-hi/r-me/r-lo`: shape (▲ ◆ ●) + word, tinted background, text uses the `-t` colour |
| Action | **Stamp**: double border, condensed caps, tilted −2.5°. Order now (red), Order soon (orange), Review to stop (grey, dashed), Hold (green). A "thunk" animation plays when a fresh result arrives. Tables use the flat `stamp sm`. |
| ABC | 26 px tile: A solid ink, B outlined with a steel underline, C dashed |
| XYZ | Line glyph + letter: X flat, Y wave, Z zigzag |
| Demand pattern | 4-bar glyph + word: smooth, erratic, intermittent, lumpy (only the classes the data has) |
| Lifecycle | Glyph + word: new (a box and a rise), growing, mature, declining (arrows), inactive (a dashed line) |
| Feature group | Colour square + short name: Core, Last year, Order shape, Holidays, Returns. The full meaning goes in the tooltip. |
| Order status | Pending (dashed, clock), Approved (ink, check), Received (`--lo-t` fill with `--pn` text, carton: 5.7:1 Day, over 7:1 Night), Cancelled (struck through, muted) |
| Request status | Mono chip: 2xx green, 4xx orange, 5xx red |
| Meaningful gain | ✓ yes / ≈ no real change / ✗ worse / reference |
| Markers | Yellow flag "Served", amber outline "Not in served set", code with a **decorative barcode** generated from the stock code (`aria-hidden`) |

### 6.5 Reading aids [04]
- **Callout**: one bold sentence, then a "Details" disclosure. Three kinds: *insight* (yellow flag badge), *caution* (hazard-tape edge, used only for "this is not what you think"), *fair* (ink scale badge, used for honesty notes). A callout is never more than two lines before "Details".
- **Reading guide**: replaces every grey "how to read this" paragraph. It sits in the 4-column side slot and has three numbered steps: *What it shows*, *How to read it*, *Watch out*, each in at most 20 words. Under them is a **Method details** spec sheet (`<details>` with a key/value list: model, features, measure, source file). Long methodology text goes in the spec sheet, never in the body.

### 6.6 Ledger table [05]
- Grouped column headers with a thin rule line (for example Product | Class | Behaviour | Value), and a 1 px vertical rule where each group starts (`gs`) in the header and the body.
- Sticky header under the page header (2 px ink bottom); a table wider than its box scrolls inside the box and the header sticks there. Mono uppercase header labels, sort buttons inside `th` with `aria-sort`, and a triangle that flips.
- Each column type looks different: **codes** in mono with a barcode, **names** in semibold and allowed to wrap, **classes** as glyph chips, **numbers** right-aligned and tabular, **shares and rates** as an in-cell bar plus value (bar max = the column max, or a fixed sensible max stated in the header tooltip). One "hot" value (above a threshold) gets a striped yellow bar.
- Ledger rhythm: faint row rules, with a stronger rule every 5th row.
- **Display rule, product ledger**: on Product intelligence a **return rate of 5% or more** is the "hot" value (yellow bar). It is a display rule only, to draw the eye: it changes no class, risk or action, no document or API defines it as a limit, and the number shown is the API's. The column tooltip states it.
- **Row scanner**: a 4 px yellow bar slides down the left edge on hover or focus. The selected row is `--ysoft`. Rows are focusable (`tabindex=0`); Enter or Space opens the detail.
- Density toggle (Comfortable / Compact), remembered in `localStorage`.
- A count line above the table ("Showing 30 of 100 products, sorted by revenue share") with `aria-live="polite"`.
- Below 760 px: rows become **stock cards** (two-column grid, labels from `data-label`). The header row is hidden there, so a "Sort by" select with a direction button sits above the cards, on the same sort as the headers.
- Actions in a row use a small link with an arrow that slides 3 px on hover ("Forecast →"), not a full button.

- **Detail row**: one full-width row may be open under a ledger row (the inline stock editor). It stays under its row through sorting and updates; below 760 px it is a card of its own.
- **Cover bar**: weeks of cover on a fixed scale of 0 to 8 weeks with the lead time as a mark. Below the lead time it is hatched red and says "below"; the caller passes the API's answer, the component compares nothing. In the stock ledger it takes the spare width: at least 120 px of track above 1240 px, at least 96 px from 761 to 1240 px, the full card on a phone.
- **Order docket and board**: a docket is one order as a card (code, status, name, quantity, number, note, updated, buttons), with room for one short sentence above the buttons. The board sets dockets in columns; a column may be folded under its title and count. At 760 px and below the columns stack.
- **Pick ticket** (`Shelf.ui.ticket`): one plan as a ticket with a perforated top edge: a title (heading level 3), a plan status stamp, the lines as a ledger, and a button row under a dashed rule.
- **Plan status stamp** (`Shelf.ui.planStatus`): Draft (dashed, clock), Approved (ink, check), Cancelled (struck through, muted), in the order status look.
- **Timeline** (`Shelf.ui.timeline`): a ruled list in the order given, each entry with a date, a status stamp and one line of facts (the line count). Nothing moves.
- **Mini cartons** (`Shelf.pict.miniCartons`): up to five small cartons and "+N" beside a quantity (Home pick list, plan ticket). On Home each row picks its own scale (100 units per carton from 300 units, else 10). The plan ticket uses one scale for all its lines, chosen from the largest line, and prints it under the lines ("1 carton = N units"), so a smaller quantity never shows more cartons than a larger one (fix after F13a). Decoration only (`aria-hidden`); the number is the answer.

### 6.7 Drawer, dialog, toast, states [05, 08]
- **Dialog** (`Shelf.ui.dialog`): 480 px at most, in the middle, 2 px ink edge and a hard shadow, above the drawer. The page and any drawer are inert behind it, Tab stays inside, Esc (only the dialog), the scrim and Close shut it, and focus goes back. Used for the keyboard shortcuts.
- **Drawer**: right side, 460 px, 2 px ink left edge plus a hard shadow, scrim behind. It has focus on open, keeps Tab inside, closes with Esc and the scrim, and returns focus to what opened it. Used for product profiles and order details.
- **Toast** ("docket"): bottom right, ink background, a status-coloured left edge, a yellow hard shadow, `role="status"`, gone after 3.2 s. Used after every write. Where the page already announces the same words in its own status line, the toast is quiet (`aria-hidden`), so it is read once.
- **States** (`Shelf.ui.state`, used by every page): loading (three "shelf board" skeleton bars that breathe), empty (empty carton icon, "Nothing on this shelf", one action), error (unplugged icon, the plain-language message from `api.js`, Retry). Every async card uses them. The skeleton breathes three times (under 5 s). Retry moves the focus to the box that held the state, so it is not lost. Card, drawer and dialog titles are headings of level 2 (3 on Analysis, under the section's h2). A part that loads on its own has its own states: Home's stat strip, pick list and shelf on first load, the history chart on Predict, the week list and replay list on Analysis. Once Home has figures, a failed refresh keeps them and shows one error with Retry above them; a log refresh likewise keeps its rows.

---

## 7. Charts [06]

**Conventions**
- The headline sentence sits above every chart and is computed from the data.
- Gridlines are dashed and faint (`--grid`), with a 1.5 px ink baseline. Axis labels are mono 11 px. Ticks come from the shared `niceTicks`.
- **Direct labels** sit on the data; a legend is used only when direct labels would collide.
- **One highlighted story**: the served model or the selected product in ink/yellow, the comparison (best baseline) in steel, everything else grey.
- Ranges and uncertainty are **hatched** (SVG `<pattern>`), never gradients. "Lowers" or "worse" uses hatching plus direction, so colour is never the only signal.
- When an axis does not start at zero, a note says so under the chart ("Axis starts at 880 units, not zero").
- **Scanner readout**: a dashed vertical rule follows the pointer and snaps to the nearest point. A yellow **price-tag** tooltip (notched, with a punched hole) shows the value. Left/right arrow keys move it when the chart has focus, and the readout is then said in a polite live region outside the chart.
- **Narrow charts**: below 520 px of chart width, row charts put the label above its row; the diverging rows stack below 660 px of their own width.
- **Draw-in**, once on reveal: lines stroke in (1.1 s), bars grow with a 35 ms stagger capped at 600 ms total, labels fade in last. Under reduced motion, everything appears at once.
- **Day shift edges**: yellow alone is about 1.5:1 on a panel, so the forecast band, the interval range and the selected matrix cell also have an ink edge (the cell: one even ink outline on all four sides, with a panel-colour line inside it and no offset shadow); the reorder-point legend mark has one in both themes.
- **Size**: render in CSS pixels at the container width (ResizeObserver, debounced), so text stays 11–12 px. Never scale a fixed viewBox up or down by more than 15%.
- **Accessibility**: `role="img"` plus an `aria-label` summary sentence, and a "Show as table" toggle that swaps the chart for a ledger table of the same data. This covers every chart of section 7 that plots a series (the stockout calendar shares the replay's table). The table lists what is plotted: tuning shows every trial. The pictograms of section 8 carry the `aria-label` only.
- **Edges**: an axis label at either end of a chart is moved inwards, so it is never cut.
- Theme: all colours come from CSS variables in `style` or `class`, so switching theme needs no redraw.

**Which chart for which question**
| Question | Chart |
|---|---|
| How did units move over time, and what is next? | Line + hatched area, forecast **pin** + hatched p10–p90 band in a shaded "Next week" column |
| Which feature matters most? | Horizontal bars, group colour with the group's short name under each label and a swatch on its chip; rows for features that are not served (old stored data only) hatched and tagged |
| Did adding a group help? | **Diverging bars** around 0: "better →" to the right in steel, "← worse" to the left hatched red, each labelled in words ("1.19 pts better"). The longest bar leaves 118 px of its half for the label. A change under 0.10 pts is badged "No real change". WAPE in mono, gain badge, served row flagged |
| Which model is best? | **Lollipop scoreboard** (sorted, served a yellow circle, best baseline a steel square, others small grey dots) with a **tie bracket** when the gap is under 0.5 pts |
| How was this forecast built? | **Waterfall** with dashed connectors: base and output bars ink and yellow, raises solid steel, lowers hatched |
| How did trials spread? | Strip / beeswarm per candidate, best trial flagged |
| Error per week / segment | Column chart or small multiples on a shared scale, with bias as small diverging bars underneath |
| Coverage against target | Bullet bar: target line at 80%, actual marker, "within target" or "below target" |
| Stock replay | On-hand line, orders as diamonds (deliveries as truck ticks), unmet demand as hatched red columns, stockout weeks as a calendar strip of squares |

No pie, donut, radar, 3D or needle gauge.

---

## 8. Pictograms [07]

Each pictogram answers one question in one glance. All are built from data with SVG or HTML, carry `role="img"` and an `aria-label` sentence, and never invent numbers.

| # | Pictogram | Question it answers | Inputs | Where |
|---|---|---|---|---|
| 8.1 | **Cartons (isotype)** | How much is that? | forecast units; 1 carton = a round unit (100 if forecast ≥ 300, else 10). A part carton is a yellow share over an empty outlined box. The fill is the carton's own outline cut vertically, so its edge ends on the outline and has the same colour and 1.6 weight as the other edges in both themes; no separate cut line. The filled width is in proportion to the real fraction, clamped 10–90% so both parts always show, and the edge's stroke lies on the larger side so it never covers the smaller part (the number and `aria-label` are exact) | Predict result, Home pick list (small) |
| 8.2 | **Chance grid** (20 squares) | How likely is a stockout? | `stockout_probability` rounded to the nearest 1/20; sentence "About k in 20 weeks like this one would run out" | Predict result |
| 8.3 | **Bin gauge** | Where is stock against the rule? | on_hand, forecast_lead_time, reorder_point and the **risk class from the API**, which alone decides the fill (the component never works it out); direct labels; the stamp next to it | Predict, Inventory drawer |
| 8.4 | **Lead-time road** | Will it last until the delivery? | days of cover vs lead time in days; green stock bar, hatched red gap, a truck that drives to the delivery day | Predict |
| 8.5 | **ABC × XYZ matrix** | Which policy group is this product in? | counts per cell; cell tint by count (a tint over 52% is drawn at 70% or more with light text, because between them no text colour reaches 4.5:1); generic policy hint per cell labelled "common practice"; click = filter | Intelligence |
| 8.6 | **Balance scale** | Does the model over- or under-forecast? | over and under units (solid and hatched steel, not risk colours); the heavier side goes down (max 10°); the sentence "Under-forecasting leads to stockouts." | Analysis 4 |
| 8.7 | **Cleaning funnel** | How much data survived each step? | rows per step; square-root widths so the last step stays visible (say so); the cut per step in red; the `aria-label` names every step | Analysis 1 |
| 8.8 | **Conveyor** | How is an output made? | the four stations with the real values from the last prediction; the parcel rides **twice**, then stops; Replay and Stop buttons | Analysis 7, Predict "How this forecast was made" |
| 8.9 | **Barcode** | (identity) | stock code; decorative only | Every code cell |
| 8.10 | **Routine route map** | Where am I in the weekly routine? | 7 stations: 1 See what needs attention (Home), 2 Understand one product (Predict), 3 Decide the order (Predict), 4 Act (Inventory), 5 Test assumptions (Predict what-if), 6 Set policy (Intelligence), 7 Trust the numbers (Analysis). The current station is yellow with a "You are here" label; stations link to their page. Predict marks 2, 3 and 5 | Every page head |
| 8.11 | **Shelf wall** | What needs attention? | one bin per product, shelf boards every row, tilt on hover, a label-card tooltip | Home |

---

## 9. Motion and interaction

| Interaction | Spec | Where |
|---|---|---|
| Hover lift / press sink | translate −1 px / +3 px, shadow 4 px → 0, 120 ms | all pressables |
| Magnetic | up to 4 px x, 3 px y toward the pointer, 220 ms return | primary buttons only |
| Tilt | up to 3° per axis, `perspective(800px)`, rAF-throttled, fine pointer only | stat tiles, matrix cells, shelf bins |
| Nav pull | yellow tab fills the tab, 220 ms | nav |
| Route hop | station lifts 3 px on hover | route map |
| Row scanner | yellow bar scales in from the top, 220 ms | ledger rows, diverging rows |
| Reveal | card gets `.in` once at 12% visibility | all cards |
| Count-up | 900 ms ease-out, once. The HTML holds the **final value** from the start; it animates from 0 only once revealed. `data-test` hooks (and screen readers) read the final value, never the moving one | stat numbers, big forecasts |
| Chart draw | line 1.1 s; bars stagger 35 ms (cap 600 ms); labels fade last | charts |
| Stamp thunk | scale 1.5 → 1 with a small rotation, 450 ms, once per new result | Predict, Inventory |
| Carton drop | each carton drops in, 55 ms stagger | isotype |
| Truck drive, balance tilt | once on reveal | road, scale |
| Conveyor | 2 loops then stop; Stop ends it early, Replay starts it again | conveyor |
| Toast | slides up with a small overshoot | writes |
| Cross-highlight | hovering or pressing a legend chip or matrix cell dims everything else to 32% (Home: 28%); a dimmed item is at full opacity under the pointer or with the focus | importance, matrix, Home legend |

**Keyboard**: `/` focuses search, `?` opens or closes the shortcuts dialog, `t` switches Day and Night shift, Esc closes the dialog or the drawer, arrows move the chart scanner and the forecast mode tabs, Enter or Space opens a row, and Tab order follows the visual order. `?` and `t` do nothing while focus is in an input, textarea, select or editable text, or with Ctrl, Alt or Cmd held. `/`, `?` and `t` can be turned off with the switch in the dialog (section 5).

**Focus ring**: a 3 px yellow outline in both themes. Day shift adds a 2 px **ink line inside it**:

| Where | Day shift, from the element outwards | Night shift |
|---|---|---|
| Most elements | 1 px panel gap, 2 px ink, 3 px yellow (`outline-offset: 3px`); the gap keeps the ink apart from the hard shadows of pressables | yellow outline |
| Inside a clipping or joined box (nav tabs, aisle index, segmented controls, steppers, pick-group summary, drawer panel) | drawn inwards: yellow at the edge, ink line 3 px in | yellow outline |
| Table rows (ledger, pick list) | yellow at the edge, ink lines drawn by the cells; a row shown as a card draws one inset ink band | yellow at the edge |

**Reduced motion**: all transitions, animations and their delays are effectively zero. Counts show their final value and charts appear drawn. Tilt and magnetic do nothing. The conveyor stays still at station 1.

**Performance**: animate only `transform`, `opacity` and `stroke-dashoffset`. Pointer handlers update CSS variables inside `requestAnimationFrame`. Use one `IntersectionObserver` per page. No animation library.

---

## 10. Page blueprints

Sketches use 12 columns. **Bold** = a pictogram from §8.

### Home (`index.html`): step 1, see what needs attention
```
[ page head: "N of M products run out before the next delivery" (count-up) | route map ]
[ stat strip: High ▲ | Medium ◆ | Low ● | Revenue at risk £ | Next delivery in L weeks ]
[ control panel (3 sliders + Reset), 4 cols ] [ PICK LIST, 8 cols                         ]
                                              [  ORDER NOW (n)  perforated docket rows:  ]
                                              [  code+barcode · name · qty (mini cartons)]
                                              [  · days to reorder chip · £ at risk bar  ]
                                              [  ORDER SOON (n) · REVIEW TO STOP · HOLD ▸]
[ SHELF WALL, 12 cols: bins on shelf boards; legend chips filter by risk; sort Units | Risk ]
[ How it works: 4 stations (sales → features → model → risk rule), Conveyor style, static ]
[ Who it is for (persona docket) 6 | Where it is used 6 ]
```
The pick list replaces the plain action list. Group headers are stamps with counts, and HOLD is collapsed. Sliders update the wall and the list live (debounced) with an `aria-live` summary. The pick list's headline counts the products per action; the shelf's counts the bins at high and medium risk. The delivery slider starts at 1 week, the default of `POST /api/risk`.

### Predict (`predict.html`): steps 2, 3 and 5
```
[ page head | route map (2, 3, 5 marked) ]
[ ORDER TICKET form, 4 cols: tabs Choose product | Enter your own sales ] [ RESULT, 8 cols          ]
[  product select (code + barcode), overrides as compact steppers       ] [ stat: forecast (count-up) + CARTONS ]
[  Predict (primary, magnetic)                                          ] [ STAMP action + risk badge ]
[  custom mode: 8–12 week inputs, each with a live mini bar above it    ] [ headline sentence          ]
[ forecast chart (line + band + pin + scanner), 8 ] [ BIN GAUGE + CHANCE GRID, 4 ]
[ LEAD-TIME ROAD, 12 ]
[ what-if simulator: sliders 4 | Now vs What-if stacked bars + "LOW → HIGH" transition chips 8 ]
[ "How this forecast was made" (F13b), product mode, closed at first: 12 history weeks | prior year | waterfall mini | p10–p90 | CONVEYOR | history ledger; transactions in the drawer ]
```

Built: Task R11 and, for the "How this forecast was made" card, Task F13b (card P2-04, SRS FR-U-24 and FR-U-25). The card asks `/api/explain` and `/api/predictions/history` only when opened. If the base value plus the contributions does not reach the explained forecast, no chart and no total are shown: the API's `caption` and the values as sent. The drawer reads six invoice fields, at most 200 rows, and in mock mode says the lines are samples. The forecast form starts at a lead time of 1 week (`POST /api/predict`); the what-if sliders start at 2 weeks, the default of `POST /api/simulate` (CR-008). The caption states those defaults and, on a second line, "Home and the forecast form start at 1 week."

### Product intelligence (`intelligence.html`): step 6, set policy
```
[ page head | route map ]
[ ABC × XYZ MATRIX (hero, click to filter), 7 ] [ demand pattern + lifecycle glyph strips, 5  ]
[   (same height as the card beside it; the   ] [ Filter, in the same card: search (/), glyph  ]
[    cells grow to fill)                      ] [ chips with counts, pills (✕), Clear         ]
[ LEDGER: Product | Class | Behaviour | Value groups; barcode codes; glyph chips;   ]
[ in-cell bars for return rate, export share, revenue share; Forecast →; drawer     ]
[ drawer: profile sentence, sparkline, class explained, bought-together with lift bars ]
```
Every element filters the same table: matrix cell, chips, search. The count line and the matrix highlight follow the filters.

### Inventory manager (`inventory.html`): step 4, act
```
[ page head | route map ]
[ stat strip: products below reorder point | open orders | units on order | last write ]
[ API key box (session only) — compact, in a card with a lock icon ]
[ STOCK ledger: search (/) · risk chips                                                      ]
[ product · forecast · on hand · cover bar (weeks of cover vs lead time) · risk · stamp · source · Edit ]
[  inline editor row with steppers; mini BIN GAUGE preview while editing ]
[ WEEKLY PLAN: Generate | pick ticket: lines ledger, Approve, Cancel, Export CSV | history timeline ]
[ ORDERS: view toggle Board | Table ]
[  Board: Pending → Approved → Received columns of order dockets (Cancelled collapsed); ]
[  actions on each docket; the card moves with a short slide after a successful write   ]
[  Table: the existing ledger with the same buttons (CSV export, keyboard)             ]
[ Create order docket: product select, qty stepper with mini CARTONS preview, note ]
```
The same handlers and `data-test` hooks serve Board and Table, and only the view shown is in the page. **Board is the first view**; the choice is remembered in `localStorage`. The Table is the accessible alternative: the Board's `aria-describedby` text points to it.

Rules of this page (Task R8):
- **Stats** come from the API's answers: *below reorder point* counts the products whose `risk_level` is High or Medium; *open orders* are Pending and Approved; *units on order* adds up the items' `on_order`; *last change* is the newest `updated_at` of a stock record or order, shown without a time zone change, and after a write in this tab the time of that write (a delete leaves no record).
- **Cover** is `days_of_cover / 7` against the product's saved lead time, else the lead time `/api/risk` used. It is red when the API says High, which is the same condition (SRS 6.2).
- **Preview gauge** in the editor: the typed stock; the API's risk colour only while every figure equals the saved one; the forecast and reorder lines only for the saved lead time and service level. The page works out no risk.
- **Board dockets** show only the allowed actions; the Table shows all four, each disabled one with its reason.
- **Search and risk chips** choose which stock rows are drawn, by code or description and by the API's risk class. The headline and the stats still cover every product, and the row being edited always stays, with its form.
- **Weekly plan** (Task F13a): the ticket shows the newest plan, the timeline every plan, newest first. A Draft line shows the action from today's risk check ("Action now", because a plan line carries none); an Approved or Cancelled plan shows each line's status. Approve and Cancel are for a Draft only; the CSV is built in the page (`product_id, description, quantity, status`) with the same formula defusing as the orders export.
- **After a plan is approved** its orders start Approved and are on the Board (shown even if the Table was chosen; the saved choice stays), with the focus on Receive of the top new docket. A docket's buttons depend only on the order's status: Pending offers Approve, Approved offers Receive.
- **401 and 409** show in the alert line, which announces them, and as a quiet toast.

### Analysis (`analysis.html`): step 7, trust the numbers
Layout: aisle index (sticky, numbered, with a status dot per section: loaded, empty, error) plus content. Each section opens with a **section band**: outlined number, title, the takeaway sentence and a stat strip of 3–4 numbers. After that come the cards.

| Section | Band stats | Cards |
|---|---|---|
| 1 Data and lineage | raw rows, modelling rows, products, weeks | datasets as two file dockets (role tag, rows, period); **cleaning funnel**; split timeline (train / validation / test as a track, test hatched); overlap check as a pass/fail stamp |
| 2 Features | served features, groups, largest importance share (share outside the served set when the stored rows do not match the served model) | group totes (chips with counts and "used by served model"); importance bars (8 cols) + reading guide (4); ablation **diverging bars** with run segmented control, served flag, selection rule sentence, "Show as table" |
| 3 Tuning | trials, candidates, best validation WAPE | beeswarm per candidate with best flag; best parameters as spec sheets; fold-score ledger (folds, mean of folds, pooled) with the API's note; sentence linking to the served model |
| 4 Evaluation | served test WAPE, best baseline, gap ("tied" when < 0.5 pts), coverage | Validation / Test segmented; **scoreboard** with tie bracket; metrics ledger with "lowest" markers; WAPE per week columns + bias diverging; segment small multiples on one scale; coverage bullet; **balance scale** |
| 5 Business backtest | fill rate, stockout weeks, average on-hand | policy comparison bullets; product replay chart; stockout calendar strip |
| 6 Explain a forecast | base, output, interval | product and week pickers; history chart; **waterfall** (8 cols) + reading guide (4); feature ledger with contribution mini-diverging bars; calendar and last-year docket; interval bar with pin |
| 7 How to get an output | — | **conveyor** with the last prediction's values (empty state with a link to Predict if none) |
| 8 System log | requests in the log, median duration, error share | log ledger (mono, status chips, duration bars, auto-refresh LED); table row counts as database tiles; the sentence "The middleware writes these rows." |

Rules of sections 1–4 (Task R11):
- **Section 2** ablation labels are words (section 7); the short lead sentence names the run and how many sets it has, and the note on the served model sits in the selection-rule callout's details.
- **Section 4** the band holds the one full sentence comparing the served model with the best baseline. The scoreboard's headline is shorter (who has the lowest WAPE, and the tie or the lead); its chart's `aria-label` keeps the full sentence.

Rules of sections 5–8 (Task R10):
- **Section 5** band and bullets show the API's summary rows, which cover all products; nothing is worked out again. One picker (policy and lead time) drives the band, the bullets' "(selected)" mark and the replay. The sentence under one product's replay is the only count made on the page, and it says so.
- **Section 6** checks that base value plus contributions equals the model output within 0.5 units. The result goes to the console; only a failure shows a caution callout. No value is changed.
- **Section 7** has no band numbers. The conveyor carries only values saved in `shelfwatch-last-prediction`; the four detail cards add the feature facts from `/api/explain`.
- **Section 8** band numbers cover only the rows returned (the API sends no totals), and say how many. An error is a status of 400 or higher.

---

## 11. Night shift rules

Night shift is the **same palette translated, never inverted**. Wherever Day shift uses a dark navy block, Night shift uses a steel-blue block, not a white one.

- **Selected and solid things use `--solid`**, never `--ink`: current nav tab, pressed segment or chip, active index item, ABC "A" tile, toast, the waterfall base bar. `--ink` is only for text and lines.
- **Data marks use `--bar`**, never `--pl` or `--ink`. In Night shift they become light steel, so bars read as bars rather than white slabs or near-invisible grey.
- **Group and risk colours keep their saturation**: one step lighter than in Day shift, never pastel or neon.
- **Things that are physically dark stay dark**: the road (`--asphalt`), the hazard tape, the text on yellow.
- **Intensity runs the same way in both themes**: more products means deeper steel in the matrix, and longer bars mean more.
- **Yellow on navy turns muddy**, so Night shift highlights with a yellow underline or edge rather than a yellow wash (`--mark` transparent, served and selected rows keep the 4 px yellow edge).
- The hard shadow becomes a steel slab (`#3A4F63`) so pressables stay visible. Yellow buttons keep a dark border and dark text in both themes.
- **Print is always Day shift**: the Night tokens sit inside `@media screen`, so a page printed from Night shift uses the Day values.
- **Test**: put a Day and a Night screenshot of the same page side by side. Every element must be recognisably the same object; only lightness changes.
- **Printing Analysis** (Task R12): "Print all sections" (or Ctrl+P / Cmd+P) loads every section, then prints. Each section starts a new page on A4 landscape and long ones run on; header, section index, route, footer and buttons are left out; source stamps and the "Simulated stock" strip stay; charts print in the view that is showing. Printing from the browser menu before that notes which sections are not loaded.

## 12. Accessibility checklist

- [ ] Body text AA (4.5:1), large text and UI parts 3:1, in **both** themes. Record measured ratios for changed tokens.
- [ ] Nothing by colour alone (shape, word or pattern always present).
- [ ] Keyboard: every control is reachable, focus is visible, there are no traps, the drawer returns focus, sort buttons use `aria-sort`, segmented controls and chips use `aria-pressed`.
- [ ] Single-character shortcuts can be turned off (WCAG 2.1.4): the switch in the shortcuts dialog. A new one must obey it (`Shelf.shortcutsOn()`).
- [ ] `aria-current="page"` in the nav, `aria-current="step"` in the route map.
- [ ] `aria-live="polite"` on headline counts, table counts and status messages, and `role="status"` on toasts. A redrawn result is not itself live: a status line that is always in the page says one sentence (Predict).
- [ ] A control that was disabled while it had the focus gets the focus back (Predict buttons, "Print all sections").
- [ ] Charts and pictograms: `role="img"` plus an `aria-label` sentence; charts get a "Show as table" alternative.
- [ ] Reduced motion stops everything; nothing moves for more than 5 s without a stop control (conveyor: Stop; skeleton, loading dot and Live lamp stop by themselves; the auto-refresh lamp pulses while its button is on).
- [ ] Targets are at least 24 × 24 px (WCAG 2.2). Task R11 measured every Tab stop on the five pages at 390 and 1440 px.
- [ ] The skip link works; there is one `h1` per page and headings are in order.
- [ ] `tests/a11y_smoke.html` passes: targets, header Tab order, heading levels, chart names, text contrast in both themes and the shared rules above.

---

## 13. Code structure

```
dashboard/
  DESIGN.md                 this file
  design-kit.html           reference implementation (not in the nav; linked from the footer as "Design kit")
  css/tokens.css            §2 tokens, both themes
  css/base.css              reset, type, layout grid, shell (header, nav, tape, page head, route, footer)
  css/components.css        §6 components
  css/charts.css            §7 and §8
  css/pages.css             page-specific layout only (no new components)
  js/icons.js               injects the sprite once (built with createElementNS from a path table, no innerHTML)
  js/motion.js              Shelf.motion: reveal, countUp, tilt, magnetic, headerScroll, sectionSpy, reducedMotion()
  js/ui.js                  Shelf.ui: card, stat, statStrip, callout, guide, spec, risk, stamp, cls, xyz, pattern,
                            lifecycle, group, orderStatus, httpChip, gain, flag, barcode, button, segmented, slider,
                            filterChips, search, glyphStrip, pills, classTiles, spark, ledger(table spec), drawer, toast,
                            state(loading|empty|error), code, stepper, coverBar, docket, board, planStatus, ticket, timeline
  js/charts.js              Shelf.charts: scales, hatch, frame (resize redraw), scanner, asTable toggle, forecast, hbars, diverging,
                            lollipop, waterfall, beeswarm, columns, bullet, replay, calendar (niceTicks: js/common.js)
  js/pictograms.js          Shelf.pict: cartons, miniCartons, chanceGrid, binGauge, leadRoad, abcXyzMatrix, balance, funnel,
                            conveyor, shelfBin (route map: js/common.js, class glyphs: js/ui.js)
  js/common.js              the shell, Shelf.el, formatNumber, formatDate, niceTicks
  js/api.js, labels.js      the API client with its mock, and display labels
  js/<page>.js              one file per page; pages call the kits above
```
- Every DOM string from the API goes through `textContent` (the kit's `H()`/`S()` helpers do this). No `innerHTML` with data.
- **Opting in**: the kit rules in `components.css` and `charts.css` apply only on a page with `<body class="kit">`. The gate uses `:where()`, which adds no specificity, so a rule for the same class in `pages.css` wins over the kit. All five pages have opted in.
- **Server errors** (`messageFor` in `js/api.js`): status 500 or more, and no answer, read "The server is not reachable". The exception is a 503 with a non-empty `detail` string, which is shown as sent, through `textContent` (CR-012).
- `data-test="…"` hooks on everything a smoke test touches, so tests do not depend on class names.
- **Budget** (CR-005): a size guideline of **600,000 bytes uncompressed and 175,000 bytes gzip** (set 2026-11-30, when the dashboard measured 480,031 raw and 148,203 gzip; before that the cap was 500,000 and 150,000), counting only the HTML, CSS, JS and config that the product ships. `design-kit.html`, `tests/` and `prototype/` are excluded, and so are fonts and `mock/`. Report both sizes every time. 1 KB = 1,000 bytes; files are counted with LF line endings and gzip is the sum of the files compressed one by one at level 9. After the legend and part-carton fixes that followed Task R12b: 468,579 raw and 144,738 gzip. If the guideline is reached, change it through a change request; do not cut features. After Task F8, round 1: 472,076 raw and 145,821 gzip. After round 2: 480,031 raw and 148,203 gzip.

---

## 14. Definition of done (per page)

1. Matches the blueprint in §10 and uses only kit components.
2. Day and night shift checked at 390, 1100 and 1440 px, with screenshots in `docs/screens/after/<page>/`. They stay on disk: `docs/screens/` is in `.gitignore`. The one exception is the curated set in `docs/screens/final/` (Task R11, at most 3 MB), added with `git add -f`.
3. No horizontal page scroll, no console errors, no text clipped.
4. Keyboard-only run-through passes, and reduced motion is checked (DevTools → Rendering → Emulate CSS `prefers-reduced-motion`).
5. All smoke pages and `pytest -q` pass, with the real output pasted.
6. No number on the page is hard-coded or copied from the kit.
