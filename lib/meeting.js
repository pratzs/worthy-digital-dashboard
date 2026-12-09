/**
 * Ecom x Marketing meeting notes (Command Center, 26 Nov 2026).
 *
 * People type notes during the meeting as they normally would. The notes are saved as they type, per meeting (one
 * meeting a week, on Thursday). "Read notes" asks Claude to pull out discussion points and actions, each action with an
 * owner from the Asana project and a due date. The person checks the list, then "Send to Asana" creates the tasks and
 * assigns them (Asana tells each person). Actions done in Asana during the week drop off the next meeting's agenda;
 * open actions and unresolved points carry forward. Nothing is ever deleted: every meeting's notes stay on record.
 *
 * Stored in the shared store (Upstash) under one key, cc:meet:v1.
 */
import { kvGet, kvSet } from '@/lib/repStore';
import { asanaMembers, asanaCreateTask, asanaSafe } from '@/lib/asana';
import { nzToday } from '@/lib/ostendo';

const KEY = 'cc:meet:v1';
const addDays = (iso, n) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
/** The meeting these notes belong to: today if it is Thursday in NZ, otherwise the next Thursday. */
export function meetingDate(today = nzToday()) {
  const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, (4 - wd + 7) % 7);
}
const id = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export async function readMeeting() {
  try { const v = await kvGet(KEY); if (v) return JSON.parse(v); } catch { /* fall through */ }
  return { meetings: {}, points: [], actions: [] };
}
async function write(state) { await kvSet(KEY, JSON.stringify(state)); return state; }

export async function meetingState() {
  const [state, members, board] = await Promise.all([readMeeting(), asanaMembers().catch(() => []), asanaSafe().catch(() => null)]);
  /* An action sent to Asana is finished when its Asana task is (3 Dec 2026: a completed brand page task still read as
     open in the meeting notes). asanaDone: true / false, or null when Asana could not be read. */
  const all = board?.status === 'ok' ? board.tasks.flatMap((t) => [t, ...(t.subtasks || [])]) : null;
  const actions = (state.actions || []).map((a) => {
    if (!a.asanaGid) return a;
    const t = all ? all.find((x) => x.id === a.asanaGid) : null;
    return { ...a, asanaDone: all ? (t ? t.done : null) : null, asanaDoneAt: t?.doneAt || null };
  });
  return { ...state, actions, current: meetingDate(), members };
}

/**
 * Two boxes per meeting (Pratham, 10 Dec 2026: "two boxes, one with meeting notes for discussion and another for in
 * meeting write ups ... so its not mixed up at all"):
 * - notes: FOR DISCUSSION. The automatic section (Thursday draft) and what people add before the meeting.
 * - live: IN THE MEETING. Typed freely during the meeting; "Write up the meeting" reads only this box into what was
 *   discussed, what was decided, actions (sent to Asana after a check) and what carries to the next meeting.
 */
/** Save the in-meeting box as people type. */
export async function saveLive(date, text, person) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('Bad meeting date');
  const state = await readMeeting();
  state.meetings[date] = { ...(state.meetings[date] || {}), live: String(text || '').slice(0, 40000), liveAt: new Date().toISOString(), liveBy: person };
  return write(state);
}

/** Save the notes for a meeting (the page sends them as people type). */
export async function saveNotes(date, notes, person) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('Bad meeting date');
  const state = await readMeeting();
  state.meetings[date] = { ...(state.meetings[date] || {}), notes: String(notes || '').slice(0, 40000), updatedAt: new Date().toISOString(), by: person };
  return write(state);
}

const TOOL = {
  name: 'record_meeting',
  description: 'Record the discussion points and actions found in the meeting notes.',
  input_schema: {
    type: 'object',
    properties: {
      discussed: { type: 'array', description: 'Each topic talked about in the meeting, in the order of the notes, with what was said about it.', items: { type: 'object', properties: {
        topic: { type: 'string', description: 'Short topic name, e.g. "Christmas closure announcement".' },
        said: { type: 'string', description: 'What was said about it, every detail kept (names, numbers, sites, dates), in one or two plain sentences.' },
        quote: { type: 'string', description: 'The exact words in the notes this comes from, copied character for character.' },
      }, required: ['topic', 'said', 'quote'] } },
      decided: { type: 'array', description: 'Each decision the meeting made (agreed, approved, chosen, dropped). Only what the notes say was decided.', items: { type: 'object', properties: {
        text: { type: 'string' },
        quote: { type: 'string', description: 'The exact words in the notes this decision comes from, copied character for character.' },
      }, required: ['text', 'quote'] } },
      points: { type: 'array', description: 'Topics to carry to the NEXT meeting: still open, parked or to come back to, needed by BOTH ecommerce and marketing, and not a task for one person. Never done work, figures, file locations or one-department items.', items: { type: 'object', properties: {
        text: { type: 'string' },
        quote: { type: 'string', description: 'The exact words in the notes this point comes from, copied character for character.' },
      }, required: ['text', 'quote'] } },
      actions: {
        type: 'array', description: 'Things someone has to do.',
        items: { type: 'object', properties: {
          title: { type: 'string', description: 'Short task name starting with a verb, NZ English, no em dashes.' },
          owner: { type: ['string', 'null'], description: 'Exactly one name from the member list, or null if the notes do not say who.' },
          due: { type: ['string', 'null'], description: 'YYYY-MM-DD if the notes give a date or a relative day, otherwise null.' },
          notes: { type: 'string', description: 'Everything the notes say about it, with every detail kept (names, numbers, sites, dates).' },
          quote: { type: 'string', description: 'The exact words in the notes this action comes from, copied character for character.' },
        }, required: ['title', 'owner', 'due', 'notes', 'quote'] },
      },
      unused: { type: 'array', description: 'Every line of the notes that became neither a point nor an action, with why (heading, already recorded, note for the record).', items: { type: 'object', properties: { line: { type: 'string' }, why: { type: 'string' } }, required: ['line', 'why'] } },
    },
    required: ['discussed', 'decided', 'points', 'actions', 'unused'],
  },
};

/** Ask Claude to pull points and actions out of the notes. Returns proposals; nothing is sent anywhere yet. */
export async function readNotes(date, person, { trialText = null } = {}) {
  const state = await readMeeting();
  // A trial read (trialText) reads the given text and returns what it found; nothing is saved or sent.
  /* Since 10 Dec 2026 only the IN THE MEETING box is read. The FOR DISCUSSION box (agenda, with the automatic section)
     is given as background only, so "the Christmas one" or "Nilam's banners" can be understood; nothing is taken from it. */
  const notes = (trialText !== null ? String(trialText) : (state.meetings[date]?.live || '')).trim();
  if (notes.length < 5) throw new Error('Write in the In the meeting box first');
  const agenda = String(state.meetings[date]?.notes || '').slice(0, 20000);
  const members = await asanaMembers().catch(() => []);
  const already = state.actions.filter((a) => a.meeting === date && a.status !== 'proposed').map((a) => `- ${a.title}${a.owner ? ` (${a.owner})` : ''}`).join('\n') || '(none)';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: 'claude-sonnet-5-5', max_tokens: 8000,
      tools: [TOOL],   // this model does not accept a forced tool_choice; the instructions ask for the tool, and plain JSON is read as a fallback
      system: [
        'You write up Worthy\'s weekly Ecom x Marketing meeting from what was typed DURING the meeting: what was discussed, what was decided, who does what, and what carries to the next meeting. Worthy is a New Zealand FMCG wholesaler; the sites are worthy.nz, worthyproducts.nz and dutchrusk.co.nz. Ecommerce is Pratham; marketing is Anu, Nilam, Isabel and Vishva.',
        'The notes are typed quickly and out of order. Group them by topic, but never add anything they do not say.',
        'points (carried to the NEXT meeting) are ONLY topics that are still open AND that both ecommerce and marketing need to discuss (Pratham, 10 Dec 2026: "this is something both depts need to know; if it only belongs to one dept there is no meaning in putting it here"). Never a point for: work already done ("change made", "done", "live", "added"), figures or measurements to note, where a file is kept, items dropped or not a priority, anything one person simply has to do (that is an action), or anything for one department only (catalogues, customer access, pricing, stock, warehouse, dashboard internals). Those lines go in discussed (if talked about) or in unused with the reason.',
        'You also get the AGENDA prepared before the meeting. Use it ONLY to understand short references in the meeting notes (which item, which site, whose task). Never take a topic, decision or action from the agenda itself.',
        'Only use what the notes say. Never invent a task, an owner or a date. If the notes do not name who does it, owner is null.',
        'Trim nothing and add nothing: record EVERY action and EVERY discussion point in the notes, one for each, never merged, never summarised away. Keep every detail in notes. Each one carries the exact words it came from in quote. Any line you do not turn into a point or an action goes in unused with the reason, so every line is accounted for.',
        `Owners must be exactly one of these Asana members (match first names, nicknames or initials to them): ${members.map((m) => m.name).join(', ') || '(none)'}.`,
        `The meeting is on ${date}. Turn relative days into dates from that day ("by Friday" = the Friday after it, "next week" = 7 days after it).`,
        'Do not repeat actions already recorded for this meeting:', already,
        'Write in plain New Zealand English, no em dashes.',
        'Always answer by calling record_meeting once, even if there is nothing to record (then send empty lists).',
      ].join('\n'),
      messages: [{ role: 'user', content: `AGENDA (background only, record nothing from it):\n\n${agenda || '(none)'}\n\n----------\n\nNOTES TYPED IN THE MEETING (record from these):\n\n${notes}` }],
    }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message || 'AI error');
  let out = (j.content || []).find((c) => c.type === 'tool_use')?.input;
  if (!out) {   // fallback: a JSON object in the text
    const txt = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(' ');
    const m = txt.match(/\{[\s\S]*\}/);
    try { out = m ? JSON.parse(m[0]) : null; } catch { out = null; }
  }
  if (!out) throw new Error('The notes could not be read this time. Try again.');
  const byName = new Map(members.map((m) => [m.name.toLowerCase(), m]));
  // Every point and action must come from words that are really in the notes
  const flat = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const body = flat(notes);
  const found = (q) => { const f = flat(q); return f.length >= 3 && body.includes(f); };
  if (trialText !== null) {
    return { trial: true, discussed: out.discussed || [], decided: out.decided || [], points: out.points || [], actions: (out.actions || []).map((a) => { const m = a.owner ? byName.get(String(a.owner).toLowerCase()) : null; return { ...a, owner: m?.name || null, matched: Boolean(m) }; }), members: members.map((m) => m.name) };
  }
  const now = new Date().toISOString();
  const seenPoint = new Set(state.points.map((p) => p.text.trim().toLowerCase()));
  for (const p of out.points || []) {
    const t = String(p.text || '').trim();
    if (t && !seenPoint.has(t.toLowerCase())) { state.points.push({ id: id(), text: t, quote: String(p.quote || '').slice(0, 1000), verified: found(p.quote), meeting: date, status: 'open', createdAt: now, by: person }); seenPoint.add(t.toLowerCase()); }
  }
  // Clear earlier proposals for this meeting that were never sent, then add the new ones
  state.actions = state.actions.filter((a) => !(a.meeting === date && a.status === 'proposed'));
  for (const a of out.actions || []) {
    const m = a.owner ? byName.get(String(a.owner).toLowerCase()) : null;
    state.actions.push({ id: id(), title: String(a.title || '').slice(0, 250), owner: m?.name || null, ownerGid: m?.gid || null,
      due: /^\d{4}-\d{2}-\d{2}$/.test(a.due || '') ? a.due : null, notes: String(a.notes || '').slice(0, 2000), quote: String(a.quote || '').slice(0, 1000), verified: found(a.quote),
      meeting: date, status: 'proposed', createdAt: now, by: person, history: [{ at: now, change: `read from the notes by ${person}` }] });
  }
  const acts = out.actions || [], pts = out.points || [];
  const clip = (v, n) => String(v || '').slice(0, n);
  const minutes = { at: now, by: person,
    discussed: (out.discussed || []).map((d) => ({ topic: clip(d.topic, 200), said: clip(d.said, 1500), quote: clip(d.quote, 1000), verified: found(d.quote) })).slice(0, 60),
    decided: (out.decided || []).map((d) => ({ text: clip(d.text, 600), quote: clip(d.quote, 1000), verified: found(d.quote) })).slice(0, 60),
    next: pts.map((p) => clip(p.text, 400)).filter(Boolean).slice(0, 60) };
  const readReport = { at: now, by: person, actions: acts.length, points: pts.length,
    notFound: [...acts, ...pts, ...minutes.discussed, ...minutes.decided].filter((x) => !found(x.quote)).map((x) => x.title || x.text || x.topic).slice(0, 30),
    unused: (out.unused || []).map((u) => ({ line: String(u.line || '').slice(0, 300), why: String(u.why || '').slice(0, 200) })).slice(0, 100) };
  state.meetings[date] = { ...(state.meetings[date] || {}), readAt: now, readReport, minutes };
  return write(state);
}

/** Change a proposed action before it is sent (title, owner, due) or drop it. */
export async function editAction(actionId, patch) {
  const state = await readMeeting();
  const a = state.actions.find((x) => x.id === actionId);
  if (!a) throw new Error('Action not found');
  if (patch.drop) { state.actions = state.actions.filter((x) => x.id !== actionId || x.status !== 'proposed'); return write(state); }
  if (patch.title !== undefined) a.title = String(patch.title).slice(0, 250);
  if (patch.due !== undefined) a.due = /^\d{4}-\d{2}-\d{2}$/.test(patch.due || '') ? patch.due : null;
  if (patch.ownerGid !== undefined) {
    const m = (await asanaMembers().catch(() => [])).find((x) => x.gid === patch.ownerGid);
    a.ownerGid = m?.gid || null; a.owner = m?.name || null;
  }
  return write(state);
}

/** Create the proposed actions in Asana, assigned to their owners. Returns the new state and what was created. */
export async function sendActions(ids, person) {
  const state = await readMeeting();
  const created = [], failed = [];
  for (const a of state.actions.filter((x) => ids.includes(x.id) && x.status === 'proposed')) {
    try {
      const t = await asanaCreateTask({ name: a.title, assignee: a.ownerGid, due: a.due,
        notes: `${a.notes}\n\nFrom the Ecom x Marketing meeting on ${a.meeting} (Worthy Command Center), added by ${person}.` });
      a.status = 'sent'; a.asanaGid = t.gid; a.url = t.url; a.sentAt = new Date().toISOString(); a.sentBy = person;
      a.history = [...(a.history || []), { at: a.sentAt, change: `sent to Asana by ${person}${a.owner ? `, assigned to ${a.owner}` : ''}${a.due ? `, due ${a.due}` : ''}` }];
      created.push(a);
    } catch (e) { failed.push({ id: a.id, title: a.title, error: String(e.message || e).slice(0, 200) }); }
  }
  await write(state);
  return { state, created, failed };
}

/** Mark a discussion point resolved (or open again). */
export async function setPoint(pointId, status, person) {
  const state = await readMeeting();
  const p = state.points.find((x) => x.id === pointId);
  if (!p) throw new Error('Point not found');
  /* 'removed' (10 Dec 2026, Pratham: "a cross so if something is not required I can delete it from the list"): the point
     leaves the agenda but stays on record, with who removed it and when. */
  p.status = status === 'resolved' ? 'resolved' : status === 'removed' ? 'removed' : 'open';
  p.resolvedAt = p.status !== 'open' ? new Date().toISOString() : null; p.resolvedBy = p.status !== 'open' ? person : null;
  return write(state);
}

/**
 * Every meeting action, watched daily (3 Dec 2026: "everything should be logged, monitored and as action it should update
 * daily"). Each action sent to Asana is compared with its Asana task: done, reopened, new due date, new owner. Each change
 * is kept on the action (history) and written to the Command Center log. Runs once per NZ day from the warm-up job, and
 * on demand. Nothing is changed in Asana: Asana is the record, this follows it.
 */
export async function syncMeetingActions({ force = false } = {}) {
  const { run } = await import('./access.js');
  if (!force) {
    const go = await run(['SET', 'cc:meet:sync:day', nzToday(), 'NX', 'EX', String(20 * 3600)]).catch(() => null);
    if (go !== 'OK') return { skipped: true };
  }
  const { asanaTask } = await import('./asana.js');
  const { logEvent } = await import('./command.js');
  const state = await readMeeting();
  const board = await asanaSafe({ fresh: true });
  if (board?.status !== 'ok') return { error: 'Asana could not be read' };
  const all = board.tasks.flatMap((t) => [t, ...(t.subtasks || [])]);
  const now = new Date().toISOString();
  const changes = [];
  const day = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  for (const a of state.actions.filter((x) => x.asanaGid)) {
    let t = all.find((x) => x.id === a.asanaGid);
    if (!t) t = await asanaTask(a.asanaGid).catch(() => null);
    if (!t) { if (!a.missing) { a.missing = true; changes.push([a, 'no longer found in Asana']); } continue; }
    a.missing = false;
    const first = a.checkedAt == null;   // the first check only records where things stand
    const was = { done: Boolean(a.asanaDone), due: a.due || null, owner: a.owner || null };
    if (!first || t.done) {
      if (t.done && !was.done) changes.push([a, `completed in Asana${t.doneAt ? ` on ${day(t.doneAt)}` : ''}`]);
      if (!t.done && was.done) changes.push([a, 'reopened in Asana']);
    }
    if (!first) {
      if ((t.due || null) !== was.due) changes.push([a, t.due ? `due date changed to ${day(t.due)}` : 'due date removed']);
      if ((t.owner || null) !== was.owner) changes.push([a, t.owner ? `assigned to ${t.owner}` : 'unassigned']);
    }
    a.asanaDone = Boolean(t.done); a.asanaDoneAt = t.doneAt || null; a.due = t.due || null; a.owner = t.owner || null; a.checkedAt = now;
  }
  for (const [a, change] of changes) {
    a.history = [...(a.history || []), { at: now, change }].slice(-50);
    await logEvent({ what: change, kind: 'meeting', title: a.title, person: 'Asana', source: 'asana', id: a.asanaGid });
  }
  state.syncedAt = now;
  await write(state);
  const open = state.actions.filter((x) => x.status === 'sent' && !x.asanaDone).length;
  return { checked: state.actions.filter((x) => x.asanaGid).length, changes: changes.length, open };
}
