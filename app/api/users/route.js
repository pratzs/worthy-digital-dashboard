import { NextResponse } from 'next/server';
import { ROLES, groupDef, allGroups, USER_ADMIN_GROUPS } from '@/lib/auth';
import { LOCKABLE, LOCK_IDS, GRANTABLE, accessFor, setAccess, clearAccess, logActivity, recentActivity, labelOf, customGroups, saveCustomGroups, seenAll, run } from '@/lib/access';
import { recentUsage, recentSignins } from '@/lib/repStore';
import { aiScopeFor, AI_AREAS, AI_AREA_IDS } from '@/lib/aiScope';
import { repAreasFor, REP_AREA_IDS } from '@/lib/repScope';
import { loadTeams, saveTeams, leadDefs, allReps, REPS, emailOnFile } from '@/lib/repAccess';
import { allLimits, setLimitFor, dailyLimit } from '@/lib/repStore';
import { salesPeople } from '@/lib/salesPeople';
import { brevoRead } from '@/lib/brevo';
import { isFieldRep } from '@/lib/odooReps';
import { directory, findByKey, findByEmail, effective, addedUsers, saveAddedUsers, newKey } from '@/lib/directory';
import { credentialOf, clearPassword, issueLink, sendInviteEmail, adoptShared } from '@/lib/credentials';

export const dynamic = 'force-dynamic';

/* Users and roles (30 Nov 2026). Management only (lib/auth.js apiAllowed). Everyone who can reach Worthy's figures
   (lib/directory.js): their group, dashboard access, connector (MCP) access, every menu and card, whether they have set
   their own password, invites sent, and the activity log. POST does one thing and logs who did it:
     { person, group }                    'mgmt' | 'bdm' | 'purch'
     { person, dashboard: bool }          { person, connector: bool }
     { person, id, on }                   a menu or a card
     { action: 'add', name, email, group, dashboard, connector, invite }
     { action: 'edit', person, name, email }       people added here only
     { action: 'remove', person }                  people added here only
     { action: 'invite', person } | { action: 'preview', person } */
const isMgmt = (request) => request.headers.get('x-worthy-role') === 'mgmt';
let teamsCache = null;
const teams = () => teamsCache;
const bad = (error, status = 400) => NextResponse.json({ error }, { status });
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i;
const MENU_IDS = new Set(LOCKABLE.map((m) => m.section));

/* When each person was last seen, from every record there is (30 Nov 2026): dashboard visits and connector calls
   (seen:v1, from 30 Nov), the access log (activity:v1, from 30 Nov), the dashboard chat and My Sales app question log
   (rep:usage, "d.<person>" for dashboard people) and the My Sales app / rep connector sign-ins (rep:signins). */
async function history() {
  const [seen, act, usage, signins] = await Promise.all([seenAll(), recentActivity(3000), recentUsage(5000).catch(() => []), recentSignins(1000).catch(() => [])]);
  const h = {};
  const note = (person, how, t) => { if (!person || !t) return; const x = (h[person] ||= {}); if (!x[how] || t > x[how]) x[how] = t; };
  for (const [k, t] of Object.entries(seen)) { const [p, how] = k.split('|'); note(p, how === 'connector' ? 'connector' : 'dash', t); }
  for (const x of act) {
    if (x.kind === 'view' || x.kind === 'signin') note(x.person, 'dash', x.t);
    if (x.kind === 'connector-signin') note(x.person, 'connector', x.t);
  }
  for (const x of usage) { const r = String(x.rep || ''); if (r.startsWith('d.')) note(r.slice(2), 'dash', x.t); else note(r, 'app', x.t); }
  for (const x of signins) if (x.ok && x.rep) note(x.rep, x.how === 'connector' ? 'connector' : 'app', x.t);
  return h;
}

/* Every salesperson in the systems (lib/salesPeople.js: Odoo North and Oceania, every Ostendo rep code), merged with the ones
   already set up for My Sales. North and South can go on a team; Oceania is listed but has no My Sales figures. A salesperson
   picked onto a team who is not set up yet is saved when the team is saved. */
const slug = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18) || 'rep';
const NOT_A_PERSON = /^(administrator|odoobot|__system__|public user)$|webstore|website|online|office/i;   // system accounts and shared sales buckets
let spInfo = { at: null, errors: [] };
/** One row per person for the Salespeople table: every company they sell for, their codes, last sale, team, status. */
function peopleRows(reps, leads) {
  const teamOf = (key) => leads.filter((l) => l.self === key || (l.members || []).includes(key)).map((l) => (l.role === 'marketing' ? 'Marketing' : l.teamName));
  const by = new Map();
  for (const r of reps) {
    const k = r.label.toLowerCase();
    const x = by.get(k) || { name: r.label, entries: [], field: false, recent: false, last: null, teams: [] };
    x.entries.push({ key: r.key, system: r.system, codes: r.codes || [], last: r.last, setUp: r.setUp, added: r.added, pickable: r.pickable, unnamed: /^Rep \d/.test(r.label) });
    x.field = x.field || r.field; x.recent = x.recent || r.recent;
    if (r.last && (!x.last || r.last > x.last)) x.last = r.last;
    x.teams = [...new Set([...x.teams, ...teamOf(r.key)])];
    by.set(k, x);
  }
  return [...by.values()].sort((a, b) => (b.last || '').localeCompare(a.last || '') || a.name.localeCompare(b.name));
}

async function everySalesperson({ fresh = false } = {}) {
  const sp = await salesPeople({ fresh }).catch(() => ({ at: null, odoo: [], ostendo: [], errors: ['Could not read the systems'] }));
  spInfo = { at: sp.at, errors: sp.errors || [] };
  const list = allReps().map((r) => ({ key: r.key, label: r.label, system: r.system, codes: r.codes || [], added: !REPS.some((x) => x.key === r.key), setUp: true, invoices: null, last: null }));
  const taken = new Set(list.map((r) => r.key));
  const freeKey = (name) => { const base = slug(name); let k = base, n = 2; while (taken.has(k)) k = `${base}${n++}`; taken.add(k); return k; };
  for (const o of (sp.odoo || []).filter((x) => !NOT_A_PERSON.test(x.label))) {
    const hit = list.find((r) => r.system === o.system && r.label.toLowerCase() === o.label.toLowerCase());
    if (hit) { hit.invoices = (hit.invoices || 0) + o.invoices; hit.last = o.last > (hit.last || '') ? o.last : hit.last; continue; }
    list.push({ key: freeKey(o.label), label: o.label, system: o.system, codes: [], added: true, setUp: false, invoices: o.invoices, last: o.last });
  }
  for (const o of (sp.ostendo || []).filter((x) => !NOT_A_PERSON.test(x.label))) {
    const hit = list.find((r) => r.system === 'south' && (r.codes || []).some((c) => o.codes.includes(c)));
    if (hit) { hit.invoices = (hit.invoices || 0) + o.invoices; hit.last = o.last > (hit.last || '') ? o.last : hit.last; continue; }
    list.push({ key: freeKey(o.label), label: o.label, system: 'south', codes: o.codes, added: true, setUp: false, invoices: o.invoices, last: o.last });
  }
  const yearAgo = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  return list.map((r) => ({
    ...r,
    pickable: r.system === 'north' || r.system === 'south',
    field: r.system === 'south' ? !/office|online/i.test(r.label) && Boolean(r.last && r.last >= yearAgo) : r.system === 'north' && isFieldRep(r.label),
    recent: Boolean(r.last && r.last >= yearAgo),
  })).sort((x, y) => Number(y.field) - Number(x.field) || Number(y.recent) - Number(x.recent) || x.system.localeCompare(y.system) || x.label.localeCompare(y.label));
}

export async function GET(request) {
  if (!isMgmt(request)) return bad('Management only', 403);
  const [activity, people, hist, groups, limits] = await Promise.all([recentActivity(2000), directory(), history(), allGroups(), allLimits()]);
  const spList = await everySalesperson({ fresh: new URL(request.url).searchParams.get('refresh') === 'salespeople' });
  const users = await Promise.all(people.map(async (u) => {
    const a = await accessFor(u.key, { fresh: true });
    const eff = await effective(u, a);
    const { group, dashboard, connector } = eff;
    // People already set up keep the password they use today as their own (Pratham, 30 Nov 2026)
    if (u.source === 'code' && (dashboard || connector) && eff.base && group !== 'admin') await adoptShared(u.key, eff.base).catch(() => false);
    const cred = await credentialOf(u.key);
    const inGroup = new Set(eff.sections);
    const mine = activity.filter((x) => x.person === u.key);
    const scope = await aiScopeFor(u.key).catch(() => null);
    const repAi = u.rep ? await repAreasFor(u.key, u.role) : [];
    const seen = hist[u.key] || {};
    const lastSeen = [seen.dash, seen.connector, seen.app].filter(Boolean).sort().pop() || null;
    const status = !(dashboard || connector) ? 'off' : cred || lastSeen ? 'active' : a.invitedAt ? 'invited' : u.source === 'rep' && connector && u.hasCode ? 'active' : 'not-invited';
    return {
      ...u, group, groupLabel: eff.groupLabel || 'No group', base: eff.base, dashboard, connector, hidden: a.hide, added: a.show,
      passwordSet: cred?.set || null, passwordHow: cred?.how || null, invitedAt: a.invitedAt || null, invites: a.invites || 0, status,
      lastMessageId: mine.find((x) => x.kind === 'invite-sent' || x.kind === 'reset-sent')?.messageId || null,
      lastInvite: (({ t, via, from } = {}) => (t ? { t, via: via || 'brevo', from } : null))(mine.find((x) => x.kind === 'invite-sent' || x.kind === 'reset-sent')),
      ai: scope?.areas || [], repAi, chat: Boolean(scope?.chat), qlimit: limits[u.key] || null, app: u.rep ? u.app !== false : null,
      lastSeen, lastDash: seen.dash || null, lastConnector: seen.connector || null, lastApp: seen.app || null,
      menus: LOCKABLE.map((m) => ({ section: m.section, inGroup: inGroup.has(m.section), on: (inGroup.has(m.section) || a.show.includes(m.section)) && !a.hide.includes(m.section) })),
      signins: mine.filter((x) => x.kind === 'signin' || x.kind === 'connector-signin').length, views: mine.filter((x) => x.kind === 'view').length,
    };
  }));
  const names = new Map(people.map((p) => [p.key, p.name]));
  const gl = new Map(groups.map((g) => [g.id, g.label]));
  const named = activity.slice(0, 500).map((x) => ({ ...x, who: x.person ? names.get(x.person) || x.person : x.email || 'Unknown', byName: x.by ? names.get(x.by) || x.by : undefined, what: x.id ? labelOf(x.id) : undefined, groupLabel: x.group ? gl.get(x.group) || x.label || x.group : undefined }));
  const members = (id) => users.filter((x) => x.group === id).length;
  return NextResponse.json({ users, groups: groups.map((g) => ({ ...g, members: members(g.id) })), bases: Object.entries(ROLES).map(([id, r]) => ({ id, label: r.label })), aiAreas: AI_AREAS.map(({ id, label, raw }) => ({ id, label, raw: Boolean(raw) })), lockable: LOCKABLE, defaultLimit: dailyLimit(),
    teams: { leads: leadDefs().map((d) => ({ key: d.key, label: d.label, email: emailOnFile(d.key), role: d.role || 'lead', teamName: d.teamName, self: d.self || null, members: d.members || [], enabled: d.enabled !== false, app: d.app !== false })),
      reps: spList, people: peopleRows(spList, leadDefs()), readAt: spInfo.at, readErrors: spInfo.errors }, activity: named });
}

/* The menus a person will see, by name, for the invite email */
function menusOf(key, sc) {
  void key;
  return sc ? LOCKABLE.filter((m) => sc.menus?.has?.(m.section)).map((m) => m.label) : [];
}

async function invite(u, by, { dryRun = false } = {}) {
  if (!u.email) throw new Error('No email on file for them');
  const { group, groupLabel, dashboard, connector } = await effective(u);
  const sc = await aiScopeFor(u.key).catch(() => null);
  if (!dashboard && !connector) throw new Error('Switch on dashboard or connector access first');
  if (dashboard && !group) throw new Error('Choose a group first');
  const byUser = await findByKey(by);
  const inviter = byUser?.name || '';
  const setLink = dryRun ? 'https://worthy-digital-dashboard.vercel.app/welcome?t=preview-only-link' : await issueLink(u.key, 'invite');
  const r = await sendInviteEmail({ to: u.email, name: u.name, inviter, inviterEmail: byUser?.email, kind: 'invite', setLink, dashboard: dashboard ? { group, label: groupLabel, menus: menusOf(u.key, sc), chat: Boolean(sc?.chat) } : null, areas: (sc?.areas || []).filter((x) => x.on).map((x) => x.label.replace(/ \(can read anything\)/, '')), connector: connector ? { rep: u.rep, app: Boolean(u.rep && u.role !== 'marketing' && u.app !== false) } : null, dryRun });
  if (!dryRun) {
    const a = await accessFor(u.key, { fresh: true });
    await setAccess(u.key, { ...a, invitedAt: new Date().toISOString(), invites: (a.invites || 0) + 1 });
    await logActivity({ kind: 'invite-sent', by, person: u.key, dashboard, connector, messageId: r.messageId || null, from: r.from || null, via: r.via || null });
  }
  return r;
}

export async function POST(request) {
  if (!isMgmt(request)) return bad('Management only', 403);
  let body = {};
  try { body = await request.json(); } catch { /* bad body */ }
  const by = request.headers.get('x-worthy-person');

  if (body.action === 'add') {
    const name = String(body.name || '').trim().slice(0, 60);
    const email = String(body.email || '').trim().toLowerCase();
    const group = String(body.group || '');
    if (!name) return bad('Enter their name');
    if (!EMAIL.test(email)) return bad('Enter a valid email');
    if (!(await groupDef(group))) return bad('Choose a group');
    const byP = await findByKey(by);
    if (group === 'admin' && (!byP || (await effective(byP)).group !== 'admin')) return bad('Only an Administrator can make someone an Administrator');
    if (await findByEmail(email)) return bad('Someone with that email is already listed');
    if (!body.dashboard && !body.connector) return bad('Give them dashboard or connector access, or both');
    const key = await newKey(name, email);
    await saveAddedUsers([...(await addedUsers()), { key, name, email, created: new Date().toISOString(), by }]);
    await setAccess(key, { hide: [], show: [], group, dashboard: body.dashboard === true, connector: body.connector === true, name });
    await logActivity({ kind: 'user-added', by, person: key, group });
    let sent = null, sendError = null;
    if (body.invite) { try { sent = await invite(await findByKey(key), by); } catch (e) { sendError = String(e.message || e); } }
    return NextResponse.json({ ok: true, person: key, invited: Boolean(sent), sendError });
  }

  if (body.action === 'email-status') {
    // What Brevo did with the invite and password emails of the last 7 days: delivered, opened, bounced, blocked, spam
    const r = await brevoRead('worthy', '/smtp/statistics/events?limit=200&days=7&tags=worthy-dashboard-invite&sort=desc').catch((e) => ({ error: String(e.message || e) }));
    if (r?.error) return bad(`Brevo: ${r.error}`, 502);
    return NextResponse.json({ ok: true, events: (r.events || []).map((e) => ({ event: e.event, date: e.date, messageId: e.messageId, reason: e.reason })) });
  }
  if (body.action === 'lead-save') {
    teamsCache = await loadTeams({ fresh: true });
    const leads = leadDefs();
    const label = String(body.label || '').trim().slice(0, 60);
    const email = String(body.email || '').trim().toLowerCase();
    const role = body.role === 'marketing' ? 'marketing' : 'lead';
    const teamName = String(body.teamName || (role === 'marketing' ? 'Marketing' : '')).trim().slice(0, 40);
    // Salespeople picked from the Sales tab's list who are not set up yet are saved now
    const every = await everySalesperson();
    const newOnes = every.filter((r) => !r.setUp && r.pickable && ([body.self, ...(body.members || [])].map(String).includes(r.key)));
    if (newOnes.length) {
      await saveTeams({ leads: leadDefs(), reps: [...teams().reps, ...newOnes.map(({ key, label, system, codes }) => ({ key, label, system, codes, created: new Date().toISOString(), by }))] });
      teamsCache = await loadTeams({ fresh: true });
    }
    const repKeys = new Set(allReps().map((r) => r.key));
    const self = role === 'lead' && repKeys.has(String(body.self || '')) ? String(body.self) : null;
    const members = role === 'lead' ? [...new Set((body.members || []).map(String))].filter((k) => repKeys.has(k) && k !== self) : [];
    if (!label) return bad('Enter their name');
    if (!EMAIL.test(email)) return bad('Enter a valid email');
    if (role === 'lead' && !teamName) return bad('Name the team');
    if (role === 'lead' && !self && !members.length) return bad('Pick at least one salesperson for the team');
    const other = await findByEmail(email);
    if (other && other.key !== body.key) return bad('Someone else already has that email');
    let key = body.key;
    if (key) {
      if (!leads.some((d) => d.key === key)) return bad('Unknown lead');
      await saveTeams({ leads: leads.map((d) => (d.key === key ? { ...d, label, email, role, teamName, self, members, enabled: body.enabled !== false, app: body.app !== false } : d)), reps: teams().reps });
    } else {
      key = await newKey(label, email);
      await saveTeams({ leads: [...leads, { key, label, email, role, teamName, self, members, enabled: body.enabled !== false, app: body.app !== false, ver: 1, created: new Date().toISOString(), by }], reps: teams().reps });
    }
    const a = await accessFor(key, { fresh: true });
    await setAccess(key, { ...a, name: label, email });
    await logActivity({ kind: 'lead-saved', by, person: key, label, teamName });
    return NextResponse.json({ ok: true, key });
  }
  if (body.action === 'lead-remove' || body.action === 'lead-signout') {
    teamsCache = await loadTeams({ fresh: true });
    const leads = leadDefs();
    const d = leads.find((x) => x.key === body.key);
    if (!d) return bad('Unknown lead');
    if (body.action === 'lead-signout') {
      await saveTeams({ leads: leads.map((x) => (x.key === d.key ? { ...x, bump: (Number(x.bump) || 0) + 1 } : x)), reps: teams().reps });
      await logActivity({ kind: 'lead-signout', by, person: d.key });
      return NextResponse.json({ ok: true });
    }
    await saveTeams({ leads: leads.filter((x) => x.key !== d.key), reps: teams().reps });
    await run(['SADD', 'removedkeys:v1', d.key]); await run(['DEL', `invitecur:v1:${d.key}`]);
    await clearPassword(d.key);
    await clearAccess(d.key);
    await setLimitFor(d.key, null);
    await logActivity({ kind: 'lead-removed', by, person: d.key, label: d.label });
    return NextResponse.json({ ok: true });
  }
  if (body.action === 'rep-save' || body.action === 'rep-remove') {
    teamsCache = await loadTeams({ fresh: true });
    const extra = teams().reps;
    if (body.action === 'rep-remove') {
      if (!extra.some((r) => r.key === body.key)) return bad('Salespeople set up in code can only be taken off teams, not removed');
      if (leadDefs().some((d) => d.self === body.key || (d.members || []).includes(body.key))) return bad('Take them off every team first');
      await saveTeams({ leads: leadDefs(), reps: extra.filter((r) => r.key !== body.key) });
      await logActivity({ kind: 'rep-removed', by, key: body.key });
      return NextResponse.json({ ok: true });
    }
    const label = String(body.label || '').trim().slice(0, 60);
    const system = body.system === 'south' ? 'south' : 'north';
    const codes = system === 'south' ? String(body.codes || '').split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^[\w-]{1,10}$/.test(x)) : [];
    if (!label) return bad(system === 'north' ? 'Enter their name exactly as it is in Odoo' : 'Enter their name');
    if (system === 'south' && !codes.length) return bad('Enter their Ostendo rep code');
    if (allReps().some((r) => r.label.toLowerCase() === label.toLowerCase() && r.key !== body.key)) return bad('That salesperson is already listed');
    if (body.key) {
      if (!extra.some((r) => r.key === body.key)) return bad('Salespeople set up in code cannot be changed here');
      await saveTeams({ leads: leadDefs(), reps: extra.map((r) => (r.key === body.key ? { ...r, label, system, codes } : r)) });
    } else {
      const base = label.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18) || 'rep';
      let key = base, n = 2;
      const taken = new Set([...allReps().map((r) => r.key), ...(await directory()).map((u) => u.key)]);
      while (taken.has(key)) key = `${base}${n++}`;
      await saveTeams({ leads: leadDefs(), reps: [...extra, { key, label, system, codes, created: new Date().toISOString(), by }] });
      body.key = key;
    }
    await logActivity({ kind: 'rep-saved', by, key: body.key, label });
    return NextResponse.json({ ok: true, key: body.key });
  }

  if (body.action === 'group-save') {
    const label = String(body.label || '').trim().slice(0, 40);
    const base = String(body.base || '');
    const sections = [...new Set((body.sections || []).map(String))].filter((x) => MENU_IDS.has(x));
    if (!label) return bad('Name the group');
    if (!ROLES[base]) return bad('Choose which figures the group may see');
    if (!sections.length) return bad('Give the group at least one menu');
    // What the group's AI may use by default (only ever less than its menus show), and whether new people get the connector
    const ai = Object.fromEntries(Object.entries(body.ai || {}).filter(([k, v]) => AI_AREA_IDS.has(k) && typeof v === 'boolean' && (k !== 'raw' || base === 'mgmt')));
    const connector = body.connector === true;
    const list = await customGroups({ fresh: true });
    const all = await allGroups();
    if (all.some((g) => g.label.toLowerCase() === label.toLowerCase() && g.id !== body.id)) return bad('A group with that name already exists');
    if (body.id) {
      if (!list.some((g) => g.id === body.id)) return bad('Built-in groups cannot be changed here');
      await saveCustomGroups(list.map((g) => (g.id === body.id ? { ...g, label, base, sections, ai, connector } : g)));
    } else {
      const slug = label.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16) || 'group';
      let id = `g_${slug}`, n = 2;
      while (all.some((g) => g.id === id)) id = `g_${slug}${n++}`;
      await saveCustomGroups([...list, { id, label, base, sections, ai, connector, created: new Date().toISOString(), by }]);
      body.id = id;
    }
    await logActivity({ kind: 'group-saved', by, group: body.id, label });
    return NextResponse.json({ ok: true, id: body.id });
  }
  if (body.action === 'group-delete') {
    const list = await customGroups({ fresh: true });
    const g = list.find((x) => x.id === body.id);
    if (!g) return bad('Built-in groups cannot be deleted');
    for (const p of await directory()) { const e = await effective(p); if (e.group === g.id) return bad(`Move ${p.name} to another group first`); }
    await saveCustomGroups(list.filter((x) => x.id !== g.id));
    await logActivity({ kind: 'group-deleted', by, group: g.id, label: g.label });
    return NextResponse.json({ ok: true });
  }

  const u = await findByKey(String(body.person || ''));
  if (!u) return bad('Unknown person');
  // Only an Administrator can change an Administrator, or make someone one
  const byU = await findByKey(by);
  const byAdmin = Boolean(byU) && (await effective(byU)).group === 'admin';
  const target = await effective(u);
  if ((target.group === 'admin' || body.group === 'admin') && !byAdmin) return bad('Only an Administrator can change an Administrator');

  if (body.action === 'invite' || body.action === 'preview') {
    try {
      const r = await invite(u, by, { dryRun: body.action === 'preview' });
      return NextResponse.json(body.action === 'preview' ? { ok: true, subject: r.subject, html: r.html } : { ok: true, from: r.from });
    } catch (e) { return bad(String(e.message || e), 502); }
  }
  if (body.action === 'edit' || body.action === 'remove') {
    if (u.source !== 'added') return bad(u.source === 'code' ? 'This person is set up in the dashboard code; switch their access off instead' : 'This person comes from the My Sales app setup; switch their access off instead');
    if (u.key === by) return bad('You cannot change or remove yourself');
    const list = await addedUsers();
    if (body.action === 'remove') {
      await saveAddedUsers(list.filter((x) => x.key !== u.key));
      await run(['SADD', 'removedkeys:v1', u.key]); await run(['DEL', `invitecur:v1:${u.key}`]);
      await clearAccess(u.key); await clearPassword(u.key);
      await logActivity({ kind: 'user-removed', by, person: u.key, name: u.name });
      return NextResponse.json({ ok: true });
    }
    const name = String(body.name ?? u.name).trim().slice(0, 60);
    const email = String(body.email ?? u.email).trim().toLowerCase();
    if (!name || !EMAIL.test(email)) return bad('Enter a name and a valid email');
    const other = await findByEmail(email);
    if (other && other.key !== u.key) return bad('Someone else already has that email');
    await saveAddedUsers(list.map((x) => (x.key === u.key ? { ...x, name, email } : x)));
    const a = await accessFor(u.key, { fresh: true });
    await setAccess(u.key, { ...a, name, email });
    await logActivity({ kind: 'user-edited', by, person: u.key });
    return NextResponse.json({ ok: true });
  }

  const a = await accessFor(u.key, { fresh: true });
  const cur = await effective(u, a);
  const next = { ...a, name: a.name || (u.source === 'code' ? undefined : u.name) };
  let what;
  if ('group' in body) {
    const g = String(body.group || '');
    const def = await groupDef(g);
    if (!def) return bad('Unknown group');
    if (u.key === by && byAdmin && g !== 'admin') return bad('You cannot move yourself out of Administrator');
    if (u.key === by && !USER_ADMIN_GROUPS.has(g)) return bad('You cannot move yourself out of Management');
    next.group = g; what = { kind: 'group', group: g };
  } else if ('dashboard' in body) {
    const on = body.dashboard === true;
    if (u.key === by && !on) return bad('You cannot switch off your own dashboard access');
    if (on && !cur.group) return bad('Choose a group first, so the dashboard knows what they may see');
    if (on && !u.email) return bad('No email on file for them, so they could not sign in');
    next.dashboard = on; what = { kind: 'dashboard', on };
  } else if ('connector' in body) {
    const on = body.connector === true;
    if (on && !u.rep && !cur.group) return bad('Choose a group first, so the connector knows what they may see');
    if (on && !u.email) return bad('No email on file for them, so they could not sign in');
    if (on && u.rep && !u.codeConnector) return bad('Their connector access code is not set up yet; ask for it to be issued');
    next.connector = on; what = { kind: 'connector', on };
  } else if ('qlimit' in body) {
    const n = body.qlimit == null || body.qlimit === '' ? null : Math.round(Number(body.qlimit));
    if (n != null && !(n >= 1 && n <= 1000)) return bad('Questions a day: 1 to 1000');
    await setLimitFor(u.key, n);
    await logActivity({ kind: 'qlimit', by, person: u.key, n });
    return NextResponse.json({ ok: true });
  } else if (body.ai && REP_AREA_IDS.has(String(body.ai.area || ''))) {
    if (!u.rep) return bad('That switch is for My Sales app users');
    next.ai = { ...(a.ai || {}), [String(body.ai.area)]: body.ai.on === true };
    what = { kind: 'ai', area: String(body.ai.area), on: body.ai.on === true };
  } else if (body.ai) {
    const area = String(body.ai.area || '');
    const on = body.ai.on === true;
    if (!AI_AREA_IDS.has(area)) return bad('Unknown AI area');
    if (on) {
      const sc = await aiScopeFor(u.key);
      const ar = sc?.areas.find((x) => x.id === area);
      if (!ar?.visible) return bad(area === 'raw' ? 'Direct queries are only for groups that see figures like Management' : 'Switch on the menu for this first: the AI never reads more than their dashboard shows');
    }
    next.ai = { ...(a.ai || {}), [area]: on };
    what = { kind: 'ai', area, on };
  } else {
    const id = String(body.id || '');
    if (!LOCK_IDS.has(id)) return bad('Unknown menu or card');
    const on = body.on !== false;
    const inGroup = cur.sections.includes(id);
    if (GRANTABLE.has(id)) {
      // A menu: inside their group, on/off is "not hidden / hidden"; outside it, on/off is "added / not added"
      next.hide = on ? next.hide.filter((x) => x !== id) : inGroup ? [...new Set([...next.hide, id])] : next.hide.filter((x) => x !== id);
      next.show = on && !inGroup ? [...new Set([...next.show, id])] : next.show.filter((x) => x !== id);
    } else {
      next.hide = on ? next.hide.filter((x) => x !== id) : [...new Set([...next.hide, id])];
    }
    what = { kind: 'access', id, on };
  }
  const saved = await setAccess(u.key, next);
  await logActivity({ ...what, by, person: u.key });
  return NextResponse.json({ ok: true, person: u.key, access: saved });
}
