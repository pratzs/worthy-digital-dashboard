/**
 * Email marketing from Brevo, per shop (Command Center, Email tab, 27 Nov 2026).
 *
 * The Brevo keys stay on the Dutch Rusk app (BREVO_API_KEY = Dutch Rusk, BREVO_API_KEY_WORTHY = Worthy Products); this
 * reads through its read-only route /api/brevo-read (same DUTCHRUSK_REPORTS_KEY as /api/shopifyql). Figures are Brevo's own:
 *   Campaigns    every campaign sent in the period (NZ dates): sent, delivered, unique opens, unique clicks, unsubscribes,
 *                bounces, as Brevo's campaign report counts them (statistics.globalStats).
 *   Automations  each workflow, its status and trigger, and the emails its steps sent in the period, counted from Brevo's
 *                email events for each step's template: sent, delivered, unique opens and clicks (one per message), unsubscribes.
 * The period before (same length) is read the same way for the change. A shop with no Brevo key answers not_connected.
 * Cached 5 minutes; Brevo is not Odoo, so there is no shared lock. emailActions() at the end lists what needs fixing now.
 */
import { unstable_cache } from 'next/cache';
import { asanaConfigured, asanaCreateTask, asanaWrite } from '@/lib/asana';
import { kvGet, kvSet, kvRun } from '@/lib/repStore';

const URL_ = 'https://dutch-rusk-catalog-manager.onrender.com/api/brevo-read';
export const EMAIL_SHOPS = [
  { id: 'dutchrusk', brand: 'dutchrusk', name: 'dutchrusk.co.nz' },
  { id: 'worthyproducts', brand: 'worthy', name: 'worthyproducts.nz' },
];

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;
const nzDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' }) : null);
const num = (v) => Number(v) || 0;

class NotConnected extends Error {}

/* Brevo's reports refuse an end date after its own (UTC) today. NZ is 12 to 13 hours ahead, so every NZ morning "up to
   today" asked for tomorrow and every read failed (30 Nov 2026). Dates are capped at Brevo's today; a start date past it
   is capped too, so the range stays valid. */
const capDates = (path) => {
  const utcToday = new Date().toISOString().slice(0, 10);
  return path.replace(/(startDate|endDate)=(\d{4}-\d{2}-\d{2})/g, (m, k, d) => `${k}=${d > utcToday ? utcToday : d}`);
};

/** A read of Brevo's reports for one brand (also used by the Users page to see what happened to an invite). */
export async function brevoRead(brand, path) { return get(brand, path); }

async function get(brand, rawPath, tries = 2) {
  const path = capDates(rawPath);
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { 'x-reports-key': process.env.DUTCHRUSK_REPORTS_KEY || '', 'Content-Type': 'application/json' },
    body: JSON.stringify({ brand, path }),
    signal: AbortSignal.timeout(40000),
  });
  const j = await res.json().catch(() => ({}));
  if (j.error === 'not_connected') throw new NotConnected();
  if ((!res.ok || typeof j.error === 'string') && tries > 1 && res.status >= 500 && !/unrecognised IP|restricted api keys|not allowed/i.test(String(j.error || ''))) {
    await new Promise((r) => setTimeout(r, 800));
    return get(brand, path, tries - 1);
  }
  // A Brevo report's own "error" field is a count (aggregatedReport), not a failure: only a text error is one
  if (!res.ok || typeof j.error === 'string') throw new Error(`Brevo (${res.status}): ${String(j.error || '').slice(0, 160)}`);
  return j;
}

/* ── Campaigns ── */
async function allSentCampaigns(brand) {
  const out = [];
  for (let off = 0; off < 2000; off += 100) {
    const j = await get(brand, `/emailCampaigns?status=sent&limit=100&offset=${off}&sort=desc&statistics=globalStats`);
    const c = j.campaigns || [];
    out.push(...c);
    if (c.length < 100) break;
  }
  return out.map((c) => {
    const s = c.statistics?.globalStats || {};
    return {
      id: c.id, name: c.name, subject: c.subject || '', date: nzDate(c.sentDate || c.scheduledAt), from: c.sender?.name || '',
      sent: num(s.sent), delivered: num(s.delivered), opens: num(s.uniqueViews), clicks: num(s.uniqueClicks),
      unsubscribed: num(s.unsubscriptions), bounced: num(s.hardBounces) + num(s.softBounces), hardBounced: num(s.hardBounces), spam: num(s.complaints),
    };
  });
}
const tally = (rows) => rows.reduce((t, r) => {
  for (const k of ['sent', 'delivered', 'opens', 'clicks', 'unsubscribed', 'bounced', 'hardBounced']) t[k] += r[k] || 0;
  return t;
}, { count: rows.length, sent: 0, delivered: 0, opens: 0, clicks: 0, unsubscribed: 0, bounced: 0, hardBounced: 0 });

/* ── Automations ── */
const TRIGGER = {
  cart_updated: () => 'Cart left without an order',
  order_created: () => 'Order placed',
  added_to_lists: (t) => `Joined ${(t.lists || []).map((l) => l.name).join(', ') || 'a list'}`,
  contact_match_one_segment: (t) => `In segment ${t.segment?.name || ''}`.trim(),
  contact_match_custom_filter: () => 'Daily contact filter',
};
const triggerText = (wf) => (wf.triggers || []).map((t) => (TRIGGER[t.type] ? TRIGGER[t.type](t) : String(t.type || '').replace(/_/g, ' '))).join(' or ');

async function templateEvents(brand, templateId, from, to) {
  // Brevo's event log, at most 2,500 a page and 30 days a call
  /* Opens, clicks and unsubscribes count only for emails sent in the period (by message), so a click today on an email sent
     last month never lands on this period's sends (it read 1,400% clicked before, 27 Nov 2026). */
  const stats = { failed: new Set(), sent: new Set(), delivered: new Set(), opens: new Set(), clicks: new Set(), unsubscribed: new Set(), bounced: new Set(), hardBounced: new Set() };
  const byDay = {};   // emails sent per NZ day, for the chart
  for (let a = from; a <= to; a = addDays(a, 30)) {
    const b = addDays(a, 29) < to ? addDays(a, 29) : to;
    for (let off = 0; off < 50000; off += 2500) {
      const j = await get(brand, `/smtp/statistics/events?templateId=${templateId}&startDate=${a}&endDate=${b}&limit=2500&offset=${off}&sort=desc`);
      const ev = j.events || [];
      for (const e of ev) {
        if (e.event === 'requests') { if (!stats.sent.has(e.messageId)) { const dd = nzDate(e.date); if (dd) byDay[dd] = (byDay[dd] || 0) + 1; } stats.sent.add(e.messageId); }
        else if (e.event === 'delivered') stats.delivered.add(e.messageId);
        else if (e.event === 'error' || e.event === 'blocked') stats.failed.add(e.messageId || `${e.date}:${e.email || ''}`);   // Brevo refused to send it (3 Dec 2026)
        else if (e.event === 'opened' || e.event === 'loadedByProxy') stats.opens.add(e.messageId);
        else if (e.event === 'clicks') stats.clicks.add(e.messageId);
        else if (e.event === 'unsubscribed') stats.unsubscribed.add(e.messageId);
        else if (e.event === 'hardBounces' || e.event === 'softBounces' || e.event === 'bounces') { stats.bounced.add(e.messageId); if (e.event === 'hardBounces') stats.hardBounced.add(e.messageId); }
      }
      if (ev.length < 2500) break;
    }
  }
  const mine = (set) => [...set].filter((id) => stats.sent.has(id)).length;
  return { byDay, failed: stats.failed.size, sent: stats.sent.size, delivered: mine(stats.delivered), opens: mine(stats.opens), clicks: mine(stats.clicks), unsubscribed: mine(stats.unsubscribed), bounced: mine(stats.bounced), hardBounced: mine(stats.hardBounced) };
}

async function automations(brand, from, to, pFrom, pTo) {
  const list = (await get(brand, '/automation/workflows')).workflows || [];
  const out = [];
  for (const w of list) {
    const wf = await get(brand, `/automation/workflows/${w.id}`);
    const steps = (wf.steps || []).filter((s) => s.type === 'send_email' && (s.send_email?.template_id || s.message?.template_id));
    const emails = [];
    for (const s of steps) {
      const tid = s.send_email?.template_id || s.message?.template_id;
      const [now, before] = await Promise.all([templateEvents(brand, tid, from, to), templateEvents(brand, tid, pFrom, pTo)]);
      emails.push({ templateId: tid, subject: (s.message?.subject || s.message?.template_name || '').replace(/\{\{[^}]*\}\}/g, '').replace(/^[\s,]+/, '').trim(), now, before });
    }
    const sum = (k) => emails.reduce((t, e) => {
      for (const f of ['failed', 'sent', 'delivered', 'opens', 'clicks', 'unsubscribed', 'bounced', 'hardBounced']) t[f] += e[k][f] || 0;
      return t;
    }, { failed: 0, sent: 0, delivered: 0, opens: 0, clicks: 0, unsubscribed: 0, bounced: 0, hardBounced: 0 });
    const byDay = {};
    for (const e of emails) for (const [k, v] of Object.entries(e.now.byDay || {})) byDay[k] = (byDay[k] || 0) + v;
    for (const e of emails) { delete e.now.byDay; delete e.before.byDay; }
    out.push({ id: w.id, name: w.name, status: w.status, trigger: triggerText(wf), emails, now: sum('now'), before: sum('before'), byDay });
  }
  const rank = { active: 0, pause: 1, inactive: 2 };
  return out.sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || b.now.sent - a.now.sent);
}

async function shopEmail(shop, from, to) {
  const n = days(from, to), pTo = addDays(from, -1), pFrom = addDays(pTo, -(n - 1));
  try {
    const camps = await allSentCampaigns(shop.brand);
    const inP = camps.filter((c) => c.date >= from && c.date <= to).sort((a, b) => (a.date < b.date ? 1 : -1));
    const inPrev = camps.filter((c) => c.date >= pFrom && c.date <= pTo);
    // A restricted Brevo key can read campaigns but not automations: campaigns still show, automations are flagged.
    let autos = [], automationsBlocked = false;
    try { autos = await automations(shop.brand, from, to, pFrom, pTo); }
    catch (e) { if (/restricted api keys/i.test(String(e.message))) automationsBlocked = true; else throw e; }
    // Emails Brevo could not send in the period (its own report): errors, blocked, and spam complaints
    let aggError = null;
    const agg = await get(shop.brand, `/smtp/statistics/aggregatedReport?startDate=${from}&endDate=${to}`).catch((e) => { aggError = String(e.message || e).slice(0, 160); return null; });   // retried once in get()
    const failed = agg ? { errors: num(agg.error) + num(agg.blocked), spam: num(agg.spamReports) } : null;
    return {
      id: shop.id, name: shop.name, status: 'ok', failed, aggError,
      campaigns: { now: tally(inP), before: tally(inPrev), list: inP },
      automations: autos, automationsBlocked,
    };
  } catch (e) {
    if (e instanceof NotConnected) return { id: shop.id, name: shop.name, status: 'not_connected' };
    return { id: shop.id, name: shop.name, status: 'error', error: String(e.message || e).slice(0, 200) };
  }
}

async function compute(from, to) {
  const n = days(from, to), pTo = addDays(from, -1), pFrom = addDays(pTo, -(n - 1));
  const shops = await Promise.all(EMAIL_SHOPS.map((s) => shopEmail(s, from, to)));
  return { from, to, prevFrom: pFrom, prevTo: pTo, generatedAt: new Date().toISOString(), shops };
}

const cached = unstable_cache((from, to) => compute(from, to), ['brevo-email-v11'], { revalidate: 300 });   // five minutes

export async function emailStats(from, to, { fresh = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from > to) throw new Error('from and to must be dates YYYY-MM-DD');
  if (days(from, to) > 400) throw new Error('Pick a period of up to 400 days');
  return fresh ? compute(from, to) : cached(from, to);
}

/* ── Action items (27 Nov 2026): what needs fixing in email right now, worked out live on every read (5-minute copy).
   Each check looks at the current state, so an item drops off by itself once the problem is fixed: sends that fail
   (last 2 days), spam complaints (last 7 days), campaigns with high hard bounces or unsubscribes and active automations
   that sent nothing (last 30 days), and a shop Brevo will not answer for. ── */
const BOUNCE_LIMIT = 0.02, UNSUB_LIMIT = 0.01;
const n0 = (v) => Math.round(v || 0).toLocaleString('en-NZ');
async function computeActions() {
  const today = nzDate(new Date().toISOString());
  const from30 = addDays(today, -29), from7 = addDays(today, -6), from2 = addDays(today, -1);
  const stats = await emailStats(from30, today);
  const items = [];
  const push = (shop, level, key, title, detail) => items.push({ id: `${shop.id}:${key}`, shop: shop.name, level, title, detail });
  for (const shop of EMAIL_SHOPS) {
    const x = stats.shops.find((y) => y.id === shop.id);
    if (!x || x.status === 'not_connected') { push(shop, 'high', 'nokey', 'Brevo is not connected', 'Add the Brevo API key on Render'); continue; }
    if (x.status !== 'ok') {
      const ip = /unrecognised IP/i.test(x.error || '');
      push(shop, 'high', 'down', ip ? 'Brevo is blocking the dashboard server' : 'Brevo did not answer',
        ip ? 'Authorise the Render outbound IPs in Brevo, Security' : String(x.error || '').slice(0, 120));
      continue;
    }
    if (x.automationsBlocked) push(shop, 'medium', 'restricted', 'Brevo key cannot read automations', 'Use a standard API key');
    // Sends failing now, with Brevo's own reason (last 2 days); how many failed in 30 days for the size of it
    try {
      const ev = (await get(shop.brand, `/smtp/statistics/events?startDate=${from2}&endDate=${today}&limit=500&event=error`)).events || [];
      const reasons = new Map();
      for (const e of ev) {
        const r = String(e.reason || 'No reason given').replace(/\s*This error is logged once per 24 hours.*$/i, '').replace(/^Email not sent:\s*/i, '');
        reasons.set(r, (reasons.get(r) || 0) + 1);
      }
      for (const [r] of reasons) {
        const off = /sending platform is currently disabled/i.test(r);
        push(shop, 'high', `err:${r.slice(0, 40)}`, off ? 'Brevo sending is switched off: automation emails are not going out' : 'Emails are failing to send',
          `${r}${x.failed?.errors ? ` ${n0(x.failed.errors)} failed in 30 days.` : ''}`);
      }
      const sp = num((await get(shop.brand, `/smtp/statistics/aggregatedReport?startDate=${from7}&endDate=${today}`)).spamReports);
      const spC = x.campaigns.list.filter((c) => c.date >= from7).reduce((t, c) => t + (c.spam || 0), 0);
      if (sp + spC > 0) push(shop, 'medium', 'spam', `${sp + spC} spam ${sp + spC === 1 ? 'complaint' : 'complaints'} in the last 7 days`, 'Remove those people from the lists');
    } catch { /* the checks below still stand */ }
    for (const c of x.campaigns.list) {
      const hb = c.sent ? c.hardBounced / c.sent : 0;
      if (hb >= BOUNCE_LIMIT && c.hardBounced >= 3) push(shop, 'medium', `hb:${c.id}`, `${c.name}: ${(hb * 100).toFixed(1)}% hard bounced`, `${n0(c.hardBounced)} addresses do not exist; clean the list before the next send`);
      const un = c.delivered ? c.unsubscribed / c.delivered : 0;
      if (un >= UNSUB_LIMIT && c.unsubscribed >= 3) push(shop, 'medium', `un:${c.id}`, `${c.name}: ${(un * 100).toFixed(1)}% unsubscribed`, `${n0(c.unsubscribed)} people left the list`);
    }
    const sendingOff = items.some((i) => i.id === `${shop.id}:err:Your sending platform is currently disab`) || items.some((i) => i.shop === shop.name && /switched off/.test(i.title));
    for (const a of x.automations) {
      /* Isabel saw contacts reach the email in the workflow on 1 and 2 Dec while Brevo's log shows the sends refused
         ("sending platform is currently disabled"), 3 Dec 2026: say which of the two it is, with Brevo's own counts. */
      if (a.status === 'active' && a.emails.length && a.now.sent === 0) {
        if (a.now.failed > 0) push(shop, 'high', `idle:${a.id}`, `${a.name}: Brevo refused all ${n0(a.now.failed)} emails it tried to send in 30 days`, `People reach the email in the workflow, but Brevo's send log shows every send refused${sendingOff ? ' because sending is switched off on this account' : ''}. Delivered in 30 days: 0. Trigger: ${a.trigger}`);
        /* Brevo logs "sending platform is currently disabled" once a day for the whole account, not against an email,
           so with sending off the honest line is: none delivered, and why (checked against Brevo's log 3 Dec 2026). */
        else push(shop, 'high', `idle:${a.id}`, `${a.name} is on but Brevo delivered none of its emails in 30 days`, sendingOff
          ? `Sending is switched off on this Brevo account, so people can reach this email in the workflow but Brevo does not send it. Brevo's log has no delivery of it in 30 days. Trigger: ${a.trigger}`
          : `Brevo's log has no send of this email in 30 days. Trigger: ${a.trigger}`);
      }
      const hb = a.now.sent ? a.now.hardBounced / a.now.sent : 0;
      if (hb >= BOUNCE_LIMIT && a.now.hardBounced >= 3) push(shop, 'medium', `ahb:${a.id}`, `${a.name}: ${(hb * 100).toFixed(1)}% hard bounced`, `${n0(a.now.hardBounced)} addresses do not exist`);
    }
  }
  const rank = { high: 0, medium: 1 };
  const sorted = items.sort((p, q) => rank[p.level] - rank[q.level]);
  const okShops = new Set(stats.shops.filter((x) => x.status === 'ok').map((x) => x.name));
  const tasks = await syncIsabelTasks(sorted, okShops, today).catch(() => ({}));
  return { generatedAt: new Date().toISOString(), items: sorted.map((i) => ({ ...i, task: tasks[i.id] || null })) };
}

/* ── Asana tasks for Isabel (30 Nov 2026: "anything flagged for Brevo should create tasks for Isabel, she creates the
   campaigns"). One task per action item, in the Command Center's Asana project, assigned to Isabel Brooks: due in 2 days
   for "Fix now", 7 for "Check". When the item drops off (the problem is fixed), its task gets a comment and is closed.
   A task is only closed when that shop's Brevo read worked, so a failed read never closes anything. Problems with the
   dashboard's own link to Brevo (no key, blocked server, restricted key, no answer) are not hers and get no task.
   The item to task map is kept in the shared store; a short lock stops two reads creating the same task twice. ── */
const ISABEL = process.env.BREVO_TASK_ASSIGNEE || '1216556285791658';   // Isabel Brooks, Asana
const TASK_MAP = 'brevo-asana-tasks-v1';
const NOT_HERS = /:(nokey|down|restricted)$/;
async function syncIsabelTasks(items, okShops, today) {
  if (!asanaConfigured()) return {};
  const lock = await kvRun(['SET', 'brevo-asana-lock', '1', 'NX', 'EX', '120']).catch(() => null);
  let map = {};
  try { map = JSON.parse((await kvGet(TASK_MAP)) || '{}') || {}; } catch { map = {}; }
  if (lock !== 'OK') return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, { url: v.url }]));
  try {
    const live = items.filter((i) => !NOT_HERS.test(i.id));
    for (const i of live) {
      if (map[i.id]) continue;
      const due = addDays(today, i.level === 'high' ? 2 : 7);
      const t = await asanaCreateTask({
        name: `Brevo, ${i.shop}: ${i.title}`, assignee: ISABEL, due,
        notes: `${i.detail}\n\nRaised by the Worthy dashboard (Command Center, Email tab). This task closes itself once Brevo shows it fixed.`,
      });
      map[i.id] = { gid: t.gid, url: t.url, shop: i.shop, created: today };
    }
    const liveIds = new Set(live.map((i) => i.id));
    for (const [id, t] of Object.entries(map)) {
      if (liveIds.has(id) || !okShops.has(t.shop)) continue;
      await asanaWrite(t.gid, 'comment', 'The dashboard no longer flags this in Brevo (fixed, or now older than the 30 days it checks), so this task is closed.').catch(() => {});
      await asanaWrite(t.gid, 'done').catch(() => {});
      delete map[id];
    }
    await kvSet(TASK_MAP, JSON.stringify(map));
  } finally {
    await kvRun(['DEL', 'brevo-asana-lock']).catch(() => {});
  }
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, { url: v.url }]));
}
const cachedActions = unstable_cache(() => computeActions(), ['brevo-actions-v8'], { revalidate: 300 });
export async function emailActions({ fresh = false } = {}) { return fresh ? computeActions() : cachedActions(); }
