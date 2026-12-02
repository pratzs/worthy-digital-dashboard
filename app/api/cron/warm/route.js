import { NextResponse } from 'next/server';
import { nzFinancialYear } from '@/lib/ostendo';
import { readFY, slotOf } from '@/lib/odooFyCache';
import { readDebtors } from '@/lib/odooDebtorsCache';
import { readSouth } from '@/lib/ostendoCache';
import { marginMix, fyMonths } from '@/lib/marginMix';
import { emailActions } from '@/lib/brevo';
import { keepApplications, tradeTracker } from '@/lib/tradeTracker';
import { wpSales } from '@/lib/salesBasis';
import { syncSocialDaily } from '@/lib/socialApis';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/* Keeps the shared figures filled so nobody waits for Odoo. The Dutch Rusk Catalog Manager server on Render
   (app/lib/dashboard-warm.server.js) calls this every five minutes; a GitHub job is an hourly backup (Vercel cron is not available on this
   plan). It fills this five-minute slot and the NEXT one, for the figures the
   dashboard opens with: North and Oceania, this financial year and last.
   One at a time, so the warm-up never piles onto Odoo.

   It needs no secret because it can do no harm and reveals nothing: it returns only
   a status, and a slot that is already filled is answered from the cache, so calling
   it often costs Odoo nothing. At most one live read per slot per figure, ever. */
/* A cold start (nothing stored yet) can take several minutes of Odoo reads, longer than
   one request is allowed to run. So the warm-up works to a time budget: it stops STARTING
   new reads once the budget is used and answers normally, and whatever is left is picked up
   by the next call five minutes later. A read already running finishes well inside the limit. */
const BUDGET_MS = 150 * 1000;

export async function GET() {
  const began = Date.now();
  const fy = nzFinancialYear();
  const now = slotOf();
  const out = [];
  // Debtors first: quick, and the screen is opened often.
  for (const slot of [now, now + 1]) {
    for (const cid of [4, 1, 'south']) {
      const t0 = Date.now();
      try { await readDebtors(cid, { slot }); out.push({ slot: slot - now, debtors: cid, ms: Date.now() - t0 }); }
      catch (e) { out.push({ slot: slot - now, debtors: cid, ms: Date.now() - t0, error: String(e.message).slice(0, 80) }); }
    }
  }
  for (const slot of [now, now + 1]) {
    for (const [cid, year] of [[4, fy], [1, fy], [4, fy - 1]]) {
      if (Date.now() - began > BUDGET_MS) { out.push({ slot: slot - now, cid, year, skipped: 'time budget used, next call continues' }); continue; }
      const t = Date.now();
      try {
        const { payload } = await readFY(cid, year, { slot });
        out.push({ slot: slot - now, cid, year, ms: Date.now() - t, complete: !payload?.problems?.length });
      } catch (e) {
        out.push({ slot: slot - now, cid, year, ms: Date.now() - t, error: String(e.message).slice(0, 80) });
      }
    }
  }
  // Worthy Products South (Ostendo): quick reads, so after North's.
  for (const slot of [now, now + 1]) {
    for (const [name, qs] of [['fy', `?fy=${fy}`], ['advanced', `?fy=${fy}`], ['fy', `?fy=${fy - 1}`]]) {
      if (Date.now() - began > BUDGET_MS) { out.push({ slot: slot - now, south: name, skipped: 'time budget used, next call continues' }); continue; }
      const t = Date.now();
      try { await readSouth(name, qs, { slot }); out.push({ slot: slot - now, south: name + qs, ms: Date.now() - t }); }
      catch (e) { out.push({ slot: slot - now, south: name + qs, ms: Date.now() - t, error: String(e.message).slice(0, 80) }); }
    }
  }
  // What sets the margin (North): each month of the year, one at a time, newest first. This month is kept fresh (15 minutes),
  // a closed month is saved for 7 days, so a call usually costs Odoo one month's read or nothing.
  for (const cid of [4, 1]) {
    for (const ym of fyMonths(fy).reverse()) {
      if (Date.now() - began > BUDGET_MS) { out.push({ marginMix: `${cid}:${ym}`, skipped: 'time budget used, next call continues' }); continue; }
      const t = Date.now();
      try { await marginMix(ym, cid); out.push({ marginMix: `${cid}:${ym}`, ms: Date.now() - t }); }
      catch (e) { out.push({ marginMix: `${cid}:${ym}`, ms: Date.now() - t, error: String(e.message).slice(0, 80) }); }
    }
  }
  // Brevo action items twice a day too, so Isabel's tasks are raised and closed even when nobody opens the Email tab
  try { const a = await emailActions({ fresh: true }); out.push({ brevoActions: a.items.length }); }
  catch (e) { out.push({ brevoActions: 'error', error: String(e.message).slice(0, 80) }); }
  // Trade form applications from Brevo, kept once an hour (no Odoo read)
  try { out.push({ tradeApplications: await keepApplications() }); }
  catch (e) { out.push({ tradeApplications: 'error', error: String(e.message).slice(0, 80) }); }
  // Worthy Products sales this financial year, the chat's and connector's most asked figure: each month is kept (closed 6 hours,
  // current 10 minutes, lib/salesBasis.js), so this reads Odoo only when a month's copy has run out
  if (Date.now() - began < BUDGET_MS) { const t = Date.now(); try { await wpSales(`${fy}-04-01`, new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date())); out.push({ wpSales: 'ok', ms: Date.now() - t }); } catch (e) { out.push({ wpSales: 'error', error: String(e.message).slice(0, 80) }); } }
  // Meeting actions followed in Asana once a day: done, reopened, new due date or owner, logged (lib/meeting.js)
  try { const { syncMeetingActions } = await import('@/lib/meeting'); out.push({ meetingActions: await syncMeetingActions() }); }
  catch (e) { out.push({ meetingActions: 'error', error: String(e.message).slice(0, 80) }); }
  // LinkedIn and TikTok, once a day when connected (lib/socialApis.js)
  try { out.push({ social: await syncSocialDaily() }); } catch (e) { out.push({ social: 'error', error: String(e.message).slice(0, 80) }); }
  // Trade sign-ups' daily read of Odoo and Ostendo: the first warm-up of the NZ day does it, every other call is answered from the copy
  if (Date.now() - began < BUDGET_MS) { try { const t = await tradeTracker(); out.push({ tradeSignups: t.generatedAt }); } catch (e) { out.push({ tradeSignups: 'error', error: String(e.message).slice(0, 80) }); } }
  return NextResponse.json({
    ok: out.every((o) => !o.error), done: out.filter((o) => o.ms != null && !o.error).length,
    skipped: out.filter((o) => o.skipped).length, ms: Date.now() - began, out,
  });
}
