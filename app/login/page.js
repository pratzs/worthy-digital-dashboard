"use client";

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/app/design/icons';
import css from './login.module.css';

export default function LoginPage() {
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [error, setError]       = useState('');
  const [loading, setLoading]   = useState(false);
  const [forgot, setForgot]     = useState(false);   // Forgot password: emails a one-time link (30 Nov 2026)
  const [sentMsg, setSentMsg]   = useState('');
  const sendReset = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    setLoading(true); setError('');
    const r = await fetch('/api/auth/forgot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim() }) }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    setLoading(false);
    if (!r?.ok) { setError('Network error, please try again'); return; }
    setSentMsg(j.message);
  };
  const router = useRouter();

  const submit = async (e) => {
    e.preventDefault();
    if (!password || !email.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/login', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ email: email.trim(), password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data?.error || 'Incorrect email or password');
        setLoading(false);
        return;
      }
      const data = await res.json().catch(() => ({}));
      router.replace(data?.home || '/');
      router.refresh();
    } catch (err) {
      setError('Network error, please try again');
      setLoading(false);
    }
  };

  return (
    <div className={css.page}>
      <div className={css.box}>
        {/* Worthy logo */}
        <img src="/logo-black.png" alt="Worthy" className={css.logo} />

        <div className={css.card}>
          {/* Title */}
          <h1 className={css.title}><span className={css.chip}><Icon n="grid" size={16} /></span>Worthy Accounts Dashboard</h1>
          <p className={css.sub}>
            Restricted Access. Don&apos;t try to login if you are not authorized to use this dashboard.
          </p>

          {forgot ? (
            <form onSubmit={sendReset} className={css.form}>
              <label htmlFor="forgot-email" className={css.label}><Icon n="mail" size={13} />Work email</label>
              <input id="forgot-email" type="email" autoFocus autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@worthy.nz" className={css.input} />
              {sentMsg && <div className={css.sub} role="status" style={{ marginTop: 4 }}>{sentMsg}</div>}
              {error && <div className={css.err} role="alert"><Icon n="alert" size={14} />{error}</div>}
              <button type="submit" disabled={loading || !email.trim() || Boolean(sentMsg)} className={css.btn}>{loading ? 'Sending...' : 'Email me a link'}</button>
              <button type="button" className={css.link} onClick={() => { setForgot(false); setSentMsg(''); setError(''); }}>Back to sign in</button>
            </form>
          ) : (
          <form onSubmit={submit} className={css.form}>
            <label htmlFor="login-email" className={css.label}><Icon n="mail" size={13} />Work email</label>
            <input
              id="login-email"
              type="email"
              autoFocus
              autoComplete="username"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@worthy.nz"
              className={css.input}
            />
            <label htmlFor="login-password" className={css.label}><Icon n="users" size={13} />Password</label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="Enter password"
              className={`${css.input} ${error ? css.inputErr : ''}`}
            />
            {error && (
              <div className={css.err} role="alert"><Icon n="alert" size={14} />{error}</div>
            )}
            <button
              type="submit"
              disabled={loading || !password || !email.trim()}
              className={css.btn}
            >
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
            <button type="button" className={css.link} onClick={() => { setForgot(true); setError(''); }}>Forgot password, or first time here?</button>
          </form>
          )}
        </div>

        {/* Help text */}
        <div className={css.help}>
          <span className={css.chip}><Icon n="user" size={15} /></span>
          <div>
            <div className={css.helpTitle}>Need access?</div>
            New here? Use the link in your invite email to set your password. No invite yet? Ask Worthy&apos;s Digital Commerce Lead.
          </div>
        </div>

        <div className={css.foot}>
          Worthy · Internal Use Only
        </div>
      </div>
    </div>
  );
}
