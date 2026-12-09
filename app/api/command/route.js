/**
 * Worthy Command Center data (lib/command.js). Management only: the middleware lets only the management department
 * reach this path, and the route checks the role again.
 *   GET            everything the page shows (?fresh=1 skips the 15 to 60 minute caches)
 *   GET ?enquiries=1&start=&end=     worthy.nz form entries: who, what, and who the form emailed (needs WORTHY_FORMS_KEY)
 *   GET ?shopping=1&start=&end=&gscStart=&gscEnd=   Google Shopping visits, product results, Shopify sales channels
 *   GET ?ai=1&start=&end=            visits from AI assistants (GA4) and the latest AI answer checks
 *   POST { action: 'ai-check', force } ask the AI questions again (skipped if the last run is under 20 hours old, unless force)
 *   GET ?search=1&start=&end=        Search Console for any period (date picker)
 *   GET ?events=worthy&start=&end=   each key event (enquiry) on that site: time, event, page, source, town, device
 *   GET ?live=1    visitors right now, the Asana meeting tasks and the ClickUp cards, for the page's 30-second refresh
 *   GET ?spend=1&start=&end=          Google Ads (via GA4 advertiserAdCost) and Meta ads spend by month (lib/adSpend.js)
 *   GET ?meeting-sync=1              follow the meeting actions in Asana now and log changes (daily on its own)
 *   GET ?meeting=1                   meeting notes, discussion points, actions and the Asana members (lib/meeting.js)
 *   GET ?asana-activity=<ISO time>  every Asana comment and change in the Ecom x Marketing project since then (lib/asana.js)
 *   POST           { action: 'meeting-notes' | 'meeting-read' | 'meeting-edit' | 'meeting-send' | 'meeting-point', ... }
 *   POST           { action: 'save' | 'delete', item }  change the typed-in board
 *   POST           { action: 'external', source: 'asana' | 'clickup', id, op, value, title }  change the task in Asana or ClickUp
 */
import { NextResponse } from 'next/server';
import { setOidcToken } from '@/lib/ga4';
import { commandData, liveVisitors, writeBoard, readLog, logEvent, keyEventDetail, searchForRange, todaySoFar } from '@/lib/command';
import { asanaSafe, asanaWrite, asanaActivity } from '@/lib/asana';
import { clickupSafe, clickupWrite } from '@/lib/clickup';
import { aiReferrals, latestChecks, runChecks, readGoogleAi, saveGoogleAi } from '@/lib/aiVisibility';
import { shoppingData } from '@/lib/shopping';
import { worthyEnquiries } from '@/lib/worthyForms';
import { meetingState, saveNotes, saveLive, readNotes, editAction, sendActions, setPoint } from '@/lib/meeting';
import { adSpend } from '@/lib/adSpend';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const denied = () => NextResponse.json({ error: 'Not available to your department' }, { status: 403 });

export async function GET(request) {
  if (!request.headers.get('x-worthy-role')   /* who may open the Command Center is decided in middleware.js by their menus (a Marketing group built on Purchasing too, 1 Dec 2026); a Management-only check here sent Anu back to the sign-in page */) return denied();
  setOidcToken(request.headers.get('x-vercel-oidc-token'));
  const q = new URL(request.url).searchParams;
  if (q.get('enquiries') === '1') {
    const ok = (d) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d || '');
    if (!ok(q.get('start')) || !ok(q.get('end'))) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    try { return NextResponse.json(await worthyEnquiries(q.get('start'), q.get('end'))); }
    catch (e) { return NextResponse.json({ status: 'error', error: String(e.message || e).slice(0, 200) }); }
  }
  if (q.get('shopping') === '1') {
    const ok = (d) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d || '');
    const [a, b, c, d] = ['start', 'end', 'gscStart', 'gscEnd'].map((k) => q.get(k));
    if (![a, b, c, d].every(ok)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    return NextResponse.json(await shoppingData(a, b, c, d));
  }
  if (q.get('ai') === '1') {
    const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
    if (!ok(q.get('start')) || !ok(q.get('end'))) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    const [referrals, checks, googleAi] = await Promise.all([aiReferrals(q.get('start'), q.get('end')), latestChecks(), readGoogleAi()]);
    return NextResponse.json({ referrals, ...checks, googleAi });
  }
  if (q.get('search') === '1') {
    const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
    if (!ok(q.get('start')) || !ok(q.get('end'))) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    return NextResponse.json({ search: await searchForRange(q.get('start'), q.get('end')) });
  }
  if (q.get('events')) {
    const site = q.get('events');
    const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
    if (!['worthy', 'dutchrusk', 'worthyproducts'].includes(site) || !ok(q.get('start')) || !ok(q.get('end'))) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    try { return NextResponse.json(await keyEventDetail(site, q.get('start'), q.get('end'))); }
    catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 502 }); }
  }
  if (q.get('spend') === '1') {
    try { return NextResponse.json(await adSpend(q.get('start'), q.get('end'), { fresh: q.get('fresh') === '1' })); }
    catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 400 }); }
  }
  // Asana comments and changes since a moment, e.g. the last meeting (the Thursday notes draft reads this)
  if (q.get('asana-activity')) {
    try { return NextResponse.json(await asanaActivity(q.get('asana-activity'))); }
    catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 400 }); }
  }
  // Follow the meeting actions in Asana now (the warm-up job does this once a day)
  if (q.get('meeting-sync') === '1') {
    try { const { syncMeetingActions } = await import('@/lib/meeting'); return NextResponse.json(await syncMeetingActions({ force: true })); }
    catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 502 }); }
  }
  if (q.get('meeting') === '1') {
    try { return NextResponse.json(await meetingState()); }
    catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 502 }); }
  }
  if (q.get('live') === '1') {
    const fresh = q.get('fresh') === '1';
    const [live, log, asana, clickup, todayNow] = await Promise.all([liveVisitors(), readLog(), asanaSafe({ fresh }), clickupSafe({ fresh }), todaySoFar({ fresh })]);
    return NextResponse.json({ live, log, asana, clickup, todayNow, at: new Date().toISOString() });
  }
  return NextResponse.json({ ...(await commandData({ fresh: q.get('fresh') === '1' })), person: request.headers.get('x-worthy-person') || '' });
}

export async function POST(request) {
  if (!request.headers.get('x-worthy-role')   /* who may open the Command Center is decided in middleware.js by their menus (a Marketing group built on Purchasing too, 1 Dec 2026); a Management-only check here sent Anu back to the sign-in page */) return denied();
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Bad request' }, { status: 400 }); }
  const person = request.headers.get('x-worthy-person') || 'management';
  // Google's AI Overviews / AI Mode figures, read from Search Console's Generative AI report (it has no API yet)
  if (body.action === 'google-ai') {
    try { await saveGoogleAi(body.site, body.data); await logEvent({ what: 'Google AI figures saved', kind: 'search', title: `Google AI figures, ${({ worthy: 'worthy.nz', worthyproducts: 'worthyproducts.nz', dutchrusk: 'dutchrusk.co.nz' })[body.site] || body.site}`, person }); return NextResponse.json({ ok: true, googleAi: await readGoogleAi() }); }
    catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 400 }); }
  }
  // Ask the AI questions again (the page does this when the last run is over a day old, or on Check now)
  if (body.action === 'ai-check') {
    try {
      const { latest } = await latestChecks();
      if (!body.force && latest?.at && Date.now() - Date.parse(latest.at) < 20 * 3600000) return NextResponse.json({ ...(await latestChecks()), skipped: true });
      await runChecks();
      await logEvent({ what: 'AI answers checked', kind: 'search', title: 'AI search check', person });
      return NextResponse.json(await latestChecks());
    } catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 502 }); }
  }
  // Meeting notes: save as people type, read them into points and actions, send actions to Asana
  if (String(body.action || '').startsWith('meeting-')) {
    try {
      if (body.action === 'meeting-notes') { await saveNotes(body.date, body.notes, person); return NextResponse.json({ ok: true, savedAt: new Date().toISOString() }); }
      if (body.action === 'meeting-live') { await saveLive(body.date, body.text, person); return NextResponse.json({ ok: true, savedAt: new Date().toISOString() }); }
      if (body.action === 'meeting-read' && typeof body.trialText === 'string') {
        return NextResponse.json(await readNotes(body.date, person, { trialText: body.trialText }));
      }
      if (body.action === 'meeting-read') {
        const st0 = await readNotes(body.date, person);
        const rr = st0.meetings?.[body.date]?.readReport || {};
        const mn = st0.meetings?.[body.date]?.minutes || {};
        await logEvent({ what: `meeting written up: ${mn.discussed?.length ?? 0} topics, ${mn.decided?.length ?? 0} decisions, ${rr.actions ?? 0} actions, ${rr.points ?? 0} to carry forward${rr.unused?.length ? `, ${rr.unused.length} lines kept for the record` : ''}${rr.notFound?.length ? `, ${rr.notFound.length} to check against the notes` : ''}`, kind: 'meeting', title: `Meeting notes ${body.date}`, person });
      } else if (body.action === 'meeting-edit') {
        await editAction(body.id, body.patch || {});
      } else if (body.action === 'meeting-send') {
        const { created, failed } = await sendActions(Array.isArray(body.ids) ? body.ids : [], person);
        for (const a of created) await logEvent({ what: 'added', kind: 'asana', title: a.title, person, source: 'asana', id: a.asanaGid });
        const st = await meetingState();
        return NextResponse.json({ ok: true, ...st, created: created.length, failed, asana: await asanaSafe({ fresh: true }), log: await readLog() });
      } else if (body.action === 'meeting-point') {
        await setPoint(body.id, body.status, person);
      } else throw new Error('Unknown meeting action');
      return NextResponse.json({ ok: true, ...(await meetingState()), log: await readLog() });
    } catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 300) }, { status: 400 }); }
  }
  // Changes to Asana tasks and ClickUp cards, made straight in those tools and written to the activity log
  if (body.action === 'external') {
    const { source, id, op, value, title } = body;
    try {
      if (source === 'asana') await asanaWrite(id, op, value);
      else if (source === 'clickup') await clickupWrite(id, op, value);
      else throw new Error('Unknown source');
      const what = op === 'done' ? 'done' : op === 'reopen' ? 'reopened' : op === 'due' ? `due moved to ${value || 'none'}` : op === 'status' ? `moved to ${value}` : 'commented';
      await logEvent({ what, kind: source, title: String(title || id).slice(0, 200), person, source, id, op, value: op === 'comment' ? String(value || '').slice(0, 300) : value });
      const [asana, clickup, log] = await Promise.all([asanaSafe(), clickupSafe(), readLog()]);
      return NextResponse.json({ ok: true, asana, clickup, log });
    } catch (e) { return NextResponse.json({ error: String(e.message || e) }, { status: 400 }); }
  }
  try {
    const board = await writeBoard(body.action === 'delete' ? 'delete' : 'save', body.item || {}, person);
    return NextResponse.json({ ok: true, board, log: await readLog() });
  } catch (e) { return NextResponse.json({ error: String(e.message || e) }, { status: 400 }); }
}
