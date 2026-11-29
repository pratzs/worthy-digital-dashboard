import { NextResponse } from 'next/server';
import { ROLES, SECTIONS, verifySession } from '@/lib/auth';
import { personByKey } from '@/lib/people';
import { quotaNow } from '@/lib/repStore';
import { nzToday } from '@/lib/ostendo';
import { chatWho } from '@/lib/aiCost';
import { accessFor } from '@/lib/access';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const session = await verifySession(request.cookies.get('worthy_auth')?.value);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { role, person } = session;
  // How many chat questions this person has left right now (only for departments that have the chat).
  const quota = ROLES[role].sections.includes('chat') ? await quotaNow(chatWho(person), nzToday()).catch(() => null) : null;
  const allowed = ROLES[role].sections;
  // Menus and cards management has switched off for this person (lib/access.js): menus leave the sidebar, cards show locked
  const a = await accessFor(person, { fresh: true });
  const hidden = a.hide;
  // Their group's menus, plus any added for them on the Users page, less any switched off (the Users page: management only)
  const open = new Set([...allowed, ...a.show.filter((id) => id !== 'users')]);
  return NextResponse.json({ ok: true, role, person, label: ROLES[role].label, name: personByKey(person)?.name || session.name || null, quota, hidden,
    sections: SECTIONS.filter((s) => open.has(s.id) && !hidden.includes(s.id)) });
}
