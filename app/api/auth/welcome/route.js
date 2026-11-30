import { NextResponse } from 'next/server';
import { signSession, homeFor } from '@/lib/auth';
import { findByKey, effective } from '@/lib/directory';
import { readLink, useLink, setPassword, passwordRule, endSessions } from '@/lib/credentials';
import { accessFor } from '@/lib/access';
import { logActivity } from '@/lib/access';

export const dynamic = 'force-dynamic';

/* Set or reset a password from the emailed one-time link (30 Nov 2026). Public: the link is the proof.
   GET ?t=  -> who it is for (first name only) and what they can use; POST {t, password} -> saves it, signs them in to
   the dashboard if they have dashboard access. */
async function lookup(t) {
  const x = await readLink(t);
  const u = x && await findByKey(x.person);
  return u ? { x, u, e: await effective(u) } : null;
}

export async function GET(request) {
  const hit = await lookup(request.nextUrl.searchParams.get('t'));
  if (!hit) return NextResponse.json({ ok: false, error: 'This link has expired or was already used. Ask for a new one.' }, { status: 404 });
  return NextResponse.json({ ok: true, name: String(hit.u.name || '').split(/\s+/)[0], email: hit.u.email, kind: hit.x.kind, dashboard: hit.e.dashboard, connector: hit.e.connector, rep: hit.u.rep });
}

export async function POST(request) {
  let b = {};
  try { b = await request.json(); } catch { /* bad body */ }
  const hit = await lookup(b.t);
  if (!hit) { await new Promise((r) => setTimeout(r, 800)); return NextResponse.json({ error: 'This link has expired or was already used. Ask for a new one.' }, { status: 404 }); }
  const bad = passwordRule(String(b.password || ''));
  if (bad) return NextResponse.json({ error: bad }, { status: 400 });
  if (!(await useLink(b.t))) return NextResponse.json({ error: 'This link has expired or was already used. Ask for a new one.' }, { status: 404 });
  await setPassword(hit.u.key, String(b.password));
  await endSessions(hit.u.key);   // any older sign-in ends
  await logActivity({ kind: 'password-set', person: hit.u.key, how: hit.x.kind });

  const { base: group, dashboard, connector } = hit.e;
  const res = NextResponse.json({ ok: true, dashboard: Boolean(dashboard && group), connector, rep: hit.u.rep, home: dashboard && group ? homeFor(group) : null });
  if (dashboard && group) {
    await logActivity({ kind: 'signin', person: hit.u.key, role: group });
    res.cookies.set('worthy_auth', await signSession(group, hit.u.key, (await accessFor(hit.u.key, { fresh: true })).sv || 0), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
  }
  return res;
}
