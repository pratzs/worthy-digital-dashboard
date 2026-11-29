"use client";
/* Monthly figures by company (30 Nov 2026, from Pratham's Dribbble reference "monthly value by platform"): the three
   businesses side by side each month. Pick a company and the card takes its colour: a side panel with its monthly
   averages, its bar in each month highlighted with its value, the other two in grey; hover any bar for its value.
   Sales, Margin and Orders switch the measure. Each company keeps the colour it has everywhere (sister company split):
   North orange-red, South (Dutch Rusk) yellow, Oceania green.
   Reads the same year figures the Overview reads (/api/odoo/fy and /api/ostendo/fy: shared saved copies, never a new
   Odoo read per viewer). Look: app/design/look.css (gc* classes). */
import { useEffect, useMemo, useState } from "react";
import { Card, ui as u, moneyShort, money } from "@/app/design/ui";

const COMPANIES = [
  { id: "worthy", name: "Worthy Products North", short: "North", initials: "N", color: "var(--orange)", text: "#fff", src: (fy) => `/api/odoo/fy?fy=${fy}&company=4` },
  { id: "luxe", name: "Worthy Products South", short: "South", initials: "S", color: "var(--c-yellow)", text: "var(--ink)", src: (fy) => `/api/ostendo/fy?fy=${fy}` },
  { id: "nova", name: "Worthy Oceania", short: "Oceania", initials: "O", color: "var(--c-green)", text: "#fff", src: (fy) => `/api/odoo/fy?fy=${fy}&company=1` },
];
const METRICS = [
  { id: "revenue", label: "Sales", fmt: moneyShort, full: money },
  { id: "marginPct", label: "Margin", fmt: (v) => (v == null ? "-" : `${Number(v).toFixed(1)}%`), full: (v) => (v == null ? "-" : `${Number(v).toFixed(1)}%`) },
  { id: "invoices", label: "Orders", fmt: (v) => (v == null ? "-" : Math.round(v).toLocaleString("en-NZ")), full: (v) => (v == null ? "-" : Math.round(v).toLocaleString("en-NZ")) },
];

export default function GroupCompare({ fy, active = "worthy", style }) {
  const [data, setData] = useState({});
  const [pick, setPick] = useState(COMPANIES.some((c) => c.id === active) ? active : "worthy");
  const [metric, setMetric] = useState("revenue");
  const [hover, setHover] = useState(null);
  useEffect(() => { if (COMPANIES.some((c) => c.id === active)) setPick(active); }, [active]);
  useEffect(() => {
    let stop = false;
    COMPANIES.forEach((c) => {
      fetch(c.src(fy), { cache: "no-store" }).then((r) => r.json()).then((j) => { if (!stop && j?.months) setData((d) => ({ ...d, [c.id]: j })); }).catch(() => {});
    });
    return () => { stop = true; };
  }, [fy]);

  const co = COMPANIES.find((c) => c.id === pick);
  const m = METRICS.find((x) => x.id === metric);
  const months = useMemo(() => {
    const base = (data.worthy || data.luxe || data.nova)?.months || [];
    return base.filter((x) => x.started !== false).map((x) => ({
      key: x.key, label: x.label, partial: x.complete === false,
      vals: COMPANIES.map((c) => (data[c.id]?.months || []).find((y) => y.key === x.key)?.[metric] ?? null),
    }));
  }, [data, metric]);
  const max = Math.max(1, ...months.flatMap((x) => x.vals.filter((v) => v != null)));
  const mine = (data[pick]?.months || []).filter((x) => x.started !== false && x.complete !== false);   // full months for averages
  const avg = (k) => (mine.length ? mine.reduce((t, x) => t + (x[k] || 0), 0) / mine.length : null);
  const avgMargin = (() => { const r = mine.reduce((t, x) => t + (x.revenue || 0), 0), g = mine.reduce((t, x) => t + (x.grossProfit || 0), 0); return r > 0 ? (g / r) * 100 : null; })();
  const idx = COMPANIES.findIndex((c) => c.id === pick);
  const loaded = Object.keys(data).length;

  return (
    <Card style={{ ...style, "--gc": co.color, "--gc-text": co.text }} aria-label="Monthly figures by company">
      <div className={u.gcHead}>
        <div className={u.gcWho}>
          <span className={u.gcBadge}>{co.initials}</span>
          <div style={{ minWidth: 0 }}>
            <div className={u.gcKicker}>Monthly {m.label.toLowerCase()} by company</div>
            <div className={u.seg} role="group" aria-label="Company">
              {COMPANIES.map((c) => <button key={c.id} type="button" className={pick === c.id ? u.segOn : ""} aria-pressed={pick === c.id} onClick={() => setPick(c.id)}>{c.short}</button>)}
            </div>
          </div>
        </div>
        <div className={u.seg} role="group" aria-label="Measure">
          {METRICS.map((x) => <button key={x.id} type="button" className={metric === x.id ? u.segOn : ""} aria-pressed={metric === x.id} onClick={() => setMetric(x.id)}>{x.label}</button>)}
        </div>
      </div>

      <div className={u.gcBody}>
        <aside className={u.gcPanel}>
          <div className={u.gcPanelLabel}>Average a month</div>
          <div className={u.gcPanelRows}>
            <div><span>Sales</span><b>{moneyShort(avg("revenue"))}</b></div>
            <div><span>Margin</span><b>{avgMargin == null ? "-" : `${avgMargin.toFixed(1)}%`}</b></div>
            <div><span>Orders</span><b>{avg("invoices") == null ? "-" : Math.round(avg("invoices")).toLocaleString("en-NZ")}</b></div>
          </div>
          <div className={u.gcPanelFoot}>{co.name} · {mine.length} full {mine.length === 1 ? "month" : "months"}</div>
        </aside>

        <div className={u.gcChart} role="img" aria-label={`${m.label} by month for the three companies`} onMouseLeave={() => setHover(null)}>
          {loaded === 0 && <div className={u.empty}>Reading the three companies</div>}
          {months.map((x) => (
            <div key={x.key} className={u.gcMonth}>
              <div className={u.gcBars}>
                {x.vals.map((v, i) => {
                  const on = i === idx, h = v == null ? 0 : Math.max(4, (Math.max(0, v) / max) * 100);
                  const show = on || hover === `${x.key}-${i}`;
                  return (
                    <div key={i} className={`${u.gcBar} ${on ? u.gcBarOn : ""}`} style={{ height: `${h}%` }}
                      onMouseEnter={() => setHover(`${x.key}-${i}`)} title={`${COMPANIES[i].name}, ${x.label}: ${m.full(v)}`}>
                      {show && v != null && <span className={`${u.gcTip} ${on ? u.gcTipOn : ""}`}>{m.fmt(v)}</span>}
                      <span className={u.gcDot} style={{ background: COMPANIES[i].color, color: COMPANIES[i].text }}>{COMPANIES[i].initials}</span>
                    </div>
                  );
                })}
              </div>
              <div className={u.gcLabel}>{x.label}{x.partial && <em> so far</em>}</div>
            </div>
          ))}
        </div>
      </div>
      <div className={u.gcLegend}>
        {COMPANIES.map((c) => <span key={c.id}><i style={{ background: c.color }} />{c.name}</span>)}
      </div>
    </Card>
  );
}
