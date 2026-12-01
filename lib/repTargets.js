/* Rep sales targets (monthly budgets and target gross-profit %) for the FINANCIAL year (April to March), ex GST.
 *
 * The figures are NOT in this repository (it is public) and not in any browser bundle. They live in the
 * REP_TARGETS_JSON environment variable on the server, as a JSON array of
 *   { rep, fy, targetGpPct, sheetTotal, sheetGp, monthly: { 'YYYY-MM': dollars }, company?: 'south' }
 * (company is 'north' unless an entry says 'south'). The Overview "Sales vs Target" table reads them through the
 * dashboard-login-only /api/targets; the rep assistant reads them here, on the server, and a lead only ever gets
 * the targets of the people on their own team. With the variable missing, no targets are shown anywhere.
 */
export { fyTargetOf } from './repTargetMath.js';

function load() {
  try { const v = JSON.parse(process.env.REP_TARGETS_JSON || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export const REP_TARGETS = load();

/* Changes made on the dashboard (2 Dec 2026: Ravi's margin target to 20%): kept in Upstash on top of REP_TARGETS_JSON,
   applied to the same list everything reads (the Sales vs Target table, the rep assistant, the AI), so one change is
   known everywhere at once with no redeploy. Only the target margin % is changed here; the target gross profit $ is worked
   out again from it (sheetTotal x %), as the sheet itself does. Read again at most once a minute. */
import { run } from './access.js';
const BASE = REP_TARGETS.map((t) => ({ ...t, monthly: { ...(t.monthly || {}) } }));
const OVERRIDE_KEY = 'targets:overrides:v1';
const keyOf = (t) => `${t.rep}|${t.fy}|${t.company === 'south' ? 'south' : 'north'}`;
let loadedAt = 0;
export async function ensureTargets({ fresh = false } = {}) {
  if (!fresh && Date.now() - loadedAt < 60000) return REP_TARGETS;
  let o = {};
  try { const all = (await run(['HGETALL', OVERRIDE_KEY])) || []; for (let i = 0; i < all.length; i += 2) o[all[i]] = JSON.parse(all[i + 1]); } catch { o = {}; }
  const next = BASE.map((t) => {
    const x = o[keyOf(t)];
    if (!x || !Number.isFinite(x.targetGpPct)) return { ...t };
    return { ...t, targetGpPct: x.targetGpPct, sheetGp: Math.round(t.sheetTotal * x.targetGpPct) / 100, changedBy: x.by || null, changedAt: x.at || null };
  });
  REP_TARGETS.splice(0, REP_TARGETS.length, ...next);
  loadedAt = Date.now();
  return REP_TARGETS;
}
export async function setTargetGpPct({ rep, fy, company, pct, by }) {
  const t = BASE.find((x) => x.rep === rep && x.fy === Number(fy) && (x.company === 'south') === (company === 'south'));
  if (!t) throw new Error(`No target for ${rep} in FY${String(fy).slice(2)} (${company === 'south' ? 'Worthy Products South' : 'Worthy Products North'})`);
  const p = Number(pct);
  if (!Number.isFinite(p) || p <= 0 || p >= 100) throw new Error('The margin target must be a percentage between 0 and 100');
  await run(['HSET', OVERRIDE_KEY, keyOf(t), JSON.stringify({ targetGpPct: Math.round(p * 10) / 10, by: by || null, at: new Date().toISOString(), was: t.targetGpPct })]);
  return ensureTargets({ fresh: true });
}
