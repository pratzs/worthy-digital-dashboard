    /* --- PACK QTY DETECTION (7 Dec 2026, same rules as lib/packSize.js in worthy-digital-dashboard) ---
       A number followed by a measure (g, kg, ml, l, mm, cm, m, oz) is never a count, so FUNPACK 154G,
       SHAREPACK 180G, 1X500G, 760X870MM and 44X5M no longer become 154, 180, 500, 760 or 44 units. */
    function worthyPackQty(rawTitle) {
      var MEASURE = '(?:kg|gms?|grams?|gr|g|mls?|ml|ltrs?|litres?|liters?|lt|l|mm|cm|m|oz|")';
      var WEIGHT_VOL = new RegExp('^\\s*' + MEASURE + '(?![a-z])', 'i');
      var LENGTH = /^\s*(?:mm|cm|m)(?![a-z])/i;
      var t = String(rawTitle || '').toLowerCase().replace(/\s+/g, ' ');
      var axb = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/g, m, pairs = [], i, p;
      while ((m = axb.exec(t))) pairs.push({ a: Number(m[1]), b: Number(m[2]), rest: t.slice(m.index + m[0].length) });
      for (i = 0; i < pairs.length; i++) { p = pairs[i]; if (p.a === 1 && Number.isInteger(p.b) && p.b > 1 && !WEIGHT_VOL.test(p.rest)) return p.b; }
      if ((m = t.match(new RegExp('\\d+(?:\\.\\d+)?\\s*(?:kg|gms?|grams?|g|mls?|ml|l)\\s*x\\s*(\\d+)(?![\\d.])(?!\\s*' + MEASURE + '(?![a-z]))')))) return Number(m[1]);
      if ((m = t.match(/\b(\d+)\s*(?:bags?|packs?|packets?|pkts?|boxes|units?|bars?|tubs?)\s*(?:per|a|\/)\s*(?:shipper|carton|ctn|case|box|outer)\b/))) return Number(m[1]);
      if ((m = t.match(/x\s*(\d+)\s*(?:bags?|packets?|pkts?|boxes|units?|tubs?|bottles?|cans?|jars?|tins?)\b/))) return Number(m[1]);
      for (i = 0; i < pairs.length; i++) {
        p = pairs[i];
        if (!(p.a > 1 && Number.isInteger(p.a)) || LENGTH.test(p.rest) || /^\s*rolls?\b/.test(p.rest)) continue;
        if (WEIGHT_VOL.test(p.rest)) return p.a;
        if (p.a <= 48) return p.a;
      }
      if ((m = t.match(new RegExp('\\b(?:ctn|carton|case|tray)\\s*(?:of\\s*)?(\\d+)(?![\\d.])(?!\\s*' + MEASURE + '(?![a-z]))')))) return Number(m[1]);
      if ((m = t.match(/\b(\d+)\s*(?:ctns?|cartons?|cases?|trays?)\b/))) return Number(m[1]);
      return 1;
    }
    let packQty = 1;
    // A. Pack count sent from Odoo, when the theme has one
    if (priceEl.dataset.packCount) {
       packQty = parseFloat(priceEl.dataset.packCount);
    }
    // B. Otherwise from the product name
    else {
      packQty = worthyPackQty(title);
    }
