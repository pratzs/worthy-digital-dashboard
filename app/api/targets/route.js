import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { ensureTargets, setTargetGpPct } from '@/lib/repTargets';
import { verifySession, USER_ADMIN_GROUPS } from '@/lib/auth';

export const dynamic = 'force-dynamic';

// Dashboard sign-in only (middleware protects everything that is not listed as public): the Sales vs Target table loads
// the targets here instead of having them built into the page's JavaScript, which anyone could download.
export async function GET() {
  const session = await verifySession((await cookies()).get('worthy_auth')?.value).catch(() => null);
  return NextResponse.json({ targets: await ensureTargets(), canEdit: Boolean(session && USER_ADMIN_GROUPS.has(session.group)) }, { headers: { 'Cache-Control': 'no-store' } });
}

/* Change a rep's target margin % (2 Dec 2026). Administrator and Management only, like the Users page. */
export async function POST(request) {
  const session = await verifySession((await cookies()).get('worthy_auth')?.value);
  if (!session || !USER_ADMIN_GROUPS.has(session.group)) return NextResponse.json({ error: 'Administrator or Management only' }, { status: 403 });
  let b = {};
  try { b = await request.json(); } catch { /* empty */ }
  try {
    const targets = await setTargetGpPct({ rep: String(b.rep || ''), fy: b.fy, company: b.company, pct: b.targetGpPct, by: session.person });
    return NextResponse.json({ ok: true, targets });
  } catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 400 }); }
}
