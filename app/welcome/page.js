"use client";
/* Set or reset your password from the emailed link (30 Nov 2026). Same look as the sign-in page. */
import { useEffect, useState } from "react";
import { Icon } from "@/app/design/icons";
import css from "../login/login.module.css";

const SITE = "https://worthy-digital-dashboard.vercel.app";

export default function Welcome() {
  const [t, setT] = useState("");
  const [info, setInfo] = useState(null);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  useEffect(() => {
    const tok = new URLSearchParams(window.location.search).get("t") || "";
    setT(tok);
    // The token leaves the address bar (and browser history) at once
    try { window.history.replaceState(null, "", "/welcome"); } catch { /* old browser */ }
    fetch(`/api/auth/welcome?t=${encodeURIComponent(tok)}`, { cache: "no-store" }).then((r) => r.json()).then(setInfo).catch(() => setInfo({ ok: false, error: "Network error, please try again" }));
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (pw !== pw2) { setError("The two passwords do not match"); return; }
    setBusy(true); setError("");
    const r = await fetch("/api/auth/welcome", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t, password: pw }) }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { setError(j?.error || "That did not save, please try again"); return; }
    setDone(j);
  };

  const mcpUrl = `${SITE}/api/${info?.rep ? "rep-mcp" : "mcp"}`;
  return (
    <div className={css.page}>
      <div className={css.box}>
        <img src="/logo-black.png" alt="Worthy" className={css.logo} />
        <div className={css.card}>
          {!info ? <p className={css.sub}>Checking your link…</p> : !info.ok ? (<>
            <h1 className={css.title}><span className={css.chip}><Icon n="alert" size={16} /></span>Link expired</h1>
            <p className={css.sub}>{info.error} You can also use Forgot password on the sign-in page.</p>
            <a href="/login" className={css.btn} style={{ textDecoration: "none" }}>Go to sign in</a>
          </>) : done ? (<>
            <h1 className={css.title}><span className={css.chip}><Icon n="check" size={16} /></span>Password saved</h1>
            <p className={css.sub}>From now on, sign in with {info.email} and this password.</p>
            {done.connector && (
              <div className={css.sub} style={{ marginTop: 14 }}>
                <b>Worthy Reports in Claude or ChatGPT:</b> add a custom connector named Worthy Reports with this URL, then sign in with the same email and password.
                <div style={{ marginTop: 8, padding: "9px 12px", borderRadius: 10, background: "rgba(20,22,20,.05)", fontFamily: "Consolas, monospace", fontSize: 13, wordBreak: "break-all", userSelect: "all" }}>{mcpUrl}</div>
              </div>
            )}
            {done.dashboard ? <a href={done.home || "/"} className={css.btn} style={{ textDecoration: "none" }}>Open the dashboard</a>
              : done.connector ? <a href="https://claude.ai/settings/connectors" className={css.btn} style={{ textDecoration: "none" }}>Open Claude connectors</a> : null}
          </>) : (<>
            <h1 className={css.title}><span className={css.chip}><Icon n="users" size={16} /></span>{info.kind === "reset" ? "Set a new password" : `Welcome, ${info.name || "there"}`}</h1>
            <p className={css.sub}>Choose your own password for {info.email}. At least 10 characters; a short sentence is easiest to remember.</p>
            <form onSubmit={submit} className={css.form}>
              <input type="email" value={info.email || ""} autoComplete="username" readOnly hidden />
              <label htmlFor="pw1" className={css.label}><Icon n="users" size={13} />New password</label>
              <input id="pw1" type="password" autoFocus autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} className={`${css.input} ${error ? css.inputErr : ""}`} />
              <label htmlFor="pw2" className={css.label}><Icon n="users" size={13} />Type it again</label>
              <input id="pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} className={`${css.input} ${error ? css.inputErr : ""}`} />
              {error && <div className={css.err} role="alert"><Icon n="alert" size={14} />{error}</div>}
              <button type="submit" disabled={busy || pw.length < 10 || !pw2} className={css.btn}>{busy ? "Saving..." : "Save my password"}</button>
            </form>
          </>)}
        </div>
        <div className={css.foot}>Worthy · Internal Use Only</div>
      </div>
    </div>
  );
}
