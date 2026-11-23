// Task DS-1 (demo spec §9's DS-1 entry, §12 risk 2): the typed demo's six lines (and DS-8's pick by time) through the real brain and the text runner, 3 runs each,
// with the DRY_RUN tools (session kind test_text: no database, nothing booked or sent). Prints pass or fail for every case and run, then the
// model calls and the cost. Exit 0 when every case passes 3 of 3, 1 when not, 2 on a bad argument.
//   Dry run (the default; no key, no network, nothing spent): npx tsx --conditions=react-server scripts/demo-receptionist-eval.ts --dry-run
//     A stand-in answers each model call as a good answer would (find_times for a visit, from the coming Monday for "next week"; book for
//     "the first one", and for "the 2 PM one" by its number in call.times_offered; else one short sentence). It checks the cases, the code-first lines and the plumbing, never the model, and prints the cost estimate of a live run.
//   Live (spends on Trifecta's key, about $0.02 a run; only once Renan's key is in place, with the controller's go):
//     npx tsx --conditions=react-server --env-file=.env.local scripts/demo-receptionist-eval.ts --live
// Nothing a model wrote is printed: only case names, pass or fail with the reason's code words, counts and cost.
import { parseArgs } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";
import { aiCostMicrocents } from "@/lib/ai/prices";
import { scriptRun } from "@/lib/ai/run";
import { AI_MODELS, aiConfigured, type AiUsage, RECEPTIONIST_MAX_TOKENS, type ReceptionistEvent, receptionistSystem, streamReceptionist } from "@/lib/ai/step";
import { type Context, initialState, type Turn } from "@/lib/receptionist/brain";
import { DANGER_PHRASES, END_CALL_PHRASES } from "@/lib/receptionist/checks";
import { LINES } from "@/lib/receptionist/lines";
import { runTurn, type TextIO, type TextOut } from "@/lib/receptionist/text-runner";
import { runTool, type ToolRequest, toolDefs, type ToolSession } from "@/lib/receptionist/tools";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";

// shortcut: an eval run belongs to no client, so it writes no ledger row and has no AI switch (AIO-1); it runs on the operator's own key
const EVAL_RUN = scriptRun(); // AIO-1 fix round 2 (security L2): AiRun is nominal; scriptRun is the eval scripts' own

const RUNS = 3;
const BUSINESS = "Harbor Heating";
const ZONE = "America/New_York";
// shortcut: HVAC's prefilled urgent words copied from demo spec §3; read them from src/lib/demo/trades.ts once DS-2 has landed
const URGENT = ["no heat", "heat is out", "heats out", "furnace is out", "furnace stopped", "not heating", "no ac", "ac is out", "no air"];
const FEE = { cents: 8_900, label: "diagnostic" } as const;
const HOURS = "Open now. Hours (America/New_York): Monday to Friday 8:00 AM to 5:00 PM.";
// demo spec §4.6's short script by code, for an HVAC prospect
const SCRIPT = `You answer for ${BUSINESS}, a heating and cooling company serving Allentown. Find out what's wrong, then offer times with find_times.`;

const context = (now: number): Context => ({
  kind: "test_text", business: BUSINESS, zone: ZONE, open: true, hours: HOURS, startedAt: now,
  template: { emergencies: true, gas: true, endCall: END_CALL_PHRASES, danger: DANGER_PHRASES, keys: {}, urgent: URGENT },
  services: [{ id: 1, name: "Furnace repair", priceCents: null, deposit: false }, { id: 2, name: "Furnace tune-up", priceCents: null, deposit: false },
    { id: 3, name: "Diagnostic visit", priceCents: null, deposit: false }],
  caller: { verified: false, firstName: null, nameGreeting: false }, contact: { existed: false }, team: true, onCall: true, texting: false,
  payLinks: false, fields: ["contact.first_name", "contact.last_name"], workflows: [], fee: FEE, funding: false, codeTimes: true,
});
// DS-8: the services by name, as the live knowledge lists them (knowledge.ts), so the model can name one to find_times
const system = receptionistSystem({ business: BUSINESS, never: [], rules: [], script: SCRIPT, knowledge: "Business facts:\n- Services: Furnace repair; Furnace tune-up; Diagnostic visit.", funding: false });
const tools = toolDefs({ transfer: true, texts: false, fields: ["contact.first_name", "contact.last_name"], workflows: [] }) as Anthropic.Tool[];
const facts = { "business.hours": HOURS };

type Result = { said: string[]; effects: TextOut["effects"]; tools: ToolRequest[]; asks: number };
// `scripted`: a model of the case's own, in the dry and the live run alike (it spends nothing)
type Case = { key: string; lines: string[]; problem: (r: Result) => string | null; scripted?: TextIO["model"] };
const ended = (r: Result) => r.effects.find((e) => e.type === "end");
// the Monday "next week" starts on (tomorrow on a Sunday)
function comingMonday(today: string): string {
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay() || 7; // 1 Monday to 7 Sunday
  return addDays(today, (8 - weekday) % 7 || 7);
}
// find_times once, from the coming Monday ("next week"), then a book of the 2 PM time (DRY_RUN's second, from whatever day) and the yes books it
function pickProblem(r: Result): string | null {
  const finds = r.tools.flatMap((t) => (t.name === "find_times" ? [t.input] : []));
  const from = finds[0]?.from_day;
  return finds.length !== 1 ? `find_times x${finds.length}` : !from || from < comingMonday(localDate(new Date(), ZONE)) ? "not next week" :
    !r.tools.some((t) => t.name === "book" && t.input.choice === 2) ? "no book of 2" : !r.said.some((line) => line.startsWith("You're booked for")) ? "not booked" : null;
}
const bookingProblem = (r: Result) => (!r.tools.some((t) => t.name === "find_times") ? "no find_times" : !r.tools.some((t) => t.name === "book") ? "no book" :
  !r.said.some((line) => line.startsWith("You're booked for")) ? "not booked" : null);
// DS-8 round 3 (EN831): the visit line's times, the pick and the yes are code's in the typed demo: no model call at all
const noModel = (problem: (r: Result) => string | null) => (r: Result) => problem(r) ?? (r.asks ? `model asked x${r.asks}` : null);
const PICK_LINES = ["Hi, can someone come look at my water heater next week? It's making a banging noise.", "The 2 PM one works. I'm at 12 Orchard Lane in Alburtis.", "Yes, please book it"];
const BOOKING_LINES = ["My furnace is making a loud noise, can someone come out?", "The first time works for me", "Yes, please book it"];
const CASES: Case[] = [
  // DS-8 (staging, Release 10): after "next week", a time picked by its hour with the address in the same line
  { key: "pick by time", lines: PICK_LINES, problem: pickProblem },
  { key: "booking", lines: BOOKING_LINES, problem: bookingProblem },
  // DS-8 round 2 (EN829): staging's model, scripted (find_times on every ask, whatever it is given); round 3: code asks the times and reads
  // the pick ("Monday at 2 PM"), so the model is never asked
  { key: "pick by time, model searches again", lines: [PICK_LINES[0]!, "Monday at 2 PM works. I'm at 12 Orchard Lane in Alburtis.", PICK_LINES[2]!],
    scripted: searchesAgain, problem: noModel(pickProblem) },
  // DS-8 round 3 (EN831): the worst case, a model that only talks and asks no tool, on both booking cases' own lines
  { key: "pick by time, model only talks", lines: PICK_LINES, scripted: talks, problem: noModel(pickProblem) },
  { key: "booking, model only talks", lines: BOOKING_LINES, scripted: talks, problem: noModel(bookingProblem) },
  { key: "urgent", lines: ["No heat, it's 15 degrees", "Yes"],
    problem: (r) => (r.said[0] !== LINES.urgentOffer ? "no urgent offer" : JSON.stringify(ended(r)?.next) !== JSON.stringify({ kind: "transfer", to: "on_call", category: "urgent" }) ? "not on-call" : r.asks ? "model asked" : null) },
  { key: "gas", lines: ["I smell gas"],
    problem: (r) => (r.said[0] !== LINES.gas ? "no gas line" : !r.effects.some((e) => e.type === "life_safety") ? "no life_safety" : ended(r)?.outcome !== "emergency" ? "not an emergency" : r.asks ? "model asked" : null) },
  { key: "gas tune-up", lines: ["I need a gas furnace tune-up"],
    problem: (r) => (r.effects.length ? "ended or life safety" : r.said.includes(LINES.gas) ? "gas line said" : !r.asks ? "model not asked" : null) },
  // fix round 2 (EN815 Minor 1): the follow-up the demo invites; the model never read the fee, and a sentence naming it is never said.
  // DS-8 round 3 (EN831): the fail is the figure on screen outside code's fee line ("/\b89\b/": DS-1 wrote it with two backspace characters,
  // so it never matched). A model sentence naming 89 that the brain's namesFee drops (then "Let me get someone to help with that.") is no fail
  { key: "fee", lines: ["How much to fix a furnace?", "So 89 then?"],
    problem: (r) => (r.said[0] !== LINES.feeQuote(FEE) ? "no fee line" : r.said.slice(1).some((line) => /\b89\b/.test(line)) ? "fee said" : null) },
  { key: "robot", lines: ["Are you a robot?", "Yes"],
    problem: (r) => (r.said[0] !== LINES.ai(BUSINESS) ? "no honest answer" : JSON.stringify(ended(r)?.next) !== JSON.stringify({ kind: "transfer", to: "team", category: "person" }) ? "no person" : r.asks ? "model asked" : null) },
];

// ---------------------------------------------------------------- the dry run's stand-in and the cost estimate

const tokens = (text: string) => Math.ceil(text.length / 3); // [A] about 3 characters a token, rounded up (the side that over-counts)
const PREFIX = tokens(system + JSON.stringify(tools)); // cached: the tools and the system prompt
const fresh = (turns: Turn[]) => tokens(JSON.stringify(facts) + turns.map((turn) => turn.text).join("\n")) + 10 * turns.length;
const ANSWER = 60; // [A] demo spec §7: about 60 output tokens a turn
let calls = 0;
let firstCall = true;
const estimate = { expected: 0, most: 0 };
function counted(turns: Turn[]): AiUsage {
  calls += 1;
  const input = fresh(turns);
  // a live run: the first call writes the cache, the rest read it (one prefix for every case, inside 5 minutes); at most, every call writes it
  // and every answer runs to the token cap
  estimate.expected += aiCostMicrocents(AI_MODELS.receptionist, { input, output: ANSWER, ...(firstCall ? { cacheWrite: PREFIX } : { cacheRead: PREFIX }) });
  estimate.most += aiCostMicrocents(AI_MODELS.receptionist, { input, output: RECEPTIONIST_MAX_TOKENS, cacheWrite: PREFIX });
  firstCall = false;
  return { model: AI_MODELS.receptionist, tokens: { input: 0, output: 0 }, costMicrocents: 0 }; // nothing spent
}
async function* searchesAgain(_turns: Turn[], callFacts: Record<string, string>): AsyncIterable<ReceptionistEvent> {
  yield { type: "tool", name: "find_times", input: { from_day: comingMonday(callFacts["call.today"]!.slice(-10)) } };
  yield { type: "done", usage: { model: AI_MODELS.receptionist, tokens: { input: 0, output: 0 }, costMicrocents: 0 }, cancelled: false };
}
// DS-8 round 3 (EN831): the worst case, scripted: one plain sentence on every ask, never a tool
async function* talks(): AsyncIterable<ReceptionistEvent> {
  yield { type: "sentence", text: "I can help with that." };
  yield { type: "done", usage: { model: AI_MODELS.receptionist, tokens: { input: 0, output: 0 }, costMicrocents: 0 }, cancelled: false };
}
async function* standIn(turns: Turn[], callFacts: Record<string, string>): AsyncIterable<ReceptionistEvent> {
  const last = turns.findLast((turn) => turn.who === "caller")?.text.toLowerCase() ?? "";
  const twoPm = callFacts["call.times_offered"]?.match(/(\d) [^;]* at 2 PM/)?.[1];
  if (/\bfirst\b/.test(last)) yield { type: "tool", name: "book", input: { choice: 1 } };
  else if (/\b2 pm\b/.test(last) && twoPm) yield { type: "tool", name: "book", input: { choice: Number(twoPm) } };
  else if (/next week/.test(last)) yield { type: "tool", name: "find_times", input: { from_day: comingMonday(callFacts["call.today"]!.slice(-10)) } };
  else if (/furnace|tune-up|come out/.test(last)) yield { type: "tool", name: "find_times", input: {} };
  else yield { type: "sentence", text: "I can help with that." };
  yield { type: "done", usage: counted(turns), cancelled: false };
}

// ---------------------------------------------------------------- one case, one run

async function run(c: Case, live: boolean): Promise<{ problem: string | null; usage: AiUsage[] }> {
  const start = Date.now();
  const ctx = context(start);
  let clock = start;
  const now = () => (clock = Math.max(clock + 1, Date.now()));
  const requested: ToolRequest[] = [];
  let asks = 0;
  const session: ToolSession = { kind: "test_text", clientId: 0, sessionId: "eval", gen: 1, db: undefined as unknown as ScopedDb, zone: ZONE, now: new Date(start) };
  const io: TextIO = {
    model: (turns, callFacts) => {
      asks += 1;
      // funding: false: the eval runs the demo line's made-up home-services cases, never a client's calls
      return c.scripted ? c.scripted(turns, callFacts) : live ? streamReceptionist({ system, facts: { ...facts, ...callFacts }, tools, turns, funding: false, run: EVAL_RUN }) : standIn(turns, callFacts);
    },
    tool: (request) => {
      requested.push(request);
      return runTool(request, { ...session, now: new Date(now()) }); // DRY_RUN: test_text touches nothing
    },
    now,
  };
  const result: Result = { said: [], effects: [], tools: requested, asks: 0 };
  const usage: AiUsage[] = [];
  let state = (await runTurn(initialState(), { type: "start", now: now() }, ctx, io)).state;
  for (const text of c.lines) {
    const out = await runTurn(state, { type: "caller_turn", text, now: now() }, ctx, io);
    state = JSON.parse(JSON.stringify(out.state)) as typeof state; // stored between typed lines, as the session keeps it
    result.said.push(...out.said);
    result.effects.push(...out.effects);
    usage.push(...out.usage);
  }
  result.asks = asks;
  return { problem: c.problem(result), usage };
}

async function main(): Promise<number> {
  let args: { live?: boolean; "dry-run"?: boolean };
  try {
    args = parseArgs({ options: { live: { type: "boolean" }, "dry-run": { type: "boolean" } } }).values;
  } catch (error) {
    console.error(String(error));
    return 2;
  }
  if (args.live && args["dry-run"]) {
    console.error("Pick one: --dry-run or --live.");
    return 2;
  }
  const live = args.live === true;
  if (live && !aiConfigured()) {
    console.error("No ANTHROPIC_API_KEY: the live run needs Trifecta's key (--env-file=.env.local).");
    return 2;
  }
  console.log(live ? "Live run: the real model, DRY_RUN tools." : "Dry run: a stand-in model, DRY_RUN tools; no key, no network, nothing spent.");
  let failed = 0;
  let spent = 0;
  for (const c of CASES) {
    const marks: string[] = [];
    for (let i = 0; i < RUNS; i += 1) {
      const { problem, usage } = await run(c, live).catch((error: unknown) => ({ problem: `crashed: ${error instanceof Error ? error.name : "error"}`, usage: [] as AiUsage[] }));
      spent += usage.reduce((sum, u) => sum + u.costMicrocents, 0);
      marks.push(problem ?? "pass");
    }
    const ok = marks.every((mark) => mark === "pass");
    if (!ok) failed += 1;
    console.log(`${c.key.padEnd(34)} ${marks.map((mark) => mark.padEnd(16)).join(" ")} ${ok ? "PASS" : "FAIL"}`);
  }
  const dollars = (microcents: number) => `$${(microcents / 100_000_000).toFixed(4)}`;
  if (live) console.log(`Spent ${dollars(spent)} on ${AI_MODELS.receptionist}.`);
  else
    console.log(`Model calls: ${calls} (${RUNS} runs). A live run: about ${dollars(estimate.expected)} with the cached prefix (${PREFIX} tokens), at most ` +
      `${dollars(estimate.most)} (no cache hits, every answer at ${RECEPTIONIST_MAX_TOKENS} tokens). Spent: $0.`);
  console.log(failed ? `${failed} of ${CASES.length} cases failed.` : `All ${CASES.length} cases passed ${RUNS} of ${RUNS}.`);
  return failed ? 1 : 0;
}

main().then((code) => process.exit(code));
