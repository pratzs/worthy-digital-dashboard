/**
 * LINKEDIN AND TIKTOK, read automatically (1 Dec 2026). Until now their figures were typed in once a month
 * (lib/socialManual.js). Once a page admin connects, the daily read writes the same monthly figures into that same store,
 * marked as read automatically, so the Social and web page, the Overview and the AI connector need no change.
 *
 *   LinkedIn  Community Management API (an app at linkedin.com/developers, approved by LinkedIn). A Super admin of the
 *             company pages signs in once; every page they administer is read. Followers (now), and per month: impressions,
 *             engagements (clicks, reactions, comments, reposts) and posts. Sign-in lasts 60 days and is renewed for a year.
 *   TikTok    Login Kit + Display API (an app at developers.tiktok.com, approved by TikTok). The account owner signs in once.
 *             Followers (now), and per month: videos posted, and the views and engagements (likes, comments, shares) of
 *             those videos so far (TikTok gives each video's lifetime counts, not views by month). Renewed daily for a year.
 *
 *   LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET   from the two apps (Vercel)
 *
 * Connecting: management copies a one-time link on the Social and web page (lib + /api/social-web/connect) and sends it
 * to whoever is the admin; they need no dashboard login. The link and the sign-in come back to public routes that check a
 * one-time code. Sign-ins are kept in Upstash, never shown. Read only: nothing is ever posted.
 */
import { randomBytes } from 'node:crypto';
import { run } from './access.js';
import { readManual, MANUAL_ACCOUNTS } from './socialManual.js';
import { kvSet } from './repStore.js';

const ORIGIN = process.env.DASHBOARD_ORIGIN || 'https://worthy-digital-dashboard.vercel.app';
export const CALLBACK = (p) => `${ORIGIN}/api/public/social-callback/${p}`;
const TOKEN_KEY = (p) => `social:oauth:${p}`;
const MANUAL_KEY = 'social:manual:v1';
const nzToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(new Date());
const monthStartMs = (ym) => Date.parse(`${ym}-01T00:00:00+13:00`);
const nextMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const prevMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

export const PLATFORMS = {
  linkedin: { label: 'LinkedIn', configured: () => Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET) },
  tiktok: { label: 'TikTok', configured: () => Boolean(process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET) },
};
const kvJson = async (k) => { try { return JSON.parse((await run(['GET', k])) || 'null'); } catch { return null; } };

// ── connecting ──
/** A one-time link (7 days) management sends to the page admin. */
export async function connectLink(platform, person) {
  if (!PLATFORMS[platform]) throw new Error('Unknown platform');
  if (!PLATFORMS[platform].configured()) throw new Error(`${PLATFORMS[platform].label} is not set up yet: its app keys are missing.`);
  const t = randomBytes(18).toString('base64url');
  await run(['SET', `social:link:${t}`, JSON.stringify({ platform, by: person || null }), 'EX', String(7 * 86400)]);
  return `${ORIGIN}/api/public/social-connect?t=${t}`;
}

/** The link opened: off to LinkedIn or TikTok to sign in, with a one-time state (30 minutes). */
export async function startSignIn(t) {
  const link = await kvJson(`social:link:${t}`);
  if (!link) throw new Error('This link has expired or was already used. Ask for a new one.');
  const state = randomBytes(18).toString('base64url');
  await run(['SET', `social:state:${state}`, JSON.stringify({ ...link, t }), 'EX', '1800']);
  if (link.platform === 'linkedin') {
    const u = new URL('https://www.linkedin.com/oauth/v2/authorization');
    u.search = new URLSearchParams({ response_type: 'code', client_id: process.env.LINKEDIN_CLIENT_ID, redirect_uri: CALLBACK('linkedin'), state, scope: 'rw_organization_admin r_organization_social' }).toString();
    return u.toString();
  }
  const u = new URL('https://www.tiktok.com/v2/auth/authorize/');
  u.search = new URLSearchParams({ client_key: process.env.TIKTOK_CLIENT_KEY, response_type: 'code', redirect_uri: CALLBACK('tiktok'), state, scope: 'user.info.basic,user.info.stats,video.list' }).toString();
  return u.toString();
}

/** Back from LinkedIn or TikTok: keep the sign-in, use up the link, read the figures once straight away. */
export async function finishSignIn(platform, code, state) {
  const s = await kvJson(`social:state:${state}`);
  if (!s || s.platform !== platform) throw new Error('This sign-in has expired. Open the link again.');
  await run(['DEL', `social:state:${state}`]);
  const tok = platform === 'linkedin' ? await linkedinToken({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK('linkedin') })
    : await tiktokToken({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK('tiktok') });
  await run(['SET', TOKEN_KEY(platform), JSON.stringify({ ...tok, connectedAt: new Date().toISOString(), linkBy: s.by })]);
  await run(['DEL', `social:link:${s.t}`]);
  try { await syncPlatform(platform); } catch { /* the daily read tries again */ }
}

export async function socialStatus() {
  const out = {};
  for (const [p, def] of Object.entries(PLATFORMS)) {
    const t = await kvJson(TOKEN_KEY(p));
    const last = await kvJson(`social:last:${p}`);
    out[p] = { label: def.label, configured: def.configured(), connected: Boolean(t?.refresh || t?.access), connectedAt: t?.connectedAt || null,
      renewBy: t?.refreshExpiresAt || t?.expiresAt || null, lastRead: last?.at || null, lastError: last?.error || null, accounts: last?.accounts || [] };
  }
  return out;
}
export async function disconnect(platform) { await run(['DEL', TOKEN_KEY(platform)]); await run(['DEL', `social:last:${platform}`]); }

// ── sign-ins and their renewal ──
const inMs = (sec) => (sec ? new Date(Date.now() + Number(sec) * 1000).toISOString() : null);
async function linkedinToken(params) {
  const res = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_id: process.env.LINKEDIN_CLIENT_ID, client_secret: process.env.LINKEDIN_CLIENT_SECRET }), signal: AbortSignal.timeout(20000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`LinkedIn sign-in: ${j.error_description || j.error || res.status}`);
  return { access: j.access_token, expiresAt: inMs(j.expires_in), refresh: j.refresh_token || params.refresh_token || null, refreshExpiresAt: inMs(j.refresh_token_expires_in) };
}
async function tiktokToken(params) {
  const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET }), signal: AbortSignal.timeout(20000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`TikTok sign-in: ${j.error_description || j.error || res.status}`);
  return { access: j.access_token, expiresAt: inMs(j.expires_in), refresh: j.refresh_token || null, refreshExpiresAt: inMs(j.refresh_expires_in), openId: j.open_id || null };
}
/** A working sign-in, renewed when it has under a day left. */
async function accessFor(platform) {
  const t = await kvJson(TOKEN_KEY(platform));
  if (!t) return null;
  if (t.expiresAt && Date.parse(t.expiresAt) - Date.now() > 86400000) return t.access;
  if (!t.refresh) throw new Error(`${PLATFORMS[platform].label} needs signing in again (its sign-in ran out). Send the admin a new connect link.`);
  const fresh = platform === 'linkedin' ? await linkedinToken({ grant_type: 'refresh_token', refresh_token: t.refresh }) : await tiktokToken({ grant_type: 'refresh_token', refresh_token: t.refresh });
  await run(['SET', TOKEN_KEY(platform), JSON.stringify({ ...t, ...fresh, refresh: fresh.refresh || t.refresh })]);
  return fresh.access;
}

// ── LinkedIn ──
const LI_HEADERS = (token) => ({ Authorization: `Bearer ${token}`, 'LinkedIn-Version': '202501', 'X-Restli-Protocol-Version': '2.0.0' });
async function li(token, path) {
  const res = await fetch(`https://api.linkedin.com/rest/${path}`, { headers: LI_HEADERS(token), signal: AbortSignal.timeout(20000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`LinkedIn ${res.status}: ${j.message || 'error'}`);
  return j;
}
async function readLinkedin(months) {
  const token = await accessFor('linkedin');
  if (!token) return null;
  const acls = await li(token, 'organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=50');
  const orgs = [...new Set((acls.elements || []).map((e) => e.organization).filter(Boolean))];
  const out = [];
  for (const urn of orgs) {
    const id = urn.split(':').pop();
    const org = await li(token, `organizations/${id}`).catch(() => ({}));
    const vanity = String(org.vanityName || '').toLowerCase();
    const followers = (await li(token, `networkSizes/${encodeURIComponent(urn)}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`).catch(() => ({}))).firstDegreeSize ?? null;
    const posts = await li(token, `posts?author=${encodeURIComponent(urn)}&q=author&count=100&sortBy=CREATED`).catch(() => ({ elements: [] }));
    const perMonth = {};
    for (const ym of months) {
      const start = monthStartMs(ym), end = Math.min(monthStartMs(nextMonth(ym)), Date.now());
      const st = await li(token, `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(urn)}&timeIntervals=(timeRange:(start:${start},end:${end}),timeGranularityType:MONTH)`).catch(() => null);
      const tot = (st?.elements || []).reduce((a, e) => { const s = e.totalShareStatistics || {}; a.views += s.impressionCount || 0; a.eng += (s.clickCount || 0) + (s.likeCount || 0) + (s.commentCount || 0) + (s.shareCount || 0); return a; }, { views: 0, eng: 0 });
      const n = (posts.elements || []).filter((p) => { const t = p.publishedAt || p.createdAt; return t >= start && t < end; }).length;
      perMonth[ym] = { views: st ? tot.views : null, engagements: st ? tot.eng : null, posts: n };
    }
    out.push({ vanity, name: org.localizedName || vanity || id, followers, perMonth });
  }
  return out;
}

// ── TikTok ──
async function readTiktok(months) {
  const token = await accessFor('tiktok');
  if (!token) return null;
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const ures = await fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,follower_count,likes_count,video_count', { headers: H, signal: AbortSignal.timeout(20000) });
  const uj = await ures.json().catch(() => ({}));
  if (!ures.ok || uj.error?.code && uj.error.code !== 'ok') throw new Error(`TikTok ${ures.status}: ${uj.error?.message || 'error'}`);
  const user = uj.data?.user || {};
  const videos = [];
  let cursor;
  for (let i = 0; i < 15; i++) {   // every video, up to 300, so the page can total any date range (2 Dec 2026)
    const r = await fetch('https://open.tiktokapis.com/v2/video/list/?fields=id,create_time,video_description,share_url,view_count,like_count,comment_count,share_count', {
      method: 'POST', headers: H, body: JSON.stringify({ max_count: 20, ...(cursor ? { cursor } : {}) }), signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`TikTok ${r.status}: ${j.error?.message || 'error'}`);
    videos.push(...(j.data?.videos || []));
    if (!j.data?.has_more) break;
    cursor = j.data.cursor;
  }
  const perMonth = {};
  for (const ym of months) {
    const start = monthStartMs(ym) / 1000, end = monthStartMs(nextMonth(ym)) / 1000;
    const vs = videos.filter((v) => v.create_time >= start && v.create_time < end);
    perMonth[ym] = { posts: vs.length, views: vs.reduce((a, v) => a + (v.view_count || 0), 0), engagements: vs.reduce((a, v) => a + (v.like_count || 0) + (v.comment_count || 0) + (v.share_count || 0), 0) };
  }
  // username needs the user.info.profile permission, which we do not ask for: the one TikTok account we report on is matched below
  // The account as a whole, as Instagram's card shows it: all videos, likes, and the latest three videos
  const recent = [...videos].sort((a, b) => b.create_time - a.create_time).slice(0, 3).map((v) => ({
    text: String(v.video_description || '').slice(0, 200), link: v.share_url || null, when: new Date(v.create_time * 1000).toISOString(),
    views: v.view_count || 0, reactions: v.like_count || 0, comments: v.comment_count || 0,
  }));
  const all = videos.map((v) => ({ t: v.create_time, v: v.view_count || 0, l: v.like_count || 0, c: v.comment_count || 0, s: v.share_count || 0 }));
  const profile = { videoCount: user.video_count ?? null, likes: user.likes_count ?? null, followers: user.follower_count ?? null, recent, videos: all };
  return [{ vanity: '', name: user.display_name || 'TikTok', followers: user.follower_count ?? null, perMonth, profile }];
}

// ── writing into the monthly store ──
function accountIdFor(platform, vanity) {
  const want = platform === 'linkedin' ? 'LinkedIn' : 'TikTok';
  const mine = MANUAL_ACCOUNTS.filter((a) => a.platform === want);
  if (platform === 'tiktok' && mine.length === 1) return mine[0].id;   // only @worthyproducts__ is ever connected
  return mine.find((a) => vanity && a.link.toLowerCase().includes(vanity))?.id || null;
}
export async function syncPlatform(platform) {
  const ym = nzToday().slice(0, 7);
  const months = [prevMonth(ym), ym];
  try {
    const got = platform === 'linkedin' ? await readLinkedin(months) : await readTiktok(months);
    if (!got) return { platform, connected: false };
    const all = await readManual();
    const written = [];
    for (const acc of got) {
      const id = accountIdFor(platform, acc.vanity);
      if (!id) continue;   // a page we do not report on
      for (const m of months) {
        const v = acc.perMonth[m] || {};
        // Followers are known only as of today: set for this month (and kept as the month-end figure once it closes)
        const keep = all[id]?.[m] || {};
        all[id] = { ...(all[id] || {}), [m]: { ...keep, ...(m === ym && acc.followers != null ? { followers: acc.followers } : {}),
          ...(v.views != null ? { views: v.views } : {}), ...(v.engagements != null ? { engagements: v.engagements } : {}), posts: v.posts ?? keep.posts ?? null,
          by: `${PLATFORMS[platform].label} (read automatically)`, at: new Date().toISOString() } };
      }
      if (acc.profile) await run(['HSET', 'social:profile:v1', id, JSON.stringify({ ...acc.profile, at: new Date().toISOString() })]);
      written.push(acc.name);
    }
    await kvSet(MANUAL_KEY, JSON.stringify(all));
    await run(['SET', `social:last:${platform}`, JSON.stringify({ at: new Date().toISOString(), accounts: written })]);
    return { platform, accounts: written };
  } catch (e) {
    await run(['SET', `social:last:${platform}`, JSON.stringify({ at: new Date().toISOString(), error: String(e.message || e).slice(0, 200) })]).catch(() => {});
    throw e;
  }
}

/** Once a day (the warm-up): each connected platform. */
export async function syncSocialDaily() {
  const go = await run(['SET', 'social:sync:day', nzToday(), 'NX', 'EX', String(20 * 3600)]).catch(() => null);
  if (go !== 'OK') return { skipped: true };
  const out = {};
  for (const p of Object.keys(PLATFORMS)) {
    if (!PLATFORMS[p].configured()) { out[p] = 'not set up'; continue; }
    try { out[p] = await syncPlatform(p); } catch (e) { out[p] = { error: String(e.message || e).slice(0, 120) }; }
  }
  return out;
}
