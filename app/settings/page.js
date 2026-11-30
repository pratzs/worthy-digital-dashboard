"use client";
/* Settings (30 Nov 2026): your own name, email and password, or a reset link to yourself. Everyone signed in. */
import SiteNav from "@/app/design/SiteNav";
import { useEffect, useState } from "react";
import { Card, CardHead, Icon, Pill, Skeleton, ui } from "@/app/design/ui";
import css from "../rep-usage/rep-usage.module.css";
import st from "../page.module.css";

const when = (iso) => { try { return new Date(iso).toLocaleDateString("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short", year: "numeric" }); } catch { return iso; } };
const post = async (body) => {
  const r = await fetch("/api/auth/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const j = await r?.json().catch(() => ({}));
  return r?.ok ? { ok: true, ...j } : { ok: false, error: j?.error || "That did not save, please try again" };
};
const Note = ({ n }) => (n ? <div className={n.ok ? ui.usOk : css.warn} role="status" style={{ gridColumn: "1 / -1" }}><Icon n={n.ok ? "check" : "alert"} size={16} />{n.text}</div> : null);

export default function Settings() {
  const [me, setMe] = useState(null);
  const [d, setD] = useState({ name: "", email: "", current: "" });
  const [pw, setPw] = useState({ current: "", next: "", again: "" });
  const [n1, setN1] = useState(null);
  const [n2, setN2] = useState(null);
  const [busy, setBusy] = useState("");
  const [loadErr, setLoadErr] = useState("");
  const load = () => fetch("/api/auth/account", { cache: "no-store" }).then(async (r) => { const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || "Could not load your details"); return j; })
    .then((j) => { setMe(j); setD({ name: j.name || "", email: j.email || "", current: "" }); }).catch((e) => setLoadErr(String(e.message || e)));
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const emailChanged = me && d.email.trim().toLowerCase() !== String(me.email || "").toLowerCase();
  const saveDetails = async (e) => {
    e.preventDefault(); setBusy("d"); setN1(null);
    const r = await post({ action: "details", name: d.name, email: d.email, current: d.current });
    setBusy(""); setN1(r.ok ? { ok: true, text: "Saved" } : { ok: false, text: r.error });
    if (r.ok) load();
  };
  const savePw = async (e) => {
    e.preventDefault();
    if (pw.next !== pw.again) { setN2({ ok: false, text: "The two new passwords do not match" }); return; }
    setBusy("p"); setN2(null);
    const r = await post({ action: "password", current: pw.current, next: pw.next });
    setBusy(""); setN2(r.ok ? { ok: true, text: "Password changed. Use it next time you sign in, here and in Claude or ChatGPT." } : { ok: false, text: r.error });
    if (r.ok) { setPw({ current: "", next: "", again: "" }); load(); }
  };
  const sendLink = async () => {
    setBusy("l"); setN2(null);
    const r = await post({ action: "reset-link" });
    setBusy(""); setN2(r.ok ? { ok: true, text: `A link to set a new password is on its way to ${r.to}. It expires in 24 hours.` } : { ok: false, text: r.error });
  };

  return (
    <div className={css.page}>
      <SiteNav current="settings" />
      <div className={css.wrap} style={{ marginTop: 14, maxWidth: "none" }}>
        <div id="main" tabIndex={-1}><h1 className={st.title}>Settings</h1></div>
        {loadErr ? <Card><div className={css.warn}><Icon n="alert" size={16} />{loadErr}</div></Card> : !me ? <Skeleton height={260} /> : (
          <div className={ui.gaugeRow} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", marginBottom: 0 }}>
            <Card>
              <CardHead icon="user" title="Your details">{me.group && <Pill>{me.group}</Pill>}</CardHead>
              <form className={ui.usForm} onSubmit={saveDetails}>
                <label className={ui.usField}><span>Name</span><input className={ui.usInput} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} autoComplete="name" /></label>
                <label className={ui.usField}><span>Work email</span><input className={ui.usInput} type="email" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} autoComplete="email" /></label>
                {emailChanged && <label className={ui.usField} style={{ gridColumn: "1 / -1" }}><span>Current password, to change your email</span><input className={ui.usInput} type="password" value={d.current} onChange={(e) => setD({ ...d, current: e.target.value })} autoComplete="current-password" /></label>}
                <div className={ui.usChecks}>
                  <span className={ui.usSt + " " + (me.dashboard ? ui.usStActive : ui.usStNone)}>Dashboard {me.dashboard ? "on" : "off"}</span>
                  <span className={ui.usSt + " " + (me.connector ? ui.usStActive : ui.usStNone)}>Connector (MCP) {me.connector ? "on" : "off"}</span>
                </div>
                <Note n={n1} />
                <div className={ui.usActions}><button type="submit" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} disabled={busy === "d" || !d.name.trim() || (emailChanged && !d.current)}>{busy === "d" ? "Saving..." : "Save details"}</button></div>
              </form>
            </Card>

            <Card>
              <CardHead icon="users" title="Password">{me.passwordSet && <span className={ui.rowMeta}>Last set {when(me.passwordSet)}</span>}</CardHead>
              <form className={ui.usForm} onSubmit={savePw}>
                <input type="email" value={me.email || ""} autoComplete="username" readOnly hidden />
                {me.mustSetOwn ? <div className={css.warn} style={{ gridColumn: "1 / -1" }}><Icon n="alert" size={16} />Set your own password now: as Administrator, the shared Management password no longer signs you in.</div>
                  : <label className={ui.usField} style={{ gridColumn: "1 / -1" }}><span>Current password</span><input className={ui.usInput} type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" /></label>}
                <label className={ui.usField}><span>New password (10 characters or more)</span><input className={ui.usInput} type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" /></label>
                <label className={ui.usField}><span>New password again</span><input className={ui.usInput} type="password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} autoComplete="new-password" /></label>
                <Note n={n2} />
                <div className={ui.usActions}>
                  <button type="button" className={`${ui.btn} ${ui.btnSmall}`} disabled={busy === "l"} onClick={sendLink}><Icon n="mail" size={14} />{busy === "l" ? "Sending..." : "Email me a reset link instead"}</button>
                  <button type="submit" className={`${ui.btn} ${ui.btnSmall} ${ui.btnDark}`} disabled={busy === "p" || (!me.mustSetOwn && !pw.current) || pw.next.length < 10 || !pw.again}>{busy === "p" ? "Saving..." : "Change password"}</button>
                </div>
              </form>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
