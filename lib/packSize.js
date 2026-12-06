/**
 * How many sellable units a website product holds, read from its title (7 Dec 2026).
 *
 * worthyproducts.nz shows a "Unit Price" box on every product: price / units. Until 7 Dec its theme script read any number
 * after "pack" or inside "AxB" as the unit count, so a weight or a size became a count:
 *   "KITKAT MILK CHOC FUNPACK 154G"  $5.38 / 154  = $0.03 a unit   (154 is grams)
 *   "RUBBISH BAG 760X870MM ..."      $3.35 / 760  = $0.004         (760 is millimetres)
 *   "LOLLIPOP ... 9G 1X500G"         $4.60 / 500  = $0.009         (500 is grams)
 * Worthy Products only: dutchrusk.co.nz shows no unit price and its prices are per item on some products and per carton
 * on others ("x 12ct" means either), so nothing is worked out for Dutch Rusk.
 * ChatGPT read the $0.03 off the live site and reported it to management. The same rules now live here (for the connector's
 * website tool, lib/siteCatalog.js) and in the theme script (snippet unit-price, see docs/WEBSITE-PRODUCTS.md). Change both.
 *
 * Rules, first match wins. A number directly followed by a measure (g, kg, ml, l, mm, cm, m, oz, gram, litre, ") is never a count.
 *   1. "1xN"                         N  (1X12, 1X50, 1 X 50PCS; not 1X500G or 1X240ML)
 *   2. "<weight>xN"                  N  (QUICK EZE CHEWY STICK PACK 40GX32 = 32)
 *   3. "N bags per shipper/carton"   N
 *   4. "x N bags/packets/boxes..."   N  (5PKTS X 8 BAGS = 8)
 *   5. "AxB"                         A  when B is a weight or volume (12X50G), or when both are plain counts and A is 48 or
 *                                       under (4X12, 24X120). A length (760X870MM, 44X5M), a roll ("20X40 ROLL/CTN", priced
 *                                       per roll) or a first number over 48 (200X255, EFTPOS 57X38) is a size: no count.
 *   6. "ctn/carton/case/tray of N"   N  whole word only
 *   7. "N ctn/carton/case/tray"      N
 *   otherwise 1: the price shown is the price of one.
 * Never a count: FUNPACK 154G, SHAREPACK 180G, PARTY PACK 180G, "4 Pack 90g", "300PCS", "72's" (all one retail item).
 */
const MEASURE = '(?:kg|gms?|grams?|gr|g|mls?|ml|ltrs?|litres?|liters?|lt|l|mm|cm|m|oz|")';
const LENGTH = /^\s*(?:mm|cm|m)(?![a-z])/i;
const WEIGHT_VOL = new RegExp(`^\\s*${MEASURE}(?![a-z])`, 'i');
const MAX_CARTON_A = 48;

export function packQtyFromTitle(title) {
  const t = String(title || '').toLowerCase().replace(/\s+/g, ' ');
  const axb = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/g;
  let m;
  const pairs = [];
  while ((m = axb.exec(t))) pairs.push({ a: Number(m[1]), b: Number(m[2]), rest: t.slice(m.index + m[0].length) });
  // 1
  for (const p of pairs) if (p.a === 1 && Number.isInteger(p.b) && p.b > 1 && !WEIGHT_VOL.test(p.rest)) return p.b;
  // 2
  if ((m = t.match(new RegExp(`\\d+(?:\\.\\d+)?\\s*(?:kg|gms?|grams?|g|mls?|ml|l)\\s*x\\s*(\\d+)(?![\\d.])(?!\\s*${MEASURE}(?![a-z]))`)))) return Number(m[1]);
  // 3
  if ((m = t.match(/\b(\d+)\s*(?:bags?|packs?|packets?|pkts?|boxes|units?|bars?|tubs?)\s*(?:per|a|\/)\s*(?:shipper|carton|ctn|case|box|outer)\b/))) return Number(m[1]);
  // 4
  if ((m = t.match(/x\s*(\d+)\s*(?:bags?|packets?|pkts?|boxes|units?|tubs?|bottles?|cans?|jars?|tins?)\b/))) return Number(m[1]);
  // 5
  for (const p of pairs) {
    if (!(p.a > 1 && Number.isInteger(p.a)) || LENGTH.test(p.rest) || /^\s*rolls?\b/.test(p.rest)) continue;
    if (WEIGHT_VOL.test(p.rest)) return p.a;
    if (p.a <= MAX_CARTON_A) return p.a;
  }
  // 6
  if ((m = t.match(new RegExp(`\\b(?:ctn|carton|case|tray)\\s*(?:of\\s*)?(\\d+)(?![\\d.])(?!\\s*${MEASURE}(?![a-z]))`)))) return Number(m[1]);
  // 7
  if ((m = t.match(/\b(\d+)\s*(?:ctns?|cartons?|cases?|trays?)\b/))) return Number(m[1]);
  return 1;
}

/** Unit price ex GST from a shelf price ex GST, as the theme shows it. */
export function unitPrice(priceEx, title, packCount = null) {
  const n = Number(packCount) > 0 ? Number(packCount) : packQtyFromTitle(title);
  const p = Number(priceEx);
  return { units: n, unitEx: n > 0 && Number.isFinite(p) ? Math.round((p / n) * 100) / 100 : null };
}
