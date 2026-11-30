import { finishSignIn, PLATFORMS } from '@/lib/socialApis';
import { socialPage } from '@/lib/socialPage';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/* LinkedIn or TikTok sends the admin back here after they sign in. Checked against the one-time state from the link. */
export async function GET(request, { params }) {
  const { platform } = await params;
  const q = new URL(request.url).searchParams;
  if (!PLATFORMS[platform]) return socialPage('Not found', 'This address is not used.', false);
  const label = PLATFORMS[platform].label;
  if (q.get('error')) return socialPage(`${label} not connected`, `${label} said: ${q.get('error_description') || q.get('error')}. Nothing was changed. You can open the link again to try once more.`, false);
  try {
    await finishSignIn(platform, q.get('code') || '', q.get('state') || '');
    return socialPage(`${label} connected`, `Thank you. Worthy's dashboard now reads the ${label} figures by itself every day (read only: it never posts anything). You can close this page.`);
  } catch (e) { return socialPage(`${label} not connected`, String(e.message || e), false); }
}
