/**
 * Social and Web page data: website figures (lib/webStats.js), Facebook and Instagram (lib/socialMeta.js) and the
 * LinkedIn and TikTok figures typed in by hand (lib/socialManual.js). Management only: the middleware lets only the
 * management department reach this path, and the route checks the role again.
 */
import { NextResponse } from 'next/server';
import { webStats, customPeriods, periods } from '@/lib/webStats';
import { setOidcToken, ga4Properties } from '@/lib/ga4';
import { metaStats } from '@/lib/socialMeta';
import { readManual, readProfiles, MANUAL_ACCOUNTS, MANUAL_FIELDS } from '@/lib/socialManual';
import { periods } from '@/lib/webStats';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/* TikTok for the dates on the page (2 Dec 2026): the videos posted in those dates, and their views and engagements so far,
   against the same number of days just before; followers as of the latest read. */
const nzDay = (sec) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date(sec * 1000));
function ranged(profiles, p) {
  const out = {};
  for (const [id, pr] of Object.entries(profiles || {})) {
    if (!Array.isArray(pr.videos)) continue;
    const sum = (a, b) => { const vs = pr.videos.filter((v) => { const d = nzDay(v.t); return d >= a && d <= b; }); return { posts: vs.length, views: vs.reduce((t, v) => t + v.v, 0), engagements: vs.reduce((t, v) => t + v.l + v.c + v.s, 0) }; };
    const cur = sum(p.start, p.end), prev = sum(p.prevStart, p.prevEnd);
    out[id] = { from: p.start, to: p.end, totals: { views: [cur.views, prev.views], engagements: [cur.engagements, prev.engagements], posts: [cur.posts, prev.posts] }, followers: pr.followers ?? null };
  }
  return out;
}
const slim = (profiles) => Object.fromEntries(Object.entries(profiles || {}).map(([id, { videos, ...rest }]) => [id, rest]));

export async function GET(request) {
  if (!request.headers.get('x-worthy-role')   /* who may open the Command Center is decided in middleware.js by their menus (a Marketing group built on Purchasing too, 1 Dec 2026); a Management-only check here sent Anu back to the sign-in page */) return NextResponse.json({ error: 'Not available to your department' }, { status: 403 });
  setOidcToken(request.headers.get('x-vercel-oidc-token'));
  const q = new URL(request.url).searchParams;
  // Setup check: which GA4 properties the reader can see, and whether the Google sign-in works at all.
  if (q.get('props') === '1') {
    try { return NextResponse.json({ ok: true, properties: await ga4Properties() }); }
    catch (e) { return NextResponse.json({ ok: false, error: String(e.message || e) }); }
  }
  const fresh = q.get('fresh') === '1';
  /* The Command Center asks for its own dates (from, to). The usual last 30 days goes through the shared cache; any
     other period is worked out for those dates and compared with the same number of days just before. */
  let period = null;
  if (q.get('from') && q.get('to')) {
    try { period = customPeriods({ from: q.get('from'), to: q.get('to') }); }
    catch (e) { return NextResponse.json({ error: e.message }, { status: 400 }); }
    const usual = periods();
    if (period.start === usual.start && period.end === usual.end) period = null;
  }
  const [web, meta, manual, profiles] = await Promise.all([
    webStats({ fresh, period }), metaStats({ fresh, period }), readManual(), readProfiles(),
  ]);
  return NextResponse.json({ web, meta, manual: { accounts: MANUAL_ACCOUNTS, fields: MANUAL_FIELDS, values: manual, profiles: slim(profiles), ranged: ranged(profiles, period || periods()) } });
}
