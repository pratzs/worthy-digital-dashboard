import { NextResponse } from 'next/server';
import { ROLES, SECTIONS, verifySession, groupDef, USER_ADMIN_GROUPS } from '@/lib/auth';
import { personByKey } from '@/lib/people';
import { quotaNow } from '@/lib/repStore';
import { nzToday } from '@/lib/ostendo';
import { chatWho } from '@/lib/aiCost';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const session = await verifySession(request.cookies.get('worthy_auth')?.value);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { role, person } = session;
  // How many chat questions this person has left right now (only for departments that have the chat).
  const allowed = ROLES[role].sections;
  // Menus and cards switched off for this person (Users page, and a made group's missing menus): out of the sidebar, cards locked
  const hidden = session.hide;
  // Their group's menus, plus any added for them (or by their made group), less any switched off. Users page: management only.
  const open = new Set([...allowed, ...session.show.filter((id) => id !== 'users')]);
  const quota = open.has('chat') && !hidden.includes('chat') ? await quotaNow(chatWho(person), nzToday()).catch(() => null) : null;
  const g = await groupDef(session.group);
  return NextResponse.json({ ok: true, role, person, label: g?.label || ROLES[role].label, name: session.name || personByKey(person)?.name || null, quota, hidden,
    sections: SECTIONS.filter((s) => open.has(s.id) && !hidden.includes(s.id) && (s.id !== 'users' || USER_ADMIN_GROUPS.has(session.group))) });   // Users: built-in Management only
}
