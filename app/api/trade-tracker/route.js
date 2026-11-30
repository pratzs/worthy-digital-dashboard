import { NextResponse } from 'next/server';
import { tradeTracker, linkApplication } from '@/lib/tradeTracker';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/* Trade sign-ups for the Command Center (lib/tradeTracker.js). Odoo and Ostendo are read once a day, or on Refresh
   (?fresh=1, a copy under 2 minutes old is reused); new applications show at once. POST links an application to an
   account by hand, or removes the link. */
export async function GET(request) {
  const fresh = new URL(request.url).searchParams.get('fresh') === '1';
  try { return NextResponse.json(await tradeTracker({ fresh })); }
  catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 502 }); }
}
export async function POST(request) {
  try {
    const b = await request.json();
    await linkApplication(String(b.id || ''), b.key ? String(b.key) : null);
    return NextResponse.json(await tradeTracker({ fresh: true }));
  } catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 400 }); }
}
