/**
 * What sets the margin, Worthy Products South / Dutch Rusk (Ostendo), 9 Dec 2026.
 *
 * Same card as Worthy Products North (lib/marginMix.js) and the same shape of answer, but built from Ostendo invoice lines on
 * exactly the basis of the Customer Margin card (lib/southCustomers.js) and the Dutch Rusk headline (lib/ostendoFy.js):
 * sales = stock product lines, cost = the line cost (item master where the line has none and that is safe), and the
 * "suspect" lines (no believable cost) are shown apart and left out of the margin. Ad hoc ZZZSTOCK lines whose cost was found
 * (lib/southAdhoc.js) count as ordinary lines.
 *
 * Each line falls in the first group that fits:
 *   No cost in Ostendo     a suspect line (left out of the margin)
 *   Credit notes (returns) a negative quantity
 *   Given free             no money charged
 *   Sold below cost        charged less than its cost
 *   Discount 20% or more / Discount under 20% / No discount   list price (CUSTOMERUNITPRICE) against the price charged
 *
 * Ostendo does not record clearance locations or best-before dates the way Odoo does, so those two groups do not exist
 * here. Rebates are non-product lines: they are their own group here and are taken off the margin (the company margin is AFTER rebates, 9 Dec 2026), and June 2026
 * (finance's own gross profit) is shown as Ostendo has it. Read-only SQL, shared copy for 30 minutes.
 */
import { ostendoSql, q, resolveRep, nzToday, EFF_UNIT_COST_H as EFF_UNIT_COST, ITEM_JOIN } from '@/lib/ostendo';
import { STOCK_LINE, SUSPECT } from '@/lib/ostendoFy';
import { adhocLines } from '@/lib/southAdhoc';
import { readWeeks } from '@/lib/odooWeeksCache';
import { FINANCE_MONTHS } from '@/lib/financeMonths';
import { southAccruedDays } from '@/lib/southRebates';

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pct = (gp, rev) => (rev > 0 ? Math.round((gp / rev) * 1000) / 10 : null);
const num = (v) => Number(v) || 0;

export const SOUTH_GROUPS = [
  { key: 'returns', label: 'Credit notes (returns)' },
  { key: 'free', label: 'Given free' },
  { key: 'below', label: 'Sold below cost' },
  { key: 'd20', label: 'Discount 20% or more' },
  { key: 'd1', label: 'Discount under 20%' },
  { key: 'list', label: 'No discount' },
  { key: 'rebates', label: 'Rebates and other non-product lines' },
  { key: 'finance', label: "Finance's cost correction (June 2026)" },
  { key: 'nocost', label: 'No cost in Ostendo' },
];

const LIST = 'l.INVOICEQTY * l.CUSTOMERUNITPRICE';
const LINE_COST = `l.INVOICEQTY * ${EFF_UNIT_COST}`;
const GRP = `CASE WHEN ${SUSPECT} THEN 'nocost'
  WHEN l.INVOICEQTY < 0 THEN 'returns'
  WHEN l.EXTENDEDNETTPRICE = 0 THEN 'free'
  WHEN l.EXTENDEDNETTPRICE < ${LINE_COST} THEN 'below'
  WHEN ${LIST} > 0 AND ${LIST} - l.EXTENDEDNETTPRICE >= ${LIST} * 0.2 THEN 'd20'
  WHEN ${LIST} - l.EXTENDEDNETTPRICE > 0.005 THEN 'd1'
  ELSE 'list' END`;
const DISC = `CASE WHEN l.INVOICEQTY > 0 AND ${LIST} > l.EXTENDEDNETTPRICE THEN ${LIST} - l.EXTENDEDNETTPRICE ELSE 0 END`;
const FROM_WHERE = (from, to) => `
      FROM SALESINVOICELINES l
      JOIN SALESINVOICEHEADER h ON h.INVOICENUMBER = l.INVOICENUMBER
      ${ITEM_JOIN}
      WHERE ${STOCK_LINE} AND h.INVOICEDATE BETWEEN ${q(from)} AND ${q(to)}`;

async function compute(from, to) {
  const [rows, losers, deepC, deepP, nocostP, adhoc, rebateRows] = await Promise.all([
    ostendoSql(`SELECT h.SALESPERSON AS SP, ${GRP} AS G, SUM(l.EXTENDEDNETTPRICE) AS REV, SUM(${LINE_COST}) AS COST, SUM(${DISC}) AS DISC, COUNT(*) AS N
      ${FROM_WHERE(from, to)} GROUP BY 1, 2`, 90000),
    ostendoSql(`SELECT l.LINECODE AS K, MAX(l.LINEDESCRIPTION) AS NM, SUM(l.EXTENDEDNETTPRICE) AS REV, SUM(${LINE_COST}) AS COST
      ${FROM_WHERE(from, to)} AND l.INVOICEQTY > 0 AND l.EXTENDEDNETTPRICE > 0 AND NOT (${SUSPECT}) AND l.EXTENDEDNETTPRICE < ${LINE_COST}
      GROUP BY 1`, 90000),
    ostendoSql(`SELECT TRIM(h.DELIVERYCUSTOMER) AS K, SUM(l.EXTENDEDNETTPRICE) AS REV, SUM(${LINE_COST}) AS COST, SUM(${DISC}) AS DISC
      ${FROM_WHERE(from, to)} AND l.INVOICEQTY > 0 AND l.EXTENDEDNETTPRICE > 0 AND NOT (${SUSPECT}) AND ${LIST} > 0 AND ${LIST} - l.EXTENDEDNETTPRICE >= ${LIST} * 0.2 AND l.EXTENDEDNETTPRICE >= ${LINE_COST}
      GROUP BY 1`, 90000),
    ostendoSql(`SELECT l.LINECODE AS K, MAX(l.LINEDESCRIPTION) AS NM, SUM(l.EXTENDEDNETTPRICE) AS REV, SUM(${LINE_COST}) AS COST, SUM(${DISC}) AS DISC
      ${FROM_WHERE(from, to)} AND l.INVOICEQTY > 0 AND l.EXTENDEDNETTPRICE > 0 AND NOT (${SUSPECT}) AND ${LIST} > 0 AND ${LIST} - l.EXTENDEDNETTPRICE >= ${LIST} * 0.2 AND l.EXTENDEDNETTPRICE >= ${LINE_COST}
      GROUP BY 1`, 90000),
    ostendoSql(`SELECT l.LINECODE AS K, MAX(l.LINEDESCRIPTION) AS NM, SUM(l.EXTENDEDNETTPRICE) AS REV, COUNT(*) AS N
      ${FROM_WHERE(from, to)} AND ${SUSPECT} GROUP BY 1`, 90000),
    adhocLines(from, to),
    // Rebates (and the other lines with no product), as the dashboard's footer counts them: not sales, taken off the margin here
    ostendoSql(`SELECT h.SALESPERSON AS SP, SUM(l.EXTENDEDNETTPRICE) AS REV, COUNT(*) AS N
      FROM SALESINVOICELINES l JOIN SALESINVOICEHEADER h ON h.INVOICENUMBER = l.INVOICENUMBER
      WHERE NOT (${STOCK_LINE}) AND h.INVOICEDATE BETWEEN ${q(from)} AND ${q(to)} GROUP BY 1`, 90000),
  ]);

  const groups = Object.fromEntries(SOUTH_GROUPS.map((g) => [g.key, { rev: 0, cost: 0, discount: 0, lines: 0 }]));
  const people = {};
  const person = (sp) => { const n = resolveRep(sp); return people[n] || (people[n] = { rev: 0, cost: 0, nocost: 0, nocostCost: 0, below: 0, discount: 0, deep: 0 }); };
  for (const r of rows) {
    const g = groups[r.G]; if (!g) continue;
    const rev = num(r.REV), cost = num(r.COST), disc = num(r.DISC);
    g.rev += rev; g.cost += cost; g.discount += disc; g.lines += num(r.N);
    const p = person(r.SP);
    p.rev += rev; p.cost += cost; p.discount += disc;
    if (r.G === 'nocost') { p.nocost += rev; p.nocostCost += cost; }
    if (r.G === 'below') p.below += cost - rev;
    if (r.G === 'd20') p.deep += rev;
  }
  for (const r of rebateRows) {
    const rev = num(r.REV); groups.rebates.rev += rev; groups.rebates.lines += num(r.N);
    const p = person(r.SP); p.rev += rev;
  }
  // Ad hoc lines whose cost was found come back into the margin as ordinary lines (as the headline does)
  for (const a of adhoc) {
    if (a.cost == null) continue;
    groups.nocost.rev -= a.revenue; groups.nocost.lines -= 1;
    groups.list.rev += a.revenue; groups.list.cost += a.cost; groups.list.lines += 1;
    const p = person(a.salesperson); p.nocost -= a.revenue; p.cost += a.cost;
  }
  const deep = (list) => list.map((r) => ({ name: String(r.NM || r.K || 'Unknown').trim(), revenue: num(r.REV), cost: num(r.COST), discount: num(r.DISC) }))
    .sort((a, b) => b.discount - a.discount).slice(0, 12);
  return { from, to, generatedAt: new Date().toISOString(), groups, people,
    losers: losers.map((r) => ({ name: String(r.NM || r.K).trim(), rev: num(r.REV), cost: num(r.COST) })),
    deepCustomers: deepC.map((r) => ({ name: String(r.K || 'No customer').trim(), revenue: num(r.REV), cost: num(r.COST), discount: num(r.DISC) })).sort((a, b) => b.discount - a.discount).slice(0, 12),
    deepProducts: deep(deepP),
    nocostProducts: nocostP.map((r) => ({ name: String(r.NM || r.K).trim(), rev: num(r.REV), lines: num(r.N) })) };
}

async function raw(from, to) {
  const { payload } = await readWeeks('sm2', `${from}_${to}`, () => compute(from, to), { freshMs: to >= nzToday() ? 30 * 60000 : 6 * 3600000 });
  return payload;
}

/** `from`, `to`: ISO dates. Same shape as lib/marginMix.js marginMix(). */
export async function southMix(from, to) {
  const today = nzToday(); if (to > today) to = today;
  const d = await raw(from, to);
  // June 2026: finance's own gross profit is the headline's figure (lib/financeMonths.js). Where the period covers the whole
  // month and Ostendo's sales still equal finance's, the month's lines with no cost come back into the base and its cost
  // becomes finance's, shown as one row so everything still adds up and matches the Overview.
  const G = JSON.parse(JSON.stringify(d.groups));   // a copy: the saved one is shared
  /* Rebates on the same accrual basis as the headline (agreed rate x the customer's sales, lib/southRebates.js), not the claims
     posted in these dates. If the accrual cannot be read, the posted ones stand. */
  try { let a = 0; for (const [k, v] of await southAccruedDays(d.from, to)) if (k >= d.from && k <= to) a += v; G.rebates = { ...G.rebates, rev: -a }; } catch { /* posted */ }
  const fin = { rev: 0, cost: 0 };
  for (const [key, f] of Object.entries(FINANCE_MONTHS)) {
    const start = `${key}-01`, end = new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7), 0)).toISOString().slice(0, 10);
    if (!(d.from <= start && to >= end)) continue;
    const m = (await raw(start, end).catch(() => null))?.groups;
    if (!m) continue;
    const mrev = ['returns', 'free', 'below', 'd20', 'd1', 'list', 'nocost'].reduce((t, k) => t + m[k].rev, 0);
    if (Math.abs(mrev - f.revenue) > 5) continue;
    const mcost = ['returns', 'free', 'below', 'd20', 'd1', 'list'].reduce((t, k) => t + m[k].cost, 0);
    fin.rev += m.nocost.rev; fin.cost += (mrev - f.grossProfit) - mcost;
  }
  G.finance = { rev: fin.rev, cost: fin.cost, discount: 0, lines: 0 };
  G.nocost = { ...G.nocost, rev: G.nocost.rev - fin.rev };
  let rev = 0, cost = 0, discount = 0;
  for (const g of Object.values(G)) { rev += g.rev; cost += g.cost; discount += g.discount; }
  const uncosted = G.nocost.rev, nocostCost = G.nocost.cost;
  const crev = rev - uncosted, ccost = cost - nocostCost;
  const all = pct(crev - ccost, crev);
  const effect = (r0, c0) => { const r = crev - r0, c = ccost - c0; const without = pct(r - c, r); return without == null || all == null ? null : Math.round((without - all) * 10) / 10; };
  const share = (v) => (rev > 0 ? Math.round((v / rev) * 1000) / 10 : 0);
  const groups = SOUTH_GROUPS.filter(({ key }) => key !== 'finance' || G.finance.rev !== 0 || G.finance.cost !== 0).map(({ key, label }) => {
    const g = G[key];
    if (key === 'nocost') return { key, label, revenue: r2(g.rev), cost: r2(g.cost), grossProfit: null, marginPct: null, share: share(g.rev), discount: r2(g.discount), lines: g.lines, pullPts: null };
    return { key, label, revenue: r2(g.rev), cost: r2(g.cost), grossProfit: r2(g.rev - g.cost), marginPct: g.rev > 0 ? pct(g.rev - g.cost, g.rev) : null,
      share: share(g.rev), discount: r2(g.discount), lines: g.lines, pullPts: effect(g.rev, g.cost) };
  });
  const people = Object.entries(d.people).map(([name, p]) => { const pc = p.rev - p.nocost, pk = p.cost - p.nocostCost;
    return { name, revenue: r2(p.rev), cost: r2(p.cost), grossProfit: r2(pc - pk), marginPct: pct(pc - pk, pc), clearance: 0, shortDated: 0, deepDiscount: r2(p.deep),
      belowCostLoss: r2(p.below), discount: r2(p.discount), share: share(p.rev), pullPts: effect(pc, pk) }; })
    .filter((p) => Math.abs(p.revenue) >= 0.5 || Math.abs(p.cost) >= 0.5).sort((a, b) => b.revenue - a.revenue);
  return { company: 'south', companyName: 'Worthy Products South (Dutch Rusk)', source: 'Ostendo', from: d.from, to, generatedAt: d.generatedAt,
    revenue: r2(rev), cost: r2(ccost), grossProfit: r2(crev - ccost), marginPct: all, costedRevenue: r2(crev), discount: r2(discount), groups, people,
    rebates: r2(G.rebates.rev), marginBeforeRebates: pct(crev - G.rebates.rev - ccost, crev - G.rebates.rev),
    losers: d.losers.map((l) => ({ name: l.name, revenue: r2(l.rev), cost: r2(l.cost), loss: r2(l.cost - l.rev), people: [] })).sort((a, b) => b.loss - a.loss).slice(0, 12),
    deepCustomers: d.deepCustomers.map((r) => ({ name: r.name, revenue: r2(r.revenue), discount: r2(r.discount), marginPct: pct(r.revenue - r.cost, r.revenue), people: [] })),
    deepProducts: d.deepProducts.map((r) => ({ name: r.name, revenue: r2(r.revenue), discount: r2(r.discount), marginPct: pct(r.revenue - r.cost, r.revenue), people: [] })),
    sisterSales: null, sisters: 0,
    nocostProducts: d.nocostProducts.filter((n) => Math.abs(n.rev) >= 0.005).map((n) => ({ name: n.name, revenue: r2(n.rev), lines: n.lines, people: [] }))
      .sort((a, b) => Math.abs(b.revenue) - Math.abs(a.revenue)).slice(0, 25) };
}
