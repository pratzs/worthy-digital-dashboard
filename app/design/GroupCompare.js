"use client";
/* The year by month for the company picked at the top (30 Nov 2026). Inspired by Pratham's Dribbble reference ("monthly
   value by platform"), but every card follows the picked company and shows only its own figures, so the comparison is
   this financial year against last year, month by month, never against the other companies.
   - The card takes the company's colour (North orange-red, South yellow, Oceania green): a side panel with its monthly
     averages and how they compare with last year.
   - Each month: this year's bar in the company colour with its value, last year's in grey; hover any bar for its value.
   - Sales, Margin (management only) and Orders switch the measure.
   Uses the year figures the page has already loaded (months[].prior is the same months a year earlier): no extra reads.
   Look: app/design/look.css (gc* classes). Replaces the old "Sales by month" + "Margin by month" pair (no repeated numbers). */
import { Lockable } from "@/app/design/Access";
import { useState } from "react";
import { Card, ui as u, moneyShort, money } from "@/app/design/ui";

// Each company in its own brand colour, with its own logo (30 Nov 2026: initials meant nothing)
const COLOUR = {
  worthy: { color: "var(--co-north)", text: "#fff", logo: "/logos/worthy-products-mark.png", alt: "Worthy Products" },
  luxe: { color: "var(--co-south)", text: "#fff", logo: "/logos/dutch-rusk.png", alt: "Dutch Rusk" },
  nova: { color: "var(--co-oceania)", text: "#fff", logo: "/logos/worthy-mark.png", alt: "Worthy" },
};
const pctFmt = (v) => (v == null ? "-" : `${Number(v).toFixed(1)}%`);
const intFmt = (v) => (v == null ? "-" : Math.round(v).toLocaleString("en-NZ"));
const METRICS = [
  { id: "revenue", label: "Sales", fmt: moneyShort, full: money },
  { id: "marginPct", label: "Margin", fmt: pctFmt, full: pctFmt, mgmt: true },
  { id: "invoices", label: "Orders", fmt: intFmt, full: intFmt },
];

function GroupCompareInner({ months = [], company = "worthy", name = "", range, loading = false, isMgmt = true, style }) {
  const [metric, setMetric] = useState("revenue");
  const [hover, setHover] = useState(null);
  const c = COLOUR[company] || COLOUR.worthy;
  const metrics = METRICS.filter((m) => isMgmt || !m.mgmt);
  const m = metrics.find((x) => x.id === metric) || metrics[0];
  const rows = months.filter((x) => x.started !== false).map((x) => ({
    key: x.key, label: x.label, partial: x.complete === false,
    now: x[m.id] ?? null, before: x.prior?.[m.id] ?? null,
  }));
  const max = Math.max(1, ...rows.flatMap((r) => [r.now, r.before].filter((v) => v != null && v > 0)));
  const full = months.filter((x) => x.started !== false && x.complete !== false);
  const sum = (arr, f) => arr.reduce((t, x) => t + (f(x) || 0), 0);
  const avg = (f) => (full.length ? sum(full, f) / full.length : null);
  const mg = (arr, rev, gp) => { const r = sum(arr, rev); return r > 0 ? (sum(arr, gp) / r) * 100 : null; };
  const panel = [
    { label: "Sales", now: avg((x) => x.revenue), before: avg((x) => x.prior?.revenue), fmt: moneyShort },
    // Margin on the same base as each month's own margin: profit over the sales that have a cost (marginRevenue), so the
    // average matches the bars (30 Nov 2026: it divided by all sales and read 17.7% against bars averaging 17.8%)
    // North and Oceania carry costedRevenue, South marginRevenue; months whose margin is withheld (no cost yet) are left out
    ...(isMgmt ? [{ label: "Margin", now: mg(full.filter((x) => x.grossProfit != null), (x) => x.marginRevenue ?? x.costedRevenue ?? x.revenue, (x) => x.grossProfit), before: mg(full.filter((x) => x.prior?.grossProfit != null), (x) => x.prior?.marginRevenue ?? x.prior?.costedRevenue ?? x.prior?.revenue, (x) => x.prior?.grossProfit), fmt: pctFmt, pts: true }] : []),
    { label: "Orders", now: avg((x) => x.invoices), before: avg((x) => x.prior?.invoices), fmt: intFmt },
  ];
  const change = (p) => {
    if (p.now == null || !p.before) return null;
    const d = p.pts ? p.now - p.before : ((p.now - p.before) / p.before) * 100;
    return { up: d >= 0, text: p.pts ? `${Math.abs(d).toFixed(1)} pts` : `${Math.abs(d).toFixed(1)}%` };
  };

  return (
    <Card style={{ ...style, "--gc": c.color, "--gc-text": c.text }} aria-label={`${name}: ${m.label.toLowerCase()} by month, this year and last`}>
      <div className={u.gcHead}>
        <div className={u.gcWho}>
          <span className={u.gcBadge}><img src={c.logo} alt={c.alt} /></span>
          <div style={{ minWidth: 0 }}>
            <div className={u.cardTitle}>{m.label} by month</div>
            <div className={u.gcKicker} style={{ margin: "4px 0 0" }}>{range}</div>
          </div>
        </div>
        <div className={u.seg} role="group" aria-label="Measure">
          {metrics.map((x) => <button key={x.id} type="button" className={m.id === x.id ? u.segOn : ""} aria-pressed={m.id === x.id} onClick={() => setMetric(x.id)}>{x.label}</button>)}
        </div>
      </div>

      <div className={u.gcBody}>
        <aside className={u.gcPanel}>
          <div className={u.gcPanelLabel}>Average a month</div>
          <div className={u.gcPanelRows}>
            {panel.map((p) => { const ch = change(p); return (
              <div key={p.label}><span>{p.label}</span><b>{p.fmt(p.now)}</b>{ch && <em className={u.gcChange}>{ch.up ? "▲" : "▼"} {ch.text} on last year</em>}</div>
            ); })}
          </div>
          <div className={u.gcPanelFoot}>{full.length > 1 ? `${full[0].label} to ${full[full.length - 1].label}` : full[0]?.label || ""}{full.length ? ", full months" : ""}</div>
        </aside>

        <div className={u.gcChart} role="img" aria-label={`${m.label} by month, this year against last year`} onMouseLeave={() => setHover(null)}>
          {!rows.length && <div className={u.empty}>{loading ? "Loading" : "No sales yet"}</div>}
          {rows.map((r) => (
            <div key={r.key} className={u.gcMonth}>
              <div className={u.gcBars}>
                {[["now", r.now], ["before", r.before]].map(([w, v]) => {
                  const on = w === "now", h = v == null ? 0 : Math.max(4, (Math.max(0, v) / max) * 100);
                  const show = on || hover === `${r.key}-${w}`;
                  return (
                    <div key={w} className={`${u.gcBar} ${on ? u.gcBarOn : ""}`} style={{ height: `${h}%` }}
                      onMouseEnter={() => setHover(`${r.key}-${w}`)} title={`${r.label}, ${on ? "this year" : "last year"}: ${m.full(v)}`}>
                      {show && v != null && <span className={`${u.gcTip} ${on ? u.gcTipOn : ""}`}>{m.fmt(v)}</span>}
                    </div>
                  );
                })}
              </div>
              <div className={u.gcLabel}>{r.label}{r.partial && <em> so far</em>}</div>
            </div>
          ))}
        </div>
      </div>
      <div className={u.gcLegend}>
        <span><i style={{ background: c.color }} />This year</span>
        <span><i style={{ background: "rgba(20,22,20,.14)" }} />Last year, same months</span>
      </div>
    </Card>
  );
}

/* Locked for this person by management (Users page): title only, under a frosted lock (app/design/Access.js) */
export default function GroupCompare(props) {
  return <Lockable id="overview.year" title="Sales by month" icon="bars" style={props.style || { margin: "14px 0" }}><GroupCompareInner {...props} /></Lockable>;
}
