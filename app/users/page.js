"use client";
/* Users (30 Nov 2026, management only): everyone who can reach Worthy's figures (dashboard people and the My Sales app /
   rep connector users), their group, whether they may sign in to the dashboard, a switch for every menu (on for their
   group, or added beyond it) and every card inside it, and the activity log. The server enforces every switch
   (lib/access.js, lib/auth.js, middleware.js). */
import SiteNav from "@/app/design/SiteNav";
import { useEffect, useMemo, useState } from "react";
import { Card, CardHead, Icon, Pill, PillTiles, Skeleton, ui } from "@/app/design/ui";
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
const SHORT = { mgmt: "Management", bdm: "Business Development", purch: "Purchasing" };

function Switch({ on, onChange, disabled, label }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`${ui.swch} ${on ? ui.swchOn : ""}`} onClick={() => onChange(!on)} />;
}

export default function Users() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState("");
  const [who, setWho] = useState("all");
  const load = () => fetch("/api/users", { cache: "no-store" }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; })
    .then((j) => { setD(j); setPick((p) => p || j.users[0]?.key); }).catch((e) => setErr(String(e.message || e)));
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const u = d?.users.find((x) => x.key === pick);
  const save = async (tag, body) => {
    if (!u) return;
    setBusy(tag); setNote("");
    const r = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ person: u.key, ...body }) }).catch(() => null);
    if (!r?.ok) { const j = await r?.json().catch(() => null); setNote(j?.error || "That change did not save; the page shows what is stored"); }
    await load(); setBusy("");
  };
  const log = useMemo(() => (d?.activity || []).filter((a) => who === "all" || a.person === who || a.by === who), [d, who]);
  const describe = (a) => {
    if (a.kind === "signin") return "Signed in";
    if (a.kind === "signin-failed") return a.person ? "Sign-in failed" : `Sign-in failed (${a.email || "unknown email"})`;
    if (a.kind === "view") return `Opened ${pageName(a.path)}`;
    if (a.kind === "blocked") return `Blocked: ${a.path?.startsWith("/api/") ? "locked card" : pageName(a.path)}`;
    if (a.kind === "access") return `${a.on ? "Turned on" : "Turned off"} ${a.what} for ${a.who}`;
    if (a.kind === "group") return `Moved ${a.who} to ${SHORT[a.group] || "no group"}`;
    if (a.kind === "dashboard") return `${a.on ? "Gave" : "Removed"} dashboard access ${a.on ? "to" : "from"} ${a.who}`;
    return a.kind;
  };
  const dashUsers = d?.users.filter((x) => x.dashboard) || [];
  const otherUsers = d?.users.filter((x) => !x.dashboard) || [];

  const personRow = (x) => (
    <button key={x.key} type="button" className={`${ui.swRow} ${ui.usPerson} ${pick === x.key ? ui.usOn : ""}`} onClick={() => { setPick(x.key); setNote(""); }} aria-pressed={pick === x.key}>
      <span className={`${ui.swBadge} ${pick === x.key ? ui.swBadgeTop : ""}`} aria-hidden="true">{initials(x.name)}</span>
      <span className={ui.swName}>{x.name}<small>{x.group ? SHORT[x.group] : "No group"} · {x.via.length ? "My Sales app" : ago(x.lastSeen)}</small></span>
      {x.hidden.length > 0 ? <span className={ui.swPct}>{x.hidden.length} off</span> : x.added.length > 0 ? <span className={ui.swPct}>+{x.added.length}</span> : <span />}
    </button>
  );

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
            { label: "Dashboard access", value: String(dashUsers.length) },
            { label: "My Sales app and connector only", value: String(otherUsers.length), tone: "flat" },
            { label: "Seen in the last 7 days", value: String(d.users.filter((x) => x.lastSeen && Date.now() - Date.parse(x.lastSeen) < 7 * 864e5).length) },
            { label: "Blocked attempts logged", value: String((d.activity || []).filter((a) => a.kind === "blocked").length), tone: "down" },
          ]} />

          <div className={ui.gaugeRow} style={{ gridTemplateColumns: "minmax(260px, 340px) minmax(0, 1fr)", marginBottom: 0 }}>
            <Card>
              <CardHead icon="users" title="People" />
              <div className={ui.usGroupHead}>Dashboard</div>
              <div className={ui.swList}>{dashUsers.map(personRow)}</div>
              {otherUsers.length > 0 && (<>
                <div className={ui.usGroupHead}>My Sales app and connector</div>
                <div className={ui.swList}>{otherUsers.map(personRow)}</div>
              </>)}
            </Card>

            {u && (
              <Card>
                <CardHead icon="user" title={`${u.name}: what they can see`}><Pill>{u.groupLabel}</Pill></CardHead>
                <div className={ui.rowMeta} style={{ margin: "-6px 0 14px" }}>
                  {u.email || "No email on file"}{u.via.length ? ` · ${u.via.join(", ")}` : ""} · last seen {ago(u.lastSeen).toLowerCase()} · {u.signins} sign-ins, {u.views} pages opened
                </div>
                {note && <div className={css.warn} style={{ marginBottom: 14 }}><Icon n="alert" size={16} />{note}</div>}

                <div className={ui.usMenus} style={{ marginBottom: 14 }}>
                  <div className={ui.usMenu}>
                    <div className={ui.usLine}>
                      <span className={ui.usLabel}><Icon n="user" size={14} />Dashboard access</span>
                      <Switch on={u.dashboard} disabled={busy === "dashboard"} label={`Dashboard access for ${u.name}`} onChange={(on) => save("dashboard", { dashboard: on })} />
                    </div>
                    <div className={`${ui.usLine} ${ui.usSub}`}>
                      <span className={ui.usLabel}>Group</span>
                      <div className={ui.seg} role="group" aria-label={`Group for ${u.name}`}>
                        {d.groups.map((g) => (
                          <button key={g.id} type="button" disabled={busy === "group"} className={u.group === g.id ? ui.segOn : ""} aria-pressed={u.group === g.id} title={g.label}
                            onClick={() => u.group !== g.id && save("group", { group: g.id })}>{SHORT[g.id] || g.label}</button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className={ui.usMenus} style={{ opacity: u.dashboard ? 1 : 0.55 }}>
                  {d.lockable.map((m) => {
                    const st8 = u.menus.find((x) => x.section === m.section) || {};
                    const menuOn = Boolean(st8.on);
                    return (
                      <div key={m.section} className={ui.usMenu}>
                        <div className={ui.usLine}>
                          <span className={ui.usLabel}><Icon n="grid" size={14} />{m.label}{menuOn && !st8.inGroup && <em className={ui.usAdd}>Added</em>}</span>
                          <Switch on={menuOn} disabled={busy === m.section} label={`${m.label} for ${u.name}`} onChange={(on) => save(m.section, { id: m.section, on })} />
                        </div>
                        {m.cards.map((c) => {
                          const cardOn = !u.hidden.includes(c.id);
                          return (
                            <div key={c.id} className={`${ui.usLine} ${ui.usSub}`}>
                              <span className={ui.usLabel}>{c.label}{menuOn && !cardOn && <em>Locked</em>}</span>
                              <Switch on={cardOn && menuOn} disabled={!menuOn || busy === c.id} label={`${c.label} for ${u.name}`} onChange={(on) => save(c.id, { id: c.id, on })} />
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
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
                        <td>{a.by ? a.byName || a.by : a.who}</td>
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
