/**
 * WHAT A SALES LEAD'S OR MARKETING USER'S AI MAY USE (30 Nov 2026). Their AI (the rep connector, /api/rep-mcp, and the My
 * Sales app chat) has its own tools (lib/repTools.js), already limited to their own team or to marketing's costing and
 * named customers. On top of that, management can switch whole areas off per person on the Users page (stored with the
 * person's other AI switches, lib/access.js `ai`, keys starting "r" or "m"). Everything is on unless switched off.
 * Re-checked on every question and call.
 */
import { accessFor } from './access.js';

export const REP_AREAS = {
  lead: [
    { id: 'rsales', label: 'Their own and their team\'s sales', tools: ['my_sales', 'rep_sales', 'team_overview', 'team_attention', 'my_action_plan'] },
    { id: 'rcust', label: 'Customers and recent orders', tools: ['my_customers', 'my_customer', 'my_recent_orders'] },
    { id: 'rprod', label: 'Best sellers, cross-sell and range gaps', tools: ['my_best_sellers', 'my_cross_sell', 'team_product_gaps'] },
    { id: 'rdebt', label: 'Debtors', tools: ['my_debtors'] },
    { id: 'rcost', label: 'Product cost prices', tools: ['product_cost'] },
  ],
  marketing: [
    { id: 'mcost', label: 'Product costing', tools: ['product_cost', 'cost_basket'] },
    { id: 'macct', label: 'Sales for named customer groups and accounts', tools: ['account_sales', 'top_groups', 'group_accounts', 'new_customers', 'lapsed_accounts', 'top_products', 'system_overview', 'product_stores'] },
    { id: 'mprice', label: 'Prices and price lists', tools: ['product_price', 'customer_prices', 'customer_price_list', 'price_list_check', 'price_history'] },
  ],
};
export const REP_AREA_IDS = new Set(Object.values(REP_AREAS).flat().map((a) => a.id));
const roleOf = (principal) => (principal?.role === 'marketing' ? 'marketing' : 'lead');

/** [{ id, label, on }] for this person. */
export async function repAreasFor(key, role) {
  const a = await accessFor(key);
  return (REP_AREAS[role === 'marketing' ? 'marketing' : 'lead']).map((ar) => ({ id: ar.id, label: ar.label, on: (a.ai || {})[ar.id] !== false }));
}

/** The tool names switched off for this principal. */
export async function repBlockedTools(principal) {
  const a = await accessFor(principal.key);
  const off = new Set(REP_AREAS[roleOf(principal)].filter((ar) => (a.ai || {})[ar.id] === false).flatMap((ar) => ar.tools));
  // a tool shared by two areas stays available while either is on
  for (const ar of REP_AREAS[roleOf(principal)]) if ((a.ai || {})[ar.id] !== false) for (const t of ar.tools) off.delete(t);
  return off;
}

/** What to tell the AI about the areas switched off. */
export async function repScopeNote(principal) {
  const a = await accessFor(principal.key);
  const off = REP_AREAS[roleOf(principal)].filter((ar) => (a.ai || {})[ar.id] === false).map((ar) => ar.label);
  return off.length ? ` Not available to this person: ${off.join('; ')}. If asked, say so plainly and that management can help.` : '';
}
