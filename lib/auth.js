/**
 * Department access. A named person (lib/people.js) signs in with their work email and their department's password;
 * the cookie carries the department, the person and an HMAC of both, so it cannot be edited to claim another one.
 * A cookie for someone no longer listed in that department stops working. Cookies from before named people existed
 * (department only) are no longer accepted: that person signs in again with their email.
 * Edge-safe (Web Crypto only) because the middleware uses it too.
 */
import { personByKey } from './people.js';
import { accessFor, grantedApi, grantedPage, customGroups } from './access.js';

export const SECTIONS = [
  { id: 'overview',  path: '/',          label: 'Overview and Sales' },
  { id: 'reps',      path: '/reps',      label: 'Sales' },
  { id: 'margin',    path: '/margin',    label: 'Margin' },   // management only: it is in no other department's list
  { id: 'products',  path: '/products',  label: 'Categories & Products' },
  { id: 'movers',    path: '/movers',    label: 'Fast & Slow Movers' },
  { id: 'customers', path: '/customers', label: 'Customers' },
  { id: 'credits',   path: '/credits',   label: 'Credit Notes' },
  { id: 'debtors',   path: '/debtors',   label: 'Debtors' },
  { id: 'chat',      path: '/chat',      label: 'Ask a Question' },
  { id: 'repusage',  path: '/rep-usage', label: 'Rep assistant usage' },   // management only: it is not in the other roles' lists below
  { id: 'socialweb', path: '/social-web', label: 'Social and Web' },        // management only, same reason
  { id: 'command',   path: '/command',    label: 'Command Center' },        // management only, same reason
  { id: 'users',     path: '/users',      label: 'Users' },                 // management only: who may see what, and the activity log (30 Nov 2026)
];

export const ROLES = {
  mgmt:  { label: 'Management', env: 'DASHBOARD_PASSWORD',
           sections: SECTIONS.map((s) => s.id), api: ['/api/'] },
  bdm:   { label: 'Business Development & Marketing', env: 'DASHBOARD_PASSWORD_BDM',
           sections: ['overview', 'reps', 'products', 'customers'],
           api: ['/api/odoo', '/api/odoo/fy', '/api/odoo/advanced', '/api/odoo/kpi', '/api/odoo/weeks',
                 '/api/ostendo/fy', '/api/ostendo/advanced', '/api/shopify', '/api/shopify/advanced', '/api/auth/'] },
  purch: { label: 'Purchasing & Stock', env: 'DASHBOARD_PASSWORD_PURCHASING',
           sections: ['products', 'movers', 'chat'],   // chat here is the Purchasing chat: only Purchasing's tools and data (app/api/chat)
           api: ['/api/odoo', '/api/odoo/fy', '/api/odoo/advanced', '/api/ostendo/fy',
                 '/api/ostendo/advanced', '/api/stock-value', '/api/short-dated', '/api/stock-states', '/api/auth/', '/api/chat'] },
};

const enc = new TextEncoder();
// No built-in fallback: if neither is set nothing can be signed or verified (fail closed).
const secret = () => {
  const s = process.env.AUTH_SECRET || process.env.DASHBOARD_PASSWORD;
  if (!s) throw new Error('No signing secret is configured');
  return s;
};

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function mac(role, person, sv = 0) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret()),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(sv ? `worthy:${role}:${person}:${sv}` : `worthy:${role}:${person}`)));
}

/** The sign-in cookie for a named person in a department: role.person.hmac */
/* role.person.hmac, or role.person.sv.hmac once the person has a session version (lib/access.js `sv`, raised when their
   password changes or they are removed, which ends every older sign-in at once) */
export const signSession = async (role, person, sv = 0) => (sv ? `${role}.${person}.${sv}.${await mac(role, person, sv)}` : `${role}.${person}.${await mac(role, person)}`);

/** Returns { role, person, show } for a cookie value, or null if missing, tampered with, or the person no longer has dashboard
 * access. The ROLE is the person's group as it stands NOW (30 Nov 2026): set on the Users page (lib/access.js), otherwise
 * their department in lib/people.js; the department in the cookie only proves the cookie was issued by us. So a group
 * change or switching dashboard access off takes effect on the next request, with no sign-out. */
export async function verifySession(value) {
  const parts = String(value || '').split('.');
  const [role, person] = parts;
  const sv = parts.length === 4 ? Number(parts[2]) || 0 : 0;
  const sig = parts.length === 4 ? parts[3] : parts[2];
  if (!Object.prototype.hasOwnProperty.call(ROLES, role) || !person || !sig || !/^[a-z0-9]{1,24}$/.test(person)) return null;
  const good = await mac(role, person, sv);
  if (!sig || sig.length !== good.length) return null;
  let bad = 0;
  for (let i = 0; i < good.length; i++) bad |= sig.charCodeAt(i) ^ good.charCodeAt(i);
  if (bad !== 0) return null;
  const listed = personByKey(person);
  let a = await accessFor(person);
  // A newer pass than this server copy remembers (just after a password change): read the store again before refusing it
  if ((a.sv || 0) < sv) a = await accessFor(person, { fresh: true });
  if ((a.sv || 0) !== sv) return null;   // signed out everywhere since this cookie was issued
  const g = await groupDef(a.group || listed?.dept || null);
  const dashboard = a.dashboard ?? (listed?.dashboard === true);
  if (!g || !dashboard) return null;
  // A group made on the Users page signs in as its base group, with its own menus added and the base's others switched off
  const extraShow = g.custom ? g.sections.filter((x) => !ROLES[g.base].sections.includes(x)) : [];
  const extraHide = g.custom ? ROLES[g.base].sections.filter((x) => !g.sections.includes(x) && x !== 'users') : [];
  return { role: g.base, group: g.id, person, show: [...new Set([...a.show, ...extraShow])], hide: [...new Set([...a.hide, ...extraHide])], name: a.name || listed?.name || null };
}

/** A group: built-in (ROLES) or made on the Users page. { id, label, base, sections, custom }, or null. */
/* Administrator (30 Nov 2026, Pratham): full control. Reads the same figures as Management (the cookie carries 'mgmt'), opens
   every menu and the Users page, and only an Administrator can change an Administrator or give out this group. */
export const ADMIN = { id: 'admin', label: 'Administrator', base: 'mgmt', custom: false };
/** Groups that may open the Users page. */
export const USER_ADMIN_GROUPS = new Set(['admin', 'mgmt']);

export async function groupDef(id) {
  if (!id) return null;
  if (id === 'admin') return { ...ADMIN, sections: SECTIONS.map((s) => s.id) };
  if (ROLES[id]) return { id, label: ROLES[id].label, base: id, sections: ROLES[id].sections, custom: false };
  const c = (await customGroups()).find((x) => x.id === id);
  return c && ROLES[c.base] ? { id: c.id, label: c.label, base: c.base, sections: c.sections || [], custom: true, connector: c.connector === true, ai: c.ai || {} } : null;
}
export async function allGroups() {
  const admin = { ...ADMIN, sections: SECTIONS.map((s) => s.id) };
  const built = Object.keys(ROLES).map((id) => ({ id, label: ROLES[id].label, base: id, sections: ROLES[id].sections.filter((x) => x !== 'users'), custom: false }));
  return [admin, ...built, ...(await customGroups()).filter((c) => ROLES[c.base]).map((c) => ({ ...c, custom: true }))];
}

/** The department named by a cookie value, or null. */
export const verifyRole = async (value) => (await verifySession(value))?.role || null;

export const sectionPath = (id) => SECTIONS.find((s) => s.id === id)?.path || '/';
export const homeFor = (role) => sectionPath(ROLES[role].sections[0]);

export function apiAllowed(role, pathname, show = []) {
  // An entry ending in '/' is a prefix; any other entry matches that path only. Menus added for this person (Users page)
  // open their own data routes too (lib/access.js SECTION_API). /api/users is never opened that way: management only.
  if (pathname.startsWith('/api/users')) return role === 'mgmt';
  return ROLES[role].api.some((p) => (p.endsWith('/') ? pathname.startsWith(p) : pathname === p)) || grantedApi(show, pathname);
}
export function pageAllowed(role, pathname, show = []) {
  if (pathname === '/users' || pathname.startsWith('/users/')) return role === 'mgmt';
  if (grantedPage(show, pathname)) return true;
  // A section's path also covers its own sub-routes (e.g. /chat/connector
  // under the 'chat' section), not just an exact match - otherwise a page
  // added under a gated section is reachable by anyone until someone
  // remembers to list it separately.
  const s = SECTIONS.find((x) => pathname === x.path || (x.path !== '/' && pathname.startsWith(`${x.path}/`)));
  return !s || ROLES[role].sections.includes(s.id);
}
