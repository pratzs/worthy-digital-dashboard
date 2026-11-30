"use client";

/**
 * One navigation for every dashboard page (left sidebar, 27 Nov 2026; docs/DESIGN-PLAYBOOK.md section 9).
 *
 * Labelled groups with an icon each, only the pages this person's department may open (from /api/auth/me). The Command
 * Center's own tabs live inside the sidebar under Marketing, so there is no second menu bar. Open by default; it collapses
 * to icons (remembered in this browser); on a phone it is a drawer opened from a menu button. Every page keeps a Back
 * button and a trail. Accessibility: Skip to content, labelled nav landmark, aria-current, 3px focus outline, 42px+ targets.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import n from "./nav.module.css";
import { Icon } from "./icons";

export const SECTION_ICONS = { overview: "grid", reps: "trending", margin: "percent", analytics: "bag", credits: "receipt", debtors: "wallet", command: "compass", socialweb: "globe", chat: "sparkle", repusage: "users", users: "user", products: "bag", movers: "zap", customers: "trophy" };
const GROUP = ["products", "movers", "customers"];   // Categories & Products, Fast & Slow Movers and Customers are one "Analytics" page
const SHORT = { overview: "Overview", reps: "Sales", margin: "Margin", analytics: "Analytics", credits: "Credit notes", debtors: "Debtors", command: "Command Center", socialweb: "Social and web", chat: "Ask a question", repusage: "AI usage", users: "Users" };
/* The Command Center's tabs (app/command/page.js TABS), reached by /command#<tab> */
const CC_TABS = [
  { id: "dashboard", label: "Dashboard", icon: "home" },
  { id: "search", label: "Search", icon: "search" },
  { id: "social", label: "Social and web", icon: "megaphone" },
  { id: "email", label: "Email", icon: "mail" },
  { id: "outreach", label: "Outreach", icon: "link" },
  { id: "listings", label: "Listings", icon: "pin" },
  { id: "pipeline", label: "Pipeline", icon: "flow" },
  { id: "meeting", label: "Ecom x Marketing", icon: "calendar" },
  { id: "trade", label: "Trade sign-ups", icon: "users" },
];
/* Groups by relationship, most used first */
const GROUPS = [
  { label: "Performance", ids: ["overview", "reps", "margin"] },
  { label: "Products and stock", ids: ["analytics"] },
  { label: "Money owed", ids: ["credits", "debtors"] },
  { label: "Ecommerce and Marketing", ids: ["command"] },   // Social and web is the Command Center tab; the old /social-web page sends you there
  { label: "Help", ids: ["chat", "repusage"] },
  { label: "Admin", ids: ["users"] },   // management only (lib/auth.js)
];

/** The pages a department sees, as flat tabs (Analytics standing in for its three parts). */
export function navTabs(sections) {
  const mine = sections || [];
  const grouped = mine.filter((x) => GROUP.includes(x.id));
  const tabs = mine.filter((x) => !GROUP.includes(x.id));
  if (grouped.length) tabs.push({ id: "analytics", path: grouped[0].path, label: "Analytics" });
  return tabs;
}
export const isOn = (tabId, current) => (tabId === "analytics" ? GROUP.includes(current) : tabId === current);

const KEY = "wdd-side-v1";

/**
 * current: the section id of this page (overview, reps, margin, products, chat, command...).
 * sub:     the Command Center tab on screen (dashboard, search, ...), so it is marked in the sidebar.
 * trail:   extra steps after the page, e.g. [{ label: "Social & Web" }].
 * keep:    query text to carry to the other dashboard pages (company, year, view, dates).
 * me:      the /api/auth/me answer if the page already has it (otherwise it is fetched here).
 */
export default function SiteNav({ current, sub = null, trail = [], keep = "", me: meIn = null }) {
  const [meFetched, setMe] = useState(null);
  const [open, setOpen] = useState(true);       // wide sidebar (desktop)
  const [drawer, setDrawer] = useState(false);  // phone drawer
  useEffect(() => {
    try { const v = localStorage.getItem(KEY); if (v === "closed") setOpen(false); } catch { /* private window */ }
  }, []);
  useEffect(() => {
    document.body.dataset.side = open ? "open" : "closed";
    try { localStorage.setItem(KEY, open ? "open" : "closed"); } catch { /* private window */ }
  }, [open]);
  useEffect(() => () => { delete document.body.dataset.side; }, []);
  useEffect(() => {
    if (!drawer) return undefined;
    const esc = (e) => { if (e.key === "Escape") setDrawer(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [drawer]);
  useEffect(() => {
    if (meIn) return undefined;
    let stop = false;
    fetch("/api/auth/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (!stop && j) setMe(j); }).catch(() => {});
    return () => { stop = true; };
  }, [meIn]);
  const me = meIn || meFetched;
  const tabs = navTabs(me?.sections);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const here = tabs.find((t) => isOn(t.id, current));
  const home = tabs[0]?.path || "/";
  const initials = (me?.name || me?.label || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "W";
  const back = () => {
    try { if (document.referrer && new URL(document.referrer).origin === window.location.origin && window.history.length > 1) { window.history.back(); return; } } catch { /* fall through */ }
    window.location.href = home;
  };
  // Where you are, by the sidebar's own hierarchy: section, page, then the page's own tab (30 Nov 2026)
  const group = here ? GROUPS.find((g) => g.ids.includes(here.id))?.label : null;
  const steps = [...(group ? [{ label: group, section: true }] : []), ...(here ? [{ label: SHORT[here.id] || here.label, href: here.path }] : []), ...trail];
  const hrefOf = (t) => `${t.path}${["overview", "reps", "margin", "analytics", "credits", "debtors"].includes(t.id) && keep ? `#${keep}` : ""}`;
  const wide = open || drawer;

  const list = (
    <nav className={n.groups} aria-label="Dashboard pages">
      {GROUPS.map((g) => {
        const items = g.ids.map((id) => byId.get(id)).filter(Boolean);
        if (!items.length) return null;
        return (
          <div key={g.label} className={n.group}>
            {wide ? <div className={n.groupLabel}>{g.label}</div> : <div className={n.groupRule} aria-hidden="true" />}
            {items.map((t) => {
              const on = isOn(t.id, current);
              return (
                <div key={t.id}>
                  <Link href={hrefOf(t)} className={`${n.item} ${on ? n.on : ""}`} aria-current={on && !(t.id === "command" && sub) ? "page" : undefined}
                    title={wide ? undefined : SHORT[t.id] || t.label} onClick={() => setDrawer(false)}>
                    <Icon n={SECTION_ICONS[t.id] || "grid"} size={18} /><span className={n.itemLabel}>{SHORT[t.id] || t.label}</span>
                  </Link>
                  {t.id === "command" && wide && (
                    <div className={n.subList}>
                      {CC_TABS.filter((c) => !(me?.hidden || []).includes(`command.${c.id}`)).map((c) => {
                        const subOn = current === "command" && (sub || "dashboard") === c.id;
                        return (
                          /* A plain link (not next/link): on the Command Center the browser then fires hashchange and the tab
                             switches; from any other page it opens the Command Center on that tab (27 Nov 2026). */
                          <a key={c.id} href={`/command#${c.id}`} className={`${n.subItem} ${subOn ? n.subOn : ""}`} aria-current={subOn ? "page" : undefined} onClick={() => setDrawer(false)}>
                            <Icon n={c.icon} size={15} /><span>{c.label}</span>
                          </a>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  return (
    <>
      <a href="#main" className={n.skip}>Skip to content</a>
      <aside className={`${n.side} ${open ? "" : n.sideClosed} ${drawer ? n.sideDrawer : ""}`} aria-label="Menu">
        <div className={n.sideHead}>
          <Link href={home} className={n.brand} aria-label="Worthy dashboard home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-black.png" alt="Worthy" className={n.logo} width="1069" height="707" />
          </Link>
          <button type="button" className={n.collapse} onClick={() => (drawer ? setDrawer(false) : setOpen((o) => !o))}
            aria-label={drawer ? "Close menu" : open ? "Collapse menu" : "Expand menu"} aria-expanded={wide}>
            <Icon n={drawer ? "close" : "sidebar"} size={18} />
          </button>
        </div>
        {list}
        <div className={n.sideFoot}>
          {me && <a href="/settings" className={`${n.me} ${current === "settings" ? n.active || "" : ""}`} title={`${me.label} · Settings`} style={{ color: "inherit", textDecoration: "none" }}><span className={n.avatar} aria-hidden="true">{initials}</span><span className={n.itemLabel}>{me.name || me.label}<small style={{ display: "block", fontSize: 11.5, color: "var(--mute)" }}>Settings</small></span></a>}
          <button type="button" className={n.out} title={wide ? undefined : "Sign out"} onClick={async () => { await fetch("/api/auth/login", { method: "DELETE" }); window.location.href = "/login"; }}>
            <Icon n="out" size={16} /><span className={n.itemLabel}>Sign out</span>
          </button>
        </div>
      </aside>
      {drawer && <button type="button" className={n.scrim} aria-label="Close menu" onClick={() => setDrawer(false)} />}

      {/* Phone: a slim bar with the menu button */}
      <div className={n.phoneBar}>
        <button type="button" className={n.menuBtn} onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer}><Icon n="menu" size={20} /></button>
        <Link href={home} className={n.brand} aria-label="Worthy dashboard home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-black.png" alt="Worthy" className={n.logoSm} width="1069" height="707" />
        </Link>
        <span className={n.avatar} aria-hidden="true">{initials}</span>
      </div>

      <div className={n.trailRow}>
        <nav aria-label="You are here" className={n.crumbs}>
          <button type="button" className={n.crumbBack} onClick={back} aria-label="Go back"><Icon n="move" size={15} style={{ transform: "rotate(180deg)" }} /></button>
          <ol>
            <li><Link href={home} className={n.crumbHome} aria-label="Dashboard home"><Icon n="home" size={15} /></Link></li>
            {steps.map((st, i) => {
              const last = i === steps.length - 1;
              return (
                <li key={`${st.label}-${i}`} className={st.section ? n.crumbSection : undefined}>
                  {last ? <span aria-current="page">{st.label}</span> : st.href ? <Link href={st.href}>{st.label}</Link> : <span>{st.label}</span>}
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
    </>
  );
}
