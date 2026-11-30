"use client";
/* Users and roles (30 Nov 2026, management only). Everyone who can reach Worthy's figures: dashboard people, My Sales
   app users and people added here. For each: group, dashboard access, connector (MCP) access, every menu and card,
   sign-in status (own password set, invite sent, last sign-in), invite / resend / preview, and the activity log.
   The server enforces everything (lib/directory.js, lib/access.js, lib/credentials.js, lib/auth.js, middleware.js). */
import SiteNav from "@/app/design/SiteNav";
import { useEffect, useMemo, useState } from "react";
import { Card, CardHead, Fold, Icon, Pill, PillTiles, Skeleton, ui } from "@/app/design/ui";
import css from "../rep-usage/rep-usage.module.css";
import st from "../page.module.css";

const when = (iso) => { try { return new Date(iso).toLocaleString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); } catch { return iso; } };
const ago = (iso) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 2 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const initials = (n) => String(n || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const PAGE = { "/": "Overview", "/reps": "Sales", "/margin": "Margin", "/products": "Analytics", "/movers": "Analytics", "/customers": "Analytics", "/credits": "Credit notes", "/debtors": "Debtors", "/command": "Command Center", "/chat": "Ask a question", "/rep-usage": "AI usage", "/users": "Users" };
const pageName = (p) => PAGE[p] || p;
const SHORT = { admin: "Administrator", mgmt: "Management", bdm: "Business Development", purch: "Purchasing" };
const gName = (g) => (g ? SHORT[g.id] || g.label : "No group");
const STATUS = {
  active: { label: "Active", cls: "usStActive" },
  password: { label: "Password set", cls: "usStActive" },
  invited: { label: "Invited", cls: "usStWait" },
  "not-invited": { label: "Not invited", cls: "usStNone" },
  shared: { label: "Department password", cls: "usStWait" },
  code: { label: "Access code", cls: "usStWait" },
  off: { label: "No access", cls: "usStNone" },
};
const SOURCE = { code: "Set up in the dashboard", rep: "My Sales app user", added: "Added here" };

function Switch({ on, onChange, disabled, label }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`${ui.swch} ${on ? ui.swchOn : ""}`} onClick={() => onChange(!on)} />;
}
const Status = ({ s }) => <span className={`${ui.usSt} ${ui[STATUS[s]?.cls] || ""}`}>{STATUS[s]?.label || s}</span>;

function AddUser({ groups, onDone, onCancel }) {
  const [f, setF] = useState({ name: "", email: "", group: "purch", dashboard: true, connector: false, invite: true });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    const r = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", ...f }) }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { setErr(j?.error || "That did not save"); return; }
    onDone(j);
  };
  return (
    <Card>
      <CardHead icon="plus" title="Add a user" />
      <form onSubmit={save} className={`${ui.usForm} ${ui.usFormAdd}`}>
        <label className={ui.usField}><span>Name</span><input className={ui.usInput} value={f.name} onChange={(e) => set("name")(e.target.value)} placeholder="Full name" autoFocus /></label>
        <label className={ui.usField}><span>Work email</span><input className={ui.usInput} type="email" value={f.email} onChange={(e) => set("email")(e.target.value)} placeholder="name@worthy.nz" /></label>
        <div className={`${ui.usField} ${ui.usFieldWide}`}><span>Group</span>
          <div className={ui.seg} role="group" aria-label="Group" style={{ flexWrap: "wrap", width: "fit-content" }}>
            {groups.map((g) => <button key={g.id} type="button" title={g.label} className={f.group === g.id ? ui.segOn : ""} aria-pressed={f.group === g.id} onClick={() => set("group")(g.id)}>{gName(g)}</button>)}
          </div>
        </div>
        <div className={ui.usChecks}>
          <span className={ui.usLabel}>Dashboard <Switch on={f.dashboard} onChange={set("dashboard")} label="Dashboard access" /></span>
          <span className={ui.usLabel}>Connector (MCP) <Switch on={f.connector} onChange={set("connector")} label="Connector access" /></span>
          <span className={ui.usLabel}>Email the invite now <Switch on={f.invite} onChange={set("invite")} label="Email the invite now" /></span>
        </div>
        {err && <div className={css.warn}><Icon n="alert" size={16} />{err}</div>}
        <div className={ui.usActions}>
          <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={onCancel}>Cancel</button>
          <button type="submit" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} disabled={busy || !f.name.trim() || !f.email.trim()}>{busy ? "Saving..." : f.invite ? "Add and send invite" : "Add user"}</button>
        </div>
      </form>
    </Card>
  );
}

/* Salespeople in Odoo and Ostendo: one row per person, every company they sell for (logo pill), their rep codes, last sale and
   team. Field sales / Others / No recent sales is a pill switch. Uses the shared table look (lib: look.css .table). */
const CO = {
  north: { label: "North", logo: "/logos/worthy-products-mark.png", colour: "var(--co-north)" },
  south: { label: "South", logo: "/logos/dutch-rusk.png", colour: "var(--co-south)" },
  oceania: { label: "Oceania", logo: "/logos/worthy-mark.png", colour: "var(--co-oceania)" },
};
const day = (iso) => { try { return new Date(`${iso}T12:00:00`).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" }); } catch { return iso; } };
function Salespeople({ d, busy, onRefresh, onName, onEdit }) {
  const all = d.teams.people || [];
  const sets = [
    { id: "field", label: "Field sales", list: all.filter((p) => p.field) },
    { id: "others", label: "Others", list: all.filter((p) => !p.field && p.recent) },
    { id: "quiet", label: "No sales in 12 months", list: all.filter((p) => !p.field && !p.recent) },
  ];
  const [tab, setTab] = useState("field");
  const cur = sets.find((x) => x.id === tab) || sets[0];
  return (
    <div style={{ marginTop: 14 }}>
      <div className={ui.usLine} style={{ padding: "0 0 10px" }}>
        <div className={ui.seg} role="group" aria-label="Which salespeople">
          {sets.map((x) => <button key={x.id} type="button" className={tab === x.id ? ui.segOn : ""} aria-pressed={tab === x.id} onClick={() => setTab(x.id)}>{x.label} · {x.list.length}</button>)}
        </div>
        <span className={ui.usRead}>{d.teams.readAt ? `Read from Odoo and Ostendo ${ago(d.teams.readAt)}` : ""}
          <button type="button" className={`${ui.btn} ${ui.btnSmall}`} disabled={busy} onClick={onRefresh} aria-label="Read the salespeople again"><Icon n="refresh" size={14} />Refresh</button></span>
      </div>
      {d.teams.readErrors?.length > 0 && <div className={css.warn} style={{ marginBottom: 10 }}><Icon n="alert" size={16} />{d.teams.readErrors.join("; ")}</div>}
      <div className={ui.tableWrap}>
        <table className={ui.table}>
          <caption className="sr-only">{cur.label}</caption>
          <thead><tr><th scope="col">Salesperson</th><th scope="col">Sells for</th><th scope="col">Rep code</th><th scope="col">Team</th><th scope="col" style={{ textAlign: "right" }}>Last sale</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {cur.list.map((p) => {
              const named = p.entries.find((e) => e.unnamed);
              const editable = p.entries.find((e) => e.added && e.setUp);
              return (
                <tr key={p.name}>
                  <td><span className={ui.usWho}><span className={ui.swBadge} aria-hidden="true">{named ? "?" : initials(p.name)}</span>{p.name}</span></td>
                  <td><span className={ui.usCos}>{[...new Set(p.entries.map((e) => e.system))].map((sy) => (
                    <span key={sy} className={ui.usCo} style={{ "--co": CO[sy]?.colour }}><img src={CO[sy]?.logo} alt="" width="18" height="18" />{CO[sy]?.label}</span>
                  ))}</span></td>
                  <td className={ui.usMute}>{p.entries.flatMap((e) => e.codes).join(", ")}</td>
                  <td>{p.teams.length ? p.teams.map((t) => <span key={t} className={ui.usSt}>{t}</span>) : <span className={ui.usMute}>No team</span>}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{p.last ? day(p.last) : "None"}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {named && <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => onName(named)}><Icon n="edit" size={13} />Name</button>}
                    {!named && editable && <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => onEdit(editable, p.name)} aria-label={`Edit ${p.name}`}><Icon n="edit" size={13} />Edit</button>}
                  </td>
                </tr>
              );
            })}
            {!cur.list.length && <tr><td colSpan={6} className={ui.usMute}>Nobody here</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* Sales teams: team leads (My Sales app and their connector), marketing users, the salespeople on each team, and
   salespeople added here (North: their name exactly as in Odoo; South: their Ostendo rep code). */
function Teams({ d, reload, onPick }) {
  const T = d.teams;
  const [form, setForm] = useState(null);
  const [rform, setRform] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (body) => {
    setBusy(true); setErr("");
    const r = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { setErr(j?.error || "That did not save"); return null; }
    await reload(); return j;
  };
  const repName = (k) => T.reps.find((r) => r.key === k)?.label || k;
  const sys = (r) => (r.system === "south" ? "South" : "North");
  const toggleMember = (k) => setForm((f) => ({ ...f, members: f.members.includes(k) ? f.members.filter((x) => x !== k) : [...f.members, k] }));
  return (
    <Card>
      <CardHead icon="trending" title="Sales teams">
        {!form && !rform && (<>
          <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => { setErr(""); setRform({ label: "", system: "north", codes: "" }); }}><Icon n="plus" size={14} />Salesperson</button>
          <button type="button" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} onClick={() => { setErr(""); setForm({ label: "", email: "", role: "lead", teamName: "", self: "", members: [], enabled: true, app: true, invite: true }); }}><Icon n="plus" size={14} />New lead</button>
        </>)}
      </CardHead>
      {form ? (
        <form className={ui.usForm} onSubmit={async (e) => {
          e.preventDefault();
          const j = await send({ action: "lead-save", ...form });
          if (j) {
            if (!form.key && form.invite) await send({ action: "invite", person: j.key });
            setForm(null); onPick(j.key);
          }
        }}>
          <label className={ui.usField}><span>Name</span><input className={ui.usInput} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="Full name" autoFocus /></label>
          <label className={ui.usField}><span>Work email</span><input className={ui.usInput} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@worthy.nz" /></label>
          <div className={ui.usField}><span>Role</span>
            <div className={ui.seg} role="group" aria-label="Role" style={{ width: "fit-content" }}>
              <button type="button" className={form.role === "lead" ? ui.segOn : ""} aria-pressed={form.role === "lead"} onClick={() => setForm({ ...form, role: "lead" })}>Team lead</button>
              <button type="button" className={form.role === "marketing" ? ui.segOn : ""} aria-pressed={form.role === "marketing"} onClick={() => setForm({ ...form, role: "marketing" })}>Marketing</button>
            </div>
          </div>
          {form.role === "lead" && (<>
            <label className={ui.usField}><span>Team name</span><input className={ui.usInput} value={form.teamName} onChange={(e) => setForm({ ...form, teamName: e.target.value })} placeholder="e.g. Team 3" /></label>
            <label className={ui.usField}><span>Their own sales (if they sell)</span>
              <select className={ui.usInput} value={form.self || ""} onChange={(e) => setForm({ ...form, self: e.target.value, members: form.members.filter((x) => x !== e.target.value) })}>
                <option value="">They do not sell</option>
                {T.reps.filter((r) => r.pickable).map((r) => <option key={r.key} value={r.key}>{r.label} ({sys(r)})</option>)}
              </select></label>
            <div className={ui.usField} style={{ gridColumn: "1 / -1" }}><span>Their team</span>
              {[["Field sales", T.reps.filter((r) => r.pickable && r.field)], ["Others who sell in Odoo or Ostendo, last 12 months", T.reps.filter((r) => r.pickable && !r.field && r.recent)], ["No sales in the last 12 months", T.reps.filter((r) => r.pickable && !r.field && !r.recent)]].filter(([, l]) => l.length).map(([title, list]) => (
                <div key={title}>
                  <div className={ui.usHint} style={{ margin: "6px 0 2px" }}>{title}</div>
                  <div className={ui.usPicks}>
                    {list.filter((r) => r.key !== form.self).map((r) => (
                      <span key={r.key} className={ui.usLabel}><Switch on={form.members.includes(r.key)} onChange={() => toggleMember(r.key)} label={r.label} />{r.label} <small className={ui.usHint} style={{ display: "inline" }}>{sys(r)}</small></span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </>)}
          <div className={ui.usChecks}>
            <span className={ui.usLabel}>Can sign in <Switch on={form.enabled} onChange={(on) => setForm({ ...form, enabled: on })} label="Can sign in" /></span>
            {form.role === "lead" && <span className={ui.usLabel}>My Sales app <Switch on={form.app} onChange={(on) => setForm({ ...form, app: on })} label="My Sales app" /></span>}
            {!form.key && <span className={ui.usLabel}>Email the invite now <Switch on={form.invite} onChange={(on) => setForm({ ...form, invite: on })} label="Email the invite now" /></span>}
          </div>
          {err && <div className={css.warn} style={{ gridColumn: "1 / -1" }}><Icon n="alert" size={16} />{err}</div>}
          <div className={ui.usActions}>
            {form.key && <button type="button" className={`${ui.btn} ${ui.btnSmall} ${ui.usDanger}`} disabled={busy} onClick={async () => { if (window.confirm(`Remove ${form.label}? They can no longer sign in to the connector or My Sales app. This cannot be undone.`) && await send({ action: "lead-remove", key: form.key })) setForm(null); }}><Icon n="trash" size={14} />Remove</button>}
            <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => setForm(null)}>Cancel</button>
            <button type="submit" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} disabled={busy || !form.label.trim() || !form.email.trim()}>{busy ? "Saving..." : form.key ? "Save" : form.invite ? "Create and send invite" : "Create"}</button>
          </div>
        </form>
      ) : rform ? (
        <form className={ui.usForm} onSubmit={async (e) => { e.preventDefault(); if (await send({ action: "rep-save", ...rform })) setRform(null); }}>
          <div className={ui.usField}><span>Sells in</span>
            <div className={ui.seg} role="group" aria-label="Sells in" style={{ width: "fit-content" }}>
              <button type="button" className={rform.system === "north" ? ui.segOn : ""} aria-pressed={rform.system === "north"} onClick={() => setRform({ ...rform, system: "north" })}>North (Odoo)</button>
              <button type="button" className={rform.system === "south" ? ui.segOn : ""} aria-pressed={rform.system === "south"} onClick={() => setRform({ ...rform, system: "south" })}>South (Ostendo)</button>
            </div>
          </div>
          <label className={ui.usField}><span>{rform.system === "north" ? "Name, exactly as in Odoo" : "Name"}</span><input className={ui.usInput} value={rform.label} onChange={(e) => setRform({ ...rform, label: e.target.value })} autoFocus /></label>
          {rform.system === "south" && <label className={ui.usField}><span>Ostendo rep code(s)</span><input className={ui.usInput} value={rform.codes} onChange={(e) => setRform({ ...rform, codes: e.target.value })} placeholder="e.g. 480" /></label>}
          {err && <div className={css.warn} style={{ gridColumn: "1 / -1" }}><Icon n="alert" size={16} />{err}</div>}
          <div className={ui.usActions}>
            {rform.key && <button type="button" className={`${ui.btn} ${ui.btnSmall} ${ui.usDanger}`} disabled={busy} onClick={async () => { if (window.confirm(`Remove ${rform.label}?`) && await send({ action: "rep-remove", key: rform.key })) setRform(null); }}><Icon n="trash" size={14} />Remove</button>}
            <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => setRform(null)}>Cancel</button>
            <button type="submit" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} disabled={busy || !rform.label.trim()}>{busy ? "Saving..." : rform.key ? "Save" : "Add salesperson"}</button>
          </div>
        </form>
      ) : (<>
        {[["Team leads", T.leads.filter((l) => l.role !== "marketing")], ["Marketing connector · Business Development", T.leads.filter((l) => l.role === "marketing")]].filter(([, list]) => list.length).map(([title, list]) => (
          <div key={title}>
            <div className={ui.usGroupHead} style={{ marginTop: title === "Team leads" ? 0 : 14 }}>{title}</div>
            <div className={ui.usMenus}>
          {list.map((l) => (
            <div key={l.key} className={ui.usMenu}>
              <div className={ui.usLine}>
                <span className={ui.usLabel}><Icon n={l.role === "marketing" ? "megaphone" : "users"} size={14} />{l.label}{l.enabled === false && <em>Off</em>}</span>
                <span className={ui.swPct}>{l.role === "marketing" ? "Marketing" : l.teamName}</span>
              </div>
              <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.rowMeta}>{l.role === "marketing" ? "Costing, prices and named customer sales" : [l.self && `${repName(l.self)} (own sales)`, ...l.members.map(repName)].filter(Boolean).join(", ")}</span></div>
              <div className={`${ui.usLine} ${ui.usSub}`}>
                <span className={ui.rowMeta}>{l.email || "No email"}</span>
                <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => { setErr(""); setForm({ key: l.key, label: l.label, email: l.email || "", role: l.role, teamName: l.teamName || "", self: l.self || "", members: l.members, enabled: l.enabled, app: l.app }); }}><Icon n="edit" size={14} />Edit</button>
              </div>
            </div>
          ))}
            </div>
          </div>
        ))}
        <Salespeople d={d} busy={busy} onRefresh={async () => { setBusy(true); await reload("salespeople"); setBusy(false); }}
          onName={(e) => { setErr(""); setRform({ label: "", system: "south", codes: e.codes.join(", ") }); window.scrollTo({ top: 0, behavior: "smooth" }); }}
          onEdit={(e, name) => { setErr(""); setRform({ key: e.key, label: name, system: e.system, codes: e.codes.join(", ") }); }} />
      </>)}
    </Card>
  );
}

/* Groups: the three built in, and any made here. A made group: a name, which figures it may read (like Management, Business
   Development or Purchasing: that decides the data rules) and its menus. */
function Groups({ d, lockable, reload }) {
  const [form, setForm] = useState(null);   // { id?, label, base, sections }
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (body) => {
    setBusy(true); setErr("");
    const r = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { setErr(j?.error || "That did not save"); return false; }
    await reload(); return true;
  };
  const toggle = (id) => setForm((f) => ({ ...f, sections: f.sections.includes(id) ? f.sections.filter((x) => x !== id) : [...f.sections, id] }));
  const menuLabel = (id) => lockable.find((m) => m.section === id)?.label || id;
  return (
    <Card>
      <CardHead icon="building" title="Groups">
        {!form && <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => { setErr(""); setForm({ label: "", base: "purch", sections: [], ai: {}, connector: false }); }}><Icon n="plus" size={14} />New group</button>}
      </CardHead>
      {form ? (
        <form className={ui.usForm} onSubmit={async (e) => { e.preventDefault(); if (await send({ action: "group-save", ...form })) setForm(null); }}>
          <label className={ui.usField}><span>Group name</span><input className={ui.usInput} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Sales Admin" autoFocus /></label>
          <div className={ui.usField}><span>Sees figures like</span>
            <div className={ui.seg} role="group" aria-label="Sees figures like" style={{ flexWrap: "wrap", width: "fit-content" }}>
              {d.bases.map((b) => <button key={b.id} type="button" title={b.label} className={form.base === b.id ? ui.segOn : ""} aria-pressed={form.base === b.id} onClick={() => setForm({ ...form, base: b.id })}>{SHORT[b.id]}</button>)}
            </div>
          </div>
          <div className={ui.usField} style={{ gridColumn: "1 / -1" }}><span>Menus</span>
            <div className={ui.usPicks}>
              {lockable.map((m) => (
                <span key={m.section} className={ui.usLabel}><Switch on={form.sections.includes(m.section)} onChange={() => toggle(m.section)} label={m.label} />{m.label}</span>
              ))}
            </div>
          </div>
          <div className={ui.usField} style={{ gridColumn: "1 / -1" }}><span>Their AI may use (never more than the menus above show)</span>
            <div className={ui.usPicks}>
              {d.aiAreas.filter((x) => !x.raw || form.base === "mgmt").map((x) => (
                <span key={x.id} className={ui.usLabel}><Switch on={(form.ai || {})[x.id] ?? !x.raw} onChange={(on) => setForm({ ...form, ai: { ...(form.ai || {}), [x.id]: on } })} label={x.label} />{x.label}</span>
              ))}
              <span className={ui.usLabel}><Switch on={form.connector === true} onChange={(on) => setForm({ ...form, connector: on })} label="Connector for new people" />Connector (MCP) for people added to this group</span>
            </div>
          </div>
          {err && <div className={css.warn} style={{ gridColumn: "1 / -1" }}><Icon n="alert" size={16} />{err}</div>}
          <div className={ui.usActions}>
            {form.id && <button type="button" className={`${ui.btn} ${ui.btnSmall} ${ui.usDanger}`} disabled={busy} onClick={async () => { if (window.confirm(`Delete the group ${form.label}?`) && await send({ action: "group-delete", id: form.id })) setForm(null); }}><Icon n="trash" size={14} />Delete group</button>}
            <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => setForm(null)}>Cancel</button>
            <button type="submit" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} disabled={busy || !form.label.trim() || !form.sections.length}>{busy ? "Saving..." : form.id ? "Save group" : "Create group"}</button>
          </div>
        </form>
      ) : (
        <div className={ui.usMenus}>
          {d.groups.map((g) => (
            <div key={g.id} className={ui.usMenu}>
              <div className={ui.usLine}>
                <span className={ui.usLabel}><Icon n="users" size={14} />{g.label}{g.custom && <em className={ui.usAdd}>Made here</em>}</span>
                <span className={ui.swPct}>{g.members} {g.members === 1 ? "person" : "people"}</span>
              </div>
              <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.rowMeta}>{g.sections.filter((id) => lockable.some((m) => m.section === id)).map(menuLabel).join(", ")}</span></div>
              {g.custom && (
                <div className={`${ui.usLine} ${ui.usSub}`}>
                  <span className={ui.rowMeta}>Figures like {SHORT[g.base]}</span>
                  <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => { setErr(""); setForm({ id: g.id, label: g.label, base: g.base, sections: g.sections, ai: g.ai || {}, connector: g.connector === true }); }}><Icon n="edit" size={14} />Edit</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export default function Users() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState(null);   // { tone: 'ok'|'err', text }
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState("");
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState(null);
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState("");
  const load = (refresh) => fetch(`/api/users${refresh ? `?refresh=${refresh}` : ""}`, { cache: "no-store" }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; })
    .then((j) => { setD(j); setPick((p) => (p && j.users.some((x) => x.key === p) ? p : j.users[0]?.key)); }).catch((e) => setErr(String(e.message || e)));
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const u = d?.users.find((x) => x.key === pick);
  const post = async (tag, body, okText) => {
    setBusy(tag); setNote(null);
    const r = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = await r?.json().catch(() => null);
    if (!r?.ok) setNote({ tone: "err", text: j?.error || "That change did not save; the page shows what is stored" });
    else if (okText) setNote({ tone: "ok", text: okText });
    await load(); setBusy("");
    return r?.ok ? j : null;
  };
  const save = (tag, body) => post(tag, { person: u.key, ...body });
  const [delivery, setDelivery] = useState(null);
  const STEP = { requests: "Sent", delivered: "Delivered", opened: "Opened", clicks: "Clicked", softBounces: "Soft bounce", hardBounces: "Bounced", blocked: "Blocked", spam: "Marked as spam", invalid: "Invalid address", deferred: "Delayed", error: "Error", unsubscribed: "Unsubscribed" };
  const checkDelivery = async () => {
    // Sent through Odoo and Microsoft 365: Odoo confirmed it left (it refuses loudly otherwise)
    if (u.lastInvite?.via === "odoo") { setDelivery({ key: u.key, text: `Sent from ${u.lastInvite.from || "orders@worthy.nz"} by Microsoft 365, ${when(u.lastInvite.t)}` }); return; }
    setBusy("delivery"); setDelivery(null);
    const r = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "email-status" }) }).catch(() => null);
    const j = await r?.json().catch(() => null);
    setBusy("");
    if (!r?.ok) { setDelivery({ key: u.key, text: j?.error || "Could not read Brevo" }); return; }
    const mine = (j.events || []).filter((e) => u.lastMessageId && e.messageId === u.lastMessageId).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const all = j.events || [];
    const text = mine.length ? mine.map((e) => `${STEP[e.event] || e.event} ${when(e.date)}${e.reason ? ` (${e.reason})` : ""}`).join(" · ")
      : u.lastMessageId ? "Brevo has no record of it yet" : `This invite was sent before tracking began. Latest invites: ${all.slice(0, 4).map((e) => `${STEP[e.event] || e.event}${e.reason ? ` (${e.reason})` : ""}`).join(", ") || "none"}`;
    setDelivery({ key: u.key, text });
  };
  const sendInvite = () => post("invite", { action: "invite", person: u.key }, `Invite emailed to ${u.email}`);
  const showPreview = async () => {
    setBusy("preview"); setNote(null);
    const r = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "preview", person: u.key }) }).catch(() => null);
    const j = await r?.json().catch(() => null);
    setBusy("");
    if (!r?.ok) { setNote({ tone: "err", text: j?.error || "Could not build the preview" }); return; }
    setPreview(j);
  };
  const remove = async () => {
    if (!window.confirm(`Remove ${u.name}? Their dashboard and connector access, settings and password are deleted. This cannot be undone.`)) return;
    const ok = await post("remove", { action: "remove", person: u.key }, `${u.name} removed`);
    if (ok) setPick(null);
  };

  const [q2, setQ2] = useState("");
  const [kind, setKind] = useState("all");
  const KINDS = { signin: ["signin", "connector-signin", "password-set", "reset-sent", "invite-sent"], view: ["view"], blocked: ["blocked", "signin-failed", "email-failed"] };
  const log = useMemo(() => {
    const t = q2.trim().toLowerCase();
    const rows = (d?.activity || []).filter((a) => kind === "all" || (kind === "change" ? !Object.values(KINDS).flat().includes(a.kind) : KINDS[kind].includes(a.kind)));
    const out = [];
    for (const a of rows) {
      const last = out[out.length - 1];
      if (last && last.kind === a.kind && last.person === a.person && (last.path || "") === (a.path || "") && last.by === a.by && Date.parse(last.t) - Date.parse(a.t) < 10 * 60000) { last.times = (last.times || 1) + 1; continue; }
      out.push({ ...a });
    }
    return t ? out.filter((a) => `${a.who || ""} ${a.byName || ""} ${a.email || ""} ${a.path || ""} ${a.what || ""} ${a.kind}`.toLowerCase().includes(t)) : out;
  }, [d, q2, kind]);   // eslint-disable-line react-hooks/exhaustive-deps
  const describe = (a) => {
    switch (a.kind) {
      case "signin": return "Signed in to the dashboard";
      case "connector-signin": return "Connected Claude or ChatGPT";
      case "signin-failed": return `${a.via === "connector" ? "Connector sign-in" : "Sign-in"} failed${a.person ? "" : ` (${a.email || "unknown email"})`}`;
      case "view": return `Opened ${pageName(a.path)}`;
      case "blocked": return `Blocked: ${a.path?.startsWith("/api/") ? "locked card" : pageName(a.path)}`;
      case "access": return `${a.on ? "Turned on" : "Turned off"} ${a.what} for ${a.who}`;
      case "group": return `Moved ${a.who} to ${SHORT[a.group] || a.groupLabel || "another group"}`;
      case "group-saved": return `Saved the group ${a.label || a.groupLabel}`;
      case "group-deleted": return `Deleted the group ${a.label}`;
      case "own-details": return `${a.who} updated their details`;
      case "lead-saved": return `Saved ${a.label || a.who}${a.teamName ? ` (${a.teamName})` : ""}`;
      case "lead-removed": return `Removed ${a.label || a.who}`;
      case "lead-signout": return `Signed ${a.who} out everywhere`;
      case "rep-saved": return `Saved salesperson ${a.label || a.key}`;
      case "rep-removed": return `Removed salesperson ${a.key}`;
      case "qlimit": return `Set ${a.who}'s questions a day to ${a.n ?? "the default"}`;
      case "ai": return `${a.on ? "Let" : "Stopped"} ${a.who}'s AI ${a.on ? "use" : "using"} ${((d?.aiAreas || []).find((x) => x.id === a.area)?.label || (d?.users || []).flatMap((x) => x.repAi || []).find((x) => x.id === a.area)?.label || a.area).toLowerCase()}`;
      case "dashboard": return `${a.on ? "Gave" : "Removed"} dashboard access ${a.on ? "to" : "from"} ${a.who}`;
      case "connector": return `${a.on ? "Gave" : "Removed"} connector access ${a.on ? "to" : "from"} ${a.who}`;
      case "invite-sent": return `Emailed an invite to ${a.who}`;
      case "reset-sent": return `Password reset link emailed to ${a.who}`;
      case "password-set": return a.how === "settings" ? `${a.who} changed their password` : `${a.who} set their password`;
      case "user-added": return `Added ${a.who} (${SHORT[a.group] || a.groupLabel || "no group"})`;
      case "user-edited": return `Edited ${a.who}'s details`;
      case "user-removed": return `Removed ${a.name || a.who}`;
      case "email-failed": return `Email to ${a.who} failed`;
      default: return a.kind;
    }
  };
  const actor = (a) => (a.by ? a.byName || a.by : a.who);
  const match = (x) => !q || `${x.name} ${x.email || ""}`.toLowerCase().includes(q.toLowerCase());
  const groupsOf = d ? [
    { id: "dash", title: "Dashboard", list: d.users.filter((x) => x.dashboard && match(x)) },
    { id: "conn", title: "Connector only", list: d.users.filter((x) => !x.dashboard && x.connector && match(x)) },
    { id: "none", title: "No access", list: d.users.filter((x) => !x.dashboard && !x.connector && match(x)) },
  ].filter((g) => g.list.length) : [];

  const personRow = (x) => (
    <button key={x.key} type="button" className={`${ui.swRow} ${ui.usPerson} ${pick === x.key ? ui.usOn : ""}`} onClick={() => { setPick(x.key); setNote(null); setEdit(null); }} aria-pressed={pick === x.key}>
      <span className={`${ui.swBadge} ${pick === x.key ? ui.swBadgeTop : ""}`} aria-hidden="true">{initials(x.name)}</span>
      <span className={ui.swName}>{x.name}<small>{x.group ? SHORT[x.group] || x.groupLabel : "No group"}{x.connector ? " · Connector" : ""} · {x.lastSeen ? `seen ${ago(x.lastSeen)}` : "not seen yet"}</small></span>
      <Status s={x.status} />
    </button>
  );

  const pending = d?.users.filter((x) => x.status === "invited" || x.status === "not-invited") || [];
  return (
    <div className={css.page}>
      <SiteNav current="users" />
      <div className={css.wrap} style={{ marginTop: 14, maxWidth: "none" }}>
        <div id="main" tabIndex={-1} className={ui.usTop}>
          <h1 className={st.title}>Users</h1>
          {d && !adding && <button type="button" className={`${ui.btn} ${ui.btnDark}`} onClick={() => setAdding(true)}><Icon n="plus" size={15} />Add user</button>}
        </div>
        {err && <Card><div className={css.warn}><Icon n="alert" size={16} />{err}</div></Card>}
        {!d && !err && <Skeleton height={320} />}
        {d && (<>
          {adding && <AddUser groups={d.groups} onCancel={() => setAdding(false)} onDone={async (j) => {
            setAdding(false); await load(); setPick(j.person);
            setNote(j.sendError ? { tone: "err", text: `Added, but the invite did not send: ${j.sendError}` } : { tone: "ok", text: j.invited ? "Added and invite emailed" : "Added. Send the invite when ready." });
          }} />}

          <PillTiles columns={4} items={[
            { label: "Dashboard access", value: String(d.users.filter((x) => x.dashboard).length) },
            { label: "Connector (MCP) access", value: String(d.users.filter((x) => x.connector).length) },
            { label: "Waiting to set up", value: String(pending.length), tone: pending.length ? "flat" : "up" },
            { label: "Blocked attempts logged", value: String((d.activity || []).filter((a) => a.kind === "blocked").length), tone: "down" },
          ]} />

          <div className={ui.usLayout}>
            <Card>
              <CardHead icon="users" title="People"><span className={ui.swPct}>{d.users.length}</span></CardHead>
              <input className={ui.usInput} style={{ marginBottom: 12 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" aria-label="Search people" />
              {groupsOf.map((g) => (
                <div key={g.id}>
                  <div className={ui.usGroupHead}>{g.title} · {g.list.length}</div>
                  <div className={ui.swList}>{g.list.map(personRow)}</div>
                </div>
              ))}
              {!groupsOf.length && <div className={ui.empty}>Nobody matches</div>}
            </Card>

            {u && (
              <Card>
                <CardHead icon="user" title={u.name}><Status s={u.status} /><Pill>{u.groupLabel}</Pill></CardHead>
                {edit ? (
                  <form className={ui.usForm} style={{ marginBottom: 14 }} onSubmit={async (e) => { e.preventDefault(); if (await post("edit", { action: "edit", person: u.key, ...edit }, "Saved")) setEdit(null); }}>
                    <label className={ui.usField}><span>Name</span><input className={ui.usInput} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
                    <label className={ui.usField}><span>Work email</span><input className={ui.usInput} type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></label>
                    <div className={ui.usActions}>
                      <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => setEdit(null)}>Cancel</button>
                      <button type="submit" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} disabled={busy === "edit"}>Save</button>
                    </div>
                  </form>
                ) : (
                  <div className={ui.rowMeta} style={{ margin: "-6px 0 14px" }}>
                    {u.email || "No email on file"} · {SOURCE[u.source]}{u.via ? ` (${u.via})` : ""}
                  </div>
                )}
                {note && <div className={note.tone === "ok" ? ui.usOk : css.warn} style={{ marginBottom: 14 }} role="status"><Icon n={note.tone === "ok" ? "check" : "alert"} size={16} />{note.text}</div>}

                <div className={ui.usTop2}>
                  <div className={ui.usStack}>
                  <div className={ui.usMenu}>
                      <div className={ui.usLine}><span className={ui.usLabel}><Icon n="grid" size={14} />Dashboard access</span>
                        <Switch on={u.dashboard} disabled={busy === "dashboard"} label={`Dashboard access for ${u.name}`} onChange={(on) => save("dashboard", { dashboard: on })} /></div>
                      <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}>Group</span>
                        <select className={`${ui.usInput} ${ui.usSelect}`} value={u.group || ""} disabled={busy === "group"} aria-label={`Group for ${u.name}`} onChange={(e) => e.target.value && save("group", { group: e.target.value })}>
                          {!u.group && <option value="">No group</option>}
                          {d.groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                        </select></div>
                    </div>
                  <div className={ui.usMenu}>
                      <div className={ui.usLine}><span className={ui.usLabel}><Icon n="user" size={14} />Sign-in</span><Status s={u.status} /></div>
                      <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}>Questions a day <small className={ui.usHint}>Worthy&apos;s AI: Ask a question and My Sales</small></span>
                        <input className={ui.usInput} style={{ width: 96, textAlign: "right" }} type="number" min="1" max="1000" key={`${u.key}-${u.qlimit}`} defaultValue={u.qlimit || ""} placeholder={String(d.defaultLimit)} aria-label={`Questions a day for ${u.name}`}
                          onBlur={(e) => { const v = e.target.value.trim(); if (String(u.qlimit || "") !== v) save("qlimit", { qlimit: v === "" ? null : Number(v) }); }} /></div>
                      <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}>Password</span><span className={ui.rowMeta}>{u.passwordSet ? (u.passwordHow === "kept" ? "Kept their current one" : `Changed ${when(u.passwordSet)}`) : u.source === "rep" ? "Their access code" : "Not set yet"}</span></div>
                      <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}>Invite</span><span className={ui.rowMeta}>{u.invitedAt ? `Sent ${ago(u.invitedAt)}${u.invites > 1 ? ` (${u.invites} times)` : ""}` : "Not sent"}
                        {u.invitedAt && <button type="button" className={`${ui.btn} ${ui.btnSmall}`} style={{ marginLeft: 8 }} disabled={busy === "delivery"} onClick={checkDelivery}>{busy === "delivery" ? "Checking..." : "Check delivery"}</button>}</span></div>
                      {delivery && delivery.key === u.key && <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}>Delivery</span><span className={ui.rowMeta}>{delivery.text}</span></div>}
                      <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}>Dashboard last used</span><span className={ui.rowMeta}>{u.lastDash ? when(u.lastDash) : "No record yet"}</span></div>
                      <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}>Connector last used</span><span className={ui.rowMeta}>{u.lastConnector ? when(u.lastConnector) : "No record yet"}</span></div>
                      {u.source === "rep" && <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}>My Sales app last used</span><span className={ui.rowMeta}>{u.lastApp ? when(u.lastApp) : "No record yet"}</span></div>}
                      <div className={ui.usActions} style={{ padding: "10px 0 8px" }}>
                        {u.source === "rep" && <button type="button" className={`${ui.btn} ${ui.btnSmall}`} disabled={busy === "signout"} onClick={() => window.confirm(`Sign ${u.name} out of the connector and My Sales app everywhere? They sign in again with their password.`) && post("signout", { action: "lead-signout", key: u.key }, `${u.name} is signed out everywhere`)}><Icon n="out" size={14} />Sign out everywhere</button>}
                        <button type="button" className={`${ui.btn} ${ui.btnSmall}`} disabled={busy === "preview" || (!u.dashboard && !u.connector)} onClick={showPreview}><Icon n="eye" size={14} />Preview email</button>
                        <button type="button" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} disabled={busy === "invite" || !u.email || (!u.dashboard && !u.connector)} onClick={sendInvite}>
                          <Icon n="mail" size={14} />{busy === "invite" ? "Sending..." : u.status === "active" ? "Send password reset and setup" : u.invitedAt ? "Resend invite" : "Send invite"}</button>
                      </div>
                    </div>
                  </div>
                  <div className={ui.usMenu}>
                    <div className={ui.usLine}><span className={ui.usLabel}><Icon n="sparkle" size={14} />Ask a question <small className={ui.usHint}>Worthy&apos;s AI, in the dashboard</small></span>
                      <Switch on={u.chat} disabled={busy === "chat" || !u.dashboard} label={`Ask a question for ${u.name}`} onChange={(on) => save("chat", { id: "chat", on })} /></div>
                    <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}><Icon n="link" size={14} />Connector (MCP) <small className={ui.usHint}>their own Claude or ChatGPT</small></span>
                      <Switch on={u.connector} disabled={busy === "connector"} label={`Connector for ${u.name}`} onChange={(on) => save("connector", { connector: on })} /></div>
                    {u.source === "rep" && u.role !== "marketing" && <div className={`${ui.usLine} ${ui.usSub}`}><span className={ui.usLabel}><Icon n="devices" size={14} />My Sales app <small className={ui.usHint}>Worthy&apos;s AI, on their phone</small></span>
                      <Switch on={u.app !== false} disabled={busy === "app"} label={`My Sales app for ${u.name}`} onChange={(on) => { const l = d.teams.leads.find((x) => x.key === u.key); if (l) post("app", { action: "lead-save", key: l.key, label: l.label, email: l.email || u.email, role: l.role, teamName: l.teamName, self: l.self, members: l.members, enabled: l.enabled, app: on }, on ? "My Sales app on" : "My Sales app off"); }} /></div>}
                    {u.source === "rep" && <div className={ui.usGroupHead} style={{ margin: "12px 0 2px" }}>{u.role === "marketing" ? "Their connector may use" : "Their connector and My Sales app may use"}</div>}
                    {u.source === "rep" && u.repAi.map((x) => (
                      <div key={x.id} className={`${ui.usLine} ${ui.usSub}`}>
                        <span className={ui.usLabel}>{x.label}{!x.on && <em>Off</em>}</span>
                        <Switch on={x.on} disabled={busy === `ai.${x.id}`} label={`${x.label} for ${u.name}`} onChange={(on) => save(`ai.${x.id}`, { ai: { area: x.id, on } })} />
                      </div>
                    ))}
                    {(u.source !== "rep" || u.dashboard) && <div className={ui.usGroupHead} style={{ margin: "12px 0 2px" }}>{u.source === "rep" ? "Ask a question may use" : "Their AI may use"}</div>}
                    {(u.source !== "rep" || u.dashboard) && u.ai.map((x) => (
                      <div key={x.id} className={`${ui.usLine} ${ui.usSub}`}>
                        <span className={ui.usLabel} style={{ opacity: x.visible ? 1 : 0.55 }}>{x.label}{!x.visible && <em className={ui.usOff}>{x.raw ? "Management figures only" : "Not on their dashboard"}</em>}{x.visible && !x.on && <em>Off</em>}</span>
                        <Switch on={x.on} disabled={!x.visible || busy === `ai.${x.id}` || (!u.chat && !u.connector)} label={`${x.label} for ${u.name}`} onChange={(on) => save(`ai.${x.id}`, { ai: { area: x.id, on } })} />
                      </div>
                    ))}
                  </div>
                </div>

                <div className={ui.usGroupHead}>Menus and cards</div>
                <div className={ui.usMasonry} style={{ opacity: u.dashboard ? 1 : 0.55 }}>
                  {d.lockable.map((m) => {
                    const s8 = u.menus.find((x) => x.section === m.section) || {};
                    const menuOn = Boolean(s8.on);
                    return (
                      <div key={m.section} className={ui.usMenu}>
                        <div className={ui.usLine}>
                          <span className={ui.usLabel}><Icon n="grid" size={14} />{m.label}{menuOn && !s8.inGroup && <em className={ui.usAdd}>Added</em>}</span>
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

                {u.source === "added" && !edit && (
                  <div className={ui.usActions} style={{ marginTop: 14 }}>
                    <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => setEdit({ name: u.name, email: u.email || "" })}><Icon n="edit" size={14} />Edit details</button>
                    <button type="button" className={`${ui.btn} ${ui.btnSmall} ${ui.usDanger}`} disabled={busy === "remove"} onClick={remove}><Icon n="trash" size={14} />Remove user</button>
                  </div>
                )}
              </Card>
            )}
          </div>

          <Teams d={d} reload={load} onPick={(k) => { setPick(k); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
          <Groups d={d} lockable={d.lockable} reload={load} />

          <Card>
            <Fold id="users-activity" icon="calendar" title="Activity" summary={`${log.length} entries${q2 ? ` matching "${q2}"` : ""} · latest ${log[0] ? when(log[0].t) : "none"}`}>
              <div className={ui.usLine} style={{ padding: "0 0 12px", flexWrap: "wrap" }}>
                <input className={ui.usInput} style={{ maxWidth: 340 }} value={q2} onChange={(e) => setQ2(e.target.value)} placeholder="Search a person or an action" aria-label="Search the activity" />
                <div className={ui.seg} role="group" aria-label="Which activity" style={{ flexWrap: "wrap" }}>
                  {[["all", "Everything"], ["signin", "Sign-ins"], ["view", "Pages opened"], ["change", "Changes"], ["blocked", "Blocked and failed"]].map(([id, label]) => (
                    <button key={id} type="button" className={kind === id ? ui.segOn : ""} aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>
                  ))}
                </div>
              </div>
              {!log.length ? <div className={ui.empty}>Nothing matches</div> : (
                <div className={ui.tableWrap}>
                  <table className={ui.table}>
                    <caption className="sr-only">Activity</caption>
                    <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th></tr></thead>
                    <tbody>
                      {log.slice(0, 300).map((a, i) => (
                        <tr key={`${a.t}-${i}`}>
                          <td style={{ whiteSpace: "nowrap" }}>{when(a.t)}</td>
                          <td>{actor(a)}</td>
                          <td>{describe(a)}{a.times > 1 && <span className={ui.usSt} style={{ marginLeft: 8 }}>{a.times} times</span>}{["blocked", "signin-failed", "email-failed"].includes(a.kind) && <span className={`${ui.usSt} ${ui.usStBad}`} style={{ marginLeft: 8 }}>{a.kind === "blocked" ? "Blocked" : "Failed"}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Fold>
          </Card>
        </>)}
      </div>

      {preview && (
        <div className={ui.usModal} role="dialog" aria-modal="true" aria-label="Email preview" onClick={() => setPreview(null)}>
          <div className={ui.usModalBox} onClick={(e) => e.stopPropagation()}>
            <div className={ui.usLine} style={{ padding: "0 0 12px" }}>
              <span className={ui.usLabel}><Icon n="mail" size={15} /><b>{preview.subject}</b></span>
              <button type="button" className={`${ui.btn} ${ui.btnSmall}`} onClick={() => setPreview(null)}><Icon n="close" size={14} />Close</button>
            </div>
            <iframe title="Email preview" sandbox="" srcDoc={preview.html} className={ui.usFrame} />
          </div>
        </div>
      )}
    </div>
  );
}
