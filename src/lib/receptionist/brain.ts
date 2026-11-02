// Task RXa-2 (spec rx-receptionist-spec.md §6 steps 5-8, §7.3, §7.5, §7.6, §8, §9.2, §9.4, §10): the receptionist's turn function. Pure:
// state + event -> new state and commands. The driver (the socket, RXa-3b; the text test runner, RXc-3) plays the `say` commands, streams
// the model for `ask` (step.ts streamReceptionist, after aiBlocked, counting ai_usage_add), runs `tool` requests (tools.ts runTool, chosen
// from the session's kind), writes `end` as the session's next, and feeds back what happened as events.
// - Code first, never the model: card numbers, life-safety phrases, keys, "are you a person?", a request for a person, money (§7.5 rule 8).
// - The model answers in at most two sentences and 300 characters, or asks for one tool; each sentence passes sentenceProblem before it is
//   said, else nothing of it is spoken and a message is taken (§8.3). Days, times and the read-back are read by code (§8.4).
// - Only what was played is kept (barge-in, §7.5 rule 2); a caller's turns are kept masked (§8.7). Turns are written after speaking (the
//   driver), never on the latency path.
import { asksForPersonVoice, identityQuestion, lifeSafety, moneyQuestion, saidYes, sentenceProblem } from "./checks";
import { LINES, spokenTime } from "./lines";
import { cardScan, maskVoice } from "./numbers";
import type { ReceptionistOutcome } from "./outcomes";
import {
  bookRefusal,
  type Category,
  depositService,
  feeService,
  fieldRefusal,
  LIMITS,
  type Service,
  type SessionKind,
  type Slot,
  textRefusal,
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
export const KEY1_AGAIN_MS = 6_000; // §9.2 [A]: the second key 1 on HVAC and plumbing
export const MAX_SENTENCES = 2; // §7.5 rule 4
export const MAX_CHARS = 300;

export type KeyTarget = { to: "team" } | { to: "message" } | { to: "person"; userId: string };
export type Template = {
  emergencies: boolean; // key 1 and the on-call team (§9.2)
  gas: boolean; // HVAC and plumbing: end-call phrases and the two-press key 1 (C4)
  endCall: readonly string[];
  danger: readonly string[];
  keys: Partial<Record<"2" | "3", KeyTarget>>;
};
export type Context = {
  kind: SessionKind;
  business: string;
  zone: string;
  open: boolean; // hoursState now (the driver passes it fresh with each event)
  hours: string; // hoursInput's words: the times the business's own hours hold (replyProblem)
  startedAt: number; // the session's started_at (ms), across reconnects
  template: Template;
  services: readonly Service[]; // active services
  caller: { verified: boolean; firstName: string | null; nameGreeting: boolean }; // exactly TN-Validation-Passed-A (NI2)
  contact: { existed: boolean } | null; // the session's contact: null until one is made (no caller ID: the keypad number)
  team: boolean; // someone to transfer to in open hours
  onCall: boolean; // on-call people set
  texting: boolean; // §10.8: verified caller, the contact's phone is the call's From, the number's text_optin_listed
  payLinks: boolean;
  fields: readonly string[]; // allowed_fields, "contact.<key>"
  workflows: readonly number[]; // allowed_workflows
};

export type Turn = { who: "caller" | "receptionist"; text: string };
export type Next = { kind: "hang_up" } | { kind: "voicemail" } | { kind: "transfer"; to: "team" | "on_call" | "person"; userId?: string; category: Category };
export type Command =
  | { type: "say"; text: string; interruptible: boolean }
  | { type: "stop" } // clear what is playing (barge-in)
  | { type: "ask"; ask: number; turns: Turn[] } // stream the model's answer to these turns, tagged with this ask's number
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

type Pending = { name: "book"; slot: Slot } | { name: "text_link"; input: { kind: "booking" | "reschedule" | "pay"; service?: string } };
export type State = {
  phase: "listening" | "thinking" | "ended";
  turns: Turn[];
  unplayed: { text: string; interruptible: boolean }[];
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
  lifeSafety: boolean;
  key1At: number | null;
  collecting: { kind: "phone"; digits: string } | { kind: "address" } | null;
  pending: Pending | null; // a read-back or a text offer waiting for the caller's yes
  waiting: ToolName[]; // tool requests out (a result is taken whenever it comes: a booking made is never lost)
  slots: Slot[];
  booking: Slot | null; // the slot the caller said yes to
  actions: number;
  booked: number;
  messages: number;
  texts: number;
  gaps: string[];
  wrapped: boolean;
  outcome: ReceptionistOutcome;
};

export const initialState = (): State => ({
  phase: "listening", turns: [], unplayed: [], callerSpeaking: false, callerTurns: 0, ask: 0, askedAt: 0, answered: false, sentences: 0, chars: 0,
  momentSaid: false, quietSince: null, stillThere: false, cardRun: "", dangerSaid: false, lifeSafety: false, key1At: null, collecting: null, pending: null,
  waiting: [], slots: [], booking: null, actions: 0, booked: 0, messages: 0, texts: 0, gaps: [], wrapped: false, outcome: "answered",
});

// a later outcome replaces an earlier one only when it says more (an emergency stays an emergency)
const RANK: Record<ReceptionistOutcome, number> = { answered: 0, hung_up: 1, spam: 2, message_taken: 3, booked: 4, transferred: 5, emergency: 6 };

export function step(previous: State, event: Event, ctx: Context): { state: State; commands: Command[] } {
  const s: State = structuredClone(previous);
  const out: Command[] = [];
  if (s.phase === "ended") return { state: s, commands: out };
  const now = event.now;

  const outcome = (o: ReceptionistOutcome) => {
    if (RANK[o] > RANK[s.outcome]) s.outcome = o;
  };
  const say = (text: string, interruptible = true) => {
    out.push({ type: "say", text, interruptible });
    s.unplayed.push({ text, interruptible });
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
  const message = () => {
    if (s.messages >= LIMITS.messages) return say(LINES.message);
    s.messages += 1;
    request({ name: "take_message", input: {} }, false); // never refused for the action limit: the caller's way out
  };
  const transfer = (to: "team" | "on_call" | "person", category: Category, userId?: string) => {
    say(to === "on_call" ? LINES.transferOnCall : LINES.transfer);
    outcome(category === "emergency" ? "emergency" : "transferred");
    end({ kind: "transfer", to, category, ...(userId ? { userId } : {}) });
  };
  const facts = { lifeSafety: s.lifeSafety, open: ctx.open, team: ctx.team, onCall: ctx.onCall, emergencies: ctx.template.emergencies };
  // §8.5: to a person in open hours, else a message. A failed check always takes a message (§8.3).
  const handover = (reason: "person" | "topic" | "unsure" | "checks" | "limit") => {
    quiet();
    if (reason !== "checks" && transferRefusal("team", facts) === null) return transfer("team", reason === "person" ? "person" : "other");
    if (reason === "checks" || reason === "unsure" || reason === "limit") say(LINES.getSomeone);
    message();
  };
  const ask = () => {
    s.ask += 1;
    s.phase = "thinking";
    Object.assign(s, { askedAt: now, answered: false, sentences: 0, chars: 0, momentSaid: false });
    out.push({ type: "ask", ask: s.ask, turns: [...s.turns] });
  };
  const services = ctx.services.map((service) => service.name);

  switch (event.type) {
    case "start":
      say(LINES.opener(ctx.caller.verified && ctx.caller.nameGreeting ? ctx.caller.firstName : null));
      break;

    case "reconnected":
      quiet();
      say(LINES.reconnect);
      break;

    case "caller_started":
      s.callerSpeaking = true;
      s.quietSince = null;
      // §7.5 rule 3: the safety and card lines are never cut by speech
      if (s.unplayed.length > 0 && s.unplayed.every((line) => line.interruptible)) out.push({ type: "stop" });
      break;

    case "interrupted":
      if (event.heard.trim()) s.turns.push({ who: "receptionist", text: event.heard.trim() });
      s.unplayed = [];
      quiet();
      break;

    case "played": {
      const line = s.unplayed.shift();
      if (line) s.turns.push({ who: "receptionist", text: line.text });
      if (s.unplayed.length === 0 && !s.callerSpeaking) s.quietSince = now;
      break;
    }

    case "caller_turn": {
      if (!event.text.trim()) break;
      s.callerSpeaking = false;
      s.callerTurns += 1;
      s.stillThere = false;
      s.quietSince = null;
      quiet(); // §7.5 rule 7: a new turn while the model is thinking cancels the old turn
      // NI5: the address turn is the field's, raw, in memory only; it never enters a card run
      if (s.collecting?.kind === "address") {
        s.collecting = null;
        s.turns.push({ who: "caller", text: maskVoice(event.text) });
        request({ name: "collect", input: { kind: "address" }, value: event.text.trim() });
        break;
      }
      const scanned = cardScan(s.cardRun, event.text);
      s.cardRun = scanned.run;
      s.turns.push({ who: "caller", text: maskVoice(event.text) });
      if (scanned.card) {
        say(LINES.card(ctx.payLinks), false);
        out.push({ type: "card" });
        break;
      }
      const danger = lifeSafety(event.text, ctx.template);
      if (danger === "end_call") {
        s.lifeSafety = true;
        out.push({ type: "life_safety" });
        say(LINES.gas, false);
        say(LINES.gas, false);
        outcome("emergency");
        end({ kind: "hang_up" });
        break;
      }
      if (danger === "danger" && !s.dangerSaid) {
        s.dangerSaid = true;
        say(LINES.danger, false);
        break;
      }
      const pending = s.pending;
      s.pending = null;
      if (pending && saidYes(event.text)) {
        if (pending.name === "book") {
          s.booking = pending.slot;
          request({ name: "book", input: { slot: pending.slot.start } });
        }
        else request({ name: "text_link", input: pending.input, value: maskVoice(event.text) });
        break;
      }
      const who = identityQuestion(event.text);
      if (who) {
        say(who === "ai" ? LINES.ai(ctx.business) : LINES.person(ctx.business));
        break;
      }
      if (asksForPersonVoice(event.text)) {
        handover("person");
        break;
      }
      const money = moneyQuestion(event.text, services);
      if (money === "price") say(LINES.price);
      else if (money === "topic") handover("topic");
      else ask();
      break;
    }

    case "key":
      keyPressed(event.digit);
      break;

    case "model_sentence": {
      if (event.ask !== s.ask || s.phase !== "thinking") break;
      s.answered = true;
      const text = event.text.trim();
      if (!text) break;
      if (s.sentences >= MAX_SENTENCES || s.chars + text.length > MAX_CHARS) {
        // past the limit: the rest is dropped; a first sentence that is already too long fails like any other check
        if (s.sentences === 0) handover("checks");
        else quiet();
        break;
      }
      const thread = [...s.turns, ...s.unplayed].map((turn) => turn.text).join("\n");
      if (sentenceProblem(text, { business: ctx.business, thread, hours: ctx.hours, services }) !== null) {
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
      if (!s.answered) handover("unsure");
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
      // C4: key 1 on HVAC or plumbing and no second press: the on-call alert (an emergency outcome), the goodbye, no transfer
      if (s.key1At !== null && now - s.key1At > KEY1_AGAIN_MS) {
        s.key1At = null;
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
      if (s.phase === "listening" && s.quietSince !== null && s.waiting.length === 0 && now - s.quietSince >= SILENCE_MS) {
        if (!s.stillThere) {
          s.stillThere = true;
          say(LINES.stillThere);
        } else {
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
  return { state: s, commands: out };

  // ---------------------------------------------------------------- keys (§9.2): code only, never the model
  function keyPressed(digit: string) {
    if (s.collecting?.kind === "phone") {
      // the keypad number never enters a card run (NI4)
      if (digit === "#") {
        const value = s.collecting.digits;
        s.collecting = null;
        request({ name: "collect", input: { kind: "phone" }, value });
      } else if (/^\d$/.test(digit) && s.collecting.digits.length < 15) s.collecting.digits += digit;
      return;
    }
    if (digit === "1") {
      if (!ctx.template.emergencies) return;
      quiet();
      if (transferRefusal("on_call", facts) !== null) return message();
      if (!ctx.template.gas) return transfer("on_call", "emergency");
      if (s.key1At !== null && now - s.key1At <= KEY1_AGAIN_MS) {
        s.key1At = null;
        return transfer("on_call", "emergency");
      }
      s.key1At = now;
      say(LINES.gas, false);
      say(LINES.gasPressAgain, false);
      return;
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
      case "find_times":
        if (depositService(ctx.services, call.input.service)) return say(LINES.deposit);
        return request(call);
      case "book": {
        const refused = bookRefusal(call.input.slot, { slots: s.slots, services: ctx.services, booked: s.booked, contact: ctx.contact !== null });
        if (refused === "deposit") return say(LINES.deposit);
        if (refused === "contact") {
          s.collecting = { kind: "phone", digits: "" };
          return say(LINES.keypad);
        }
        if (refused !== null) return handover("unsure");
        const slot = s.slots.find((offered) => offered.start === call.input.slot)!;
        if (feeService(ctx.services, slot.service)) say(LINES.fee);
        say(LINES.readBack(spokenTime(slot.start, ctx.zone, new Date(now)), slot.service ?? "your visit"));
        s.pending = { name: "book", slot };
        return;
      }
      case "text_link":
        if (textRefusal({ texting: ctx.texting, texts: s.texts }) !== null) return message();
        say(LINES.textConsent);
        s.pending = { name: "text_link", input: call.input };
        return;
      case "collect":
        s.collecting = call.input.kind === "phone" ? { kind: "phone", digits: "" } : { kind: "address" };
        return say(call.input.kind === "phone" ? LINES.keypad : LINES.address);
      case "set_field":
        if (fieldRefusal(call.input.key, { fields: ctx.fields, existed: ctx.contact?.existed ?? false, verified: ctx.caller.verified }) !== null) return;
        return request(call);
      case "start_workflow":
        if (workflowRefusal(call.input.id, { workflows: ctx.workflows, existed: ctx.contact?.existed ?? false, verified: ctx.caller.verified }) !== null) return;
        return request(call);
      case "note_gap": {
        const question = maskVoice(call.input.question);
        const key = question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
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
      return handover("checks");
    }
    switch (name) {
      case "find_times": {
        s.slots = (result.slots ?? []).slice(0, 3);
        if (s.slots.length === 0) return handover("unsure");
        return say(LINES.times(s.slots.map((slot) => spokenTime(slot.start, ctx.zone, new Date(now)))));
      }
      case "book":
        s.booked += 1;
        outcome("booked");
        return say(LINES.booked(s.booking ? spokenTime(s.booking.start, ctx.zone, new Date(now)) : "your visit"));
      case "take_message":
        outcome("message_taken");
        return say(LINES.message);
      case "text_link":
        s.texts += 1;
        return say(result.sent ? LINES.textSent : LINES.textHeld);
      case "collect":
        return say(LINES.thanks);
      case "note_gap":
        return say(LINES.gap);
      default:
        return;
    }
  }
}
