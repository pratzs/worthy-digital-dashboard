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
  ] },
  { section: 'chat', label: 'Ask a question', cards: [] },
  { section: 'repusage', label: 'AI usage', cards: [] },
];
export const LOCK_IDS = new Set(LOCKABLE.flatMap((m) => [m.section, ...m.cards.map((c) => c.id)]));
const SECTION_PATHS = { overview: '/', reps: '/reps', margin: '/margin', products: '/products', movers: '/movers', customers: '/customers', credits: '/credits', debtors: '/debtors', command: '/command', chat: '/chat', repusage: '/rep-usage' };

// ── shared store (edge-safe) ─────────────────────────────────────────────────────────────────────
const url = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
async function run(args) {
  if (!url() || !token()) return null;
  const res = await fetch(url(), { method: 'POST', headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(4000) });
  const j = await res.json().catch(() => ({}));
  if (j.error) throw new Error(`store: ${j.error}`);
  return j.result;
}

const key = (person) => `access:v1:${person}`;
const memo = new Map();   // person -> { at, hide } for 15 seconds, so a page and its data calls do not each read the store
export async function hiddenFor(person, { fresh = false } = {}) {
  if (!person) return [];
  const m = memo.get(person);
  if (!fresh && m && Date.now() - m.at < 15000) return m.hide;
  let hide = [];
  try { const v = await run(['GET', key(person)]); hide = v ? (JSON.parse(v).hide || []).filter((x) => LOCK_IDS.has(x)) : []; }
  catch { hide = m?.hide || []; }   // the store is down: keep the last known settings rather than open everything
  memo.set(person, { at: Date.now(), hide });
  return hide;
}
export async function setHidden(person, hide) {
  const clean = [...new Set(hide.filter((x) => LOCK_IDS.has(x)))];
  await run(['SET', key(person), JSON.stringify({ hide: clean })]);
  memo.set(person, { at: Date.now(), hide: clean });
  return clean;
}

/** A page this person has had switched off (its menu is hidden). */
export function pageHidden(hide, pathname) {
  const s = Object.entries(SECTION_PATHS).find(([, p]) => pathname === p || (p !== '/' && pathname.startsWith(`${p}/`)));
  return Boolean(s && hide.includes(s[0]));
}
/** A data route that belongs to a card (or a menu) this person has had switched off. */
export function apiHidden(hide, pathname) {
  if (!hide.length) return false;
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
