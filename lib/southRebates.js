/**
 * Rebates given to customers, Dutch Rusk / Worthy Products South (Ostendo), 9 Dec 2026.
 *
 * Method (IFRS 15 / ASC 606: a customer rebate is variable consideration that reduces revenue in the period of the sale, accrued
 * as the sales happen and trued up to the claims):
 *   ACCRUED = the agreed rate x the customer's product sales, day by day. Weeks, months and the year are sums of the same days,
 *             so they always agree. Customers with no agreed rate (one-off promotions: Mitre 10, Mars, Nestle, small claims)
 *             count on the day they were posted.
 *   POSTED  = what Ostendo actually holds as REBATE credit lines (non-stock lines, LINECODE REBATE), net of reversals. A claim is
 *             usually posted at the end of the month or in the first week of the next, so posted is lumpy by week.
 *   Difference (accrued minus posted) = still to be claimed (or over-claimed if negative).
 * Agreed rates: Lakmal, 9 Dec 2026. Ostendo does not store them and does not link a claim to the invoices that earned it.
 * Read-only SQL, one shared copy for 30 minutes.
 */
import { ostendoSql, q, nzToday } from '@/lib/ostendo';
import { STOCK_LINE } from '@/lib/ostendoFy';
import { readWeeks } from '@/lib/odooWeeksCache';

/* Percent of the customer's product sales (ex GST). Matched on the start of the Ostendo head-office customer name. */
export const REBATE_RATES = [
  { match: /^night n day/i, label: 'Night n Day', pct: 3.5 },
  { match: /^foodstuffs south island/i, label: 'Foodstuffs South Island', pct: 2.5 },
  { match: /^red circle/i, label: 'Red Circle', pct: 3 },
  { match: /^wholesale distributors/i, label: 'Wholesale Distributors', pct: 6 },
  { match: /^csb group/i, label: 'CSB Group', pct: 3 },
];
const rateOf = (name) => REBATE_RATES.find((r) => r.match.test(String(name || '').trim())) || null;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => Number(v) || 0;
const pct = (a, b) => (b > 0 ? Math.round((Math.abs(a) / b) * 1000) / 10 : null);
const dayKey = (d) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(d || '')); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : String(d || '').slice(0, 10); };
const mondayOf = (iso) => { const t = new Date(`${iso}T00:00:00Z`); const dow = (t.getUTCDay() + 6) % 7; return new Date(t.getTime() - dow * 86400000).toISOString().slice(0, 10); };

async function compute(from, to) {
  const [claims, sales] = await Promise.all([
    ostendoSql(`SELECT h.INVOICEDATE AS D, TRIM(h.CUSTOMER) AS C, l.EXTENDEDNETTPRICE AS AMT, h.INVOICENUMBER AS N, h.INVOICEORCREDIT AS T,
        TRIM(h.SYSUSERCREATED) AS U, h.SYSDATECREATED AS CD, TRIM(l.LINEDESCRIPTION) AS DS, TRIM(h.CREDITREASON) AS CR, TRIM(h.SALESPERSON) AS SP, TRIM(h.DELIVERYCUSTOMER) AS DC
      FROM SALESINVOICELINES l JOIN SALESINVOICEHEADER h ON h.INVOICENUMBER = l.INVOICENUMBER
      WHERE NOT (${STOCK_LINE}) AND h.INVOICEDATE BETWEEN ${q(from)} AND ${q(to)}`, 90000),
    ostendoSql(`SELECT h.INVOICEDATE AS D, TRIM(h.CUSTOMER) AS C, TRIM(h.SALESPERSON) AS SP, TRIM(h.DELIVERYCUSTOMER) AS DC, SUM(l.EXTENDEDNETTPRICE) AS REV
      FROM SALESINVOICELINES l JOIN SALESINVOICEHEADER h ON h.INVOICENUMBER = l.INVOICENUMBER
      WHERE ${STOCK_LINE} AND h.INVOICEDATE BETWEEN ${q(from)} AND ${q(to)} GROUP BY 1, 2, 3, 4`, 90000),
  ]);
  return { from, to, generatedAt: new Date().toISOString(),
    claims: claims.map((r) => [dayKey(r.D), String(r.C || '').trim(), num(r.AMT), String(r.N || '').trim(), String(r.T || '').trim(), String(r.U || '').trim(), dayKey(String(r.CD || '').split(' ')[0]), String(r.DS || '').trim(), String(r.CR || '').trim(), String(r.SP || '').trim(), String(r.DC || '').trim()]),
    sales: sales.map((r) => [dayKey(r.D), String(r.C || '').trim(), num(r.REV), String(r.SP || '').trim(), String(r.DC || '').trim()]) };
}

async function raw(from, to) {
  const { payload } = await readWeeks('sr4', `${from}_${to}`, () => compute(from, to), { freshMs: to >= nzToday() ? 30 * 60000 : 6 * 3600000 });
  return payload;
}

/** Day -> { accrued, posted } as positive dollars GIVEN BACK, plus per-customer totals. */
function build(d, closedTo = '9999-12-31') {
  const days = new Map(), cust = new Map(), byRep = new Map(), byStore = new Map();
  const addTo = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  const addRep = (day, sp, v) => { if (!byRep.has(day)) byRep.set(day, new Map()); addTo(byRep.get(day), sp, v); };
  const day = (k) => { if (!days.has(k)) days.set(k, { accrued: 0, posted: 0 }); return days.get(k); };
  const c = (name) => { if (!cust.has(name)) cust.set(name, { name, sales: 0, accrued: 0, accruedClosed: 0, posted: 0, lines: 0, last: '' }); return cust.get(name); };
  for (const [k, name, rev, sp, dc] of d.sales) {
    const cu = c(name); cu.sales += rev;
    const rt = rateOf(name);
    if (rt) { const a = rev * rt.pct / 100; addRep(k, sp, a); addTo(byStore, dc || name, a); day(k).accrued += a; cu.accrued += a; if (k <= closedTo) cu.accruedClosed += a; cu.rate = rt.pct; }
  }
  for (const [k, name, amt, , , , , , , sp, dc] of d.claims) {
    const given = -amt, cu = c(name);
    day(k).posted += given; cu.posted += given; cu.lines += 1; if (k > cu.last) cu.last = k;
    if (!rateOf(name)) { addRep(k, sp, given); addTo(byStore, dc || name, given); day(k).accrued += given; cu.accrued += given; cu.accruedClosed += given; }   // one-off promotion: counts when posted
  }
  return { days, cust, byRep, byStore };
}

/** For lib/ostendoFy.js: accrued rebates as positive dollars for [from, to]: by day, and by day then salesperson code (the
    person who sold what earned the rebate; a one-off claim goes to the person on its document), so reps add up to the company. */
export async function southAccrual(from, to) {
  const today = nzToday(); if (to > today) to = today;
  const { days, byRep } = build(await raw(from, to));
  return { days: new Map([...days].map(([k, v]) => [k, v.accrued])), byRep };
}

/** For lib/southCustomers.js: accrued rebates by delivery store (the shop), positive dollars, for [from, to]. */
export async function southAccruedByStore(from, to) {
  const today = nzToday(); if (to > today) to = today;
  return build(await raw(from, to)).byStore;
}

/** Day totals only. */
export async function southAccruedDays(from, to) {
  const today = nzToday(); if (to > today) to = today;
  const { days } = build(await raw(from, to));
  return new Map([...days].map(([k, v]) => [k, v.accrued]));
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** One row per rebate line with who created it, and the things worth a second look. */
function documents(d) {
  const docs = d.claims.map(([day, cust, amt, no, type, user, created, descr, reason]) => ({ day, cust, amt: r2(-amt), no, type, user: user || '(not recorded)', created, descr, reason, flags: [] }));
  const used = new Set();
  /* A credit and an invoice for the same customer and amount (a cent apart is allowed) cancel: the rebate was reversed. */
  for (let i = 0; i < docs.length; i++) for (let j = i + 1; j < docs.length; j++) {
    const a = docs[i], b = docs[j];
    if (used.has(i) || used.has(j) || a.cust !== b.cust || a.type === b.type) continue;
    if (Math.abs(a.amt + b.amt) <= 0.011 && Math.abs(a.amt) > 0.5) { used.add(i); used.add(j); a.flags.push({ kind: 'reversed', text: `reversed by ${b.no}` }); b.flags.push({ kind: 'reversed', text: `reverses ${a.no}` }); }
  }
  /* The same amount twice for one customer within 14 days, neither reversed. */
  for (let i = 0; i < docs.length; i++) for (let j = i + 1; j < docs.length; j++) {
    const a = docs[i], b = docs[j];
    if (used.has(i) || used.has(j) || a.cust !== b.cust || a.type !== b.type || Math.abs(a.amt) < 50) continue;
    if (Math.abs(a.amt - b.amt) <= 0.011 && Math.abs(daysBetween(a.day, b.day)) <= 14) { a.flags.push({ kind: 'duplicate', text: `same amount as ${b.no} (${b.day})` }); b.flags.push({ kind: 'duplicate', text: `same amount as ${a.no} (${a.day})` }); }
  }
  for (const x of docs) if (x.created && daysBetween(x.day, x.created) > 10) x.flags.push({ kind: 'late', text: `created ${daysBetween(x.day, x.created)} days after its date` });
  return docs.sort((a, b) => (a.day < b.day ? 1 : -1));
}

export async function southRebates(from, to) {
  const today = nzToday(); if (to > today) to = today;
  const d = await raw(from, to);
  /* Claims are posted after the sales that earned them (month end, or the first week of the next month), so earned is only compared
     with posted up to the end of the last COMPLETE month; the month in progress has not been claimed yet. */
  const eom = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
  const closedTo = to === eom(to.slice(0, 7)) ? to : eom(new Date(Date.parse(`${to.slice(0, 7)}-01T00:00:00Z`) - 86400000).toISOString().slice(0, 7));
  const { days, cust } = build(d, closedTo);
  const mSales = new Map(), wSales = new Map();
  for (const [k, , rev] of d.sales) { const m = k.slice(0, 7); mSales.set(m, (mSales.get(m) || 0) + rev); const w = mondayOf(k); wSales.set(w, (wSales.get(w) || 0) + rev); }
  const mAgg = new Map(), wAgg = new Map();
  for (const [k, v] of days) {
    const m = k.slice(0, 7), w = mondayOf(k);
    const a = mAgg.get(m) || { accrued: 0, posted: 0 }; a.accrued += v.accrued; a.posted += v.posted; mAgg.set(m, a);
    const b = wAgg.get(w) || { accrued: 0, posted: 0 }; b.accrued += v.accrued; b.posted += v.posted; wAgg.set(w, b);
  }
  const row = (key, agg, sales, extra) => ({ ...extra, key, accrued: r2(agg.accrued), posted: r2(agg.posted), toClaim: r2(agg.accrued - agg.posted),
    sales: r2(sales), pct: pct(agg.accrued, sales) });
  const customers = [...cust.values()].filter((x) => Math.abs(x.accrued) + Math.abs(x.posted) >= 0.005)
    .map((x) => ({ name: x.name, ratePct: x.rate ?? null, sales: r2(x.sales), accrued: r2(x.accrued), posted: r2(x.posted), toClaim: r2(x.accruedClosed - x.posted), earnedClosed: r2(x.accruedClosed),
      pctOfSales: pct(x.accrued, x.sales), postedPct: pct(x.posted, x.sales), lines: x.lines, lastClaim: x.last }))
    .sort((a, b) => b.accrued - a.accrued);
  const tot = customers.reduce((t, x) => ({ accrued: t.accrued + x.accrued, posted: t.posted + x.posted }), { accrued: 0, posted: 0 });
  const totalSales = [...mSales.values()].reduce((t, v) => t + v, 0);
  return { company: 'south', companyName: 'Worthy Products South (Dutch Rusk)', source: 'Ostendo', from, to, generatedAt: d.generatedAt,
    accrued: r2(tot.accrued), posted: r2(tot.posted), closedTo, earnedClosed: r2(customers.reduce((t, x) => t + x.earnedClosed, 0)), toClaim: r2(customers.reduce((t, x) => t + x.earnedClosed, 0) - tot.posted), sales: r2(totalSales), pct: pct(tot.accrued, totalSales),
    rates: REBATE_RATES.map((r) => ({ customer: r.label, pct: r.pct })),
    customers,
    documents: (() => { const all = documents(d).filter((x) => x.day >= from && x.day <= to); return all; })(),
    creators: (() => { const m = new Map(); for (const x of documents(d).filter((y) => y.day >= from && y.day <= to)) { const c = m.get(x.user) || { user: x.user, lines: 0, given: 0, flagged: 0 }; c.lines++; c.given += x.amt; if (x.flags.some((f) => f.kind !== 'reversed')) c.flagged++; m.set(x.user, c); } return [...m.values()].map((c) => ({ ...c, given: r2(c.given) })).sort((a, b) => b.lines - a.lines); })(),
    months: [...mAgg.keys()].sort().map((k) => row(k, mAgg.get(k), mSales.get(k) || 0)),
    weeks: [...wAgg.keys()].sort().map((k) => row(k, wAgg.get(k), wSales.get(k) || 0, { from: k })),
    note: 'Accrued = the agreed rate x the customer\'s sales, as the sales happen (how IFRS 15 treats a rebate); one-off promotions count when posted. Posted = what Ostendo holds as rebate credit lines. The difference is still to be claimed (or over-claimed). Rates from Lakmal, 9 Dec 2026.' };
}
