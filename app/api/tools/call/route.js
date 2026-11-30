/**
 * Executes one data tool for the in-dashboard BYOK chat. The browser (using
 * the person's own Claude/ChatGPT key) decides WHICH tool to call and with
 * what arguments; this endpoint just runs it against the live Odoo/Ostendo
 * connection, which is the one part that has to stay server-side (the
 * credentials for that are never exposed to the browser). Auth is the normal
 * worthy_auth session cookie via middleware.js - nothing new here, same as
 * every other /api/ route this login can already reach.
 */
import { NextResponse } from 'next/server';
import { aiScopeFor, runInScope } from '@/lib/aiScope';
import { setOidcToken } from '@/lib/ga4';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  setOidcToken(request.headers.get('x-vercel-oidc-token'));   // keyless Google Analytics sign-in (lib/ga4.js): worthy.nz read as not connected without it
  const { name, arguments: args } = body || {};
  if (!name) return NextResponse.json({ error: 'No tool name provided' }, { status: 400 });

  // Only what this person's AI may use (lib/aiScope.js); direct Odoo/Ostendo queries only with that switch on (30 Nov 2026)
  const scope = await aiScopeFor(request.headers.get('x-worthy-person') || '').catch(() => null);
  if (!scope?.chat) return NextResponse.json({ error: 'Ask a question is not switched on for you.' }, { status: 403 });
  try {
    const result = await runInScope(scope, String(name), args || {});
    return NextResponse.json({ result });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}
