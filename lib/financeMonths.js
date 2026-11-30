/**
 * MONTHS WHERE FINANCE'S OWN GROSS PROFIT IS THE FIGURE (Dutch Rusk / Worthy Products South), 30 Nov 2026.
 *
 * June 2026: on 16 June a purchase price variance set Maltesers (414583) to the carton cost ($42.27) instead of the unit
 * cost ($3.52), and every stock movement after that pushed Ostendo's average cost up (to $16.66 by 25 June) for that and
 * about 85 other items. Invoices from about 11 June to 5 July took the inflated costs, and Ostendo keeps only that one
 * cost per invoice line, so the true June margin cannot be rebuilt from Ostendo: it reads 5.1% raw, 16.1% after the
 * dashboard's impossible-cost rule. The head of finance corrected June himself; his MTD sales rep report (30 Jun 2026)
 * has the same sales to the dollar and gross profit $301,716 (19.8%). Pratham's rule (13 Oct 2026): use finance's logic.
 *
 * So for these months the gross profit, total and per rep, is finance's. Sales are not touched. It applies only while
 * Ostendo's sales for the month (and for each rep) still equal finance's to within $5; if Ostendo's figures change, the
 * dashboard goes back to its own calculation rather than mix the two. Weeks inside the month keep Ostendo's own costs.
 * May 2026 needs nothing: Ostendo's recorded cost gives finance's $238,154 to the dollar.
 */
export const FINANCE_MONTHS = {
  '2026-06': {
    source: "Head of finance, MTD sales rep report, 30 Jun 2026",
    revenue: 1524873, grossProfit: 301716,
    reps: {   // base Ostendo rep code: [sales, gross profit]
      '410': [95516, 21543], '420': [92448, 17909], '430': [186050, 40971], '450': [614594, 116994],
      '460': [111042, 26882], '470': [140293, 25578], '490': [283736, 51585], '461': [1195, 254],
    },
  },
};

const r2 = (v) => Math.round(v * 100) / 100;
const close = (a, b) => Math.abs((Number(a) || 0) - b) <= 5;
const baseCodes = (code) => String(code || '').split(/,\s*/).map((c) => c.trim().replace(/-\d+$/, '')).filter(Boolean);

/** Sets a row's gross profit to `gp`, keeping its sales; cost follows. Returns the change in gross profit. */
function setGp(row, gp) {
  const before = Number(row.grossProfit) || 0;
  row.suspectRevenue = 0; row.suspectCost = 0;          // finance counts every line, at its corrected cost
  row.marginRevenue = r2(row.revenue);
  row.grossProfit = r2(gp);
  row.marginCost = r2(row.revenue - gp);
  row.cost = row.marginCost;
  row.marginPct = row.revenue > 0 ? Math.round((gp / row.revenue) * 1000) / 10 : null;
  row.marginPctExSuspect = row.marginPct;
  row.financeSupplied = true;
  return row.grossProfit - before;
}
/** Adds a change in gross profit (and the matching change in counted sales) to a total row. */
function shift(row, dGp, dRev, dCost = 0) {
  if (dCost) row.cost = r2((Number(row.cost) || 0) + dCost);   // keep sales - cost = gross profit on totals too
  row.grossProfit = r2((Number(row.grossProfit) || 0) + dGp);
  row.marginRevenue = r2((Number(row.marginRevenue) || 0) + dRev);
  row.marginCost = r2(row.marginRevenue - row.grossProfit);
  row.marginPct = row.marginRevenue > 0 ? Math.round((row.grossProfit / row.marginRevenue) * 1000) / 10 : null;
}

/** Applies finance's months to a South year payload (lib/ostendoFy.js) in place. */
export function applyFinanceMonths(payload) {
  for (const [key, fin] of Object.entries(FINANCE_MONTHS)) {
    const m = (payload.months || []).find((x) => x.key === key && x.started);
    if (!m || !close(m.revenue, fin.revenue)) continue;
    const reps = payload.reps || [];
    const repMonth = (r) => (r.months || []).find((x) => x.key === key);
    // every rep with June sales must be in finance's list with the same sales, or nothing is changed
    const pairs = reps.map((r) => ({ r, rm: repMonth(r), f: baseCodes(r.code).map((c) => fin.reps[c]).find(Boolean) })).filter((p) => p.rm && Math.abs(p.rm.revenue || 0) > 0.5);
    if (pairs.some((p) => !p.f || !close(p.rm.revenue, p.f[0]))) continue;
    const dRevMonth = m.revenue - m.marginRevenue;
    const costBefore = Number(m.cost) || 0;
    const dMonth = setGp(m, fin.grossProfit);
    if (payload.totals) shift(payload.totals, dMonth, dRevMonth, m.cost - costBefore);
    for (const { r, rm, f } of pairs) {
      const dRev = rm.revenue - rm.marginRevenue;
      const rc = Number(rm.cost) || 0;
      const d = setGp(rm, f[1]);
      shift(r, d, dRev, rm.cost - rc);
      r.suspectRevenue = r2((r.suspectRevenue || 0) - dRev);
    }
    m.financeSource = fin.source;
  }
  // The same month as LAST year's comparison (viewing the next financial year): its prior figures are finance's too
  for (const [key, fin] of Object.entries(FINANCE_MONTHS)) {
    const nextKey = `${Number(key.slice(0, 4)) + 1}${key.slice(4)}`;
    const m = (payload.months || []).find((x) => x.key === nextKey);
    const p = m?.prior;
    if (!p || !close(p.revenue, fin.revenue)) continue;
    const dRev = p.revenue - (p.marginRevenue ?? p.revenue);
    const cb = Number(p.cost) || 0;
    const d = setGp(p, fin.grossProfit);
    if (payload.totals?.prior) shift(payload.totals.prior, d, dRev, p.cost - cb);
  }
  return payload;
}
