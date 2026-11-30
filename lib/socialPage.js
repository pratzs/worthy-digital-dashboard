/* A plain page in the dashboard's look for the LinkedIn / TikTok connect link (no login needed to see it). */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function socialPage(title, text, ok = true) {
  const html = `<!doctype html><html lang="en-NZ"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Oswald:wght@500;600&family=Outfit:wght@400;500&display=swap" rel="stylesheet">
<style>body{margin:0;background:#F5F4EF;font-family:Outfit,Arial,sans-serif;color:#1c1d1c;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
.c{background:#fff;border:1px solid #e7e5de;border-radius:26px;padding:32px;max-width:440px;width:100%}h1{font-family:Oswald,Arial,sans-serif;font-weight:600;text-transform:uppercase;font-size:26px;margin:0 0 12px}
p{margin:0;line-height:1.55;color:#444}.d{display:inline-block;width:10px;height:10px;border-radius:99px;background:${ok ? '#1f9d55' : '#FF5A36'};margin-right:8px}</style></head>
<body><div class="c"><h1><span class="d"></span>${esc(title)}</h1><p>${esc(text)}</p></div></body></html>`;
  return new Response(html, { status: ok ? 200 : 400, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
