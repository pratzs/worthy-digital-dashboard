/**
 * SENDING EMAIL THROUGH ODOO (30 Nov 2026). Odoo already sends its order emails from Worthy's own Microsoft 365 mailboxes
 * (Settings > Technical > Outgoing Mail Servers: orders@worthy.nz via smtp.office365.com). The dashboard hands an email to
 * Odoo (one mail.mail record) and asks Odoo to send it at once, so it leaves from orders@worthy.nz like any Odoo email,
 * trusted by Worthy's own mail. Replies go to whoever sent the invite.
 *
 * The record is set to delete itself once sent (auto_delete), so the one-time password link does not stay in Odoo.
 * Nothing else in Odoo is read or changed. Server only.
 */
import { cachedAuth } from './odooAuth.js';

const ODOO = { url: process.env.ODOO_URL, db: process.env.ODOO_DB, user: process.env.ODOO_USER, pw: process.env.ODOO_PASSWORD };
export const FROM_ADDRESS = 'orders@worthy.nz';
const FROM = `Worthy Dashboard <${FROM_ADDRESS}>`;

async function rpc(params, timeout = 30000) {
  const res = await fetch(`${ODOO.url}/jsonrpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: 1, params }), signal: AbortSignal.timeout(timeout) });
  return res.json();
}
async function connect() {
  const j = await cachedAuth(() => rpc({ service: 'common', method: 'authenticate', args: [ODOO.db, ODOO.user, ODOO.pw, {}] }, 15000), ODOO.url, ODOO.db, ODOO.user);
  if (!j.result) throw new Error('Odoo sign-in failed');
  const uid = j.result;
  return async (model, method, args, kwargs = {}) => {
    const r = await rpc({ service: 'object', method: 'execute_kw', args: [ODOO.db, uid, ODOO.pw, model, method, args, kwargs] });
    if (r.error) throw new Error(r.error.data?.message || r.error.message || `${model}.${method} failed`);
    return r.result;
  };
}

/** Sends one email now. Returns { ok: true, via: 'odoo', from } or throws with Odoo's reason. */
export async function sendViaOdoo({ to, subject, html, replyTo }) {
  const ex = await connect();
  const servers = await ex('ir.mail_server', 'search_read', [[['from_filter', '=ilike', FROM_ADDRESS], ['active', '=', true]]], { fields: ['id'], limit: 1 });
  if (!servers.length) throw new Error(`Odoo has no outgoing mail server for ${FROM_ADDRESS}`);
  const id = await ex('mail.mail', 'create', [{
    email_from: FROM, email_to: to, reply_to: replyTo || FROM, subject, body_html: html,
    mail_server_id: servers[0].id, auto_delete: true,
  }]);
  await ex('mail.mail', 'send', [[id]]);
  // Sent: the record has deleted itself. Still there: Odoo kept it, with its state and the reason it did not go.
  const left = await ex('mail.mail', 'search_read', [[['id', '=', id]]], { fields: ['state', 'failure_reason'] });
  if (left.length && left[0].state === 'exception') throw new Error(`Microsoft 365 refused it: ${String(left[0].failure_reason || 'no reason given').slice(0, 200)}`);
  if (left.length && left[0].state !== 'sent') return { ok: true, via: 'odoo', from: FROM_ADDRESS, queued: true };
  return { ok: true, via: 'odoo', from: FROM_ADDRESS };
}
