/**
 * THE LIVE WEBSITES, AS CUSTOMERS SEE THEM (7 Dec 2026). Chat and connector tool get_website_products.
 *
 * Why: on 6 Dec Kishan's ChatGPT wrote a management report about worthyproducts.nz from its own web search. It said
 * Nurofen Zavance showed a charging cable and Sour Squirms showed Pringles (both wrong: those are links in the site menu,
 * which is on every page, and our product images carry no alt text, so it guessed), and that the KitKat Funpack showed a
 * $0.03 unit price (true: the theme's unit-price script read "154G" as 154 units, fixed in lib/packSize.js and the theme).
 * The connector had no way to read the site, so the AI fell back on web search. This tool reads it directly.
 *
 * Source: each shop's own public storefront (https://<site>/products.json and /products/<handle>.json), no key needed.
 * That is exactly what is published on the site right now: titles, prices, stock, images, descriptions. The whole list is
 * kept for 5 minutes per server; one product asked for by name or link is always read fresh.
 *
 * Where the listings come from: worthyproducts.nz is filled from Odoo (company 4) by the Odoo connector app, matched on SKU =
 * Odoo product code (K0116). dutchrusk.co.nz SKUs are an Ostendo item code and a unit (1670_Bag). Every product answer
 * carries the source record (inSource) and any difference from it, and says where to fix it: in Odoo or Ostendo, because
 * a change made in Shopify is overwritten at the next sync. Only the Unit Price box is worked out on the website itself.
 *
 * Prices: both shops list prices before GST (Shopify "taxes included" is off on both). worthyproducts.nz also shows a
 * unit price box (price / units from the title, lib/packSize.js), repeated here. dutchrusk.co.nz shows none, and its prices
 * are per item on some products and per carton on others, so no unit price is worked out for it.
 */
import { unitPrice } from '@/lib/packSize';

export const SHOP_SITES = {
  worthyproducts: { id: 'worthyproducts', name: 'worthyproducts.nz', url: 'https://worthyproducts.nz', business: 'Worthy Products', unitPrices: true, source: 'odoo' },
  dutchrusk: { id: 'dutchrusk', name: 'dutchrusk.co.nz', url: 'https://dutchrusk.co.nz', business: 'Dutch Rusk (Worthy Products South)', unitPrices: false, source: 'ostendo' },
};
/* The New Zealand market, always. The dashboard runs in the US (Vercel), and worthyproducts.nz answers a request it reads
   as overseas with its international market: prices converted to US dollars and rounded (checked 7 Dec: KitKat Funpack
   NZ$5.38 came back as 3.00). The localization cookie pins the NZ market and NZD, whatever the server's location. */
const NZ_MARKET = { Accept: 'application/json', 'Accept-Language': 'en-NZ', Cookie: 'localization=NZ; cart_currency=NZD', 'User-Agent': 'WorthyDashboard/1.0 (+catalog check)' };
const TTL = 5 * 60 * 1000;
const MAX_PAGES = 40;   // 250 a page: room for 10,000 products
const cache = new Map();   // site -> { at, products }
const inflight = new Map();

/* Shopify answers 429 ("slow down") when a storefront is read page after page quickly (seen 8 Dec 2026 reading 8 pages of
   worthyproducts.nz). Wait and ask again, as long as it asks (Retry-After), up to 4 tries, instead of failing the whole check. */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    /* NOT cache: 'no-store': that sends no-cache headers, and Shopify answered nearly every such request with 429 (8 Dec 2026), while the
       same request without them read all 8 pages cleanly. next.revalidate 0 keeps Next from reusing an old answer without touching the headers. */
    const res = await fetch(url, { headers: NZ_MARKET, next: { revalidate: 0 }, signal: AbortSignal.timeout(20000) });
    if (res.status === 404) return null;
    if (res.status === 429 && attempt < 4) { await sleep(Math.min(15000, (Number(res.headers.get('retry-after')) || 2 * attempt) * 1000)); continue; }
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
    return res.json();
  }
}

async function readAll(site) {
  const hit = cache.get(site.id);
  if (hit && Date.now() - hit.at < TTL) return hit;
  if (inflight.has(site.id)) return inflight.get(site.id);
  const p = (async () => {
    try {
    const products = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const d = await getJson(`${site.url}/products.json?limit=250&page=${page}`);
      const list = d?.products || [];
      products.push(...list);
      if (list.length < 250) break;
      await sleep(500);   // gentle between pages
    }
    const v = { at: Date.now(), products };
    cache.set(site.id, v);
    return v;
    } catch (e) {
      if (hit) return hit;   // Shopify is throttling us: the last good copy (older than 5 minutes) beats no answer; `at` says how old
      throw e;
    }
  })().finally(() => inflight.delete(site.id));
  inflight.set(site.id, p);
  return p;
}

const text = (html) => String(html || '').replace(/<(br|\/p|\/li|\/h\d)[^>]*>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const money = (v) => (v == null || v === '' ? null : Math.round(Number(v) * 100) / 100);

/** One product as the site shows it. full: description in full and every variant. */
function shape(site, p, full = false) {
  const vs = p.variants || [];
  const v = vs[0] || {};
  const price = money(v.price);
  const compare = money(v.compare_at_price);
  const out = {
    title: p.title,
    url: `${site.url}/products/${p.handle}`,
    handle: p.handle,
    sku: v.sku || null,
    brand: p.vendor || null,
    type: p.product_type || null,
    priceExGst: price,
    wasPriceExGst: compare && price != null && compare > price ? compare : null,
    inStock: vs.some((x) => x.available === true),
    images: (p.images || []).length,
    imageAltTextSet: (p.images || []).filter((i) => String(i.alt || '').trim()).length,
    mainImage: p.images?.[0]?.src || null,
    description: full ? text(p.body_html) : text(p.body_html).slice(0, 300),
    publishedAt: p.published_at || null,
    updatedAt: p.updated_at || null,
  };
  if (site.unitPrices) {
    const u = unitPrice(price, p.title);
    out.unitPriceShownOnSite = { units: u.units, unitPriceExGst: u.unitEx, unitPriceIncGst: u.unitEx == null ? null : Math.round(u.unitEx * 1.15 * 100) / 100 };
  }
  if (vs.length > 1 || full) out.variants = vs.map((x) => ({ title: x.title, sku: x.sku || null, priceExGst: money(x.price), inStock: x.available === true }));
  if (p.tags?.length) out.tags = Array.isArray(p.tags) ? p.tags : String(p.tags).split(',').map((s) => s.trim()).filter(Boolean);
  return out;
}

/* ── The system each shop is filled from ───────────────────────────────────────────────────────────── */
const SOURCE_LABEL = { odoo: 'Odoo (Worthy Products North, company 4)', ostendo: 'Ostendo (Dutch Rusk / Worthy Products South)' };
const ostendoCode = (sku) => String(sku || '').split('_')[0].trim();
/* Clearance listings on worthyproducts.nz carry the product code plus "-CLR" (N0153-CLR). They are made on the website only
   and are not meant to be in Odoo (Pratham, 7 Dec 2026), so they are never compared with Odoo or reported as missing. */
const CLR = /-CLR$/i;
const isClearanceSku = (sku) => CLR.test(String(sku || '').trim());
const sourceKey = (site, sku) => (site.source === 'ostendo' ? ostendoCode(sku) : String(sku || '').trim());
const skuUnit = (sku) => (String(sku || '').includes('_') ? String(sku).split('_').slice(1).join('_').trim() : null);
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** The source record for each SKU: Map(code -> record). Throws if the system cannot be read. */
async function readSource(site, skus) {
  const codes = [...new Set(skus.filter((x) => !(site.source === 'odoo' && isClearanceSku(x))).map((x) => sourceKey(site, x)).filter(Boolean))];
  const out = new Map();
  if (!codes.length) return out;
  if (site.source === 'odoo') {
    const { odooExec } = await import('@/lib/repData');
    const exec = await odooExec();
    for (const part of chunks(codes, 500)) {
      const read = (fields) => exec('product.product', 'search_read', [[['default_code', 'in', part], ['company_id', 'in', [4, false]]]],
        { fields, context: { active_test: false, lang: 'en_AU' } }, 90000);
      const base = ['default_code', 'name', 'list_price', 'standard_price', 'active', 'sale_ok', 'uom_id', 'write_date'];
      const rows = await read([...base, 'qty_available']).catch(() => read(base));   // on hand needs Odoo's stock module
      for (const r of rows) {
        const code = String(r.default_code || '').trim();
        const prev = out.get(code);
        if (prev && prev.active && !r.active) continue;   // an archived copy never hides the live product
        const rec = { system: SOURCE_LABEL.odoo, code, name: r.name, salesPriceExGst: money(r.list_price), costExGst: money(r.standard_price), unit: r.uom_id ? r.uom_id[1] : null,
          active: r.active !== false, canBeSold: r.sale_ok !== false, onHand: r.qty_available ?? null, lastChanged: r.write_date || null };
        /* Two live Odoo products can carry the same code (8 Dec 2026: D0055 and D0051 each on a Dragon and a Rainbow product).
           Keep them all, so a listing is compared with the one that has its name, and the clash is reported as its own problem. */
        if (prev && prev.active && rec.active) rec.sameCodeAs = [...(prev.sameCodeAs || []), { name: prev.name, salesPriceExGst: prev.salesPriceExGst, costExGst: prev.costExGst, onHand: prev.onHand }];
        out.set(code, rec);
      }
    }
  } else {
    const { ostendoSql, q } = await import('@/lib/ostendo');
    for (const part of chunks(codes, 200)) {
      const rows = await ostendoSql(`SELECT ITEMCODE, ITEMDESCRIPTION, STDSELLPRICE, ITEMUNIT, ITEMSTATUS FROM ITEMMASTER WHERE ITEMCODE IN (${part.map((c) => q(c)).join(',')})`, 60000);
      for (const r of rows || []) {
        const code = String(r.ITEMCODE || '').trim();
        out.set(code, { system: SOURCE_LABEL.ostendo, code, name: String(r.ITEMDESCRIPTION || '').trim(), salesPriceExGst: money(r.STDSELLPRICE),
          unit: String(r.ITEMUNIT || '').trim() || null, active: String(r.ITEMSTATUS || '').trim() !== 'Inactive', status: String(r.ITEMSTATUS || '').trim() || null });
      }
    }
  }
  return out;
}

/** What differs between the site and its source system, in plain words. */
function sourceDifferences(site, shaped, rec) {
  const where = site.source === 'odoo' ? 'Odoo' : 'Ostendo';
  if (!rec) return [`SKU ${shaped.sku} is not a product code in ${where}`];
  const d = [];
  if (!rec.active) d.push(`archived / inactive in ${where} but still on the site`);
  if (rec.canBeSold === false) d.push(`not marked "can be sold" in ${where} but still on the site`);
  const unitMatches = site.source !== 'ostendo' || !skuUnit(shaped.sku) || !rec.unit || skuUnit(shaped.sku).toLowerCase() === rec.unit.toLowerCase();
  if (unitMatches && rec.salesPriceExGst != null && shaped.priceExGst != null && Math.abs(rec.salesPriceExGst - shaped.priceExGst) >= 0.01)
    d.push(`site price $${shaped.priceExGst.toFixed(2)} but ${where} sales price $${rec.salesPriceExGst.toFixed(2)} (the connector may send a pricelist price; check before changing)`);
  /* Margin on what customers are charged online: the site price against Odoo's cost (8 Dec 2026). Below cost is almost always a
     price or unit mistake; under 10% is the clearance level management watches. Cost is Odoo's standard cost, the same basis as the sales dashboard. */
  if (site.source === 'odoo' && rec.costExGst > 0 && shaped.priceExGst > 0) {
    const m = ((shaped.priceExGst - rec.costExGst) / shaped.priceExGst) * 100;
    if (m < 0) d.push(`site price $${shaped.priceExGst.toFixed(2)} is BELOW Odoo cost $${rec.costExGst.toFixed(2)} (margin ${m.toFixed(1)}%): check the price or the unit`);
    else if (m < 10) d.push(`site price $${shaped.priceExGst.toFixed(2)} gives only ${m.toFixed(1)}% margin on Odoo cost $${rec.costExGst.toFixed(2)} (under 10% is clearance level)`);
  }
  /* Stock: the site says out of stock while Odoo has some, or in stock while Odoo has none (8 Dec 2026: 4 and 1 of 1,732).
     On hand is Odoo's own quantity; under 1 (a part carton) is not counted as stock, and reserved or non-sellable locations can explain a difference, so the wording says check. */
  if (site.source === 'odoo' && rec.onHand != null && typeof shaped.inStock === 'boolean') {
    if (!shaped.inStock && rec.onHand >= 1) d.push(`out of stock on the site but Odoo shows ${rec.onHand} on hand (check reserved stock or the connector's stock sync)`);
    if (shaped.inStock && rec.onHand < 1) d.push(`in stock on the site but Odoo shows ${rec.onHand} on hand (check incoming stock or the connector's stock sync)`);
  }
  return d;
}

/** Adds inSource and sourceDifferences to shaped products. Never fails the answer: says so if the system cannot be read. */
async function withSource(site, shapedList) {
  let src;
  try { src = await readSource(site, shapedList.map((x) => x.sku)); } catch (e) {
    return { list: shapedList, sourceNote: `${SOURCE_LABEL[site.source]} could not be read just now (${e.message}); the site data above is still live.` };
  }
  return { list: shapedList.map((x) => {
    if (site.source === 'odoo' && isClearanceSku(x.sku)) return { ...x, clearance: 'website-only clearance listing (-CLR): not meant to be in Odoo, so not compared', inSource: null, sourceDifferences: [] };
    let rec = src.get(sourceKey(site, x.sku)) || null;
    let clash = null;
    if (rec?.sameCodeAs?.length) {
      const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
      const names = [rec.name, ...rec.sameCodeAs.map((o) => o.name)];
      clash = `product code ${x.sku} is used by ${names.length} live products in Odoo (${names.join('; ')}): give each its own code, or the site, stock and prices can be matched to the wrong one`;
      if (!same(rec.name, x.title)) { const o = rec.sameCodeAs.find((c) => same(c.name, x.title)); if (o) rec = { ...rec, name: o.name, salesPriceExGst: o.salesPriceExGst, costExGst: o.costExGst, onHand: o.onHand }; }
    }
    return { ...x, inSource: rec, sourceDifferences: [...(clash ? [clash] : []), ...sourceDifferences(site, x, rec)] };
  }), sourceNote: null };
}

/** Problems a customer could see on a listing. */
function listingIssues(site, p) {
  const s = shape(site, p);
  const issues = [];
  if (!s.priceExGst) issues.push('price is $0 (often display stands or promo items given away)');
  if (!s.images) issues.push('no product image');
  if (!s.description) issues.push('no description');
  if (site.unitPrices && s.unitPriceShownOnSite.unitPriceExGst != null && s.priceExGst > 0 && s.unitPriceShownOnSite.unitPriceExGst < 0.1) issues.push(`unit price shown is $${s.unitPriceShownOnSite.unitPriceExGst.toFixed(2)} ex GST (${s.unitPriceShownOnSite.units} units from the title): the title says a carton of ${s.unitPriceShownOnSite.units} but the price looks like one item; fix the name or price in Odoo`);
  return issues.length ? { title: s.title, url: s.url, sku: s.sku, priceExGst: s.priceExGst, inStock: s.inStock, issues } : null;
}

const words = (q) => String(q || '').toLowerCase().replace(/[^a-z0-9.&' ]+/g, ' ').split(' ').filter(Boolean);
const haystack = (p) => `${p.title} ${p.vendor} ${p.product_type} ${p.handle} ${(p.variants || []).map((v) => v.sku).join(' ')} ${Array.isArray(p.tags) ? p.tags.join(' ') : p.tags || ''}`.toLowerCase();
const handleFrom = (s) => { const m = String(s || '').match(/\/products\/([a-z0-9-]+)/i); return m ? m[1].toLowerCase() : /^[a-z0-9-]+$/i.test(String(s || '')) ? String(s).toLowerCase() : null; };

const BASIS = (site, at, total, withAlt) => `Read live from ${site.name} (the public shop, exactly what customers see) at ${new Date(at).toISOString()}${total == null ? '' : `; ${total} products published`}. `
  + 'Prices are before GST, as the shop lists them. '
  + (site.unitPrices ? 'unitPriceShownOnSite is the Unit Price box on the product page (price divided by the units in the title; inc GST adds 15%). ' : 'This shop shows no unit price; some prices are per item and some per carton, so do not divide them. ')
  + `${withAlt == null ? 'Image alt text is shown per product (imageAltTextSet)' : `Image alt text is set on ${withAlt} products`}; where it is not set, nothing describes the image, so never describe a product image from a web search. `
  + 'The site menu (links such as Pringles, Batteries and cables, Lighters and gas) is on every page and is not part of any product. '
  + (site.source === 'odoo'
    ? 'WHERE TO FIX: this shop is filled from Odoo by the Odoo connector app. Fix names, prices, descriptions, images and stock in Odoo; an edit made in Shopify is overwritten at the next sync. The Unit Price box is worked out by the website theme from the name. '
    : 'WHERE TO FIX: this shop\'s SKUs are Ostendo item codes plus a unit (1670_Bag); fix names and prices at their source, not in Shopify. ')
  + 'inSource is the matching record in that system and sourceDifferences lists anything that does not match. '
  + (site.source === 'odoo' ? 'Clearance listings (SKU ending -CLR) are made on the website only and are not meant to be in Odoo: never report them as missing from Odoo.' : '');

/**
 * input: { site, query, product, check, inStock, limit }
 *   product: a product link, handle or exact SKU, read fresh.   query: words to find in title, brand, type, SKU or tags.
 *   check: "listings" lists products with a problem a customer could see.   With neither: a summary of the shop.
 */
export async function websiteProducts(input = {}) {
  const key = String(input.site || 'worthyproducts').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[^a-z.]/g, '');
  const ALIAS = { worthyproducts: 'worthyproducts', 'worthyproducts.nz': 'worthyproducts', wp: 'worthyproducts', north: 'worthyproducts',
    dutchrusk: 'dutchrusk', 'dutchrusk.co.nz': 'dutchrusk', dr: 'dutchrusk', south: 'dutchrusk' };
  const site = SHOP_SITES[ALIAS[key]];
  if (!site) throw new Error('site must be worthyproducts (worthyproducts.nz) or dutchrusk (dutchrusk.co.nz). worthy.nz is the company site and has no shop.');
  const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 50);

  // One product, read fresh (the .json has every field but no stock; the .js page data has stock)
  if (input.product) {
    const h = handleFrom(input.product);
    let raw = null, at = Date.now(), total = null, withAltAll = null;
    if (h) {
      const [d, js] = await Promise.all([getJson(`${site.url}/products/${h}.json`), getJson(`${site.url}/products/${h}.js`).catch(() => null)]);
      if (d?.product) {
        const avail = new Map((js?.variants || []).map((v) => [String(v.id), v.available === true]));
        raw = { ...d.product, variants: (d.product.variants || []).map((v) => ({ ...v, available: avail.get(String(v.id)) ?? null })) };
      }
    }
    if (!raw) {
      const all = await readAll(site);
      const sku = String(input.product).trim().toLowerCase();
      raw = all.products.find((x) => (x.variants || []).some((v) => String(v.sku || '').toLowerCase() === sku)) || null;
      at = all.at; total = all.products.length; withAltAll = all.products.filter((x) => (x.images || []).some((i) => String(i.alt || '').trim())).length;
    }
    if (!raw) return { site: site.name, found: false, note: `No published product on ${site.name} matches "${input.product}". Try query with a few words of the name.` };
    const { list, sourceNote } = await withSource(site, [shape(site, raw, true)]);
    return { site: site.name, product: list[0], ...(sourceNote ? { sourceNote } : {}), basis: BASIS(site, at, total, withAltAll) };
  }

  const { products, at } = await readAll(site);
  const withAlt = products.filter((x) => (x.images || []).some((i) => String(i.alt || '').trim())).length;
  const basis = BASIS(site, at, products.length, withAlt);

  if (String(input.check || '').toLowerCase().startsWith('listing')) {
    const { list, sourceNote } = await withSource(site, products.map((p) => shape(site, p)));
    const where = site.source === 'odoo' ? 'Odoo' : 'Ostendo';
    const GROUPS = [
      ['priceZero', 'Priced $0.00', /price is \$0 /],
      ['noImage', 'No product image', /no product image/],
      ['priceDiffersFromSource', `Price differs from ${where}`, /sales price \$/],
      ['duplicateCode', `Same product code on more than one live product in ${where}`, /is used by \d+ live products/],
      ['belowCost', `Site price below ${where} cost`, /is BELOW Odoo cost/],
      ['lowMargin', `Site price under 10% margin on ${where} cost`, /gives only/],
      ['stockDiffers', `Stock on the site does not match ${where} on hand`, /on the site but .* on hand/],
      ['notInSource', `Not a product code in ${where}`, /is not a product code/],
      ['archivedInSource', `Archived or not for sale in ${where} but still on the site`, /archived|not marked "can be sold"/],
      ['oddUnitPrice', 'Unit price under $0.10 (title says a carton, price looks like one item)', /unit price shown/],
      ['noDescription', 'No description', /no description/],
    ];
    const byProblem = {};
    for (const [id, label] of GROUPS) byProblem[id] = { label, count: 0, products: [] };
    const PER_GROUP = 60;
    for (const x of list) {
      const raw = products.find((p) => p.handle === x.handle);
      const issues = [...(listingIssues(site, raw)?.issues || []), ...(x.sourceDifferences || [])];
      for (const [id, , re] of GROUPS) {
        const hit = issues.find((i) => re.test(i));
        if (!hit) continue;
        const g = byProblem[id];
        g.count++;
        if (g.products.length < PER_GROUP) g.products.push({ title: x.title, sku: x.sku, url: x.url, priceExGst: x.priceExGst, inStock: x.inStock, detail: hit,
          ...(x.inSource && id === 'priceDiffersFromSource' ? { sourcePriceExGst: x.inSource.salesPriceExGst } : {}) });
      }
    }
    for (const g of Object.values(byProblem)) if (g.count > g.products.length) g.more = g.count - g.products.length;
    const clearance = list.filter((x) => isClearanceSku(x.sku)).length;
    if (sourceNote) for (const id of ['priceDiffersFromSource', 'duplicateCode', 'belowCost', 'lowMargin', 'stockDiffers', 'notInSource', 'archivedInSource']) delete byProblem[id];
    return {
      site: site.name, productsChecked: products.length, imageAltTextSetOn: withAlt,
      ...(site.source === 'odoo' ? { clearanceListings: `${clearance} website-only clearance listings (SKU ending -CLR). They are not meant to be in Odoo, so they are never compared with Odoo or reported as missing; do not raise that as a problem.` } : {}),
      byProblem, ...(sourceNote ? { sourceNote } : {}), basis: `${basis} Every group lists all its products up to ${PER_GROUP}; a product can be in more than one group.`,
    };
  }

  const q = words(input.query);
  let list = q.length ? products.filter((p) => { const h = haystack(p); return q.every((w) => h.includes(w)); }) : products;
  if (input.inStock === true) list = list.filter((p) => (p.variants || []).some((v) => v.available));
  if (input.inStock === false) list = list.filter((p) => !(p.variants || []).some((v) => v.available));
  if (!q.length && input.inStock == null) {
    const inStock = products.filter((p) => (p.variants || []).some((v) => v.available)).length;
    const byType = {};
    for (const p of products) byType[p.product_type || '(none)'] = (byType[p.product_type || '(none)'] || 0) + 1;
    return { site: site.name, business: site.business, productsPublished: products.length, inStock, outOfStock: products.length - inStock,
      byType: Object.entries(byType).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([type, n]) => ({ type, products: n })),
      newest: [...products].sort((a, b) => String(b.published_at).localeCompare(String(a.published_at))).slice(0, 10).map((p) => shape(site, p)),
      basis };
  }
  const { list: shown, sourceNote } = await withSource(site, list.slice(0, limit).map((p) => shape(site, p)));
  return { site: site.name, matches: list.length, products: shown, more: Math.max(0, list.length - limit), ...(sourceNote ? { sourceNote } : {}), basis };
}
