import { NextResponse } from 'next/server';
import { tradeTracker } from '@/lib/tradeTracker';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/* Trade sign-up form tracker for the Command Center (lib/tradeTracker.js). One shared read every 30 minutes. */
export async function GET(request) {
  const fresh = new URL(request.url).searchParams.get('fresh') === '1';
  try { return NextResponse.json(await tradeTracker({ fresh })); }
  catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 502 }); }
}
