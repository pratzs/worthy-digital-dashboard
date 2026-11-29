import { NextResponse } from 'next/server';
import { ROLES, SECTIONS } from '@/lib/auth';
import { PEOPLE, personByKey } from '@/lib/people';
import { activePrincipals, emailOnFile } from '@/lib/repAccess';
import { LOCKABLE, LOCK_IDS, GRANTABLE, accessFor, setAccess, logActivity, recentActivity, labelOf } from '@/lib/access';

export const dynamic = 'force-dynamic';

/* The Users page (30 Nov 2026). Management only (lib/auth.js apiAllowed). Everyone who can reach Worthy's figures:
   the dashboard people (lib/people.js) and the My Sales app / rep connector users (lib/repAccess.js). For each: their
   group (department), whether they may sign in to the dashboard, every menu (on, off, or added beyond their group) and
   every card. POST changes one thing and logs who changed it.
     { person, group: 'mgmt'|'bdm'|'purch'|null }   null: back to their department in lib/people.js
     { person, dashboard: true|false }
     { person, id, on }                              a menu or a card */
const isMgmt = (request) => request.headers.get('x-worthy-role') === 'mgmt';
const GROUPS = Object.entries(ROLES).map(([id, r]) => ({ id, label: r.label }));

function everyone() {
  const dash = PEOPLE.map((p) => ({ key: p.key, name: p.name, email: p.email, codeGroup: p.dept, codeDashboard: p.dashboard === true, connector: p.connector === true, via: [] }));
  const reps = activePrincipals().map((p) => ({
    key: p.key, name: p.label, email: emailOnFile(p.key), codeGroup: null, codeDashboard: false, connector: false,
    via: [p.role === 'marketing' ? 'Rep connector (marketing: costing and named customers)' : `My Sales app and rep connector (${p.teamName} lead)`],
  }));
  return [...dash, ...reps.filter((r) => !dash.some((d) => d.key === r.key))];
}

export async function GET(request) {
  if (!isMgmt(request)) return NextResponse.json({ error: 'Management only' }, { status: 403 });
  const activity = await recentActivity(1500);
  const users = await Promise.all(everyone().map(async (u) => {
    const a = await accessFor(u.key, { fresh: true });
    const group = a.group || u.codeGroup;
    const dashboard = a.dashboard ?? u.codeDashboard;
    const inGroup = new Set(group ? ROLES[group].sections : []);
    const mine = activity.filter((x) => x.person === u.key);
    return {
      ...u, group, groupLabel: group ? ROLES[group].label : 'No group', groupSet: Boolean(a.group), dashboard, hidden: a.hide, added: a.show,
      menus: LOCKABLE.map((m) => ({ section: m.section, inGroup: inGroup.has(m.section), on: (inGroup.has(m.section) || a.show.includes(m.section)) && !a.hide.includes(m.section) })),
      lastSeen: mine.find((x) => x.kind === 'view' || x.kind === 'signin')?.t || null,
      signins: mine.filter((x) => x.kind === 'signin').length, views: mine.filter((x) => x.kind === 'view').length,
    };
  }));
  const nameOf = (k) => personByKey(k)?.name || activePrincipals().find((p) => p.key === k)?.label || k;
  const named = activity.slice(0, 400).map((x) => ({ ...x, who: x.person ? nameOf(x.person) : x.email || 'Unknown', byName: x.by ? nameOf(x.by) : undefined, what: x.id ? labelOf(x.id) : undefined }));
  return NextResponse.json({ users, groups: GROUPS, lockable: LOCKABLE, sections: SECTIONS.map((s) => ({ id: s.id, label: s.label })), activity: named });
}

export async function POST(request) {
  if (!isMgmt(request)) return NextResponse.json({ error: 'Management only' }, { status: 403 });
  let body = {};
  try { body = await request.json(); } catch { /* bad body */ }
  const by = request.headers.get('x-worthy-person');
  const u = everyone().find((x) => x.key === String(body.person || ''));
  if (!u) return NextResponse.json({ error: 'Unknown person' }, { status: 400 });
  const a = await accessFor(u.key, { fresh: true });
  const next = { ...a, name: a.name || (personByKey(u.key) ? undefined : u.name) };
  let what;

  if ('group' in body) {
    const g = body.group === null ? null : String(body.group);
    if (g !== null && !ROLES[g]) return NextResponse.json({ error: 'Unknown group' }, { status: 400 });
    if (u.key === by && (g || u.codeGroup) !== 'mgmt') return NextResponse.json({ error: 'You cannot take yourself out of Management' }, { status: 400 });
    next.group = g; what = { kind: 'group', group: g || u.codeGroup || null };
  } else if ('dashboard' in body) {
    const on = body.dashboard === true;
    if (u.key === by && !on) return NextResponse.json({ error: 'You cannot switch off your own dashboard access' }, { status: 400 });
    if (on && !(next.group || u.codeGroup)) return NextResponse.json({ error: 'Choose a group first, so the dashboard knows what they may see' }, { status: 400 });
    if (on && !u.email) return NextResponse.json({ error: 'No email on file for them, so they could not sign in' }, { status: 400 });
    next.dashboard = on; what = { kind: 'dashboard', on };
  } else {
    const id = String(body.id || '');
    if (!LOCK_IDS.has(id)) return NextResponse.json({ error: 'Unknown menu or card' }, { status: 400 });
    const on = body.on !== false;
    const group = next.group || u.codeGroup;
    const inGroup = Boolean(group && ROLES[group].sections.includes(id));
    if (GRANTABLE.has(id)) {
      // A menu: inside their group, on/off is "not hidden / hidden"; outside it, on/off is "added / not added"
      next.hide = on ? next.hide.filter((x) => x !== id) : inGroup ? [...next.hide, id] : next.hide.filter((x) => x !== id);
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
