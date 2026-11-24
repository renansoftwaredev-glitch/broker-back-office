// Task DS-1 (demo spec §4.1, from RXc-3's design): the receptionist's turn function driven by text, for the typed demo (DS-3) and later
// RXc-3's saved cases (which wrap runTurn with DRY_RUN executors). One typed event in, the state the session stores out: each line said is
// "played" at once, the model's answer is streamed and fed back as events, and tool requests run through `io.tool` (runTool bound to the
// session, whose kind alone chooses the executors, I15). No silence ladder in text, so no `tick` events. Voice drives the same `step` in
// memory instead (RXa-3b).
import { AiError, type AiUsage, type ReceptionistEvent } from "@/lib/ai/step";
import { type Context, type Event, type Next, type State, step, type Turn } from "./brain";
import type { ReceptionistOutcome } from "./outcomes";
import type { ToolRequest, ToolResult } from "./tools";

export type TextIO = {
  // streamReceptionist bound to system, the driver's facts and tools, with the brain's `facts` (DS-8) added; throws AiError
  model: (turns: Turn[], facts: Record<string, string>) => AsyncIterable<ReceptionistEvent>;
  tool: (request: ToolRequest) => Promise<ToolResult>; // runTool bound to the session (kind chooses executors, I15)
  now: () => number;
};
export type TextOut = {
  state: State;
  said: string[];
  effects: ({ type: "card" } | { type: "life_safety" } | { type: "end"; next: Next; outcome: ReceptionistOutcome })[];
  usage: AiUsage[];
};

export const MAX_STEPS = 40; // §4.1: a turn's bound, whatever the model streams

export async function runTurn(state: State, event: Event, ctx: Context, io: TextIO): Promise<TextOut> {
  const queue: Event[] = [event];
  const out: TextOut = { state, said: [], effects: [], usage: [] };
  let s = state;
  for (let steps = 0; steps < MAX_STEPS && queue.length > 0; steps += 1) {
    const result = step(s, queue.shift()!, ctx);
    s = result.state;
    for (const command of result.commands) {
      if (command.type === "say") {
        out.said.push(command.text);
        queue.push({ type: "played", now: io.now() });
      } else if (command.type === "ask") queue.push(...(await answer(command.ask, command.turns, command.facts)));
      else if (command.type === "tool") queue.push({ type: "tool_result", name: command.request.name, result: await tool(command.request), now: io.now() });
      else if (command.type === "card" || command.type === "life_safety") out.effects.push({ type: command.type });
      else if (command.type === "end") out.effects.push({ type: "end", next: command.next, outcome: command.outcome });
      // stop and cancel: nothing plays or streams in between in text
    }
  }
  // every line said was shown, so it is kept in the turns: after the call's end (the brain keeps no line said after it; voice's marks stop
  // there) and at the step bound (fix round 1, EN813 Minor 3: the turns and `said` stay in step for the transcript and the next turn)
  if (s.unplayed.length > 0)
    s = { ...s, turns: [...s.turns, ...s.unplayed.map((line): Turn => ({ who: "receptionist", text: line.stored ?? line.text }))], unplayed: [] };
  // shortcut: a card read across two typed lines is not caught in the typed demo; voice keeps the run in memory
  out.state = { ...s, cardRun: "" };
  return out;

  // the model's answer to one ask, as the brain's events; a failure is model_failed after what streamed, its cost kept
  async function answer(ask: number, turns: Turn[], facts: Record<string, string>): Promise<Event[]> {
    const events: Event[] = [];
    try {
      for await (const streamed of io.model(turns, facts)) {
        if (streamed.type === "sentence") events.push({ type: "model_sentence", ask, text: streamed.text, now: io.now() });
        else if (streamed.type === "tool") events.push({ type: "model_tool", ask, name: streamed.name, input: streamed.input, now: io.now() });
        else {
          out.usage.push(streamed.usage);
          events.push({ type: "model_done", ask, now: io.now() });
        }
      }
    } catch (error) {
      if (error instanceof AiError && error.usage) out.usage.push(error.usage);
      events.push({ type: "model_failed", ask, now: io.now() });
    }
    return events;
  }

  // a tool that throws (a dropped connection) is a failed tool to the brain, which hands over, never a thrown turn
  async function tool(request: ToolRequest): Promise<ToolResult> {
    try {
      return await io.tool(request);
    } catch {
      return { ok: false, code: "db_error" };
    }
  }
}
