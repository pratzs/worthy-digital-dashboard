import { NextResponse } from 'next/server';
import { addMonthTokens } from '@/lib/repStore';
import { addUsage, chatWho } from '@/lib/aiCost';
import { underLimit } from '@/lib/credentials';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(request) {
  try {
    const { prompt } = await request.json();
    if (!prompt) return NextResponse.json({ error: "No prompt provided" }, { status: 400 });
    // Worthy's key: a named person only, a sane size, and at most 60 insight requests a day each (30 Nov 2026)
    const who = request.headers.get('x-worthy-person') || '';
    if (!who) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
    if (String(prompt).length > 60000) return NextResponse.json({ error: 'Too much to send at once.' }, { status: 413 });
    if (!(await underLimit(`ai:${who}:${new Date().toISOString().slice(0, 10)}`, 60, 86400))) return NextResponse.json({ error: 'Daily limit reached for AI insights. Try again tomorrow.' }, { status: 429 });

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        // Same model as the other chats. The old claude-sonnet-4-20250514 has been retired and returned an error for every request.
        model: process.env.AI_INSIGHTS_MODEL || "claude-sonnet-5-5",
        max_tokens: 3000,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    const data = await res.json();
    if (data.error) return NextResponse.json({ error: data.error.message }, { status: 500 });
    // Runs on Worthy's key, so its size is added to the person's month for the cost page (it is not a chat question, so it takes nothing from their allowance).
    const person = request.headers.get('x-worthy-person');
    await addMonthTokens(person ? chatWho(person) : 'd.unknown', addUsage({}, data.usage), 0).catch(() => {});

    /* Every text block, not only the first: with real data the model can lead with a block that is not text, which left
       "No insights available" on every card (27 Nov 2026). */
    const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    return NextResponse.json({ text: text || (data.stop_reason === 'max_tokens' ? 'The answer ran too long; try again.' : 'No insights available.') });
  } catch (err) {
    console.error("AI proxy error:", err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}