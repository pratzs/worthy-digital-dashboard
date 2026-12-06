/**
 * WHAT A PERSON'S AI MAY USE (30 Nov 2026). The same for "Ask a question" (the dashboard chat, on Worthy's Claude key) and
 * the connector (MCP, in the person's own Claude or ChatGPT account): the AI can only read what that person may see.
 *
 * Each AREA is a part of Worthy's figures with the AI tools that read it and the menus or cards that open it. An area is on
 * only when the person can see it on the dashboard (their group's menus, plus menus added for them, less anything switched
 * off), and management can switch any area off for one person or for a whole group (Users page). Switches only take away:
 * the AI never reads more than the dashboard shows that person.
 *
 * Direct Odoo and Ostendo queries can read anything in those systems, so they are their own switch, never follow a menu,
 * and are only possible for groups that read figures like Management (on by default for Administrator and Management).
 *
 * Re-worked out on every question and every connector call, so a change applies at once. Server only.
 */
import { DATA_TOOLS, runDataTool } from './mcpTools.js';
import { productAnalytics } from './mcpRoles.js';
import { filterForRole } from './roleData.js';
import { findByKey, effective } from './directory.js';
import { accessFor, customGroups } from './access.js';
import { ROLES } from './auth.js';
import { dashboardReport } from './reportTool.js';
import { shapeYear, shapeDebtors } from './aiShape.js';

const ANALYTICS = 'get_product_analytics';
const REPORT = 'get_dashboard_report';   // any dashboard report, read as the person (lib/reportTool.js)
export const AI_AREAS = [
  { id: 'sales', label: 'Company sales totals by month', tools: ['get_sales_summary', 'get_financial_year', 'get_south_financial_year', REPORT], opens: ['overview', 'reps', 'products', 'movers'] },   // the Analytics pages show company totals too (Purchasing always had these)
  { id: 'reps', label: 'Sales by rep and weekly figures', tools: ['get_rep_sales', REPORT], opens: ['reps.byRep', 'reps.detail'], notFor: ['purch'] },
  { id: 'products', label: 'Products and categories', tools: [ANALYTICS, 'search', 'fetch', 'get_website_products', REPORT], opens: ['products'] },   // the live shop listings are public, so anyone who sees products may ask about them
  { id: 'movers', label: 'Fast and slow movers', tools: [ANALYTICS, 'search', 'fetch'], opens: ['movers'] },
  { id: 'customers', label: 'Customers', tools: [ANALYTICS, 'search', 'fetch'], opens: ['customers'], notFor: ['purch'] },
  { id: 'margin', label: 'Margin, cost gaps and expenses', tools: ['get_expenses', 'get_south_cost_gaps', REPORT], opens: ['margin'] },
  { id: 'debtors', label: 'Debtors', tools: ['get_debtors', 'get_south_debtors'], opens: ['debtors'] },
  { id: 'web', label: 'Website, social, search, email and trade sign-ups', tools: ['get_web_and_social', 'get_command_center', 'get_website_products', REPORT], opens: ['command.social'] },
  { id: 'raw', label: 'Direct Odoo and Ostendo queries (can read anything)', tools: ['odoo_list_models', 'odoo_describe_model', 'odoo_search', 'odoo_count', 'odoo_aggregate', 'ostendo_query'], opens: [], raw: true },
];
export const AI_AREA_IDS = new Set(AI_AREAS.map((a) => a.id));

/* The keys dropped from a tool's answer when an area is off (as the dashboard drops them, lib/roleData.js) */
const DROP = {
  reps: ['reps', 'weeks', 'weekly', 'repMargins', 'repMarginAvailable', 'repMarginNote', 'salespeople', 'salespeopleMonthly', 'salespeopleWeekly'],
  customers: ['customers', 'clv', 'churned', 'atRisk', 'lapsed'],
  products: ['products', 'categories'],
  movers: ['fastMoving', 'slowMoving'],
};
function strip(value, drop, depth = 0) {
  if (depth > 12) return value;
  if (Array.isArray(value)) return value.map((x) => strip(x, drop, depth + 1));
  if (value && typeof value === 'object') { const o = {}; for (const [k, v] of Object.entries(value)) if (!drop.has(k)) o[k] = strip(v, drop, depth + 1); return o; }
  return value;
}

/** What one person can see: their menus and cards as the dashboard has them now. */
async function visibleFor(person) {
  const u = await findByKey(person);
  if (!u) return null;
  const a = await accessFor(person);
  const e = await effective(u, a);
  if (!e.group || !e.base) return null;
  const menus = new Set([...e.sections, ...a.show]);
  for (const h of a.hide) menus.delete(h);
  const hidden = new Set(a.hide);
  const groupAi = e.group.startsWith('g_') ? (await customGroups()).find((g) => g.id === e.group)?.ai || {} : {};
  return { u, a, e, menus, hidden, groupAi };
}
const opened = (v, id) => (id.includes('.') ? v.menus.has(id.split('.')[0]) && !v.hidden.has(id) : v.menus.has(id));

/**
 * The person's AI scope: { base, group, areas: [{ id, label, visible, on, byPerson, byGroup }], on: Set, chat, connector }.
 * visible: the dashboard shows it to them; on: the AI may use it.
 */
export async function aiScopeFor(person) {
  const v = await visibleFor(person);
  if (!v) return null;
  const { a, e, groupAi } = v;
  const pAi = a.ai || {};
  const areas = AI_AREAS.map((ar) => {
    let visible;
    if (ar.raw) visible = e.base === 'mgmt';
    else visible = ar.opens.some((id) => opened(v, id)) && !(ar.notFor || []).includes(e.base);
    if (ar.needs) visible = visible && AI_AREAS.find((x) => x.id === ar.needs).opens.some((id) => opened(v, id));
    const def = ar.raw ? ['admin', 'mgmt'].includes(e.group) : true;
    const want = pAi[ar.id] ?? groupAi[ar.id] ?? def;
    return { id: ar.id, label: ar.label, visible, on: visible && want === true, byPerson: pAi[ar.id] ?? null, byGroup: groupAi[ar.id] ?? null, raw: Boolean(ar.raw) };
  });
  return {
    person, base: e.base, group: e.group, areas, on: new Set(areas.filter((x) => x.on).map((x) => x.id)), menus: v.menus,
    chat: e.dashboard && v.menus.has('chat'), connector: e.connector === true,
  };
}

/** The tools the AI is offered under this scope (MCP shape: inputSchema). */
export function toolsForScope(scope) {
  const names = new Set(AI_AREAS.filter((ar) => scope.on.has(ar.id)).flatMap((ar) => ar.tools));
  const list = DATA_TOOLS.filter((t) => names.has(t.name)).map(({ input_schema, ...t }) => ({ ...t, inputSchema: input_schema }));
  if (names.has(ANALYTICS)) list.push({
    name: ANALYTICS,
    description: 'Products, categories, fast and slow movers (and customers where allowed) for a company and financial year. company is north (Worthy Products North, Odoo), oceania (Worthy Oceania, Odoo) or south (Worthy Products South / Dutch Rusk, Ostendo).',
    inputSchema: { type: 'object', properties: { company: { type: 'string', enum: ['north', 'oceania', 'south'] }, fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26. Defaults to the current one.' }, detail: { type: 'string', enum: ['summary', 'customers', 'products'], description: 'summary (default): top 20 of each list; customers or products: the full lists.' } }, required: ['company'] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  });
  return list;
}

const PRODUCT_ID = /^(odoo:product:|ostendo:item:|ostendo:supplier:)/;
/** Runs one tool for this scope. Refuses anything outside it, and drops what the person may not see from the answer. */
export async function runInScope(scope, name, input) {
  const offered = new Set(toolsForScope(scope).map((t) => t.name));
  if (!offered.has(name)) throw new Error('That is not available to you. Ask management if you should have it.');
  const drop = new Set(Object.entries(DROP).filter(([area]) => !scope.on.has(area)).flatMap(([, keys]) => keys));
  const done = (r) => strip(filterForRole(scope.base, 'fy', r, [...(scope.on.has('reps') ? ['reps'] : []), ...(scope.on.has('customers') ? ['customers'] : [])]), drop);
  if (scope.on.has('raw') && AI_AREAS.find((x) => x.id === 'raw').tools.includes(name)) return runDataTool(name, input || {});
  if (name === ANALYTICS) return shapeYear(done(await productAnalytics(scope.base, input || {})), input || {});
  if (name === 'get_rep_sales') return runDataTool(name, input || {});   // rep sales and clearance: same sales basis as the Reps page, offered only where the reps area is on
  if (name === REPORT) return dashboardReport(scope, input || {});   // already the person's own page figures
  if (name === 'get_website_products') return runDataTool(name, input || {});   // the public shop pages: nothing in it is hidden from anyone
  if (name === 'search') {
    const r = await runDataTool('search', input || {});
    const ok = (id) => (PRODUCT_ID.test(id) && (scope.on.has('products') || scope.on.has('movers'))) || (/^odoo:partner:/.test(id) && scope.on.has('customers'));
    return { results: (r.results || []).filter((x) => ok(String(x.id))) };
  }
  if (name === 'fetch') {
    const id = String(input?.id || '');
    const ok = (PRODUCT_ID.test(id) && (scope.on.has('products') || scope.on.has('movers'))) || (/^odoo:partner:/.test(id) && scope.on.has('customers'));
    if (!ok) throw new Error('That record is not available to you.');
    return runDataTool('fetch', input || {});
  }
  const r = done(await runDataTool(name, input || {}));
  // Long lists cut to what a chat can read whole, with a note of how many there are (lib/aiShape.js)
  if (['get_financial_year', 'get_south_financial_year'].includes(name)) return shapeYear(r, input || {});
  if (['get_debtors', 'get_south_debtors'].includes(name)) return shapeDebtors(r, input || {});
  return r;
}

/** What to tell the AI about this person's limits (both the chat and the connector). */
export function scopeInstructions(scope) {
  const yes = scope.areas.filter((x) => x.on).map((x) => x.label.replace(/ \(can read anything\)/, ''));
  const no = scope.areas.filter((x) => !x.on && !x.raw).map((x) => x.label);
  return `This person may only be given: ${yes.join('; ') || 'nothing'}. `
    + (no.length ? `They may NOT be given: ${no.join('; ')}. If they ask about those, say plainly it is not available to them and that management can help; never work it out another way. ` : '')
    + 'Say which company and system each figure came from.';
}

/** Legacy connector tokens with no person keep their department's old behaviour. */
export function legacyScope(role) {
  const on = new Set(role === 'mgmt' ? AI_AREAS.map((a) => a.id) : role === 'bdm' ? ['sales', 'reps', 'products', 'customers'] : ['sales', 'products', 'movers']);
  return { base: role, group: role, chat: false, connector: true, on,
    areas: AI_AREAS.map((a) => ({ id: a.id, label: a.label, visible: on.has(a.id), on: on.has(a.id), raw: Boolean(a.raw) })) };
}

export const groupsAllowAi = (base) => Boolean(ROLES[base]);
