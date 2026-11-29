import { NextResponse } from 'next/server';
import { ROLES, SECTIONS } from '@/lib/auth';
import { peopleWho, personByKey } from '@/lib/people';
import { LOCKABLE, LOCK_IDS, hiddenFor, setHidden, logActivity, recentActivity, labelOf } from '@/lib/access';

export const dynamic = 'force-dynamic';

/* The Users page (30 Nov 2026). Management only: no other department lists /api/users (lib/auth.js), and the middleware
   puts the signed-in person in x-worthy-person. GET: everyone with dashboard access, what each may open, their switches
   and the activity log. POST { person, id, on }: switch a menu or a card on or off for one person. */
const isMgmt = (request) => request.headers.get('x-worthy-role') === 'mgmt';

export async function GET(request) {
  if (!isMgmt(request)) return NextResponse.json({ error: 'Management only' }, { status: 403 });
  const people = peopleWho('dashboard');
  const activity = await recentActivity(1500);
  const users = await Promise.all(people.map(async (p) => {
    const mine = activity.filter((a) => a.person === p.key);
    const lastSeen = mine.find((a) => a.kind === 'view' || a.kind === 'signin')?.t || null;
    const deptSections = ROLES[p.dept]?.sections || [];
    return {
      key: p.key, name: p.name, email: p.email, dept: p.dept, deptLabel: ROLES[p.dept]?.label || p.dept, connector: Boolean(p.connector),
      hidden: await hiddenFor(p.key, { fresh: true }),
      // The menus this person's department has, so the page only offers switches for those
      menus: LOCKABLE.filter((m) => deptSections.includes(m.section)).map((m) => m.section),
      lastSeen, signins: mine.filter((a) => a.kind === 'signin').length, views: mine.filter((a) => a.kind === 'view').length,
    };
  }));
  const named = activity.slice(0, 400).map((a) => ({ ...a, who: personByKey(a.person)?.name || a.person || a.email || 'Unknown', byName: a.by ? personByKey(a.by)?.name || a.by : undefined, what: a.id ? labelOf(a.id) : undefined }));
  return NextResponse.json({ users, lockable: LOCKABLE, sections: SECTIONS.map((s) => ({ id: s.id, path: s.path, label: s.label })), activity: named });
}

export async function POST(request) {
  if (!isMgmt(request)) return NextResponse.json({ error: 'Management only' }, { status: 403 });
  let body = {};
  try { body = await request.json(); } catch { /* bad body */ }
  const by = request.headers.get('x-worthy-person');
  const p = personByKey(String(body.person || ''));
  const id = String(body.id || '');
  if (!p || !p.dashboard) return NextResponse.json({ error: 'Unknown person' }, { status: 400 });
  if (!LOCK_IDS.has(id)) return NextResponse.json({ error: 'Unknown menu or card' }, { status: 400 });
  const section = LOCKABLE.find((m) => m.section === id || m.cards.some((c) => c.id === id))?.section;
  if (!(ROLES[p.dept]?.sections || []).includes(section)) return NextResponse.json({ error: 'Not part of their department, so there is nothing to switch' }, { status: 400 });
  const cur = await hiddenFor(p.key, { fresh: true });
  const on = body.on !== false;
  const next = on ? cur.filter((x) => x !== id) : [...cur, id];
  const hidden = await setHidden(p.key, next);
  await logActivity({ kind: 'access', by, person: p.key, id, on });
  return NextResponse.json({ ok: true, person: p.key, hidden });
}
