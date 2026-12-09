"use client";
/* Rebates given to customers, Dutch Rusk (lib/southRebates.js, /api/rebates). Management only: the route turns everyone else
   away and then this card shows nothing. Accrued = the agreed rate x the customer's sales as the sales happen (what the margin
   uses); posted = what Ostendo holds. Each rebate shows who created it, and anything worth a second look is marked. */
import { Lockable } from "@/app/design/Access";
import React, { useEffect, useState } from "react";
import { Fold, Card, CardHead, Mini, Range, Skeleton, money, dLong, dShort, ui as u } from "@/app/design/ui";
import { Icon } from "@/app/design/icons";

const pctTxt = (v) => (v === null || v === undefined ? "-" : `${v}%`);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (k) => `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
const monthEnd = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const KIND = { duplicate: "Possible duplicate, to confirm", late: "Created late", reversed: "Reversed" };

function RebatesInner({ month, fy, range = null, defaultMode = "month" }) {
  const [mode, setMode] = useState(defaultMode);
  const from = range ? range.from : mode === "month" ? `${month}-01` : `${fy}-04-01`;
  const to = range ? range.to : mode === "month" ? monthEnd(month) : `${fy + 1}-03-31`;
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let stop = false;
    setD(null); setErr("");
    fetch(`/api/rebates?company=south&from=${from}&to=${to}`, { cache: "no-store" })
      .then(async (r) => { if (r.status === 401 || r.status === 403) { if (!stop) setHidden(true); return null; } const j = await r.json(); if (!r.ok) throw new Error(j.error || `Error ${r.status}`); return j; })
      .then((j) => { if (!stop && j) setD(j); })
      .catch((e) => { if (!stop) setErr(String(e.message || e)); });
    return () => { stop = true; };
  }, [from, to]);
  if (hidden || !month) return null;

  /* Claims are posted after the sales that earned them, so posted against the agreed rate only means something over a long period */
  const longEnough = d ? (Date.parse(d.to) - Date.parse(d.from)) / 86400000 >= 90 : false;
  const flagged = d ? d.documents.filter((x) => x.flags.some((f) => f.kind !== "reversed")) : [];
  /* Earned (to the end of the last complete month) less posted: only a real gap, not the month in progress, and not under 5% of what was earned */
  const isOff = (c) => longEnough && c.ratePct != null && Math.abs(c.toClaim) >= Math.max(500, 0.05 * c.earnedClosed);
  const offRate = d ? d.customers.filter(isOff) : [];
  const upTo = d ? dShort(d.closedTo) : "";
  return (
    <Card style={{ marginTop: 14 }} aria-label="Rebates">
      <CardHead icon="percent" title="Rebates">
        {!range && <div className={u.seg} role="group" aria-label="Period">
          <button type="button" className={mode === "month" ? u.segOn : ""} aria-pressed={mode === "month"} onClick={() => setMode("month")}>Selected month</button>
          <button type="button" className={mode === "fy" ? u.segOn : ""} aria-pressed={mode === "fy"} onClick={() => setMode("fy")}>Year so far</button>
        </div>}
        {d && <Range>{dLong(d.from)} to {dLong(d.to)}</Range>}
      </CardHead>
      {err && !d && <div className={u.empty}>Could not read Ostendo: {err}</div>}
      {!d && !err && <Skeleton height={220} />}
      {d && (
        <>
          <div className={u.miniTiles} style={{ marginBottom: 22 }}>
            <div className={`${u.stat} ${u.miniTile} ${u.miniTileLead}`}><div className={u.statNum}>{money(d.accrued)}</div><div className={u.statLabel}>Rebates earned by customers · {pctTxt(d.pct)} of {money(d.sales)} sales</div></div>
            <div className={`${u.stat} ${u.miniTile}`}><div className={u.statNum}>{money(d.posted)}</div><div className={u.statLabel}>Posted in Ostendo so far</div></div>
            <div className={`${u.stat} ${u.miniTile}`}><div className={u.statNum} style={{ }}>{money(d.toClaim)}</div><div className={u.statLabel}>Earned to {upTo}, less posted</div></div>
            <div className={`${u.stat} ${u.miniTile}`}><div className={u.statNum} style={{ color: flagged.length + offRate.length ? "var(--down)" : undefined }}>{flagged.length + offRate.length}</div><div className={u.statLabel}>Things to check</div></div>
          </div>

          <Mini icon="building">Who gets rebates</Mini>
          <div className={u.tableWrap} style={{ marginBottom: 22 }}>
            <table className={u.table}>
              <thead><tr><th scope="col">Customer</th><th scope="col" className={u.num}>Agreed rate</th><th scope="col" className={u.num}>Sales</th><th scope="col" className={u.num}>Earned</th><th scope="col" className={u.num}>Posted</th><th scope="col" className={u.num}>Earned to {upTo}</th><th scope="col" className={u.num}>Earned less posted</th><th scope="col">Last posted</th></tr></thead>
              <tbody>
                {d.customers.map((c) => {
                  const off = isOff(c);
                  return (
                    <tr key={c.name}>
                      <td>{c.name}{c.ratePct == null && <div className={u.was}>One-off, no agreed rate</div>}</td>
                      <td className={u.num}>{c.ratePct == null ? "-" : `${c.ratePct}%`}</td>
                      <td className={u.num}>{money(c.sales)}</td>
                      <td className={u.num}>{money(c.accrued)}</td>
                      <td className={u.num}>{money(c.posted)}</td>
                      <td className={u.num}>{c.ratePct == null ? "-" : money(c.earnedClosed)}</td>
                      <td className={u.num} style={{ color: off ? "var(--orange-ink)" : undefined }}>{c.ratePct == null ? "-" : money(c.toClaim)}</td>
                      <td>{c.lastClaim ? dShort(c.lastClaim) : "-"}</td>
                    </tr>
                  );
                })}
                <tr><td><strong>Total</strong></td><td /><td className={u.num}><strong>{money(d.sales)}</strong></td><td className={u.num}><strong>{money(d.accrued)}</strong></td><td className={u.num}><strong>{money(d.posted)}</strong></td><td className={u.num}><strong>{money(d.earnedClosed)}</strong></td><td className={u.num}><strong>{money(d.toClaim)}</strong></td><td /></tr>
              </tbody>
            </table>
          </div>

          <Mini icon="calendar">By month</Mini>
          <div className={u.tableWrap}>
            <table className={u.table}>
              <thead><tr><th scope="col">Month</th><th scope="col" className={u.num}>Sales</th><th scope="col" className={u.num}>Earned</th><th scope="col" className={u.num}>% of sales</th><th scope="col" className={u.num}>Posted</th></tr></thead>
              <tbody>
                {d.months.map((m) => (
                  <tr key={m.key}><td>{monthName(m.key)}</td><td className={u.num}>{money(m.sales)}</td><td className={u.num}>{money(m.accrued)}</td><td className={u.num}>{pctTxt(m.pct)}</td><td className={u.num}>{money(m.posted)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <Fold id="rebates-weeks" icon="calendar" title="By week" summary={`${d.weeks.length} weeks`}>
            <div className={u.tableWrap}>
              <table className={u.table}>
                <thead><tr><th scope="col">Week from</th><th scope="col" className={u.num}>Sales</th><th scope="col" className={u.num}>Earned</th><th scope="col" className={u.num}>% of sales</th><th scope="col" className={u.num}>Posted</th></tr></thead>
                <tbody>
                  {[...d.weeks].reverse().map((w) => (
                    <tr key={w.key}><td>{dLong(w.from)}</td><td className={u.num}>{money(w.sales)}</td><td className={u.num}>{money(w.accrued)}</td><td className={u.num}>{pctTxt(w.pct)}</td><td className={u.num}>{money(w.posted)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Fold>

          <Fold id="rebates-check" icon="alert" title="Who created them, and what to check" summary={`${flagged.length} documents${longEnough ? ` · ${offRate.length} customers off their rate` : ""}`}>
            {offRate.length > 0 && (
              <div className={u.tableWrap} style={{ marginBottom: 14 }}>
                <table className={u.table}>
                  <thead><tr><th scope="col">Customer off the agreed rate</th><th scope="col" className={u.num}>Agreed</th><th scope="col" className={u.num}>Earned to {upTo}</th><th scope="col" className={u.num}>Posted</th><th scope="col" className={u.num}>Earned less posted</th></tr></thead>
                  <tbody>{offRate.map((c) => <tr key={c.name}><td>{c.name}</td><td className={u.num}>{c.ratePct}%</td><td className={u.num}>{money(c.earnedClosed)}</td><td className={u.num}>{money(c.posted)}</td><td className={u.num} style={{ color: "var(--orange-ink)" }}>{money(c.toClaim)}</td></tr>)}</tbody>
                </table>
              </div>
            )}
            <div className={u.tableWrap} style={{ marginBottom: 14 }}>
              <table className={u.table}>
                <thead><tr><th scope="col">Created by</th><th scope="col" className={u.num}>Rebate lines</th><th scope="col" className={u.num}>Given</th><th scope="col" className={u.num}>To check</th></tr></thead>
                <tbody>{d.creators.map((c) => <tr key={c.user}><td>{c.user}</td><td className={u.num}>{c.lines}</td><td className={u.num}>{money(c.given)}</td><td className={u.num} style={{ color: c.flagged ? "var(--orange-ink)" : undefined }}>{c.flagged || "-"}</td></tr>)}</tbody>
              </table>
            </div>
            <div className={u.tableWrap}>
              <table className={u.table}>
                <thead><tr><th scope="col">Date</th><th scope="col">Document</th><th scope="col">Customer</th><th scope="col" className={u.num}>Amount</th><th scope="col">Created by</th><th scope="col">Check</th></tr></thead>
                <tbody>
                  {d.documents.filter((x) => x.flags.length).map((x) => (
                    <tr key={`${x.no}-${x.amt}-${x.descr}`}>
                      <td>{dShort(x.day)}</td><td>{x.no}<div className={u.was}>{x.type}</div></td><td>{x.cust}</td>
                      <td className={u.num}>{money(x.type === "Credit" ? x.amt : -x.amt)}</td><td>{x.user}</td>
                      <td style={{ color: x.flags.some((f) => f.kind !== "reversed") ? "var(--orange-ink)" : undefined }}>{x.flags.map((f) => `${KIND[f.kind]}: ${f.text}`).join(" · ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Fold>
          <div className={u.was} style={{ marginTop: 14, display: "flex", gap: 6, alignItems: "center" }}>
            <Icon n="refresh" size={11} />Ostendo read {new Date(d.generatedAt).toLocaleTimeString("en-NZ", { timeZone: "Pacific/Auckland", hour: "numeric", minute: "2-digit" })}
          </div>
        </>
      )}
    </Card>
  );
}

export default function Rebates(props) {
  return <Lockable id="margin.rebates" title="Rebates" icon="percent" style={{ marginTop: 14 }}><RebatesInner {...props} /></Lockable>;
}
