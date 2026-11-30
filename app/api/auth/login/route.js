import { NextResponse } from 'next/server';
import { signSession, homeFor } from '@/lib/auth';
import { findByEmail, effective } from '@/lib/directory';
import { passwordOk } from '@/lib/credentials';
import { logActivity, accessFor } from '@/lib/access';
import { underLimit } from '@/lib/credentials';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const submitted = String(body?.password || '');
  // At most 10 tries per email in 15 minutes
  if (!(await underLimit(`signin:${String(body?.email || '').trim().toLowerCase().slice(0, 120)}`, 10, 900))) {
    await new Promise((r) => setTimeout(r, 1200));
    return NextResponse.json({ error: 'Too many tries. Please wait 15 minutes, or use Forgot password.' }, { status: 429 });
  }
  /* Who: anyone in lib/directory.js (dashboard people, My Sales app users, people added on the Users page), with
     dashboard access and a group as the Users page has them now. Password: their own (set from the emailed link), or,
     until they set one, their group's shared password (lib/credentials.js). Every refusal reads the same. */
  const who = await findByEmail(body?.email);
  const eff = who ? await effective(who) : null;
  const group = eff?.base || null;   // a made group signs in as its base (lib/auth.js groupDef)
  const good = Boolean(who && eff.dashboard && group) && await passwordOk(who.key, group, submitted, { strict: eff.group === 'admin' });
  if (!good) {
    // A failed sign-in is recorded against the person only if the email is one of ours (never the password)
    await logActivity({ kind: 'signin-failed', person: who?.key || null, email: who ? undefined : String(body?.email || '').slice(0, 80) });
    await new Promise((r) => setTimeout(r, 1200));   // slow down guessing
    return NextResponse.json({ error: 'Incorrect email or password' }, { status: 401 });
  }
  const role = group;
  await logActivity({ kind: 'signin', person: who.key, role });

  const res = NextResponse.json({ ok: true, role, name: who.name, home: homeFor(role) });
  res.cookies.set('worthy_auth', await signSession(role, who.key, (await accessFor(who.key, { fresh: true })).sv || 0), {
    httpOnly: true,
    secure:   process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path:     '/',
    maxAge:   60 * 60 * 24 * 30, // 30 days
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set('worthy_auth', '', { path: '/', maxAge: 0 });
  return res;
}
