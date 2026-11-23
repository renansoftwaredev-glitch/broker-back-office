// Task DS-3 (demo-sprint-spec.md §2 D-f to D-h, §4.3, §4.4, §4.6, §5 Flow B): the typed demo chat's driver. A typed chat is a live session in
// the prospect's demo client, so the live executors book, write and take messages for real (the definers check the session and its
// generation each time); each typed line runs the text runner on the session's stored brain state and is saved again. Nothing here sends:
// the on-call hand-off, a gas call and a message taken are cards on the screen plus an in-app notification for the signed-in owner (D-g),
// the demo context never offers a text, and the demo contact holds only a 555-01xx number.
// Every function takes the prospect's client's scopedDb; the action (src/lib/actions/demo-chat.ts) read the prospect with the member's own
// session first (D-c), and never passes a client of its own choosing.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { dbFailure, fail } from "@/lib/actions/common";
import { jobOffCode, jobOffWords } from "@/lib/ai/activity-words";
import { aiRun } from "@/lib/ai/run";
import { loadRules } from "@/lib/ai/rules";
import { AiError, type AiFacts, type AiUsage, aiBlocked, aiConfigured, type ReceptionistEvent, streamReceptionist } from "@/lib/ai/step";
import { isStatusOnly } from "@/lib/automation/content";
import { summarizeCall } from "@/lib/calls/transcripts";
import { type TranscriptRow, transcriptView } from "@/lib/calls/words";
import type { ClosedDay, HoursRange } from "@/lib/conversations/hours";
import { initialState, type Next, type State, type Turn } from "@/lib/receptionist/brain";
import { loadKnowledge } from "@/lib/receptionist/knowledge";
import { LINES } from "@/lib/receptionist/lines";
import { runTurn, type TextIO, type TextOut } from "@/lib/receptionist/text-runner";
import { runTool, type Service } from "@/lib/receptionist/tools";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { DEMO_WORDS, type DemoClient, demoContext, demoNotice, demoSystem, demoTools, MAX_CALLER_LINES } from "./context";
import type { Prospect } from "./prospect";

/** The prospect as the member read it, its client's zone and pack, and who is running the chat (the owner told in the app). */
export type DemoLine = { prospect: Prospect; zone: string; packKey: string | null; userId: string };
export type ChatLine = { who: "caller" | "receptionist"; text: string };
export type ChatCard = { kind: "on_call" | "team" | "gas" | "message"; last4?: string | null; name?: string };
// summary: the three lines, or null (none could be written: the panel says so in plain words, never an AI guard's code)
export type AfterChat = { contactPath: string; summary: string[] | null; visit: string | null; task: string | null };
export type ChatOpen = { session: string; gen: number; lines: ChatLine[] };
// ended: the receptionist ended the chat with this line (EN822 M1: its lines and cards come back at once; the screen then asks End for the
// after-chat panel, which writes the summary)
export type ChatStep = { said: string[]; cards: ChatCard[]; ended: boolean };

// the session's brain column: the brain state between typed lines, and what the chat's model calls cost so far
type Stored = { state: State; cost: number };
type SessionRow = { id: string; call_id: number; contact_id: number | null; socket_gen: number; started_at: string; updated_at: string; ended_at: string | null; appointment_id: number | null; brain: Stored | null };
const SESSION_COLUMNS = "id, call_id, contact_id, socket_gen, started_at, updated_at, ended_at, appointment_id, brain";
/** D-f: a tab closed mid-chat resumes when the chat's last line is under 30 minutes old; an older one is ended from its saved turns. */
export const RESUME_MS = 30 * 60_000;

const must = <T>(read: { data: T; error: { code?: string; message?: string } | null }, what: string): T => {
  if (read.error) throw dbFailure(read.error, what);
  return read.data;
};
const shown = (turns: readonly Turn[]): ChatLine[] => turns.map(({ who, text }) => ({ who, text }));
const contactPath = (line: DemoLine, contactId: number | null) => `/clients/${line.prospect.client_id}/contacts/${contactId ?? ""}`.replace(/\/$/, "");

// the client's own services, hours and closed days, which the brain reads (D-d: never copied into the prospect's row)
async function demoClient(db: ScopedDb, line: DemoLine, startedAt: number): Promise<DemoClient> {
  const [services, hours, closed] = await Promise.all([
    db.select("services", "id, name, price_cents, deposit_cents, deposit_percent_bp").eq("active", true).order("id"),
    db.select("client_business_hours", "weekday, opens, closes"),
    db.select("client_closed_days", "starts_on, ends_on, repeats_yearly"),
  ]);
  const rows = must(services, "read the services") as { id: number; name: string; price_cents: number | null; deposit_cents: number | null; deposit_percent_bp: number | null }[];
  return {
    zone: line.zone,
    services: rows.map((s): Service => ({ id: s.id, name: s.name, priceCents: s.price_cents, deposit: s.deposit_cents !== null || s.deposit_percent_bp !== null })),
    hours: must(hours, "read the business hours") as HoursRange[],
    closed: must(closed, "read the closed days") as ClosedDay[],
    startedAt,
  };
}

// EN822 M4: a typed chat only (its call's provider is demo), never a phone call's live session in the same client
async function sessionRow(db: ScopedDb, session: string): Promise<SessionRow | null> {
  const read = await db.select("receptionist_sessions", `${SESSION_COLUMNS}, calls!inner(provider)`).eq("id", session).eq("kind", "live").eq("calls.provider", "demo").maybeSingle();
  return must(read, "read the chat") as SessionRow | null;
}

async function save(db: ScopedDb, row: { id: string; socket_gen: number }, stored: Stored) {
  must(await db.rpc("receptionist_text_save", { p_session: row.id, p_gen: row.socket_gen, p_turns: stored.state.turns, p_brain: stored as never }), "save the chat");
}

// §4.3: the session ended (once: an ended one answers null). `turns` undefined: the end from the saved turns (a tab closed mid-chat), whose
// length the database counts to the last saved line (EN812 M2). No `actions` key, so the stored actions (a message taken) are kept (DS-2
// concern 3). The summary is the caller's step (summarize), so the receptionist's own end returns its lines first (EN822 M1).
async function endSession(db: ScopedDb, row: SessionRow, end: { state: State | null; cost: number; next: Next | null; turns?: Turn[] }) {
  const p_end = {
    outcome: end.state?.outcome ?? "answered",
    next: end.next,
    handover_reason: end.state?.lifeSafety ? "life_safety" : end.next?.kind === "transfer" ? end.next.category : null,
    life_safety: end.state?.lifeSafety ?? false,
    ai_cost_microcents: Math.max(0, Math.round(end.cost)),
    ...(end.turns ? { turns: end.turns } : {}),
  };
  must(await db.rpc("receptionist_session_end", { p_session: row.id, p_gen: row.socket_gen, p_end }), "end the chat");
}
// the call's three-line summary under every AI guard; it writes only while the call has no summary and no reason for none, so asking again
// (End on a chat the receptionist ended, End twice) calls nothing
const summarize = (db: ScopedDb, line: DemoLine, row: SessionRow) => summarizeCall(db, row.call_id, { statusOnly: isStatusOnly(line.packKey), funding: line.packKey === "funding" });

// every open typed chat of this client, newest first (provider demo: a phone call's live session is never touched here)
async function openSessions(db: ScopedDb): Promise<SessionRow[]> {
  const read = await db.select("receptionist_sessions", `${SESSION_COLUMNS}, calls!inner(provider)`).eq("kind", "live").is("ended_at", null).eq("calls.provider", "demo").order("updated_at", { ascending: false });
  return must(read, "read the open chats") as SessionRow[];
}

// EN812 M3: an open chat that will not be resumed is ended from its saved turns, which also drops its brain state (it may hold a typed
// address). shortcut: only when Try it is opened or a chat is started for this prospect; RXa-5's sweep ends the rest
async function endFromSaved(db: ScopedDb, line: DemoLine, row: SessionRow) {
  await endSession(db, row, { state: row.brain?.state ?? null, cost: row.brain?.cost ?? 0, next: null });
  await summarize(db, line, row);
}

/** D-f: the open chat to resume (its last line under 30 minutes old), after ending every other open chat of this client from its saved turns;
 *  null when there is none. */
export async function resumeChat(db: ScopedDb, line: DemoLine, now = new Date()): Promise<ChatOpen | null> {
  const open = await openSessions(db);
  const fresh = open[0] && open[0].brain && now.getTime() - Date.parse(open[0].updated_at) < RESUME_MS ? open[0] : null;
  for (const row of open) if (row !== fresh) await endFromSaved(db, line, row);
  return fresh ? { session: fresh.id, gen: fresh.socket_gen, lines: shown(fresh.brain!.state.turns) } : null;
}

/** Start chat (D-f, Flow B): every open chat of this client ended first, then demo_chat_begin's contact, answered call and live session; the
 *  notice and the opener said by code and saved. */
export async function startChat(db: ScopedDb, line: DemoLine, firstName: string | null, now = new Date()): Promise<ChatOpen> {
  for (const row of await openSessions(db)) await endFromSaved(db, line, row);
  const begun = must(await db.rpc("demo_chat_begin", { p_first_name: firstName as string }), "start the chat") as { session: string; gen: number } | null;
  if (!begun) throw fail(DEMO_WORDS.unavailable); // DS-2 concern 4: a client in Deleted
  const ctx = demoContext(line.prospect, await demoClient(db, line, now.getTime()), now);
  const first: State = { ...initialState(), turns: [{ who: "receptionist", text: demoNotice(line.prospect.business_name) }] };
  // the opener is code's: no model and no tool is asked on start
  const out = await runTurn(first, { type: "start", now: now.getTime() }, ctx, { model: () => noModel(), tool: async () => ({ ok: false, code: "unavailable" }), now: () => Date.now() });
  await save(db, { id: begun.session, socket_gen: begun.gen }, { state: out.state, cost: 0 });
  return { session: begun.session, gen: begun.gen, lines: shown(out.state.turns) };
}
// never asked on start; a call would be a bug, and the runner turns it into the trouble line
async function* noModel(): AsyncGenerator<ReceptionistEvent> {
  yield* [];
  throw new AiError("AI_NOT_CONFIGURED");
}

// EN813 item 3: what is not a model's own failure (a thrown tool, a database error, a bug) is logged with the session, by its code or name
// only (never the caller's words), before the runner turns it into a handover or the trouble line
const failureCode = (error: unknown) =>
  (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(error.code) ? error.code : null) ??
  (error instanceof Error ? error.name : "unknown");

// an AI guard's refusal, in the words the screen shows (§7)
// AIO-1 fix round 1, item 12: the Demo line's job off says so by its name
const blockedWords = (code: string) =>
  code === "AI_CAP_REACHED" ? DEMO_WORDS.aiCap : code === "AI_NOT_CONFIGURED" ? DEMO_WORDS.aiKey : code === jobOffCode("demo_line") ? jobOffWords("demo_line") : DEMO_WORDS.aiOff;

/** One typed line (Flow B): the text runner on the stored state with the real model and the live tools, saved; the cards and notifications for
 *  the on-call hand-off, a gas call and a message taken; the chat ended when the brain ends it or at 40 caller lines. A line that needs the
 *  model when the AI guards say no is refused in plain words and nothing is saved, so the code-first lines still work. */
export async function sayLine(db: ScopedDb, line: DemoLine, input: { session: string; gen: number; text: string }, opts: { client?: Anthropic; now?: Date } = {}): Promise<ChatStep> {
  const now = opts.now ?? new Date();
  const row = await sessionRow(db, input.session);
  // EN825 N2: a brain that has ended (its end failed after the state was saved) takes no line, as an ended session; End gives the panel
  if (!row || row.ended_at !== null || !row.brain || row.brain.state.phase === "ended" || row.socket_gen !== input.gen) throw fail(DEMO_WORDS.ended);
  const facts = await demoClient(db, line, Date.parse(row.started_at));
  const ctx = demoContext(line.prospect, facts, now);
  const business = line.prospect.business_name;
  let refused: string | null = null;
  let toolsRan = 0;
  let messageTaken = false;
  let system: string | null = null;
  const tools = demoTools() as Anthropic.Tool[];
  // §4.6: aiBlocked and a key before every model call; the system prompt (the pack's never lines, code's script, the approved knowledge)
  // built once a line
  async function* model(turns: Turn[], callFacts: Record<string, string>): AsyncGenerator<ReceptionistEvent> {
    const read = await db.rpc("ai_step_facts", {});
    if (read.error) throw dbFailure(read.error, "read the AI add-on");
    const ai = read.data as AiFacts | null;
    const blocked = aiBlocked(isStatusOnly(line.packKey), ai, "demo_line") ?? (aiConfigured(opts.client) ? null : "AI_NOT_CONFIGURED");
    if (blocked) {
      refused = blockedWords(blocked);
      throw new AiError("AI_NOT_CONFIGURED");
    }
    system ??= demoSystem(line.prospect, ai!.never, await loadKnowledge(db, { business, timeZone: line.zone, funding: line.packKey === "funding" }), await loadRules(db, business));
    try {
      yield* streamReceptionist({ system, facts: { ...(ctx.hours ? { "business.hours": ctx.hours } : {}), ...callFacts }, tools, turns, funding: line.packKey === "funding", run: aiRun(db, "demo_chat"), client: opts.client });
    } catch (error) {
      if (!(error instanceof AiError)) console.error("typed demo: model call failed", { session: row!.id, code: failureCode(error) });
      throw error;
    }
  }
  const io: TextIO = {
    model,
    tool: async (request) => {
      toolsRan += 1;
      try {
        const result = await runTool(request, { kind: "live", clientId: line.prospect.client_id, sessionId: row.id, gen: row.socket_gen, db, zone: line.zone, now: new Date() });
        if (!result.ok && result.code === "db_error") console.error("typed demo: tool refused", { session: row.id, tool: request.name, code: result.code });
        if (request.name === "take_message" && result.ok) messageTaken = true;
        return result;
      } catch (error) {
        console.error("typed demo: tool failed", { session: row.id, tool: request.name, code: failureCode(error) });
        throw error;
      }
    },
    now: () => Date.now(),
  };
  const out: TextOut = await runTurn(row.brain.state, { type: "caller_turn", text: input.text, now: now.getTime() }, ctx, io);
  // the brain asks the model before any tool on a line (brain.ts: ask() is a caller turn's last resort), so a refusal there changed nothing
  if (refused !== null && toolsRan === 0) throw fail(refused);

  // DS-7 (C534): a typed chat has no tone: the brain's trouble line (the voicemail's) in the typed demo's own words, on screen and in the
  // saved turns (the transcript); the chat still ends. brain.ts and lines.ts keep the voice line.
  const typed = (text: string) => (text === LINES.trouble ? DEMO_WORDS.trouble(business) : text);
  let state: State = { ...out.state, turns: out.state.turns.map((t) => (t.who === "receptionist" ? { ...t, text: typed(t.text) } : t)) };
  const ending = out.effects.find((e) => e.type === "end");
  const said = out.said.map(typed);
  // §4.6: the chat ends itself at 40 caller lines
  if (!ending && state.phase !== "ended" && state.callerTurns >= MAX_CALLER_LINES) {
    const goodbye = LINES.goodbye(business);
    said.push(goodbye);
    state = { ...state, phase: "ended", turns: [...state.turns, { who: "receptionist", text: goodbye }] };
  }
  const cost = row.brain.cost + out.usage.reduce((sum, usage) => sum + usage.costMicrocents, 0);
  const done = state.phase === "ended";
  // EN822 M3: saved every time, before any end, so an end that fails leaves the new state (the gas lines, life_safety) for a later End
  await save(db, row, { state, cost });
  // every model call counted, a cancelled or failed one too (§4.6)
  await spend(db, out.usage);
  // DS-9 (C541): the trouble line promises a call back, so the promise is kept
  if (out.said.includes(LINES.trouble)) await callBack(db, line, row);

  const cards: ChatCard[] = [];
  const next = ending?.type === "end" ? ending.next : null;
  if (out.effects.some((e) => e.type === "life_safety")) cards.push({ kind: "gas" });
  if (messageTaken) cards.push({ kind: "message", name: await callerName(db, row.contact_id) });
  if (next?.kind === "transfer") cards.push(next.to === "on_call" ? { kind: "on_call", last4: line.prospect.on_call_phone?.slice(-4) ?? null } : { kind: "team" });
  for (const card of cards) if (card.kind !== "team") await alert(db, line, row, card.kind);

  // EN822 M1: the receptionist's own end (gas, a yes to on-call, a person in open hours, the 40th line): the session is ended now and the
  // lines come back at once; the summary waits for End, which the screen asks for next
  if (done) await endSession(db, row, { state, cost, next: next ?? { kind: "hang_up" }, turns: state.turns });
  return { said, cards, ended: done };
}

async function spend(db: ScopedDb, usage: readonly AiUsage[]) {
  for (const u of usage) must(await db.rpc("ai_usage_add", { p_model: u.model, p_cost: u.costMicrocents }), "count the AI use");
}

async function callerName(db: ScopedDb, contactId: number | null): Promise<string> {
  if (contactId === null) return "the caller";
  const read = must(await db.select("contacts", "first_name").eq("id", contactId).maybeSingle(), "read the contact") as { first_name: string | null } | null;
  return read?.first_name?.trim() || "the caller";
}

// DS-9 (C541): the chat's call-back task, as a message taken makes one (the same key, so one a chat): on the contact, for the member running
// the chat (their My tasks), named in the after-chat panel. A task that cannot be written is logged by its code, as an alert is. With no name
// typed the contact is "Demo caller" (demo_chat_begin): the task names "the caller" (EN846 M1).
async function callBack(db: ScopedDb, line: DemoLine, row: SessionRow) {
  const name = await callerName(db, row.contact_id);
  const task = { contact_id: row.contact_id, title: `Call ${name === "Demo caller" ? "the caller" : name} back`, assignee_user_id: line.userId, engine_key: `receptionist_message:${row.id}` };
  const added = await db.upsert("tasks", task, { onConflict: "client_id,engine_key", ignoreDuplicates: true });
  if (added.error) console.error("typed demo: call-back task not added", { session: row.id, code: added.error.code });
}

// D-g: the alert is an in-app notification for the owner running the chat (members only), once per chat and kind, linking the contact.
// A notification that cannot be written is logged by its code and changes nothing on screen.
async function alert(db: ScopedDb, line: DemoLine, row: SessionRow, kind: "on_call" | "gas" | "message") {
  const added = await db.rpc("notification_add", {
    p_user_id: line.userId,
    p_text: DEMO_WORDS.alerts[kind](line.prospect.business_name),
    p_link: contactPath(line, row.contact_id),
    p_engine_key: `demo-chat:${row.id}:${kind}`,
  });
  if (added.error) console.error("typed demo: alert not added", { code: added.error.code, kind });
}

/** End chat (the End button, or the screen right after the receptionist ended the chat): the session ended with the brain's own outcome,
 *  then the summary written (once), then the after-chat panel. An ended chat answers its panel again. */
export async function endChat(db: ScopedDb, line: DemoLine, input: { session: string; gen: number }): Promise<AfterChat> {
  const row = await sessionRow(db, input.session);
  if (!row) throw fail(DEMO_WORDS.unavailable);
  if (row.ended_at === null) {
    if (row.socket_gen !== input.gen) throw fail(DEMO_WORDS.ended);
    const state = row.brain?.state ?? null;
    await endSession(db, row, { state, cost: row.brain?.cost ?? 0, next: { kind: "hang_up" }, ...(state ? { turns: state.turns } : {}) });
  }
  await summarize(db, line, row);
  return afterChat(db, line, input.session);
}

// Flow B's after-chat panel: the summary (Wanted / Agreed / Next step, or why there is none), the visit and the task, and the contact page
async function afterChat(db: ScopedDb, line: DemoLine, session: string): Promise<AfterChat> {
  const row = await sessionRow(db, session);
  if (!row) throw fail(DEMO_WORDS.unavailable);
  const [transcript, visit, task] = await Promise.all([
    db.select("call_transcripts", "status, body, summary, summary_skip, failure, created_at, updated_at, intent, urgency, follow_up").eq("call_id", row.call_id).maybeSingle(),
    row.appointment_id === null ? Promise.resolve({ data: null, error: null }) : db.select("appointments", "starts_at").eq("id", row.appointment_id).maybeSingle(),
    db.select("tasks", "title").eq("engine_key", `receptionist_message:${row.id}`).maybeSingle(),
  ]);
  const notes = must(transcript, "read the transcript") as TranscriptRow | null;
  const view = notes ? transcriptView(notes, new Date(), "call") : null;
  const done = view?.kind === "done" ? view : null;
  const visitAt = (must(visit, "read the visit") as { starts_at: string } | null)?.starts_at ?? null;
  const when = (iso: string) =>
    new Intl.DateTimeFormat("en-US", { timeZone: line.zone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/ /g, " ");
  return {
    contactPath: contactPath(line, row.contact_id),
    summary: done?.summary ?? null,
    visit: visitAt ? when(visitAt) : null,
    task: (must(task, "read the task") as { title: string } | null)?.title ?? null,
  };
}
