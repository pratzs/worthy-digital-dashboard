import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/* Which keys this deployment can see: yes or no only, never a value (30 Nov 2026). */
export async function GET() {
  const has = (k) => Boolean(process.env[k] && String(process.env[k]).length > 0);
  return NextResponse.json({ AUTH_SECRET: has('AUTH_SECRET'), REP_AUTH_SECRET: has('REP_AUTH_SECRET'), DASHBOARD_PASSWORD: has('DASHBOARD_PASSWORD'), KV: has('KV_REST_API_URL') });
}
