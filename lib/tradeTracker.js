/**
 * TRADE SIGN-UP FORM TRACKER (Command Center, 30 Nov 2026). Is the step-wise trade form (live 10 Nov 2026 on
 * worthyproducts.nz and dutchrusk.co.nz) bringing in new customers? Same method as the trade form session's checked
 * script (dutch-rusk-catalog-manager/scripts/trade-form-tracker/track.mjs), so the two give the same figures.
 *
 *   Applications  the form's own emails in Brevo, read by the Dutch Rusk app (/api/trade-applications) and kept here as
 *                 they are seen (tradeapps:v1), because Brevo's log ages out
 *   New accounts  Worthy Products: Odoo res.partner, no parent, company 4, by create date (created by = create_uid)
 *                 Dutch Rusk: Ostendo CUSTOMERMASTER by SYSDATECREATED (created by = SYSUSERCREATED)
 *   From the web  an account matching an application by the applicant's email first; else by business name, only when
 *                 created on or after the application date, and never on a generic trade word alone ("convenience")
 *   Ordered       Odoo sale.order confirmed (sale/done, company 4); Ostendo invoices (customer or delivery customer)
 * Compared with the same number of days from 10 Oct 2026 (the old PDF page). One shared read every 30 minutes
 * (lib/odooWeeksCache.js readWeeks: lock + last good copy), so it never adds load on Odoo. Read-only. Server only.
 */
import { cachedAuth } from './odooAuth.js';
import { ostendoSql, q } from './ostendo.js';
import { readWeeks } from './odooWeeksCache.js';
import { run } from './access.js';

export const LAUNCH = '2026-11-10';
const PREV_START = '2026-10-10';
const nzDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date(d));
const addDays = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const odooDay = (s) => nzDate(`${String(s).replace(' ', 'T')}Z`);
const ostDate = (s) => { const m = String(s || '').match(/^(\d+)\/(\d+)\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };

// ── applications (Brevo via the Dutch Rusk app), kept as they are seen ──
async function applications() {
  let fresh = [];
  try {
    const r = await fetch('https://dutch-rusk-catalog-manager.onrender.com/api/trade-applications', {
      method: 'POST', headers: { 'x-reports-key': process.env.DUTCHRUSK_REPORTS_KEY || '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ since: LAUNCH }), signal: AbortSignal.timeout(60000),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) fresh = j.applications || [];
  } catch { /* Brevo or the app unreachable: the kept ones still count */ }
  for (const a of fresh) {
    const keep = { brand: a.brand, company: a.company, email: a.email, appliedAt: a.appliedAt, applied: nzDate(a.appliedAt) };
    await run(['HSETNX', 'tradeapps:v1', a.id, JSON.stringify(keep)]).catch(() => {});
    if (a.email) {   // an email found later fills in one kept without it
      const cur = await run(['HGET', 'tradeapps:v1', a.id]).catch(() => null);
      try { const c = JSON.parse(cur); if (c && !c.email) await run(['HSET', 'tradeapps:v1', a.id, JSON.stringify({ ...c, email: a.email })]); } catch { /* keep */ }
    }
  }
  const all = (await run(['HGETALL', 'tradeapps:v1']).catch(() => [])) || [];
  const out = [];
  for (let i = 0; i < all.length; i += 2) { try { out.push({ id: all[i], ...JSON.parse(all[i + 1]) }); } catch { /* skip */ } }
  return out;
}

/* Saves new applications once an hour even when nobody opens the tab (called by the five-minute warm-up),
   so none is lost when Brevo's log ages out. Brevo only: no Odoo or Ostendo read. */
export async function keepApplications() {
  const go = await run(['SET', 'tradeapps:kept', String(Date.now()), 'NX', 'EX', '3600']).catch(() => null);
  if (go !== 'OK') return { skipped: true };
  return { kept: (await applications()).length };
}

// ── name matching (as the reference script) ──
const STOP = /\b(ltd|limited|pty|nz|the|and|t\/a|co|company|enterprises?|trading|group|store|shop)\b/g;
const words = (s) => String(s || '').toLowerCase().replace(/[`'’]/g, '').replace(/&/g, ' and ').replace(STOP, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
const GENERIC = new Set(['convenience', 'supermarket', 'superette', 'dairy', 'food', 'foods', 'market', 'liquor', 'global', 'international', 'industries', 'services', 'vending', 'construction', 'developments', 'village', 'grocer', 'grocery', 'mart']);
const nameMatch = (a, b) => { const A = words(a), B = new Set(words(b)); const hit = A.filter((w) => B.has(w)); return hit.some((w) => !GENERIC.has(w)) && hit.length >= Math.min(2, A.length); };

// ── Odoo (Worthy Products, company 4) ──
const ODOO = { url: process.env.ODOO_URL, db: process.env.ODOO_DB, user: process.env.ODOO_USER, pw: process.env.ODOO_PASSWORD };
async function rpc(params) {
  const res = await fetch(`${ODOO.url}/jsonrpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: 1, params }), signal: AbortSignal.timeout(60000) });
  return res.json();
}
async function odooClient() {
  const j = await cachedAuth(() => rpc({ service: 'common', method: 'authenticate', args: [ODOO.db, ODOO.user, ODOO.pw, {}] }), ODOO.url, ODOO.db, ODOO.user);
  if (!j.result) throw new Error('Odoo sign-in failed');
  return async (model, method, args, kwargs = {}) => {
    const r = await rpc({ service: 'object', method: 'execute_kw', args: [ODOO.db, j.result, ODOO.pw, model, method, args, kwargs] });
    if (r.error) throw new Error(r.error.data?.message || r.error.message || `${model}.${method} failed`);
    return r.result;
  };
}

async function compute(end) {
  const days = Math.round((new Date(end) - new Date(LAUNCH)) / 864e5) + 1;
  const prevEnd = addDays(PREV_START, days - 1);
  const odoo = await odooClient();
  const ctx = { context: { active_test: false } };
  const odooNew = (a, b) => odoo('res.partner', 'search_read', [[['parent_id', '=', false], ['company_id', '=', 4], ['create_date', '>=', `${a} 00:00:00`], ['create_date', '<=', `${b} 23:59:59`]]], { fields: ['id', 'name', 'email', 'create_date', 'create_uid'], ...ctx });
  const firstOrders = async (ids, since) => {
    if (!ids.length) return {};
    const so = await odoo('sale.order', 'search_read', [[['partner_id', 'child_of', ids], ['company_id', '=', 4], ['state', 'in', ['sale', 'done']], ['date_order', '>=', `${since} 00:00:00`]]], { fields: ['partner_id', 'date_order'], order: 'date_order asc' });
    if (!so.length) return {};
    const parts = await odoo('res.partner', 'read', [[...new Set(so.map((s) => s.partner_id[0]))]], { fields: ['commercial_partner_id'] });
    const com = Object.fromEntries(parts.map((p) => [p.id, p.commercial_partner_id[0]]));
    const out = {};
    for (const s of so) { const c = com[s.partner_id[0]]; out[c] ??= { first: odooDay(s.date_order), orders: 0 }; out[c].orders += 1; }
    return out;
  };
  const [apps, odooNow, odooPrev] = await Promise.all([applications(), odooNew(LAUNCH, end), odooNew(PREV_START, prevEnd)]);
  const [odooNowOrd, odooPrevOrd] = await Promise.all([firstOrders(odooNow.map((p) => p.id), LAUNCH), firstOrders(odooPrev.map((p) => p.id), PREV_START)]);

  // ── Ostendo (Dutch Rusk) ──
  const ostCust = (a, b) => ostendoSql(`SELECT CUSTOMER, CUSTOMEREMAIL, INVOICEEMAIL, STATEMENTEMAIL, SYSDATECREATED, SYSUSERCREATED FROM CUSTOMERMASTER WHERE SYSDATECREATED >= ${q(a)} AND SYSDATECREATED < ${q(addDays(b, 1))}`, 60000);
  const [ostNowRaw, ostPrevRaw] = await Promise.all([ostCust(LAUNCH, end), ostCust(PREV_START, prevEnd)]);
  const ostNow = ostNowRaw.map((c) => ({ ...c, created: ostDate(c.SYSDATECREATED) }));
  const ostPrev = ostPrevRaw.map((c) => ({ ...c, created: ostDate(c.SYSDATECREATED) }));
  const ostInvoices = async (names, since) => {
    if (!names.length) return {};
    const list = names.map((n) => q(n)).join(',');
    const rows = await ostendoSql(`SELECT CUSTOMER, DELIVERYCUSTOMER, INVOICEDATE, INVOICEORCREDIT, INVOICENETTAMOUNT FROM SALESINVOICEHEADER WHERE INVOICEDATE >= ${q(since)} AND (CUSTOMER IN (${list}) OR DELIVERYCUSTOMER IN (${list}))`, 60000);
    const out = {};
    // One invoice counts once even when it is both bill-to and deliver-to the same customer; credit notes come off the value
    for (const r of rows) for (const n of new Set([r.CUSTOMER, r.DELIVERYCUSTOMER])) if (names.includes(n)) {
      const credit = /^cred/i.test(String(r.INVOICEORCREDIT || '')), nett = Number(r.INVOICENETTAMOUNT) || 0, d = ostDate(r.INVOICEDATE);
      out[n] ??= { first: null, invoices: 0, value: 0 };
      out[n].value += credit ? -Math.abs(nett) : nett;
      if (!credit) { out[n].invoices += 1; if (!out[n].first || d < out[n].first) out[n].first = d; }
    }
    for (const n of Object.keys(out)) if (!out[n].invoices) delete out[n];
    return out;
  };
  const [ostNowInv, ostPrevInv] = await Promise.all([ostInvoices(ostNow.map((c) => c.CUSTOMER), LAUNCH), ostInvoices(ostPrev.map((c) => c.CUSTOMER), PREV_START)]);

  // ── each application ──
  const inWindow = apps.filter((a) => a.applied >= LAUNCH && a.applied <= end).sort((a, b) => a.applied.localeCompare(b.applied));
  const rows = [];
  for (const a of inWindow) {
    const r = { id: a.id, site: a.brand, applied: a.applied, business: a.company, setUp: null, setUpOn: null, account: null, match: null, firstOrder: null, orders: 0, invoiced: 0 };
    if (a.brand === 'worthyproducts') {
      // Every Odoo account that is this applicant: one whose contacts carry the applicant's email, and new accounts made
      // on or after the application under the same name. An online order can make its own account before staff set one
      // up (One Stop, 23 Nov), so orders are counted across all of them, not only the account staff made.
      const byEmail = a.email ? await odoo('res.partner', 'search_read', [[['email', '=ilike', a.email], '|', ['company_id', '=', 4], ['company_id', '=', false]]], { fields: ['commercial_partner_id'], ...ctx }) : [];
      const ids = new Set(byEmail.map((e) => e.commercial_partner_id[0]));
      for (const x of odooNow) if (odooDay(x.create_date) >= a.applied && nameMatch(a.company, x.name)) ids.add(x.id);
      const cands = ids.size ? await odoo('res.partner', 'read', [[...ids]], { fields: ['name', 'create_date', 'company_id'] }) : [];
      const mine = cands.filter((c) => !c.company_id || c.company_id[0] === 4).sort((x, y) => y.create_date.localeCompare(x.create_date));
      if (mine.length) {
        const made = mine.filter((c) => odooDay(c.create_date) >= a.applied);
        const p = made[0] || mine[0];   // the newest account made for them; otherwise the account they already had
        const byMail = byEmail.some((e) => mine.some((c) => c.id === e.commercial_partner_id[0]));
        Object.assign(r, { setUp: made.length ? 'new' : 'existing', setUpOn: odooDay(p.create_date), account: p.name, ids: made.map((c) => c.id), match: byMail ? 'email' : 'name' });
        const o = await firstOrders(mine.map((c) => c.id), a.applied);
        const all = Object.values(o);
        if (all.length) Object.assign(r, { firstOrder: all.map((x) => x.first).sort()[0], orders: all.reduce((t, x) => t + x.orders, 0) });
        // Invoiced since the application: posted invoices less credit notes, ex GST (the dashboard's sales basis)
        const inv = await odoo('account.move', 'read_group', [[['partner_id', 'child_of', mine.map((c) => c.id)], ['company_id', '=', 4], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']], ['invoice_date', '>=', a.applied]], ['amount_untaxed_signed:sum'], []], { lazy: false });
        r.invoiced = Math.round((Number(inv?.[0]?.amount_untaxed_signed) || 0) * 100) / 100;
      }
    } else {
      const byEmail = (x) => a.email && [x.CUSTOMEREMAIL, x.INVOICEEMAIL, x.STATEMENTEMAIL].some((m) => (m || '').toLowerCase().trim() === a.email);
      const c = ostNow.find(byEmail) || ostNow.find((x) => x.created >= a.applied && nameMatch(a.company, x.CUSTOMER));
      if (c) {
        Object.assign(r, { setUp: 'new', setUpOn: c.created, account: c.CUSTOMER, match: byEmail(c) ? 'email' : 'name' });
        const o = ostNowInv[c.CUSTOMER]; if (o) Object.assign(r, { firstOrder: o.first, orders: o.invoices, invoiced: Math.round(o.value * 100) / 100 });
      } else if (a.email) {
        // Not a new account: maybe one Dutch Rusk already had under this email
        const e = a.email.replace(/'/g, "''");
        const old = (await ostendoSql(`SELECT FIRST 1 CUSTOMER, SYSDATECREATED FROM CUSTOMERMASTER WHERE LOWER(TRIM(CUSTOMEREMAIL)) = '${e}' OR LOWER(TRIM(INVOICEEMAIL)) = '${e}' OR LOWER(TRIM(STATEMENTEMAIL)) = '${e}'`, 60000).catch(() => []))?.[0];
        if (old?.CUSTOMER) {
          Object.assign(r, { setUp: 'existing', setUpOn: ostDate(old.SYSDATECREATED), account: old.CUSTOMER, match: 'email' });
          const o = (await ostInvoices([old.CUSTOMER], a.applied))[old.CUSTOMER]; if (o) Object.assign(r, { firstOrder: o.first, orders: o.invoices, invoiced: Math.round(o.value * 100) / 100 });
        }
      }
    }
    rows.push(r);
  }

  const wp = rows.filter((r) => r.site === 'worthyproducts'), dr = rows.filter((r) => r.site === 'dutchrusk');
  const drWeb = new Set(dr.filter((r) => r.setUp === 'new').map((r) => r.account));
  const n = (xs, f) => xs.filter(f).length;
  return {
    generatedAt: new Date().toISOString(),
    window: { from: LAUNCH, to: end, days }, previous: { from: PREV_START, to: prevEnd },
    sites: {
      worthyproducts: { applications: wp.length, setUpNew: n(wp, (r) => r.setUp === 'new'), existing: n(wp, (r) => r.setUp === 'existing'), applicantsOrdered: n(wp, (r) => r.firstOrder),
        newAccounts: [odooNow.length, odooPrev.length], fromWeb: wp.filter((r) => (r.ids || []).some((id) => odooNow.some((p) => p.id === id))).length,
        ordered: [odooNow.filter((p) => odooNowOrd[p.id]).length, odooPrev.filter((p) => odooPrevOrd[p.id]).length] },
      dutchrusk: { applications: dr.length, setUpNew: n(dr, (r) => r.setUp === 'new'), existing: n(dr, (r) => r.setUp === 'existing'), applicantsOrdered: n(dr, (r) => r.firstOrder),
        newAccounts: [ostNow.length, ostPrev.length], fromWeb: dr.filter((r) => r.setUp === 'new' && drWeb.has(r.account)).length,
        ordered: [ostNow.filter((c) => ostNowInv[c.CUSTOMER]).length, ostPrev.filter((c) => ostPrevInv[c.CUSTOMER]).length] },
    },
    applicants: rows,
  };
}

/** The tracker up to yesterday (NZ), one shared read every 30 minutes. */
export async function tradeTracker({ fresh = false } = {}) {
  const end = addDays(nzDate(Date.now()), -1);
  const { payload } = await readWeeks('trade4', end,   // renamed 30 Nov: invoiced value per applicant, Dutch Rusk existing customers
    () => compute(end), { freshMs: fresh ? 0 : 30 * 60000 });
  return payload;
}
