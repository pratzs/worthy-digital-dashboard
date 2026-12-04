/**
 * Worthy Products North and Worthy Oceania - one financial year, resolved.
 *
 * Mirrors /api/ostendo/fy so all three companies report the same way: an
 * April–March financial year, a part-finished period compared only against the
 * same number of days last year, and months that have not started reporting
 * nothing rather than a 100% fall.
 *
 * HOW THE FIGURES ARE BUILT
 *   Revenue and counts come from account.move, grouped by day, salesperson and
 *   move type inside Odoo. Credit notes (out_refund) carry positive amounts in
 *   Odoo, so they are negated here; they reduce revenue and are never counted
 *   as orders.
 *
 *   Cost is quantity x product.standard_price. Odoo holds no cost on the
 *   invoice line, so this is today's standard cost rather than the cost at the
 *   time of sale - stated on the dashboard rather than implied. Worthy Oceania
 *   carries no product costs at all, so its margin is reported as unavailable
 *   instead of showing 100%.
 *
 *   Discounts are real: account.move.line.discount is a percentage, populated on
 *   181,892 of 188,229 North lines. Grouping by discount rate lets the value be
 *   recovered without reading every line.
 *
 * Nothing is fetched with a row limit. The previous invoice fetch capped at
 * 10,000 and silently dropped the oldest month.
 */
import { cachedAuth } from '@/lib/odooAuth';
import { loadUnitCosts, makeQtyInProductUnit, ledgerCostByProductMonth } from '@/lib/odooCost';
import { sisterIdsOf, ON_BASIS, sisterDaily, sumSisters, NOT_FREIGHT, FREIGHT_ACCOUNTS, FREIGHT_PRODUCT_IDS } from '@/lib/salesBasis';
import {
  toCents, toDollars, pct1, fyRange, priorRange, fyMonthKeys, parseIso, iso, MONTH_NAMES,
  nzToday, periodMonthKeys, customRange,
} from '@/lib/ostendo';
import { repGroup, usesFinanceBasis } from '@/lib/odooReps';


const ODOO = {
  url: process.env.ODOO_URL, db: process.env.ODOO_DB,
  user: process.env.ODOO_USER, pw: process.env.ODOO_PASSWORD,
};

async function rpc(payload, timeoutMs = 45000) {
  const res = await fetch(`${ODOO.url}/jsonrpc`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs),
  });
  return res.json();
}

/* Every read runs in the company being reported, not in whichever company the
   API user last had selected. Cost (standard_price) is held per company in Odoo,
   so a read with no company context quietly returns the user's default company's
   cost - right today only because that default happens to be Worthy Products. */
const NORTH = 4; // Worthy Products North: dropship costing and unit conversion stay North-as-verified (see docs).
async function connect(cid) {
  const j = await cachedAuth(() => rpc({ jsonrpc: '2.0', method: 'call', id: 1,
    params: { service: 'common', method: 'authenticate', args: [ODOO.db, ODOO.user, ODOO.pw, {}] } }, 15000),
    ODOO.url, ODOO.db, ODOO.user);
  if (!j.result) throw new Error('Odoo authentication failed');
  const uid = j.result;
  return async (model, method, args, kwargs = {}, timeout = 45000) => {
    const scoped = { ...kwargs, context: { allowed_company_ids: [cid], company_id: cid, ...(kwargs.context || {}) } };
    const r = await rpc({ jsonrpc: '2.0', method: 'call', id: 2,
      params: { service: 'object', method: 'execute_kw',
                args: [ODOO.db, uid, ODOO.pw, model, method, args, scoped] } }, timeout);
    if (r.error) throw new Error(r.error.data?.message || r.error.message || `${model}.${method} failed`);
    return r.result;
  };
}

/* Worthy Products (company 4) never includes sales to its sister companies, Dutch Rusk and Worthy Oceania: those are
   transfers between our own companies and are reported separately (sisterSales below, docs/SALES-BASIS.md). */
const notSisterMove = (cid) => (ON_BASIS(cid) ? [['commercial_partner_id', 'not in', sisterIdsOf(cid)]] : []);
const notSisterMoveLine = (cid) => (ON_BASIS(cid) ? [['move_id.commercial_partner_id', 'not in', sisterIdsOf(cid)]] : []);
const notSisterLine = (cid) => (ON_BASIS(cid) ? [['move_id.commercial_partner_id', 'not in', sisterIdsOf(cid)], ...NOT_FREIGHT] : []);   // and never freight
const moveDomain = (cid, start, end) => [
  ['company_id', '=', cid], ['move_type', 'in', ['out_invoice', 'out_refund']],
  ['state', '=', 'posted'], ['invoice_date', '>=', start], ['invoice_date', '<=', end], ...notSisterMove(cid),
];
const lineDomain = (cid, start, end) => [
  ['move_id.company_id', '=', cid], ['move_id.move_type', 'in', ['out_invoice', 'out_refund']],
  ['move_id.state', '=', 'posted'], ['move_id.invoice_date', '>=', start],
  ['move_id.invoice_date', '<=', end], ['display_type', '=', 'product'], ...notSisterLine(cid),
];
/* Grouping by product breaks on lines with no product or no accounting date.
 * Neither can carry a cost, so they are excluded from the cost query only.
 *
 * `type` splits invoices from credit notes. Odoo stores a credit note's line
 * quantity and subtotal as POSITIVE - the sign lives on the move, not the line  - 
 * so summing them raw ADDS the cost of returned goods to cost of sales instead
 * of taking it off. Each side is fetched separately and the credit side negated. */
/* Four fabric variants in Worthy Oceania have an attribute value Odoo cannot
   render, so ANY query that has to name a product dies with "sequence item 1:
   expected str instance, bool found" - which took every product, category and
   margin off that company's page. Excluding them by id lets the other 2,842
   products through; their own figures are fetched separately, by id, where no
   name is needed. Fixing the four records in Odoo makes this unnecessary, and
   the page says so. */
const UNRENDERABLE_VARIANTS = [28085, 28084, 6691, 7503];

/* Odoo's sales teams are not quite the departments Worthy runs. Fashion is part
   of the fabric business, not a department of its own - confirmed by Worthy  - 
   so it is reported inside Textiles. Anything not listed here stands alone. */
const TEAM_DEPARTMENT = { Fashion: 'Textiles' };
const departmentOf = (team) => TEAM_DEPARTMENT[team] || team;

const costLineDomain = (cid, start, end, type) => [
  ...lineDomain(cid, start, end), ['product_id', '!=', false], ['date', '!=', false],
  ...(type ? [['move_id.move_type', '=', type]] : []),
];

/* A line's `price_subtotal` is in the INVOICE's currency, so it cannot be added
   across an Oceania that bills in USD, AUD and NZD. `balance` is the same money
   in the COMPANY's currency, and it is already signed - revenue sits on the
   credit side, so negating it gives a positive sale and a negative return. Every
   line figure goes through here, and nothing negates refunds by hand any more. */
const subOf = (r) => -(Number(r.balance) || 0);

const blank = () => ({ revenue: 0, cost: 0, invoices: 0, credits: 0, creditValue: 0, discount: 0,
                       costedRevenue: 0 });
const add = (t, s) => {
  t.revenue += s.revenue; t.cost += s.cost; t.invoices += s.invoices;
  t.credits += s.credits; t.creditValue += s.creditValue; t.discount += s.discount;
  t.costedRevenue += s.costedRevenue;
  return t;
};
const present = (a, hasCost) => {
  /* MARGIN BASIS: margin and gross profit are worked out on the sales that have a
     cost in Odoo, and only those. Dropship and inter-company products carry no
     standard cost by design, so counting their sales with a cost of zero would
     inflate the margin, and leaving the margin blank hides a real one. Revenue is
     still the full figure; `costCoverage` says what share of it the margin rests on. */
  const gp = a.costedRevenue - a.cost;
  /* Only quote a margin when Odoo actually holds a cost for what was sold.
     Some reps sell almost nothing but freight and service lines, which carry no
     standard cost: summing those as cost zero produced a 100% margin - a number
     that is not just wrong but unbelievable, and one wrong row costs the reader
     their trust in every other row. Where the cost is missing the margin is left
     blank and said to be missing. Revenue and recorded cost are untouched, so
     the rows still add up to the company total. */
  const covered = hasCost && a.costedRevenue > 0;
  return {
    revenue: toDollars(a.revenue),
    cost: hasCost ? toDollars(a.cost) : null,
    grossProfit: covered ? toDollars(gp) : null,
    marginPct: covered ? pct1(gp, a.costedRevenue) : null,
    /* What share of the revenue has a cost behind it, and whether the margin was
       withheld because too little of it did. */
    costCoverage: hasCost ? pct1(a.costedRevenue, a.revenue) : null,
    marginWithheld: hasCost && !covered,
    invoices: a.invoices, credits: a.credits,
    creditValue: toDollars(a.creditValue),
    discounts: toDollars(a.discount),
    /* Revenue with a real cost behind it, and revenue without. A line carrying
       no product, or a product with no standard cost, contributes sales but no
       cost - so its margin reads 100% because the cost is missing, not because
       the sale was that good. */
    costedRevenue:   hasCost ? toDollars(a.costedRevenue) : null,
    uncoveredRevenue: hasCost ? toDollars(a.revenue - a.costedRevenue) : null,
    aov: a.invoices > 0 ? toDollars(a.revenue / a.invoices) : 0,
  };
};
const growth = (c, p) => (p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : null);

/**
 * Make rounded rows add up to the rounded total. Each rep's cost comes back from
 * its own query, so the rows can land a cent away from the company figure. Each
 * keeps its own correctly rounded value; the odd cent goes to the largest row,
 * where it distorts least.
 */
function reconcile(rows, totalDollars, get, set) {
  if (!rows.length) return;
  const totalC = Math.round(totalDollars * 100);
  const sumC = rows.reduce((a, r) => a + Math.round(get(r) * 100), 0);
  let residual = totalC - sumC;
  if (!residual) return;
  const order = [...rows].sort((a, b) => Math.abs(get(b)) - Math.abs(get(a)));
  for (let i = 0; residual !== 0 && i < order.length; i++) {
    const step = residual > 0 ? 1 : -1;
    set(order[i], (Math.round(get(order[i]) * 100) + step) / 100);
    residual -= step;
  }
}
const restate = (r) => {
  if (r.cost == null) return;
  /* A margin withheld for want of cost data stays withheld. Reconciliation
     moves cents between rows; it does not conjure the cost that is missing. */
  if (r.marginWithheld) { r.grossProfit = null; r.marginPct = null; return; }
  // Same basis as present(): the sales that have a cost.
  r.grossProfit = Math.round((r.costedRevenue - r.cost) * 100) / 100;
  r.marginPct = r.costedRevenue > 0 ? Math.round((r.grossProfit / r.costedRevenue) * 1000) / 10 : null;
};

/** "2026-04-17 00:00:00" or "2026-04-17" -> "2026-04-17" */
const dayOf = (v) => String(v ?? '').substring(0, 10);

/* read_group labels its groups for display ("10 Sep 2026", "September 2026").
 * The machine-readable boundary is in __range, so read the key from there. */
const rangeStart = (row, key) => dayOf(row?.__range?.[key]?.from);

/** One company's financial year, worked out from Odoo. Throws if Odoo cannot answer. */
export async function computeFY(cid, fy, custom = null) {
  const today = nzToday();                       // the NZ date, not the server's UTC date
  try {
    const exec = await connect(cid);

    /* Stop at the last invoice Odoo actually holds for this company.
     * Asking read_group for min AND max of the same field is rejected
     * ("Output name 'invoice_date' is used twice"), so take the first and last
     * rows instead. */
    const allPosted = [['company_id', '=', cid],
                       ['move_type', 'in', ['out_invoice', 'out_refund']], ['state', '=', 'posted'], ...notSisterMove(cid)];
    const edge = (order) => exec('account.move', 'search_read', [allPosted],
      { fields: ['invoice_date'], order, limit: 1 }, 20000).catch(() => []);
    const [newest, oldest] = await Promise.all([edge('invoice_date desc'), edge('invoice_date asc')]);
    const lastLoaded  = dayOf(newest?.[0]?.invoice_date);
    const firstLoaded = dayOf(oldest?.[0]?.invoice_date);

    // A chosen period (the dashboard's Chosen dates) or the financial year
    const full = custom ? customRange(custom.from, custom.to, today) : fyRange(fy, today);
    const range = lastLoaded && lastLoaded < full.end ? { ...full, end: lastLoaded } : full;
    const prior = priorRange(range);

    const problems = [];

    /* North reports sales on finance's terms: product lines only. Lines with no
       product (intercompany reimbursements, rent, supplier rebates, freight,
       "Discounts Given") are taken OUT of every revenue aggregate below, by
       emitting a negative adjustment row in the same shape read_group returns
       (same rep, team, partner, currency and date as the invoice it sits on,
       __count 0 so invoice and credit counts are untouched). Every table is
       adjusted the same way, so they all keep adding up to the headline.
       `balance` is the line in company currency, credit-negative, so it IS the
       amount to take off. Not wrapped in a catch: if this fails the page must
       say so rather than quietly show revenue with the non-sales income back in. */
    // Product lines only (finance's basis): Worthy Products, and Worthy Oceania since 25 Nov 2026 (docs/SALES-BASIS.md).
    const financeBasis = usesFinanceBasis(cid) || ON_BASIS(cid);
    /* Read the excluded lines ONCE for the company's whole history and slice by
       date in memory. Several panels need them (months, teams, customers,
       currencies, last year), and fetching per panel made the route slow enough
       to threaten the 60-second limit. */
    let npAll = null;
    const loadNonProduct = async () => {
      const dom = [['move_id.company_id', '=', cid], ['move_id.move_type', 'in', ['out_invoice', 'out_refund']],
                   ['move_id.state', '=', 'posted'], ['display_type', '=', 'product'], ...notSisterMoveLine(cid),
                   // not sales: lines with no product, and freight in any form (never counted)
                   ...(ON_BASIS(cid) ? ['|', '|', ['product_id', '=', false], ['account_id.code', 'in', FREIGHT_ACCOUNTS], ['product_id', 'in', FREIGHT_PRODUCT_IDS]] : [['product_id', '=', false]])];
      const lines = await exec('account.move.line', 'search_read', [dom],
        { fields: ['move_id', 'balance'], limit: 0 }, 45000);
      const ids = [...new Set(lines.map((l) => l.move_id && l.move_id[0]).filter(Boolean))];
      const chunks = [];
      for (let i = 0; i < ids.length; i += 1000) chunks.push(ids.slice(i, i + 1000));
      const info = new Map();
      const reads = await Promise.all(chunks.map((c) => exec('account.move', 'read', [c],
        { fields: ['invoice_user_id', 'invoice_date', 'move_type', 'team_id', 'partner_id', 'currency_id'] }, 45000)));
      for (const moves of reads) for (const m of moves) info.set(m.id, m);
      return lines.map((l) => {
        const m = info.get(l.move_id[0]);
        return m ? { ...m, amount_untaxed_signed: Number(l.balance) || 0, __count: 0 } : null;
      }).filter(Boolean);
    };
    const nonProduct = async (start, end) => {
      if (!financeBasis) return [];
      if (!npAll) npAll = loadNonProduct();
      const all = await npAll;
      return all.filter((m) => (!start || dayOf(m.invoice_date) >= start) && (!end || dayOf(m.invoice_date) <= end));
    };
    const dayRange = (m, key) => ({ __range: { [key]: { from: dayOf(m.invoice_date) } } });
    const asMoveRows = (adj) => adj.map((m) => ({ ...m, ...dayRange(m, 'invoice_date:day') }));

    const pull = async (start, end) => {
      const [moves, prodMonth, discRows] = await Promise.all([
        // Revenue and counts, per day, per rep, per type.
        /* `amount_untaxed` is in each invoice's OWN currency, so summing it adds
           US dollars to New Zealand ones. Worthy Oceania invoices in USD, AUD and
           NZD, and its revenue was understated by about a quarter as a result.
           `amount_untaxed_signed` is the same figure converted to the company's
           currency AND already signed for credit notes - verified on this
           database against hand-signed arithmetic, to the cent. */
        exec('account.move', 'read_group', [moveDomain(cid, start, end),
          ['amount_untaxed_signed:sum'], ['invoice_date:day', 'invoice_user_id', 'move_type']], { lazy: false }),
        // Quantity per product per month - cost is a per-product figure.
        /* Grouping by product asks Odoo to build each product's display name, and
         * Worthy Oceania has variants whose attributes are incomplete, so the
         * whole call fails with "expected str instance, bool found". Reading the
         * lines directly avoids the grouping; if that fails too the reason is
         * reported rather than leaving an empty table with no explanation. */
        Promise.all([
          exec('account.move.line', 'read_group',
            [[...costLineDomain(cid, start, end, 'out_invoice'), ['product_id', 'not in', UNRENDERABLE_VARIANTS]],
             ['quantity:sum', 'balance:sum'], ['product_id', 'product_uom_id', 'date:month']], { lazy: false }),
          exec('account.move.line', 'read_group',
            [[...costLineDomain(cid, start, end, 'out_refund'), ['product_id', 'not in', UNRENDERABLE_VARIANTS]],
             ['quantity:sum', 'balance:sum'], ['product_id', 'product_uom_id', 'date:month']], { lazy: false }),
        ]).then(([inv, ref]) => [
          ...inv,
          /* Returned goods reduce quantity sold and cost of sales. Quantity is
             stored positive on a credit note and still needs negating; the money
             does not, because `balance` already carries the sign. */
          ...ref.map((r) => ({ ...r, quantity: -(Number(r.quantity) || 0) })),
        ])
          .catch(async (e) => {
            problems.push(`grouping lines by product failed (${e.message.slice(0, 90)}); read line by line instead`);
            const rows = [];
            for (let offset = 0; ; offset += 2000) {
              const page = await exec('account.move.line', 'search_read', [costLineDomain(cid, start, end)],
                { fields: ['product_id', 'product_uom_id', 'quantity', 'balance', 'date'], limit: 2000, offset, order: 'id asc' })
                .catch((e2) => { problems.push(`reading lines failed: ${e2.message.slice(0, 90)}`); return null; });
              if (!page) return [];
              rows.push(...page);
              if (page.length < 2000) break;
            }
            // Fold into the same shape read_group would have produced.
            const agg = new Map();
            for (const l of rows) {
              const pid = l.product_id && l.product_id[0]; if (!pid || !l.date) continue;
              const month = String(l.date).substring(0, 7);
              const k = `${pid}|${l.product_uom_id && l.product_uom_id[0]}|${month}`;
              if (!agg.has(k)) agg.set(k, { product_id: l.product_id, product_uom_id: l.product_uom_id, quantity: 0, balance: 0,
                                            __range: { 'date:month': { from: `${month}-01` } } });
              const a = agg.get(k);
              a.quantity += Number(l.quantity) || 0;
              a.balance += Number(l.balance) || 0;
            }
            return [...agg.values()];
          }),
        /* Discount value recovered from the rate each line was sold at. North counts
           product lines only, like its sales and margin: lines with no product are not
           sales (finance's basis), so a discount sitting on one is not a discount given. */
        Promise.all([
          exec('account.move.line', 'read_group', [[...lineDomain(cid, start, end), ['date', '!=', false],
            ...(financeBasis ? [['product_id', '!=', false]] : []),
            ['move_id.move_type', '=', 'out_invoice']], ['balance:sum'], ['date:month', 'discount']],
            { lazy: false }),
          exec('account.move.line', 'read_group', [[...lineDomain(cid, start, end), ['date', '!=', false],
            ...(financeBasis ? [['product_id', '!=', false]] : []),
            ['move_id.move_type', '=', 'out_refund']], ['balance:sum'], ['date:month', 'discount']],
            { lazy: false }),
        ]).then(([inv, ref]) => [...inv, ...ref]).catch(() => []),
      ]);
      const adj = await nonProduct(start, end);
      /* The four Oceania variants Odoo cannot name are left out of prodMonth, so their booked cost would be lost while
         their sales still count (INV/2026/0922, May 2026: $1,521.67 sales, $834.05 cost). Grouping by month alone
         names no product, so their sales and booked cost are read here and added to the month figures. */
      const variantSide = (extra) => exec('account.move.line', 'read_group',
        [[...lineDomain(cid, start, end).filter((d) => !(Array.isArray(d) && d[0] === 'display_type')),
          ['product_id', 'in', UNRENDERABLE_VARIANTS], ['date', '!=', false], ...extra],
         ['balance:sum'], ['date:month']], { lazy: false });
      const variantMonth = ON_BASIS(cid)
        ? await Promise.all([variantSide([['display_type', '=', 'product']]),
                             variantSide([['display_type', '=', 'cogs'], ['account_id.code', '=like', '7%']])])
            .then(([sales, cogs]) => ({ sales, cogs }))
            .catch((e) => { problems.push(`unnamed fabric variants could not be read (${e.message.slice(0, 80)})`); return null; })
        : null;
      return { moves: [...moves, ...asMoveRows(adj)], prodMonth, discRows, variantMonth };
    };

    /* Customers: what they spent in this period, and their whole history, so
       lifetime value and "quiet since" mean what they say. None of these five
       lookups (the two revenue pulls, both customer aggregates, first/last
       invoice per customer) depend on each other's result, so they are fetched
       together instead of two-then-three in series - same queries, same
       `.catch(() => [])` fallbacks, just not waiting on each other first. */
    const custDomain = (start, end) => [...moveDomain(cid, start, end), ['partner_id', '!=', false]];
    const [curr, prev, custPeriodRaw, custLifetimeRaw, npLifetime, firstSeen, lastSeen] = await Promise.all([
      pull(range.start, range.end), pull(prior.start, prior.end),
      exec('account.move', 'read_group', [custDomain(range.start, range.end),
        ['amount_untaxed_signed:sum'], ['partner_id', 'move_type']], { lazy: false }).catch(() => []),
      exec('account.move', 'read_group',
        [[...allPosted, ['partner_id', '!=', false]],
         ['amount_untaxed_signed:sum'], ['partner_id', 'move_type']], { lazy: false }).catch(() => []),
      nonProduct(null, null),
      exec('account.move', 'read_group', [[...allPosted, ['move_type', '=', 'out_invoice']],
        ['invoice_date:min'], ['partner_id']], { lazy: false }).catch(() => []),
      exec('account.move', 'read_group', [[...allPosted, ['move_type', '=', 'out_invoice']],
        ['invoice_date:max'], ['partner_id']], { lazy: false }).catch(() => []),
    ]);
    const custAdj = (adj) => adj.filter((m) => m.partner_id).map((m) => ({ ...m }));
    const inRange = (m) => dayOf(m.invoice_date) >= range.start && dayOf(m.invoice_date) <= range.end;
    const custPeriod = [...custPeriodRaw, ...custAdj(npLifetime.filter(inRange))];
    const custLifetime = [...custLifetimeRaw, ...custAdj(npLifetime)];

    // Product costs, once, for everything either period touched.
    const productIds = [...new Set([...curr.prodMonth, ...prev.prodMonth]
      .map((r) => r.product_id && r.product_id[0]).filter(Boolean))];
    /* Standard cost, or for a dropshipped product the NZD cost booked on the dropship
       receipt. North only: Oceania is left exactly as it was. */
    const { costOf, hasCost, prods } = await loadUnitCosts(exec, cid, productIds, { dropship: cid === NORTH });
    // Oceania sells fabric in metres and yards: cost is per product unit, so convert the line quantity first.
    const qtyOf = await makeQtyInProductUnit(exec, prods, cid !== NORTH);
    /* Worthy Products: margin is on the cost Odoo BOOKED on each invoice (the cost-of-goods lines), which is what
       accounts reports, not on today's standard cost. Keyed product|month; standard cost only where nothing was booked. */
    // The four Oceania variants Odoo cannot name are left out of any product grouping (see UNRENDERABLE_VARIANTS).
    const ledgerCurr = ON_BASIS(cid) ? await ledgerCostByProductMonth(exec, [...lineDomain(cid, range.start, range.end), ['product_id', 'not in', UNRENDERABLE_VARIANTS]], 'date:month', qtyOf) : null;
    const ledgerPrev = ON_BASIS(cid) ? await ledgerCostByProductMonth(exec, [...lineDomain(cid, prior.start, prior.end), ['product_id', 'not in', UNRENDERABLE_VARIANTS]], 'date:month', qtyOf).catch(() => null) : null;
    /** product|month -> { rev, std, unit } in cents, then cost = booked cost where there is one. */
    const costByKey = (rows, ledger) => {
      const agg = new Map();
      for (const r of rows) {
        const pid = r.product_id && r.product_id[0]; const m = rangeStart(r, 'date:month').substring(0, 7);
        if (!pid || !m) continue;
        const k = `${pid}|${m}`; const unit = costOf.get(pid) || 0;
        const a = agg.get(k) || { pid, month: m, rev: 0, std: 0, qty: 0, unit };
        a.rev += toCents(subOf(r)); a.std += toCents(qtyOf(r) * unit); a.qty += qtyOf(r); agg.set(k, a);
      }
      for (const a of agg.values()) {
        const booked = ledger ? ledger.get(`${a.pid}|${a.month}`) : undefined;
        if (booked !== undefined) {
          /* Booked cost, plus today's standard cost on any quantity that had no booked cost (an invoice line with no
             cost-of-goods line), which is exactly what the Sunday email does invoice by invoice. */
          const unbookedQty = a.qty - booked.qty;
          a.cost = toCents(booked.cost) + (Math.abs(unbookedQty) > 1e-6 ? toCents(unbookedQty * a.unit) : 0);
          a.costed = booked.cost !== 0 || a.unit > 0;
        } else {
          a.cost = a.std;
          a.costed = a.unit > 0;
        }
      }
      return agg;
    };

    /** month key "YYYY-MM" -> { cost, discount } in cents */
    const monthExtras = (pack, ledger) => {
      const out = new Map();
      const touch = (k) => { if (!out.has(k)) out.set(k, { cost: 0, discount: 0 }); return out.get(k); };
      for (const a of costByKey(pack.prodMonth, ledger).values()) {
        touch(a.month).cost += a.cost;
        if (a.costed) touch(a.month).costedRev = (touch(a.month).costedRev || 0) + a.rev;
      }
      if (pack.variantMonth) {
        const cogsBy = new Map(pack.variantMonth.cogs.map((r) => [rangeStart(r, 'date:month').substring(0, 7), Number(r.balance) || 0]));
        for (const r of pack.variantMonth.sales) {
          const k = rangeStart(r, 'date:month').substring(0, 7); const c = cogsBy.get(k) || 0;
          if (!k || !c) continue;
          touch(k).cost += toCents(c);
          touch(k).costedRev = (touch(k).costedRev || 0) + toCents(subOf(r));
        }
      }
      for (const r of pack.discRows) {
        const k = rangeStart(r, 'date:month').substring(0, 7);
        const d = Number(r.discount) || 0;
        if (!k || d <= 0 || d >= 100) continue;
        const sub = subOf(r);
        touch(k).discount += toCents(sub / (1 - d / 100) - sub);
      }
      return out;
    };

    /** day -> { total, reps } in cents, revenue and counts only */
    const dayIndex = (pack) => {
      const days = new Map();
      for (const r of pack.moves) {
        const d = rangeStart(r, 'invoice_date:day');
        if (!d) continue;
        const isCredit = r.move_type === 'out_refund';
        // Already signed and already in company currency - do not sign it again.
        const cents = toCents(r.amount_untaxed_signed ?? 0);
        const n = Number(r.__count) || 0;
        const rep = repGroup(cid, r.invoice_user_id ? r.invoice_user_id[1] : 'Unassigned');
        if (!days.has(d)) days.set(d, { total: blank(), reps: new Map() });
        const entry = days.get(d);
        if (!entry.reps.has(rep)) entry.reps.set(rep, blank());
        for (const b of [entry.total, entry.reps.get(rep)]) {
          b.revenue += cents;
          if (isCredit) { b.credits += n; b.creditValue += cents; } else { b.invoices += n; }
        }
      }
      return days;
    };

    const days = dayIndex(curr), daysPrior = dayIndex(prev);

    // New customers by month: the month a customer's FIRST invoice falls in.
    const newCustByMonth = new Map();
    for (const r of firstSeen) {
      const k = dayOf(r.invoice_date).substring(0, 7);
      if (k) newCustByMonth.set(k, (newCustByMonth.get(k) || 0) + 1);
    }
    const firstDataMonth = firstLoaded ? firstLoaded.substring(0, 7) : null;
    const newCustFor = (k) => (firstDataMonth && k <= firstDataMonth) ? null : (newCustByMonth.get(k) || 0);
    const extras = monthExtras(curr, ledgerCurr), extrasPrior = monthExtras(prev, ledgerPrev);

    const sumRange = (idx, from, to, rep = null) => {
      const out = blank();
      for (const [d, e] of idx) {
        if (d < from || d > to) continue;
        if (rep === null) add(out, e.total);
        else if (e.reps.has(rep)) add(out, e.reps.get(rep));
      }
      return out;
    };

    const todayIso = range.end;
    const months = custom ? periodMonthKeys(custom.from, custom.to) : fyMonthKeys(fy);
    const covered = (s) => !firstLoaded || s >= firstLoaded;
    const priorComparable = covered(prior.start);

    const monthRows = months.map(({ key, label, year, monthIdx }) => {
      // A chosen period clips its first and last month to the dates chosen
      const first = custom && `${key}-01` < range.start ? range.start : `${key}-01`;
      const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
      const monthLast = `${key}-${String(lastDay).padStart(2, '0')}`;
      const last = custom && monthLast > custom.to ? custom.to : monthLast;
      const started = first <= todayIso;
      const complete = last <= todayIso;
      const through = complete ? last : (started ? todayIso : null);
      const shift = (s) => `${Number(s.substring(0, 4)) - 1}${s.substring(4)}`;

      const acc = started ? sumRange(days, first, through) : blank();
      if (started) { const x = extras.get(key);
        if (x) { acc.cost = x.cost; acc.discount = x.discount; acc.costedRevenue = x.costedRev || 0; } }
      const pAcc = started ? sumRange(daysPrior, shift(first), shift(through)) : blank();
      if (started) { const x = extrasPrior.get(shift(key));
        if (x) { pAcc.cost = x.cost; pAcc.discount = x.discount; pAcc.costedRevenue = x.costedRev || 0; } }

      return {
        key, label, year, started, complete, through,
        daysInMonth: lastDay,
        newCustomers: started ? newCustFor(key) : null,
        /* The untouched accumulators, so the year's totals can be rounded once
           from the raw figures instead of adding up twelve already-rounded
           months. Stripped before the response goes out. */
        __acc: acc, __pAcc: pAcc,
        ...present(acc, hasCost),
        prior: present(pAcc, hasCost),
        priorComparable: started && covered(shift(first)),
        growthPct: started && covered(shift(first)) ? growth(acc.revenue, pAcc.revenue) : null,
      };
    });

    /* Weeks inside each month run Monday to Sunday. The first and last week of a
     * month are clipped to the month, so a month that starts mid-week opens with
     * a short week 1. `days` / `expectedDays` say how long the bucket really is,
     * so a short stub is never mistaken for a collapse in trade. Cost is only
     * held per month, so a week reports revenue and counts without a margin. */
    const weekRows = [];
    let sisterSalesFy = null;
    for (const m of monthRows) {
      if (!m.started) continue;
      const lead = (new Date(`${m.key}-01T00:00:00Z`).getUTCDay() + 6) % 7;   // 0 = month starts on a Monday
      /* A week that straddles two months is ONE week, Monday to Sunday (4 Dec 2026: "weekly should start by the week"):
         it belongs to the month it ends in, so 30 Nov to 6 Dec is December's week 1, and the short stub at the end of the
         earlier month is not a week of its own. Months and the year are unchanged. The financial year's first month
         has no earlier month, so it still opens with a short week. */
      const mIdx = monthRows.indexOf(m), prevRow = monthRows[mIdx - 1], nextRow = monthRows[mIdx + 1];
      const nextLead = nextRow ? (new Date(`${nextRow.key}-01T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
      const mergeBack = Boolean(prevRow && prevRow.started && lead > 0);
      const mergeFwd = Boolean(nextRow && nextRow.started && nextLead > 0);
      for (let w = 1; w <= 6; w++) {
        let from = w === 1 ? 1 : (w - 1) * 7 - lead + 1;
        if (from > m.daysInMonth) continue;
        const to = Math.min(w * 7 - lead, m.daysInMonth);
        if (to === m.daysInMonth && mergeFwd && w > 1) continue;   // its days are the next month's week 1
        if (w === 1 && mergeBack) from = 1 - lead;
        const fromDate = new Date(Date.UTC(Number(m.key.slice(0, 4)), Number(m.key.slice(5, 7)) - 1, from));
        const fromIso0 = fromDate.toISOString().slice(0, 10);
        const toIso = `${m.key}-${String(to).padStart(2, '0')}`;
        if (custom && toIso < range.start) continue;   // a week before the chosen dates
        const fromIso = custom && fromIso0 < range.start ? range.start : fromIso0;
        if (fromIso > todayIso) continue;
        const cappedTo = toIso <= todayIso ? toIso : todayIso;
        weekRows.push({
          monthKey: m.key, monthLabel: m.label, week: w,
          label: `${m.label} W${w}`,
          dateRange: w === 1 && mergeBack && !custom ? `${Number(fromIso.slice(8))} ${prevRow.label}–${to} ${m.label}` : `${Number(fromIso.slice(8))}–${to} ${m.label}`,
          start: fromIso, end: cappedTo,
          days: Math.round((parseIso(cappedTo) - parseIso(fromIso)) / 86400000) + 1,
          expectedDays: Math.round((parseIso(toIso) - parseIso(fromIso0)) / 86400000) + 1,
          complete: toIso <= todayIso,
          ...present(sumRange(days, fromIso, cappedTo), false),
        });
      }
    }

    /* Worthy Products (company 4) only: sales to the sister companies, and Worthy Products' own invoiced lines with no
       product (freight recharged etc.), so the page can reconcile back to everything invoiced. Same basis as
       lib/salesBasis.js and the Sunday email. */
    if (ON_BASIS(cid)) {
      try {
        const sisterDays = await sisterDaily(exec, range.start, range.end, cid, UNRENDERABLE_VARIANTS);
        const npRows = await nonProduct(range.start, range.end);
        const otherBetween = (from, to) => Math.round(-npRows.filter((m) => { const d = dayOf(m.invoice_date); return d >= from && d <= to; })
          .reduce((t, m) => t + (Number(m.amount_untaxed_signed) || 0), 0) * 100) / 100;
        for (const w of weekRows) { w.sisters = sumSisters(sisterDays, w.start, w.end); w.otherInvoicedLines = otherBetween(w.start, w.end); }
        for (const m of monthRows) if (m.started) { m.sisters = sumSisters(sisterDays, `${m.key}-01`, m.through); m.otherInvoicedLines = otherBetween(`${m.key}-01`, m.through); }
        sisterSalesFy = { ...sumSisters(sisterDays, range.start, range.end), otherInvoicedLines: otherBetween(range.start, range.end) };
      } catch (e) { problems.push(`sister company sales could not be read (${String(e.message).slice(0, 80)})`); }
    }

    /* Cost per salesperson.
     * Odoo does not store the salesperson on the invoice line, but the line CAN
     * be filtered through move_id.invoice_user_id, so one grouped query per rep
     * gives that rep's quantity by product and month - and therefore their cost
     * and margin. Sixteen reps come back in a few seconds at four at a time. */
    /* rep group name -> every Odoo user id behind it. "Direct" is several people. */
    const repIds = new Map();
    for (const r of curr.moves) {
      const id = r.invoice_user_id ? r.invoice_user_id[0] : null;
      const nm = repGroup(cid, r.invoice_user_id ? r.invoice_user_id[1] : 'Unassigned');
      if (id) { if (!repIds.has(nm)) repIds.set(nm, new Set()); repIds.get(nm).add(id); }
    }
    /** rep name -> Map(monthKey -> cost in cents), and a whole-period total */
    const repCost = new Map();
    if (hasCost && repIds.size) {
      const entries = [...repIds];
      /* Every credit-note line at once, with the salesperson of its move, so the
         per-rep loop below needs only ONE query each instead of two. */
      const refundByRep = new Map();
      try {
        const [refMoves, refLines] = await Promise.all([
          exec('account.move', 'search_read',
            [[...moveDomain(cid, range.start, range.end), ['move_type', '=', 'out_refund']]],
            { fields: ['invoice_user_id'], limit: 0 }, 25000),
          exec('account.move.line', 'search_read',
            [[...costLineDomain(cid, range.start, range.end, 'out_refund'),
              ['product_id', 'not in', UNRENDERABLE_VARIANTS]]],
            { fields: ['move_id', 'product_id', 'product_uom_id', 'quantity', 'balance', 'date'], limit: 0 }, 25000),
        ]);
        const repOfMove = new Map(refMoves.map((m) => [m.id, repGroup(cid, m.invoice_user_id ? m.invoice_user_id[1] : 'Unassigned')]));
        for (const l of refLines) {
          const name = repOfMove.get(l.move_id && l.move_id[0]); if (!name || !l.date) continue;
          if (!refundByRep.has(name)) refundByRep.set(name, []);
          refundByRep.get(name).push({
            // Quantity is positive on a credit note and needs negating; `balance`
            // already carries the sign, so it is passed straight through.
            product_id: l.product_id, product_uom_id: l.product_uom_id, quantity: -(Number(l.quantity) || 0),
            balance: Number(l.balance) || 0,
            __range: { 'date:month': { from: `${String(l.date).substring(0, 7)}-01` } },
          });
        }
      } catch (e) { problems.push(`credit-note lines could not be split by rep (${e.message.slice(0, 80)})`); }

      const runOne = async ([name, ids]) => {
        try {
          const inv = await exec('account.move.line', 'read_group',
            [[...costLineDomain(cid, range.start, range.end, 'out_invoice'), ['move_id.invoice_user_id', 'in', [...ids]],
              ['product_id', 'not in', UNRENDERABLE_VARIANTS]],
             ['quantity:sum', 'balance:sum'], ['product_id', 'product_uom_id', 'date:month']], { lazy: false }, 30000);
          const rows = [...inv, ...(refundByRep.get(name) || [])];
          const repLedger = ON_BASIS(cid)
            ? await ledgerCostByProductMonth(exec, [...lineDomain(cid, range.start, range.end), ['move_id.invoice_user_id', 'in', [...ids]], ['product_id', 'not in', UNRENDERABLE_VARIANTS]], 'date:month', qtyOf)
            : null;
          /* Costed revenue is kept per month as well as for the year. Carrying
             only the year figure made a single month's cost coverage read against
             twelve months of costed sales - 3,066% for one rep - which is how a
             month with no cost at all still passed for a real 100% margin. */
          const byMonth = new Map(), crByMonth = new Map();
          let total = 0, costedRev = 0;
          for (const a of costByKey(rows, repLedger).values()) {
            byMonth.set(a.month, (byMonth.get(a.month) || 0) + a.cost);
            total += a.cost;
            if (a.costed) {
              costedRev += a.rev;
              crByMonth.set(a.month, (crByMonth.get(a.month) || 0) + a.rev);
            }
          }
          repCost.set(name, { byMonth, crByMonth, total, costedRev });
        } catch (e) {
          problems.push(`cost for ${name} could not be read (${e.message.slice(0, 80)})`);
        }
      };
      // Four at a time - fast enough, and gentle on Odoo.
      for (let i = 0; i < entries.length; i += 4) {
        await Promise.all(entries.slice(i, i + 4).map(runOne));
      }
    }
    const repHasCost = repCost.size > 0;

    const repNames = new Set();
    for (const [, e] of days) for (const k of e.reps.keys()) repNames.add(k);
    for (const [, e] of daysPrior) for (const k of e.reps.keys()) repNames.add(k);

    const repRows = [...repNames].map((name) => {
      const c = sumRange(days, range.start, range.end, name);
      const p = sumRange(daysPrior, prior.start, prior.end, name);
      const rc = repCost.get(name);
      const withCost = (acc, cents, costedRev) => (rc ? { ...acc, cost: cents || 0, costedRevenue: costedRev || 0 } : acc);
      return {
        name,
        ...present(withCost(c, rc?.total, rc?.costedRev), Boolean(rc)),
        prior: present(p, false),
        growthPct: priorComparable ? growth(c.revenue, p.revenue) : null,
        months: monthRows.map((m) => {
          const acc = m.started ? sumRange(days, `${m.key}-01`, m.through, name) : blank();
          return {
            key: m.key, label: m.label, started: m.started,
            ...present(withCost(acc, rc?.byMonth.get(m.key), rc?.crByMonth.get(m.key)), Boolean(rc) && m.started),
          };
        }),
        // Cost is held per month, so a week shows revenue and orders without a margin.
        weeks: weekRows.map((w) => ({
          monthKey: w.monthKey, week: w.week,
          ...present(sumRange(days, w.start, w.end, name), false),
        })),
      };
    }).filter((r) => r.revenue !== 0 || r.invoices > 0 || r.credits > 0)
      .sort((a, b) => b.revenue - a.revenue);

    const started = monthRows.filter((m) => m.started);
    /* Add up the RAW accumulators. Summing the rounded months instead let half a
       cent per month accumulate - the year's cost landed two cents above the true
       figure, and reconciliation then pushed those two cents onto the largest
       rep, where they showed. Round once, at the end. */
    const total = blank();
    for (const m of started) add(total, m.__acc);
    const priorTotal = blank();
    for (const m of started) add(priorTotal, m.__pAcc);
    for (const m of monthRows) { delete m.__acc; delete m.__pAcc; }

    /* ── Analytics tables, on the same financial year as everything else ───── */
    const netBy = (rows) => {
      const m = new Map();
      for (const r of rows) {
        const id = r.partner_id && r.partner_id[0]; if (!id) continue;
        const sign = r.move_type === 'out_refund' ? -1 : 1;
        const cur = m.get(id) || { name: r.partner_id[1], cents: 0, orders: 0 };
        // Company currency, already signed - see the note on the moves query.
        cur.cents += toCents(r.amount_untaxed_signed ?? 0);
        if (sign > 0) cur.orders += Number(r.__count) || 0;
        m.set(id, cur);
      }
      return m;
    };
    const periodBy = netBy(custPeriod), lifetimeBy = netBy(custLifetime);
    const lastBy = new Map(lastSeen.map((r) => [r.partner_id && r.partner_id[0], dayOf(r.invoice_date)]));
    const firstBy = new Map(firstSeen.map((r) => [r.partner_id && r.partner_id[0], dayOf(r.invoice_date)]));
    const asOf = parseIso(range.end);

    const customers = [...lifetimeBy].map(([id, v]) => {
      const last = lastBy.get(id) || null;
      const daysSince = last ? Math.floor((asOf - parseIso(last)) / 86400000) : null;
      const p = periodBy.get(id);
      return {
        customer: v.name,
        revenue: toDollars(p?.cents || 0), orderCount: p?.orders || 0,
        lifetimeRevenue: toDollars(v.cents), lifetimeOrders: v.orders,
        firstOrder: firstBy.get(id) || null, lastOrder: last, lastOrderDays: daysSince,
        status: daysSince === null ? 'Unknown' : daysSince > 90 ? 'Lapsed'
              : daysSince > 45 ? 'At Risk' : 'Active',
      };
    });

    // Products and categories from the same aggregate the cost came from.
    const prodAgg = new Map();
    for (const r of curr.prodMonth) {
      const id = r.product_id && r.product_id[0]; if (!id) continue;
      const cur = prodAgg.get(id) || { name: r.product_id[1], qty: 0, cents: 0 };
      cur.qty += qtyOf(r);
      cur.cents += toCents(subOf(r));
      prodAgg.set(id, cur);
    }
    const catOf = new Map(prods.map((p) => [p.id, p.categ_id ? p.categ_id[1] : 'Uncategorised']));
    const productCost = new Map();
    for (const a of costByKey(curr.prodMonth, ledgerCurr).values()) productCost.set(a.pid, (productCost.get(a.pid) || 0) + a.cost);
    const productRows = [...prodAgg].map(([id, v]) => {
      const cost = toDollars(productCost.get(id) || 0);   // costByKey works in micro-dollars (lib/ostendo.js)
      return {
        code: String(id), title: v.name, category: catOf.get(id) || 'Uncategorised',
        unitsSold: Math.round(v.qty), rawQty: v.qty, revenue: toDollars(v.cents),
        cost: hasCost ? toDollars(toCents(cost)) : null,
        margin: hasCost ? pct1(v.cents - toCents(cost), v.cents) : null,
      };
    }).sort((a, b) => b.revenue - a.revenue);

    const catAgg = new Map();
    for (const p of productRows) {
      const cur = catAgg.get(p.category) || { revenue: 0, cost: 0, units: 0, products: 0 };
      /* Sum the RAW quantities and round once at the end. Adding up units that
         were each already rounded to a whole item let half a unit per product
         accumulate - 2.29 units across Soft Drinks - so the category total did
         not equal the products beneath it. */
      cur.revenue += p.revenue; cur.cost += p.cost || 0; cur.units += p.rawQty; cur.products += 1;
      catAgg.set(p.category, cur);
    }
    for (const p of productRows) delete p.rawQty;
    const categoryRows = [...catAgg].map(([category, v]) => ({
      category, productCount: v.products, unitsSold: Math.round(v.units),
      revenue: Math.round(v.revenue * 100) / 100,
      cost: hasCost ? Math.round(v.cost * 100) / 100 : null,
      margin: hasCost ? pct1(toCents(v.revenue - v.cost), toCents(v.revenue)) : null,
    })).sort((a, b) => b.revenue - a.revenue);

    /* The month column has a TOTAL under it, so it has to add up to it. The
       year is rounded once from the raw figures and each month is rounded on its
       own, which leaves a cent or two between them; the same largest-remainder
       pass used for the reps settles it, so every month keeps its own correct
       value except the largest, which carries the odd cent. */
    {
      const fin = present(total, hasCost);
      const startedRows = monthRows.filter((m) => m.started);
      reconcile(startedRows, fin.revenue, (m) => m.revenue, (m, v) => { m.revenue = v; });
      if (hasCost) {
        const costed = startedRows.filter((m) => m.cost != null);
        reconcile(costed, fin.cost, (m) => m.cost, (m, v) => { m.cost = v; });
        costed.forEach(restate);
      }
      const withDisc = startedRows.filter((m) => m.discounts != null);
      reconcile(withDisc, fin.discounts, (m) => m.discounts, (m, v) => { m.discounts = v; });
      const withCredit = startedRows.filter((m) => m.creditValue != null);
      reconcile(withCredit, fin.creditValue, (m) => m.creditValue, (m, v) => { m.creditValue = v; });
    }

    /* Rows must add up to the totals printed beneath them. */
    if (hasCost) {
      const costed = repRows.filter((r) => r.cost != null);
      reconcile(costed, present(total, true).cost, (r) => r.cost, (r, v) => { r.cost = v; });
      costed.forEach(restate);
      for (const r of costed) {
        const ms = r.months.filter((m) => m.started && m.cost != null);
        reconcile(ms, r.cost, (m) => m.cost, (m, v) => { m.cost = v; });
        ms.forEach(restate);
      }
    }

    /* Stock on hand, for the products that actually get shown and no others.
       `qty_available` is computed per product, so asking for all few-thousand
       would cost ~13s on a route that already takes 25; the 60-odd rows on
       screen cost about 260ms. Company context matters - without it Odoo sums
       the quantity across every company on the database. */
    /* Why some revenue carries no cost. Odoo does hold a cost price for virtually
       every product Worthy sells - the gap is almost entirely invoice lines with
       NO product on them at all: freight recharges, pallet rent, expense
       reimbursements and supplier rebate claims, typed in by hand. Real income,
       but nothing was bought to earn it, so there is no cost of sales to show.
       Split it here so the page can say which is which instead of guessing. */
    /* Worthy Oceania is two businesses inside one Odoo company - fabric under
       "Textiles", the Worthy product range under "WOL Products", plus a small
       "Fashion" team - and they are told apart by the sales team on the invoice.
       North is split the same way (Route, Online, Direct), so this is offered for
       any company that uses teams rather than being special-cased to Oceania. */
    /* Teams, the unrenderable-variant gap, currencies and non-stock revenue are
       four independent lookups that each catch their own errors into `problems`
       - none of them can throw past its own try/catch. They used to run one
       after another, which only adds their round-trip times together for no
       reason. North alone carries enough of these that the serial total pushed
       the whole route past Vercel's 60s function limit while the exact same
       work, run against Odoo directly, finished in under 30s - the requests
       were real, just needlessly queued behind each other. Running them
       together (and running the excluded-variant loop's own four lookups
       together too) changes nothing about what is returned, only how long it
       takes to get there. */
    let teams = null, excludedProducts = null, currencies = null, nonStockRevenue = null;
    await Promise.all([
      (async () => {
        try {
          const pull = (from, to) => exec('account.move', 'read_group',
            [moveDomain(cid, from, to), ['amount_untaxed_signed:sum'],
             ['team_id', 'invoice_date:month', 'move_type']], { lazy: false });
          const [nowRaw, beforeRaw, npNow, npBefore] = await Promise.all([
            pull(range.start, range.end), pull(prior.start, prior.end).catch(() => []),
            nonProduct(range.start, range.end), nonProduct(prior.start, prior.end),
          ]);
          const monthRows_ = (adj) => adj.map((m) => ({ ...m, ...dayRange(m, 'invoice_date:month') }));
          const now = [...nowRaw, ...monthRows_(npNow)];
          const before = [...beforeRaw, ...monthRows_(npBefore)];
          const fold = (rows) => {
            const m = new Map();
            for (const r of rows) {
              const team = r.team_id ? r.team_id[1] : 'Unassigned';
              const name = departmentOf(team);
              const key = rangeStart(r, 'invoice_date:month').substring(0, 7);
              const cents = toCents(r.amount_untaxed_signed ?? 0);
              const n = Number(r.__count) || 0;
              if (!m.has(name)) m.set(name, { revenue: 0, invoices: 0, credits: 0, months: new Map(), teams: new Set() });
              const t = m.get(name);
              t.teams.add(team);
              t.revenue += cents;
              if (r.move_type === 'out_refund') t.credits += n; else t.invoices += n;
              if (key) t.months.set(key, (t.months.get(key) || 0) + cents);
            }
            return m;
          };
          const cur = fold(now), prev = fold(before);
          teams = [...cur].map(([name, t]) => ({
            name,
            // The Odoo teams behind this department, when it is more than one.
            madeUpOf: t.teams.size > 1 ? [...t.teams].sort() : null,
            revenue: toDollars(t.revenue), invoices: t.invoices, credits: t.credits,
            share: pct1(t.revenue, [...cur.values()].reduce((a, x) => a + x.revenue, 0)),
            prior: toDollars(prev.get(name)?.revenue || 0),
            growthPct: priorComparable && prev.get(name)?.revenue > 0
              ? growth(t.revenue, prev.get(name).revenue) : null,
            months: monthRows.filter((m) => m.started)
              .map((m) => ({ key: m.key, label: m.label, revenue: toDollars(t.months.get(m.key) || 0) })),
          })).sort((a, b) => b.revenue - a.revenue);
          /* The teams must come to the company total, or the split is telling a
             different story from the headline. */
          reconcile(teams, present(total, hasCost).revenue, (t) => t.revenue, (t, v) => { t.revenue = v; });
        } catch (e) {
          problems.push(`sales teams could not be read (${e.message.slice(0, 80)})`);
        }
      })(),

      /* What was left out, and what it is worth - so the gap is a stated figure
         rather than a silent omission. Queried by id, and named from the template,
         because it is only the VARIANT name Odoo cannot build. The four ids used
         to be looked up one after another; they are independent, so they now run
         together. */
      (async () => {
        try {
          const hits = (await Promise.all(UNRENDERABLE_VARIANTS.map(async (pid) => {
            const rows = await exec('account.move.line', 'read_group',
              [[...lineDomain(cid, range.start, range.end), ['product_id', '=', pid]],
               ['balance:sum', 'quantity:sum'], []], { lazy: false }).catch(() => []);
            const revenue = rows.reduce((a, r) => a + subOf(r), 0);
            const units = rows.reduce((a, r) => a + (Number(r.quantity) || 0), 0);
            if (!rows.length || (revenue === 0 && units === 0)) return null;
            const info = await exec('product.product', 'read', [[pid]],
              { fields: ['default_code', 'product_tmpl_id'] }).catch(() => []);
            return {
              id: pid, code: info[0]?.default_code || String(pid),
              title: info[0]?.product_tmpl_id ? info[0].product_tmpl_id[1] : String(pid),
              revenue: toDollars(toCents(revenue)), unitsSold: Math.round(units),
            };
          }))).filter(Boolean);
          if (hits.length) {
            excludedProducts = {
              reason: 'Odoo cannot build a name for these variants, which stops it grouping ANY product for this company. They are left out of the product and category tables; their sales are still counted in every total.',
              revenue: Math.round(hits.reduce((a, h) => a + h.revenue, 0) * 100) / 100,
              products: hits,
            };
          }
        } catch (e) { problems.push(`could not measure the excluded variants (${e.message.slice(0, 80)})`); }
      })(),

      /* Which currencies the invoices were actually raised in. Everything above is
         stated in the company's own currency; saying so, with the split, stops a
         reader wondering whether a USD invoice was counted at face value. */
      (async () => {
        try {
          const grouped = await exec('account.move', 'read_group',
            [moveDomain(cid, range.start, range.end), ['amount_untaxed_signed:sum'], ['currency_id']],
            { lazy: false });
          /* Fold the non-product adjustments INTO the matching currency row. They are
             one row per excluded line, so listing them as rows would print the same
             currency hundreds of times. */
          const byCurrency = new Map(grouped.map((r) => [r.currency_id ? r.currency_id[0] : null, { ...r }]));
          for (const a of await nonProduct(range.start, range.end)) {
            const t = byCurrency.get(a.currency_id ? a.currency_id[0] : null);
            if (t) t.amount_untaxed_signed = (Number(t.amount_untaxed_signed) || 0) + a.amount_untaxed_signed;
          }
          const rows = [...byCurrency.values()];
          const home = (await exec('res.company', 'read', [[cid]], { fields: ['currency_id'] }))[0]?.currency_id?.[1];
          currencies = {
            company: home,
            raisedIn: rows.map((r) => ({ code: r.currency_id ? r.currency_id[1] : '(none)',
              documents: Number(r.__count) || 0,
              revenueInCompanyCurrency: toDollars(toCents(r.amount_untaxed_signed ?? 0)) }))
              .sort((a, b) => b.revenueInCompanyCurrency - a.revenueInCompanyCurrency),
          };
        } catch (e) { problems.push(`currencies could not be read (${e.message.slice(0, 80)})`); }
      })(),

      (async () => {
        try {
          const rows = await exec('account.move.line', 'read_group',
            [[...lineDomain(cid, range.start, range.end), ['product_id', '=', false]],
             ['balance:sum'], []], { lazy: false });
          // `balance` is already signed, so invoices and credit notes add together.
          nonStockRevenue = toDollars(toCents(rows.reduce((a, r) => a + subOf(r), 0)));
        } catch (e) {
          problems.push(`non-stock revenue could not be split out (${e.message.slice(0, 80)})`);
        }
      })(),
    ]);

    const topProducts = productRows.slice(0, 50);
    const topMoving = [...productRows].sort((a, b) => b.unitsSold - a.unitsSold).slice(0, 25);
    const showIds = [...new Set([...topProducts, ...topMoving].map((r) => Number(r.code)))];
    /* Stock on hand (per visible product) and slow-moving stock (its own
       stock.quant aggregate) are two more independent lookups - same reasoning
       as the four above, run together rather than one after another. */
    let slowMoving = [];
    await Promise.all([
      (async () => {
        if (!showIds.length) return;
        try {
          const stock = await exec('product.product', 'read', [showIds],
            { fields: ['qty_available'], context: { allowed_company_ids: [cid], company_id: cid } });
          const onHand = new Map(stock.map((r) => [r.id, Number(r.qty_available) || 0]));
          for (const r of [...topProducts, ...topMoving]) {
            const q = onHand.get(Number(r.code));
            r.onHand = q === undefined ? null : Math.round(q);
          }
        } catch (e) {
          problems.push(`stock on hand unavailable (${e.message.slice(0, 80)})`);
        }
      })(),

      /* Slow movers: stock held today against what sold in the period.
         On hand comes from stock.quant (internal locations, this company) summed
         inside Odoo in one call. Asking product.product for qty_available on every
         product is what costs ~13s, so it is not used here. Capital tied up is
         on hand x today's standard cost, the same cost basis as the margins. A
         product ranks by capital x the share of its stock that did NOT sell.
         The variants Odoo cannot name are left out of the query, because grouping
         by product asks Odoo to name every one and the whole call fails on them. */
      (async () => {
        try {
          const quants = await exec('stock.quant', 'read_group',
            [[['location_id.usage', '=', 'internal'], ['company_id', '=', cid], ['product_id', 'not in', UNRENDERABLE_VARIANTS]],
             ['quantity:sum'], ['product_id']],
            { lazy: false }, 60000);
          const held = quants.map((q) => ({ id: q.product_id && q.product_id[0], qty: Number(q.quantity) || 0 }))
            .filter((h) => h.id && h.qty > 0);
          if (held.length) {
            const info = await exec('product.product', 'read', [held.map((h) => h.id)],
              { fields: ['name', 'default_code', 'categ_id', 'standard_price'],
                context: { allowed_company_ids: [cid], company_id: cid } }, 60000);
            const meta = new Map(info.map((r) => [r.id, r]));
            slowMoving = held.map((h) => {
              const m = meta.get(h.id) || {};
              const sold = prodAgg.get(h.id)?.qty || 0;
              const unit = Number(m.standard_price) || 0;
              const tied = hasCost ? Math.round(h.qty * unit) : null;
              const unsold = 1 - Math.min(sold / h.qty, 1);
              return {
                code: m.default_code || String(h.id), title: m.name || String(h.id),
                category: m.categ_id ? m.categ_id[1] : 'Uncategorised',
                onHand: Math.round(h.qty), unitsSold: Math.round(sold), lockedCapital: tied,
                score: (tied === null ? h.qty : tied) * unsold,
              };
            }).filter((r) => r.score > 0 && (r.lockedCapital === null || r.lockedCapital > 0))
              .sort((a, b) => b.score - a.score).slice(0, 30)
              .map(({ score, ...rest }) => rest);
          }
        } catch (e) {
          problems.push(`slow-moving stock could not be read (${e.message.slice(0, 80)})`);
        }
      })(),
    ]);

    const byRev = (a, b) => b.revenue - a.revenue;
    return ({
      fy, company: cid, custom: custom || null, nonStockRevenue, teams, excludedProducts, currencies,
      /* What "revenue" means in this payload. For North it is finance's basis,
         and nonStockRevenue is the non-product income that was left OUT of it. */
      salesBasis: financeBasis
        ? 'product lines only; lines with no product (reimbursements, rent, rebates, freight, discount lines) are excluded'
        : 'all invoice lines',
      nonStockExcluded: financeBasis,
      products:   topProducts,
      fastMoving: topMoving,
      slowMoving,
      categories: categoryRows.slice(0, 30),
      customers:  customers.filter((c) => c.orderCount > 0).sort(byRev).slice(0, 100),
      clv:        [...customers].sort((a, b) => b.lifetimeRevenue - a.lifetimeRevenue).slice(0, 50),
      churned:    customers.filter((c) => c.status === 'Lapsed' && c.lifetimeRevenue > 0)
                           .sort((a, b) => b.lifetimeRevenue - a.lifetimeRevenue).slice(0, 50),
      atRisk:     customers.filter((c) => c.status === 'At Risk')
                           .sort((a, b) => b.lifetimeRevenue - a.lifetimeRevenue).slice(0, 50),
      generatedAt: new Date().toISOString(),
      /* The New Zealand date this was built against. The period can still end
         earlier when the newest invoice on file is older than today; this says
         what the dashboard believes "today" is, so the two are never confused. */
      asOfNZ: today,
      range, prior,
      dataAvailable: { first: firstLoaded, last: lastLoaded,
                       coversWholeYear: Boolean(firstLoaded && firstLoaded <= range.start) },
      costBasis: hasCost && ON_BASIS(cid)
        ? "cost is what Odoo booked on each invoice (cost of goods), plus today's standard cost for any quantity that had no booked cost; freight and sales to our own companies are not counted. Same rule as the Sunday sales emails"
        : hasCost
        ? "gross profit and margin are on the sales that have a cost in Odoo; sales of a product with no cost at all are in Revenue but not in Gross Profit. Cost is the product standard cost as it stands today, not the cost at the time of sale; a dropshipped product with no standard cost uses the NZD cost booked on its dropship receipt"
        : "no product costs are held in Odoo for this company, so margin cannot be calculated",
      hasCost,
      // Anything that could not be read, said out loud rather than left blank.
      problems: [...new Set(problems)],
      months: monthRows,
      weeks: weekRows,
      // Worthy Products only: sales to Dutch Rusk and Worthy Oceania, kept out of every figure above (docs/SALES-BASIS.md).
      sisterSales: sisterSalesFy,
      reps: repRows,
      repMarginAvailable: repHasCost,
      repMarginNote: repHasCost
        ? 'Rep margin is available for the year and for each month. Weekly rep figures show revenue and orders only, because cost is held per month.'
        : 'Rep margin is unavailable for this company.',
      totals: {
        ...present(total, hasCost),
        prior: present(priorTotal, hasCost),
        growthPct: priorComparable ? growth(total.revenue, priorTotal.revenue) : null,
        priorComparable,
        comparable: !priorComparable
          ? `no comparison shown, Odoo's records start ${firstLoaded || 'later'}, so ${prior.start} to ${prior.end} is not fully on file`
          : !range.complete ? `1 Apr – ${range.end} vs 1 Apr – ${prior.end}`
          : 'full financial year vs full financial year',
      },
    });
  } catch (err) {
    console.error('[odoo/fy]', err.message);
    throw err;
  }
}
