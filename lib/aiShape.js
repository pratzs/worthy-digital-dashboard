/**
 * Keeps an AI tool's answer to what a chat can read in one go (1 Dec 2026). A financial year answered with every rep's every
 * week came to 340 KB and South debtors with every invoice to 500 KB: ChatGPT cuts off or refuses replies that size, and an
 * answer read from half the data is a wrong answer. Totals and summaries always come back whole; the long lists come back
 * when asked for (a rep, a customer, a section), or as their top rows WITH a note of how many there are in all, so the AI
 * never mistakes a top list for the whole.
 */
const top = (arr, n, by) => {
  if (!Array.isArray(arr)) return arr;
  const sorted = by ? [...arr].sort((a, b) => (Number(b?.[by]) || 0) - (Number(a?.[by]) || 0)) : arr;
  return sorted.slice(0, n);
};
const note = (out, key, arr, n, what) => { if (Array.isArray(arr) && arr.length > n) out[`${key}Note`] = `Top ${n} of ${arr.length} ${what} shown. Ask for one by name for the rest.`; };
const like = (a, b) => String(a || '').toLowerCase().includes(String(b || '').toLowerCase().trim());

/** get_financial_year / get_south_financial_year / get_product_analytics */
export function shapeYear(r, input = {}) {
  if (!r || typeof r !== 'object') return r;
  const detail = String(input.detail || 'summary');
  const rep = String(input.rep || '').trim();
  const out = { ...r };
  if (Array.isArray(r.reps)) {
    if (rep) {
      out.reps = r.reps.filter((x) => like(x.name, rep) || String(x.code || '') === rep);
      if (!out.reps.length) out.repsNote = `No rep matching "${rep}". Reps: ${r.reps.map((x) => x.name).join(', ')}.`;
    } else {
      // Every rep's totals; months only with detail=reps, weeks only for one rep
      out.reps = r.reps.map(({ weeks, months, ...x }) => (detail === 'reps' ? { ...x, months } : x));
      out.repsNote = 'Each rep\'s totals for the year. detail=reps adds their months; rep=<name> gives one rep\'s months and weeks.';
    }
  }
  if (Array.isArray(r.weeks) && detail !== 'weeks') { out.weeks = r.weeks.slice(-8); out.weeksNote = `Last 8 of ${r.weeks.length} weeks shown; detail=weeks gives them all.`; }
  const lists = [['customers', 100, 'customers'], ['clv', 50, 'customers by lifetime value'], ['atRisk', 50, 'customers at risk'], ['churned', 50, 'lost customers'], ['lapsed', 50, 'lapsed customers'], ['products', 50, 'products'], ['categories', 30, 'categories'], ['fastMoving', 25, 'fast movers'], ['slowMoving', 30, 'slow movers']];
  for (const [k, full, what] of lists) {
    if (!Array.isArray(r[k])) continue;
    const want = (detail === 'customers' && ['customers', 'clv', 'atRisk', 'churned', 'lapsed'].includes(k)) || (detail === 'products' && ['products', 'categories', 'fastMoving', 'slowMoving'].includes(k));
    const n = want ? full : Math.min(full, 20);
    out[k] = r[k].slice(0, n);
    note(out, k, r[k], n, what);
  }
  return out;
}

/** get_debtors / get_south_debtors */
export function shapeDebtors(r, input = {}) {
  if (!r || typeof r !== 'object') return r;
  const customer = String(input.customer || '').trim();
  const out = { ...r };
  if (customer) {
    out.customers = (r.customers || []).filter((c) => like(c.name, customer));
    const keys = new Set(out.customers.flatMap((c) => [c.id, c.name]).filter((x) => x !== undefined && x !== null));
    out.invoices = (r.invoices || []).filter((i) => keys.has(i.c));   // c is the customer id (Odoo) or name (Ostendo)
    if (!out.customers.length) out.customersNote = `No customer owing money matches "${customer}".`;
    return out;
  }
  const n = 60;
  out.customers = top(r.customers, n, 'total');
  note(out, 'customers', r.customers, n, 'customers owing (largest first)');
  delete out.invoices;
  out.invoicesNote = `${(r.invoices || []).length} open invoices in all; give customer=<name> for one customer's invoices. Totals above cover everything.`;
  return out;
}
