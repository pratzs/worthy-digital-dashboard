/**
 * The dashboard's invite and password emails (30 Nov 2026), written here and sent from Worthy's own Microsoft 365 mailbox
 * through Odoo (lib/odooMail.js), the same way Odoo sends order emails. Brevo is no longer used for these: Worthy's Brevo
 * account had its transactional sending switched off, so it accepted every send and delivered none.
 * The look is the dashboard's own (docs/DESIGN-PLAYBOOK.md: emails wear the dashboard's look).
 */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const SITE = "https://worthy-digital-dashboard.vercel.app";
const LOGO = `${SITE}/logo-black.png`;
const GROUPS = { mgmt: "Management", bdm: "Business Development & Marketing", purch: "Purchasing & Stock" };
// The dashboard's own look (C:\wdd app/globals.css): off-white page, white rounded cards, ink text, black pill buttons,
// the orange accent used sparingly, Oswald for the title and Outfit for text (Arial where a mail app has no web fonts).
const C = { page: "#F5F4EF", card: "#FFFFFF", tube: "#FBFAF7", ink: "#141614", ink2: "#4A4F4B", mute: "#676D68", line: "#E9E7E1", orange: "#FF5A36", orangeInk: "#C23A1B", green: "#1D7A44", greenBg: "#E2F5E9" };
const FONT = "Outfit,'Segoe UI',Helvetica,Arial,sans-serif";
const DISPLAY = "Oswald,'Arial Narrow','Helvetica Neue',Arial,sans-serif";


const button = (href, label, light = false) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 4px"><tr><td style="background:${light ? C.card : C.ink};border:1px solid ${light ? C.line : C.ink};border-radius:999px">
   <a href="${esc(href)}" style="display:inline-block;padding:12px 26px;font-family:${FONT};font-size:14.5px;font-weight:500;color:${light ? C.ink : "#fff"};text-decoration:none;border-radius:999px">${esc(label)}&nbsp;&nbsp;&rarr;</a></td></tr></table>`;
const chip = (t) => `<span style="display:inline-block;font-family:${FONT};font-size:11.5px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:${C.mute};background:${C.tube};border:1px solid ${C.line};border-radius:999px;padding:3px 10px">${t}</span>`;
const section = (label, title, body) =>
  `<tr><td style="padding:14px 28px 0"><div style="background:${C.tube};border:1px solid ${C.line};border-radius:22px;padding:20px 22px">
   ${chip(label)}<div style="font-family:${FONT};font-size:17px;font-weight:500;color:${C.ink};margin:12px 0 8px">${title}</div>${body}</div></td></tr>`;
const p = (t) => `<p style="font-family:${FONT};font-size:14.5px;line-height:1.6;color:${C.ink2};margin:0 0 10px">${t}</p>`;
const steps = (items) => `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 6px">${items.map((i, n) => `<tr>
  <td valign="top" width="34" style="padding:0 0 10px"><div style="width:24px;height:24px;border-radius:999px;background:${n === 0 ? C.orange : C.card};border:1px solid ${n === 0 ? C.orange : C.line};color:${n === 0 ? "#fff" : C.ink};font-family:${DISPLAY};font-size:13px;line-height:24px;text-align:center">${n + 1}</div></td>
  <td valign="top" style="padding:2px 0 10px;font-family:${FONT};font-size:14.5px;line-height:1.55;color:${C.ink2}">${i}</td></tr>`).join("")}</table>`;
const code = (t) => `<span style="font-family:Consolas,Menlo,monospace;font-size:12.5px;background:${C.card};border:1px solid ${C.line};border-radius:8px;padding:2px 8px;color:${C.ink};word-break:break-all">${esc(t)}</span>`;
const sub = (t) => `<div style="font-family:${FONT};font-size:12px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:${C.orangeInk};margin:14px 0 8px">${t}</div>`;

/* A short list as chips, e.g. the menus they see or what they can ask about */
const chips = (items) => `<div style="margin:4px 0 8px">${items.map((t) => `<span style="display:inline-block;margin:0 6px 6px 0;font-family:${FONT};font-size:12.5px;color:${C.ink};background:${C.card};border:1px solid ${C.line};border-radius:999px;padding:4px 11px">${esc(t)}</span>`).join("")}</div>`;

export function buildInviteEmail({ name, inviter, kind, setLink, dashboard, connector, areas = [] }) {
  const first = esc(String(name || "").split(/\s+/)[0] || "there");
  const by = inviter ? esc(inviter) : "Worthy";
  const mcpUrl = connector?.rep ? `${SITE}/api/rep-mcp` : `${SITE}/api/mcp`;
  const what = [dashboard && "the Worthy Digital Dashboard", dashboard?.chat && "Ask a question", connector && "Worthy Reports in your own Claude or ChatGPT"].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1");
  const subject = kind === "reset" ? "Reset your Worthy password" : `${inviter ? `${inviter} has` : "You have been"} given you access to ${dashboard ? "the Worthy Digital Dashboard" : "Worthy Reports"}`;
  const pre = kind === "reset" ? "Set a new password for your Worthy sign-in." : `Set your password to start using ${what}.`;

  const rows = [];
  if (kind === "reset") {
    rows.push(`<tr><td style="padding:30px 36px 0">${p(`Hi ${first},`)}${p("Someone asked to reset the password for your Worthy sign-in. Choose a new one with the button below. If it was not you, you can ignore this email and nothing changes.")}
      ${button(setLink, "Set a new password")}<p style="font-family:${FONT};font-size:12.5px;color:${C.mute};margin:8px 0 0">The link works once and expires in 24 hours.</p></td></tr>`);
  } else {
    rows.push(`<tr><td style="padding:30px 36px 0">${p(`Hi ${first},`)}${p(`${by} has given you access to ${esc(what)}. First, set your own password. You will use it with your work email every time you sign in${connector ? ", on the dashboard and in Claude or ChatGPT alike" : ""}.`)}
      ${button(setLink, "Set my password")}<p style="font-family:${FONT};font-size:12.5px;color:${C.mute};margin:8px 0 0">The link works once and expires in 7 days. Never share your password; nobody at Worthy will ask you for it.</p></td></tr>`);
    if (dashboard) {
      rows.push(section("Dashboard", "Worthy Digital Dashboard", p(`Sign in at ${code(SITE.replace("https://", ""))} with your work email and your new password. You are set up as <b>${esc(dashboard.label || GROUPS[dashboard.group] || "your team")}</b>${dashboard.menus?.length ? ", so you see:" : "."}`)
        + (dashboard.menus?.length ? chips(dashboard.menus) : "")
        + button(`${SITE}/login`, "Open the dashboard", true)));
      if (dashboard.chat && areas.length) {
        rows.push(section("Ask a question", "Ask about the figures, right in the dashboard", p("Open <b>Ask a question</b> in the dashboard menu and type in plain English. It answers from Worthy's live figures, on Worthy's AI account, and only from what you can see:")
          + chips(areas)
          + p(`<span style="font-size:13px;color:${C.mute}">Try: <i>"Which products sold best last month?"</i></span>`)));
      }
    }
    if (connector?.app) {
      rows.push(section("My Sales app", "Your team's figures on your phone", p("Open My Sales and sign in with your work email and your password. Add it to your home screen and it works like an app. You see your own and your team's sales, customers and what needs attention.")
        + button(`${SITE}/my-sales`, "Open My Sales", true)));
    }
    if (connector) {
      rows.push(section("Connector (MCP)", "Worthy Reports in Claude or ChatGPT", p("Ask questions about Worthy's figures in your own Claude or ChatGPT account. It takes two minutes, once.")
        + sub("In Claude")
        + steps([
          `Open <a href="https://claude.ai/settings/connectors" style="color:${C.ink};text-decoration:underline">claude.ai</a>, then <b>Settings → Connectors → Add custom connector</b>.`,
          `Name it <b>Worthy Reports</b> and paste this URL: ${code(mcpUrl)}`,
          `Press <b>Connect</b>. A Worthy sign-in page opens: enter your work email and the password you set above.`,
          `In a new chat, turn on <b>Worthy Reports</b> from the tools menu and ask, for example, <i>"How are sales this month?"</i>`,
        ])
        + sub("In ChatGPT")
        + steps([
          `Open <a href="https://chatgpt.com" style="color:${C.ink};text-decoration:underline">chatgpt.com</a>, then <b>Settings → Apps &amp; Connectors → Advanced</b> and turn on <b>Developer mode</b>.`,
          `Choose <b>Create</b>, name it <b>Worthy Reports</b>, paste the same URL and pick <b>OAuth</b>.`,
          `Sign in on the Worthy page with your work email and your password, then pick Worthy Reports in a new chat.`,
        ])
        + (!connector.rep && areas.length ? p("It can answer about:") + chips(areas) : "")
        + p(`<span style="font-size:13px;color:${C.mute}">${connector.rep ? "You only ever see your own and your team's figures." : "Nothing outside that list is available to it."} The AI use is on your own Claude or ChatGPT plan.</span>`)));
    }
  }

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title>
<link href="https://fonts.googleapis.com/css2?family=Oswald:wght@500&family=Outfit:wght@300;400;500&display=swap" rel="stylesheet"></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(pre)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};padding:28px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%">
  <tr><td style="padding:0 6px 18px"><img src="${LOGO}" alt="Worthy" width="96" style="display:block;width:96px;height:auto;border:0"></td></tr>
  <tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:26px;padding:0 0 26px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td style="padding:26px 28px 0">${chip(kind === "reset" ? "Password" : "Invite")}
      <div style="font-family:${DISPLAY};font-size:34px;line-height:1.1;font-weight:500;letter-spacing:.01em;text-transform:uppercase;color:${C.ink};margin:14px 0 0">${kind === "reset" ? "Reset your password" : "Welcome to Worthy"}</div></td></tr>
    ${rows.join("").replace(/padding:30px 36px 0/g, "padding:16px 28px 6px")}
    </table></td></tr>
  <tr><td style="padding:18px 10px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.mute};text-align:center">
    Questions? Reply to this email.<br>Worthy &middot; Internal use only</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html };
}
