/**
 * The ONLY tools the rep-only MCP connector offers. Each one answers for a single
 * rep, taken from the signed-in token and never from anything the caller types:
 * no tool has an argument that names a person, a customer id, a query or a filter.
 *
 * Safety rules this file keeps:
 *  1. Output is BUILT from allowlisted fields of the rep's own rows. The raw
 *     company payload (totals, other reps, "Direct", top customers, cost detail)
 *     is never returned, so a field added to a report later cannot leak by default.
 *  2. A rep who is not in lib/repAccess.js, or who matches no row, gets an empty
 *     answer, never a neighbour's row.
 *  3. A final guard walks the result and fails closed if any `rep` value is not
 *     this rep, or if company-level keys appear.
 * Numbers come from the same cached reports the dashboard uses, so they match it.
 */
import { ensureTargets } from './repTargets.js';
import { productPrice, customerPrices, priceHistory, customerPriceList, priceListCheck, productStores } from '@/lib/priceData';
import { readFY } from '@/lib/odooFyCache';
import { readDebtors } from '@/lib/odooDebtorsCache';
import { handle as ostendoFyHandle } from '@/lib/ostendoFy';
import { nzFinancialYear } from '@/lib/ostendo';
import { projectSales, projectDebtors, guard, guardTeam, guardMarketing, systemLabel } from '@/lib/repProject';
import { getBestSellers, getCustomers, getRecent, getCrossSell, getCustomerDetail, findProductCosts, findProductGaps } from '@/lib/repData';
import { periodOf, repSalesClearance } from '@/lib/repSales';
import { buildActionPlan } from '@/lib/repPlan';
import { resolvePerson, teamNames as names } from '@/lib/repAccess';
import { accountSales } from '@/lib/accountData';
import { topGroups, groupAccounts, newCustomers, lapsedAccounts, topProducts, costBasket, costLookup, systemOverview } from '@/lib/bdTools';
import { GLOSSARY, NORTH_LABEL, SOUTH_LABEL } from '@/lib/systemNames';

const NORTH_CID = 4;

const fyArg = (input) => {
  const v = input?.fy;
  if (v === undefined || v === null || v === '') return nzFinancialYear();
  const n = Number(v);
  if (!Number.isInteger(n) || n < 2020 || n > 2100) throw new Error('fy must be a financial year such as 2026.');
  return n;
};

const NO_ARGS = { type: 'object', properties: {}, additionalProperties: false };
const ANN = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

const PERSON_TOOLS = [
  {
    name: 'my_profile',
    description: 'Shows who you are signed in as, and which Worthy system your numbers come from. Takes no arguments.',
    inputSchema: NO_ARGS, annotations: ANN,
  },
  {
    name: 'my_sales',
    description: 'YOUR OWN sales for a financial year: year to date, each month and each week (revenue, orders, '
      + 'average order, credits, your gross profit and margin) plus your target. Only your own figures exist here; '
      + 'there is no way to see anyone else or company totals. Optional fy is the year the April falls in, e.g. 2026 for FY26.',
    inputSchema: {
      type: 'object',
      properties: { fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26 (1 Apr 2026 to 31 Mar 2027). Defaults to the current one.' } },
      additionalProperties: false,
    },
    annotations: ANN,
  },
  {
    name: 'my_debtors',
    description: 'Unpaid invoices for the customers assigned to YOU: totals by age (current, 1-30, 31-60, 61-90, over 90 days), '
      + 'each customer and each open invoice. Only your own customers. Takes no arguments.',
    inputSchema: NO_ARGS, annotations: ANN,
  },
  {
    name: 'my_best_sellers',
    description: 'YOUR OWN best-selling products this financial year (revenue, units, share of your sales), plus which of your '
      + 'products are growing or slowing compared with the previous 90 days. Only products you sold. Optional fy.',
    inputSchema: { type: 'object', properties: { fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26 (1 Apr 2026 to 31 Mar 2027). Defaults to the current one.' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'my_customers',
    description: 'YOUR OWN customers: your top customers this year, customers who have gone quiet (no order for 45+ days), '
      + 'customers slipping against the previous 90 days, customers growing, and new or returning customers (no order from you in the previous 12 months). Use it to decide who to call '
      + 'or visit. Only your own customers. Optional fy.',
    inputSchema: { type: 'object', properties: { fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26 (1 Apr 2026 to 31 Mar 2027). Defaults to the current one.' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'my_recent_orders',
    description: 'YOUR OWN most recent invoices and credit notes (newest first, last 30): date, number, customer and amount. Optional fy.',
    inputSchema: { type: 'object', properties: { fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26 (1 Apr 2026 to 31 Mar 2027). Defaults to the current one.' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'my_action_plan',
    description: 'YOUR OWN ranked opportunities to grow sales, each with the exact figures behind it: pace against your target, customers who have '
      + 'gone quiet, overdue accounts to chase, customers slipping or growing, products slowing or growing, and how dependent you are on a few customers. '
      + 'Use this whenever the person asks for suggestions, recommendations, advice, a better way, what to focus on, or how to grow. Optional fy.',
    inputSchema: { type: 'object', properties: { fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26 (1 Apr 2026 to 31 Mar 2027). Defaults to the current one.' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'my_customer',
    description: 'A deep-dive on ONE of YOUR OWN customers, by name: how they are trading, what they buy (with your margin), what they have started and '
      + 'stopped buying, their recent invoices, what they owe, and products you could offer them. The name is matched only against your own customers; '
      + 'if it matches several, you are shown the choices. Use it for "tell me about X", "should I call X", "what does X buy".',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Part or all of the customer name, as the rep said it.' } }, required: ['name'], additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'my_cross_sell',
    description: 'YOUR OWN cross-sell ideas: products that many of your other customers who buy the same things also buy, that your good customers have not '
      + 'bought in the last 12 months, each with the counts behind it. Use it for "what else could I sell", "what should I offer", "upsell ideas". Optional fy.',
    inputSchema: { type: 'object', properties: { fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26 (1 Apr 2026 to 31 Mar 2027). Defaults to the current one.' } }, additionalProperties: false },
    annotations: ANN,
  },
];

const PERSON_ARG = {
  type: 'string',
  description: 'Which person on your team, by first name (for example "Chris"). Leave out to mean yourself. Only people on your own team exist here.',
};
const withPerson = (t) => (t.name === 'my_profile' ? t : {
  ...t,
  description: `${t.description} Team leads: add person to see one team member in full; leave it out for yourself.`,
  inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, person: PERSON_ARG } },
});

const TEAM_TOOLS = [
  {
    name: 'team_overview',
    description: 'YOUR TEAM at a glance: each team member\'s sales this financial year (sales, orders, gross profit, margin, target, pace, '
      + 'month-end forecast, same time last year) and the team total. Use it for "how is my team going", "who is ahead or behind", "compare my team". '
      + 'Only the people on your own team. Optional fy.',
    inputSchema: { type: 'object', properties: { fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26. Defaults to the current one.' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'team_attention',
    description: 'Where your team needs help right now: for each team member, their top opportunities and problems (behind target, customers gone quiet, '
      + 'overdue accounts, slipping customers, slowing products), each with the figures behind it. Use it for "who needs my help", "what should I coach", '
      + '"what should my team focus on". Only the people on your own team. Optional fy.',
    inputSchema: { type: 'object', properties: { fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26. Defaults to the current one.' } }, additionalProperties: false },
    annotations: ANN,
  },
];

TEAM_TOOLS.push({
  name: 'product_cost',
  description: 'The cost price of a product by name (for example "Musashi 500ml"), from ONLY the system your team sells from (Ostendo, Odoo, or both for a team that spans them). Any product in that system can be looked up. No sales figures. Shows the cost before GST as recorded today and which system it came from. Use it for "what is the cost price of X", "what does X cost us".',
  inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Part or all of the product name.' } }, required: ['name'], additionalProperties: false },
  annotations: ANN,
});

TEAM_TOOLS.push({
  name: 'team_product_gaps',
  description: 'Range gaps for YOUR TEAM: of the company most widely sold products, the ones your team reaches least (sold to few of your team customers, or not sold by your team for 90 days), with cost, the product company rank, and your team own reach. No company or other-rep sales figures. Use it for "what are we not selling", "what could my team offer more of", "gaps in our range".',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: ANN,
});

TEAM_TOOLS.push({
  name: 'rep_sales',
  description: 'What one person on YOUR TEAM (or you) sold in a month or date range and how much of it was CLEARANCE: sales, orders, units, gross profit and margin, split into clearance and the rest. '
    + 'Clearance = a sold invoice line (one product on one invoice) with a margin under 10% or negative; credit-note lines come off; lines with no cost are shown apart, never as clearance. The rule is repeated in every answer. '
    + 'Use it for "what did Chris sell in November and how many items were clearance", "how much clearance did Ravi sell last month". '
    + 'person is the team member\'s first name (leave out for yourself, or say "team" for everyone on your team side by side). For a whole calendar month the sales, orders and margin are exactly the dashboard figures. '
    + 'Period: month (YYYY-MM), or period in plain words (this month, last month, this financial year, fy:2026), or from and to (YYYY-MM-DD); default this month so far. At most 12 months at a time. Only people on your own team exist here.',
  inputSchema: {
    type: 'object',
    properties: {
      person: PERSON_ARG,
      month: { type: 'string', description: 'One calendar month, YYYY-MM, e.g. 2026-11.' },
      period: { type: 'string', description: 'this month, last month, this financial year, or fy:2026.' },
      from: { type: 'string', description: 'Start date YYYY-MM-DD (use with to).' },
      to: { type: 'string', description: 'End date YYYY-MM-DD.' },
    },
    additionalProperties: false,
  },
  annotations: ANN,
});

export const REP_TOOLS = [PERSON_TOOLS[0], ...TEAM_TOOLS, ...PERSON_TOOLS.slice(1).map(withPerson)];
export const REP_TOOL_NAMES = new Set(REP_TOOLS.map((t) => t.name));

const PERIOD_PROPS = {
  fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26 (1 Apr 2026 to 31 Mar 2027). Default: the current year to date.' },
  months: { type: 'integer', description: 'Instead of a financial year: the last N calendar months including this one (1 to 24).' },
};
const SYSTEM_PROP = { type: 'string', description: 'Limit to one system. north = Worthy Products North = Odoo. south = Worthy Products South = Dutch Rusk = Ostendo. Any of those names works. Leave out for both.' };
const BD_TOOLS = [
  {
    name: 'top_groups',
    description: 'Where the money is, across BOTH Worthy Products North (Odoo) and Worthy Products South / Dutch Rusk (Ostendo): the biggest corporate GROUPS (head accounts such as CSB Group, Foodstuffs South Island, Night n Day Foodstores), chain BANNERS (Mobil, Caltex, Fresh Choice, Pak n Save, Four Square...), CHANNELS (Dairy, Supermarket, Fuel, School...) or REGIONS, with revenue, share, number of accounts and stores, how many are active, average per account and change on the same period last year. '
      + 'Use it for "who are our biggest groups", "which channels buy most", "which banners are growing", "how much do we sell to fuel". Months only (no weekly) and no salesperson information.',
    inputSchema: { type: 'object', properties: { by: { type: 'string', enum: ['group', 'banner', 'channel', 'region'], description: 'What to rank (default group).' }, ...PERIOD_PROPS, system: SYSTEM_PROP, limit: { type: 'integer', description: 'How many to list (default 25, max 100).' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'group_accounts',
    description: 'A corporate group or chain banner store by store, from BOTH systems: every account in it (matched on the group, banner or account name, e.g. "Mobil", "Foodstuffs", "CSB"), with channel, city, region, revenue this period and the same period last year, first and last invoice, and whether it is Active, At risk or Lapsed, plus totals and the average revenue per active account (a benchmark for what a new store in this group is worth). '
      + 'Use it for "show me all the Mobil stores", "how is the Fresh Choice group trading", "which Pak n Save stores have gone quiet", "what is an average store worth".',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Group, banner or part of an account name.' }, ...PERIOD_PROPS, limit: { type: 'integer', description: 'How many accounts to list (default 40, max 150).' } }, required: ['name'], additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'new_customers',
    description: 'Customers who are NEW in the last N days (default 90), from BOTH systems, with channel, banner, group, city, when they joined and what they have spent since, plus a tally by channel, banner and city. Shows what winning new business looks like. '
      + 'North: first invoice ever in the window. South: customer record created in the window and invoiced since.',
    inputSchema: { type: 'object', properties: { days: { type: 'integer', description: 'Look back this many days (7 to 365, default 90).' }, system: SYSTEM_PROP, limit: { type: 'integer', description: 'How many to list (default 40, max 150).' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'lapsed_accounts',
    description: 'Win-back targets from BOTH systems: customers who used to order and have not for a while (default 90+ days), biggest past spend first, with channel, banner, group, city, last invoice and the spend in the 12 months up to their last order, plus the total value at stake by channel and banner. '
      + 'Use it for "who should we win back", "which big accounts stopped ordering", "lapsed fuel stations".',
    inputSchema: { type: 'object', properties: { quietDays: { type: 'integer', description: 'No order for at least this many days (30 to 540, default 90).' }, minSpend: { type: 'number', description: 'Only accounts that spent at least this much in the year before their last order (default 1000).' }, system: SYSTEM_PROP, limit: { type: 'integer', description: 'How many to list (default 30, max 150).' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'top_products',
    description: 'Best-selling products across BOTH systems for a period (company-wide, no customer or salesperson split): units, revenue, average price per unit and the cost per unit recorded today. Optional name filter (e.g. "coconut water", "Musashi"). '
      + 'Use it to choose what to pitch to a new group, and for "what sells best", "what is selling in energy drinks". For what one account buys use account_sales.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Part of a product name to filter on.' }, ...PERIOD_PROPS, limit: { type: 'integer', description: 'How many to list (default 25, max 100).' } }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'system_overview',
    description: 'Worthy Products North (Odoo) and Worthy Products South / Dutch Rusk (Ostendo) side by side for a period: revenue, change on last year (completed months), accounts with sales, active accounts, average per account, new customers in the last 90 days, and each one\'s top groups, banners and channels. '
      + 'Use it for "Dutch Rusk versus Worthy Products", "Odoo vs Ostendo", "North vs South", "which business is growing faster", "which is bigger", and as the first look at the whole picture.',
    inputSchema: { type: 'object', properties: { ...PERIOD_PROPS }, additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'cost_basket',
    description: 'Cost a deal: give a list of products with quantities and get the cost of each line and the total, from Odoo and Ostendo, and optionally the selling price needed for a target gross margin. A product that matches more than one item, or has no cost recorded, is flagged instead of guessed. '
      + 'Cost is per the unit the product is stocked in (carton, each), so the quantity must be in that unit. Use it for "cost 50 cartons of X and 20 of Y", "what price gives us 20% margin on this pack".',
    inputSchema: {
      type: 'object',
      properties: {
        items: { type: 'array', maxItems: 20, items: { type: 'object', properties: { name: { type: 'string', description: 'Product name or code.' }, quantity: { type: 'number', description: 'How many units (default 1).' }, system: { type: 'string', description: 'Only needed when the same code exists in both systems at different costs: north (Odoo, Worthy Products North) or south (Ostendo, Dutch Rusk, Worthy Products South).' } }, required: ['name'], additionalProperties: false } },
        targetMarginPct: { type: 'number', description: 'Optional gross margin to price for, 0 to 90 (e.g. 20).' },
      },
      required: ['items'], additionalProperties: false,
    },
    annotations: ANN,
  },
];

// MARKETING login: costing and customer-account sales only. No rep, team or weekly figures exist in these tools.
export const MARKETING_TOOLS = [
  {
    name: 'my_profile',
    description: 'Shows who you are signed in as and what this view can do. Takes no arguments.',
    inputSchema: NO_ARGS, annotations: ANN,
  },
  {
    name: 'product_cost',
    description: 'The cost price of a product by name (for example "Musashi 500ml"), from BOTH systems: Odoo (Worthy Products North) and Ostendo (Dutch Rusk / South). Any product can be looked up. '
      + 'Shows the cost before GST as recorded today and which system it came from. No sales figures. Use it for costing: "what does X cost us", "cost of this pack", "what is the cost of these five products".',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Part or all of the product name, or the exact item code (e.g. RUSS4, B0008).' } }, required: ['name'], additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'account_sales',
    description: 'Sales for a named customer account or account group, from both systems (North/Odoo and South/Ostendo): total, month by month, store by store, and top products with average price per unit. '
      + 'Matches customers whose name contains every word given, so "CSB" returns every CSB / Caltex store and "Fresh Choice Flat Bush" returns one store. '
      + 'Posted invoices less credit notes, product lines, before GST. Months only (no weekly figures) and no salesperson or rep information. '
      + 'Optional fy (the year the April falls in, e.g. 2026 for FY26; default the current year to date) or from and to dates (YYYY-MM-DD, up to 5 years).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Part or all of the account name, e.g. "CSB", "Mobil", "Fresh Choice".' },
        fy: { type: 'integer', description: 'Financial year, e.g. 2026 for FY26 (1 Apr 2026 to 31 Mar 2027). Ignored if from and to are given.' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD (use with to).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (use with from).' },
      },
      required: ['name'], additionalProperties: false,
    },
    annotations: ANN,
  },
  {
    name: 'product_price',
    description: 'The STANDARD SELL PRICE of a product (before GST) next to its cost and the margin at that price, from BOTH systems: Odoo (Worthy Products North, the "Sales Price") and Ostendo (Dutch Rusk / South, the standard sell price). '
      + 'Use it for "what do we sell X for", "what is the sales price / list price of X", "what margin do we make on X at full price". Customers often pay less; use customer_prices for what they actually paid.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Part or all of the product name, or the exact item code (e.g. RUSS4, C0381).' } }, required: ['name'], additionalProperties: false },
    annotations: ANN,
  },
  {
    name: 'customer_prices',
    description: 'WHO PAYS WHAT for one product: every customer (store) that bought it in the period, with the net price they last paid (after their discount), the list price and discount on that invoice, their lowest, highest and average price, and whether they now pay below, at or above the standard price today. '
      + 'Both systems, posted invoices only, before GST. Optional customer words narrow it to one account or group (e.g. "CSB", "Fresh Choice"). Default period: the last 12 months. '
      + 'Use it for "who gets special pricing on X", "what does CSB pay for X", "which customers get a discount on X". If several products match it returns a list to choose from: ask again with the item code.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Product name or exact item code.' },
        customer: { type: 'string', description: 'Optional: part of the customer or group name.' },
        months: { type: 'integer', description: 'Last N months (1 to 60). Default 12.' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD (use with to).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (use with from).' },
      },
      required: ['name'], additionalProperties: false,
    },
    annotations: ANN,
  },
  {
    name: 'customer_price_list',
    description: 'Start from a CUSTOMER: every product they bought in the period and EACH DIFFERENT PRICE they were charged for it, because a sales order can carry its own discount. For each price: list price, discount %, net price per unit, the dates first and last charged, units, invoices and the sales order (SO) numbers. Also the last price charged per product. '
      + 'Both systems, posted invoices only, before GST. Customer words match every store whose name contains them (e.g. "Fresh Choice Flat Bush" for one store, "CSB" for the whole group; stores are then named per price). Optional product words narrow it. Default period: the last 6 months. '
      + 'Use it for "what has Fresh Choice Flat Bush been charged for everything in the last 6 months", "show every price we charged CSB for Musashi", "which products did X get a different discount on".',
    inputSchema: {
      type: 'object',
      properties: {
        customer: { type: 'string', description: 'Part or all of the customer or group name.' },
        product: { type: 'string', description: 'Optional: words from the product name or its code.' },
        months: { type: 'integer', description: 'Last N months (1 to 60). Default 6.' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD (use with to).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (use with from).' },
      },
      required: ['customer'], additionalProperties: false,
    },
    annotations: ANN,
  },
  {
    name: 'price_list_check',
    description: 'Check a PROPOSED PRICE LIST pasted by the user (item code or name + price, up to 60 lines). For every line: cost, margin % and markup % at the proposed price, the standard price today, and (if an account is named) that account\'s current price (the last net price it was charged), each compared with the proposed price. With a rebate %, the same figures again net of the rebate. Every price is given ex GST and inc GST, both labelled. '
      + 'Both systems; set system to north or south if the list is for one business. Flags lines below cost, products not found, and names that match more than one product (ask for the code). '
      + 'Read the pasted list into items exactly as written; prices are ex GST unless the user says they include GST (then set pricesIncludeGst). Use it for "check this price list", "what margin do these prices give", "here are my proposed prices for CSB with a 5% rebate".',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array', maxItems: 60,
          items: {
            type: 'object',
            properties: {
              code: { type: 'string', description: 'Item code if given.' },
              name: { type: 'string', description: 'Product name if no code was given.' },
              price: { type: 'number', description: 'Proposed price per unit sold (carton, shipper or each, as the product is sold).' },
              rebatePct: { type: 'number', description: 'Optional rebate % for this line only (overrides the list rebate).' },
            },
            required: ['price'], additionalProperties: false,
          },
        },
        customer: { type: 'string', description: 'Optional: the account or group the list is for, to show its current prices.' },
        rebatePct: { type: 'number', description: 'Optional rebate % for the whole list (0 to 90).' },
        pricesIncludeGst: { type: 'boolean', description: 'True only if the pasted prices include GST. Default: they are ex GST.' },
        system: { type: 'string', description: 'Optional: north (Odoo, Worthy Products North) or south (Ostendo, Dutch Rusk). Default: both.' },
      },
      required: ['items'], additionalProperties: false,
    },
    annotations: ANN,
  },
  {
    name: 'product_stores',
    description: 'WHICH STORES buy a brand or product: give brand or product words (e.g. "Chia Sisters", "Musashi 500ml", or an item code) and get every store we invoiced any matching product to in the period, how many are still BUYING (bought in the last 90 days, changeable) and how many have STOPPED, and per store: first and last date bought, units, value, and its top products. Also the matching products with how many stores took each. '
      + 'Both systems, posted invoices, before GST. Default period: the last 12 months. Optional customer words narrow it to a group (e.g. "Fresh Choice"). It shows who we have sold to, not what is on a store shelf. '
      + 'Use it for "how many stores sell Chia Sisters", "which stores have we sold X to", "who stopped buying X", "where is this brand ranged".',
    inputSchema: {
      type: 'object',
      properties: {
        product: { type: 'string', description: 'Brand or product words, or an item code.' },
        customer: { type: 'string', description: 'Optional: part of a customer or group name.' },
        activeDays: { type: 'integer', description: 'A store counts as still buying if it bought within this many days (7 to 365). Default 90.' },
        months: { type: 'integer', description: 'Last N months (1 to 60). Default 12.' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD (use with to).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (use with from).' },
      },
      required: ['product'], additionalProperties: false,
    },
    annotations: ANN,
  },
  {
    name: 'price_history',
    description: 'PRICE HISTORY for one product, optionally for one customer or group: the standard (list) price over time and the dates it changed, every customer price change (date, from, to, % change, invoice), and the latest invoice lines with list price, discount and net price paid. '
      + 'Both systems, posted invoices only, before GST. Default period: the last 24 months. Standard price changes recorded by the daily price snapshot (from 19 Nov 2026) are included too. '
      + 'Use it for "when did the price of X change", "price history of X for Fresh Choice", "what was X sold at to CSB over time", "has anyone had a price rise on X".',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Product name or exact item code.' },
        customer: { type: 'string', description: 'Optional: part of the customer or group name.' },
        months: { type: 'integer', description: 'Last N months (1 to 60). Default 24.' },
        from: { type: 'string', description: 'Start date YYYY-MM-DD (use with to).' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (use with from).' },
      },
      required: ['name'], additionalProperties: false,
    },
    annotations: ANN,
  },
  ...BD_TOOLS,
];
export const MARKETING_TOOL_NAMES = new Set(MARKETING_TOOLS.map((t) => t.name));

/** The tools this signed-in person is offered (and the only ones they may call). */
export const toolsFor = (principal) => (principal?.role === 'marketing' ? MARKETING_TOOLS : REP_TOOLS);

async function runMarketingTool(principal, name, input) {
  if (name === 'my_profile') {
    return guardMarketing({
      signedInAs: principal.label, role: 'Marketing', financialYear: nzFinancialYear(),
      scope: 'Business development view of BOTH Worthy Products North (Odoo) and Worthy Products South / Dutch Rusk (Ostendo): top groups, banners, channels and regions, a group store by store, one account month by month, new customers, lapsed accounts to win back, best sellers, product cost, standard sell prices, what each customer pays for a product and its price history, and a cost basket for pricing a deal. '
        + 'Individual sales rep revenue, team figures and weekly revenue are not available in this view.',
      systems: GLOSSARY.systems, notIncluded: GLOSSARY.notIncluded, terms: GLOSSARY.terms,
    });
  }
  if (name === 'product_cost') {
    // Both systems are searched: marketing costs any product, not only one team's range.
    const res = await costLookup(String(input?.name ?? '').slice(0, 80));
    return guardMarketing({ ...res, items: (res.items || []).map((i) => ({ ...i, system: i.source === 'Odoo' ? NORTH_LABEL : SOUTH_LABEL })) });
  }
  if (name === 'product_price') return guardMarketing(await productPrice(input || {}));
  if (name === 'customer_prices') return guardMarketing(await customerPrices(input || {}));
  if (name === 'price_history') return guardMarketing(await priceHistory(input || {}));
  if (name === 'customer_price_list') return guardMarketing(await customerPriceList(input || {}));
  if (name === 'price_list_check') return guardMarketing(await priceListCheck(input || {}));
  if (name === 'product_stores') return guardMarketing(await productStores(input || {}));
  if (name === 'top_groups') return guardMarketing(await topGroups(input || {}));
  if (name === 'group_accounts') return guardMarketing(await groupAccounts(input || {}));
  if (name === 'new_customers') return guardMarketing(await newCustomers(input || {}));
  if (name === 'lapsed_accounts') return guardMarketing(await lapsedAccounts(input || {}));
  if (name === 'top_products') return guardMarketing(await topProducts(input || {}));
  if (name === 'cost_basket') return guardMarketing(await costBasket(input || {}));
  if (name === 'system_overview') return guardMarketing(await systemOverview(input || {}));
  return guardMarketing(await accountSales(input || {}));
}

async function southPayload(fy) {
  const res = await ostendoFyHandle(new Request(`http://internal/south-fy?fy=${fy}`));
  return res.json();
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (v) => Math.round(v * 100) / 100;

async function teamOverview(principal, input) {
  const fy = fyArg(input);
  const rows = await Promise.all(principal.people.map(async (p) => {
    try {
      const s = await runPersonTool(p, 'my_sales', { fy });
      return { person: p.label, system: s.system, financialYear: s.financialYear, period: s.period, asOf: s.asOf, year: s.year,
        thisMonth: (s.months || []).find((x) => x.key === String(s.period?.to || '').slice(0, 7)) || null, target: s.target, targetProgress: s.targetProgress,
        sameTimeLastYear: s.sameTimeLastYear, note: s.note };
    } catch { return { person: p.label, error: 'Could not be loaded right now.' }; }
  }));
  const ok = rows.filter((r) => r.year);
  const revenue = r2(ok.reduce((s, r) => s + num(r.year.revenue), 0));
  // Every rep with a margin counts, a negative one included (30 Nov 2026: reps below zero were dropped, which flattered the team)
  const baseOf = (y) => (num(y.marginRevenue) > 0 ? num(y.marginRevenue) : num(y.marginPct) !== 0 ? num(y.grossProfit) / (num(y.marginPct) / 100) : 0);
  const withMargin = ok.filter((r) => r.year.grossProfit !== null && r.year.grossProfit !== undefined && baseOf(r.year) > 0);
  // Margin is worked out on the sales that have a recorded cost, so the team margin divides by that same base, not by all sales.
  const gpBase = withMargin.reduce((s, r) => s + baseOf(r.year), 0);
  const gp = r2(withMargin.reduce((s, r) => s + num(r.year.grossProfit), 0));
  return guardTeam({
    team: principal.teamName, lead: principal.label, financialYear: fy,
    basis: 'Posted invoices less credit notes, before GST, same basis as the Worthy dashboard.',
    members: rows,
    teamTotal: {
      people: principal.people.length, peopleWithSales: ok.length,
      revenue, orders: ok.reduce((s, r) => s + num(r.year.invoices), 0), credits: ok.reduce((s, r) => s + num(r.year.credits), 0),
      grossProfit: withMargin.length ? gp : null,
      marginPct: withMargin.length && gpBase > 0 ? r2((gp / gpBase) * 100) : null,
      marginNote: withMargin.length < ok.length ? 'Margin covers only the people whose costs are recorded.' : null,
      sameTimeLastYear: ok.length && ok.every((r) => r.sameTimeLastYear) ? r2(ok.reduce((s, r) => s + num(r.sameTimeLastYear.salesThen), 0)) : null,
    },
  }, principal.people);
}

async function teamAttention(principal, input) {
  const fy = fyArg(input);
  const rows = await Promise.all(principal.people.map(async (p) => {
    try {
      const plan = await runPersonTool(p, 'my_action_plan', { fy });
      return { person: p.label, asOf: plan.asOf, items: (plan.opportunities || []).slice(0, 3), note: plan.note };
    } catch { return { person: p.label, error: 'Could not be loaded right now.' }; }
  }));
  return guardTeam({
    team: principal.teamName, lead: principal.label, financialYear: fy,
    howToUse: 'Top items per person, each worked out from that person\'s own figures with the evidence shown. Do not add numbers that are not here. Use my_customer or my_customers with person for more detail.',
    members: rows,
  }, principal.people);
}

/** Sales and clearance for one person on the lead's team (or all of them). Only people on the team are ever read. */
async function repSalesTool(principal, input) {
  const period = periodOf(input || {});
  const who = String(input?.person ?? '').trim().toLowerCase();
  if (['team', 'all', 'everyone', 'my team'].includes(who)) {
    const members = [];
    for (const p of principal.people) members.push(await repSalesClearance(p, period));   // one after another: gentle on the shared reads
    return guardTeam({ team: principal.teamName, lead: principal.label, period, members }, principal.people);
  }
  const person = resolvePerson(principal, input?.person);
  return guard(await repSalesClearance(person, period), person);
}

/**
 * Entry point for the chat page and the rep connector. `principal` is the signed-in LEAD (from the signed
 * cookie or token). The tools answer for the lead or for one named person on the lead's own team, never anyone else.
 */
async function runRepToolInner(principal, name, input) {
  if (!principal || !Array.isArray(principal.people)) throw new Error('Unknown tool.');
  // Each role may call only its own tools: a lead cannot call account_sales, marketing cannot call any rep or team tool.
  if (!(principal.role === 'marketing' ? MARKETING_TOOL_NAMES : REP_TOOL_NAMES).has(name)) throw new Error('Unknown tool.');
  if (principal.role === 'marketing') return runMarketingTool(principal, name, input);
  if (name === 'my_profile') {
    return guardTeam({
      person: principal.label,
      role: 'Team lead',
      team: principal.teamName,
      teamMembers: principal.members.map((m) => ({ person: m.label, system: systemLabel(m) })),
      yourOwnSales: principal.self ? { person: principal.self.label, system: systemLabel(principal.self) } : 'You have no sales of your own in this view.',
      financialYear: nzFinancialYear(),
      scope: 'You can see your own sales and, for each person on your team, their sales, customers, best sellers, margin and debtors, plus team totals. Nobody outside your team.',
    }, principal.people.concat(principal.self ? [] : [{ label: principal.label }]));
  }
  if (name === 'team_overview') return teamOverview(principal, input);
  if (name === 'rep_sales') return repSalesTool(principal, input);
  if (name === 'team_attention') return teamAttention(principal, input);
  if (name === 'team_product_gaps') return guardTeam(await findProductGaps(principal.people), principal.people);
  if (name === 'product_cost') {
    // Only the system(s) the lead's team uses are searched: a team that sells from Ostendo never sees Odoo costs.
    return guardTeam(await findProductCosts(principal.people, String(input?.name ?? '').slice(0, 80)), principal.people);
  }
  const person = resolvePerson(principal, input?.person);
  return runPersonTool(person, name, input);
}

/** One named person's own answer. `rep` here is always a single person from the lead's team (see resolvePerson). */
async function runPersonTool(rep, name, input) {
  if (name === 'my_profile') {
    return guard({
      rep: rep.label,
      system: systemLabel(rep),
      financialYear: nzFinancialYear(),
      scope: 'Their own sales and the debtors of their own customers.',
    }, rep);
  }
  if (name === 'my_sales') {
    await ensureTargets();   // targets changed on the dashboard (lib/repTargets.js)
    const fy = fyArg(input);
    const payload = rep.system === 'north' ? (await readFY(NORTH_CID, fy)).payload : await southPayload(fy);
    if (payload?.error) throw new Error('Your figures could not be loaded right now. Try again shortly.');
    return guard(projectSales(payload, rep, fy), rep);
  }
  if (name === 'my_action_plan') {
    await ensureTargets();
    const fy = fyArg(input);
    const salesPayload = rep.system === 'north' ? (await readFY(NORTH_CID, fy)).payload : await southPayload(fy);
    if (salesPayload?.error) throw new Error('Your figures could not be loaded right now. Try again shortly.');
    const [customers, products, crossSell, debtorsPayload] = await Promise.all([
      getCustomers(rep, fy), getBestSellers(rep, fy), getCrossSell(rep, fy).catch(() => null), readDebtors(rep.system === 'north' ? NORTH_CID : 'south').catch(() => null),
    ]);
    return guard(buildActionPlan({
      rep, sales: projectSales(salesPayload, rep, fy), customers, products, crossSell,
      debtors: debtorsPayload && !debtorsPayload.error ? projectDebtors(debtorsPayload, rep) : null,
    }), rep);
  }
  if (name === 'my_customer') {
    const n = String(input?.name ?? '').trim().slice(0, 80);
    if (!n) throw new Error('Tell me which customer you mean.');
    const fy = fyArg(input);
    const debtorsPayload = await readDebtors(rep.system === 'north' ? NORTH_CID : 'south').catch(() => null);
    const debtors = debtorsPayload && !debtorsPayload.error ? projectDebtors(debtorsPayload, rep) : null;
    return guard(await getCustomerDetail(rep, fy, n, debtors), rep);
  }
  if (name === 'my_cross_sell') return guard(await getCrossSell(rep, fyArg(input)), rep);
  if (name === 'my_best_sellers') return guard(await getBestSellers(rep, fyArg(input)), rep);
  if (name === 'my_customers') return guard(await getCustomers(rep, fyArg(input)), rep);
  if (name === 'my_recent_orders') return guard(await getRecent(rep, fyArg(input)), rep);
  // my_debtors
  const payload = await readDebtors(rep.system === 'north' ? NORTH_CID : 'south');
  if (payload?.error || payload?.ok === false) throw new Error('Debtors could not be loaded right now. Try again shortly.');
  return guard(projectDebtors(payload, rep), rep);
}

// Only these messages (our own, written for the rep) may reach the person or the AI. Anything else, such as a raw
// Odoo or Ostendo error with table names or SQL in it, is logged on the server and replaced with a plain sentence.
const SAFE_MESSAGE = /^(fy must be|months must be|by must be|system must be|days must be|quietDays must|minSpend must|targetMarginPct must|Give me the products|Cost at most|Each product|Each product's system must|Each quantity|That financial year|Tell me which group|Tell me which account|Dates must|Unknown tool|Your figures could not|Debtors could not|Tell me which customer|Say which team member|"[^"]{0,40}" (is not on your team|matches more than one)|Could not match your account)/;

export async function runRepTool(principal, name, input) {
  try {
    return await runRepToolInner(principal, name, input);
  } catch (e) {
    const msg = String(e?.message || '');
    if (SAFE_MESSAGE.test(msg)) throw e;
    console.error(JSON.stringify({ evt: 'rep_tool_error', lead: principal?.key, tool: String(name), blocked: msg.startsWith('Blocked:'), why: msg.slice(0, 300) }));
    throw new Error(msg.startsWith('Blocked:') ? 'That answer was held back as a precaution. Please ask in a different way.' : 'That could not be loaded right now. Try again shortly.');
  }
}
