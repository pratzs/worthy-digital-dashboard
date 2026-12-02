import { NextResponse } from 'next/server';
import { verifySession, apiAllowed, pageAllowed, homeFor, ROLES, sectionPath, USER_ADMIN_GROUPS } from '@/lib/auth';
import { hiddenFor, pageHidden, apiHidden, logActivity, noteSeen } from '@/lib/access';

// Routes that don't require auth (the login screen itself, login API,
// static assets the login page needs, and Next.js internals).
const PUBLIC_PATHS = [
  '/login',
  '/api/auth/login',
  '/welcome',              // set or reset a password from the emailed one-time link (30 Nov 2026)
  '/api/auth/welcome',
  '/api/auth/forgot',      // always answers the same, whoever asks; emails only people on the list
  '/api/cron/warm', // protected by CRON_SECRET inside the route, not by the login cookie
  '/api/cron/cost-health', // totals only, no names; the scheduled check needs no login
  '/api/cron/health', // pass/fail per check, product and own-company ids and names only, no amounts or customer names
  '/api/cron/warm-reps', // reveals nothing and rate-limits itself, so the scheduled job needs no login
  '/api/cron/price-snapshot', // returns counts only and runs at most once in 20 hours
  '/api/cron/connector-health', // tool call counts and list-fetch times only, no names or figures
  '/api/cron/invite-delivery', // what happened to invite emails (step, time, reason), addresses removed
  '/api/cron/config-check', // which keys this deployment can see, yes or no only
  '/api/public/social-connect', '/api/public/social-callback/linkedin', '/api/public/social-callback/tiktok', // LinkedIn / TikTok one-time connect link and sign-in return (lib/socialApis.js checks a one-time code)
  '/api/public/trade-ingest', // the trade form tells us about an application; checks the shared reports key itself
  '/api/public/sell-with-us', // rounded customer counts for the worthy.nz form only, no names or amounts; one shared copy a day
  '/privacy', '/terms', // the Worthy Reports app's own Privacy Policy and Terms (TikTok and LinkedIn need public ones)
  '/tiktok73Av2bHP4akK3iThaHKtEB4y3TROqH6A.txt', // TikTok's proof that we own this address
  '/logo-black.png',
  '/logo-white.png',
  '/favicon.ico',
];

/* One "opened" entry per person and page a minute: a page load also fetches its own data and route chunks, which
   would otherwise be logged several times in the same second (30 Nov 2026). */
const recent = new Map();
function seenRecently(k) {
  const now = Date.now(), last = recent.get(k);
  recent.set(k, now);
  if (recent.size > 500) for (const [x, t] of recent) if (now - t > 60000) recent.delete(x);
  return Boolean(last && now - last < 60000);
}

export async function middleware(request, event) {
  const { pathname } = request.nextUrl;

  // The department the data routes filter by (lib/roleResponse.js). Set only from the verified sign-in cookie; a value sent by the caller is always discarded.
  const pass = (role, person, menus = null) => {
    const h = new Headers(request.headers);
    h.delete('x-worthy-role'); h.delete('x-worthy-person'); h.delete('x-worthy-menus');
    // The menus this person has open (their group's, plus ticked, less switched off): the data routes give what those menus show
    if (role && menus) h.set('x-worthy-menus', menus.join(','));
    if (role) h.set('x-worthy-role', role);
    if (role && person) h.set('x-worthy-person', person);   // who is asking (for the chat allowance and the AI cost record)
    return NextResponse.next({ request: { headers: h } });
  };

  // Allow public paths and all Next.js internals straight through.
  // /api/mcp/* and /.well-known/* authenticate themselves (OAuth Bearer
  // tokens, not the worthy_auth cookie) - an AI client calling them has no
  // cookie to present, so the cookie check must not apply here at all.
  if (
    PUBLIC_PATHS.some(p => pathname === p) ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/static/') ||
    pathname.startsWith('/api/mcp') ||
    // the rep-only connector and the My Sales chat page sign reps in themselves, with their own tokens
    pathname.startsWith('/api/rep-mcp') ||
    pathname.startsWith('/my-account') ||   // the My account app icons and manifest (a phone fetches them without signing in)
    pathname === '/my-sales' || pathname.startsWith('/my-sales/') || pathname.startsWith('/api/my-sales') ||
    pathname.startsWith('/.well-known/')
  ) {
    return pass(null);
  }

  const session = await verifySession(request.cookies.get('worthy_auth')?.value);
  const role = session?.role, person = session?.person, show = session?.show || [];
  if (role) {
    /* Per-person switches from the Users page (lib/access.js, 30 Nov 2026): on top of the department rules, a menu or a
       card management has switched off for this person is refused here, on the server. */
    const hide = session?.hide || await hiddenFor(person);
    const menus = [...new Set([...ROLES[role].sections, ...show])].filter((id) => !hide.includes(id));
    const log = (entry) => { try { event?.waitUntil?.(logActivity({ person, role, ...entry })); } catch { /* never block */ } };
    try { event?.waitUntil?.(noteSeen(person, 'dash')); } catch { /* last seen on the dashboard, at most every 5 minutes */ }
    /* The Users page and its data: Administrator and the built-in Management group only (Pratham, 30 Nov 2026). A group made
       on the Users page never opens it, even one that sees figures like Management. Settings (/settings) is for everyone. */
    const usersArea = pathname === '/users' || pathname.startsWith('/users/') || pathname.startsWith('/api/users');
    if (usersArea && !USER_ADMIN_GROUPS.has(session.group)) {
      log({ kind: 'blocked', path: pathname });
      if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Management only' }, { status: 403 });
      return NextResponse.redirect(new URL('/settings', request.url));
    }
    if (pathname.startsWith('/api/')) {
      if (!apiAllowed(role, pathname, show)) return NextResponse.json({ error: 'Not available to your department' }, { status: 403 });
      if (apiHidden(hide, pathname)) { log({ kind: 'blocked', path: pathname }); return NextResponse.json({ error: 'Locked by an admin', locked: true }, { status: 403 }); }
      return pass(role, person, menus);
    }
    if (pageAllowed(role, pathname, show) && !pageHidden(hide, pathname)) {
      // A page opened (a real visit, not a background prefetch)
      // A page opened: a full load or a click-through, never a background prefetch, and once a minute per page
      const h = request.headers;
      const prefetch = h.get('next-router-prefetch') || h.get('purpose') === 'prefetch' || h.get('sec-purpose')?.includes('prefetch') || h.get('x-middleware-prefetch');
      if (!prefetch && !/\.[a-z0-9]+$/i.test(pathname) && seenRecently(`${person}|${pathname}`) === false) log({ kind: 'view', path: pathname });
      return pass(role, person);
    }
    if (pageHidden(hide, pathname)) log({ kind: 'blocked', path: pathname });
    // Home is the first page this person can still open (their department's first may be switched off for them)
    const open = [...ROLES[role].sections, ...show].find((id) => !hide.includes(id) && !pageHidden(hide, sectionPath(id)));
    const to = open ? sectionPath(open) : homeFor(role);
    if (to === pathname) return pass(role, person);   // never loop
    return NextResponse.redirect(new URL(to, request.url));
  }

  // For API calls, return 401 instead of an HTML redirect so client fetches
  // surface the error cleanly.
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const loginUrl = new URL('/login', request.url);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
