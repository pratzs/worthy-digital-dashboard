import { NextResponse } from 'next/server';
import { southRebates } from '@/lib/southRebates';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/* Management only (not in any other department's path list, lib/auth.js). company=south: Dutch Rusk from Ostendo.
   from / to are ISO dates; default is the financial year so far. */
export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const from = q.get('from') || '2026-04-01';
  const to = q.get('to') || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return NextResponse.json({ error: 'from and to must be ISO dates, start first' }, { status: 400 });
  try {
    if (q.get('company') === 'south') return NextResponse.json(await southRebates(from, to));
    return NextResponse.json({ error: 'company=south for now' }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 502 });
  }
}
