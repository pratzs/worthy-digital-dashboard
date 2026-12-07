# The shop websites in chat and the connector (7 Dec 2026)

## Why

On 6 Dec 2026 Kishan's ChatGPT, with the Worthy connector, wrote a "findings worth management attention" report about worthyproducts.nz. The connector had no way to read the website, so ChatGPT used its own web search:

| What it said | What was true |
|---|---|
| Nurofen Zavance shows a charging cable | Wrong. The photo is the Nurofen box. "Batteries and cables" is a link in the site menu, which is on every page, and none of our product images have alt text, so it guessed. |
| TNCC Sour Squirms shows Pringles | Wrong, same reason ("Pringles" is a menu link). |
| KitKat Milk Choc Funpack shows a $0.03 ex-GST unit price | True. The theme's unit-price script read "154G" as 154 units: $5.38 / 154. |

## What the connector and chat can do now

Tool `get_website_products` (`lib/siteCatalog.js`), in the **Products** and **Website** AI areas (`lib/aiScope.js`), so management, Purchasing and anyone who sees products can use it. Instructions (`WEBSITE_RULE` in `lib/mcpRoles.js`) tell the AI to use it for anything about what the shops show, never web search, and that the menu and missing alt text are not product content.

- Reads the public shops live: `https://worthyproducts.nz/products.json` and `https://dutchrusk.co.nz/products.json` (all products, kept 5 minutes per server), and `/products/<handle>.json` + `.js` for one product (always fresh, with stock).
- **New Zealand market pinned.** The dashboard runs in the US, and worthyproducts.nz answers an overseas request with its international market (prices converted to US dollars and rounded: NZ$5.38 came back as 3.00). The request sends `Cookie: localization=NZ; cart_currency=NZD`.
- Prices are before GST (Shopify "taxes included" is off on both shops). worthyproducts.nz: also the Unit Price box as the product page shows it. dutchrusk.co.nz: no unit price (the site shows none and its prices are per item on some products and per carton on others).
- **Compared with the source.** worthyproducts.nz is filled from Odoo (company 4) by the Odoo connector app, SKU = Odoo product code (K0116). dutchrusk.co.nz SKUs are an Ostendo item code plus a unit (1670_Bag). Each product carries `inSource` (the Odoo or Ostendo record: name, sales price, unit, active, can be sold, on hand) and `sourceDifferences` (not found, archived but still on the site, price differs). If the system can't be read the site data still comes back with a `sourceNote`.
- **Where to fix** is in every answer: names, prices, descriptions, images and stock are fixed in Odoo (or Ostendo); an edit in Shopify is overwritten at the next sync. Only the Unit Price box is worked out on the website.
- `check: "listings"`: problems grouped by kind (`byProblem`: $0 price, no image, price differs from Odoo/Ostendo, not in Odoo/Ostendo, archived there but on the site, unit price under $0.10, no description), each with its full count and up to 60 products, so a small group is never hidden behind a big one (until 7 Dec, later that day, one list capped at 50 hid 3 of 4 Odoo price differences).
- **More checks for management (8 Dec 2026).** `byProblem` also groups: **duplicateCode** (two live Odoo products share one product code, e.g. D0055 and D0051 on a Dragon and a Rainbow product, R0098; the listing is compared with the product that has its name, and the clash is reported so each gets its own code), **belowCost** and **lowMargin** (site price against Odoo's standard cost: below cost, or under 10% margin, the clearance level), and **stockDiffers** (out of stock on the site while Odoo has 1 or more on hand, or in stock with none; under 1 is a part carton and not counted). First run 8 Dec: 1 price differs (F0142 Kinder Bueno 10 pack: site $15.65, Odoo $17.50 since 7 Dec), 3 duplicate codes, 0 below cost, 3 under 10% margin (R0005, A0128, H0167), 0 stock mismatches.
- **Shopify throttling (8 Dec 2026).** Reading the shop's pages quickly gets `429 Too Many Requests` with `Retry-After: 60`; the reader now waits as asked (up to 15 seconds, 4 tries), pauses half a second between pages, and falls back to its last good copy when it still cannot read. The test script resolves the repo path correctly on Windows too.
- **Clearance listings** (SKU ending `-CLR`, e.g. `N0153-CLR`) are made on the website only and are not meant to be in Odoo (Pratham, 7 Dec 2026). They are never looked up in Odoo, never reported as missing, and carry `clearance: website-only`.

Test: `node scripts/website-products-test.mjs` (pack-size cases offline, the rest against the live shops; Odoo and Ostendo need the Vercel keys, so locally the test only checks that it says they could not be read).

## The Unit Price box on worthyproducts.nz

Worked out in the browser by the theme script (`window.calculateUnitPrices`, theme "UNIT PRICE MATH"): units come from `data-pack-count` on the price when the theme has one, otherwise from the product name. The name rules are in `lib/packSize.js`; the theme must use the same rules. **Change both together.**

Before 7 Dec the script took any number after "pack" or inside "AxB" as units, so 85 of 1,741 products showed a wrong unit price (Funpack 154G, Sharepack 180G, Party Pack 180G, 1X500G, 1X240ML, rubbish bag and zip bag sizes, foil lengths, EFTPOS roll sizes, condom and tablet packs). Rules now, first match wins; a number followed by a measure (g, kg, ml, l, mm, cm, m, oz) is never a count:

1. `1xN` → N (1X12, 1 X 50PCS; not 1X500G)
2. `<weight>xN` → N (40GX32, 60GX30)
3. `N bags per shipper/carton` → N
4. `x N bags/packets/boxes` → N (5PKTS X 8 BAGS → 8)
5. `AxB` → A when B is a weight or volume (12X50G), or both are plain counts and A ≤ 48 (4X12, 24X120). A length, a roll ("20X40 ROLL/CTN", priced per roll) or A over 48 (200X255, 57X38) is a size.
6. `ctn/carton/case/tray of N`, `N ctn/carton/case/tray` → N
7. otherwise 1 (FUNPACK 154G, 3PACK, 300PCS: one retail item).

Still to look at in Odoo (shown by `check: "listings"`): 31 products whose name says a carton (`1X30`, `1X12`) but whose price looks like one item (cough drops 1X30 at $2.55, candles 1X12 at $1.04); 38 with no description; 3 at $0; 2 without an image; no product image has alt text.
