"use client";
/* What this person may see (30 Nov 2026). useAccess() reads /api/auth/me once per page (shared by every card); Lockable
   shows a card normally, or, when management has switched it off for this person (Users page), only its title over a
   frosted, faded layer with a lock. Nothing of the real card is rendered when locked: the shapes under the frost are
   placeholders, so no figure can be read out of the page. The server refuses the card's own data as well
   (lib/access.js, middleware.js). Look: app/design/look.css (lk* classes). */
import { useEffect, useState } from "react";
import { Card, CardHead, ui as u } from "@/app/design/ui";

let mePromise = null;
const KEY = "wdd-me-hidden-v1";
function readMe() {
  if (!mePromise) mePromise = fetch("/api/auth/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return mePromise;
}
export function useAccess() {
  const [hidden, setHidden] = useState(() => { try { return new Set(JSON.parse(sessionStorage.getItem(KEY) || "[]")); } catch { return new Set(); } });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let stop = false;
    readMe().then((j) => {
      if (stop) return;
      const h = new Set(j?.hidden || []);
      setHidden(h); setReady(true);
      try { sessionStorage.setItem(KEY, JSON.stringify([...h])); } catch { /* private window */ }
    });
    return () => { stop = true; };
  }, []);
  // id: one lock id, or several (locked if any of them is off, e.g. the menu or the card)
  return { hidden, ready, isLocked: (id) => (Array.isArray(id) ? id.some((x) => hidden.has(x)) : hidden.has(id)) };
}

/** The premium lock: a rounded padlock with a soft shackle. */
export function LockIcon({ size = 30 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M10.5 14V10.8a5.5 5.5 0 0 1 11 0V14" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="6.5" y="13.5" width="19" height="14" rx="4.5" fill="currentColor" />
      <circle cx="16" cy="19.6" r="1.9" fill="#fff" />
      <path d="M16 21v2.6" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
}

/** A locked card: the title stays, the body is placeholders under frosted glass, with the lock in the middle. */
export function LockedCard({ title, icon = "grid", style, height = 220 }) {
  return (
    <Card style={style} className={u.lkCard}>
      <CardHead icon={icon} title={title} />
      <div className={u.lkBody} style={{ minHeight: height }} tabIndex={0} aria-label={`${title} is locked. Ask an admin if you should see this.`}>
        <div className={u.lkGhost} aria-hidden="true"><i /><i /><i /><i /><b /><b /><b /></div>
        <div className={u.lkGlass}>
          <span className={u.lkLock}><LockIcon /></span>
          <span className={u.lkTip}>Ask an admin if you should see this</span>
        </div>
      </div>
    </Card>
  );
}

/** Wraps a card: the card itself, or its locked version when switched off for this person. */
export function Lockable({ id, title, icon, style, height, children }) {
  const { isLocked } = useAccess();
  if (isLocked(id)) return <LockedCard title={title} icon={icon} style={style} height={height} />;
  return children;
}
