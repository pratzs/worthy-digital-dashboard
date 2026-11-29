/**
 * EVERY SALESPERSON IN THE SYSTEMS (30 Nov 2026), for the Users page's Sales teams. Read from the systems themselves, not
 * from a list in code:
 *   Odoo     everyone who has ever been the salesperson on a posted customer invoice or credit note, per company
 *            (Worthy Products North = 4, Worthy Oceania = 1), with how many and their last one. One read_group per company.
 *   Ostendo  every SALESPERSON code on the sales invoice headers (Ostendo has no salesperson table), with how many and the
 *            last one; "-1" legacy codes roll up to their base code. Names from lib/ostendo.js REP_NAMES, else "Rep <code>".
 * Kept in the shared store (salespeople:v1) and read again at most every 6 hours, or when someone presses Refresh, so the
 * Users page never adds load to Odoo. Server only.
 */
import { odooAggregate } from './odooQuery.js';
import { ostendoQuery } from './ostendoQuery.js';
import { REP_NAMES } from './ostendo.js';
import { kvGet, kvSet } from './repStore.js';

const KEY = 'salespeople:v1';
const MAX_AGE = 6 * 3600 * 1000;
const COMPANIES = [{ id: 4, system: 'north', name: 'Worthy Products North' }, { id: 1, system: 'oceania', name: 'Worthy Oceania' }];

async function readOdoo() {
  const out = [];
  for (const c of COMPANIES) {
    const r = await odooAggregate({
      model: 'account.move',
      domain: [['company_id', '=', c.id], ['move_type', 'in', ['out_invoice', 'out_refund']], ['state', '=', 'posted'], ['invoice_user_id', '!=', false]],
      fields: ['invoice_date:max'],
      groupby: ['invoice_user_id'],
    });
    const rows = Array.isArray(r) ? r : r.rows || [];
    for (const row of rows) {
      const u = row.invoice_user_id;
      if (!Array.isArray(u)) continue;
      out.push({ system: c.system, company: c.name, odooId: u[0], label: String(u[1]).trim(), invoices: Number(row.invoice_user_id_count || row.__count || 0), last: row.invoice_date || null });
    }
  }
  return out;
}

async function readOstendo() {
  const rows = await ostendoQuery({ sql: 'SELECT h.SALESPERSON AS SP, COUNT(*) AS N, MAX(h.INVOICEDATE) AS LASTD FROM SALESINVOICEHEADER h GROUP BY h.SALESPERSON' });
  const by = new Map();
  for (const r of rows) {
    const raw = String(r.SP ?? '').trim();
    if (!raw) continue;
    const code = raw.replace(/-\d+$/, '');
    const x = by.get(code) || { system: 'south', company: 'Worthy Products South (Dutch Rusk)', codes: [], label: REP_NAMES[code] || `Rep ${code}`, invoices: 0, last: null };
    if (!x.codes.includes(raw)) x.codes.push(raw);
    x.invoices += Number(r.N) || 0;
    const d = r.LASTD ? String(r.LASTD).slice(0, 10) : null;
    if (d && (!x.last || d > x.last)) x.last = d;
    by.set(code, x);
  }
  return [...by.values()].map((x) => ({ ...x, codes: [x.codes.find((c) => !/-\d+$/.test(c)) || x.codes[0], ...x.codes.filter((c) => /-\d+$/.test(c))] }));
}

/** { at, odoo: [...], ostendo: [...], errors } from the store, read again from the systems when old or asked. */
export async function salesPeople({ fresh = false } = {}) {
  let cur = null;
  try { const v = await kvGet(KEY); cur = v ? JSON.parse(v) : null; } catch { cur = null; }
  if (cur && !fresh && Date.now() - Date.parse(cur.at) < MAX_AGE) return cur;
  const errors = [];
  const odoo = await readOdoo().catch((e) => { errors.push(`Odoo: ${String(e.message || e).slice(0, 120)}`); return cur?.odoo || []; });
  const ostendo = await readOstendo().catch((e) => { errors.push(`Ostendo: ${String(e.message || e).slice(0, 120)}`); return cur?.ostendo || []; });
  const next = { at: new Date().toISOString(), odoo, ostendo, errors };
  if (odoo.length || ostendo.length) await kvSet(KEY, JSON.stringify(next)).catch(() => {});
  return next;
}
