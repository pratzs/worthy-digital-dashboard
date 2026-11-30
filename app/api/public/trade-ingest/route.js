import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { ingestApplication } from '@/lib/tradeTracker';

export const dynamic = 'force-dynamic';

/* The trade form (Dutch Rusk app, app/routes/api.trade-application.jsx) tells us about each application as it sends it.
   Server to server only: it must carry the shared reports key (DUTCHRUSK_REPORTS_KEY). No bank details, no IP address. */
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
export async function POST(request) {
  const key = process.env.DUTCHRUSK_REPORTS_KEY || '';
  if (!key || !same(request.headers.get('x-reports-key') || '', key)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  let body = null;
  try { body = JSON.parse((await request.text()).slice(0, 20000)); } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }); }
  try { return NextResponse.json({ ok: true, ...(await ingestApplication(body)) }); }
  catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 120) }, { status: 400 }); }
}
