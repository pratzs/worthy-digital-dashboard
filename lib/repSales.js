/**
 * WHAT EACH SALES REP SOLD IN A MONTH OR DATE RANGE, AND HOW MUCH OF IT WAS CLEARANCE (3 Dec 2026).
 *
 * Asked as: "What did Chris sell in November, and how many items were clearance?" Used by the management connector
 * (tool get_rep_sales, any rep) and by a sales lead's connector (tool rep_sales, only the people on their own team).
 *
 * CLEARANCE RULE (Pratham, 3 Dec 2026): a sold invoice line whose margin is under 10%, or negative. A line is one
 * product on one invoice. Credit-note lines are classified the same way and come off, so figures are net of returns.
 * Lines with no cost recorded cannot be judged: they are counted in sales and shown apart as "no cost", never as clearance.
 *
 * SAME BASIS AS THE DASHBOARD
 *  - Worthy Products North (Odoo company 4): lib/salesBasis.js. Product lines on posted invoices less credit notes, before
 *    GST, freight never counted, sales to Dutch Rusk and Worthy Oceania left out, cost = the cost Odoo booked on the invoice
 *    (standard cost only where none was booked).
 *  - Worthy Products South / Dutch Rusk (Ostendo): lib/ostendoFy.js. Item-code lines, cost with the same self-healing
 *    fallbacks, lines whose cost cannot be real ("suspect") shown apart.
 * For a whole calendar month the sales, orders and margin are taken straight from the dashboard's own rep row (the same
 * cached year figures the Sales page reads), so they cannot differ; the clearance split comes from the invoice lines and is
 * reconciled to that row (the answer says how far apart they are, normally nothing).
 *
 * ODOO LOAD: one read per company and month, shared by everyone (lib/odooWeeksCache.js readWeeks: one reader at a time, last
 * good copy kept, a closed month kept for 6 hours). Never a read per viewer, never a sweep of Odoo by one question.
 */
import { readWeeks } from '@/lib/odooWeeksCache';
import { odooExec } from '@/lib/repData';
import { SISTER_IDS, NOT_FREIGHT } from '@/lib/salesBasis';
import { readFY } from '@/lib/odooFyCache';
import { handle as ostendoFyHandle, SUSPECT, STOCK_LINE } from '@/lib/ostendoFy';
import {
  ostendoSql, resolveRep, REP_NAMES, normaliseDate, nzToday, nzFinancialYear, q,
  EFF_UNIT_COST_H as EFF, ITEM_JOIN,
} from '@/lib/ostendo';
import { loadTeams, allReps } from '@/lib/repAccess';
import { adhocLines } from '@/lib/southAdhoc';

const NORTH = 4;
export const CLEARANCE_PCT = 10;
export const CLEARANCE_RULE = `Clearance = a sold invoice line (one product on one invoice) whose margin is under ${CLEARANCE_PCT}% or negative. Credit-note lines are judged the same way and come off, so figures are net of returns. Lines with no cost recorded cannot be judged: they count in sales and are shown as "noCost", never as clearance. Inside clearance, negativeMargin = lines sold below their cost (a loss), lowMargin0to10 = lines that made 0% to under 10%.`;
const MAX_MONTHS = 12;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const monthEnd = (m) => `${m}-${String(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/* A line is clearance when its margin is under 10% or negative. gp = sale - cost; written without dividing so a zero sale
   works, and mirrored for credit-note lines (negative sale, negative cost). */
export const isClearance = (sale, cost) => {
  const gp = sale - cost;
  if (sale > 0) return gp < (CLEARANCE_PCT / 100) * sale;
  if (sale < 0) return gp > (CLEARANCE_PCT / 100) * sale;
  return cost > 0;
};

/* Same loss test as isClearance but at zero: a line that sold below its cost. Always inside clearance. */
export const isLoss = (sale, cost) => {
  const gp = sale - cost;
  if (sale > 0) return gp < 0;
  if (sale < 0) return gp > 0;
  return cost > 0;
};
const blankDay = () => ({ ln: 0, s: 0, cost: 0, cs: 0, q: 0, o: 0, cr: 0, cl: { n: 0, q: 0, s: 0, c: 0, o: 0 }, ng: { n: 0, q: 0, s: 0, c: 0 }, nc: { n: 0, s: 0, q: 0 } });
const addInto = (acc, d) => {
  for (const k of ['ln', 's', 'cost', 'cs', 'q', 'o', 'cr']) acc[k] += d[k];
  for (const g of ['cl', 'ng', 'nc']) for (const k of Object.keys(acc[g])) acc[g][k] += d[g][k];
};
const dayOf = (rep, day) => { rep.days[day] ||= blankDay(); return rep.days[day]; };
const repOf = (reps, name) => (reps[name] ||= { days: {} });

// ── North (Odoo company 4) ─────────────────────────────────────────────────────────────────────
async function northPiece(month) {
  const exec = await odooExec();
  const from = `${month}-01`, to = monthEnd(month);
  const lineBase = [['move_id.company_id', '=', NORTH], ['move_id.state', '=', 'posted'], ['move_id.move_type', 'in', ['out_invoice', 'out_refund']],
    ['move_id.invoice_date', '>=', from], ['move_id.invoice_date', '<=', to], ['move_id.commercial_partner_id', 'not in', SISTER_IDS]];
  const moveDom = [['company_id', '=', NORTH], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']],
    ['invoice_date', '>=', from], ['invoice_date', '<=', to], ['commercial_partner_id', 'not in', SISTER_IDS]];
  const [prod, cogs, counts] = await Promise.all([
    exec('account.move.line', 'read_group', [[...lineBase, ['display_type', '=', 'product'], ['product_id', '!=', false], ...NOT_FREIGHT], ['balance:sum', 'quantity:sum'], ['move_id', 'product_id']], { lazy: false }, 120000),
    exec('account.move.line', 'read_group', [[...lineBase, ['display_type', '=', 'cogs'], ['account_id.code', '=like', '7%'], ['product_id', '!=', false]], ['balance:sum'], ['move_id', 'product_id']], { lazy: false }, 120000),
    exec('account.move', 'read_group', [moveDom, ['amount_untaxed_signed:sum'], ['invoice_date:day', 'invoice_user_id', 'move_type']], { lazy: false }, 90000),
  ]);
  // who sold each invoice, and when
  const ids = [...new Set(prod.map((r) => r.move_id && r.move_id[0]).filter(Boolean))];
  const info = new Map();
  for (let i = 0; i < ids.length; i += 1000) {
    for (const m of await exec('account.move', 'read', [ids.slice(i, i + 1000)], { fields: ['invoice_user_id', 'invoice_date', 'move_type'] }, 90000)) {
      info.set(m.id, { rep: m.invoice_user_id ? m.invoice_user_id[1] : 'Unassigned', day: String(m.invoice_date).slice(0, 10), refund: m.move_type === 'out_refund' });
    }
  }
  const cogsBy = new Map(cogs.map((r) => [`${r.move_id[0]}|${r.product_id[0]}`, Number(r.balance) || 0]));
  // standard cost only where Odoo booked none on that invoice line (salesBasis.js rule)
  const noBook = [...new Set(prod.filter((r) => !cogsBy.has(`${r.move_id[0]}|${r.product_id[0]}`)).map((r) => r.product_id[0]))];
  const std = new Map();
  for (let i = 0; i < noBook.length; i += 400) for (const p of await exec('product.product', 'read', [noBook.slice(i, i + 400)], { fields: ['standard_price'] })) std.set(p.id, Number(p.standard_price) || 0);
  const reps = {};
  const clOrders = new Map();   // rep|day -> Set of invoices with a clearance line
  for (const r of prod) {
    const m = info.get(r.move_id[0]); if (!m) continue;
    const d = dayOf(repOf(reps, m.rep), m.day);
    const sale = -(Number(r.balance) || 0);
    const qty = (Number(r.quantity) || 0) * (m.refund ? -1 : 1);
    const key = `${r.move_id[0]}|${r.product_id[0]}`;
    let cost = null;
    if (cogsBy.has(key)) { if (cogsBy.get(key) !== 0) cost = cogsBy.get(key); }
    else if ((std.get(r.product_id[0]) || 0) > 0) cost = qty * std.get(r.product_id[0]);
    d.s += sale; d.q += qty;
    if (cost === null) { d.nc.n += 1; d.nc.s += sale; d.nc.q += qty; continue; }
    d.cost += cost; d.cs += sale; d.ln += 1;
    if (isClearance(sale, cost)) {
      d.cl.n += 1; d.cl.q += qty; d.cl.s += sale; d.cl.c += cost;
      if (isLoss(sale, cost)) { d.ng.n += 1; d.ng.q += qty; d.ng.s += sale; d.ng.c += cost; }
      const k = `${m.rep}|${m.day}`; if (!clOrders.has(k)) clOrders.set(k, new Set()); clOrders.get(k).add(r.move_id[0]);
    }
  }
  for (const [k, set] of clOrders) { const [rep, day] = k.split('|'); reps[rep].days[day].cl.o = set.size; }
  for (const c of counts) {
    const day = String(c.__range?.['invoice_date:day']?.from || '').slice(0, 10); if (!day) continue;
    const d = dayOf(repOf(reps, c.invoice_user_id ? c.invoice_user_id[1] : 'Unassigned'), day);
    if (c.move_type === 'out_refund') d.cr += c.__count; else d.o += c.__count;
  }
  return { system: 'north', month, reps, generatedAt: new Date().toISOString() };
}

// ── South (Ostendo, Dutch Rusk) ────────────────────────────────────────────────────────────────
async function southPiece(month) {
  const from = `${month}-01`, to = monthEnd(month);
  const gp = `(l.EXTENDEDNETTPRICE - l.INVOICEQTY * ${EFF})`;
  const clear = `((l.EXTENDEDNETTPRICE > 0 AND ${gp} < ${CLEARANCE_PCT / 100} * l.EXTENDEDNETTPRICE) OR (l.EXTENDEDNETTPRICE < 0 AND ${gp} > ${CLEARANCE_PCT / 100} * l.EXTENDEDNETTPRICE) OR (l.EXTENDEDNETTPRICE = 0 AND l.INVOICEQTY * ${EFF} > 0))`;
  const loss = `((l.EXTENDEDNETTPRICE > 0 AND ${gp} < 0) OR (l.EXTENDEDNETTPRICE < 0 AND ${gp} > 0) OR (l.EXTENDEDNETTPRICE = 0 AND l.INVOICEQTY * ${EFF} > 0))`;
  const cls = `CASE WHEN ${SUSPECT} THEN 'S' WHEN ${EFF} = 0 THEN 'N' WHEN ${loss} THEN 'Z' WHEN ${clear} THEN 'C' ELSE 'R' END`;
  const lines = await ostendoSql(`
    SELECT h.INVOICEDATE AS D, h.SALESPERSON AS SP, ${cls} AS CLS,
           SUM(l.EXTENDEDNETTPRICE) AS REV, SUM(l.INVOICEQTY * ${EFF}) AS COST, SUM(l.INVOICEQTY) AS QTY,
           COUNT(*) AS NL
    FROM SALESINVOICELINES l
    JOIN SALESINVOICEHEADER h ON h.INVOICENUMBER = l.INVOICENUMBER
    ${ITEM_JOIN}
    WHERE h.INVOICEDATE BETWEEN ${q(from)} AND ${q(to)} AND ${STOCK_LINE}
    GROUP BY 1, 2, 3`, 90000);
  // invoices holding at least one clearance line (counted once each, however many such lines)
  const clInv = await ostendoSql(`
    SELECT h.INVOICEDATE AS D, h.SALESPERSON AS SP, COUNT(DISTINCT h.INVOICENUMBER) AS NI
    FROM SALESINVOICELINES l
    JOIN SALESINVOICEHEADER h ON h.INVOICENUMBER = l.INVOICENUMBER
    ${ITEM_JOIN}
    WHERE h.INVOICEDATE BETWEEN ${q(from)} AND ${q(to)} AND ${STOCK_LINE} AND NOT (${SUSPECT}) AND ${EFF} <> 0 AND ${clear}
    GROUP BY 1, 2`, 90000);
  const heads = await ostendoSql(`
    SELECT h.INVOICEDATE AS D, h.INVOICEORCREDIT AS OC, h.SALESPERSON AS SP, COUNT(*) AS N
    FROM SALESINVOICEHEADER h WHERE h.INVOICEDATE BETWEEN ${q(from)} AND ${q(to)} GROUP BY 1, 2, 3`, 60000);
  const reps = {};
  for (const r of lines) {
    const day = normaliseDate(r.D); if (!day) continue;
    const d = dayOf(repOf(reps, resolveRep(String(r.SP ?? '').trim())), day);
    const rev = Number(r.REV) || 0, cost = Number(r.COST) || 0, qty = Number(r.QTY) || 0, n = Number(r.NL) || 0;
    d.s += rev; d.q += qty;
    if (r.CLS === 'S' || r.CLS === 'N') { d.nc.n += n; d.nc.s += rev; d.nc.q += qty; continue; }
    d.cost += cost; d.cs += rev; d.ln += n;
    if (r.CLS === 'C' || r.CLS === 'Z') { d.cl.n += n; d.cl.q += qty; d.cl.s += rev; d.cl.c += cost; }
    if (r.CLS === 'Z') { d.ng.n += n; d.ng.q += qty; d.ng.s += rev; d.ng.c += cost; }
  }
  for (const r of clInv) {
    const day = normaliseDate(r.D); if (!day) continue;
    dayOf(repOf(reps, resolveRep(String(r.SP ?? '').trim())), day).cl.o += Number(r.NI) || 0;
  }
  for (const r of heads) {
    const day = normaliseDate(r.D); if (!day) continue;
    const d = dayOf(repOf(reps, resolveRep(String(r.SP ?? '').trim())), day);
    if (String(r.OC ?? '').toLowerCase().startsWith('cred')) d.cr += Number(r.N) || 0; else d.o += Number(r.N) || 0;
  }
  /* Non-coded (ZZZSTOCK) lines Ostendo issued with no cost, from 1 Oct 2026: the dashboard costs them (finance's cost, else a strict
     description match, lib/southAdhoc.js) and counts them in the margin, so they are judged here too. Lines with no cost found stay noCost. */
  const adhocInv = new Set();
  for (const l of await adhocLines(from, to)) {
    if (l.cost == null) continue;
    const day = normaliseDate(l.D); if (!day) continue;
    const d = dayOf(repOf(reps, resolveRep(String(l.SP ?? '').trim())), day);
    d.nc.n -= 1; d.nc.s -= l.revenue; d.nc.q -= l.qty;
    d.cost += l.cost; d.cs += l.revenue; d.ln += 1;
    if (isLoss(l.revenue, l.cost)) { d.ng.n += 1; d.ng.q += l.qty; d.ng.s += l.revenue; d.ng.c += l.cost; }
    if (isClearance(l.revenue, l.cost)) { d.cl.n += 1; d.cl.q += l.qty; d.cl.s += l.revenue; d.cl.c += l.cost; if (!adhocInv.has(l.invoice)) { adhocInv.add(l.invoice); d.cl.o += 1; } }
  }
  return { system: 'south', month, reps, generatedAt: new Date().toISOString() };
}

const thisMonthKey = () => nzToday().slice(0, 7);
/** One system's month, shared and cached (closed months for 6 hours, the month in progress for 5 minutes). */
export async function monthPiece(system, month) {
  const open = month >= thisMonthKey();
  const { payload } = await readWeeks(system === 'north' ? 'clr4v3' : 'clrSv3', month, () => (system === 'north' ? northPiece(month) : southPiece(month)),
    open ? {} : { freshMs: 6 * 3600 * 1000 });
  return payload;
}

// ── asking ─────────────────────────────────────────────────────────────────────────────────────
const monthsIn = (from, to) => {
  const out = []; let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  while (`${y}-${String(m).padStart(2, '0')}` <= to.slice(0, 7)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1; } }
  return out;
};

/** The period asked for: { from, to }. Accepts month (YYYY-MM), period words, or from and to. Never later than today. */
export function periodOf(input = {}) {
  const today = nzToday();
  let from, to;
  const pw = String(input.period || '').toLowerCase().trim();
  if (isDay(input.from) && isDay(input.to)) { from = input.from; to = input.to; }
  else if (/^\d{4}-\d{2}$/.test(String(input.month || pw))) { const m = String(input.month || pw); from = `${m}-01`; to = monthEnd(m); }
  else if (pw === 'last month') { const [y, m] = today.split('-').map(Number); const k = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; from = `${k}-01`; to = monthEnd(k); }
  else if (/^fy:\d{4}$/.test(pw)) { const fy = Number(pw.slice(3)); from = `${fy}-04-01`; to = `${fy + 1}-03-31`; }
  else if (pw === 'this financial year') { const fy = nzFinancialYear(); from = `${fy}-04-01`; to = `${fy + 1}-03-31`; }
  else { from = `${today.slice(0, 7)}-01`; to = today; }   // this month so far
  if (from > to) throw new Error('Dates must run from an earlier day to a later one.');
  if (to > today) to = today;
  if (from > to) throw new Error('Dates must not be in the future.');
  if (monthsIn(from, to).length > MAX_MONTHS) throw new Error(`Dates must cover at most ${MAX_MONTHS} months at a time. Ask for a shorter period, or one financial year at a time.`);
  return { from, to };
}

function sumDays(rep, from, to) {
  const t = blankDay();
  for (const [day, d] of Object.entries(rep?.days || {})) {
    if (day < from || day > to) continue;
    addInto(t, d);
  }
  return t;
}

function shapeTotals(t) {
  const gp = t.cs - t.cost;
  const reg = { units: r2(t.q - t.cl.q - t.nc.q), sales: r2(t.cs - t.cl.s) };
  return {
    sales: r2(t.s), orders: t.o, creditNotes: t.cr, units: r2(t.q),
    grossProfit: r2(gp), marginPct: pct(gp, t.cs),
    clearance: {
      lines: t.cl.n, units: r2(t.cl.q), sales: r2(t.cl.s), grossProfit: r2(t.cl.s - t.cl.c), marginPct: pct(t.cl.s - t.cl.c, t.cl.s),
      invoicesWithClearance: t.cl.o, shareOfSalesPct: pct(t.cl.s, t.s), shareOfUnitsPct: pct(t.cl.q, t.q),
      // inside clearance: lines sold BELOW cost (negative margin), and lines that made 0% to under 10%
      negativeMargin: { lines: t.ng.n, units: r2(t.ng.q), sales: r2(t.ng.s), cost: r2(t.ng.c), loss: r2(t.ng.c - t.ng.s), marginPct: t.ng.s > 0 ? Math.round(((t.ng.s - t.ng.c) / t.ng.s) * 1000) / 10 : null },
      lowMargin0to10: { lines: t.cl.n - t.ng.n, units: r2(t.cl.q - t.ng.q), sales: r2(t.cl.s - t.ng.s), grossProfit: r2((t.cl.s - t.cl.c) - (t.ng.s - t.ng.c)) },
    },
    // the same sales in three margin bands, plus lines that cannot be judged: they add up to total sales
    marginBands: {
      negative: { lines: t.ng.n, units: r2(t.ng.q), sales: r2(t.ng.s), grossProfit: r2(t.ng.s - t.ng.c), marginPct: pct(t.ng.s - t.ng.c, t.ng.s) },
      zeroTo10: { lines: t.cl.n - t.ng.n, units: r2(t.cl.q - t.ng.q), sales: r2(t.cl.s - t.ng.s), grossProfit: r2((t.cl.s - t.cl.c) - (t.ng.s - t.ng.c)), marginPct: pct((t.cl.s - t.cl.c) - (t.ng.s - t.ng.c), t.cl.s - t.ng.s) },
      over10: { lines: t.ln - t.cl.n, units: r2(t.q - t.cl.q - t.nc.q), sales: r2(t.cs - t.cl.s), grossProfit: r2((t.cs - t.cl.s) - (t.cost - t.cl.c)), marginPct: pct((t.cs - t.cl.s) - (t.cost - t.cl.c), t.cs - t.cl.s) },
      noCost: { lines: t.nc.n, units: r2(t.nc.q), sales: r2(t.nc.s) },
    },
    notClearance: { units: reg.units, sales: reg.sales, grossProfit: r2((t.cs - t.cl.s) - (t.cost - t.cl.c)), marginPct: pct((t.cs - t.cl.s) - (t.cost - t.cl.c), t.cs - t.cl.s) },
    noCost: { lines: t.nc.n, sales: r2(t.nc.s), units: r2(t.nc.q) },
  };
}

/** The dashboard's own row for this rep and calendar month (same cached year figures the Sales page reads). */
async function dashboardMonth(system, label, month) {
  const fy = Number(month.slice(5, 7)) >= 4 ? Number(month.slice(0, 4)) : Number(month.slice(0, 4)) - 1;
  const payload = system === 'north' ? (await readFY(NORTH, fy)).payload : await (await ostendoFyHandle(new Request(`http://internal/south-fy?fy=${fy}`))).json();
  if (payload?.error) return null;
  const row = (payload?.reps || []).find((r) => r && r.name === label);
  const m = row && (row.months || []).find((x) => x.key === month && x.started !== false);
  return m ? { sales: m.revenue, orders: m.invoices, creditNotes: m.credits, grossProfit: m.grossProfit, marginPct: m.marginPct, marginBase: m.marginRevenue ?? m.costedRevenue ?? null, rebates: m.grossProfitAfterRebates != null ? (Number(m.rebates) || 0) : 0,
    grossProfitAfterRebates: m.grossProfitAfterRebates ?? null, marginPctAfterRebates: m.marginPctAfterRebates ?? null, asOf: payload.asOfNZ || null } : null;
}

/** Every rep who sold in the period, per system, with the month pieces read (shared and cached). */
async function piecesFor(systems, period) {
  const out = [];
  for (const month of monthsIn(period.from, period.to)) {
    for (const s of systems) out.push(await monthPiece(s, month));
  }
  return out;
}

/**
 * One rep's sales and clearance for a period. rep = { label, system: 'north' | 'south' }.
 * Whole calendar months use the dashboard's own figures for sales, orders and margin.
 */
export async function repSalesClearance(rep, period, { withSystem = false } = {}) {
  const pieces = (await piecesFor([rep.system], period)).filter((p) => p.system === rep.system);
  const today = nzToday();
  const months = [];
  const total = blankDay();
  for (const p of pieces) {
    const mFrom = p.month === period.from.slice(0, 7) ? period.from : `${p.month}-01`;
    const mTo = p.month === period.to.slice(0, 7) ? period.to : monthEnd(p.month);
    const t = sumDays(p.reps[rep.label], mFrom, mTo);
    const whole = mFrom === `${p.month}-01` && (mTo === monthEnd(p.month) || mTo === today);
    const shaped = shapeTotals(t);
    let dash = null;
    if (whole) dash = await dashboardMonth(rep.system, rep.label, p.month).catch(() => null);
    const row = { month: p.month, label: monthLabel(p.month), from: mFrom, to: mTo, ...shaped };
    if (dash) {
      row.dashboard = { sales: dash.sales, orders: dash.orders, grossProfit: dash.grossProfit, marginPct: dash.marginPct, marginBase: dash.marginBase,
        ...(dash.rebates ? { rebates: dash.rebates, grossProfitAfterRebates: dash.grossProfitAfterRebates, marginPctAfterRebates: dash.marginPctAfterRebates } : {}) };
      row.matchesDashboard = Math.abs(dash.sales - shaped.sales) <= 1;
      row.differenceFromDashboard = r2(shaped.sales - dash.sales);
      // the headline figures ARE the dashboard's; the clearance split is from the invoice lines
      row.sales = dash.sales; row.orders = dash.orders; row.creditNotes = dash.creditNotes ?? row.creditNotes;
      row.grossProfit = dash.grossProfit; row.marginPct = dash.marginPct;
    }
    months.push(row);
    addInto(total, t);
  }
  const sum = shapeTotals(total);
  // the period totals follow the headline rule: the dashboard's figures where every month had one
  const allDash = months.length > 0 && months.every((m) => m.dashboard);
  if (allDash) {
    sum.sales = r2(months.reduce((s, m) => s + m.sales, 0));
    sum.orders = months.reduce((s, m) => s + m.orders, 0);
    sum.creditNotes = months.reduce((s, m) => s + (m.creditNotes || 0), 0);
    sum.grossProfit = r2(months.reduce((s, m) => s + (Number(m.grossProfit) || 0), 0));
    // margin over the same base the dashboard uses for the margin (its marginRevenue), month by month
    const base = months.reduce((s, m) => s + (Number(m.dashboard.marginBase) || 0), 0);
    sum.marginPct = months.length === 1 ? months[0].marginPct : (base > 0 ? pct(sum.grossProfit, base) : null);
  }
  return {
    rep: rep.label, ...(withSystem ? { system: rep.system === 'north' ? 'Worthy Products North (Odoo)' : 'Worthy Products South / Dutch Rusk (Ostendo)' } : {}),
    period, summary: sum, months,
    foundSales: months.some((m) => m.sales || m.clearance.lines),
    basis: !withSystem
      ? 'Product lines on posted invoices less credit notes, before GST, same basis as the Worthy dashboard Sales and Margin pages. Freight and sales between our own companies are never counted.'
      : rep.system === 'north'
        ? 'Product lines on posted invoices less credit notes, before GST, freight and sales to Dutch Rusk and Worthy Oceania left out; cost is what Odoo booked on the invoice. Same basis as the dashboard Sales and Margin pages.'
        : 'Item-code invoice lines less credit notes, before GST, cost as the dashboard counts it (item average cost where Ostendo recorded none). Gross profit and margin are BEFORE rebates, as the dashboard Overview and Sales pages show them. Customer rebates (accrued as the sales happen at the agreed rates, on the invoices of the rep who made the sales: Night n Day 3.5%, Foodstuffs South Island 2.5%, Red Circle 3%, Wholesale Distributors 6%, CSB Group 3%; one-off claims count when posted) are shown beside them with the gross profit and margin after rebates, which the dashboard Margin page uses. Where a month has rebates, they are in the dashboard block of that month.',
    clearanceRule: CLEARANCE_RULE,
    units: 'Units are the quantity on the invoice lines, in the unit each product is sold in (a carton line counts as the cartons invoiced).',
    note: months.length && months.some((m) => m.matchesDashboard === false)
      ? 'A month where matchesDashboard is false: sales, orders and margin shown are the dashboard\'s; the clearance split is from the invoice lines and its base differs by differenceFromDashboard.' : null,
  };
}

/** Management only: find a rep by name across everyone who sells (the people set up on the Users page, then every salesperson in the period). */
export async function findRepForManagement(raw, period) {
  await loadTeams().catch(() => {});
  const q0 = String(raw ?? '').trim().toLowerCase();
  if (!q0) return null;
  const match = (label) => { const l = String(label).toLowerCase(); return l === q0 || l.split(/\s+/)[0] === q0 || (q0.length >= 3 && l.includes(q0)); };
  const known = allReps().filter((r) => match(r.label)).map((r) => ({ label: r.label, system: r.system }));
  if (known.length === 1) return known[0];
  if (known.length > 1) throw new Error(`"${q0.slice(0, 40)}" matches more than one person (${known.map((k) => k.label).join(', ')}). Which one?`);
  const hits = new Map();
  for (const p of await piecesFor(['north', 'south'], period)) for (const name of Object.keys(p.reps)) if (match(name)) hits.set(`${p.system}|${name}`, { label: name, system: p.system });
  const list = [...hits.values()];
  if (list.length === 1) return list[0];
  if (list.length > 1) throw new Error(`"${q0.slice(0, 40)}" matches more than one salesperson (${list.map((k) => `${k.label} (${k.system})`).join(', ')}). Which one?`);
  return null;
}

/** Management: every salesperson who sold in the period, both systems, largest first, one row each. */
export async function allRepsSalesClearance(period) {
  const pieces = await piecesFor(['north', 'south'], period);
  const by = new Map();
  for (const p of pieces) {
    for (const [name, rep] of Object.entries(p.reps)) {
      const key = `${p.system}|${name}`;
      if (!by.has(key)) by.set(key, { label: name, system: p.system, total: blankDay() });
      const t = sumDays(rep, period.from, period.to);
      const acc = by.get(key).total;
      addInto(acc, t);
    }
  }
  const rows = [...by.values()].filter((r) => r.total.s !== 0 || r.total.o > 0)
    .map((r) => ({ rep: r.label, system: r.system === 'north' ? 'Worthy Products North (Odoo)' : 'Worthy Products South / Dutch Rusk (Ostendo)', ...shapeTotals(r.total) }))
    .sort((a, b) => b.sales - a.sales);
  return {
    period, salespeople: rows,
    basis: 'Worked out from the invoice lines on the dashboard\'s sales basis (North: Odoo company 4; South: Ostendo). For a single rep and a whole month, ask with rep named: sales then come from the dashboard row itself.',
    clearanceRule: CLEARANCE_RULE,
  };
}

export { REP_NAMES };
