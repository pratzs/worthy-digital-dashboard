/**
 * EVERYONE WHO CAN REACH WORTHY'S FIGURES (30 Nov 2026), in one list for the Users page, sign-in and the connectors.
 *   code   lib/people.js: dashboard people (their department, dashboard and connector flags are the defaults)
 *   rep    lib/repAccess.js: My Sales app and rep connector users (team leads, marketing); identity fixed in code
 *   added  people added on the Users page: stored in the shared store (users:v1), everything else in their access record
 * The Users page can change anyone's group, dashboard access and connector access (stored in lib/access.js); the values
 * in code are only the starting point. Server only (node), because the rep list reads hashed access codes.
 */
import { PEOPLE, personByKey } from './people.js';
import { activePrincipals, principalByKey, emailOnFile, currentVer, loadTeams, hasAccessCode } from './repAccess.js';
import { accessFor, run } from './access.js';
import { groupDef } from './auth.js';

const norm = (s) => String(s || '').trim().toLowerCase();
const REG = 'users:v1';

/** People added on the Users page: [{ key, name, email, created, by }]. */
export async function addedUsers() {
  try { const v = await run(['GET', REG]); const a = v ? JSON.parse(v) : []; return Array.isArray(a) ? a : []; } catch { return []; }
}
export async function saveAddedUsers(list) { await run(['SET', REG, JSON.stringify(list)]); }

const fromCode = (p) => ({ key: p.key, name: p.name, email: p.email, source: 'code', codeGroup: p.dept, codeDashboard: p.dashboard === true, codeConnector: p.connector === true, rep: false, via: '' });
const fromRep = (p) => ({
  key: p.key, name: p.label, email: emailOnFile(p.key), source: 'rep', codeGroup: null, codeDashboard: false, codeConnector: currentVer(p.key) > 0, rep: true, role: p.role, app: p.app, teamName: p.teamName, hasCode: hasAccessCode(p.key),
  via: p.role === 'marketing' ? 'Marketing: costing and named customers' : `${p.teamName} lead, My Sales app`,
});
const fromAdded = (u) => ({ key: u.key, name: u.name, email: u.email, source: 'added', codeGroup: null, codeDashboard: false, codeConnector: false, rep: false, via: '', created: u.created, createdBy: u.by });

export async function directory() {
  await loadTeams();
  const code = PEOPLE.map(fromCode);
  const reps = activePrincipals().map(fromRep).filter((r) => !code.some((c) => c.key === r.key));
  const added = (await addedUsers()).map(fromAdded).filter((a) => !code.some((c) => c.key === a.key) && !reps.some((r) => r.key === a.key));
  return Promise.all([...code, ...reps, ...added].map(withOwn));
}
/* Name and email as the person set them in Settings (or as edited on the Users page), over the ones in code */
async function withOwn(u) {
  const a = await accessFor(u.key);
  return { ...u, name: a.name || u.name, email: a.email || u.email };
}

export async function findByKey(key) {
  await loadTeams();
  const p = personByKey(key);
  if (p) return withOwn(fromCode(p));
  const r = principalByKey(key);
  if (r) return withOwn(fromRep(r));
  const a = (await addedUsers()).find((x) => x.key === key);
  return a ? withOwn(fromAdded(a)) : null;
}
export async function findByEmail(email) {
  const e = norm(email);
  if (!e) return null;
  return (await directory()).find((u) => norm(u.email) === e) || null;
}

/** What a person may do right now: their group, dashboard access and connector access. */
export async function effective(u, a) {
  const acc = a || await accessFor(u.key, { fresh: true });
  const g = await groupDef(acc.group || u.codeGroup || null);
  return {
    group: g?.id || null, base: g?.base || null, groupLabel: g?.label || null, sections: g?.sections || [],
    dashboard: acc.dashboard ?? u.codeDashboard,
    connector: acc.connector ?? (g?.custom && u.source === 'added' ? g.connector : u.codeConnector),   // people added into a made group take its connector default
  };
}

/** A management connector token for this person and group still works (re-checked on every call). */
export async function connectorAllowed(person, role) {
  const u = await findByKey(person);
  if (!u || u.rep) return false;
  const e = await effective(u);
  return e.connector === true && e.base === role;
}
/** The rep connector for a My Sales app user is not switched off on the Users page. */
export async function repConnectorOn(key) {
  const a = await accessFor(key);
  return a.connector !== false;
}

/** A free key for a new person: letters and digits from their name or email, at most 24, never one already used. */
export async function newKey(name, email) {
  const base = (norm(name).replace(/[^a-z0-9]/g, '') || norm(email).split('@')[0].replace(/[^a-z0-9]/g, '') || 'user').slice(0, 20);
  const removed = await run(['SMEMBERS', 'removedkeys:v1']).catch(() => []) || [];
  const taken = new Set([...(await directory()).map((u) => u.key), ...removed, ...(await import('./repAccess.js')).leadDefs().map((d) => d.key)]);
  let k = base, n = 2;
  while (taken.has(k)) k = `${base}${n++}`;
  return k;
}
