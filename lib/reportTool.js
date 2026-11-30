/**
 * The chat / connector tool get_dashboard_report (1 Dec 2026): any of the dashboard's own reports that the other tools do
 * not cover, read from the dashboard's own routes AS THE PERSON ASKING (their session, their menus), so the answer is the
 * exact figure their page shows and a menu hidden from them stays hidden (middleware.js blocks its route). Each report also
 * needs its question area switched on (lib/aiScope.js). Kishan, 1 Dec: "whatever he asks must be accurate".
 */
import { signSession } from './auth.js';
import { accessFor } from './access.js';

const ORIGIN = process.env.DASHBOARD_ORIGIN || 'https://worthy-digital-dashboard.vercel.app';
const CO = { north: '4', oceania: '1' };
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const nzToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date());
const fyNow = () => { const t = nzToday(); return Number(t.slice(5, 7)) >= 4 ? Number(t.slice(0, 4)) : Number(t.slice(0, 4)) - 1; };

/* report -> [question area, how to build its dashboard address, what it is] */
export const REPORTS = {
  credit_notes: ['sales', (i) => (i.company === 'south' ? `/api/ostendo/credits?fy=${i.fy}` : `/api/odoo/credits?company=${CO[i.company] || '4'}&fy=${i.fy}`), 'Credit notes for a company and financial year: by month, kind, reason and who raised them.'],
  stock_value: ['products', (i) => `/api/stock-value?store=${i.store || 'worthy'}`, 'Stock on hand and its value (store worthy, luxe or nova).'],
  stock_states: ['products', () => '/api/stock-states', 'Stock by state: in stock, low, out of stock, no movement.'],
  short_dated: ['products', () => '/api/short-dated', 'Stock close to its best-before or expiry date.'],
  sister_sales: ['sales', (i) => `/api/sister-sales?from=${i.from}&to=${i.to}`, 'Sales between the sister companies (Worthy Products North, South and Worthy Oceania) for a period.'],
  rep_targets: ['reps', () => '/api/targets', 'Sales reps\' targets.'],
  customer_margin: ['margin', (i) => `/api/customer-margin?company=${i.company === 'south' ? 'south' : CO[i.company] || '4'}&period=${encodeURIComponent(i.period)}`, 'Margin by customer for a company and period: who lifts and who drags the margin.'],
  margin_mix: ['margin', (i) => `/api/margin-mix?company=${CO[i.company] || '4'}&period=${encodeURIComponent(i.period)}`, 'What sets the margin for a company and period (Odoo companies): kinds of sale and their share.'],
  online_margin: ['margin', (i) => `/api/online-margin?site=${i.site || 'all'}&from=${i.from}&to=${i.to}`, 'Margin on online store orders (worthyproducts.nz, dutchrusk.co.nz) for a period.'],
  weekly_summary: ['sales', () => '/api/summary', 'This week\'s summary across the companies, as on the Overview.'],
  online_summary: ['web', () => '/api/summary?kind=ecom', 'Online sales summary across the shops.'],
};

function trim(v, depth = 0) {
  if (depth > 7) return v;
  if (Array.isArray(v)) return v.slice(0, 60).map((x) => trim(x, depth + 1));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) if (!/^(builtAt|debug|raw)$/i.test(k)) o[k] = trim(x, depth + 1); return o; }
  return v;
}

export async function dashboardReport(scope, input = {}) {
  const name = String(input.report || '');
  const r = REPORTS[name];
  if (!r) throw new Error(`report must be one of: ${Object.keys(REPORTS).join(', ')}.`);
  const [area, build, what] = r;
  if (!scope?.on?.has(area)) throw new Error('That report is not switched on for you. Ask management if you should have it.');
  if (!scope.person) throw new Error('This report needs a named sign-in. Disconnect and connect the connector again.');
  const today = nzToday();
  const i = {
    company: ['north', 'south', 'oceania'].includes(input.company) ? input.company : 'north',
    fy: Number.isInteger(input.fy) ? input.fy : fyNow(),
    store: ['worthy', 'luxe', 'nova'].includes(input.store) ? input.store : 'worthy',
    site: ['all', 'worthyproducts', 'dutchrusk'].includes(input.site) ? input.site : 'all',
    to: isDay(input.to) ? input.to : today,
    from: isDay(input.from) ? input.from : `${fyNow()}-04-01`,
    period: String(input.period || `fy:${Number.isInteger(input.fy) ? input.fy : fyNow()}`),
  };
  if (name === 'margin_mix' && i.company === 'south') throw new Error('margin_mix is for north and oceania; for South use customer_margin with company south.');
  const a = await accessFor(scope.person).catch(() => ({}));
  const cookie = await signSession(scope.base, scope.person, Number(a?.sv) || 0);
  const res = await fetch(`${ORIGIN}${build(i)}`, { headers: { cookie: `worthy_auth=${cookie}` }, cache: 'no-store', signal: AbortSignal.timeout(55000) });
  const j = await res.json().catch(() => ({ error: `The dashboard answered ${res.status}` }));
  if (!res.ok || j?.error) throw new Error(j?.error || `The dashboard answered ${res.status}`);
  return { report: name, about: what, asked: i, figures: trim(j) };
}
