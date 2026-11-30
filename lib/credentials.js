/**
 * PERSONAL PASSWORDS AND INVITE LINKS (30 Nov 2026). Server only.
 *
 * Each person sets their own password from an emailed link (Users page: Send invite, or Forgot password on the sign-in
 * page). Only a salted scrypt hash is stored (cred:v1:<person>). Once a person has their own password, their
 * department's shared password no longer works for them; until then it still does, so nobody is locked out on the day
 * this went live.
 *
 * Links: a random 32-byte token; only its SHA-256 is stored (invite:v1:<hash>), it works once, invites last 7 days and
 * resets 24 hours, and sending a new one cancels the previous one (invitecur:v1:<person>).
 * Emails are written here (lib/inviteEmail.js) and sent from orders@worthy.nz through Odoo and Microsoft 365
 * (lib/odooMail.js); the Brevo route on the Dutch Rusk app is no longer used for them.
 */
import { randomBytes, scrypt as _scrypt, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { run } from './access.js';
import { ROLES } from './auth.js';
import { buildInviteEmail } from './inviteEmail.js';
import { sendViaOdoo } from './odooMail.js';

const scrypt = promisify(_scrypt);
export const SITE = 'https://worthy-digital-dashboard.vercel.app';
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const ck = (person) => `cred:v1:${person}`;

export async function credentialOf(person) {
  try { const v = await run(['GET', ck(person)]); return v ? JSON.parse(v) : null; } catch { return null; }
}
/** Ends every sign-in this person has (dashboard cookies); they sign in again. */
export async function endSessions(person) {
  const { accessFor, setAccess } = await import('./access.js');
  const a = await accessFor(person, { fresh: true });
  await setAccess(person, { ...a, sv: (a.sv || 0) + 1 });
}
export async function setPassword(person, password, how = 'set') {
  const salt = randomBytes(16).toString('hex');
  const hash = (await scrypt(String(password), salt, 64)).toString('hex');
  await run(['SET', ck(person), JSON.stringify({ salt, hash, set: new Date().toISOString(), how })]);   // how: set (by them) | kept (their department password)
}
export async function clearPassword(person) { await run(['DEL', ck(person)]); }

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

/** Their own password if they have one, otherwise their group's shared password (base: mgmt | bdm | purch). The first
    time the shared password works for someone, it becomes their own (30 Nov 2026, Pratham: people who already use it keep
    it; they can change it in Settings), so a later change of the shared password never locks them out. */
export async function passwordOk(person, base, password, { strict = false } = {}) {
  const pw = String(password || '');
  if (!pw) return false;
  const c = await credentialOf(person);
  // strict (the Administrator): only a password they set themselves; never a shared one, nor a shared one kept as theirs
  if (strict && (!c || c.how === 'kept')) return false;
  if (c?.salt && c?.hash) return same((await scrypt(pw, c.salt, 64)).toString('hex'), c.hash);
  const shared = base && ROLES[base] ? process.env[ROLES[base].env] || '' : '';
  const ok = Boolean(shared) && same(pw, shared);
  if (ok) await setPassword(person, pw, 'kept');
  return ok;
}
/** Keeps a person's current shared password as their own, without them signing in again (people already set up). */
export async function adoptShared(person, base) {
  if (await credentialOf(person)) return false;
  const shared = base && ROLES[base] ? process.env[ROLES[base].env] || '' : '';
  if (!shared) return false;
  await setPassword(person, shared, 'kept');
  return true;
}

export const passwordRule = (pw) => (String(pw).length < 10 ? 'Use at least 10 characters' : /^\s|\s$/.test(pw) ? 'No spaces at the start or end' : null);

/** A new one-time link for this person. kind: invite (7 days) or reset (24 hours). Cancels their earlier link. */
export async function issueLink(person, kind) {
  const token = randomBytes(32).toString('base64url');
  const h = sha(token);
  const ttl = kind === 'reset' ? 86400 : 7 * 86400;
  await run(['SET', `invite:v1:${h}`, JSON.stringify({ person, kind, t: new Date().toISOString() }), 'EX', ttl]);
  await run(['SET', `invitecur:v1:${person}`, h, 'EX', ttl]);
  return `${SITE}/welcome?t=${token}`;
}
/** The person and kind a link is for, if it is still good. */
export async function readLink(token) {
  if (!/^[\w-]{30,60}$/.test(String(token || ''))) return null;
  const h = sha(token);
  try {
    const v = await run(['GET', `invite:v1:${h}`]);
    if (!v) return null;
    const x = JSON.parse(v);
    const cur = await run(['GET', `invitecur:v1:${x.person}`]);
    return cur === h ? x : null;
  } catch { return null; }
}
export async function useLink(token) {
  const h = sha(token);
  const x = await readLink(token);
  if (!x) return null;
  const v = await run(['GETDEL', `invite:v1:${h}`]).catch(() => null);
  if (!v) return null;   // already used by a second click at the same moment
  await run(['DEL', `invitecur:v1:${x.person}`]);
  return x;
}

/** Writes the dashboard-styled email and sends it from orders@worthy.nz through Odoo and Microsoft 365 (lib/odooMail.js), or,
    with dryRun, returns it for a preview. Replies go to the person who sent it. At most 60 a day. */
export async function sendInviteEmail({ to, name, inviter, inviterEmail, kind, setLink, dashboard, connector, areas = [], dryRun = false }) {
  if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(String(to || ''))) throw new Error('No valid email on file');
  if (!String(setLink || '').startsWith(`${SITE}/welcome?t=`)) throw new Error('Bad link');
  const msg = buildInviteEmail({ name, inviter, kind, setLink, dashboard, connector, areas });
  if (dryRun) return { ok: true, ...msg };
  if (!(await underLimit(`invites:${new Date().toISOString().slice(0, 10)}`, 60, 86400))) throw new Error('Daily limit reached (60 emails). Try again tomorrow.');
  const r = await sendViaOdoo({ to, subject: msg.subject, html: msg.html, replyTo: inviterEmail || undefined });
  return { ...r, subject: msg.subject };
}

/** A small limit per key (e.g. forgot-password per email): true while under `max` in `secs`. */
export async function underLimit(k, max, secs) {
  try {
    const n = await run(['INCR', `limit:v1:${k}`]);
    if (n === 1) await run(['EXPIRE', `limit:v1:${k}`, secs]);
    return n <= max;
  } catch { return true; }
}
