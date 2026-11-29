import { NextResponse } from 'next/server';
import { findByEmail, effective } from '@/lib/directory';
import { issueLink, sendInviteEmail, underLimit } from '@/lib/credentials';
import { logActivity, accessFor, setAccess } from '@/lib/access';

export const dynamic = 'force-dynamic';

/* Forgot password (30 Nov 2026). Always the same answer, so it never tells anyone whether an email is ours. A reset link
   is emailed only to someone on the list with dashboard or connector access, at most 3 an hour per email. */
const SAME = { ok: true, message: 'If that email has access, a link to set a new password is on its way. It expires in 24 hours.' };

export async function POST(request) {
  let b = {};
  try { b = await request.json(); } catch { /* bad body */ }
  const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
  await new Promise((r) => setTimeout(r, 600));
  if (!email || !(await underLimit(`forgot:${email}`, 3, 3600))) return NextResponse.json(SAME);
  const u = await findByEmail(email);
  if (!u?.email) return NextResponse.json(SAME);
  const e = await effective(u);
  if (!e.dashboard && !e.connector) return NextResponse.json(SAME);
  try {
    const setLink = await issueLink(u.key, 'reset');
    await sendInviteEmail({ to: u.email, name: u.name, kind: 'reset', setLink });
    const a = await accessFor(u.key, { fresh: true });
    await setAccess(u.key, { ...a, invitedAt: new Date().toISOString(), invites: (a.invites || 0) + 1 });
    await logActivity({ kind: 'reset-sent', person: u.key, how: 'forgot' });
  } catch (err) {
    await logActivity({ kind: 'email-failed', person: u.key, error: String(err.message || err).slice(0, 120) });
  }
  return NextResponse.json(SAME);
}
