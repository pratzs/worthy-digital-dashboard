/**
 * PER-PERSON ACCESS (30 Nov 2026). On top of the department rules in lib/auth.js, management can switch off, for one
 * person, any menu their department has and any card inside it (the Users page, /users). Switches only take away; a
 * department rule is never widened here, so a switch can never open management data to another department.
 *
 * Stored in the shared store (Upstash) as access:v1:<person key> = {"hide": ["reps.target", "margin", ...]}.
 * Enforced on the server (middleware.js): a hidden menu's page is refused, and a hidden card's own data routes answer
 * 403. On screen a hidden card shows its title under a frosted lock (app/design/Access.js), with no figures behind it.
 *
 * Also the activity log (activity:v1, newest first, last 3,000): dashboard sign-ins, pages opened, blocked attempts and
 * every access change, with who made it. Edge-safe (fetch only), because the middleware uses it.
 */

/* Every menu that can be switched off, with the cards inside it. api: the card's own data routes (blocked with the card). */
export const LOCKABLE = [
  { section: 'overview', label: 'Overview', cards: [
    { id: 'overview.year', label: 'Sales by month' },
    { id: 'overview.summary', label: 'Weekly summary', api: ['/api/summary'] },
    { id: 'overview.forecast', label: 'Year-end forecast' },
  ] },
  { section: 'reps', label: 'Sales', cards: [
    { id: 'reps.target', label: 'Sales vs Target', api: ['/api/targets'] },
    { id: 'reps.byRep', label: 'Sales by Rep' },
    { id: 'reps.detail', label: 'Monthly revenue and breakdown' },
    { id: 'reps.sister', label: 'Sister company sales', api: ['/api/sister-sales'] },
  ] },
  { section: 'margin', label: 'Margin', cards: [
    { id: 'margin.mix', label: 'What sets the margin', api: ['/api/margin-mix'] },
    { id: 'margin.rebates', label: 'Rebates', api: ['/api/rebates'] },
    { id: 'margin.customers', label: 'Customer margin', api: ['/api/customer-margin'] },
  ] },
  { section: 'products', label: 'Analytics: categories and products', cards: [
    { id: 'products.categories', label: 'Top categories and products' },
  ] },
  { section: 'movers', label: 'Analytics: fast and slow movers', cards: [
    { id: 'movers.stock', label: 'Clearance and expired stock', api: ['/api/stock-states'] },
    { id: 'movers.short', label: 'Short-dated stock', api: ['/api/short-dated'] },
    { id: 'movers.lists', label: 'Fast and slow moving products' },
  ] },
  { section: 'customers', label: 'Analytics: customers', cards: [
    { id: 'customers.lists', label: 'Top, at-risk and lapsed customers' },
  ] },
  { section: 'credits', label: 'Credit notes', cards: [] },
  { section: 'debtors', label: 'Debtors', cards: [] },
  { section: 'command', label: 'Command Center', cards: [
    { id: 'command.dashboard', label: 'Dashboard' },
    { id: 'command.search', label: 'Search' },
    { id: 'command.social', label: 'Social and web' },
    { id: 'command.email', label: 'Email', api: ['/api/email'] },
    { id: 'command.outreach', label: 'Outreach' },
    { id: 'command.listings', label: 'Listings' },
    { id: 'command.pipeline', label: 'Pipeline' },
    { id: 'command.meeting', label: 'Ecom x Marketing' },
    { id: 'command.trade', label: 'Trade sign-ups', api: ['/api/trade-tracker'] },
  ] },
  { section: 'chat', label: 'Ask a question', cards: [] },
  { section: 'repusage', label: 'AI usage', cards: [] },
];
export const LOCK_IDS = new Set(LOCKABLE.flatMap((m) => [m.section, ...m.cards.map((c) => c.id)]));
const SECTION_PATHS = { overview: '/', reps: '/reps', margin: '/margin', products: '/products', movers: '/movers', customers: '/customers', credits: '/credits', debtors: '/debtors', command: '/command', chat: '/chat', repusage: '/rep-usage', socialweb: '/social-web' };

// ── shared store (edge-safe) ─────────────────────────────────────────────────────────────────────
const url = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export async function run(args) {
  if (!url() || !token()) return null;
  const res = await fetch(url(), { method: 'POST', headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`store: ${res.status}`);
  const j = await res.json().catch(() => null);
  if (!j || j.error || !('result' in j)) throw new Error(`store: ${j?.error || 'bad reply'}`);
  return j.result;
}

const key = (person) => `access:v1:${person}`;
/* A person's stored settings: { hide: [ids], show: [section ids added beyond their group], group: 'mgmt'|'bdm'|'purch'|null
   (null: the department in lib/people.js), dashboard / connector: true|false|undefined (undefined: as lib/people.js says),
   name, invitedAt, invites }. People added on the Users page have everything stored here (lib/directory.js). */
const EMPTY = { hide: [], show: [], group: null, dashboard: undefined, connector: undefined };
const memo = new Map();   // person -> { at, a } for 15 seconds, so a page and its data calls do not each read the store
const clean = (v) => ({
  hide: (v?.hide || []).filter((x) => LOCK_IDS.has(x)),
  show: (v?.show || []).filter((x) => GRANTABLE.has(x)),
  group: ['admin', 'mgmt', 'bdm', 'purch'].includes(v?.group) || /^g_[a-z0-9]{2,24}$/.test(String(v?.group || '')) ? v.group : null,   // built-in, or a group made on the Users page
  dashboard: typeof v?.dashboard === 'boolean' ? v.dashboard : undefined,
  name: typeof v?.name === 'string' ? v.name.slice(0, 60) : undefined,
  email: typeof v?.email === 'string' && /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(v.email) ? v.email.toLowerCase() : undefined,   // changed in Settings
  connector: typeof v?.connector === 'boolean' ? v.connector : undefined,   // undefined: as lib/people.js (or the rep access codes) say
  invitedAt: typeof v?.invitedAt === 'string' ? v.invitedAt : undefined,    // last invite or password email sent from the Users page
  invites: Number.isFinite(v?.invites) ? v.invites : undefined,
  sv: Number.isFinite(v?.sv) ? v.sv : undefined,   // session version: raised to sign them out everywhere
  // What their AI may use, area by area (lib/aiScope.js): true / false set on the Users page; missing = as their group says
  ai: v?.ai && typeof v.ai === 'object' ? Object.fromEntries(Object.entries(v.ai).filter(([k, x]) => /^[a-z]{2,12}$/.test(k) && typeof x === 'boolean')) : undefined,
});
export async function accessFor(person, { fresh = false } = {}) {
  if (!person) return EMPTY;
  const m = memo.get(person);
  if (!fresh && m && Date.now() - m.at < 15000) return m.a;
  let a = EMPTY;
  try { const v = await run(['GET', key(person)]); a = v ? clean(JSON.parse(v)) : EMPTY; }
  catch { a = m?.a || EMPTY; }   // the store is down: keep the last known settings rather than open everything
  memo.set(person, { at: Date.now(), a });
  return a;
}
export async function setAccess(person, next) {
  const a = clean(next);
  await run(['SET', key(person), JSON.stringify(a)]);
  memo.set(person, { at: Date.now(), a });
  return a;
}
export async function clearAccess(person) { await run(['DEL', key(person)]); memo.delete(person); }
export async function hiddenFor(person, opts) { return (await accessFor(person, opts)).hide; }
export async function setHidden(person, hide) { const a = await accessFor(person, { fresh: true }); return (await setAccess(person, { ...a, hide })).hide; }

/* Menus that can be ADDED for a person beyond their group (never the Users page: management only), and the data routes
   each one needs. Every dashboard page also needs the base routes. */
export const GRANTABLE = new Set(LOCKABLE.map((m) => m.section));
const BASE_API = ['/api/auth/', '/api/odoo/fy', '/api/odoo/weeks', '/api/odoo/kpi', '/api/ostendo/fy', '/api/shopify'];
export const SECTION_API = {
  overview: ['/api/summary', '/api/stock-value'],
  reps: ['/api/targets', '/api/sister-sales'],
  margin: ['/api/margin-mix', '/api/rebates', '/api/customer-margin'],
  products: ['/api/odoo/advanced', '/api/ostendo/advanced', '/api/stock-value'],
  movers: ['/api/odoo/advanced', '/api/ostendo/advanced', '/api/stock-states', '/api/short-dated', '/api/stock-value'],
  customers: ['/api/odoo/advanced', '/api/ostendo/advanced'],
  credits: ['/api/odoo/credits', '/api/ostendo/credits'],
  debtors: ['/api/odoo/debtors', '/api/ostendo/debtors'],
  command: ['/api/command', '/api/email', '/api/online-margin', '/api/social-web', '/api/summary', '/api/trade-tracker'],
  chat: ['/api/chat', '/api/ai'],
  repusage: ['/api/rep-usage'],
};
const hit = (p, pathname) => pathname === p || pathname.startsWith(p.endsWith('/') ? p : `${p}/`) || (p.endsWith('/') && pathname.startsWith(p));
/** A data route opened by a menu added for this person. */
export function grantedApi(show, pathname) {
  if (!show?.length) return false;
  if (BASE_API.some((p) => hit(p, pathname))) return true;
  return show.some((id) => (SECTION_API[id] || []).some((p) => hit(p, pathname)));
}
/** A page opened by a menu added for this person. */
export function grantedPage(show, pathname) {
  const s = Object.entries(SECTION_PATHS).find(([, p]) => pathname === p || (p !== '/' && pathname.startsWith(`${p}/`)));
  return Boolean(s && show?.includes(s[0]));
}

/** A page this person has had switched off (its menu is hidden). */
export function pageHidden(hide, pathname) {
  const s = Object.entries(SECTION_PATHS).find(([, p]) => pathname === p || (p !== '/' && pathname.startsWith(`${p}/`)));
  return Boolean(s && hide.includes(s[0]));
}
/** A data route that belongs to a card (or a menu) this person has had switched off. */
export function apiHidden(hide, pathname) {
  if (!hide.length) return false;
  // A hidden menu's own data routes (those no menu still open uses)
  const used = (p) => pathname === p || pathname.startsWith(`${p}/`);
  const openUses = Object.entries(SECTION_API).some(([id, ps]) => !hide.includes(id) && ps.some(used));
  if (!openUses && hide.some((id) => (SECTION_API[id] || []).some(used))) return true;
  return LOCKABLE.some((m) => m.cards.some((c) => (hide.includes(c.id) || hide.includes(m.section)) && (c.api || []).some((p) => pathname === p || pathname.startsWith(`${p}/`))));
}

// ── activity log ─────────────────────────────────────────────────────────────────────────────────
/** kind: signin | signin-failed | view | blocked | access. Never figures, only who, when and where. */
export async function logActivity(entry) {
  try {
    await run(['LPUSH', 'activity:v1', JSON.stringify({ t: new Date().toISOString(), ...entry })]);
    await run(['LTRIM', 'activity:v1', 0, 2999]);
  } catch { /* the log is a record, never a reason to fail a request */ }
}
export async function recentActivity(n = 500) {
  try { return ((await run(['LRANGE', 'activity:v1', 0, n - 1])) || []).map((x) => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean); }
  catch { return []; }
}
export const labelOf = (id) => {
  for (const m of LOCKABLE) { if (m.section === id) return m.label; const c = m.cards.find((x) => x.id === id); if (c) return `${m.label}: ${c.label}`; }
  return id;
};

// ── groups made on the Users page (30 Nov 2026) ────────────────────────────────────────────────────
/* groups:v1 = [{ id: 'g_xxx', label, base: 'mgmt'|'bdm'|'purch', sections: [menu ids] }]. `base` decides which figures the
   group may read (the data rules of that built-in group, lib/auth.js ROLES and lib/roleResponse.js); `sections` are its
   menus. A person in a made group signs in as its base, with the extra menus added and the missing ones switched off. */
let gMemo = { at: 0, list: [] };
export async function customGroups({ fresh = false } = {}) {
  if (!fresh && Date.now() - gMemo.at < 15000) return gMemo.list;
  try { const v = await run(['GET', 'groups:v1']); const a = v ? JSON.parse(v) : []; gMemo = { at: Date.now(), list: Array.isArray(a) ? a : [] }; }
  catch { gMemo = { ...gMemo, at: Date.now() }; }
  return gMemo.list;
}
export async function saveCustomGroups(list) { await run(['SET', 'groups:v1', JSON.stringify(list)]); gMemo = { at: Date.now(), list }; }

// ── last seen, per person and way in (30 Nov 2026): seen:v1 = { "<person>|dash": iso, "<person>|connector": iso } ──
const seenMemo = new Map();
export async function noteSeen(person, how) {
  if (!person) return;
  const k = `${person}|${how}`, now = Date.now();
  if (now - (seenMemo.get(k) || 0) < 5 * 60000) return;   // once every 5 minutes is enough
  seenMemo.set(k, now);
  try { await run(['HSET', 'seen:v1', k, new Date(now).toISOString()]); } catch { /* a record, never a reason to fail */ }
}
export async function seenAll() {
  try { const a = (await run(['HGETALL', 'seen:v1'])) || []; const o = {}; for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1]; return o; } catch { return {}; }
}
