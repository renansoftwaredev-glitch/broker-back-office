// Task RXa-2 (spec rx-receptionist-spec.md §6 steps 5-8, §7.3, §7.5, §7.6, §8, §9.2, §9.4, §10): the receptionist's turn function. Pure:
// state + event -> new state and commands. The driver (the socket, RXa-3b; the text test runner, RXc-3) plays the `say` commands, streams
// the model for `ask` (step.ts streamReceptionist, after aiBlocked, counting ai_usage_add), runs `tool` requests (tools.ts runTool, chosen
// from the session's kind), writes `end` as the session's next, and feeds back what happened as events.
// - Code first, never the model: card numbers, life-safety phrases, keys, "are you a person?", a request for a person, money (§7.5 rule 8).
// - The model answers in at most two sentences and 300 characters, or asks for one tool; each sentence passes sentenceProblem before it is
//   said, else nothing of it is spoken and a message is taken (§8.3). Days, times and the read-back are read by code (§8.4).
// - Only what was played is kept (barge-in, §7.5 rule 2); a caller's turns are kept masked (§8.7). Turns are written after speaking (the
//   driver), never on the latency path.
// - Task RXc-2 (§8.6): a turn the model gave no answer to is a knowledge gap as well as a handover: the caller's last turn (masked) goes to
//   note_gap, once per question a call, uncounted and unspoken (the handover speaks; a gap that cannot be written changes nothing).
// - Task DS-1 (demo spec §4.2, EN808; voice gets the same): urgent words get code's on-call offer, and a code-read yes puts the caller
//   through; after "are you a person?" or "is this AI?" a yes hands over to a person; a price question says the fee line only when
//   Context.fee is set (only the demo driver sets it), else the price line. The text runner (text-runner.ts) drives this same function.
import { addressProblem, addressTurn, addressWords, askedAddress, asksForPersonVoice, asksForVisit, bookingYes, bookYesWord, correctsAddress, endsOnPhoneOrZip, identityQuestion, lifeSafety, lineAddress, maskTurn, moneyQuestion, namesFee, namesPlace, notMe, numberBeyond, numbersOnly, pickedSlot, plainNo, plainYes, realYes, saidYes, sameAddress, saysAny, sameUnit, sensitiveSaid, sentenceProblem, unitOnly, visitDay, wordProblem, yesTo } from "./checks";
import { localDate } from "@/lib/time";
import { type Fee, LINES, spokenTime, withoutFee } from "./lines";
import { cardScan, maskVoice } from "./numbers";
import type { ReceptionistOutcome } from "./outcomes";
import {
  ADDRESS_FIELD,
  bookRefusal,
  type Category,
  depositService,
  feeService,
  fieldRefusal,
  LIMITS,
  modelValueProblem,
  resolveService,
  type Service,
  serviceName,
  type SessionKind,
  type Slot,
  textRefusal,
  visitService,
  toolCall,
  type ToolName,
  type ToolRequest,
  type ToolResult,
  transferRefusal,
  workflowRefusal,
} from "./tools";

export const SILENCE_MS = 8_000; // §7.5 rule 5 [A]
export const MOMENT_MS = 3_000; // §7.6: no model token within 3 s: "One moment."
export const GIVE_UP_MS = 7_000; // and up to 4 s more
export const WRAP_MS = 11 * 60_000; // §7.5 rule 6, from the session's started_at, across reconnects
export const LIMIT_MS = 12 * 60_000;
export const KEY1_AGAIN_MS = 6_000; // §9.2 [A]: the second key 1 on HVAC and plumbing, from when the press-again prompt has played (C2)
export const KEYPAD_IDLE_MS = 10_000; // [A] (R1): a keypad number with nothing from the caller this long, after our last line, is let go
export const ADDRESS_IDLE_MS = 30_000; // [A] (EN559 R2): the caller's silence while the address question is open (looking up a lease)
export const TYPED_GAP_MS = 2_000; // [A] (R1-r): after a let-go, a 0 to 3 this soon after another digit is still a typed number
export const MAX_SENTENCES = 2; // §7.5 rule 4
export const MAX_CHARS = 300;

export type KeyTarget = { to: "team" } | { to: "message" } | { to: "person"; userId: string };
export type Template = {
  emergencies: boolean; // key 1 and the on-call team (§9.2)
  gas: boolean; // HVAC and plumbing: end-call phrases and the two-press key 1 (C4)
  endCall: readonly string[];
  danger: readonly string[];
  keys: Partial<Record<"2" | "3", KeyTarget>>;
  urgent: readonly string[]; // DS-1: urgent-service phrases ("no heat", "burst pipe"), matched as phrases; voice passes [] until RXd-1
};
/** §12 [A]: what a template key says about emergencies (key 1, the notice's "press 1"), the gas script (HVAC, plumbing) and the law-firm
 *  line, for the voice route's notice and key window (RXa-3a).
 *  ponytail: a fixed list by key until RXd-1 ships each pack's extensions.receptionist (and the generic template's owner switch). */
export function templateFlags(key: string | null): { emergencies: boolean; gas: boolean; lawFirm: boolean } {
  const gas = key === "hvac" || key === "plumbing";
  return { emergencies: gas || key === "roofing", gas, lawFirm: key === "law-firm" };
}
export type Context = {
  kind: SessionKind;
  business: string;
  zone: string;
  open: boolean; // hoursState now (the driver passes it fresh with each event)
  hours: string; // hoursInput's words: the times the business's own hours hold (replyProblem)
  startedAt: number; // the session's started_at (ms), across reconnects
  template: Template;
  services: readonly Service[]; // active services
  // exactly TN-Validation-Passed-A and the contact's own number (tools.ts verifiedFor, NI2); the first name only for a verified caller
  caller: { verified: boolean; firstName: string | null; nameGreeting: boolean };
  // the session's contact: null with no caller ID (RXb-1's book makes or matches one from the keypad number); existed: before the call
  // (calls.contact_new false), the contact caller ID could lie about (I3)
  contact: { existed: boolean } | null;
  team: boolean; // someone to transfer to in open hours
  onCall: boolean; // on-call people set
  texting: boolean; // §10.8: verified caller, the contact's phone is the call's From, the number's text_optin_listed
  payLinks: boolean;
  fields: readonly string[]; // allowed_fields, "contact.<key>"
  workflows: readonly number[]; // allowed_workflows
  fee: Fee | null; // DS-1 (EN808): set only by the demo driver (risk 5); every other driver passes null (EN514 Q2: no price is spoken)
  funding: boolean; // C600 fix 2b: the client is on funding (a bare figure such as "50k" is an amount there too; the word checks read it)
  // DS-8 round 3 (EN831): code asks find_times itself for a visit line (the typed demo); voice leaves it to the model until it is checked
  codeTimes?: boolean;
};

export type Turn = { who: "caller" | "receptionist"; text: string };
export type Next = { kind: "hang_up" } | { kind: "voicemail" } | { kind: "transfer"; to: "team" | "on_call" | "person"; userId?: string; category: Category };
export type Command =
  | { type: "say"; text: string; interruptible: boolean }
  | { type: "stop" } // clear what is playing (barge-in)
  // stream the model's answer to these turns, tagged with this ask's number; `facts` go into the model's facts beside the driver's own
  | { type: "ask"; ask: number; turns: Turn[]; facts: Record<string, string> }
  | { type: "cancel" } // cancel the model's answer in flight
  | { type: "tool"; request: ToolRequest }
  | { type: "card" } // a card number was read: stop and hide the recording, delete it, tell the owner (§8.7)
  | { type: "life_safety" } // set the session's life_safety flag
  | { type: "end"; next: Next; outcome: ReceptionistOutcome }; // after the lines said before it have played
export type Event =
  | { type: "start"; now: number }
  | { type: "reconnected"; now: number }
  | { type: "caller_started"; now: number }
  | { type: "caller_turn"; text: string; now: number }
  | { type: "played"; now: number } // the oldest line not yet played has played (its mark)
  | { type: "interrupted"; heard: string; now: number } // the caller cut it: `heard` is the part played
  | { type: "key"; digit: string; now: number }
  | { type: "model_sentence"; ask: number; text: string; now: number }
  | { type: "model_tool"; ask: number; name: string; input: unknown; now: number }
  | { type: "model_done"; ask: number; now: number }
  | { type: "model_failed"; ask: number; now: number }
  | { type: "tool_result"; name: ToolName; result: ToolResult; now: number }
  | { type: "tick"; now: number }
  | { type: "hung_up"; now: number };

// fix round 5 (EN569): a booking's read-back holds the address the booking carries (null: none), which only the caller's yes to it confirms
// fix round 6 (EN571 BL1): `heard`: the read-back played to its end, and no other line was said after it
// DS-1: "on_call", code's urgent offer; "person", the person offered after "are you a person?" or "is this AI?"
type Pending = { name: "book"; choice: number; slot: Slot; address: string | null; heard: boolean } | { name: "text_link"; input: { kind: "booking" | "reschedule" | "pay" }; serviceId: number | null }
  | { name: "on_call" } | { name: "person" };
// `mark`: the press-again prompt of the two-press key 1, whose end opens the second press's window (C2)
// `stored`: the line as the turns keep it, when it holds the caller's own words (a read-back's address, masked as the caller's turns are, §8.7)
// `mark`: "read_back", the booking's read-back, whose end makes the caller's next yes count (fix round 6, EN571 BL1)
type Line = { text: string; interruptible: boolean; mark?: "press_again" | "read_back"; stored?: string };
export type State = {
  phase: "listening" | "thinking" | "ended";
  turns: Turn[];
  unplayed: Line[];
  callerSpeaking: boolean;
  callerTurns: number;
  ask: number; // the newest model call; an answer tagged with another is ignored (one turn at a time, §7.5 rule 7)
  askedAt: number;
  answered: boolean; // this ask gave a sentence or a tool
  sentences: number;
  chars: number;
  momentSaid: boolean;
  quietSince: number | null; // the caller's silence, from when our last line played
  stillThere: boolean;
  cardRun: string; // memory only (NI4)
  dangerSaid: boolean;
  urgentOffered: boolean; // DS-1: code's on-call offer for urgent words, once a call
  othersOffered?: boolean; // DS-10 (C554): the typed demo offered the other times after a no to the read-back, once a chat (none in older stored states)
  lifeSafety: boolean;
  key1Playing: boolean; // key 1 on a gas template: the gas line and the prompt are playing; a press now counts as nothing (C2)
  key1At: number | null; // when the prompt finished playing: the second press's window
  // R1, R1-r: the keypad number ends only on # or KEYPAD_IDLE_MS idle, counted from `since`: our last line played (the keypad prompt, "Are you
  // still there?"), the caller's last turn, a cut-off line, or the last key. Speech never ends it, and its digits never reach a key flow
  collecting: { kind: "phone"; digits: string; since: number | null } | { kind: "address" } | null;
  letGo: boolean; // R1-r: a keypad number was let go on this call
  lastDigitAt: number | null; // R1-r: the last digit key, to read a 0 to 3 right after it as typing, not a menu press
  heldKey1At: number | null; // EN531: after a let-go, a lone key 1 waits TYPED_GAP_MS for more digits before it is the menu's
  // RXb-3 (§8.7, C312): what code took, in memory only (never in the turns, never stored by the driver): the typed number (E.164), whether a
  // bad one was asked for again, the booking choice waiting for it, and the address for the visit (NI5: saved to its field where the rules
  // allow, and carried into the message)
  keypad: string | null;
  keypadRetried: boolean;
  bookAfter: number | null;
  address: string | null;
  addressAskedAgain: boolean; // fix round 1 (EN556 M1): the address for a booking was asked for a second time
  notMe: boolean; // §10.10: the caller said the record caller ID found is not theirs: no name, no writes to it, no texts
  dropped: boolean; // R2: this ask's sentence came while the caller was speaking and was not said
  pending: Pending | null; // a read-back or a text offer waiting for the caller's yes
  waiting: ToolName[]; // tool requests out (a result is taken whenever it comes: a booking made is never lost)
  slots: Slot[];
  booking: Slot | null; // the slot the caller said yes to
  actions: number;
  booked: number;
  messages: number;
  messageQuiet: boolean; // the message was taken after a line that already says the team will follow up (m7): its result says nothing
  texts: number;
  gaps: string[];
  quietGaps: number; // RXc-2: gaps noted after an empty answer, still out: their results say nothing
  wrapped: boolean;
  outcome: ReceptionistOutcome;
};

export const initialState = (): State => ({
  phase: "listening", turns: [], unplayed: [], callerSpeaking: false, callerTurns: 0, ask: 0, askedAt: 0, answered: false, sentences: 0, chars: 0,
  momentSaid: false, quietSince: null, stillThere: false, cardRun: "", dangerSaid: false, urgentOffered: false, lifeSafety: false, key1Playing: false, key1At: null, collecting: null,
  letGo: false, lastDigitAt: null, heldKey1At: null, keypad: null, keypadRetried: false, bookAfter: null, address: null, addressAskedAgain: false, notMe: false, pending: null, dropped: false, waiting: [], slots: [],
  booking: null, actions: 0, booked: 0, messages: 0, messageQuiet: false, texts: 0, gaps: [], quietGaps: 0, wrapped: false, outcome: "answered",
});

/** §8.2, §10.10: the first name the model may be given and the opener says: a verified caller's, where the greeting is on, until the caller
 *  says the record is not theirs. The driver (RXa-3b) builds the model's facts with it. */
export const callerName = (ctx: Context, s: State): string | null => (ctx.caller.verified && ctx.caller.nameGreeting && !s.notMe ? ctx.caller.firstName : null);
// a US number typed on the keypad (NANP: no area code or exchange starts with 0 or 1), in E.164; else null
const keypadPhone = (digits: string) => (/^1?[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? `+1${digits.slice(-10)}` : null);
// a question as once-a-call counts it (case, spaces and punctuation aside)
const gapKey = (question: string) => question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// a later outcome replaces an earlier one only when it says more (an emergency stays an emergency)
const RANK: Record<ReceptionistOutcome, number> = { answered: 0, hung_up: 1, spam: 2, message_taken: 3, booked: 4, transferred: 5, emergency: 6 };

export function step(previous: State, event: Event, ctx: Context): { state: State; commands: Command[] } {
  const s: State = structuredClone(previous);
  const out: Command[] = [];
  const now = event.now;
  if (s.phase === "ended") {
    // I4: a tool's result after the end still counts (a booking made, a message taken, a text sent); nothing more is said. The driver writes
    // the final state's outcome, not the one in the `end` command (RXa-3b, RXa-5).
    const i = event.type === "tool_result" ? s.waiting.indexOf(event.name) : -1;
    if (event.type === "tool_result" && i !== -1) {
      s.waiting.splice(i, 1);
      if (event.result.ok) late(event.name);
    }
    return { state: s, commands: out };
  }

  const outcome = (o: ReceptionistOutcome) => {
    if (RANK[o] > RANK[s.outcome]) s.outcome = o;
  };
  const say = (text: string, interruptible = true, mark?: Line["mark"], stored?: string) => {
    // fix round 6 (EN571 BL1, N1): any line said after a read-back stands between it and the caller's yes, which then confirms nothing
    if (s.pending?.name === "book") s.pending.heard = false;
    out.push({ type: "say", text, interruptible });
    s.unplayed.push({ text, interruptible, ...(mark ? { mark } : {}), ...(stored !== undefined ? { stored } : {}) });
    s.quietSince = null;
  };
  // the model's answer in flight is dropped: the next answer is a new ask
  const quiet = () => {
    if (s.phase === "thinking") out.push({ type: "cancel" });
    s.phase = "listening";
  };
  const end = (next: Next) => {
    quiet();
    s.phase = "ended";
    out.push({ type: "end", next, outcome: s.outcome });
  };
  const request = (r: ToolRequest, counted = true) => {
    if (counted) s.actions += 1;
    s.waiting.push(r.name);
    out.push({ type: "tool", request: r });
  };
  // `quietly`: the line said before it already tells the caller the team will follow up (m7)
  // `value`: what the message carries instead of the address in memory (fix round 5, EN569 B2: a call back's own words)
  const message = (quietly = false, value?: string) => {
    // EN543 n3: a booking that waited for the keypad number never resumes after a message; EN544: the quiet price or deposit follow-up keeps it
    if (!quietly) s.bookAfter = null;
    if (s.messages >= LIMITS.messages) return quietly ? undefined : say(LINES.message);
    s.messages += 1;
    s.messageQuiet = quietly;
    // never refused for the action limit: the caller's way out; NI5: the address code took goes into the task's body (RXa-4)
    const carried = value ?? s.address;
    request({ name: "take_message", input: {}, ...(carried ? { value: carried } : {}) }, false);
  };
  // §10.8, §10.10: a text only to a caller texting is allowed for, never after "that's not me"
  const texting = () => textRefusal({ texting: ctx.texting && !s.notMe, texts: s.texts }) === null;
  // m7 (EN528, NI3): the price and deposit lines offer a text only when one may go to this caller; else the team follows up, as a message
  const followUp = (line: (canText: boolean) => string) => {
    const canText = texting();
    say(line(canText));
    if (!canText) message(true);
  };
  const transfer = (to: "team" | "on_call" | "person", category: Category, userId?: string) => {
    say(to === "on_call" ? LINES.transferOnCall : LINES.transfer);
    outcome(category === "emergency" ? "emergency" : "transferred");
    end({ kind: "transfer", to, category, ...(userId ? { userId } : {}) });
  };
  const facts = { lifeSafety: s.lifeSafety, open: ctx.open, team: ctx.team, onCall: ctx.onCall, emergencies: ctx.template.emergencies };
  // DS-1 (EN808): the demo's fee, only as a whole number of cents above 0
  const fee = ctx.fee !== null && Number.isSafeInteger(ctx.fee.cents) && ctx.fee.cents > 0 ? ctx.fee : null;
  // §8.5: to a person in open hours, else a message. A failed check always takes a message (§8.3).
  const handover = (reason: "person" | "topic" | "unsure" | "checks" | "limit") => {
    quiet();
    if (reason !== "checks" && transferRefusal("team", facts) === null) return transfer("team", reason === "person" ? "person" : "other");
    if (reason === "checks" || reason === "unsure" || reason === "limit") say(LINES.getSomeone);
    message();
  };
  // RXc-2 (§8.6): the caller's last turn (masked in the turns), noted as a knowledge gap once per question a call; not one of the model's
  // actions, and its result says nothing
  // find_times for one of the client's own services (C3), never a deposit one (I6: its booking page); the model's and, in the typed demo,
  // code's own (DS-8 round 3)
  const findTimes = (service: Service | null, fromDay?: string) => {
    if (depositService(ctx.services, service?.id ?? null)) return followUp(LINES.deposit);
    request({ name: "find_times", input: fromDay ? { from_day: fromDay } : {}, serviceId: service?.id ?? null });
  };
  const quietGap = () => {
    const question = s.turns.findLast((turn) => turn.who === "caller")?.text ?? "";
    const key = gapKey(question);
    if (!key || s.gaps.includes(key)) return;
    s.gaps.push(key);
    s.quietGaps += 1;
    request({ name: "note_gap", input: { question } }, false);
  };
  // DS-8 round 3 (EN832 I3): the times code read can still be booked only while no booking is made or in flight: the model is given
  // them, and code picks from them, only then
  const onOffer = () => s.slots.length > 0 && s.booked === 0 && !s.waiting.includes("book");
  const ask = () => {
    s.ask += 1;
    s.phase = "thinking";
    Object.assign(s, { askedAt: now, answered: false, sentences: 0, chars: 0, momentSaid: false, dropped: false });
    // DS-1 fix round 1 (EN813 I2): the model's copy holds no fee amount; s.turns keep the line as said
    const turns = s.turns.map((turn) => (turn.who === "receptionist" ? { ...turn, text: withoutFee(turn.text) } : turn));
    // DS-8: what the spoken turns (no tool history) cannot show the model: today in the business's zone, for find_times' from_day, and the
    // times code last read, by the number book takes, with their service
    const day = new Date(now);
    const today = `${new Intl.DateTimeFormat("en-US", { timeZone: ctx.zone, weekday: "long" }).format(day)} ${localDate(day, ctx.zone)}`;
    const offered = !onOffer() ? "" : s.slots.map((slot, i) => `${i + 1} ${spokenTime(slot.start, ctx.zone, day)} (${visitName(slot.serviceId) ?? "your visit"})`).join("; ");
    out.push({ type: "ask", ask: s.ask, turns, facts: { "call.today": today, ...(offered ? { "call.times_offered": offered } : {}) } });
  };
  // EN547 I2: the owner's service name only when it passes the word checks (no amount, link or vendor is ever spoken or given the model)
  const visitName = (id: number | null) => {
    const name = serviceName(ctx.services, id);
    return name !== null && wordProblem(name, ctx.business, false, ctx.funding) === null ? name : null;
  };
  const services = ctx.services.map((service) => service.name);
  // what set_field's guard reads about the call's contact (§8.4, §10.10)
  const writes = () => ({ fields: ctx.fields, contact: ctx.contact !== null, existed: ctx.contact?.existed ?? false, verified: ctx.caller.verified, notMe: s.notMe });
  // a new keypad number gets its own second try (EN541 m2); the second try's own capture is opened in keypadDone
  const openKeypad = (digits = "", since: number | null = null) => {
    s.keypadRetried = false;
    s.collecting = { kind: "phone", digits, since };
  };

  switch (event.type) {
    case "start":
      say(LINES.opener(callerName(ctx, s)));
      break;

    case "reconnected":
      quiet();
      // m9: the old socket's unplayed lines are gone with it; the new socket's marks are for what is said from here
      s.unplayed = [];
      s.callerSpeaking = false;
      say(LINES.reconnect);
      // C2: the gas line and its prompt again (the caller may not have heard them), so the window opens once the prompt has played; n1: after
      // the prompt played, the prompt again, and its 6 seconds start again when it has played
      if (s.key1Playing || s.key1At !== null) {
        if (s.key1Playing) say(LINES.gas, false);
        say(LINES.gasPressAgain, false, "press_again");
        s.key1Playing = true;
        s.key1At = null;
      }
      break;

    case "caller_started":
      s.callerSpeaking = true;
      s.quietSince = null;
      // §7.5 rule 3: the safety and card lines are never cut by speech
      if (s.unplayed.length > 0 && s.unplayed.every((line) => line.interruptible)) out.push({ type: "stop" });
      break;

    case "interrupted":
      // fix round 5 (EN569): a cut-off read-back keeps the caller's address masked, as their own turn is
      if (event.heard.trim()) s.turns.push({ who: "receptionist", text: s.unplayed[0]?.stored !== undefined ? maskVoice(event.heard.trim()) : event.heard.trim() });
      s.unplayed = [];
      quiet();
      // fix round 6 (EN571 BL1): a read-back cut off (or the fee line before it) never reaches its own `played`, so it stays unheard and
      // the caller's yes reads it back again
      // R1-r: a keypad prompt the caller cut off never plays to its end: its 10 seconds start now
      if (s.collecting?.kind === "phone") s.collecting.since = now;
      break;

    case "played": {
      const line = s.unplayed.shift();
      if (line) s.turns.push({ who: "receptionist", text: line.stored ?? line.text });
      // fix round 6 (EN571 BL1): the read-back played to its end: the caller's next yes confirms it
      // fix round 7 (EN576 N-b): and only with no other line left to play after it
      if (line?.mark === "read_back" && s.pending?.name === "book") s.pending.heard = s.unplayed.length === 0;
      // C2: the press-again prompt has played: the second press's 6 seconds start now
      if (line?.mark === "press_again" && s.key1Playing) {
        s.key1Playing = false;
        s.key1At = now;
      }
      // R1, R1-r: a line has played while the keypad number is open (its prompt, "Are you still there?"): its 10 seconds start again
      if (line && s.collecting?.kind === "phone") s.collecting.since = now;
      if (s.unplayed.length === 0 && !s.callerSpeaking) s.quietSince = now;
      break;
    }

    case "caller_turn": {
      // R1-r: the caller is there: an open keypad number's 10 seconds start again (empty turn or not)
      if (s.collecting?.kind === "phone") s.collecting.since = now;
      // R2: an empty turn (noise) ends the caller's speaking; an answer dropped meanwhile is asked again
      if (!event.text.trim()) {
        s.callerSpeaking = false;
        if (s.dropped) {
          quiet(); // the rest of an answer whose start was dropped is not said either
          ask();
        }
        break;
      }
      s.callerSpeaking = false;
      s.dropped = false; // m-r3: a new turn replaces a dropped answer, whoever answers it
      s.callerTurns += 1;
      s.stillThere = false;
      s.quietSince = null;
      quiet(); // §7.5 rule 7: a new turn while the model is thinking cancels the old turn
      // C1 (§9.4, §7.5 rule 8): life safety first, on every turn, before the address, the card and everything else
      const danger = lifeSafety(event.text, ctx.template);
      const urgent = danger === "end_call" || (danger === "danger" && !s.dangerSaid);
      // NI5: the address turn is the field's, raw, in memory only. C357 item 8 (EN578 N-j): it carries its own run on, and takes the run
      // carried from the caller's last turn only when it is numbers alone, the one form a card's second half takes (fix round 1, EN600 I5: a
      // phone number said before the address never joins its house number), so a card read in parts across it is caught. Fix round 2 (EN605
      // R1-3): it carries none on when it ends on a phone number or a ZIP code, which no card's first part is
      const address = s.collecting?.kind === "address" && !urgent;
      const carried = s.cardRun !== "";
      const scanned = cardScan(address && !numbersOnly(event.text) ? "" : s.cardRun, event.text);
      s.cardRun = address && endsOnPhoneOrZip(event.text) ? "" : scanned.run;
      s.turns.push({ who: "caller", text: maskTurn(event.text) }); // C384 fix round 2b (EN615): a labelled SSN in words masked whole
      if (scanned.card) out.push({ type: "card" }); // the recording is stopped and hidden whatever else this turn holds
      if (danger === "end_call") {
        s.collecting = null; // no address is saved
        s.lifeSafety = true;
        out.push({ type: "life_safety" });
        say(LINES.gas, false);
        say(LINES.gas, false);
        outcome("emergency");
        end({ kind: "hang_up" });
        break;
      }
      if (urgent) {
        // the 911 line once; an address capture stays open for the next turn
        s.dangerSaid = true;
        say(LINES.danger, false);
        if (scanned.card) say(LINES.card(ctx.payLinks), false);
        break;
      }
      // §10.10: "That's not me" drops the name and stops every write to that contact; the turn still goes on to the model.
      // EN543 n2: before the address, so a denial in the address turn is never saved as the address
      if (notMe(event.text, ctx.caller.firstName)) s.notMe = true;
      if (address) {
        // fix round 6 (EN571 S1; §8.7, NI4): a card read out as the address: the card line and its command (the recording stopped and
        // hidden, above); it is never held, spoken back or stored, and the address is asked for again
        const card = scanned.card;
        if (card) say(LINES.card(ctx.payLinks), false);
        // C384 N3 (review N3), fix round 1 (EN613 M4): a card read in two parts counts as one card: its first part (numbers alone, carried
        // on) spent the re-ask, which is given back for the card to spend, so a second card ends a booking in a message (no loop)
        if (card && carried && numbersOnly(event.text)) s.addressAskedAgain = false;
        const read = card ? "unclear" : addressTurn(event.text);
        // fix round 6 (EN571 S2; §10.7, EN514 Q2): code speaks the address back, so it must pass the word checks the service name passes (no
        // amount, link or vendor; fix round 6b, EN574: a long house number is no phone number); one that fails is asked for again. Fix round
        // 6b (EN574 point 2): what is held and spoken is the address alone, without the caller's leading yes, correction or filler words.
        // DS-10 fix round 2 (EN855): nor "I'm at" and the like, and of a line that names a time too, only its address
        const held = askedAddress(event.text);
        const unspeakable = card || (read === "address" && addressProblem(held, ctx.business, ctx.funding) !== null);
        // fix rounds 1 and 2 (EN556 M1, EN559 R1, R2): the caller is looking it up: the address stays open, with one short line
        if (read === "stall") {
          say(LINES.takeYourTime);
          break;
        }
        // fix round 4 (EN568 Nit 3): a call back asked for is a message, with no booking; one that holds an address carries it in the
        // message (never saved to the field, never booked)
        if (read === "call_back" || read === "call_back_address") {
          s.collecting = null;
          // C357 item 7 (EN578 N-i, bar (c)): never with an SSN or card number in it
          message(false, read === "call_back_address" && !sensitiveSaid(event.text) ? event.text.trim() : undefined);
          break;
        }
        // C345: a booking at the caller's address waited for it, and the turn is no address: a no is a message (staff call back); anything
        // else is asked for once more, then a message. No booking either way
        if (s.bookAfter !== null && (read !== "address" || unspeakable)) {
          if ((read === "unclear" || unspeakable) && !s.addressAskedAgain) {
            s.addressAskedAgain = true;
            say(LINES.address);
            break;
          }
          s.collecting = null;
          message();
          break;
        }
        if (unspeakable && !s.addressAskedAgain) {
          s.addressAskedAgain = true;
          say(LINES.address);
          break;
        }
        s.collecting = null;
        // fix round 4 (EN568 Minor 2): the model's own question, with no booking waiting, keeps only an address; anything else closes the
        // question with nothing saved, and the model answers the turn
        if (read !== "address" || unspeakable) {
          ask();
          break;
        }
        // RXb-3 (NI5): the address is kept for the message and the booking's read-back; the caller hears "Thanks." Fix round 5 (EN569): the
        // contact's field is written only after the caller's yes to a read-back that holds it (in the booking's yes below)
        s.address = held;
        say(LINES.thanks);
        // C345: the booking that waited for it goes on to its read-back
        const choice = s.bookAfter;
        s.bookAfter = null;
        if (choice !== null) bookChoice(choice);
        break;
      }
      if (scanned.card) {
        say(LINES.card(ctx.payLinks), false);
        // C357 item 8 (EN578 N-j): the run began in the caller's last turn, which may be the address held ("12 Main Street 4242 4242"): it
        // is let go, never read back again or stored, and a booking that read it back asks for it again. ponytail: any held address is let
        // go, so one the run never touched is rarely asked for again (the safe side)
        if (carried && s.address !== null) {
          s.address = null;
          if (s.pending?.name === "book" && s.pending.address !== null) {
            s.bookAfter = s.pending.choice;
            s.pending = null;
            s.collecting = { kind: "address" };
            s.addressAskedAgain = false;
            say(LINES.address);
          }
        }
        break;
      }
      const pending = s.pending;
      s.pending = null;
      // C384 item 1 (review M5): a yes asking for a change (another day or time, move, reschedule) is no yes, so the model answers it; N1:
      // the read-back's own day and time are set aside before the address in the yes is read
      const yes = pending?.name === "book" ? yesTo(event.text, pending.slot.start, ctx.zone, pending.address) : { change: false, rest: event.text };
      // DS-1: a yes to the urgent offer (the on-call refusal read again: a message), or to the person offered. Fix round 1 (EN813 I1): only
      // a plain yes; anything else goes on as any turn does ("Ok cool, can you book me for tomorrow?"). Fix round 2 (EN815 R1, R2): the
      // urgent offer also takes a yes that asks for a person (on-call is who can be reached, open or closed); the person offered needs a real
      // yes word, as "Okay" there means "noted"
      const taken = pending?.name === "on_call" ? plainYes(event.text) || (saidYes(event.text) && asksForPersonVoice(event.text))
        : plainYes(event.text) && realYes(event.text);
      if ((pending?.name === "on_call" || pending?.name === "person") && taken) {
        if (pending.name === "person") handover("person");
        else if (transferRefusal("on_call", facts) === null) transfer("on_call", "urgent");
        else message();
        break;
      }
      // round 4 (EN835 I1): a read-back takes perfect, great, alright and awesome as yes words too; a text link keeps saidYes
      if (pending && pending.name !== "on_call" && pending.name !== "person" && (pending.name === "book" ? bookYesWord(event.text) : saidYes(event.text)) && !yes.change) {
        if (pending.name === "text_link") {
          request({ name: "text_link", input: pending.input, serviceId: pending.serviceId, value: maskTurn(event.text) });
          break;
        }
        // the booking's yes; `break booking` leaves a line that is no plain yes to go on as any turn does (EN832 C1)
        booking: {
          // fix round 6 (EN571 BL1, N1): only a yes right after a read-back heard to its end books; else the booking is read back again
          if (!pending.heard) {
            bookChoice(pending.choice);
            break;
          }
          // fix round 6 (EN571 BL2): a yes to a read-back that held the address counts only with no new address and no correction in it: a new
          // address is read back again, a correction with none asks for it; the old address is never booked or written. C357 item 4 (N-c): a
          // yes that repeats the address read back is a plain yes. Fix round 1 (EN600 I3): a number the address does not hold, a time aside, is a
          // correction ("Yes, 14", a card's second half): the address is asked for again
          const read = addressTurn(yes.rest);
          const held = addressWords(yes.rest);
          // C384 R1-4: a yes naming the unit the address read back already holds repeats it; fix round 1 (EN613 C1): only the unit alone, and
          // never with a correction word ("Yes, but it's apartment 4 at 14 Oak Drive")
          const corrects = correctsAddress(yes.rest);
          const repeated = pending.address !== null && (sameAddress(held, pending.address) || (!corrects && sameUnit(held, pending.address)));
          if (pending.address !== null && !repeated && (corrects || read === "address" || numberBeyond(yes.rest, pending.address))) {
            s.address = null;
            // C357 item 5 (N-e): a unit said with the yes ("Yes, but the apartment is 4B") joins the address, and the joined one is read back
            // (the unit the address holds is never said twice); fix round 1 (EN613 M1): only words that name a place are read back as one
            const next = read === "address" && unitOnly(held) ? (sameUnit(held, pending.address) ? pending.address : `${pending.address}, ${held}`) : held;
            if (read === "address" && namesPlace(next) && addressProblem(next, ctx.business, ctx.funding) === null) {
              s.address = next;
              bookChoice(pending.choice);
            } else {
              s.bookAfter = pending.choice;
              s.collecting = { kind: "address" };
              s.addressAskedAgain = false;
              say(LINES.address);
            }
            break;
          }
          // DS-8 round 3 (EN832 C1): only a plain yes books; any other line goes on as any turn does
          if (!bookingYes(event.text, yes.rest, pending.address)) break booking;
          s.booking = pending.slot;
          // C312: a call with no contact books with the number the caller typed (RXb-1 makes or matches the contact from it); C334: the
          // address the caller gave goes into the visit's notes, as take_message carries it into the message (NI5), at the business's own
          // place too (EN571 M1: never read back there, so never written to the field)
          const notes = pending.address ?? s.address;
          request({ name: "book", input: { choice: pending.choice }, slot: pending.slot, ...(ctx.contact === null && s.keypad ? { value: s.keypad } : {}),
            ...(notes ? { address: notes } : {}) });
          // fix round 5 (EN569): the address the caller just confirmed is written to the contact's field where set_field's rules allow (code's
          // own request: the database fills a blank field, notes a filled one for staff); never before this yes
          if (pending.address && fieldRefusal(ADDRESS_FIELD, { ...writes(), byCode: true }) === null)
            request({ name: "set_field", input: { key: ADDRESS_FIELD, value: pending.address } });
          break;
        }
      }
      // fix round 5 (EN569): no yes to a read-back that held the address: it is not confirmed, so it is let go (nothing was written) and the
      // next booking asks for it again. DS-8 round 4 (EN835 I1): a line with a yes word and no no word that is no plain yes ("Ok, what else
      // do you have?") keeps it: the next read-back says it again and still needs a plain yes, and nothing is written before that. DS-10 fix
      // round 1 (EN852 R1): so does the typed demo's offer of the other times below, with the same rules. Fix round 2 (re-review m1): once
      // that offer is made, a no to a read-back that held none lets the kept address go too (the offer turn itself sets it back)
      if (pending?.name === "book" && (pending.address !== null || s.othersOffered) && !bookYesWord(event.text)) s.address = null;
      // DS-10 (C554): the typed demo's first plain no to a read-back offers the other times code read, once; a second no goes on as any turn
      // does (the model ends the chat politely), and voice keeps its own path. Fix round 1 (review M3): never a denial ("That's not me")
      const others = pending?.name === "book" ? s.slots.filter((_, i) => i + 1 !== pending.choice) : [];
      if (ctx.codeTimes && pending?.name === "book" && !s.othersOffered && onOffer() && others.length > 0 && plainNo(event.text) && !notMe(event.text, ctx.caller.firstName)) {
        s.othersOffered = true;
        s.slots = others; // review I1: "the second one" counts from the times the caller heard
        s.address = pending.address; // EN852 R1: the address given is kept for them, read back again and saved only on a plain yes
        say(LINES.otherTimes(others.map((slot) => spokenTime(slot.start, ctx.zone, new Date(now)))));
        break;
      }
      // DS-1 (§9.4 kind 2): urgent words, after life safety: the on-call offer at once, once a call, where on-call people can be reached;
      // anything but a yes to it goes on as any turn does. Fix round 1 (EN813 Minor 2): an identity question in the same turn is answered
      // first (EN514 Q4), and the urgent offer's yes is the one waited for
      const who = identityQuestion(event.text);
      if (who) say(who === "ai" ? LINES.ai(ctx.business) : LINES.person(ctx.business));
      if (!s.urgentOffered && saysAny(event.text, ctx.template.urgent) && transferRefusal("on_call", facts) === null) {
        s.urgentOffered = true;
        say(LINES.urgentOffer);
        s.pending = { name: "on_call" };
        break;
      }
      if (who) {
        s.pending = { name: "person" }; // DS-1: both lines offer a person
        break;
      }
      if (asksForPersonVoice(event.text)) {
        handover("person");
        break;
      }
      const money = moneyQuestion(event.text, services, ctx.business); // fix round 2 (Ruling EN588 R1): the business's own name is no money term
      // DS-8 round 2 (EN829): a line naming exactly one time on offer picks it by code, whatever the model would ask (find_times again, on
      // staging); its read-back and the caller's yes book it. Never once a booking is made or in flight (the model answers a second one)
      // round 3 (EN832 M1): never on a line naming danger or urgent words
      const picking = onOffer() && danger === null && !saysAny(event.text, ctx.template.urgent);
      const bookable = ctx.services.filter((service) => !service.deposit).map((service) => service.name);
      const pick = picking ? pickedSlot(event.text, s.slots.map((slot) => slot.start), ctx.zone, bookable, new Date(now), ctx.codeTimes === true) : null;
      // DS-1 (EN808): the fee line only with a fee set, never the model's
      if (money === "price" && fee) say(LINES.feeQuote(fee));
      else if (money === "price") followUp(LINES.price);
      else if (money === "topic") handover("topic");
      else if (pick !== null) {
        // round 3 (EN832 M2): the read-back's own time said again ("Monday at 9 works", no yes word) keeps the address it read back
        if (pending?.name === "book" && pending.choice === pick && pending.address !== null) s.address = pending.address;
        // the address said with it is held as an asked one is (the same checks, masking and read-back), else bookChoice asks for it. DS-10
        // fix round 1 (EN852 R1): it replaces one kept from before (the offer after a no), on voice too. Fix round 2 (re-review m1): whatever
        // the visit's place, so a visit at the business's place carries the latest address the caller gave in its notes, never an older one
        const held = lineAddress(event.text, ctx.funding);
        if (held !== null && addressProblem(held, ctx.business, ctx.funding) === null) s.address = held;
        bookChoice(pick);
      } else if (ctx.codeTimes && s.slots.length === 0 && !s.waiting.includes("find_times") && danger === null && asksForVisit(event.text)) {
        // DS-8 round 3 (EN831): the typed demo's visit line gets its times from code, whatever the model would ask (Haiku 5.5 asked none, or
        // others, on the live eval): from the day the line asks for, for the service it names, else the first that books
        findTimes(visitService(ctx.services, event.text), visitDay(event.text, localDate(new Date(now), ctx.zone)) ?? undefined);
      } else ask();
      break;
    }

    case "key":
      keyPressed(event.digit);
      break;

    case "model_sentence": {
      if (event.ask !== s.ask || s.phase !== "thinking") break;
      s.answered = true;
      const text = event.text.trim();
      // m3: never said over the caller; their turn replaces this answer, or an empty turn asks again (R2)
      if (!text) break;
      if (s.callerSpeaking) {
        s.dropped = true;
        break;
      }
      if (s.sentences >= MAX_SENTENCES || s.chars + text.length > MAX_CHARS) {
        // past the limit: the rest is dropped; a first sentence that is already too long fails like any other check
        if (s.sentences === 0) handover("checks");
        else quiet();
        break;
      }
      const thread = [...s.turns, ...s.unplayed].map((turn) => turn.text).join("\n");
      // DS-1 fix round 2 (EN815 Minor 1): while the demo's fee is set, a sentence naming its figure fails as a check does
      if (sentenceProblem(text, { business: ctx.business, thread, hours: ctx.hours, services, funding: ctx.funding }) !== null || (fee !== null && namesFee(text, fee.cents))) {
        handover("checks");
        break;
      }
      s.sentences += 1;
      s.chars += text.length;
      say(text);
      break;
    }

    case "model_tool":
      if (event.ask !== s.ask || s.phase !== "thinking") break;
      s.answered = true;
      s.phase = "listening"; // at most one tool a turn: the rest of this answer is ignored
      modelTool(event.name, event.input);
      break;

    case "model_done":
      if (event.ask !== s.ask || s.phase !== "thinking") break;
      s.phase = "listening";
      if (!s.answered) {
        quietGap(); // RXc-2: before the handover, so a transfer's end comes after it
        handover("unsure");
      }
      break;

    case "model_failed":
      if (event.ask !== s.ask || s.phase !== "thinking") break;
      s.phase = "listening";
      say(LINES.trouble);
      end({ kind: "voicemail" });
      break;

    case "tool_result": {
      const i = s.waiting.indexOf(event.name);
      if (i === -1) break;
      s.waiting.splice(i, 1);
      toolDone(event.name, event.result);
      break;
    }

    case "tick":
      if (now - ctx.startedAt >= LIMIT_MS) {
        say(LINES.goodbye(ctx.business));
        end({ kind: "hang_up" });
        break;
      }
      if (now - ctx.startedAt >= WRAP_MS && !s.wrapped) {
        s.wrapped = true;
        say(LINES.wrapUp);
      }
      // R1: no key for 10 seconds since the keypad prompt played or the last key: the keypad number is let go, so the keys work again
      if (s.collecting?.kind === "phone" && s.collecting.since !== null && now - s.collecting.since > KEYPAD_IDLE_MS) {
        s.collecting = null;
        s.letGo = true;
        s.bookAfter = null; // EN541 m2: a booking that waited for this number never resumes unasked
      }
      // EN531: a key 1 held after a let-go with no digit after it within 2 seconds: the menu's key 1 after all
      if (s.heldKey1At !== null && now - s.heldKey1At > TYPED_GAP_MS) {
        s.heldKey1At = null;
        menuKey1();
        if ((s.phase as State["phase"]) === "ended") break; // menuKey1 may have ended the call
      }
      // C4: key 1 on HVAC or plumbing and no second press within 6 seconds of the prompt: the on-call alert (life safety, an emergency outcome;
      // m10: the same signal as a spoken gas phrase), the goodbye, no transfer
      if (s.key1At !== null && now - s.key1At > KEY1_AGAIN_MS) {
        s.key1At = null;
        s.lifeSafety = true;
        out.push({ type: "life_safety" });
        outcome("emergency");
        say(LINES.goodbye(ctx.business));
        end({ kind: "hang_up" });
        break;
      }
      if (s.phase === "thinking" && !s.answered) {
        if (now - s.askedAt >= GIVE_UP_MS) {
          quiet();
          say(LINES.trouble);
          end({ kind: "voicemail" });
          break;
        }
        if (now - s.askedAt >= MOMENT_MS && !s.momentSaid) {
          s.momentSaid = true;
          say(LINES.oneMoment);
        }
      }
      // EN559 R2: the open address question waits longer, as the keypad has its own window
      const quietMs = s.collecting?.kind === "address" ? ADDRESS_IDLE_MS : SILENCE_MS;
      if (s.phase === "listening" && s.quietSince !== null && s.waiting.length === 0 && now - s.quietSince >= quietMs) {
        if (!s.stillThere) {
          s.stillThere = true;
          say(LINES.stillThere);
        } else {
          // EN559 R2: a booking still waiting for its address: the team calls back (the message first, quietly: the goodbye follows)
          if (s.bookAfter !== null && s.collecting?.kind === "address") message(true);
          say(LINES.silenceGoodbye);
          outcome("hung_up");
          end({ kind: "hang_up" });
        }
      }
      break;

    case "hung_up":
      quiet();
      if (s.callerTurns === 0) outcome("hung_up");
      s.phase = "ended";
      break;
  }
  // I1 (§7.6): nothing playing, nothing asked and nothing out (a silent tool, a refused one): the caller's silence counts from now
  if (s.phase === "listening" && s.unplayed.length === 0 && s.waiting.length === 0 && !s.callerSpeaking && s.quietSince === null) s.quietSince = now;
  return { state: s, commands: out };

  // a tool's result that came after the call ended (I4): the counts and the outcome only
  function late(name: ToolName) {
    const counted: Partial<Record<ToolName, ReceptionistOutcome>> = { book: "booked", take_message: "message_taken" };
    if (name === "book") s.booked += 1;
    if (name === "text_link") s.texts += 1;
    const o = counted[name];
    if (o && RANK[o] > RANK[s.outcome]) s.outcome = o;
  }

  // ---------------------------------------------------------------- keys (§9.2): code only, never the model
  function keyPressed(digit: string) {
    // R3: a key is the caller acting: the silence clock starts again (I1's rule at the end of step)
    s.quietSince = null;
    s.stillThere = false;
    // R1-r: after a let-go, a 0 to 3 right after another digit is the rest of a typed number, never a menu press
    const typing = /^\d$/.test(digit) && s.lastDigitAt !== null && now - s.lastDigitAt <= TYPED_GAP_MS;
    if (/^\d$/.test(digit)) s.lastDigitAt = now;
    if (s.collecting?.kind === "phone") {
      s.collecting.since = now;
      // the keypad number never enters a card run (NI4)
      if (digit === "#") keypadDone(s.collecting.digits);
      else if (/^\d$/.test(digit) && s.collecting.digits.length < 15) s.collecting.digits += digit;
      return;
    }
    // EN531: a key 1 held after a let-go and another digit within 2 seconds: the run is a typed number, taken as one keypad number
    if (s.heldKey1At !== null && /^\d$/.test(digit) && now - s.heldKey1At <= TYPED_GAP_MS) {
      s.heldKey1At = null;
      openKeypad(`1${digit}`, now);
      return;
    }
    if (s.letGo && typing && "0123".includes(digit)) return;
    if (digit === "1") {
      if (!ctx.template.emergencies) return;
      if (s.key1Playing) return; // C2: a press while the gas line and the prompt play counts as nothing
      // EN531: after a let-go, a lone 1 (not a second press) waits 2 seconds: more digits make it a typed number; a deliberate press is 2 s late
      if (s.letGo && s.key1At === null) {
        s.heldKey1At = now;
        return;
      }
      return menuKey1();
    }
    if (digit === "0") return handover("person");
    if (digit === "2" || digit === "3") {
      const target = ctx.template.keys[digit];
      if (!target) return;
      quiet();
      if (target.to === "team") return handover("person");
      if (target.to === "person" && transferRefusal("person", facts) === null) return transfer("person", "person", target.userId);
      return message();
    }
  }

  // RXb-3 (§8.4, C312): the keypad number, ended by #: code's, in memory only. "Thanks.", and a booking that waited for it picks up where it
  // stopped. A number that is no US phone number is asked for once more; a second one goes to a person (the team, else a message).
  function keypadDone(digits: string) {
    s.collecting = null;
    const phone = keypadPhone(digits);
    if (!phone && !s.keypadRetried) {
      s.keypadRetried = true;
      s.collecting = { kind: "phone", digits: "", since: null };
      return say(LINES.keypad);
    }
    if (!phone) {
      s.bookAfter = null;
      return handover("unsure");
    }
    s.keypad = phone;
    say(LINES.thanks);
    const choice = s.bookAfter;
    s.bookAfter = null;
    if (choice !== null) bookChoice(choice);
  }

  // book: the guards, then the fee line and the read-back by code, and the caller's yes is waited for (§8.4)
  function bookChoice(choice: number) {
    // m2: a booking in flight counts as made
    const booked = s.booked + (s.waiting.includes("book") ? 1 : 0);
    const refused = bookRefusal(choice, { slots: s.slots, services: ctx.services, booked, contact: ctx.contact !== null || s.keypad !== null });
    if (refused === "deposit") return followUp(LINES.deposit);
    if (refused === "contact") {
      s.bookAfter = choice; // C312: picked up once the number is typed
      if (s.collecting?.kind === "phone") return; // m-r4: the keypad number already open keeps its digits, with no prompt over the typing
      openKeypad();
      return say(LINES.keypad);
    }
    if (refused !== null) return handover("unsure");
    const slot = s.slots[choice - 1]!;
    // C345: a visit at the caller's address (a customer-address calendar) is read back only once code has the address
    if (slot.address && s.address === null) {
      s.bookAfter = choice;
      s.collecting = { kind: "address" };
      s.addressAskedAgain = false;
      return say(LINES.address);
    }
    // EN547 m2: the fee the database read with the time; a dry run's time has none, so the call's services decide
    if (slot.fee ?? feeService(ctx.services, slot.serviceId)) say(LINES.fee);
    // fix round 5 (EN569): the read-back holds the address the booking carries, so the caller's yes confirms it (the turns keep it masked)
    const when = spokenTime(slot.start, ctx.zone, new Date(now));
    const what = visitName(slot.serviceId) ?? "visit"; // C542: read back as "for your visit"
    // fix round 6 (EN571 M1): only a visit at the caller's address reads it back (and writes it on the yes); C334's notes still carry it
    const where = slot.address ? s.address : null;
    say(LINES.readBack(when, what, where ?? undefined), true, "read_back", where !== null ? LINES.readBack(when, what, maskVoice(where)) : undefined);
    s.pending = { name: "book", choice, slot, address: where, heard: false };
  }

  // key 1 as the menu's: the on-call team, or on gas templates the two-press flow (§9.2, C2, C4, I2)
  function menuKey1() {
    quiet();
    const onCall = () => (transferRefusal("on_call", facts) === null ? transfer("on_call", "emergency") : message());
    if (!ctx.template.gas) return onCall();
    // the second press, within 6 seconds of the prompt having played (I2: the on-call refusal only here: a message)
    if (s.key1At !== null && now - s.key1At <= KEY1_AGAIN_MS) {
      s.key1At = null;
      return onCall();
    }
    // the first press: the gas line first, always (I2); the window opens when the prompt has played (C2)
    s.key1At = null;
    s.key1Playing = true;
    say(LINES.gas, false);
    say(LINES.gasPressAgain, false, "press_again");
  }

  // ---------------------------------------------------------------- the model's tool request (§8.4): code decides
  function modelTool(name: string, input: unknown) {
    const call = toolCall(name, input);
    if (!call) return handover("unsure");
    if (call.name !== "take_message" && call.name !== "end_call" && s.actions >= LIMITS.actions) return handover("limit");
    switch (call.name) {
      case "end_call":
        outcome(call.input.outcome ?? "answered");
        say(LINES.goodbye(ctx.business));
        return end({ kind: "hang_up" });
      case "transfer": {
        const refused = transferRefusal(call.input.to, facts);
        return refused === null ? transfer(call.input.to, call.input.category) : message();
      }
      case "take_message":
        return message();
      case "find_times": {
        // C3: the model's service, as one of the client's own by id, or refused: its words are never passed on or spoken
        const service = resolveService(ctx.services, call.input.service);
        if (call.input.service !== undefined && !service) return handover("unsure");
        return findTimes(service, call.input.from_day);
      }
      case "book":
        return bookChoice(call.input.choice);
      case "text_link":
        if (!texting()) return message();
        say(LINES.textConsent);
        s.pending = { name: "text_link", input: { kind: call.input.kind }, serviceId: resolveService(ctx.services, call.input.service)?.id ?? null };
        return;
      case "collect":
        if (call.input.kind === "address") {
          s.collecting = { kind: "address" };
          s.addressAskedAgain = false; // fix round 6b (EN574 point 3): each new address question asks once more
          return say(LINES.address);
        }
        if (s.collecting?.kind === "phone") return; // m-r4: the keypad number already open keeps its digits, with no prompt over the typing
        openKeypad();
        return say(LINES.keypad);
      case "set_field":
        // §8.7: never the address (code takes it) or a number the model never heard; the database decides the rest again
        if (fieldRefusal(call.input.key, writes()) !== null || modelValueProblem(call.input.value)) return;
        return request(call);
      case "start_workflow":
        // an unverified caller on a contact that existed before still asks: the database notes it for staff instead of starting it
        if (workflowRefusal(call.input.id, { workflows: ctx.workflows, contact: ctx.contact !== null, notMe: s.notMe }) !== null) return;
        return request(call);
      case "note_gap": {
        const question = maskVoice(call.input.question);
        const key = gapKey(question);
        if (s.gaps.includes(key)) return say(LINES.gap);
        s.gaps.push(key);
        return request({ name: "note_gap", input: { question } });
      }
    }
  }

  // ---------------------------------------------------------------- a tool's result, in code's words (§8.4)
  function toolDone(name: ToolName, result: ToolResult) {
    if (!result.ok) {
      if (name === "take_message") {
        say(LINES.trouble);
        return end({ kind: "voicemail" });
      }
      // RXb-3: a field write or workflow start the caller never heard of says nothing when the database refuses it
      if (name === "set_field" || name === "start_workflow") return;
      // RXc-2: a quiet gap that could not be written changes nothing (the handover already spoke)
      if (name === "note_gap" && s.quietGaps > 0) {
        s.quietGaps -= 1;
        return;
      }
      return handover("checks");
    }
    switch (name) {
      case "find_times": {
        s.slots = (result.slots ?? []).slice(0, 3);
        s.bookAfter = null; // EN541 m2: new times: a choice from the old ones never resumes
        if (s.slots.length === 0) return handover("unsure");
        return say(LINES.times(s.slots.map((slot) => spokenTime(slot.start, ctx.zone, new Date(now)))));
      }
      case "book":
        s.booked += 1;
        outcome("booked");
        return say(LINES.booked(s.booking ? spokenTime(s.booking.start, ctx.zone, new Date(now)) : "your visit"));
      case "take_message":
        outcome("message_taken");
        return s.messageQuiet ? undefined : say(LINES.message);
      case "text_link":
        s.texts += 1;
        return say(result.sent ? LINES.textSent : LINES.textHeld);
      case "note_gap":
        if (s.quietGaps > 0) {
          s.quietGaps -= 1;
          return;
        }
        return say(LINES.gap);
      default:
        return;
    }
  }
}
