/**
 * Sign in to the My Sales chat page with their email and password. A correct code
 * sets a 12 hour cookie naming that one rep. Wrong codes wait 1.5 seconds.
 */
import { NextResponse } from 'next/server';
import { repForCode, loadTeams, principalByKey, currentVer } from '@/lib/repAccess';
import { findByEmail } from '@/lib/directory';
import { credentialOf, passwordOk, setPassword } from '@/lib/credentials';
import { issueSession } from '@/lib/repOauth';
import { REP_COOKIE, cookieOptions } from '@/lib/repSession';
import { logSignin, signinBlocked, noteSigninFail } from '@/lib/repStore';
import { clientInfo } from '@/lib/repClient';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  let code = '', email = '';
  try { const b = await request.json(); code = String(b?.code || ''); email = String(b?.email || ''); } catch { /* handled below */ }
  await loadTeams();
  let hit = null;
  try { hit = repForCode(code, email); } catch { hit = null; }
  // Or their own password (set from the Users page invite, or their access code kept as it), 30 Nov 2026
  if (!hit) {
    const u = await findByEmail(email);
    if (u?.rep && currentVer(u.key) > 0 && (await credentialOf(u.key)) && (await passwordOk(u.key, null, code))) hit = { rep: principalByKey(u.key), ver: currentVer(u.key) };
  }
  if (hit && !(await credentialOf(hit.rep.key))) await setPassword(hit.rep.key, code, 'kept');
  const ua = request.headers.get('user-agent') || '';
  if (await signinBlocked(email)) {
    await new Promise((r) => setTimeout(r, 1500));
    await logSignin({ t: new Date().toISOString(), rep: null, email, how: 'page', ok: false, ...clientInfo(request), ua: `${ua} [blocked: too many tries]` }).catch(() => {});
    return NextResponse.json({ error: 'Too many tries. Please wait 15 minutes and try again, or ask Pratham.' }, { status: 429, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!hit) {
    await noteSigninFail(email);
    await new Promise((r) => setTimeout(r, 1500));
    console.log(JSON.stringify({ evt: 'rep_chat_signin', ok: false }));
    await logSignin({ t: new Date().toISOString(), rep: null, email, how: 'page', ok: false, ...clientInfo(request) }).catch(() => {});
    return NextResponse.json({ error: 'That email or password is not recognised. Check them and try again.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  // The Marketing login is for the Claude connector only: the chat page is built and budgeted for team leads.
  if (hit.rep.app === false) {
    return NextResponse.json({ error: 'The My Sales app is switched off for you. Ask management if you should have it.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  if (hit.rep.role === 'marketing') {
    await logSignin({ t: new Date().toISOString(), rep: hit.rep.key, email, how: 'page', ok: false, ...clientInfo(request), ua: `${ua} [marketing: connector only]` }).catch(() => {});
    return NextResponse.json({ error: 'This login is for the Claude connector, not this page. Add the Worthy connector in Claude and sign in there.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  let token;
  try { token = issueSession({ sub: hit.rep.key, ver: hit.ver }); } catch {
    return NextResponse.json({ error: 'This page is not switched on yet.' }, { status: 503 });
  }
  console.log(JSON.stringify({ evt: 'rep_chat_signin', ok: true, rep: hit.rep.key }));
  await logSignin({ t: new Date().toISOString(), rep: hit.rep.key, email, how: 'page', ok: true, ...clientInfo(request) }).catch(() => {});
  const res = NextResponse.json({ ok: true, name: hit.rep.label, system: hit.rep.system }, { headers: { 'Cache-Control': 'no-store' } });
  res.cookies.set(REP_COOKIE, token, cookieOptions(12 * 60 * 60));
  return res;
}
