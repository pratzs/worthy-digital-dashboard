import { NextResponse } from 'next/server';
import { verifySession, groupDef, signSession } from '@/lib/auth';
import { findByKey, findByEmail, effective, addedUsers, saveAddedUsers } from '@/lib/directory';
import { credentialOf, passwordOk, setPassword, passwordRule, issueLink, sendInviteEmail, underLimit, endSessions } from '@/lib/credentials';
import { accessFor, setAccess, logActivity } from '@/lib/access';

export const dynamic = 'force-dynamic';

/* Settings (30 Nov 2026): anyone signed in to the dashboard, about themselves only.
   GET -> their details; POST { action: 'details', name, email } | { action: 'password', current, next } | { action: 'reset-link' } */
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i;
const bad = (error, status = 400) => NextResponse.json({ error }, { status });

async function me(request) {
  const s = await verifySession(request.cookies.get('worthy_auth')?.value);
  const u = s && await findByKey(s.person);
  return u ? { s, u } : null;
}

export async function GET(request) {
  const m = await me(request);
  if (!m) return bad('Unauthorized', 401);
  const e = await effective(m.u);
  const g = await groupDef(e.group);
  const cred = await credentialOf(m.u.key);
  return NextResponse.json({ ok: true, name: m.u.name, email: m.u.email, group: g?.label || null, dashboard: e.dashboard, connector: e.connector,
    rep: m.u.rep, passwordSet: cred?.set || null, passwordHow: cred?.how || null, mustSetOwn: e.group === 'admin' && (!cred || cred.how === 'kept') });
}

export async function POST(request) {
  const m = await me(request);
  if (!m) return bad('Unauthorized', 401);
  let b = {};
  try { b = await request.json(); } catch { /* bad body */ }
  const { u } = m;

  if (b.action === 'details') {
    const name = String(b.name ?? u.name).trim().slice(0, 60);
    const email = String(b.email ?? u.email).trim().toLowerCase();
    if (!name) return bad('Enter your name');
    if (!EMAIL.test(email)) return bad('Enter a valid email');
    const other = await findByEmail(email);
    if (other && other.key !== u.key) return bad('Someone else already uses that email');
    if (email !== String(u.email || '').toLowerCase() && !(await passwordOk(u.key, (await effective(u)).base, b.current))) return bad('Enter your current password to change your email');
    const a = await accessFor(u.key, { fresh: true });
    await setAccess(u.key, { ...a, name, email });
    if (u.source === 'added') await saveAddedUsers((await addedUsers()).map((x) => (x.key === u.key ? { ...x, name, email } : x)));
    await logActivity({ kind: 'own-details', person: u.key, emailChanged: email !== u.email });
    return NextResponse.json({ ok: true });
  }

  if (b.action === 'password') {
    if (!(await underLimit(`pwchange:${u.key}`, 6, 3600))) return bad('Too many tries. Please wait an hour.', 429);
    const e = await effective(u);
    const cred = await credentialOf(u.key);
    const mustSetOwn = e.group === 'admin' && (!cred || cred.how === 'kept');   // the shared password no longer signs an Administrator in
    if (!mustSetOwn && !(await passwordOk(u.key, e.base, b.current))) { await new Promise((r) => setTimeout(r, 1000)); return bad('Your current password is not right'); }
    const rule = passwordRule(String(b.next || ''));
    if (rule) return bad(rule);
    if (String(b.next) === String(b.current)) return bad('Choose a password different from the current one');
    await setPassword(u.key, String(b.next));
    await endSessions(u.key);   // other devices sign in again; this one gets a fresh cookie below
    await logActivity({ kind: 'password-set', person: u.key, how: 'settings' });
    const res = NextResponse.json({ ok: true });
    res.cookies.set('worthy_auth', await signSession(m.s.role, u.key, (await accessFor(u.key, { fresh: true })).sv || 0), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30 });
    return res;
  }

  if (b.action === 'reset-link') {
    if (!u.email) return bad('No email on file');
    if (!(await underLimit(`selfreset:${u.key}`, 3, 3600))) return bad('A link was sent recently. Please check your email.', 429);
    const setLink = await issueLink(u.key, 'reset');
    try { await sendInviteEmail({ to: u.email, name: u.name, kind: 'reset', setLink }); }
    catch (err) { return bad(`The email did not send: ${String(err.message || err).slice(0, 120)}`, 502); }
    await logActivity({ kind: 'reset-sent', person: u.key, how: 'settings' });
    return NextResponse.json({ ok: true, to: u.email });
  }
  return bad('Unknown action');
}
