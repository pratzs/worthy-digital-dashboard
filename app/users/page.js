"use client";
/* Users (30 Nov 2026, management only): everyone with dashboard access, what each may open, a switch for every menu and
   every card inside it, and the activity log. Switches only take away what a person's department allows (lib/access.js);
   the server enforces them (middleware.js). */
import SiteNav from "@/app/design/SiteNav";
import { useEffect, useMemo, useState } from "react";
import { Card, CardHead, Icon, Mini, Pill, PillTiles, Skeleton, ui } from "@/app/design/ui";
import css from "../rep-usage/rep-usage.module.css";
import st from "../page.module.css";

const when = (iso) => { try { return new Date(iso).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); } catch { return iso; } };
const ago = (iso) => {
  if (!iso) return "Never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 2 ? "Just now" : m < 60 ? `${m} minutes ago` : m < 1440 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`;
};
const initials = (n) => String(n || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const PAGE = { "/": "Overview", "/reps": "Sales", "/margin": "Margin", "/products": "Analytics", "/movers": "Analytics", "/customers": "Analytics", "/credits": "Credit notes", "/debtors": "Debtors", "/command": "Command Center", "/chat": "Ask a question", "/rep-usage": "AI usage", "/users": "Users" };
const pageName = (p) => PAGE[p] || p;

function Switch({ on, onChange, disabled, label }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`${ui.swch} ${on ? ui.swchOn : ""}`} onClick={() => onChange(!on)} />;
}

export default function Users() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState("");
  const [who, setWho] = useState("all");
  const load = () => fetch("/api/users", { cache: "no-store" }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; })
    .then((j) => { setD(j); setPick((p) => p || j.users[0]?.key); }).catch((e) => setErr(String(e.message || e)));
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const u = d?.users.find((x) => x.key === pick);
  const flip = async (id, on) => {
    if (!u) return;
    setBusy(id);
    setD((prev) => ({ ...prev, users: prev.users.map((x) => (x.key === u.key ? { ...x, hidden: on ? x.hidden.filter((h) => h !== id) : [...x.hidden, id] } : x)) }));
    const r = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ person: u.key, id, on }) }).catch(() => null);
    if (!r?.ok) setErr("That change did not save; the page shows what is stored");
    await load(); setBusy("");
  };
  const log = useMemo(() => (d?.activity || []).filter((a) => who === "all" || a.person === who || a.by === who), [d, who]);
  const describe = (a) => {
    if (a.kind === "signin") return "Signed in";
    if (a.kind === "signin-failed") return a.person ? "Sign-in failed" : `Sign-in failed (${a.email || "unknown email"})`;
    if (a.kind === "view") return `Opened ${pageName(a.path)}`;
    if (a.kind === "blocked") return `Blocked: ${a.path?.startsWith("/api/") ? "locked card" : pageName(a.path)}`;
    if (a.kind === "access") return `${a.byName || "Someone"} ${a.on ? "turned on" : "turned off"} ${a.what} for ${a.who}`;
    return a.kind;
  };

  return (
    <div className={css.page}>
      <SiteNav current="users" />
      <div className={css.wrap} style={{ marginTop: 14, maxWidth: "none" }}>
        <div id="main" tabIndex={-1}>
          <h1 className={st.title}>Users</h1>
        </div>
        {err && <Card><div className={css.warn}><Icon n="alert" size={16} />{err}</div></Card>}
        {!d && !err && <Skeleton height={320} />}
        {d && (<>
          <PillTiles columns={4} items={[
            { label: "People with dashboard access", value: String(d.users.length) },
            { label: "Seen in the last 7 days", value: String(d.users.filter((x) => x.lastSeen && Date.now() - Date.parse(x.lastSeen) < 7 * 864e5).length) },
            { label: "With something switched off", value: String(d.users.filter((x) => x.hidden.length).length), tone: "flat" },
            { label: "Blocked attempts logged", value: String((d.activity || []).filter((a) => a.kind === "blocked").length), tone: "down" },
          ]} />

          <div className={ui.gaugeRow} style={{ gridTemplateColumns: "minmax(260px, 340px) minmax(0, 1fr)", marginBottom: 0 }}>
            <Card>
              <CardHead icon="users" title="People" />
              <div className={ui.swList}>
                {d.users.map((x) => (
                  <button key={x.key} type="button" className={`${ui.swRow} ${ui.usPerson} ${pick === x.key ? ui.usOn : ""}`} onClick={() => setPick(x.key)} aria-pressed={pick === x.key}>
                    <span className={`${ui.swBadge} ${pick === x.key ? ui.swBadgeTop : ""}`} aria-hidden="true">{initials(x.name)}</span>
                    <span className={ui.swName}>{x.name}<small>{x.deptLabel} · {ago(x.lastSeen)}</small></span>
                    {x.hidden.length > 0 ? <span className={ui.swPct}>{x.hidden.length} off</span> : <span />}
                  </button>
                ))}
              </div>
            </Card>

            {u && (
              <Card>
                <CardHead icon="user" title={`${u.name}: what they can see`}><Pill>{u.deptLabel}</Pill></CardHead>
                <div className={ui.rowMeta} style={{ margin: "-6px 0 14px" }}>{u.email} · last seen {ago(u.lastSeen).toLowerCase()} · {u.signins} sign-ins, {u.views} pages opened in the log</div>
                <div className={ui.usMenus}>
                  {d.lockable.filter((m) => u.menus.includes(m.section)).map((m) => {
                    const menuOn = !u.hidden.includes(m.section);
                    return (
                      <div key={m.section} className={ui.usMenu}>
                        <div className={ui.usLine}>
                          <span className={ui.usLabel}><Icon n="grid" size={14} />{m.label}</span>
                          <Switch on={menuOn} disabled={busy === m.section} label={`${m.label} for ${u.name}`} onChange={(on) => flip(m.section, on)} />
                        </div>
                        {m.cards.map((c) => {
                          const cardOn = !u.hidden.includes(c.id);
                          return (
                            <div key={c.id} className={`${ui.usLine} ${ui.usSub}`}>
                              <span className={ui.usLabel}>{c.label}{!cardOn && <em>Locked</em>}</span>
                              <Switch on={cardOn && menuOn} disabled={!menuOn || busy === c.id} label={`${c.label} for ${u.name}`} onChange={(on) => flip(c.id, on)} />
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                  {u.menus.length === 0 && <div className={ui.empty}>Their department opens no menus</div>}
                </div>
              </Card>
            )}
          </div>

          <Card>
            <CardHead icon="calendar" title="Activity">
              <div className={ui.seg} role="group" aria-label="Whose activity">
                <button type="button" className={who === "all" ? ui.segOn : ""} aria-pressed={who === "all"} onClick={() => setWho("all")}>Everyone</button>
                {u && <button type="button" className={who === u.key ? ui.segOn : ""} aria-pressed={who === u.key} onClick={() => setWho(u.key)}>{u.name}</button>}
              </div>
            </CardHead>
            {!log.length ? <div className={ui.empty}>Nothing logged yet</div> : (
              <div className={ui.tableWrap}>
                <table className={ui.table}>
                  <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th></tr></thead>
                  <tbody>
                    {log.slice(0, 200).map((a, i) => (
                      <tr key={`${a.t}-${i}`}>
                        <td style={{ whiteSpace: "nowrap" }}>{when(a.t)}</td>
                        <td>{a.kind === "access" ? a.byName || a.by : a.who}</td>
                        <td>{describe(a)}{(a.kind === "blocked" || a.kind === "signin-failed") && <> <span className={`${ui.ptDown}`} style={{ fontSize: 11, padding: "1px 7px", borderRadius: 999, marginLeft: 6 }}>{a.kind === "blocked" ? "Blocked" : "Failed"}</span></>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>)}
      </div>
    </div>
  );
}
