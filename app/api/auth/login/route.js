import { NextResponse } from 'next/server';
import { signSession, homeFor } from '@/lib/auth';
import { personByEmail } from '@/lib/people';
import { logActivity, accessFor } from '@/lib/access';
import { activePrincipals, emailOnFile } from '@/lib/repAccess';

export const dynamic = 'force-dynamic';

// Constant-time string compare to avoid trivial timing leaks.
function same(a, b) {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const submitted = String(body?.password || '');
  // Management keeps the original password and its built-in default; the other
  // departments only exist once their password is set on the server.
  const expected = {
    mgmt:  process.env.DASHBOARD_PASSWORD || '',
    bdm:   process.env.DASHBOARD_PASSWORD_BDM || '',
    purch: process.env.DASHBOARD_PASSWORD_PURCHASING || '',
  };
  // A named person (lib/people.js) and THEIR department's password. Anyone else, or a right password for another
  // department, gets the same answer, so the reply never says which half was wrong.
  /* Who: a person in lib/people.js, or a My Sales app user (lib/repAccess.js) given dashboard access on the Users page.
     Their group (and so which password) is the one set on the Users page, otherwise their department (30 Nov 2026). */
  const email = String(body?.email || '').trim().toLowerCase();
  let who = personByEmail(email);
  if (!who && email) {
    const p = activePrincipals().find((x) => (emailOnFile(x.key) || '').trim().toLowerCase() === email);
    if (p) who = { key: p.key, name: p.label, email, dept: null, dashboard: false };
  }
  const acc = who ? await accessFor(who.key, { fresh: true }) : null;
  const group = who ? acc.group || who.dept : null;
  const canDash = who ? acc.dashboard ?? who.dashboard === true : false;
  const want = who && canDash && group ? expected[group] : '';
  const good = Boolean(want) && same(submitted, want);
  if (!good) {
    // A failed sign-in is recorded against the person only if the email is one of ours (never the password)
    await logActivity({ kind: 'signin-failed', person: who?.key || null, email: who ? undefined : String(body?.email || '').slice(0, 80) });
    await new Promise((r) => setTimeout(r, 1200));   // slow down guessing
    return NextResponse.json({ error: 'Incorrect email or password' }, { status: 401 });
  }
  const role = group;
  await logActivity({ kind: 'signin', person: who.key, role });

  const res = NextResponse.json({ ok: true, role, name: who.name, home: homeFor(role) });
  res.cookies.set('worthy_auth', await signSession(role, who.key), {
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
