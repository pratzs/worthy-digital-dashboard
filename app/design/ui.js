"use client";

/**
 * Worthy design kit: the parts every page is built from (26 Nov 2026). Same look as the Command Center.
 *
 * Rules (Pratham, 26 Nov 2026):
 * - Three colours only: off-white page (about 60%), ink (about 30%), orange accent (about 10%). No green, red, violet or
 *   brand blues. Rising figures are ink with a drawn triangle, falling ones are the accent.
 * - Infographics first, numbers always beside them. Order by importance and by how figures relate (visits, then orders,
 *   then sales).
 * - Every card title has an icon from app/design/icons.js that fits it.
 * - Every table or card that covers a period shows its dates (Range).
 * - No explanation notes, no emoji, no arrow characters, no em dashes.
 * - Only show what is verified: never add figures that are measured differently, say "none recorded before" rather than
 *   "was 0" when there was no data, leave out what cannot be added up honestly.
 */
import { useEffect, useState } from "react";
import u from "./ui.module.css";
import { Icon } from "./icons";

export { Icon };
export const ui = u;

// Colours for charts (recharts takes plain values, not CSS variables)
export const COLORS = { page: "#f5f4ef", card: "#fbfaf7", ink: "#141614", ink2: "#4a4f4b", mute: "#676d68", line: "rgba(30,25,15,0.08)", accent: "#FF5A36", yellow: "#F5C443", green: "#3DBE7A", purple: "#9466F0", inkSoft: "rgba(20,22,20,0.28)", inkFaint: "rgba(20,22,20,0.12)" };

// ── formatting ──
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const n0 = (v) => (v === null || v === undefined || Number.isNaN(v) ? "-" : Math.round(v).toLocaleString("en-NZ"));
export const money = (v) => (v === null || v === undefined ? "-" : `${v < 0 ? "-" : ""}$${Math.abs(Math.round(v)).toLocaleString("en-NZ")}`);
export const moneyShort = (v) => {
  if (v === null || v === undefined) return "-";
  const a = Math.abs(v), sign = v < 0 ? "-" : "";
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}m`;
  if (a >= 1e4) return `${sign}$${(a / 1e3).toFixed(1)}k`;
  return `${sign}$${Math.round(a).toLocaleString("en-NZ")}`;
};
export const short = (v) => (v === null || v === undefined ? "-" : Math.abs(v) >= 10000 ? `${(v / 1000).toFixed(1)}k` : n0(v));
export const pct = (v, dp = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "-" : `${(v * 100).toFixed(dp)}%`);
export const monthLabel = (ym) => { const [y, m] = String(ym).split("-"); return `${MONTHS[Number(m) - 1]} ${String(y).slice(2)}`; };
export const dShort = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : ""; };
export const dLong = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : ""; };

// ── structure ──
export const Card = ({ children, className = "", style, ...rest }) => <section className={`${u.card} ${className}`} style={style} {...rest}>{children}</section>;
export const CardHead = ({ icon, title, children }) => (
  <div className={u.cardHead}>
    <h2 className={u.cardTitle}>{icon && <span className={u.titleIcon}><Icon n={icon} size={15} /></span>}{title}</h2>
    {children && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>{children}</div>}
  </div>
);
export const Mini = ({ icon, children }) => <div className={u.miniHead}>{icon && <Icon n={icon} size={13} />}{children}</div>;
export const Range = ({ children }) => (children ? <span className={u.tag}><Icon n="calendar" size={11} />{children}</span> : null);
/** A call to action whose label turns into the win it brings when hovered or focused (27 Nov 2026). Both texts share one
 *  space, so the button never changes size or moves anything. Touch screens keep the plain label. */
export const Win = ({ children, win }) => (
  <span className="ctaSwap"><span className="ctaT">{children}</span>{win && <span className="ctaW" aria-hidden="true">{win}</span>}</span>
);
/** Secondary detail, folded away (27 Nov 2026; docs/DESIGN-PLAYBOOK.md section 7). Closed by default but plain to see: a
 *  full-width header with icon, title, a one-line summary and a "Show" pill. The open state is remembered per browser
 *  (`id`). Children render only when open, so a folded table costs nothing. */
export function Fold({ id, icon, title, summary, children, defaultOpen = false }) {
  const key = `wdd-fold-v1:${id}`;
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => { try { const v = localStorage.getItem(key); if (v != null) setOpen(v === "1"); } catch { /* private window */ } }, [key]);
  const flip = () => setOpen((o) => { try { localStorage.setItem(key, o ? "0" : "1"); } catch { /* private window */ } return !o; });
  return (
    <div className={u.fold}>
      <button type="button" className={u.foldHead} onClick={flip} aria-expanded={open}>
        {icon && <span className={u.foldIcon}><Icon n={icon} size={14} /></span>}
        <span className={u.foldTitle}>{title}</span>
        {summary && <span className={u.foldSum}>{summary}</span>}
        <span className={`${u.foldPill} ${open ? u.foldPillOn : ""}`}>{open ? "Hide" : "Show"}<Icon n="chev" size={13} style={{ transform: open ? "rotate(-90deg)" : "rotate(90deg)", transition: "transform .2s" }} /></span>
      </button>
      {open && <div className={u.foldBody}>{children}</div>}
    </div>
  );
}
export const Pill = ({ children, tone = "grey" }) => <span className={`${u.pill} ${tone === "dark" ? u.pillDark : tone === "accent" ? u.pillAccent : u.pillGrey}`}>{children}</span>;
export const Empty = ({ children = "None in this period" }) => <div className={u.empty}>{children}</div>;
export const Skeleton = ({ height = 160 }) => <div className={u.skeleton} style={{ height }} />;

// ── numbers ──
/** Change against the earlier figure. Up = ink, down = accent. `points` for rates (difference in percentage points). */
export function Trend({ now, before, points = false, invert = false }) {
  if (now === null || now === undefined || before === null || before === undefined) return null;
  let d, txt;
  if (points) { d = now - before; txt = `${Math.abs(d * 100).toFixed(1)} pts`; }
  else { if (!before) return null; d = (now - before) / before; if (!Number.isFinite(d)) return null; txt = `${Math.abs(d * 100).toFixed(1)}%`; }
  if (Math.abs(d) < 0.0005) return <span className={u.trend}>no change</span>;
  const bad = invert ? d > 0 : d < 0;
  return <span className={`${u.trend} ${bad ? u.trendDown : ""}`}><Icon n={d < 0 ? "tri-down" : "tri-up"} size={8} />{txt}</span>;
}
/** Same as Trend for a change already worked out as a percentage number (e.g. 12.3 for +12.3%). */
export function TrendPct({ value, invert = false }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  if (Math.abs(value) < 0.05) return <span className={u.trend}>no change</span>;
  const bad = invert ? value > 0 : value < 0;
  return <span className={`${u.trend} ${bad ? u.trendDown : ""}`}><Icon n={value < 0 ? "tri-down" : "tri-up"} size={8} />{Math.abs(Math.round(value * 10) / 10)}%</span>;
}

/** Headline strip: up to four big figures. items = [{ label, value, icon, trend }] */
export const KpiStrip = ({ items }) => (
  <section className={u.kpis}>
    {items.map((k) => (
      <div key={k.label} className={u.kpi} onClick={k.onClick} role={k.onClick ? "button" : undefined} style={k.onClick ? { cursor: "pointer" } : undefined}>
        <div className={u.kpiTop}><div className={u.kpiNum} style={k.accent ? { color: "var(--orange-ink)" } : undefined}>{k.value ?? "-"}</div>{k.icon && <div className={u.chip}><Icon n={k.icon} size={15} /></div>}</div>
        <div className={u.kpiLabel}>{k.label} {k.trend}</div>
        {k.foot && <div className={u.statLabel} style={{ marginTop: 10 }}>{k.foot}</div>}
      </div>
    ))}
  </section>
);

/** A big number with its label and change. pair = [now, before]. */
export function Big({ value, label, pair, fmt = n0, points, accent, invert }) {
  return (
    <div className={u.stat}>
      <div className={u.statNum} style={accent ? { color: "var(--orange-ink)" } : undefined}>{value ?? (pair ? fmt(pair[0]) : "-")}</div>
      <div className={u.statLabel}>{label}</div>
      {pair && (pair[1] === 0 && pair[0] > 0
        ? <div style={{ marginTop: 4 }}><span className={u.was}>none recorded before</span></div>
        : pair[1] !== null && pair[1] !== undefined && <div style={{ marginTop: 4 }}><Trend now={pair[0]} before={pair[1]} points={points} invert={invert} /> <span className={u.was}>was {fmt(pair[1])}</span></div>)}
    </div>
  );
}
export const StatLine = ({ children, tight }) => <div className={`${u.statLine} ${tight ? u.statTight : ""}`}>{children}</div>;

// ── infographics ──
/** Bars by month (or any period). rows = [{ month: "2026-11" | label, value }]. The last bar is the accent.
 *  `partialTo` (ISO date): the last bar is a month still running, drawn hatched and labelled "to 26". */
export function MonthBars({ rows, k = "value", fmt = n0, labelOf, partialTo }) {
  if (!rows?.length) return null;
  const max = Math.max(1, ...rows.map((r) => Math.max(0, r[k] || 0)));
  const pm = /^(\d{4})-(\d{2})-(\d{2})/.exec(partialTo || "");
  /* Tap (or click, or Tab + Enter) a month to read its exact value: on a phone the values above the bars do not fit
     (27 Nov 2026). The last month is shown until another is picked. */
  const [sel, setSel] = useState(null);
  const labOf = (r) => (labelOf ? labelOf(r) : /^\d{4}-\d{2}/.test(String(r.month)) ? monthLabel(r.month).slice(0, 3) : String(r.month ?? r.label ?? ""));
  const shown = sel != null && rows[sel] ? sel : rows.length - 1;
  const sr = rows[shown];
  const srPart = shown === rows.length - 1 && pm;
  return (
    <div>
      <div className={u.mbReadout} aria-live="polite">
        <span>{labOf(sr)}{srPart ? `, 1 to ${Number(pm[3])} ${MONTHS[Number(pm[2]) - 1]}` : ""}</span><strong>{fmt === moneyShort ? money(sr[k]) : fmt(sr[k])}</strong>
      </div>
      <div className={u.monthBars} role="group" aria-label="Months">
        {rows.map((r, i) => {
          const lab = labOf(r);
          const last = i === rows.length - 1, part = last && pm;
          return (
            <button type="button" key={`${r.month ?? r.label}-${i}`} aria-pressed={shown === i} className={shown === i ? u.mbOn : ""}
              aria-label={`${lab}${part ? `, 1 to ${Number(pm[3])} ${MONTHS[Number(pm[2]) - 1]}` : ""}: ${fmt(r[k])}`} onClick={() => setSel(i)}>
              <b>{fmt === money || fmt === moneyShort ? moneyShort(r[k]) : short(r[k])}</b>
              {/* The bar sits in its own area, so its height follows the value; label room is the same in every column (30 Nov 2026) */}
              <div className={u.mbTrack}><i className={`${last ? u.hot : ""} ${part ? u.part : ""}`} style={{ height: `${Math.max(3, (Math.max(0, r[k] || 0) / max) * 100)}%` }} /></div>
              <span>{lab}{part && <em>to {Number(pm[3])}</em>}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── long tables ──
export const PAGE = 25;
/** Shows the first 25 rows of a long list with "Show 25 more" and "Show all". Totals must still be worked from the full
 *  list. `resetKey` goes back to the first 25 when filters or sorting change. Returns { shown, bar }. */
export function usePaged(rows, resetKey = "", step = PAGE) {
  const list = rows || [];
  const [st, setSt] = useState({ n: step, key: resetKey });
  const n = st.key === resetKey ? st.n : step;
  const shown = list.length > n ? list.slice(0, n) : list;
  const bar = <MoreRows total={list.length} n={n} step={step} onMore={() => setSt({ n: n + step, key: resetKey })} onAll={() => setSt({ n: Infinity, key: resetKey })} onLess={() => setSt({ n: step, key: resetKey })} />;
  return { shown, bar };
}
export function MoreRows({ total, n, step = PAGE, onMore, onAll, onLess }) {
  if (total <= step) return null;
  const shown = Math.min(n, total), left = total - shown;
  return (
    <div className={u.more}>
      <span>Showing {shown.toLocaleString("en-NZ")} of {total.toLocaleString("en-NZ")}</span>
      {left > 0 && <button type="button" className={`${u.btn} ${u.btnSmall}`} onClick={onMore}><Icon n="down" size={12} />Show {Math.min(step, left).toLocaleString("en-NZ")} more</button>}
      {left > step && <button type="button" className={`${u.btn} ${u.btnSmall}`} onClick={onAll}>Show all</button>}
      {left === 0 && onLess && <button type="button" className={`${u.btn} ${u.btnSmall}`} onClick={onLess}><Icon n="up" size={12} />Show first {step}</button>}
    </div>
  );
}
/** usePaged for places that cannot call a hook (render helpers): children(shownRows), then the bar. */
export function Paged({ rows, resetKey = "", step = PAGE, children }) {
  const { shown, bar } = usePaged(rows, resetKey, step);
  return <>{children(shown)}{bar}</>;
}

/** Ranked horizontal bars with value and share. The top row is the accent. */
/* oneLine (27 Nov 2026): each label on one line (full name on hover) with an optional small `sub` line under it, in a wider
   column, so long category and product names never wrap into rows of different heights. Off by default. */
/* switchable (30 Nov 2026, from Pratham's Dribbble reference): a List / Chart toggle in the corner. The list shows each
   item as a row pill (initials, name, value, share); the chart shows the same items as rounded pill columns with the
   initials riding the top of each bar. Switching makes the items pop into their new places one after another. Any ranked
   list can use it: <BarList switchable ... />. Its look is in app/design/look.css (sw* classes). */
const initialsOf = (s) => String(s || "?").replace(/[@#]/g, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
function SwitchBars({ rows, k, fmt, limit, labelKey, share, people }) {
  const [view, setView] = useState("list");
  const [gen, setGen] = useState(0);
  const list = rows.slice(0, limit);
  const total = rows.reduce((t, r) => t + Math.max(0, r[k] || 0), 0) || 1;
  const max = Math.max(1, ...list.map((r) => Math.max(0, r[k] || 0)));
  const flip = (v) => { if (v !== view) { setView(v); setGen((g) => g + 1); } };
  const pct = (r) => Math.round((Math.max(0, r[k] || 0) / total) * 100);
  return (
    <div>
      <div className={u.swTools}>
        <div className={u.swSeg} role="group" aria-label="Show as">
          <button type="button" aria-pressed={view === "list"} aria-label="Show as a list" title="List" onClick={() => flip("list")}><Icon n="menu" size={15} /></button>
          <button type="button" aria-pressed={view === "chart"} aria-label="Show as a chart" title="Chart" onClick={() => flip("chart")}><Icon n="bars" size={15} /></button>
        </div>
      </div>
      <div key={gen}>
        {view === "list" ? (
          <div className={u.swList}>
            {list.map((r, i) => (
              <div key={`${r[labelKey]}-${i}`} className={`${u.swRow} ${people ? "" : u.swRowPlain}`} style={{ animationDelay: `${i * 45}ms` }}>
                {/* Initials only for people (30 Nov 2026: "AT", "IT" on forecast lines meant nothing) */}
                {people && <span className={`${u.swBadge} ${i === 0 ? u.swBadgeTop : ""}`} aria-hidden="true">{initialsOf(r[labelKey])}</span>}
                <span className={u.swName} title={r[labelKey]}>{r[labelKey]}{r.sub && <small>{r.sub}</small>}</span>
                {/* A bar across the middle of the row, so a full-width card reads at a glance (30 Nov 2026) */}
                <span className={u.swBar}><i className={i === 0 ? u.swBarTop : ""} style={{ width: `${Math.max(2, (Math.max(0, r[k] || 0) / max) * 100)}%` }} /></span>
                <span className={u.swVal}>{fmt(r[k])}</span>
                {share && <span className={u.swPct}>{pct(r)}%</span>}
              </div>
            ))}
          </div>
        ) : (
          <div className={u.swChart} role="img" aria-label={list.map((r) => `${r[labelKey]} ${fmt(r[k])}`).join(", ")}>
            {list.map((r, i) => (
              <div key={`${r[labelKey]}-${i}`} className={u.swCol} style={{ animationDelay: `${i * 55}ms` }} title={`${r[labelKey]}: ${fmt(r[k])}`}>
                <div className={u.swTube}>
                  <div className={`${u.swFill} ${i === 0 ? u.swFillTop : ""}`} style={{ height: `${Math.max(16, (Math.max(0, r[k] || 0) / max) * 100)}%` }}>
                    {people && <span className={`${u.swBadge} ${i === 0 ? u.swBadgeTop : ""}`} aria-hidden="true">{initialsOf(r[labelKey])}</span>}
                  </div>
                </div>
                <div className={u.swVal}>{fmt(r[k])}</div>
                <div className={u.swName}>{r[labelKey]}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* Every ranked list gets the List / Chart switch and the row-pill look by default (30 Nov 2026): the same kind of list
   must look the same on every page. Pass switchable={false} only where a plain bar list is truly needed. */
export function BarList({ rows, k = "value", fmt = n0, limit = 6, caps = false, share = true, labelKey = "name", oneLine = false, switchable = true, people = false }) {
  if (!rows?.length) return <Empty />;
  if (switchable) return <SwitchBars rows={rows} k={k} fmt={fmt} limit={limit} labelKey={labelKey} share={share} people={people} />;
  const list = rows.slice(0, limit);
  const total = rows.reduce((t, r) => t + Math.max(0, r[k] || 0), 0) || 1;
  const max = Math.max(1, ...list.map((r) => Math.max(0, r[k] || 0)));
  return (
    <div className={u.bars}>
      {list.map((r, i) => (
        <div key={`${r[labelKey]}-${i}`} className={`${u.barRow} ${oneLine ? u.barRowWide : ""}`}>
          {oneLine
            ? <span style={{ minWidth: 0 }} title={r[labelKey]}><span className={u.barLabel}>{r[labelKey]}</span>{r.sub && <span className={u.barSub}>{r.sub}</span>}</span>
            : <span style={{ overflowWrap: "anywhere", textTransform: caps ? "capitalize" : "none" }}>{r[labelKey]}</span>}
          <div className={u.barTrack}><div className={`${u.barInk} ${i === 0 ? u.barAccent : ""}`} style={{ width: `${(Math.max(0, r[k] || 0) / max) * 100}%` }} /></div>
          <span className={u.num}>{fmt(r[k])}{share && <> <span className={u.was}>{Math.round((Math.max(0, r[k] || 0) / total) * 100)}%</span></>}</span>
        </div>
      ))}
    </div>
  );
}

/* What moves a figure (30 Nov 2026, Margin page): each item a row pill with a bar from a centre line, red to the left
   where it pulls the figure down, green to the right where it lifts it, and its effect as a pill. Click a row to open its
   detail. rows: [{ key, label, sub, pull, detail: [[label, value], ...] }] where pull > 0 LOWERS the figure (in points).
   Sorted by size of effect. Look: app/design/look.css (pb* classes). */
export function PullBars({ rows, limit = 8, unit = "pts" }) {
  const [open, setOpen] = useState(null);
  const list = (rows || []).filter((r) => r.pull != null && Math.abs(r.pull) >= 0.05).sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull)).slice(0, limit);
  if (!list.length) return <Empty />;
  const max = Math.max(...list.map((r) => Math.abs(r.pull)), 0.1);
  return (
    <div className={u.pbList}>
      {list.map((r, i) => {
        const down = r.pull > 0, w = (Math.abs(r.pull) / max) * 50, on = open === r.key;
        return (
          <div key={r.key} className={`${u.pbRow} ${on ? u.pbOpen : ""}`} style={{ animationDelay: `${i * 40}ms` }}>
            <button type="button" className={u.pbHead} aria-expanded={on} onClick={() => setOpen(on ? null : r.key)}>
              <span className={u.pbLabel}>{r.label}{r.sub && <small>{r.sub}</small>}</span>
              <span className={u.pbTrack} aria-hidden="true">
                <i className={down ? u.pbDown : u.pbUp} style={down ? { right: "50%", width: `${w}%` } : { left: "50%", width: `${w}%` }} />
                <b />
              </span>
              <span className={`${u.pbVal} ${down ? u.pbValDown : u.pbValUp}`}>{down ? "−" : "+"}{Math.abs(r.pull).toFixed(1)} {unit}</span>
            </button>
            {on && r.detail?.length > 0 && (
              <div className={u.pbDetail}>{r.detail.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* Progress to a goal as a segmented arc (30 Nov 2026, from Pratham's reference "Sales Performance"): rounded segments fill
   left to right, green when on pace and red when behind; the rest hatched. The big % and a short label sit in the middle.
   value is 0..1 (capped at 1 for the arc; the % shows the true figure). Look: app/design/look.css (sg* classes). */
export function SegGauge({ value = 0, good = true, label = "", segments = 14, size = 280 }) {
  const v = Math.max(0, value || 0), filled = Math.round(Math.min(1, v) * segments);
  /* Rounded capsules standing along an arc a little wider than a half circle (as the reference), clear gaps between;
     filled ones in green (on pace) or red (behind), stepping slightly lighter along the arc; the rest hatched with an outline. */
  const cx = 130, cy = 120, Rm = 90, L = 36, span = Math.PI * 1.06, start = Math.PI + (span - Math.PI) / 2;
  const step = span / segments, W = Rm * step * 0.86;   // wide blocks with small gaps, like the reference
  return (
    <div className={u.sgWrap} style={{ maxWidth: size }}>
      <svg viewBox="0 0 260 150" role="img" aria-label={`${Math.round(v * 100)}% ${label}`}>
        <defs>
          <pattern id="sgHatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#fff" /><line x1="0" y1="0" x2="0" y2="5" stroke="rgba(20,22,20,.13)" strokeWidth="2" /></pattern>
        </defs>
        {Array.from({ length: segments }, (_, i) => {
          const a = start - (i + 0.5) * step, deg = 90 - (a * 180) / Math.PI;
          const x = cx + Rm * Math.cos(a), y = cy - Rm * Math.sin(a);
          const on = i < filled;
          return (
            <rect key={i} x={x - W / 2} y={y - L / 2} width={W} height={L} rx={W * 0.3}
              transform={`rotate(${deg.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)})`}
              className={on ? (good ? u.sgOnGood : u.sgOnBad) : u.sgOff}
              style={on ? { opacity: 1 - (i / Math.max(1, segments)) * 0.35, animationDelay: `${i * 40}ms` } : undefined} />
          );
        })}
      </svg>
      <div className={u.sgCentre}><b>{Math.round(v * 100)}%</b><span>{label}</span></div>
    </div>
  );
}

/* Small figure tiles in the reference's style: a short label on top with a change pill at the top right, the figure below.
   items: [{ label, value, pill, tone: "up" | "down" | "flat" }]. */
export function PillTiles({ items, columns = 2 }) {
  return (
    <div className={u.ptGrid} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {items.filter(Boolean).map((t) => (
        <div key={t.label} className={u.ptTile}>
          <div className={u.ptTop}><span>{t.label}</span>{t.pill && <em className={t.tone === "down" ? u.ptDown : t.tone === "up" ? u.ptUp : u.ptFlat}>{t.pill}</em>}</div>
          <b>{t.value}</b>
        </div>
      ))}
    </div>
  );
}

/** Ring split: the biggest part in the accent, the rest in ink at falling strength. */
export function Ring({ rows, k = "value", labelKey = "name", fmt = n0, size = 120 }) {
  const list = (rows || []).filter((r) => (r[k] || 0) > 0);
  const total = list.reduce((t, r) => t + r[k], 0);
  if (!total) return <Empty />;
  const R = 34, C = 2 * Math.PI * R;
  const lens = list.map((r) => (r[k] / total) * C);
  const offs = lens.map((_, i) => lens.slice(0, i).reduce((t, v) => t + v, 0));
  return (
    <div className={u.ringWrap}>
      <svg viewBox="0 0 90 90" className={u.ring} style={{ width: size, height: size }} role="img" aria-label="Split">
        <circle cx="45" cy="45" r={R} fill="none" stroke="rgba(0,0,0,.05)" strokeWidth="11" />
        {list.map((r, i) => (
          <circle key={r[labelKey]} cx="45" cy="45" r={R} fill="none" stroke={SERIES[i] ?? SERIES[SERIES.length - 1]} strokeOpacity={1}
            strokeWidth="11" strokeDasharray={`${lens[i]} ${C - lens[i]}`} strokeDashoffset={-offs[i]} transform="rotate(-90 45 45)" />
        ))}
        <text x="45" y="49" textAnchor="middle" fontSize="13" fontWeight="300" fill="var(--ink)">{Math.round((list[0][k] / total) * 100)}%</text>
      </svg>
      <div className={u.ringLegend}>
        {list.map((r, i) => (
          <div key={r[labelKey]}><i style={{ background: SERIES[i] ?? SERIES[SERIES.length - 1] }} /><span>{r[labelKey]}</span><b>{fmt(r[k])}</b></div>
        ))}
      </div>
    </div>
  );
}

/** Figures that follow from each other, with what links each step (a rate, an average). steps = [{ label, value, pair, link, accent }] */
export function Chain({ steps, compact = false }) {
  return (
    <div className={`${u.chain} ${compact ? u.chainCompact : ""}`}>
      {steps.map((st, i) => (
        <div key={st.label} className={u.chainStep}>
          {i > 0 && <div className={u.chainLink}><span>{st.link}</span><span className={u.chainArrow}><Icon n="move" size={16} /></span></div>}
          <div className={u.chainBox}>
            <div className={u.chainNum} style={st.accent ? { color: "var(--orange-ink)" } : undefined}>{st.value}</div>
            <div className={u.statLabel}>{st.label}</div>
            {st.pair && <div style={{ marginTop: 4 }}><Trend now={st.pair[0]} before={st.pair[1]} invert={st.invert} /></div>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** One bar split into parts (share of a total). parts = [{ name, value }] */
/* The reference's colours, one per part of a split (30 Nov 2026): orange-red, yellow, green, purple, then grey */
export const SERIES = ["var(--orange)", "var(--c-yellow)", "var(--c-green)", "var(--c-purple)", "rgba(20,22,20,.3)"];
export function ShareBar({ parts, fmt = moneyShort, colors }) {
  const total = parts.reduce((t, p) => t + Math.max(0, p.value || 0), 0);
  if (!total) return null;
  const tone = (i) => colors?.[i] ?? SERIES[i] ?? SERIES[SERIES.length - 1];   // colors: e.g. the companies' brand colours
  return (
    <div>
      <div className={u.shareBar}>{parts.map((p, i) => <i key={p.name} style={{ width: `${(Math.max(0, p.value || 0) / total) * 100}%`, background: tone(i) }} title={`${p.name}: ${fmt(p.value)}`} />)}</div>
      <div className={u.shareLegend}>{parts.map((p, i) => <span key={p.name}><i style={{ background: tone(i) }} />{p.name} {Math.round((Math.max(0, p.value || 0) / total) * 100)}% · {fmt(p.value)}</span>)}</div>
    </div>
  );
}

/** Progress towards a target: a thick track with the accent fill and the figures beside it. */
export function Progress({ value, target, fmt = moneyShort, label }) {
  const p = target > 0 ? Math.max(0, Math.min(1, value / target)) : 0;
  return (
    <div>
      {label && <div className={u.statLabel} style={{ marginBottom: 6 }}>{label}</div>}
      <div className={u.barTrack} style={{ height: 10 }}><div className={u.barAccent} style={{ height: "100%", width: `${p * 100}%`, borderRadius: 999 }} /></div>
      <div className={u.was} style={{ marginTop: 6 }}>{fmt(value)} of {fmt(target)} · {Math.round((target > 0 ? value / target : 0) * 100)}%</div>
    </div>
  );
}

/** The trend line on a main card (30 Nov 2026, Pratham's reference): a smooth ink line with the latest point marked.
    Only drawn from a real series (three points or more); never a decoration. */
export function SparkLine({ values, accent = false, label }) {
  const v = (values || []).map((x) => (x == null || !Number.isFinite(Number(x)) ? null : Number(x)));
  const pts = v.map((y, i) => [i, y]).filter(([, y]) => y != null);
  if (pts.length < 3) return null;
  const W = 112, H = 40, P = 4;
  const ys = pts.map(([, y]) => y), lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const n = v.length - 1 || 1;
  const xy = pts.map(([i, y]) => [P + (i / n) * (W - 2 * P), H - P - ((y - lo) / span) * (H - 2 * P)]);
  let d = `M${xy[0][0].toFixed(1)},${xy[0][1].toFixed(1)}`;
  for (let k = 1; k < xy.length; k++) {
    const [x0, y0] = xy[k - 1], [x1, y1] = xy[k], mx = (x0 + x1) / 2;
    d += ` C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  const [lx, ly] = xy[xy.length - 1];
  return (
    <svg className={u.sparkLine} viewBox={`0 0 ${W} ${H}`} width={W} height={H} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={d} fill="none" stroke={accent ? "var(--orange)" : "var(--ink)"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r="3" fill={accent ? "var(--orange)" : "var(--ink)"} stroke="#fff" strokeWidth="1.5" />
    </svg>
  );
}

/** Small sparkline of bars (no labels), last `hot` bars in ink at full strength. */
export function Spark({ values, hot = 0 }) {
  const max = Math.max(1, ...values.map((v) => Math.max(0, v || 0)));
  return <div className={u.spark}>{values.map((v, i) => <i key={i} className={i >= values.length - hot ? u.hot : ""} style={{ height: `${Math.max(6, (Math.max(0, v || 0) / max) * 100)}%` }} />)}</div>;
}
