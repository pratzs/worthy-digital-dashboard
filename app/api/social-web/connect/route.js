import { NextResponse } from 'next/server';
import { connectLink, socialStatus, disconnect, syncPlatform, PLATFORMS } from '@/lib/socialApis';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/* Management on the Social and web page: whether LinkedIn and TikTok are connected; a one-time link for the admin;
   read now; disconnect. Who reaches it is decided in middleware.js by their menus. */
export async function GET(request) {
  if (!request.headers.get('x-worthy-role')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await socialStatus());
}
export async function POST(request) {
  if (!request.headers.get('x-worthy-role')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  let b = {};
  try { b = await request.json(); } catch { /* empty */ }
  const p = String(b.platform || '');
  if (!PLATFORMS[p]) return NextResponse.json({ error: 'Unknown platform' }, { status: 400 });
  try {
    if (b.action === 'link') return NextResponse.json({ link: await connectLink(p, request.headers.get('x-worthy-person')) });
    if (b.action === 'sync') { await syncPlatform(p); return NextResponse.json(await socialStatus()); }
    if (b.action === 'disconnect') { await disconnect(p); return NextResponse.json(await socialStatus()); }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (e) { return NextResponse.json({ error: String(e.message || e).slice(0, 200) }, { status: 400 }); }
}
