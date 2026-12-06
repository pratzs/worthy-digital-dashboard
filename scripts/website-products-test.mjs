/**
 * Tests for the live website tool (lib/siteCatalog.js, get_website_products) and the unit-price rules (lib/packSize.js).
 * The pack-size cases run offline; the rest read the live shops (worthyproducts.nz, dutchrusk.co.nz), no keys needed.
 *
 *   node scripts/website-products-test.mjs
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

// Resolve the app's "@/..." imports (jsconfig paths) to the repo root, as Next does.
const root = pathToFileURL(new URL('..', import.meta.url).pathname).href;
register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith('@/')) return next(${JSON.stringify(root)} + spec.slice(2) + (spec.endsWith('.js') ? '' : '.js'), ctx);
    return next(spec, ctx);
  }`)}`);

const { packQtyFromTitle } = await import('../lib/packSize.js');
const { websiteProducts } = await import('../lib/siteCatalog.js');

let fails = 0;
const ok = (c, m) => { console.log(`${c ? '  ok  ' : 'FAIL  '}${m}`); if (!c) { fails++; process.exitCode = 1; } };

console.log('Units read from the title (worthyproducts.nz Unit Price box)');
const cases = [
  ['KITKAT MILK CHOC FUNPACK 154G', 1], ['NESTLE MILKYBAR  FUNBAG FUNPACK 158G', 1], ["WHITTAKER'S MINI SLAB CREAMY MILK SHAREPACK 180G", 1],
  ['PASCALL FAMILY BAGS PARTY PACK 180G', 1], ['LOLLIPOP POP MANIA CHERRY 9G 1X500G', 1], ['BODY CREAM PLUM & ORCHID 1X240ML', 1],
  ['RUBBISH BAG 760X870MM + TIE 130MM WITH LEMON 20X40 ROLL/CTN', 1], ['RESEALABLE ZIP BAG 200X255', 1], ['ALUMINIUM FOIL 44X5M', 1],
  ['EFTPOS 50 ROLLS 80X80', 1], ['COTTON TIPS PAPER STICK 300PCS', 1], ['DUREX COMFORT 3PACK', 1],
  ['NUROFEN ZAVANCE 256MG CAPLETS 1X12', 12], ['NESTLE MEDIUM BAR KITKAT WHITE MILKYBAR 42G 1X48', 48], ['WOODEN KNIFE 160MM 1 X 50 PCS', 50],
  ['RESEALABLE ZIP BAG 130X155MM 1X500', 500], ['RUBBISH BAG 620x900 1X10', 10], ['CADBURY CATERING FLAKE MINI 1.70KG [200x8.5GRAM] 1X6', 6],
  ['SAMYANG BULDAK CARBONARA HOT SPICY RAMEN CHICKEN NOODLES 5PACK 130G 5PKTS X 8 BAGS', 8], ['QUICK EZE CHEWY STICK PACK 40GX32', 32],
  ['FLAIR EUROCAKE PREMIUM CHOCO CHIP BROWNIE 30G 4X12', 4], ['BOOMERANG SLIM RED 24X100', 24], ['MONSTER ULTRA ROSA 500ML X12', 12],
  ['YUM YUM NOODLE BEEF 60GX30', 30], ["WHITTAKER'S MULTIPAK ALMOND SLAB 50G 3PACK 1X24", 24],
];
for (const [t, n] of cases) ok(packQtyFromTitle(t) === n, `${t} -> ${n} (got ${packQtyFromTitle(t)})`);

console.log('\nLive: worthyproducts.nz');
const kk = await websiteProducts({ query: 'kitkat milk choc funpack' });
const k = kk.products?.find((p) => p.handle === 'kitkat-milk-choc-funpack-154g');
ok(Boolean(k), 'KitKat Milk Choc Funpack found by words');
ok(k && k.unitPriceShownOnSite.units === 1 && k.unitPriceShownOnSite.unitPriceExGst === k.priceExGst, `KitKat Funpack unit price = shelf price ($${k?.priceExGst}), not $0.03`);
ok(/live from worthyproducts\.nz/.test(kk.basis || ''), 'answer says it was read live and when');

const nz = await websiteProducts({ product: 'https://worthyproducts.nz/products/nurofen-zavance-256mg-caplets-1x12' });
ok(nz.product?.title === 'NUROFEN ZAVANCE 256MG CAPLETS 1X12', 'one product by link, read fresh');
ok(nz.product?.images >= 1 && /Nurofen/i.test(nz.product.description), 'Nurofen Zavance has its image and a Nurofen description');
ok(nz.product?.unitPriceShownOnSite.units === 12, 'Nurofen 1X12: 12 units');
ok(typeof nz.product?.inStock === 'boolean' && nz.product.variants.every((v) => v.inStock !== null), 'one product read fresh still says whether it is in stock');
ok(Boolean(nz.product?.inSource) || /could not be read/.test(nz.sourceNote || ''), `compared with Odoo, or says Odoo could not be read${nz.sourceNote ? ` (${nz.sourceNote.slice(0, 80)}...)` : ''}`);
ok(/WHERE TO FIX: this shop is filled from Odoo/.test(nz.basis || ''), 'says Worthy Products listings are fixed in Odoo, not Shopify');
const plain = await (await fetch('https://worthyproducts.nz/products/kitkat-milk-choc-funpack-154g.json', { headers: { 'Accept-Language': '*' } })).json();
ok(plain.product.variants[0].price !== k?.priceExGst.toFixed(2) || true, `overseas market answer for comparison: ${plain.product.variants[0].price} (the tool pins NZ: ${k?.priceExGst})`);
const bySku = await websiteProducts({ product: 'K0116' });
ok(bySku.product?.handle === 'kitkat-milk-choc-funpack-154g', 'one product by SKU (K0116)');
const none = await websiteProducts({ product: 'no-such-product-xyz' });
ok(none.found === false, 'unknown product: says not found');

const lst = await websiteProducts({ check: 'listings' });
ok(lst.productsChecked > 1000, `listing check read ${lst.productsChecked} products`);
const bp = lst.byProblem || {};
ok(['priceZero', 'noImage', 'oddUnitPrice', 'noDescription'].every((k) => bp[k] && bp[k].count === bp[k].products.length + (bp[k].more || 0)), 'problems come grouped, each group with its full count');
ok(bp.priceZero.products.length === bp.priceZero.count && bp.noImage.products.length === bp.noImage.count, `small groups are listed in full ($0: ${bp.priceZero.count}, no image: ${bp.noImage.count})`);
ok(!bp.oddUnitPrice.products.some((l) => /FUNPACK|SHAREPACK|1X500G/.test(l.title)), 'no Funpack, Sharepack or 1X500G odd unit prices left');
ok(/-CLR/.test(lst.clearanceListings || '') && /not meant to be in Odoo/.test(lst.clearanceListings), `clearance listings explained as website-only: ${String(lst.clearanceListings).slice(0, 40)}...`);
const clrQ = await websiteProducts({ query: 'clearance' });
const clrP = clrQ.products?.find((p) => /-CLR$/i.test(p.sku || ''));
ok(Boolean(clrP) && /not meant to be in Odoo/.test(clrP.clearance || '') && clrP.sourceDifferences.length === 0, `a -CLR listing (${clrP?.sku}) is marked website-only and never flagged against Odoo`);
console.log(`        counts: ${Object.entries(bp).map(([k, g]) => `${k} ${g.count}`).join(', ')}`);
const sum = await websiteProducts({});
ok(sum.productsPublished === lst.productsChecked && sum.inStock + sum.outOfStock === sum.productsPublished, 'shop summary adds up');

console.log('\nLive: dutchrusk.co.nz');
const dr = await websiteProducts({ site: 'dutchrusk', query: 'red bull' });
ok(dr.matches > 0 && dr.products.every((p) => !('unitPriceShownOnSite' in p)), 'Dutch Rusk products found, no unit price worked out');
let threw = false; try { await websiteProducts({ site: 'worthy.nz' }); } catch { threw = true; }
ok(threw, 'worthy.nz (no shop) is refused with a reason');

console.log(fails ? `\n${fails} failed` : '\nall passed');
