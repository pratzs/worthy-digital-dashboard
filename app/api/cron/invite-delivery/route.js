import { NextResponse } from 'next/server';
import { brevoRead } from '@/lib/brevo';

export const dynamic = 'force-dynamic';

/* What happened to the dashboard's invite and password emails in the last 7 days (30 Nov 2026), for checking delivery
   without signing in: only the step, the time and Brevo's reason, with every email address already removed by the
   Dutch Rusk app's read route. No names, no addresses, no message content. */
export async function GET(request) {
  const all = new URL(request.url).searchParams.get('all') === '1';   // every transactional email of the last day, not only invites
  const brand = new URL(request.url).searchParams.get('brand') === 'dutchrusk' ? 'dutchrusk' : 'worthy';
  const r = await brevoRead(brand, all ? '/smtp/statistics/events?limit=60&days=1&sort=desc' : '/smtp/statistics/events?limit=60&days=7&tags=worthy-dashboard-invite&sort=desc').catch((e) => ({ error: String(e.message || e) }));
  if (r?.error) return NextResponse.json({ ok: false, error: String(r.error).slice(0, 200) }, { status: 502 });
  return NextResponse.json({ ok: true, events: (r.events || []).map((e) => ({ event: e.event, date: e.date, id: String(e.messageId || '').slice(1, 9), reason: e.reason || undefined })) });
}
