// Task RXa-2: model fixtures and a call harness for the receptionist's unit tests. No key, no network, no database.
import type Anthropic from "@anthropic-ai/sdk";
import { vi } from "vitest";
import { type Command, type Context, type Event, initialState, type State, step } from "@/lib/receptionist/brain";
import { END_CALL_PHRASES, DANGER_PHRASES } from "@/lib/receptionist/checks";

// ---------------------------------------------------------------- the model: a scripted stream of Claude's raw events

export type Usage = { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
/** What one streamed answer holds: text in the chunks given (as Claude streams it), at most one tool, the stop reason and usage. */
export type Script = { chunks?: string[]; tool?: { name: string; json: string[] }; stop?: string; usage?: Usage; model?: string; failAfter?: number };

export function rawEvents(script: Script): unknown[] {
  const usage = script.usage ?? { input_tokens: 1_000, output_tokens: 60, cache_creation_input_tokens: 16_000, cache_read_input_tokens: 0 };
  const events: unknown[] = [{ type: "message_start", message: { model: script.model ?? "claude-haiku-5-5", usage: { ...usage, output_tokens: 1 } } }];
  let index = 0;
  if (script.chunks?.length) {
    events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
    for (const text of script.chunks) events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text } });
    events.push({ type: "content_block_stop", index });
    index += 1;
  }
  if (script.tool) {
    events.push({ type: "content_block_start", index, content_block: { type: "tool_use", id: "toolu_1", name: script.tool.name, input: {} } });
    for (const partial_json of script.tool.json) events.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json } });
    events.push({ type: "content_block_stop", index });
  }
  events.push({ type: "message_delta", delta: { stop_reason: script.stop ?? (script.tool ? "tool_use" : "end_turn") }, usage: { output_tokens: usage.output_tokens } });
  events.push({ type: "message_stop" });
  return events;
}

/** A fake Anthropic client whose messages.create streams the script; `failAfter` throws after that many events; an abort signal ends it. */
export function fakeClaude(script: Script) {
  const create = vi.fn(async (_params: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
    const events = rawEvents(script);
    return (async function* () {
      for (const [i, event] of events.entries()) {
        if (options?.signal?.aborted) throw Object.assign(new Error("Request was aborted."), { name: "AbortError" });
        if (script.failAfter !== undefined && i === script.failAfter) throw new Error("socket hang up");
        yield event;
      }
    })();
  });
  return { client: { messages: { create } } as unknown as Anthropic, create };
}

// ---------------------------------------------------------------- a call: the turn function folded over events

export const T0 = Date.parse("2026-11-02T15:00:00Z"); // Monday 9:00 AM in Chicago

export function context(over: Partial<Context> = {}): Context {
  return {
    kind: "test_text",
    business: "Harbor Air",
    zone: "America/Chicago",
    open: true,
    hours: "Open now, until 5:00 PM today. Hours (America/Chicago): Monday 8:00 AM to 5:00 PM.",
    startedAt: T0,
    template: { emergencies: true, gas: true, endCall: END_CALL_PHRASES, danger: DANGER_PHRASES, keys: {}, urgent: [] },
    services: [
      { id: 1, name: "Furnace tune-up", priceCents: 12_900, deposit: false },
      { id: 2, name: "Install estimate", priceCents: null, deposit: false },
      { id: 3, name: "New system install", priceCents: 500_000, deposit: true },
    ],
    caller: { verified: false, firstName: null, nameGreeting: true },
    contact: { existed: false },
    team: true,
    onCall: true,
    texting: false,
    payLinks: false,
    fields: ["contact.first_name", "contact.service_address"],
    workflows: [7],
    fee: null, // DS-1: only the demo driver sets the fee (demo spec §2 D-h)
    funding: false, // C600 fix 2b: an hvac test client
    ...over,
  };
}

/** Runs events through the turn function from `state`; every command, and the state at the end. */
export function run(events: (Event | ((s: State) => Event | Event[]))[], ctx = context(), state = initialState()) {
  const commands: Command[] = [];
  let s = state;
  for (const item of events) {
    const made = typeof item === "function" ? item(s) : item;
    for (const event of Array.isArray(made) ? made : [made]) {
      const next = step(s, event, ctx);
      commands.push(...next.commands);
      s = next.state;
    }
  }
  return { state: s, commands, said: commands.flatMap((c) => (c.type === "say" ? [c.text] : [])) };
}

// shorthands for events at a time (ms after T0)
export const at = (ms: number) => T0 + ms;
export const turn = (text: string, ms = 1_000): Event => ({ type: "caller_turn", text, now: at(ms) });
export const key = (digit: string, ms = 1_000): Event => ({ type: "key", digit, now: at(ms) });
export const tick = (ms: number): Event => ({ type: "tick", now: at(ms) });
export const played = (ms = 500): Event => ({ type: "played", now: at(ms) });
/** Fix round 6 (EN571 BL1): every line said so far plays to its end (a read-back is confirmed only by a yes after it played). */
export const heard = (ms = 500) => (s: State): Event[] => s.unplayed.map((_, i) => ({ type: "played", now: at(ms + i) }));
/** The model's answer to the newest ask. */
export const sentence = (text: string, ms = 1_500) => (s: State): Event => ({ type: "model_sentence", ask: s.ask, text, now: at(ms) });
export const modelTool = (name: string, input: unknown, ms = 1_500) => (s: State): Event => ({ type: "model_tool", ask: s.ask, name, input, now: at(ms) });
export const done = (ms = 1_600) => (s: State): Event => ({ type: "model_done", ask: s.ask, now: at(ms) });
