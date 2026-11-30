/**
 * TRADE SIGN-UPS (Command Center, ecommerce): applications made on the websites' trade form (live 10 Nov 2026 on
 * worthyproducts.nz and dutchrusk.co.nz), whether staff set them up as customers, and what they have ordered since.
 *
 *   Applications  told to us by the form as it sends (Dutch Rusk app -> /api/public/trade-ingest: names, registration and
 *                 GST numbers, emails, phones, a one-way IP fingerprint), and read back from the form's Brevo log every
 *                 10 minutes as a backup. Kept in Upstash (tradeapps:v1) because Brevo's log ages out.
 *   Duplicates    a later application on the same site within 30 days with the same email, IP fingerprint, registration
 *                 number or business name. Shown, never counted.
 *   Set up        Worthy Products (Odoo, company 4): an account made by STAFF for the applicant, or staff working on an
 *                 account we already had (new owner, re-application) after the application: its history, a new contact.
 *                 Dutch Rusk (Ostendo): a customer made by staff, or one we already had (changed by staff after it).
 *                 Automatic changes (Odoo's website integration user, Ostendo's IBIS sync) never count as setting up.
 *   Matching      email, registration / NZBN number, phone, then business name (never a generic trade word alone), or a
 *                 link someone made on the page (tradelinks:v1).
 *   Orders        however placed: Odoo confirmed sales orders; Ostendo sales orders (not quotes, not cancelled) or invoices.
 *   Invoiced      posted invoices less credit notes, ex GST, since the application.
 *
 * Load: Odoo and Ostendo are read in a few combined reads, once a day (the first warm-up after midnight NZ) or when
 * someone presses Refresh (a copy under 2 minutes old is reused). New applications show at once without a read.
 */
import { cachedAuth } from './odooAuth.js';
import { ostendoSql, q } from './ostendo.js';
import { readWeeks } from './odooWeeksCache.js';
import { run } from './access.js';

export const LAUNCH = '2026-11-10';
const ODOO_SYSTEM_UIDS = [1, 2, 42];          // OdooBot, system, the website integration login
const OSTENDO_SYSTEM_USERS = ['IBIS'];        // Ostendo's automatic sync
const nzDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date(d));
const addDays = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const odooDay = (s) => nzDate(`${String(s).replace(' ', 'T')}Z`);
const ostDate = (s) => { const m = String(s || '').match(/^(\d+)\/(\d+)\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
const digits = (v) => String(v || '').replace(/\D/g, '');
const tail8 = (v) => { const d = digits(v); return d.length >= 8 ? d.slice(-8) : ''; };
const lc = (v) => String(v || '').toLowerCase().trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

// ── applications ──
async function readKept() {
  const all = (await run(['HGETALL', 'tradeapps:v1']).catch(() => [])) || [];
  const out = [];
  for (let i = 0; i < all.length; i += 2) { try { out.push({ id: all[i], ...JSON.parse(all[i + 1]) }); } catch { /* skip */ } }
  return out;
}
async function pullBrevo() {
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
    const keep = { brand: a.brand, company: a.company, email: a.email, appliedAt: a.appliedAt, applied: nzDate(a.appliedAt), from: 'brevo' };
    await run(['HSETNX', 'tradeapps:v1', a.id, JSON.stringify(keep)]).catch(() => {});
    if (a.email) {   // an email found later fills in one kept without it
      const cur = await run(['HGET', 'tradeapps:v1', a.id]).catch(() => null);
      try { const c = JSON.parse(cur); if (c && !c.email) await run(['HSET', 'tradeapps:v1', a.id, JSON.stringify({ ...c, email: a.email })]); } catch { /* keep */ }
    }
  }
  // The address of ones the form did not tell us about itself, read back once from the team's email
  const need = (await readKept()).filter((a) => !a.address && !a.addrTried).slice(0, 40);
  if (!need.length) return;
  try {
    const r = await fetch('https://dutch-rusk-catalog-manager.onrender.com/api/trade-applications', {
      method: 'POST', headers: { 'x-reports-key': process.env.DUTCHRUSK_REPORTS_KEY || '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ addressFor: need.map((a) => a.id) }), signal: AbortSignal.timeout(60000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.addresses) return;
    for (const a of need) {
      const { id, ...rest } = a;
      await run(['HSET', 'tradeapps:v1', id, JSON.stringify({ ...rest, address: String(j.addresses[id] || '').slice(0, 200), addrTried: true })]).catch(() => {});
    }
  } catch { /* next time */ }
}

/** "30 B Frost Road, Mount Roskill, Auckland 1041" -> "Mount Roskill, Auckland" */
export function placeOf(address) {
  let text = String(address || '').trim();
  // An email program can turn the address into a Google Maps link: use the address inside it, never the link
  if (/^https?:\/\//i.test(text)) {
    const m = text.match(/\/search\/([^/?#]+)/);
    try { text = m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : ''; } catch { text = ''; }
    if (!text.includes(',')) return '';
  }
  const parts = text.split(',').map((x) => x.replace(/\b\d{4}\b/g, '').replace(/\bnew zealand\b/i, '').trim()).filter(Boolean);
  if (!parts.length) return '';
  const city = parts[parts.length - 1], suburb = parts.length >= 3 ? parts[parts.length - 2] : '';
  return [suburb, city].filter((x, i, xs) => x && xs.indexOf(x) === i && !/^\d/.test(x)).join(', ').slice(0, 60);
}
const joinPlace = (suburb, city) => [suburb, city].map((x) => String(x || '').trim()).filter((x, i, xs) => x && xs.indexOf(x) === i).join(', ');

/** The form tells us about an application as it sends it (POST /api/public/trade-ingest). */
export async function ingestApplication(b) {
  const s = (v, n) => String(v ?? '').slice(0, n);
  if (!b || !['worthyproducts', 'dutchrusk'].includes(b.brand) || !b.company) throw new Error('bad application');
  const appliedAt = Number.isNaN(Date.parse(b.appliedAt)) ? new Date().toISOString() : new Date(b.appliedAt).toISOString();
  const id = s(b.id, 200) || `ingest:${appliedAt}:${s(b.company, 60)}`;
  const emails = (Array.isArray(b.emails) ? b.emails : []).map((e) => lc(e).slice(0, 160)).filter((e) => e.includes('@')).slice(0, 5);
  const rec = {
    brand: b.brand, company: s(b.company, 120), trading: s(b.trading, 120), legal: s(b.legal, 120), email: emails[0] || '', emails,
    reg: digits(b.reg).slice(0, 20), gst: digits(b.gst).slice(0, 20), phones: (Array.isArray(b.phones) ? b.phones : []).map(digits).filter((p) => p.length >= 7).slice(0, 5),
    ip: s(b.ip, 32).replace(/[^a-f0-9]/g, ''), appliedAt, applied: nzDate(appliedAt), from: 'form',
  };
  const cur = await run(['HGET', 'tradeapps:v1', id]).catch(() => null);
  let merged = rec;
  try { if (cur) merged = { ...JSON.parse(cur), ...rec }; } catch { /* new */ }
  await run(['HSET', 'tradeapps:v1', id, JSON.stringify(merged)]);
  return { id };
}

/* Reads the form's Brevo log every 10 minutes (called by the five-minute warm-up), so none is lost if the form could
   not reach us. Brevo only: no Odoo or Ostendo read. */
export async function keepApplications() {
  const go = await run(['SET', 'tradeapps:kept', String(Date.now()), 'NX', 'EX', '600']).catch(() => null);
  if (go !== 'OK') return { skipped: true };
  await pullBrevo();
  return { kept: (await readKept()).length };
}

// ── links made on the page ──
export async function linkApplication(id, key) {
  if (!id) throw new Error('no application');
  if (key) {
    if (!/^(odoo:\d+|ost:.{1,120})$/.test(key)) throw new Error('bad account');
    await run(['HSET', 'tradelinks:v1', id, key]);
  } else await run(['HDEL', 'tradelinks:v1', id]);
}
async function readLinks() {
  const all = (await run(['HGETALL', 'tradelinks:v1']).catch(() => [])) || [];
  const out = {};
  for (let i = 0; i < all.length; i += 2) out[all[i]] = all[i + 1];
  return out;
}

// ── names ──
const STOP = /\b(ltd|limited|pty|nz|the|and|t\/a|co|company|enterprises?|trading|group|store|shop)\b/g;
const words = (s) => String(s || '').toLowerCase().replace(/[`'’]/g, '').replace(/&/g, ' and ').replace(STOP, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
const GENERIC = new Set(['convenience', 'supermarket', 'superette', 'dairy', 'food', 'foods', 'market', 'liquor', 'global', 'international', 'industries', 'services', 'vending', 'construction', 'developments', 'village', 'grocer', 'grocery', 'mart']);
const nameMatch = (a, b) => { const A = words(a), B = new Set(words(b)); const hit = A.filter((w) => B.has(w)); return hit.some((w) => !GENERIC.has(w)) && hit.length >= Math.min(2, A.length); };
const nameScore = (a, b) => { const B = new Set(words(b)); return words(a).filter((w) => B.has(w)).reduce((t, w) => t + (GENERIC.has(w) ? 1 : 3), 0); };
const namesOf = (a) => [a.company, a.trading, a.legal].filter(Boolean);
const sameName = (a, b) => words(a.company).join(' ') === words(b.company).join(' ') && words(a.company).length > 0;

/** Same submission seen twice (the form and Brevo) is one application; a later repeat is a duplicate. */
function sortOut(apps) {
  const byTime = [...apps].sort((a, b) => String(a.appliedAt).localeCompare(String(b.appliedAt)));
  const kept = [];
  for (const a of byTime) {
    const twin = kept.find((k) => k.brand === a.brand && sameName(k, a) && Math.abs(Date.parse(k.appliedAt) - Date.parse(a.appliedAt)) < 5 * 60000);
    if (twin) { for (const [k, v] of Object.entries(a)) if (k !== 'id' && (twin[k] === undefined || twin[k] === '' || (Array.isArray(twin[k]) && !twin[k].length))) twin[k] = v; twin.ids = [...(twin.ids || [twin.id]), a.id]; continue; }
    kept.push({ ...a });
  }
  for (const [i, a] of kept.entries()) {
    const em = new Set([a.email, ...(a.emails || [])].filter(Boolean));
    const first = kept.slice(0, i).find((b) => !b.dupOf && b.brand === a.brand && Date.parse(a.appliedAt) - Date.parse(b.appliedAt) < 30 * 864e5 && (
      [b.email, ...(b.emails || [])].some((e) => e && em.has(e)) || (a.ip && a.ip === b.ip) || (a.reg && a.reg.length >= 6 && a.reg === b.reg) || sameName(a, b)));
    if (first) a.dupOf = first.id;
  }
  return kept;
}

// ── Odoo (Worthy Products, company 4) ──
const ODOO = { url: process.env.ODOO_URL, db: process.env.ODOO_DB, user: process.env.ODOO_USER, pw: process.env.ODOO_PASSWORD };
async function rpc(params) {
  const res = await fetch(`${ODOO.url}/jsonrpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: 1, params }), signal: AbortSignal.timeout(90000) });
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
const orDomain = (conds) => (conds.length ? [...Array(conds.length - 1).fill('|'), ...conds] : []);

async function worthyProducts(apps, links) {
  if (!apps.length) return { rows: {}, candidates: [] };
  const odoo = await odooClient();
  const ctx = { context: { active_test: false } };
  const companyOk = ['|', ['company_id', '=', 4], ['company_id', '=', false]];
  const P = ['id', 'name', 'email', 'vat', 'create_date', 'create_uid', 'company_id', 'commercial_partner_id'];
  // 1) new accounts since the launch (for names and the link list), 2) any account carrying an applicant's email,
  // registration / NZBN number or phone: three combined reads, whatever the number of applicants
  const emails = [...new Set(apps.flatMap((a) => [a.email, ...(a.emails || [])]).filter(Boolean))];
  const regs = [...new Set(apps.map((a) => a.reg).filter((r) => r && r.length >= 6))];
  const phones = [...new Set(apps.flatMap((a) => (a.phones || []).map(tail8)).filter(Boolean))];
  const [fresh, byEmail, byReg, byPhone] = await Promise.all([
    odoo('res.partner', 'search_read', [[['parent_id', '=', false], ['company_id', '=', 4], ['create_date', '>=', `${addDays(LAUNCH, -1)} 11:00:00`]]], { fields: P, ...ctx }),
    emails.length ? odoo('res.partner', 'search_read', [[...companyOk, ...orDomain(emails.map((e) => ['email', '=ilike', e]))]], { fields: [...P, 'parent_id'], ...ctx }) : [],
    regs.length ? odoo('res.partner', 'search_read', [[...companyOk, ...orDomain(regs.map((r) => ['vat', 'ilike', r]))]], { fields: P, ...ctx }) : [],
    phones.length ? odoo('res.partner', 'search_read', [[...companyOk, ...orDomain(phones.map((p) => ['phone_sanitized', 'ilike', p]))]], { fields: [...P, 'phone_sanitized'], ...ctx }).catch(() => []) : [],
  ]);
  const linkIds = Object.values(links).filter((k) => k.startsWith('odoo:')).map((k) => Number(k.slice(5)));
  const comIds = [...new Set([...fresh, ...byEmail, ...byReg, ...byPhone].map((p) => p.commercial_partner_id?.[0] || p.id).concat(linkIds))];
  const accounts = comIds.length ? await odoo('res.partner', 'read', [comIds], { fields: ['name', 'create_date', 'create_uid', 'company_id', 'vat', 'street2', 'city'], ...ctx }) : [];
  const acc = Object.fromEntries(accounts.filter((a) => !a.company_id || a.company_id[0] === 4).map((a) => [a.id, a]));
  const staffMade = (a) => a && !ODOO_SYSTEM_UIDS.includes(a.create_uid?.[0]);
  // Staff working on an account after the launch: its history (notes, changes) and contacts they added
  const ids = Object.keys(acc).map(Number);
  const [notes, kids, orders, invoices] = ids.length ? await Promise.all([
    odoo('mail.message', 'search_read', [[['model', '=', 'res.partner'], ['res_id', 'in', ids], ['date', '>=', `${addDays(LAUNCH, -1)} 11:00:00`], ['create_uid', 'not in', ODOO_SYSTEM_UIDS]]], { fields: ['res_id', 'date'], order: 'date asc' }),
    odoo('res.partner', 'search_read', [[['parent_id', 'in', ids], ['create_date', '>=', `${addDays(LAUNCH, -1)} 11:00:00`], ['create_uid', 'not in', ODOO_SYSTEM_UIDS]]], { fields: ['parent_id', 'create_date'], ...ctx }),
    odoo('sale.order', 'search_read', [[['partner_id', 'child_of', ids], ['company_id', '=', 4], ['state', 'in', ['sale', 'done']], ['date_order', '>=', `${addDays(LAUNCH, -1)} 11:00:00`]]], { fields: ['partner_id', 'date_order'] }),
    odoo('account.move', 'search_read', [[['partner_id', 'child_of', ids], ['company_id', '=', 4], ['state', '=', 'posted'], ['move_type', 'in', ['out_invoice', 'out_refund']], ['invoice_date', '>=', LAUNCH]]], { fields: ['commercial_partner_id', 'invoice_date', 'amount_untaxed_signed'] }),
  ]) : [[], [], [], []];
  const soPartners = [...new Set(orders.map((o) => o.partner_id[0]))];
  const soCom = soPartners.length ? Object.fromEntries((await odoo('res.partner', 'read', [soPartners], { fields: ['commercial_partner_id'], ...ctx })).map((p) => [p.id, p.commercial_partner_id[0]])) : {};
  const staffDays = {};   // account -> sorted days staff worked on it
  for (const n of notes) (staffDays[n.res_id] ??= []).push(odooDay(n.date));
  for (const k of kids) (staffDays[k.parent_id[0]] ??= []).push(odooDay(k.create_date));
  const used = new Set();
  const rows = {};
  for (const a of apps) {
    const em = new Set([a.email, ...(a.emails || [])].filter(Boolean));
    const found = new Map();   // account id -> how it was matched
    const add = (p, how) => { const id = p.commercial_partner_id?.[0] || p.id; if (acc[id] && !found.has(id)) found.set(id, how); };
    if (links[a.id]?.startsWith('odoo:')) add({ id: Number(links[a.id].slice(5)) }, 'link');
    for (const p of byEmail) if (em.has(lc(p.email))) add(p, 'email');
    if (a.reg && a.reg.length >= 6) for (const p of byReg) if (digits(p.vat).includes(a.reg)) add(p, 'number');
    const ph = new Set((a.phones || []).map(tail8).filter(Boolean));
    for (const p of byPhone) if (ph.has(tail8(p.phone_sanitized))) add(p, 'phone');
    for (const p of fresh) if (odooDay(p.create_date) >= a.applied && namesOf(a).some((n) => nameMatch(n, p.name))) add(p, 'name');
    const mine = [...found.keys()].map((id) => acc[id]);
    const r = { setUp: null, setUpOn: null, account: null, accountKey: null, match: null, firstOrder: null, orders: 0, invoiced: 0 };
    if (mine.length) {
      const made = mine.filter((c) => odooDay(c.create_date) >= a.applied && staffMade(c)).sort((x, y) => x.create_date.localeCompare(y.create_date));
      const worked = mine.map((c) => ({ c, on: (staffDays[c.id] || []).filter((d) => d >= a.applied).sort()[0] })).filter((x) => x.on).sort((x, y) => x.on.localeCompare(y.on));
      const p = made[0] || worked[0]?.c || mine.sort((x, y) => y.create_date.localeCompare(x.create_date))[0];
      Object.assign(r, { account: p.name, accountKey: `odoo:${p.id}`, match: found.get(p.id), place: joinPlace(p.street2, p.city) });
      if (made[0]) Object.assign(r, { setUp: 'new', setUpOn: odooDay(made[0].create_date) });
      else if (worked[0] || found.get(p.id) === 'link') Object.assign(r, { setUp: 'existing', setUpOn: worked[0]?.on || null });
      // Orders and invoices since the application, across every account that is theirs (an online order can make its own)
      const mineIds = new Set(mine.map((c) => c.id));
      const so = orders.filter((o) => mineIds.has(soCom[o.partner_id[0]]) && odooDay(o.date_order) >= a.applied);
      const inv = invoices.filter((m) => mineIds.has(m.commercial_partner_id?.[0]) && m.invoice_date >= a.applied);
      Object.assign(r, { orders: so.length, firstOrder: so.map((o) => odooDay(o.date_order)).sort()[0] || null, invoiced: r2(inv.reduce((t, m) => t + (Number(m.amount_untaxed_signed) || 0), 0)) });
      for (const c of mine) used.add(c.id);
    }
    rows[a.id] = r;
  }
  // Accounts staff made since the launch that no application is linked to: what someone can link a waiting one to
  const candidates = fresh.filter((p) => staffMade(p) && !used.has(p.id)).map((p) => ({ key: `odoo:${p.id}`, name: p.name, created: odooDay(p.create_date) }));
  return { rows, candidates };
}

// ── Ostendo (Dutch Rusk) ──
const rowsOf = (x, k) => (Array.isArray(x) ? x : []).filter((r) => r && r[k]);
async function dutchRusk(apps, links) {
  if (!apps.length) return { rows: {}, candidates: [] };
  const emails = [...new Set(apps.flatMap((a) => [a.email, ...(a.emails || [])]).filter(Boolean))].map((e) => e.replace(/'/g, "''"));
  const phones = [...new Set(apps.flatMap((a) => (a.phones || []).map(tail8)).filter(Boolean))];
  const linked = Object.values(links).filter((k) => k.startsWith('ost:')).map((k) => k.slice(4));
  const F = 'CUSTOMER, CUSTOMERADDRESS2, CUSTOMERCITY, CUSTOMEREMAIL, INVOICEEMAIL, STATEMENTEMAIL, CUSTOMERMOBILE, CUSTOMERPHONE, SYSDATECREATED, SYSUSERCREATED, SYSDATEMODIFIED, SYSUSERMODIFIED';
  const strip = (c) => `RIGHT(REPLACE(REPLACE(REPLACE(${c}, ' ', ''), '-', ''), '+', ''), 8)`;
  const cond = [
    emails.length ? `LOWER(TRIM(CUSTOMEREMAIL)) IN (${emails.map((e) => `'${e}'`).join(',')}) OR LOWER(TRIM(INVOICEEMAIL)) IN (${emails.map((e) => `'${e}'`).join(',')}) OR LOWER(TRIM(STATEMENTEMAIL)) IN (${emails.map((e) => `'${e}'`).join(',')})` : '',
    phones.length ? `${strip('CUSTOMERMOBILE')} IN (${phones.map((p) => `'${p}'`).join(',')}) OR ${strip('CUSTOMERPHONE')} IN (${phones.map((p) => `'${p}'`).join(',')})` : '',
    linked.length ? `CUSTOMER IN (${linked.map(q).join(',')})` : '',
  ].filter(Boolean).join(' OR ');
  const [freshRaw, knownRaw] = await Promise.all([
    ostendoSql(`SELECT ${F} FROM CUSTOMERMASTER WHERE SYSDATECREATED >= ${q(LAUNCH)}`, 60000),
    cond ? ostendoSql(`SELECT ${F} FROM CUSTOMERMASTER WHERE ${cond}`, 60000) : [],
  ]);
  const fresh = rowsOf(freshRaw, 'CUSTOMER'), known = rowsOf(knownRaw, 'CUSTOMER');
  const all = Object.fromEntries([...fresh, ...known].map((c) => [c.CUSTOMER, { ...c, created: ostDate(c.SYSDATECREATED), modified: ostDate(c.SYSDATEMODIFIED) }]));
  const staff = (u) => u && !OSTENDO_SYSTEM_USERS.includes(String(u).toUpperCase());
  const rows = {}, used = new Set();
  const pick = {};
  for (const a of apps) {
    const em = new Set([a.email, ...(a.emails || [])].filter(Boolean));
    const ph = new Set((a.phones || []).map(tail8).filter(Boolean));
    const found = new Map();
    const add = (c, how) => { if (c && !found.has(c.CUSTOMER)) found.set(c.CUSTOMER, how); };
    if (links[a.id]?.startsWith('ost:')) add(all[links[a.id].slice(4)], 'link');
    for (const c of Object.values(all)) if ([c.CUSTOMEREMAIL, c.INVOICEEMAIL, c.STATEMENTEMAIL].some((m) => em.has(lc(m)))) add(c, 'email');
    for (const c of Object.values(all)) if ([c.CUSTOMERMOBILE, c.CUSTOMERPHONE].some((m) => ph.has(tail8(m)))) add(c, 'phone');
    for (const c of fresh) if (ostDate(c.SYSDATECREATED) >= a.applied && namesOf(a).some((n) => nameMatch(n, c.CUSTOMER))) add(all[c.CUSTOMER], 'name');
    pick[a.id] = found;
    for (const n of found.keys()) used.add(n);
  }
  // Orders and invoices for every matched customer: two combined reads
  const names = [...used];
  const list = names.map(q).join(',');
  const [soRaw, invRaw] = names.length ? await Promise.all([
    ostendoSql(`SELECT ORDERNUMBER, CUSTOMER, BILLINGCUSTOMER, ORDERDATE, ORDERSTATUS, QUOTESTATUS FROM SALESHEADER WHERE ORDERTYPE = 'SO' AND ORDERDATE >= ${q(LAUNCH)} AND (CUSTOMER IN (${list}) OR BILLINGCUSTOMER IN (${list}))`, 60000),
    ostendoSql(`SELECT INVOICENUMBER, CUSTOMER, DELIVERYCUSTOMER, INVOICEDATE, INVOICEORCREDIT, INVOICENETTAMOUNT FROM SALESINVOICEHEADER WHERE INVOICEDATE >= ${q(LAUNCH)} AND (CUSTOMER IN (${list}) OR DELIVERYCUSTOMER IN (${list}))`, 60000),
  ]) : [[], []];
  const so = rowsOf(soRaw, 'ORDERNUMBER').filter((r) => !/quote/i.test(String(r.QUOTESTATUS || '')) && !/cancel/i.test(String(r.ORDERSTATUS || '')));
  const inv = rowsOf(invRaw, 'INVOICENUMBER');
  for (const a of apps) {
    const found = pick[a.id];
    const mine = [...found.keys()].map((n) => all[n]).filter(Boolean);
    const r = { setUp: null, setUpOn: null, account: null, accountKey: null, match: null, firstOrder: null, orders: 0, invoiced: 0 };
    if (mine.length) {
      const made = mine.filter((c) => c.created >= a.applied && staff(c.SYSUSERCREATED)).sort((x, y) => x.created.localeCompare(y.created));
      const worked = mine.filter((c) => c.modified >= a.applied && staff(c.SYSUSERMODIFIED)).sort((x, y) => x.modified.localeCompare(y.modified));
      const p = made[0] || worked[0] || mine[0];
      Object.assign(r, { account: p.CUSTOMER, accountKey: `ost:${p.CUSTOMER}`, match: found.get(p.CUSTOMER), place: joinPlace(p.CUSTOMERADDRESS2, p.CUSTOMERCITY) });
      if (made[0]) Object.assign(r, { setUp: 'new', setUpOn: made[0].created });
      // An account we already had, matched on the applicant's own email or phone, counts as theirs: a new owner. Its
      // set-up day is known only when staff (not the IBIS sync) changed it after the application.
      else Object.assign(r, { setUp: 'existing', setUpOn: worked[0]?.modified || null });
      const set = new Set(mine.map((c) => c.CUSTOMER));
      const orders = new Set(so.filter((o) => (set.has(o.CUSTOMER) || set.has(o.BILLINGCUSTOMER)) && ostDate(o.ORDERDATE) >= a.applied).map((o) => o.ORDERNUMBER));
      const invs = inv.filter((i) => (set.has(i.CUSTOMER) || set.has(i.DELIVERYCUSTOMER)) && ostDate(i.INVOICEDATE) >= a.applied);
      const real = invs.filter((i) => !/^cred/i.test(String(i.INVOICEORCREDIT || '')));
      const days = [...so.filter((o) => orders.has(o.ORDERNUMBER)).map((o) => ostDate(o.ORDERDATE)), ...real.map((i) => ostDate(i.INVOICEDATE))].sort();
      Object.assign(r, {
        orders: Math.max(orders.size, new Set(real.map((i) => i.INVOICENUMBER)).size), firstOrder: days[0] || null,
        invoiced: r2(invs.reduce((t, i) => t + (/^cred/i.test(String(i.INVOICEORCREDIT || '')) ? -Math.abs(Number(i.INVOICENETTAMOUNT) || 0) : Number(i.INVOICENETTAMOUNT) || 0), 0)),
      });
    }
    rows[a.id] = r;
  }
  const candidates = fresh.filter((c) => staff(c.SYSUSERCREATED) && !used.has(c.CUSTOMER)).map((c) => ({ key: `ost:${c.CUSTOMER}`, name: c.CUSTOMER, created: ostDate(c.SYSDATECREATED) }));
  return { rows, candidates };
}

/** What Odoo and Ostendo say about each application: read once a day, or on Refresh. */
async function compute(day) {
  await pullBrevo();
  const [apps, links] = await Promise.all([readKept(), readLinks()]);
  const sorted = sortOut(apps.filter((a) => a.applied >= LAUNCH));
  const live = sorted.filter((a) => !a.dupOf);
  const [wp, dr] = await Promise.all([
    worthyProducts(live.filter((a) => a.brand === 'worthyproducts'), links),
    dutchRusk(live.filter((a) => a.brand === 'dutchrusk'), links),
  ]);
  return { generatedAt: new Date().toISOString(), day, status: { ...wp.rows, ...dr.rows }, candidates: { worthyproducts: wp.candidates, dutchrusk: dr.candidates } };
}

/** The page: every application now (new ones at once), with each one's status from the day's read. */
export async function tradeTracker({ fresh = false } = {}) {
  const today = nzDate(Date.now());
  const { payload } = await readWeeks('trade9', today, () => compute(today), { freshMs: fresh ? 2 * 60000 : 24 * 3600000 });
  const [apps, links] = await Promise.all([readKept(), readLinks()]);
  const sorted = sortOut(apps.filter((a) => a.applied >= LAUNCH));
  const scoreOf = (a, c) => Math.max(...namesOf(a).map((n) => nameScore(n, c.name)));
  const applicants = sorted.map((a) => {
    const st = payload?.status?.[a.id] || {};
    const row = {
      id: a.id, site: a.brand, applied: a.applied, appliedAt: a.appliedAt, business: a.company, dupOf: a.dupOf || null, location: placeOf(a.address) || st.place || null,
      setUp: st.setUp || null, setUpOn: st.setUpOn || null, account: st.account || null, accountKey: st.accountKey || null, match: st.match || null,
      firstOrder: st.firstOrder || null, orders: st.orders || 0, invoiced: st.invoiced || 0, linked: Boolean(links[a.id]),
    };
    // Waiting ones get the accounts made since they applied, closest name first, to link by hand
    if (!row.setUp && !row.dupOf) row.suggest = (payload?.candidates?.[a.brand] || []).filter((c) => c.created >= addDays(a.applied, -1))
      .map((c) => ({ ...c, score: scoreOf(a, c) })).sort((x, y) => y.score - x.score || y.created.localeCompare(x.created)).slice(0, 8);
    return row;
  }).sort((x, y) => String(y.appliedAt).localeCompare(String(x.appliedAt)));
  return { generatedAt: payload?.generatedAt || null, from: LAUNCH, to: today, applicants };
}
