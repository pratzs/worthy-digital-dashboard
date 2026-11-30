/**
 * The chat / connector tool get_command_center (1 Dec 2026): everything else the Command Center shows, so a question
 * about Google search, email campaigns, trade sign-ups, tasks, the pipeline, outreach, listings or today's visitors has an
 * answer (Kishan: the connector only had website traffic and social media). Same figures as the page, trimmed to what a
 * person asks about. Part of the "Website and social" area (lib/aiScope.js), so the same switch turns it on and off.
 */
import { searchForRange, readBoard, liveVisitors, todaySoFar } from '@/lib/command';
import { emailStats, emailActions } from '@/lib/brevo';
import { clickupSafe } from '@/lib/clickup';
import { asanaSafe } from '@/lib/asana';
import { tradeTracker } from '@/lib/tradeTracker';

export const COMMAND_SECTIONS = ['search', 'email', 'trade', 'tasks', 'pipeline', 'outreach', 'listings', 'today'];
const nzToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date());
const addDays = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const trimList = (v, n) => (Array.isArray(v) ? v.slice(0, n) : v);
function trimDeep(v, depth = 0) {   // long lists (queries, pages, campaigns) cut to their top rows
  if (depth > 6) return v;
  if (Array.isArray(v)) return v.slice(0, 25).map((x) => trimDeep(x, depth + 1));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) if (!/^(raw|html|body|builtAt|debug)$/i.test(k)) o[k] = trimDeep(x, depth + 1); return o; }
  return v;
}

export async function commandCenter(input = {}) {
  const section = String(input.section || '').toLowerCase();
  if (!COMMAND_SECTIONS.includes(section)) throw new Error(`section must be one of: ${COMMAND_SECTIONS.join(', ')}.`);
  const today = nzToday();
  const to = isDay(input.to) ? input.to : (section === 'search' ? addDays(today, -3) : addDays(today, -1));
  const from = isDay(input.from) ? input.from : addDays(to, -27);
  if (from > to) throw new Error('from must be on or before to.');

  if (section === 'search') {
    const sites = await searchForRange(from, to);
    return { period: { from, to }, basis: 'Google Search Console: clicks, impressions, click-through and average position, branded and non-branded, top queries and pages. Search Console runs about 3 days behind.', sites: trimDeep(sites) };
  }
  if (section === 'email') {
    const [stats, actions] = await Promise.all([emailStats(from, to), emailActions().catch(() => null)]);
    return { period: { from, to }, basis: 'Brevo, per shop: campaigns and automations sent, opens, clicks, unsubscribes; compared with the same number of days just before.', email: trimDeep(stats), actionItems: trimList(actions?.items, 30) || [] };
  }
  if (section === 'trade') {
    const t = await tradeTracker();
    const rows = t.applicants.filter((a) => a.applied >= from && a.applied <= (isDay(input.to) ? input.to : today));
    const real = rows.filter((a) => !a.dupOf);
    const sum = (rs) => ({ applications: rs.length, setUp: rs.filter((a) => a.setUp).length, waiting: rs.filter((a) => !a.setUp).length, ordered: rs.filter((a) => a.orders).length, invoicedExGst: Math.round(rs.reduce((x, a) => x + (a.invoiced || 0), 0) * 100) / 100 });
    return {
      period: { from, to: isDay(input.to) ? input.to : today }, statusRead: t.generatedAt,
      basis: 'Trade account applications made on the websites\' trade form (live 10 Nov 2026): set up = staff made or worked on the customer account after it (Odoo for Worthy Products, Ostendo for Dutch Rusk); orders however placed; invoiced = posted invoices less credit notes, ex GST, since the application. Repeat applications are duplicates and are not counted.',
      total: sum(real), worthyProducts: sum(real.filter((a) => a.site === 'worthyproducts')), dutchRusk: sum(real.filter((a) => a.site === 'dutchrusk')),
      applications: rows.map((a) => ({ applied: a.applied, site: a.site === 'dutchrusk' ? 'Dutch Rusk' : 'Worthy Products', business: a.business, location: a.location, status: a.dupOf ? 'duplicate' : a.setUp ? 'set up' : 'waiting', setUpOn: a.setUpOn, account: a.account, orders: a.orders, invoicedExGst: a.invoiced })),
    };
  }
  if (section === 'tasks') {
    const [clickup, asana] = await Promise.all([clickupSafe(), asanaSafe()]);
    const open = (ts) => (ts || []).filter((t) => !t.done && !t.completed);
    const shapeC = (t) => ({ name: t.name, status: t.status, due: t.due, owner: t.owner, priority: t.priority, sites: t.sites, overdue: Boolean(t.due && t.due < today) });
    const shapeA = (t) => ({ name: t.name, status: t.status, due: t.due || t.due_on || null, owner: t.assignee || t.owner || null, priority: t.priority, sites: t.sites, overdue: Boolean((t.due || t.due_on) && (t.due || t.due_on) < today) });
    return {
      basis: 'Open ecommerce and marketing tasks from ClickUp and Asana (the Command Center\'s Next up), overdue flagged against today in New Zealand.',
      clickup: clickup.status === 'ok' ? open(clickup.tasks).map(shapeC) : { status: clickup.status, error: clickup.error },
      asana: asana.status === 'ok' ? open(asana.tasks).map(shapeA) : { status: asana.status, error: asana.error },
    };
  }
  if (section === 'today') {
    const [live, now] = await Promise.all([liveVisitors().catch(() => null), todaySoFar().catch(() => null)]);
    return { day: today, basis: 'Visitors on the sites in the last 30 minutes (Google Analytics realtime) and today so far: visits, orders or enquiries and online sales.', liveVisitors: trimDeep(live), todaySoFar: trimDeep(now) };
  }
  // pipeline, outreach, listings: what the team typed in on the Command Center
  const kind = { pipeline: 'pipeline', outreach: 'outreach', listings: 'listing' }[section];
  const board = (await readBoard()).filter((x) => x.kind === kind);
  return { basis: `The Command Center's ${section} list, typed in by the team.`, items: board.slice(0, 80).map(({ id, ...x }) => x) };
}
