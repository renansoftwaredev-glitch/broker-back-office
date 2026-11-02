// Task RXa-2 (spec rx-receptionist-spec.md §8.4, §10.8, §10.10, §11.2, §11.3): the receptionist's tools. The model asks; code decides.
// - TOOL_INPUTS: each tool's input, checked here before anything runs (the model's JSON is never trusted). TOOL_DEFS is what the model is
//   shown, only the tools this client allows (toolDefs).
// - The guards: pure answers to "may this run now?", read by the turn function (brain.ts) before it asks for a tool.
// - The executors: what a tool does. Chosen from the session's kind ONLY (I15): a test session (test_text, test_call) gets the dry-run
//   executors, which touch nothing; a live one gets the live executors. Live executors arrive with their tasks (find_times and book RXb-1,
//   text_link RXb-2, collect, set_field and start_workflow RXb-3, take_message RXa-4, note_gap RXc-2): until then a live session's tool
//   is "unavailable" and the receptionist takes a message. transfer and end_call need no executor: they end the call with `next`.
import { z } from "zod";
import { addDays, localDate, wallClockToIso } from "@/lib/time";

export type SessionKind = "live" | "test_call" | "test_text";
export const CATEGORIES = ["emergency", "urgent", "person", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
// m1 (§9.3, §9.4): code chooses an emergency (key 1, life safety); a caller's own "emergency" is urgent service, so the model never has it
const MODEL_CATEGORIES = ["urgent", "person", "other"] as const;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const TOOL_INPUTS = {
  find_times: z.object({ service: z.string().trim().min(1).max(120).optional(), from_day: day.optional() }).strict(),
  // I3: one of the times code just read, by its number in the order read: the model never writes a time
  book: z.object({ choice: z.number().int().min(1).max(3) }).strict(),
  transfer: z.object({ to: z.enum(["team", "on_call"]), category: z.enum(MODEL_CATEGORIES) }).strict(),
  take_message: z.object({}).strict(),
  text_link: z.object({ kind: z.enum(["booking", "reschedule", "pay"]), service: z.string().trim().min(1).max(120).optional() }).strict(),
  collect: z.object({ kind: z.enum(["phone", "address"]) }).strict(),
  set_field: z.object({ key: z.string().trim().min(1).max(80), value: z.string().trim().min(1).max(300) }).strict(),
  start_workflow: z.object({ id: z.number().int().positive() }).strict(),
  end_call: z.object({ outcome: z.enum(["answered", "spam"]).optional() }).strict(),
  note_gap: z.object({ question: z.string().trim().min(1).max(300) }).strict(),
} as const;
export type ToolName = keyof typeof TOOL_INPUTS;
export type ToolInput<N extends ToolName> = z.infer<(typeof TOOL_INPUTS)[N]>;
export type ToolCall = { [N in ToolName]: { name: N; input: ToolInput<N> } }[ToolName];

/** The model's tool request, checked: a known tool with a valid input, or null (the turn function hands over). */
export function toolCall(name: string, input: unknown): ToolCall | null {
  if (!Object.hasOwn(TOOL_INPUTS, name)) return null;
  const parsed = TOOL_INPUTS[name as ToolName].safeParse(input ?? {});
  return parsed.success ? ({ name, input: parsed.data } as ToolCall) : null;
}

const DESCRIPTIONS: Record<ToolName, string> = {
  find_times: "Look up free times to book a visit, optionally for one service by its name and from a day (YYYY-MM-DD). Code reads the times to the caller.",
  book: "Book one of the times code just read to the caller, by its number in the order read (1, 2 or 3). Code reads it back and asks the caller first.",
  transfer: "Put the caller through to the team, or to the on-call team for urgent service. category: urgent, person or other.",
  take_message: "Pass the caller's message to the team when nobody can help now.",
  text_link: "Offer to text the caller a link: the booking page (kind booking, optionally for one service), the reschedule page or the pay page. Code asks the caller first.",
  collect: "Have code take the caller's phone number by keypad (kind phone) or the address for a visit (kind address).",
  set_field: "Save a detail the caller gave to their record, by the field's key.",
  start_workflow: "Start one of the business's workflows for this caller, by its id.",
  end_call: "End the call politely when the caller is done (outcome answered), or for a sales pitch or robocall (outcome spam).",
  note_gap: "Record a question the facts given do not answer, so the team can add the answer.",
};

/** The tools this client allows (spec §8.2: the model's inputs are a whitelist), in a fixed order so the cached prefix never changes. */
export function toolDefs(allow: { transfer: boolean; texts: boolean; fields: boolean; workflows: boolean }) {
  const off = new Set<ToolName>([...(allow.transfer ? [] : ["transfer" as const]), ...(allow.texts ? [] : ["text_link" as const]),
    ...(allow.fields ? [] : ["set_field" as const]), ...(allow.workflows ? [] : ["start_workflow" as const])]);
  return (Object.keys(TOOL_INPUTS) as ToolName[]).filter((name) => !off.has(name)).map((name) => {
    const schema = z.toJSONSchema(TOOL_INPUTS[name]) as Record<string, unknown>;
    delete schema.$schema;
    return { name, description: DESCRIPTIONS[name], input_schema: schema as { type: "object"; [key: string]: unknown } };
  });
}

// ---------------------------------------------------------------- the guards (pure)

// a free time and the service it is for, by the client's own service id (null: none named, or not one of the client's active services)
export type Slot = { start: string; serviceId: number | null };
export type Service = { id: number; name: string; priceCents: number | null; deposit: boolean };
export const LIMITS = { actions: 15, bookings: 1, messages: 1, texts: 3 } as const; // [A] spec §8.4

const plainName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** C3: the service the model named, as one of the client's active services (case, spaces and punctuation set aside), or null. A paraphrase
 *  or an invented name is none: the model's words are never passed on or spoken, only the service's id and its own name. */
export function resolveService(services: readonly Service[], name: string | null | undefined): Service | null {
  const wanted = name ? plainName(name) : "";
  return wanted ? (services.find((service) => plainName(service.name) === wanted) ?? null) : null;
}
const byId = (services: readonly Service[], id: number | null) => (id === null ? null : (services.find((service) => service.id === id) ?? null));
/** I6: a service with a deposit is never booked by voice (its texted booking page takes the deposit). By id (C3). */
export const depositService = (services: readonly Service[], id: number | null) => byId(services, id)?.deposit === true;
/** EN514 Q2: the read-back's fee line plays for a service with a price above 0 (never the amount). By id (C3). */
export const feeService = (services: readonly Service[], id: number | null) => (byId(services, id)?.priceCents ?? 0) > 0;
/** The name code speaks for a slot's service: the client's own, never the model's. */
export const serviceName = (services: readonly Service[], id: number | null) => byId(services, id)?.name ?? null;

/** Why `book` may not run: no such time among those code just read, a deposit service, the call's booking already made or in flight, or no
 *  contact yet. */
export function bookRefusal(choice: number, p: { slots: readonly Slot[]; services: readonly Service[]; booked: number; contact: boolean }): "slot" | "deposit" | "limit" | "contact" | null {
  const offered = p.slots[choice - 1];
  if (!offered) return "slot";
  if (depositService(p.services, offered.serviceId)) return "deposit";
  if (p.booked >= LIMITS.bookings) return "limit";
  return p.contact ? null : "contact";
}

/** Why `transfer` (and keys 0 to 3) may not put the caller through: life safety closes every route (C4); the team only in open hours; the
 *  on-call team only where emergencies are on and on-call people are set. */
export function transferRefusal(to: "team" | "on_call" | "person", p: { lifeSafety: boolean; open: boolean; team: boolean; onCall: boolean; emergencies: boolean }): "life_safety" | "closed" | "no_one" | null {
  if (p.lifeSafety) return "life_safety";
  if (to === "team") return !p.open ? "closed" : p.team ? null : "no_one";
  if (to === "on_call") return p.emergencies && p.onCall ? null : "no_one";
  return null;
}

/** §10.8: a text is offered only to a verified caller whose contact's phone is the call's From, on a number whose texting campaign lists
 *  phone-call sign-ups (all three are `texting`), at most 3 a call. */
export const textRefusal = (p: { texting: boolean; texts: number }): "unverified" | "limit" | null => (!p.texting ? "unverified" : p.texts >= LIMITS.texts ? "limit" : null);

const NEVER_FIELDS = /^contact\.(?:email|consent|dnd|owner|owner_id|tags)$/;
/** §8.4 (I3): a field on the client's list (object and key), never email, consent, DND, owner or tags; on a contact that existed before the
 *  call, only for a verified caller (the database fills blank fields only). */
export function fieldRefusal(key: string, p: { fields: readonly string[]; existed: boolean; verified: boolean }): "not_allowed" | "unverified" | null {
  const full = key.includes(".") ? key : `contact.${key}`;
  if (NEVER_FIELDS.test(full) || !p.fields.includes(full)) return "not_allowed";
  return p.existed && !p.verified ? "unverified" : null;
}

/** §8.4: a workflow on the client's list; on a contact that existed before the call, only for a verified caller. */
export const workflowRefusal = (id: number, p: { workflows: readonly number[]; existed: boolean; verified: boolean }): "not_allowed" | "unverified" | null =>
  !p.workflows.includes(id) ? "not_allowed" : p.existed && !p.verified ? "unverified" : null;

// ---------------------------------------------------------------- the executors

// What code adds to a request, never the model: `value`, in memory only (the keypad number or the address turn for collect, the caller's
// masked yes for text_link); `serviceId`, the client's service the model named (find_times, text_link; C3); `slot`, the time chosen (book)
export type ToolRequest = Exclude<ToolCall, { name: "transfer" | "end_call" }> & { value?: string; serviceId?: number | null; slot?: Slot };
export type ToolResult = { ok: true; slots?: Slot[]; sent?: boolean } | { ok: false; code: string };
export type ToolSession = { kind: SessionKind; clientId: number; sessionId: string; zone: string; now: Date };
type Executor = (request: ToolRequest, session: ToolSession) => Promise<ToolResult>;

// Three times on the next two days in the business's zone: tomorrow 9 and 2, the day after at 10. Nothing is read or written.
function dryTimes(request: ToolRequest, session: ToolSession): Slot[] {
  const first = request.name === "find_times" && request.input.from_day && request.input.from_day > localDate(session.now, session.zone) ? request.input.from_day : addDays(localDate(session.now, session.zone), 1);
  const serviceId = request.serviceId ?? null;
  return [`${first}T09:00`, `${first}T14:00`, `${addDays(first, 1)}T10:00`].map((local) => ({ start: wallClockToIso(local, session.zone)!, serviceId }));
}

/** Test sessions' executors: each answers as its live one would, and touches nothing. */
export const DRY_RUN: Readonly<Record<Exclude<ToolName, "transfer" | "end_call">, Executor>> = {
  find_times: async (request, session) => ({ ok: true, slots: dryTimes(request, session) }),
  book: async () => ({ ok: true }),
  take_message: async () => ({ ok: true }),
  text_link: async () => ({ ok: true, sent: true }),
  collect: async () => ({ ok: true }),
  set_field: async () => ({ ok: true }),
  start_workflow: async () => ({ ok: true }),
  note_gap: async () => ({ ok: true }),
};
const LIVE: Readonly<Partial<Record<Exclude<ToolName, "transfer" | "end_call">, Executor>>> = {};
const NONE: Readonly<Partial<Record<Exclude<ToolName, "transfer" | "end_call">, Executor>>> = {};

/** The executors for a session, from its kind and nothing else: "live" gets the live ones, the two test kinds the dry run, and any other
 *  kind none (m5), so it can neither act nor be told it booked or texted: its tools are unavailable and a message is taken. */
export const executorsFor = (kind: SessionKind): Readonly<Partial<Record<Exclude<ToolName, "transfer" | "end_call">, Executor>>> =>
  kind === "live" ? LIVE : kind === "test_call" || kind === "test_text" ? DRY_RUN : NONE;

/** Runs one tool request with the session's executors; a tool with none answers "unavailable" (the receptionist takes a message). */
export async function runTool(request: ToolRequest, session: ToolSession): Promise<ToolResult> {
  const execute = executorsFor(session.kind)[request.name];
  return execute ? execute(request, session) : { ok: false, code: "unavailable" };
}
