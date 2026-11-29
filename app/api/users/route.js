import { NextResponse } from 'next/server';
import { ROLES, SECTIONS } from '@/lib/auth';
import { LOCKABLE, LOCK_IDS, GRANTABLE, accessFor, setAccess, clearAccess, logActivity, recentActivity, labelOf } from '@/lib/access';
import { directory, findByKey, findByEmail, effective, addedUsers, saveAddedUsers, newKey } from '@/lib/directory';
import { credentialOf, clearPassword, issueLink, sendInviteEmail } from '@/lib/credentials';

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
const GROUPS = Object.entries(ROLES).map(([id, r]) => ({ id, label: r.label }));
const bad = (error, status = 400) => NextResponse.json({ error }, { status });
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i;

export async function GET(request) {
  if (!isMgmt(request)) return bad('Management only', 403);
  const [activity, people] = await Promise.all([recentActivity(2000), directory()]);
  const users = await Promise.all(people.map(async (u) => {
    const a = await accessFor(u.key, { fresh: true });
    const { group, dashboard, connector } = await effective(u, a);
    const cred = await credentialOf(u.key);
    const inGroup = new Set(group ? ROLES[group].sections : []);
    const mine = activity.filter((x) => x.person === u.key);
    const lastSignin = mine.find((x) => x.kind === 'signin' || x.kind === 'connector-signin')?.t || null;
    // Before 30 Nov everyone signed in with their department's password (or, for My Sales app users, an access code)
    const status = lastSignin ? 'active' : cred ? 'password' : a.invitedAt ? 'invited' : !(dashboard || connector) ? 'off'
      : u.source === 'code' ? 'shared' : u.source === 'rep' && connector ? 'code' : 'not-invited';
    return {
      ...u, group, groupLabel: group ? ROLES[group].label : 'No group', dashboard, connector, hidden: a.hide, added: a.show,
      passwordSet: cred?.set || null, invitedAt: a.invitedAt || null, invites: a.invites || 0, status, lastSignin,
      menus: LOCKABLE.map((m) => ({ section: m.section, inGroup: inGroup.has(m.section), on: (inGroup.has(m.section) || a.show.includes(m.section)) && !a.hide.includes(m.section) })),
      lastSeen: mine.find((x) => ['view', 'signin', 'connector-signin'].includes(x.kind))?.t || null,
      signins: mine.filter((x) => x.kind === 'signin' || x.kind === 'connector-signin').length, views: mine.filter((x) => x.kind === 'view').length,
    };
  }));
  const names = new Map(people.map((p) => [p.key, p.name]));
  const named = activity.slice(0, 500).map((x) => ({ ...x, who: x.person ? names.get(x.person) || x.person : x.email || 'Unknown', byName: x.by ? names.get(x.by) || x.by : undefined, what: x.id ? labelOf(x.id) : undefined }));
  return NextResponse.json({ users, groups: GROUPS, lockable: LOCKABLE, sections: SECTIONS.map((s) => ({ id: s.id, label: s.label })), activity: named });
}

async function invite(u, by, { dryRun = false } = {}) {
  if (!u.email) throw new Error('No email on file for them');
  const { group, dashboard, connector } = await effective(u);
  if (!dashboard && !connector) throw new Error('Switch on dashboard or connector access first');
  if (dashboard && !group) throw new Error('Choose a group first');
  const inviter = (await findByKey(by))?.name || '';
  const setLink = dryRun ? 'https://worthy-digital-dashboard.vercel.app/welcome?t=preview-only-link' : await issueLink(u.key, 'invite');
  const r = await sendInviteEmail({ to: u.email, name: u.name, inviter, kind: 'invite', setLink, dashboard: dashboard ? { group } : null, connector: connector ? { rep: u.rep } : null, dryRun });
  if (!dryRun) {
    const a = await accessFor(u.key, { fresh: true });
    await setAccess(u.key, { ...a, invitedAt: new Date().toISOString(), invites: (a.invites || 0) + 1 });
    await logActivity({ kind: 'invite-sent', by, person: u.key, dashboard, connector });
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
    if (!ROLES[group]) return bad('Choose a group');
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

  const u = await findByKey(String(body.person || ''));
  if (!u) return bad('Unknown person');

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
    await setAccess(u.key, { ...a, name });
    await logActivity({ kind: 'user-edited', by, person: u.key });
    return NextResponse.json({ ok: true });
  }

  const a = await accessFor(u.key, { fresh: true });
  const cur = await effective(u, a);
  const next = { ...a, name: a.name || (u.source === 'code' ? undefined : u.name) };
  let what;
  if ('group' in body) {
    const g = String(body.group || '');
    if (!ROLES[g]) return bad('Unknown group');
    if (u.key === by && g !== 'mgmt') return bad('You cannot take yourself out of Management');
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
  } else {
    const id = String(body.id || '');
    if (!LOCK_IDS.has(id)) return bad('Unknown menu or card');
    const on = body.on !== false;
    const inGroup = Boolean(cur.group && ROLES[cur.group].sections.includes(id));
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
