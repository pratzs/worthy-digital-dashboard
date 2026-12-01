# Worthy dashboard design playbook

Every rule Pratham has set for the Worthy Digital Dashboard and the Command Center, in one place. Read it before any visual change. If a change breaks a rule here, it does not ship. Last updated 27 Nov 2026.

## 1. Who it is for

- The dashboard is for **management**. The MCP connector is for management and a selected team. Write for decision makers.
- Bansri is customer service only; never name her as owner of stock, clearance, write-off or pricing actions.
- Older readers use it: type must be large and easy to read.

## 2. Truth before looks

- **No false or inferred figures.** Every number comes from a source system (Odoo, Ostendo, Shopify, GA4, Meta) on the agreed basis (docs/SALES-BASIS.md).
- Never divide one thing by another that it did not cause. Ads show only what the ad platform tracked (visits, tracked sales); never all sales divided by ad spend.
- New figures are checked against the headline to the cent before they ship (month by month where they can be).
- A figure appears only once everything it rests on has loaded; a dash until then, never a provisional number (week margin read 13.0% before the true 15.1%, 30 Nov 2026).
- Free-in, free-out merchandise ($0 sale and $0 cost) never appears in report lists.
- No explanation paragraphs under figures. Labels only; the method goes in docs.
- **Online sales** = every sales channel of Worthy Products and Dutch Rusk except Point of Sale: the online store, B2B Wholesale Hub, Miko B2B and draft orders once they become orders (Pratham, 27 Nov 2026). The conversion rate stays website visits that bought.
- Say "online store sales", never name the platform (Shopify) on screen (Pratham, 27 Nov 2026).
- Online sales by month count every online channel, so a shop's B2B Wholesale Hub months (worthyproducts.nz Dec 2025 to Jun 2026, $41k to $72k a month) show with the online store months. Every month is shown; nothing is left out (Pratham, 27 Nov 2026).
- Never add up figures whose sources changed over time (for example Dutch Rusk moving onto the online store from July 2026): show each source on its own so a migration never reads as growth.
- No repeated numbers on one page (the old "From orders to profit" card repeated the headline strip and was removed).

- **Like with like, always** (30 Nov 2026 audit): a comparison uses the same months AND the same base on both sides. Last year is summed over the same months as this year (never all 12 against year to date: it read last year's gross profit as -NZ$2.59m), and margin, gross profit and cost use the sales that have a cost on both sides (`marginRevenue` South, `costedRevenue` North/Oceania, `marginableRevenue` in the page). No growth against a nothing-or-negative base, and never a part month against a whole one.
- **An average says what it covers**: the Overview's "average a month" names its months ("Apr to Oct, full months") so it is never mistaken for the year-to-date figure beside it (which includes the month in progress).
- **When the way a figure is worked out changes, rename its shared cache** (e.g. `ostendo-route-vN` in lib/ostendoCache.js) and check the PAGE afterwards, not only the data route: an old saved copy kept showing 17.8% after the fix (30 Nov 2026).
- **Finance's own figure wins where the system cannot give the true one** (lib/financeMonths.js, South June 2026), applied only while the system's sales still equal finance's.

- **Main cards (Pratham's reference, 30 Nov 2026), every page:** label top left, change top right, the figure bottom left and its trend line (`SparkLine`, a real series only, the month in progress left out) bottom right; last year's figure and the dates below. A figure NEVER breaks onto two lines: it is sized to its card and its length (`min(34px, 150/len cqi)`, `.kpi` is a size container) and a long figure pushes the trend line under it.
- **Re-verify your own work visually** (Pratham, 30 Nov 2026): after every visual change, look at a screenshot of the changed area AND measure (no wrapped figures, nothing outside its card, gaps 14px), before saying it is done.
- **A saved copy is never made from a failed read**: a summary where any source failed is returned as it is and read again next time (the Ecom card kept a failed shop read and showed $0 for half an hour). A shop whose figures failed says so; it is never shown as $0.

## 3. Colour

- (Replaced 30 Nov 2026 by the concept's colours, see 4b.) Three colours, about 60 / 30 / 10: page off-white `--page #f5f4ef`, ink `--ink #141614` (with `--ink2`, `--mute`), and **iris** accent `--orange #4B5BD6` (the variable name is historical). Iris as text uses `--orange-ink #3D4CC4` (6.6:1). Tint: `--accent-tint #eef0fd`.
- Orange is gone (Pratham, 27 Nov 2026). Never add a new hard-coded colour; use the variables (`COLORS` in app/design/ui.js for JS).
- The accent marks the one thing to look at on a card (latest period, a drop, the main action). Everything else is ink in steps of strength.
- No emoji, no loud gradients. The only gradients are the faint background washes behind the glass.

## 4. Glass and background

- Cards and headline strips are frosted glass: `background: var(--glass)` (white 58%), `backdrop-filter: blur(20px) saturate(160%)`, `border: 1px solid var(--glass-line)`.
- The body carries a soft, still wash (`body::before` in app/globals.css). Page wrappers are `background: transparent` so it shows through.

## 4b. The look, and where to change it (Pratham, 30 Nov 2026)

**Change the look in two files only, never page by page:**
1. `app/globals.css`, the `:root` tokens: colours, fonts and weights, card shadow, pill radius, hover sizes, month-chart height, bar sizes, and every table value (`--tbl-*`).
2. `app/design/look.css`: the rules that use those tokens (cards, figures, tiles, pills, deltas, month tubes, ranked bars, rows, tables, page titles).
`scripts/sync-look.mjs` copies look.css into `app/design/ui.module.css` (dashboard) and `app/command/command.module.css` (Command Center) between the LOOK:START / LOOK:END markers on every build (`npm run build` runs it first). Never edit between the markers. Inline tables in app/Dashboard.js (`thStyle`, `tdStyle`) read the same `--tbl-*` tokens, and one global rule gives every table row the same hover, so all three kinds of table change together.

What the look is (from Pratham's concept):
- Figures, page titles and group titles: Oswald (`--font-figure`), weight 500 for figures, 600 for titles (Anton was too heavy). Page titles upper case. Body text stays Outfit.
- Colours by relationship: sales / the main series orange-red `--orange` #FF5A36, orders yellow `--c-yellow`, margin green `--c-green`, profit and order value purple `--c-purple`; the parts of a split take them in that order (`SERIES` in app/design/ui.js). Last year is a dashed grey line. Changes: green pill up (`--up`), red pill down (`--down`).
- Headline figures are separate rounded tiles 14px apart. Buttons and toggles are pills; the chosen one is a white pill. The sidebar's current page is a white pill.
- Month charts: tall rounded tubes, bar from the bottom by value, value above, month name as a small pill; every column keeps the same label room.
- Hover makes things bigger (figures, bars, tubes, tiles), never moves a whole card.
- A new figure uses `statNum` / `kpiNum`, never an inline font size alone, so it picks up the look.

## 4c. Placement and interactions (Pratham, 30 Nov 2026)

- Place by relationship and priority: headline tiles, the main trend, then detail; cards about the same subject side by side; secondary material last (Sister company sales is the LAST card on Sales).
- Never two independent column stacks of different heights. Long lists get the full width; sets of similar cards go in an even grid (`repeat(auto-fit, minmax(320px, 1fr))`). A small card next to a tall one gets related detail or moves (Social at a glance carries the accounts table; Credit notes: month trend left, kinds + raised-by stacked right, sales reps full width).
- Measure empty space on every changed page (the empty-space check in the dashboard-design-system skill); anything over ~120px needs a better placement.
- Header: page title, "Last synced HH:MM" and a sync icon that opens into a "Sync now" pill on hover. No source lines ("Live Odoo · Performance Overview", "Odoo ERP invoices · ex-tax revenue" removed). The sync is safe: one at a time for everyone, a copy under 2 minutes old is reused (lib/odooFyCache.js `sync`).
- Ranked lists can switch List / Chart (`<BarList switchable>`): row pills or rounded pill columns, items popping into place (credit notes and overdue by sales rep, visits by source, social views by account).
- The year by month (`app/design/GroupCompare.js`, Overview): the PICKED company only, this year against last year; the card takes the company's colour; averages panel with change on last year; this year's bar highlighted with its value, last year's grey, hover any bar; Sales, Margin (management), Orders. It replaced the duplicate Sales by month + Margin by month pair.
- No abbreviations or initials that mean nothing to the reader (Pratham, 30 Nov 2026: "AT", "IT" on forecast lines). Initials badges only on lists of PEOPLE (`<BarList people>`); companies get logos; everything else gets no badge.
- A company is always shown with its OWN logo and brand colour, never initials or a generic chart colour (Pratham, 30 Nov 2026): Worthy Products North = blue W mark, `--co-north` #2156C3; Worthy Products South = Dutch Rusk logo, `--co-south` #181344; Worthy Oceania = Worthy W mark, `--co-oceania` #F58220. Logos in public/logos/. Company splits (sister company sales, share of online sales) use these colours (`companyColour` in app/Dashboard.js, `SHOP_COLOUR` in app/command/page.js, ShareBar `colors`).
- A reference design (Dribbble, a concept image) is INSPIRATION, not a spec: keep its look and interaction, but apply every rule here first. Above all, each company shows only its own data: never put another company's figures on a company's page (sister company sales is the one labelled exception) (Pratham, 30 Nov 2026).
- The Command Center uses the shared BarList, Ring and MonthBars from app/design/ui.js, never its own copies.
- Anything that moves a figure up or down (kinds of sale, customers, reps) uses `PullBars` (app/design/ui.js): row pills with a bar from a centre line, red pulling down, green lifting, the effect as a pill, click for the figures. Margin page: What moves the margin, Customers who move the margin most.
- A card switched off for a person (Users page) is wrapped in `Lockable` (app/design/Access.js): its title stays, the body is placeholder shapes under frosted glass with the padlock, and "Ask an admin if you should see this" on hover or focus. Never render the real card behind the frost. Any NEW card or tab with its own data gets a lock id in `lib/access.js` (and its data route in `api`) the same day.
- Small headline figures use `PillTiles` (app/design/ui.js): short label on top, change pill top right (green up, red down, grey neutral), figure below; one per row inside a narrow gauge panel. Gauge panels (`gaugeRow` / `gaugePanel`) sit beside their detail: Sales vs Target, Analytics stock.
- Progress to a goal uses `SegGauge` (app/design/ui.js): separate rounded blocks, green on pace, red behind, the rest hatched, big % in the middle (Sales vs Target, company total of the reps' targets).
- Year-end forecast: five tiles and one projection bar (to date solid, pace hatched, marks for "if the rest matches last year" and last year), never a half-empty card.
- A section's own headline figures inside a card are `miniTiles` / `miniTile`, the lead one in the accent (`miniTileLead`).
- Every ranked list is `BarList` with the List / Chart switch by default; Sales vs Target rows use the same row-pill look (green on pace, red behind).

Reusable for any dashboard: `~/.claude/skills/dashboard-design-system/SKILL.md`.

## 5. Spacing (the rule broken most often: check it every time)

| Thing | Value |
|---|---|
| Gap between cards, everywhere (dashboard and Command Center) | **14px** |
| Card padding | 20px (16px on phones) |
| Card corner radius | `--radius` 26px (22px on phones) |
| Card head to content | 14px (`.cardHead` margin-bottom) |
| Grid gaps (`ui.grid`, `ui.grid2`, `ui.grid3`, tiles) | 14px |
| Page footer (period's other figures) | 22px above, as designed |

- A new card copies its neighbours: in the dashboard pass `style={{ marginBottom: 14 }}` or `marginTop: 14` to match the cards around it; in the Command Center `marginTop: 14`. Never 16, 18 or 20.
- When a card moves to a new place (another page or position), its spacing must be re-checked there: a card that relied on its old neighbour's margin can land flush (0px) against the next one.
- Layout never changes as a side effect. Changing an existing layout is a deliberate decision, said to Pratham first.

### The spacing check (run before every deploy that touches layout)

Open each changed page on the live site and run in the console. Every gap must read 14 (the footer 22):

```js
const s=[...document.querySelectorAll('section')].filter(x=>x.getBoundingClientRect().height>40&&!x.parentElement.closest('section'));
s.map((x,i)=>{const r=x.getBoundingClientRect(),p=i&&s[i-1].getBoundingClientRect();return `${(x.innerText||'').split('\n')[0].slice(0,28)} gap ${i?Math.round(r.top-p.bottom):'-'}`})
```

Cards side by side share a top, so a negative or equal value between columns is fine; a 0 between stacked cards is a bug.

## 6. Type and touch

- Nothing under about 12.5px. Labels 13 to 14.5px, body 15px, figures 26px and up.
- Buttons at least 42px tall; date boxes 44px.
- Every icon-only button has an `aria-label`; tables have a caption for screen readers (`.sr-only`); page language is `en-NZ`.
- Focus is a 3px ink outline.

## 7. Hierarchy and grouping

- Group by relationship, most important first:
  - **Overview**: headline, sales and margin by month, weekly summary, forecast, then "Go deeper" tiles into each page.
  - **Sales**: Sales vs Target, Sales by Rep, sister company sales, month, week and year detail.
  - **Margin** (management only): what sets the margin, customer margin.
  - **Analytics**: products, Fast & Slow Movers (stock cards), customers.
- **Every card follows the company picked at the top** (Worthy Products North, South / Dutch Rusk, Oceania). Never show another company's figures there; sister company sales are the one deliberate exception and are labelled as such. Company-wide views (all three businesses) belong on the Command Center only, and there only Ecom and Marketing figures: the Command Center's weekly summary is online sales, gross profit on online orders, shop visits, enquiries, search, social, ads and meeting actions; company sales, salespeople and stock are the management summary on the Overview (Pratham, 27 Nov 2026).
- Secondary detail folds into an accordion (`Fold` in app/design/ui.js) that is closed by default but clearly visible and easy to open: a full-width header with its icon, title, a one-line count or figure, and a "Show" / "Hide" label with a chevron. The open state is remembered per browser.

- **Anything the dashboard sends (emails, invite and password pages) wears the dashboard's look, not a separate brand palette** (30 Nov 2026, Pratham: "the branded email should match our dashboard design"): off-white page #F5F4EF, white card radius 26px with a hairline border, Oswald uppercase title, Outfit text (Arial fallback), black pill buttons, small uppercase chips, orange #FF5A36 only as the accent (first step number, sub-labels). Template: Dutch Rusk app app/routes/api.invite-send.jsx; pages: app/welcome, app/login.

## 8. Buttons

- Main actions (not toggles or tabs) use `Win` (app/design/ui.js): on hover or keyboard focus the label turns into the win it brings ("Open as email draft" to "Share this week's wins"). Both texts share one space, so nothing moves; touch screens keep the plain label.

## 9. Navigation

- Left sidebar, open by default, collapsible to icons (remembered), labelled groups with clear icons; the Command Center's tabs live inside it under "Ecommerce and Marketing" (no second menu bar). On a phone it opens from a menu button.
- Every page keeps a Back button and a trail.
- The page (and Command Center tab) you are on is a white pill with a soft lift, like the account pill: no black fill, no iris bar (Pratham, 30 Nov 2026). Every sidebar item is pill-shaped.

## 10. Speed and Odoo

- Every Odoo or Ostendo read goes through a shared copy with a lock (`readWeeks` / `readFY`); never one read per viewer. Closed periods are kept for hours, not minutes.
- No hidden page sweeps or reads the page does not show.

## 11. Before saying it is done

1. Build, then push (`npm run build && git push`), wait for the deploy.
2. Open the changed pages live; run the spacing check; take a screenshot of the changed area.
3. Check figures against the headline or source.
4. Check at phone width (390px) for sideways spill.
5. Say what was checked and what was not.
- **Tracker pages (Trade sign-ups, 30 Nov 2026):** main cards, then ONE compact summary table (a row per site plus a Total), then the full list. Never two tall side-by-side cards repeating the main cards' figures. Each row in a list gets one status pill: "Set up" green, "Waiting N days" grey, orange after 7 days. Empty cells are a muted dash. Newest first. Names a customer typed all in lower case get capitals; anything else stays as typed (KP, HL).
- **Breadcrumb (30 Nov 2026), every page through SiteNav:** one frosted pill: a round white back button, a home icon, then the sidebar's own hierarchy, section › page › tab, with chevrons. Ancestors are quiet links with a pill hover, the current item is ink at 500 weight, and the section is plain text. On a phone the section is hidden. There is no separate Back pill and no "Dashboard" text root.
- **Tables with many columns:** headers never wrap; names keep a minimum width (about 190px) so they stay on one line; free text such as locations may wrap within about 200px; inline selects are 34px high, about 210px wide, with room for their text.
- **Editing a figure inside a table (2 Dec 2026, Sales vs Target):** the editable value is a quiet button with a small pencil, shown only to those who may edit. The editor opens as a small white card (radius 16, soft shadow) floating below the value, or above it on the last rows, so the card is never cut off by the table's scroll area. It never sits inline in the row. Enter saves, Escape cancels.
