import { NextResponse } from 'next/server';
import { startSignIn } from '@/lib/socialApis';
import { socialPage } from '@/lib/socialPage';

export const dynamic = 'force-dynamic';

/* The one-time link management sends to a LinkedIn page admin or the TikTok account owner (lib/socialApis.js). */
export async function GET(request) {
  const t = new URL(request.url).searchParams.get('t') || '';
  try { return NextResponse.redirect(await startSignIn(t)); }
  catch (e) { return socialPage('Link not valid', String(e.message || e), false); }
}
