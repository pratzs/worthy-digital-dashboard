/**
 * Worthy Products South (Dutch Rusk) - one financial year, fully resolved.
 *
 * Replaces the old split of /api/ostendo (revenue, calendar year) plus
 * /api/ostendo/margins (cost, calendar year) plus client-side stitching of the
 * two into an April–March year. That split is what allowed the revenue column
 * and the margin column to describe different periods on the same table row.
 *
 * HOW IT WORKS
 *   Four aggregate queries run inside Firebird and come back at DAY level:
 *     revenue + invoice/credit counts per day per rep   (header rows)
 *     cost per day per rep                              (line rows)
 *   ...for this financial year and for the identical span one year earlier.
 *   Months, weeks, rep totals, year totals and every comparison are then
 *   derived from those daily numbers, so they cannot disagree with each other.
 *
 * WHAT IT GUARANTEES
 *   - Money is summed in whole cents. Totals tie to Ostendo exactly.
 *   - Credit notes reduce revenue (they already carry negative amounts in
 *     Ostendo) but are NOT counted as orders. They are reported separately.
 *   - A period still in progress is only ever compared against the SAME number
 *     of days last year. A month that has not started reports no comparison at
 *     all rather than a 100% fall.
 */
import { applyFinanceMonths } from './financeMonths.js';
import { NextResponse } from 'next/server';
import {
  ostendoSql, resolveRep, toCents, toDollars, pct1,
  fyRange, priorRange, fyMonthKeys, periodMonthKeys, customRange, customOf, parseIso, iso, q, normaliseDate, nzToday, nzFinancialYear,
  RECOSTABLE_H as RECOSTABLE, EFF_UNIT_COST_H as EFF_UNIT_COST, ITEM_JOIN,
} from '@/lib/ostendo';
import { adhocLines } from '@/lib/southAdhoc';
import { southAccrual } from '@/lib/southRebates';


/* Order and credit-note COUNTS come from header rows. Revenue does not: see the
 * line query below. Joining headers to lines and summing INVOICENETTAMOUNT would
 * multiply each invoice by its line count. */
const headerSql = (start, end) => `
  SELECT h.INVOICEDATE AS D, h.INVOICEORCREDIT AS OC, h.SALESPERSON AS SP,
         COUNT(*) AS N, SUM(h.INVOICENETTAMOUNT) AS NETT
  FROM SALESINVOICEHEADER h
  WHERE h.INVOICEDATE BETWEEN ${q(start)} AND ${q(end)}
  GROUP BY 1, 2, 3`;

/**
 * When each customer first ever bought. A customer is "new" in the month of
 * their first invoice across ALL of history, not the first time they appear in
 * whatever period happens to be on screen.
 */
const firstOrderSql = () => `
  SELECT EXTRACT(YEAR FROM F.FIRSTD) AS YR, EXTRACT(MONTH FROM F.FIRSTD) AS MO, COUNT(*) AS N
  FROM (SELECT h.CUSTOMER AS C, MIN(h.INVOICEDATE) AS FIRSTD
        FROM SALESINVOICEHEADER h WHERE h.INVOICEORCREDIT <> 'Credit' GROUP BY 1) F
  GROUP BY 1, 2`;

/*
 * REVENUE, cost, the discount given, the rebates, and a count of lines whose
 * cost cannot be right.
 *
 * REVENUE is the sum of the PRODUCT lines - sales before rebates. That is the
 * basis Worthy's finance team reports on: their June 2026 figure of
 * NZ$1,524,872.75 is exactly this. Ostendo's own invoice total
 * (INVOICENETTAMOUNT, NZ$1,500,723.78) is the same trading after
 * NZ$24,148.97 of rebates, and is reported alongside as `netSales` so both
 * figures can be found here and reconciled. Rebates are reported in their own
 * right rather than being silently deducted from sales - almost all of them
 * (NZ$100,869 of NZ$100,923 in FY26) land on a single rep code, 450.
 * Credit-note lines carry negative quantities, so they reduce all three
 * exactly as they reduce revenue above.
 *
 * DISCOUNT: this business does not populate DISCOUNTAMOUNT (NZ$146.81 across a
 * whole year) or the header's LINEDISCOUNTAMOUNT (NZ$14,548.93). The discount
 * lives in the gap between CUSTOMERUNITPRICE - the customer's agreed price  - 
 * and what was actually invoiced, and DISCOUNTPERCENT is populated on 97% of
 * lines to match. Measured that way FY26 comes to NZ$1.74m, and valuing it the
 * other way (qty x price x discount %) agrees to within 0.6%.
 * Only stock lines carry a customer price, so descriptor lines are excluded.
 *
 * (Head of Finance's rule, as for North: margin only on sales that have a cost. A product line
 * sold with no cost at all counts here as well, so it cannot read as 100% margin.)
 * SUSPECT COST: some lines carry an invoiced unit cost that cannot be a real
 * cost - a single Cadbury block at NZ$63.75 with NZ$6,362.40 of cost against
 * it, and the same item costed anywhere from NZ$3.52 to NZ$183.78 across the
 * year. These are counted so the dashboard can say how much of the margin is
 * resting on cost data that needs fixing, rather than quietly restating it.
 */
export const STOCK_LINE = `l.CODETYPE = 'Item Code'`;
// A line with no recorded cost is first costed from the item master where that is safe (see RECOSTABLE and FALLBACK COSTS in
// lib/ostendo.js). Non-coded ZZZSTOCK lines cannot be costed in SQL: adhocRows() below adds their cost afterwards.
// only lines that still have no believable cost after that are "suspect" and left out of the margin.
export const SUSPECT = `${STOCK_LINE} AND l.INVOICEQTY > 0 AND l.EXTENDEDNETTPRICE > 0
                 AND (l.INVOICEQTY * ${EFF_UNIT_COST} > l.EXTENDEDNETTPRICE * 2 OR ${EFF_UNIT_COST} = 0)`;

const costSql = (start, end) => `
  SELECT h.INVOICEDATE AS D, h.SALESPERSON AS SP,
         SUM(l.INVOICEQTY * ${EFF_UNIT_COST}) AS COST,
         SUM(CASE WHEN ${RECOSTABLE} THEN l.EXTENDEDNETTPRICE ELSE 0 END) AS RECREV,
         SUM(CASE WHEN ${RECOSTABLE} THEN l.INVOICEQTY * ${EFF_UNIT_COST} ELSE 0 END) AS RECCOST,
         SUM(CASE WHEN ${RECOSTABLE} THEN 1 ELSE 0 END) AS RECLINES,
         SUM(CASE WHEN ${STOCK_LINE}
                  THEN l.INVOICEQTY * l.CUSTOMERUNITPRICE - l.EXTENDEDNETTPRICE
                  ELSE 0 END) AS DISC,
         SUM(CASE WHEN ${SUSPECT} THEN l.INVOICEQTY * ${EFF_UNIT_COST} ELSE 0 END) AS SUSCOST,
         SUM(CASE WHEN ${SUSPECT} THEN l.EXTENDEDNETTPRICE ELSE 0 END) AS SUSREV,
         SUM(CASE WHEN ${SUSPECT} THEN 1 ELSE 0 END) AS SUSLINES,
         SUM(CASE WHEN ${STOCK_LINE} THEN l.EXTENDEDNETTPRICE ELSE 0 END) AS STOCKREV,
         SUM(CASE WHEN NOT (${STOCK_LINE}) THEN l.EXTENDEDNETTPRICE ELSE 0 END) AS REBATES
  FROM SALESINVOICELINES l
  JOIN SALESINVOICEHEADER h ON h.INVOICENUMBER = l.INVOICENUMBER
  ${ITEM_JOIN}
  WHERE h.INVOICEDATE BETWEEN ${q(start)} AND ${q(end)}
  GROUP BY 1, 2`;

/* Ostendo hands dates back as D/M/YYYY, not ISO. Normalise before comparing. */
const dayKey = (v) => normaliseDate(v);

/** Empty accumulator. All money is held as exact integer units, never floats. */
const blank = () => ({ revenue: 0, rebates: 0, cost: 0, invoices: 0, credits: 0, creditValue: 0,
                       discount: 0, suspectCost: 0, suspectRevenue: 0, suspectLines: 0,
                       recostedRevenue: 0, recostedCost: 0, recostedLines: 0 });

const add = (t, s) => {
  t.revenue     += s.revenue;
  t.rebates     += s.rebates;
  t.cost        += s.cost;
  t.invoices    += s.invoices;
  t.credits     += s.credits;
  t.creditValue += s.creditValue;
  t.discount       += s.discount;
  t.suspectCost    += s.suspectCost;
  t.suspectRevenue += s.suspectRevenue;
  t.suspectLines   += s.suspectLines;
  t.recostedRevenue += s.recostedRevenue;
  t.recostedCost    += s.recostedCost;
  t.recostedLines   += s.recostedLines;
  return t;
};

/** Turn an accumulator into the dollars shape the UI renders, rounding once. */
const present = (a) => {
  /* MARGIN BASIS: gross profit and margin are worked out WITHOUT the invoice lines
     whose recorded cost cannot be real (cost more than twice the price the line
     sold at). One such line (a Cadbury block costed at $63.75 against a sale of
     about a dollar) drags a whole month down - June read 5.1% against 16-20% for
     every other month, because 1,546 of them landed in it. Revenue and cost are
     still the full, Ostendo-true figures; marginRevenue / marginCost are what the
     margin rests on, and suspectLines says how many lines were left out. */
  const marginRev  = a.revenue - a.suspectRevenue;
  const marginCost = a.cost - a.suspectCost;
  const grossProfit = marginRev - marginCost;
  return {
    revenue:     toDollars(a.revenue),
    cost:        toDollars(a.cost),
    grossProfit: toDollars(grossProfit),
    marginPct:   pct1(grossProfit, marginRev),
    marginRevenue: toDollars(marginRev),
    marginCost:    toDollars(marginCost),
    invoices:    a.invoices,
    credits:     a.credits,
    creditValue: toDollars(a.creditValue),
    // Rebates, reported rather than buried inside sales.
    rebates:     toDollars(a.rebates),
    // Sales after rebates - Ostendo's own invoice total (INVOICENETTAMOUNT).
    netSales:    toDollars(a.revenue + a.rebates),
    discounts:   toDollars(a.discount),
    // What the margin would be if the lines with impossible cost were excluded.
    // Shown beside the real figure, never instead of it.
    suspectCost:    toDollars(a.suspectCost),
    suspectRevenue: toDollars(a.suspectRevenue),
    suspectLines:   a.suspectLines,
    // Lines Ostendo issued with no cost, costed here from the item master's average cost (already inside cost and margin).
    recostedRevenue: toDollars(a.recostedRevenue),
    recostedCost:    toDollars(a.recostedCost),
    recostedLines:   a.recostedLines,
    marginPctExSuspect: pct1(
      (a.revenue - a.suspectRevenue) - (a.cost - a.suspectCost),
      a.revenue - a.suspectRevenue),
    aov:         a.invoices > 0 ? toDollars(a.revenue / a.invoices) : 0,
  };
};


/**
 * Make a set of rounded parts add up to the rounded whole, exactly.
 *
 * Cost of goods carries more precision than a cent (quantity x unit cost), so
 * rounding each rep and each month on its own leaves the column one cent short
 * of the total underneath it. That is correct arithmetic and still wrong on a
 * report: the rows have to add up to the total printed below them.
 *
 * Each part keeps its own correctly rounded value; the leftover cent is given to
 * the largest part, where it distorts least. Nothing is invented - the total is
 * still the exact figure Ostendo holds.
 */
function reconcile(parts, totalDollars, get, set) {
  if (!parts.length) return;
  const totalC = Math.round(totalDollars * 100);
  const sumC   = parts.reduce((acc, p) => acc + Math.round(get(p) * 100), 0);
  let residual = totalC - sumC;
  if (residual === 0) return;
  const order = [...parts].sort((a, b) => Math.abs(get(b)) - Math.abs(get(a)));
  for (let i = 0; residual !== 0 && i < order.length; i++) {
    const step = residual > 0 ? 1 : -1;
    set(order[i], (Math.round(get(order[i]) * 100) + step) / 100);
    residual -= step;
  }
}


/**
 * MARGIN AFTER REBATES (9 Dec 2026; shown on the Margin page only from 10 Dec). Rebates are non-product lines
 * (docs/SALES-BASIS.md): they are not sales, but they are real money back to customers, so the margin takes them off:
 * margin base (marginRevenue) = product sales without suspect-cost lines + rebates (a negative number), cost unchanged
 * (rebates carry none), gross profit and margin follow. Sales (`revenue`) stay the product sales, before rebates. The figures
 * as they were before this step are kept as grossProfitBeforeRebates / marginPctBeforeRebates / marginRevenueBeforeRebates.
 * Applied last, after finance's own June gross profit, on every row that carries rebates (totals, prior year, months, weeks,
 * reps and each rep's months), so every reader of this payload (dashboard, connector, AI, Sunday email) agrees.
 */
/* Rebates on an accrual basis (IFRS 15: a customer rebate reduces revenue when the sale is made, not when the claim is posted).
   Day by day, the agreed rate x the customer's sales (lib/southRebates.js); weeks, months and the year are sums of those days.
   The posted amount stays on each row as rebatesPosted. Reps and last year keep the posted figures. If the accrual cannot be
   read, the posted figures stand and the payload says so. */
async function accrueRebates(payload, range) {
  try {
    const { days, byRep } = await southAccrual(range.start, range.end);
    const sum = (from, to) => { let t = 0; for (const [k, v] of days) if (k >= from && k <= to) t += v; return Math.round(t * 100) / 100; };
    const sumRep = (codes, from, to) => { let t = 0; for (const [k, m] of byRep) if (k >= from && k <= to) for (const c of codes) t += m.get(c) || 0; return Math.round(t * 100) / 100; };
    const set = (r, v) => { if (!r) return; r.rebatesPosted = r.rebates; r.rebates = -v; };
    set(payload.totals, sum(range.start, range.end));
    for (const m of payload.months || []) if (m.started) set(m, sum(`${m.key}-01`, `${m.key}-31`));
    for (const w of payload.weeks || []) set(w, sum(w.start, w.end));
    /* Each rep carries the rebates earned by the sales on their own invoices, so the reps add up to the company. */
    for (const r of payload.reps || []) {
      const codes = String(r.code || '').split(', ').filter(Boolean);
      set(r, sumRep(codes, range.start, range.end));
      for (const m of r.months || []) if (m.started) set(m, sumRep(codes, `${m.key}-01`, `${m.key}-31`));
    }
    payload.rebatesBasis = 'accrued';
  } catch (e) { payload.rebatesBasis = 'posted'; console.error('[ostendo/fy] rebate accrual', e.message); }
}

function applyRebatesToMargin(payload) {
  /* The payload's margin stays BEFORE rebates, as it always was: that is what the Overview, Sales, the connector, the AI and
     the Sunday email show (Pratham, 10 Dec 2026). The figures after rebates sit beside it as *AfterRebates, and the Margin
     page (which has the whole calculation) reads those. */
  const one = (r) => {
    if (!r || r.rebates == null || r.marginRevenue == null || r.grossProfitAfterRebates != null) return;
    const reb = Number(r.rebates) || 0;
    r.marginRevenueAfterRebates = Math.round((r.marginRevenue + reb) * 100) / 100;
    r.grossProfitAfterRebates = Math.round((r.grossProfit + reb) * 100) / 100;
    r.marginPctAfterRebates = r.marginRevenueAfterRebates > 0 ? Math.round((r.grossProfitAfterRebates / r.marginRevenueAfterRebates) * 1000) / 10 : null;
  };
  const t = payload.totals; if (t) { one(t); one(t.prior); }
  for (const m of payload.months || []) { one(m); one(m.prior); }
  for (const w of payload.weeks || []) one(w);
  for (const r of payload.reps || []) { one(r); for (const m of r.months || []) one(m); }
  payload.marginAfterRebates = false;
  return payload;
}

/** Re-derive gross profit and margin after a cost has been nudged. */
function restate(row) {
  // Same basis as present(): without the lines whose recorded cost cannot be real.
  const rev = Math.round((row.revenue - (row.suspectRevenue || 0)) * 100) / 100;
  const cst = Math.round((row.cost - (row.suspectCost || 0)) * 100) / 100;
  row.marginRevenue = rev;
  row.marginCost    = cst;
  row.grossProfit = Math.round((rev - cst) * 100) / 100;
  row.marginPct   = rev > 0 ? Math.round((row.grossProfit / rev) * 1000) / 10 : null;
}

const growth = (curr, prior) =>
  prior > 0 ? Math.round(((curr - prior) / prior) * 1000) / 10 : null;

/** Build day -> {overall, byRep} from one header result set and one cost set. */
function indexDays(headerRows, costRows) {
  const days = new Map();
  const touch = (d) => {
    if (!days.has(d)) days.set(d, { total: blank(), reps: new Map() });
    return days.get(d);
  };
  const touchRep = (day, code) => {
    if (!day.reps.has(code)) day.reps.set(code, blank());
    return day.reps.get(code);
  };

  for (const r of headerRows) {
    const d = dayKey(r.D); if (!d) continue;
    const code     = String(r.SP ?? '').trim();
    const isCredit = String(r.OC ?? '').toLowerCase().startsWith('cred');
    const cents    = toCents(r.NETT);
    const n        = Number(r.N) || 0;

    const entry = touch(d);
    const rep   = touchRep(entry, code);

    // Counts come from the header. Revenue comes from the product lines below.
    // A credit note is never counted as an order; its value is reported separately.
    for (const bucket of [entry.total, rep]) {
      if (isCredit) { bucket.credits += n; bucket.creditValue += cents; }
      else          { bucket.invoices += n; }
    }
  }

  for (const r of costRows) {
    const d = dayKey(r.D); if (!d) continue;
    const code  = String(r.SP ?? '').trim();
    const entry = touch(d);
    const rep   = touchRep(entry, code);
    for (const bucket of [entry.total, rep]) {
      bucket.revenue        += toCents(r.STOCKREV);
      bucket.rebates        += toCents(r.REBATES);
      bucket.cost           += toCents(r.COST);
      bucket.discount       += toCents(r.DISC);
      bucket.suspectCost    += toCents(r.SUSCOST);
      bucket.suspectRevenue += toCents(r.SUSREV);
      bucket.suspectLines   += Number(r.SUSLINES) || 0;
      bucket.recostedRevenue += toCents(r.RECREV);
      bucket.recostedCost    += toCents(r.RECCOST);
      bucket.recostedLines   += Number(r.RECLINES) || 0;
    }
  }

  return days;
}

/**
 * Sum every day whose date falls in [from, to].
 * `codes` (a Set) narrows to one salesperson. It is a Set rather than a single
 * code because Ostendo issues legacy clearance accounts a "-1" suffix - 460 and
 * 460-1 are both Chris, and must appear as one row, not two.
 */
function sumRange(days, from, to, codes = null) {
  const out = blank();
  for (const [d, entry] of days) {
    if (d < from || d > to) continue;
    if (codes === null) { add(out, entry.total); continue; }
    for (const c of codes) { const src = entry.reps.get(c); if (src) add(out, src); }
  }
  return out;
}

/* Non-coded (ZZZSTOCK) lines with no cost, from 1 October 2026: in the SQL above each one adds no cost and counts as
   "suspect" (left out of the margin). Where a cost is found for it (finance-supplied, or a strict description match,
   lib/southAdhoc.js) this adds the cost, takes the line back out of "suspect" and counts it as recosted. */
async function adhocRows(start, end) {
  return (await adhocLines(start, end)).filter((l) => l.cost != null).map((l) => ({
    D: l.D, SP: l.SP, STOCKREV: 0, REBATES: 0, DISC: 0, COST: l.cost, SUSCOST: 0, SUSREV: -l.revenue, SUSLINES: -1,
    RECREV: l.revenue, RECCOST: l.cost, RECLINES: 1,
  }));
}

export async function handle(request) {
  const { searchParams } = new URL(request.url);
  const today = nzToday();                       // the NZ date, not the server's UTC date
  const fy    = parseInt(searchParams.get('fy') || '', 10) || nzFinancialYear();
  const custom = customOf(searchParams);   // the dashboard's Chosen dates, or null for the financial year

  try {
    // Find the real extent of the data first. Comparing "1 Apr to today" against
    // "1 Apr to today last year" is only fair if today actually has data; if the
    // most recent invoice is two days old, both sides must stop there.
    const bounds = await ostendoSql(
      `SELECT MIN(INVOICEDATE) AS FIRSTD, MAX(INVOICEDATE) AS LASTD FROM SALESINVOICEHEADER`
    ).catch(() => []);
    const lastLoaded  = normaliseDate(bounds?.[0]?.LASTD);
    const firstLoaded = normaliseDate(bounds?.[0]?.FIRSTD);

    const fullRange = custom ? customRange(custom.from, custom.to, today) : fyRange(fy, today);
    const range = lastLoaded && lastLoaded < fullRange.end
      ? { ...fullRange, end: lastLoaded }
      : fullRange;
    const prior = priorRange(range);

    const [hdr, costSqlRows, hdrPrior, costPriorSqlRows, firstOrders, adhoc, adhocPrior] = await Promise.all([
      ostendoSql(headerSql(range.start, range.end)),
      ostendoSql(costSql(range.start, range.end)),
      ostendoSql(headerSql(prior.start, prior.end)),
      ostendoSql(costSql(prior.start, prior.end)),
      ostendoSql(firstOrderSql()).catch(() => []),
      adhocRows(range.start, range.end),
      adhocRows(prior.start, prior.end),
    ]);
    const cost = [...costSqlRows, ...adhoc], costPrior = [...costPriorSqlRows, ...adhocPrior];

    /* New customers by month. Ostendo's history starts part-way through, so every
     * customer that already existed then looks "new" in that first month (421 of
     * them). Counts are withheld for that month and anything before it - the data
     * cannot tell a genuinely new customer from a pre-existing one. */
    const newCustByMonth = new Map();
    for (const r of firstOrders) {
      const key = `${r.YR}-${String(r.MO).padStart(2, '0')}`;
      newCustByMonth.set(key, (newCustByMonth.get(key) || 0) + (Number(r.N) || 0));
    }
    const firstDataMonth = normaliseDate(bounds?.[0]?.FIRSTD)?.substring(0, 7) || null;
    const newCustFor = (monthKey) =>
      (firstDataMonth && monthKey <= firstDataMonth) ? null : (newCustByMonth.get(monthKey) || 0);

    const days      = indexDays(hdr, cost);
    const daysPrior = indexDays(hdrPrior, costPrior);

    const todayIso = range.end;   // the last day we actually hold data for
    const months   = custom ? periodMonthKeys(custom.from, custom.to) : fyMonthKeys(fy);

    /* Ostendo's records begin part-way through a financial year. Comparing a
     * full year against a window that is mostly missing produces a number that
     * looks like explosive growth and means nothing, so any comparison whose
     * earlier window starts before the first invoice on file is withheld
     * rather than shown. */
    const covered = (windowStart) => !firstLoaded || windowStart >= firstLoaded;
    const priorComparable = covered(prior.start);

    /* ── Months ──────────────────────────────────────────────────────────────
     * A month in progress is compared against the same days last year, never
     * against the whole of last year's month.                                  */
    const monthRows = months.map(({ key, label, year, monthIdx }) => {
      // A chosen period clips its first and last month to the dates chosen
      const first    = custom && `${key}-01` < range.start ? range.start : `${key}-01`;
      const lastDay  = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
      const monthLast = `${key}-${String(lastDay).padStart(2, '0')}`;
      const last     = custom && monthLast > custom.to ? custom.to : monthLast;
      const started  = first <= todayIso;
      const complete = last <= todayIso;
      const through  = complete ? last : (started ? todayIso : null);

      const curr = started ? sumRange(days, first, through) : blank();

      // Same window, one year earlier - day for day.
      const shiftYear = (s) => `${Number(s.substring(0, 4)) - 1}${s.substring(4)}`;
      const priorSum  = started
        ? sumRange(daysPrior, shiftYear(first), shiftYear(through))
        : blank();
      // Whole prior month, for context when this month is only part-done.
      const priorFull = sumRange(daysPrior, shiftYear(first), shiftYear(last));

      return {
        key, label, year,
        started, complete,
        through,
        daysElapsed: started ? Math.round((parseIso(through) - parseIso(first)) / 86400000) + 1 : 0,
        daysInMonth: lastDay,
        newCustomers: started ? newCustFor(key) : null,
        ...present(curr),
        prior:      present(priorSum),
        priorFull:  present(priorFull),
        priorComparable: started && covered(shiftYear(first)),
        growthPct: started && covered(shiftYear(first))
          ? growth(curr.revenue, priorSum.revenue) : null,
      };
    });

    /* ── Weeks ───────────────────────────────────────────────────────────────
     * Weeks inside each month run Monday to Sunday, clipped to the month (up to six).
     * `days` says how long the bucket actually is, so a 3-day month-end stub is
     * never mistaken for a collapse in trade.                                  */
    const weekRows = [];
    for (const m of monthRows) {
      if (!m.started) continue;
      const lead = (new Date(`${m.key}-01T00:00:00Z`).getUTCDay() + 6) % 7;   // 0 = the 1st is a Monday
      /* A Monday to Sunday week that straddles two months is ONE week and belongs to the month it ends in, exactly as for
         Worthy Products North (lib/odooFy.js, 4 Dec 2026): 30 Nov to 6 Dec is December's week 1, and the short stub at the
         end of the earlier month is not a week of its own. Kishan, 8 Dec: "did you change the weeks for Dutch Rusk as well"
         - the two businesses must never count a week differently. Months and the year are unchanged. */
      const mIdx = monthRows.indexOf(m), prevRow = monthRows[mIdx - 1], nextRow = monthRows[mIdx + 1];
      const nextLead = nextRow ? (new Date(`${nextRow.key}-01T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
      const mergeBack = Boolean(prevRow && prevRow.started && lead > 0);
      const mergeFwd  = Boolean(nextRow && nextRow.started && nextLead > 0);
      for (let w = 1; w <= 6; w++) {
        let from = w === 1 ? 1 : (w - 1) * 7 - lead + 1;
        if (from > m.daysInMonth) continue;
        const to      = Math.min(w * 7 - lead, m.daysInMonth);
        if (to === m.daysInMonth && mergeFwd && w > 1) continue;   // its days are the next month's week 1
        if (w === 1 && mergeBack) from = 1 - lead;
        const fromIso0 = new Date(Date.UTC(Number(m.key.slice(0, 4)), Number(m.key.slice(5, 7)) - 1, from)).toISOString().slice(0, 10);
        const toIso   = `${m.key}-${String(to).padStart(2, '0')}`;
        if (custom && toIso < range.start) continue;   // a week before the chosen dates
        const fromIso = custom && fromIso0 < range.start ? range.start : fromIso0;
        if (fromIso > todayIso) continue;
        const cappedTo = toIso <= todayIso ? toIso : todayIso;
        const elapsed  = Math.round((parseIso(cappedTo) - parseIso(fromIso)) / 86400000) + 1;
        weekRows.push({
          monthKey: m.key, monthLabel: m.label, week: w,
          label: `${m.label} W${w}`,
          dateRange: w === 1 && mergeBack && !custom ? `${Number(fromIso.slice(8))} ${prevRow.label}–${to} ${m.label}` : `${Number(fromIso.slice(8))}–${to} ${m.label}`,
          start: fromIso, end: cappedTo,
          days: elapsed, expectedDays: Math.round((parseIso(toIso) - parseIso(fromIso0)) / 86400000) + 1,
          complete: toIso <= todayIso,
          ...present(sumRange(days, fromIso, cappedTo)),
        });
      }
    }

    /* ── Reps ────────────────────────────────────────────────────────────────
     * Built from exactly the same daily buckets as the totals above, so the rep
     * table always adds up to the year total.                                  */
    const repCodes = new Set();
    for (const [, e] of days)      for (const c of e.reps.keys()) repCodes.add(c);
    for (const [, e] of daysPrior) for (const c of e.reps.keys()) repCodes.add(c);

    // One row per person, not per code: 460 and 460-1 are both Chris.
    const byName = new Map();
    for (const code of repCodes) {
      const name = resolveRep(code);
      if (!byName.has(name)) byName.set(name, new Set());
      byName.get(name).add(code);
    }

    const repRows = [...byName].map(([name, codes]) => {
      const curr  = sumRange(days,      range.start, range.end, codes);
      const prev  = sumRange(daysPrior, prior.start, prior.end, codes);
      const perMonth = monthRows.map((m) => ({
        key: m.key, label: m.label, started: m.started,
        ...present(m.started ? sumRange(days, `${m.key}-01`, m.through, codes) : blank()),
      }));
      const perWeek = weekRows.map((w) => ({
        monthKey: w.monthKey, week: w.week,
        ...present(sumRange(days, w.start, w.end, codes)),
      }));
      return {
        code: [...codes].sort().join(', ') || '(none)',
        name,
        // false = this code has no name yet and is showing as a bare number
        named: name !== [...codes][0],
        ...present(curr),
        prior:     present(prev),
        growthPct: priorComparable ? growth(curr.revenue, prev.revenue) : null,
        months: perMonth,
        weeks:  perWeek,
      };
    })
      // Only reps who actually traded in this period. Codes that carried sales in
      // an earlier year but have nothing allocated to them now were listing as
      // rows of zeros, which is noise rather than information.
      .filter((r) => r.revenue !== 0 || r.invoices > 0 || r.credits > 0)
      .sort((a, b) => b.revenue - a.revenue);

    /* ── Year totals ─────────────────────────────────────────────────────── */
    const currTotal  = sumRange(days,      range.start, range.end);
    const priorTotal = sumRange(daysPrior, prior.start, prior.end);

    /* Make every column add up to the total printed beneath it. */
    const started = monthRows.filter((m) => m.started);
    reconcile(started, currTotal ? toDollars(currTotal.cost) : 0, (r) => r.cost, (r, v) => { r.cost = v; restate(r); });
    started.forEach(restate);

    reconcile(repRows, toDollars(currTotal.cost), (r) => r.cost, (r, v) => { r.cost = v; restate(r); });
    repRows.forEach(restate);

    // Discounts are rounded per row too, so they need the same treatment.
    reconcile(started,  toDollars(currTotal.discount), (r) => r.discounts, (r, v) => { r.discounts = v; });
    reconcile(repRows,  toDollars(currTotal.discount), (r) => r.discounts, (r, v) => { r.discounts = v; });

    /* The suspect figures are subtracted from cost and revenue when the view is
     * on the clean basis, so they have to add up too - otherwise the rounding
     * that was just reconciled away reappears the moment the basis is switched. */
    reconcile(started, toDollars(currTotal.suspectCost),    (r) => r.suspectCost,    (r, v) => { r.suspectCost = v; });
    reconcile(started, toDollars(currTotal.suspectRevenue), (r) => r.suspectRevenue, (r, v) => { r.suspectRevenue = v; });
    reconcile(repRows, toDollars(currTotal.suspectCost),    (r) => r.suspectCost,    (r, v) => { r.suspectCost = v; });
    reconcile(repRows, toDollars(currTotal.suspectRevenue), (r) => r.suspectRevenue, (r, v) => { r.suspectRevenue = v; });
    // A month's weeks add up to the month only when they cover exactly its days (not when a week reaches into the month before)
    const weeksCoverMonth = (wk, m) => wk.length > 0 && wk[0].start === `${m.key}-01` && wk[wk.length - 1].end === m.through;
    for (const m of started) {
      const wk = weekRows.filter((w) => w.monthKey === m.key);
      if (!weeksCoverMonth(wk, m)) continue;
      reconcile(wk, m.suspectCost,    (w) => w.suspectCost,    (w, v) => { w.suspectCost = v; });
      reconcile(wk, m.suspectRevenue, (w) => w.suspectRevenue, (w, v) => { w.suspectRevenue = v; });
    }
    for (const r of repRows) {
      const ms = r.months.filter((m) => m.started);
      reconcile(ms, r.suspectCost,    (m) => m.suspectCost,    (m, v) => { m.suspectCost = v; });
      reconcile(ms, r.suspectRevenue, (m) => m.suspectRevenue, (m, v) => { m.suspectRevenue = v; });
    }
    // Restate the clean margin from the reconciled figures.
    const restateClean = (r) => {
      const rev = Math.round((r.revenue - r.suspectRevenue) * 100) / 100;
      const cst = Math.round((r.cost - r.suspectCost) * 100) / 100;
      r.marginPctExSuspect = rev > 0 ? Math.round(((rev - cst) / rev) * 1000) / 10 : null;
      restate(r); // suspect figures are final now, so settle the margin on them
    };
    started.forEach(restateClean);
    repRows.forEach(restateClean);
    weekRows.forEach(restateClean);
    repRows.forEach((r) => r.months.forEach(restateClean));

    // Weeks inside each month, and each rep's months inside that rep.
    for (const m of started) {
      const wk = weekRows.filter((w) => w.monthKey === m.key);
      if (weeksCoverMonth(wk, m)) reconcile(wk, m.cost, (w) => w.cost, (w, v) => { w.cost = v; restate(w); });
      wk.forEach(restate);
    }
    for (const r of repRows) {
      const ms = r.months.filter((m) => m.started);
      reconcile(ms, r.cost, (m) => m.cost, (m, v) => { m.cost = v; restate(m); });
      ms.forEach(restate);
    }

    /* Settle the last cent: months and reps each add up to the year's gross profit
       exactly, as revenue and cost already do. */
    const gpTotal = toDollars((currTotal.revenue - currTotal.suspectRevenue) - (currTotal.cost - currTotal.suspectCost));
    reconcile(started, gpTotal, (r) => r.grossProfit, (r, v) => { r.grossProfit = v; });
    reconcile(repRows, gpTotal, (r) => r.grossProfit, (r, v) => { r.grossProfit = v; });

    const firstSeen = bounds?.[0]?.FIRSTD ? dayKey(bounds[0].FIRSTD) : null;
    const lastSeen  = bounds?.[0]?.LASTD  ? dayKey(bounds[0].LASTD)  : null;

    // Months where finance's own gross profit is the figure (June 2026: Ostendo's inflated average cost), lib/financeMonths.js
    const built = applyFinanceMonths({
      fy, custom: custom || null,
      generatedAt: new Date().toISOString(),
      /* The New Zealand date this was built against. The period can still end
         earlier when the newest invoice on file is older than today; this says
         what the dashboard believes "today" is, so the two are never confused. */
      asOfNZ: today,
      range: { ...range, throughLabel: range.complete ? 'full year' : `to ${range.end}` },
      prior,
      dataAvailable: {
        first: firstSeen, last: lastSeen,
        // Is the whole of THIS financial year on file?
        coversWholeYear: Boolean(firstLoaded && firstLoaded <= range.start),
      },
      months: monthRows,
      weeks:  weekRows,
      reps:   repRows,
      totals: {
        newCustomers: monthRows.some((m) => m.started && m.newCustomers === null)
          ? null
          : monthRows.reduce((acc, m) => acc + (m.newCustomers || 0), 0),
        ...present(currTotal),
        prior:      present(priorTotal),
        growthPct:  priorComparable ? growth(currTotal.revenue, priorTotal.revenue) : null,
        priorComparable,
        comparable: !priorComparable
          ? `no comparison shown, Ostendo's records start ${firstLoaded || 'later'}, so ${prior.start} to ${prior.end} is not fully on file`
          : !range.complete
            ? `1 Apr – ${range.end} vs 1 Apr – ${prior.end}`
            : 'full financial year vs full financial year',
      },
    });
    await accrueRebates(built, range);
    return NextResponse.json(applyRebatesToMargin(built));
  } catch (err) {
    console.error('[ostendo/fy]', err.message);
    return NextResponse.json({ fy, error: err.message, months: [], weeks: [], reps: [], totals: null }, { status: 502 });
  }
}
