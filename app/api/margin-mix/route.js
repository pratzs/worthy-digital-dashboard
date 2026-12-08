import { NextResponse } from 'next/server';
import { marginMix } from '@/lib/marginMix';
import { southMix } from '@/lib/southMix';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;   // a month nobody has read yet takes 20-40 s; the year so far reads its months one at a time

/* Management only: this path is not in any other department's list (lib/auth.js), so middleware turns them away. */
export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const period = q.get('period') || '';
  try {
    if (q.get('company') === 'south') {
      const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
      let from, to, m;
      if ((m = /^(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(period))) { from = m[1]; to = m[2]; }
      else if (/^\d{4}-\d{2}$/.test(period)) { from = `${period}-01`; to = monthEnd(period); }
      else if ((m = /^fy:(\d{4})$/.exec(period))) { from = `${m[1]}-04-01`; to = `${Number(m[1]) + 1}-03-31`; }
      else return NextResponse.json({ error: 'period must be YYYY-MM or fy:YYYY' }, { status: 400 });
      if (from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > 800) return NextResponse.json({ error: 'period must be YYYY-MM or fy:YYYY (start first, at most about 2 years)' }, { status: 400 });
      return NextResponse.json(await southMix(from, to));
    }
    return NextResponse.json(await marginMix(period, q.get('company') || 4));
  } catch (e) {
    return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: /period must/.test(String(e.message)) ? 400 : 502 });
  }
}
