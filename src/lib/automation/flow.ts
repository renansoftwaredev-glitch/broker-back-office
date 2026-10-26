// The words and helpers the builder's flow draws with (Task 95f, 95h; direction §2.3): a step's values as chips, a value put in at the caret,
// a sample preview, the wait pill's words and the lanes a step splits into. No server imports: the builder (a client component) reads it.
// The stored text never changes shape: a value is always {{key}}.
import { inApprovalTimeout, type WorkflowDefinition, type WorkflowNode } from "./definition";
import { businessDaysWords, duration, recurringWords } from "./describe";
import { PLACEHOLDERS, placeholderFamily } from "./placeholders";

// ---------------------------------------------------------------- values

/** A piece of a text: words as typed, or a value by its short label. */
export type ValuePart = { text: string } | { key: string; label: string };

// The chip says less than the menu: "First name" beside a contact's message, not "Contact first name".
const SHORT: Record<string, string> = { "contact.first_name": "First name", "contact.last_name": "Last name" };

/** A value's label on a chip: its short words, else the registry's, else its family's ("From the trigger: amount"), else the key itself. */
export function valueLabel(key: string): string {
  if (SHORT[key]) return SHORT[key];
  if (Object.hasOwn(PLACEHOLDERS, key)) return PLACEHOLDERS[key]!.label;
  const family = placeholderFamily(key);
  if (family) return `${family.family === "event" ? "From the trigger" : "Written draft"}: ${family.name}`;
  return key;
}

const VALUE = /\{\{([^{}]*)\}\}/g;

/** The text as words and values. Only a whole {{…}} is a value: a sentence clipped mid-value stays words. */
export function valueParts(text: string): ValuePart[] {
  const parts: ValuePart[] = [];
  let at = 0;
  for (const match of text.matchAll(VALUE)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    const key = (match[1] ?? "").trim();
    parts.push({ key, label: valueLabel(key) });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

// ---------------------------------------------------------------- the message editor (EN203)
// The editor shows each value as a chip ("First name") and stores exactly the text it was given: a chip keeps its value as it was typed
// ({{ contact.first_name }} with its spaces), and reading the editor back gives the stored text again.

/** A piece of a text as the editor draws it: words, a value (as stored, with its label for the chip), or a line break. */
export type ValuePiece = { text: string } | { value: string; label: string } | { br: true };

export function valuePieces(text: string): ValuePiece[] {
  const pieces: ValuePiece[] = [];
  const words = (part: string) =>
    part.split("\n").forEach((line, i) => {
      if (i > 0) pieces.push({ br: true });
      if (line) pieces.push({ text: line });
    });
  let at = 0;
  for (const match of text.matchAll(VALUE)) {
    words(text.slice(at, match.index));
    pieces.push({ value: match[0], label: valueLabel((match[1] ?? "").trim()) || "Empty value" });
    at = match.index + match[0].length;
  }
  words(text.slice(at));
  return pieces;
}

export const piecesText = (pieces: ValuePiece[]): string => pieces.map((p) => ("br" in p ? "\n" : "value" in p ? p.value : p.text)).join("");

/** The little of a DOM node the editor reads (a stand-in in unit tests). A chip is an element with data-value. */
export type ValueNode = {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<ValueNode>;
  getAttribute?(name: string): string | null;
};

/** The editor's nodes as the stored text. In the editor itself (`filler`, the default) its last <br> only holds an empty last line open
 *  and is not part of the text; in a copied selection it is. <div> and <p> lines a browser made start a new line. */
export function readValueNodes(root: ValueNode, { filler = true }: { filler?: boolean } = {}): string {
  let out = "";
  let broke = false; // the last thing read was a <br>'s line break: a <div> line right after it starts no further line
  const read = (node: ValueNode, last: boolean) => {
    if (node.nodeType === 3) {
      if (node.textContent) broke = false;
      // a browser's own line break in a pre-wrap field is "\n" text; at the very end it adds one more to hold the new line open, as a
      // <br> would (the filler rule). The no-break space a browser types for a space is a space.
      const words = (node.textContent ?? "").replace(/\u00a0/g, " ");
      out += filler && last && words.endsWith("\n") ? words.slice(0, -1) : words;
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    const value = node.getAttribute?.("data-value");
    if (value) {
      out += value;
      broke = false;
      return;
    }
    if (node.nodeName === "BR") {
      if (!(filler && last)) {
        out += "\n";
        broke = true;
      }
      return;
    }
    // each <div> or <p> line a browser made is a line of its own, an empty one (<div><br></div>) too (review I1)
    const block = ["div", "p"].includes(node.nodeName.toLowerCase());
    if (block && out !== "" && !broke) out += "\n";
    if (block) broke = false;
    const kids = Array.from(node.childNodes);
    kids.forEach((kid, i) => read(kid, i === kids.length - 1 && (block || last)));
  };
  const kids = Array.from(root.childNodes);
  kids.forEach((kid, i) => read(kid, i === kids.length - 1));
  return out;
}

/** {{key}} put in place of the selection from `start` to `end` (a caret past the end appends), and where the caret goes after it. */
export function insertValue(text: string, start: number, end: number, key: string): { text: string; caret: number } {
  const from = Math.min(start, text.length);
  const to = Math.max(from, Math.min(end, text.length));
  const value = `{{${key}}}`;
  return { text: text.slice(0, from) + value + text.slice(to), caret: from + value.length };
}

/** The text as a sample contact would get it: the sample's values filled in, any other value by its label in brackets. */
export const previewText = (text: string, sample: Record<string, string>): string =>
  text.replace(VALUE, (_match, inner: string) => {
    const key = inner.trim();
    return sample[key] ?? `[${valueLabel(key)}]`;
  });

// ---------------------------------------------------------------- waits and lanes

type WaitNode = Extract<WorkflowNode, { type: "wait" }>;

// What an event wait waits for, then the lane each outcome draws: [what happened, what did not].
const EVENTS: Record<string, [string, string, string]> = {
  "message.replied": ["a reply", "They replied", "No reply"],
  "payment.received": ["a payment", "They paid", "No payment"],
  "appointment.booked": ["a booking", "They booked", "No booking"],
  "link.clicked": ["a click on a link", "They clicked", "No click"],
  "review.received": ["a review", "They left a review", "No review"],
  "opportunity.stage_entered": ["the deal to move", "The deal moved", "The deal did not move"],
  "appointment.confirmed": ["the appointment to be confirmed", "Confirmed", "Not confirmed"],
  "appointment.cancelled": ["the appointment to be cancelled", "Cancelled", "Not cancelled"],
  "appointment.reschedule_requested": ["a request for a new time", "They asked for a new time", "No request"],
  "payment.disputed": ["a dispute", "They disputed it", "No dispute"],
  "invoice.voided": ["the invoice to be voided", "Voided", "Not voided"],
  "team.replied": ["a team member's answer", "The team answered", "No answer"],
  "agency.payment_received": ["their payment to the agency", "They paid", "No payment"], // Task 101
};

// The minutes after which an event or conditions wait gives up: timeout_minutes, else max_days (EN18).
const giveUp = (node: WaitNode): number => ("timeout_minutes" in node.wait ? node.wait.timeout_minutes : undefined) ?? node.max_days * 1_440;

/** A wait as its pill on the line says it: "Wait 1 day", "Wait up to 1 day for a reply", "Wait until Tuesday and Thursday at 9:00 AM". */
export function waitWords(node: WaitNode, zone: WorkflowDefinition["settings"]["timezone"]): string {
  const w = node.wait;
  switch (w.kind) {
    case "duration":
      return `Wait ${duration(w.minutes)}`;
    case "until":
      return "Wait until a set date and time";
    case "record": {
      const what = w.field === "appointment.starts_at" ? "the appointment starts" : "the invoice is due";
      return w.offset_minutes === 0 ? `Wait until ${what}` : `Wait until ${duration(Math.abs(w.offset_minutes))} ${w.offset_minutes < 0 ? "before" : "after"} ${what}`;
    }
    case "recurring":
      return `Wait until ${recurringWords(w, zone)}`;
    case "business_days":
      return businessDaysWords(w.days);
    case "event":
      return `Wait up to ${duration(giveUp(node))} for ${EVENTS[w.event]?.[0] ?? "something to happen"}`;
    case "conditions":
      return `Wait up to ${duration(giveUp(node))} for the conditions`;
  }
}

/** One lane under a step: the list it draws (`slot`; null is the line going on after the step), its label, and its colour's meaning. */
export type Lane = { slot: string | null; label: string; tone: "yes" | "no" | "neutral" };

/** The lanes a step splits the line into: a wait that gives up (what happened, what did not), each path of an if/else and then everyone
 *  else, each path of a split with its share, a step's "if it fails" steps, an approval's "if no one approves". A step with none: []. */
export function laneLabels(node: WorkflowNode): Lane[] {
  switch (node.type) {
    case "wait": {
      const w = node.wait;
      if (w.kind === "event") {
        const [, yes = "It happened", no = "It did not happen"] = EVENTS[w.event] ?? [];
        return [
          { slot: null, label: yes, tone: "yes" },
          { slot: "on_timeout", label: `${no} after ${duration(giveUp(node))}`, tone: "no" },
        ];
      }
      if (w.kind === "conditions")
        return [
          { slot: null, label: "The conditions are met", tone: "yes" },
          { slot: "on_timeout", label: `Not met after ${duration(giveUp(node))}`, tone: "no" },
        ];
      return [];
    }
    case "if_else":
      return [
        ...node.branches.map((branch, i): Lane => ({ slot: `branch:${i}`, label: branch.label.trim() || `Path ${i + 1}`, tone: "neutral" })),
        { slot: "else", label: "Everyone else", tone: "neutral" },
      ];
    case "split":
      return node.paths.map((path, i): Lane => ({ slot: `path:${i}`, label: `${path.label.trim() || `Path ${i + 1}`} · ${path.percent}%`, tone: "neutral" }));
    case "action":
      return node.on_fail?.mode === "path" ? [{ slot: "on_fail", label: "If it fails", tone: "no" }] : [];
    case "approval":
      return [{ slot: "on_timeout", label: `If no one approves in ${node.timeout_hours} hours`, tone: "no" }];
    default:
      return [];
  }
}

/** How a lane's own steps end, as the engine runs them (step.ts): "stop" (End the workflow; or Go back, in an approval's "no one
 *  approves" lane, to a step outside it: the run ends), "back" (Go back: up to its limit, then on to what follows the lane), else
 *  "on" (the lane joins the line again; an approval's lane ends there). */
export function laneEnd(def: Pick<WorkflowDefinition, "nodes">, nodes: WorkflowNode[]): "stop" | "back" | "on" {
  const last = nodes.at(-1);
  if (last?.type === "exit") return "stop";
  if (last?.type !== "go_to") return "on";
  return inApprovalTimeout(def, last.id) && !inApprovalTimeout(def, last.target) ? "stop" : "back";
}

// ---------------------------------------------------------------- changes not published

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted((value as Record<string, unknown>)[key])]))
      : value;

/** Whether two definitions say the same, whatever order their keys are in (an edit can put a key back last). */
export const sameDefinition = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

// ---------------------------------------------------------------- a test run on the flow (Task 95j)

type TestLine = { nodeId: string; kind: string; text: string; reason?: string; detail?: Record<string, string | number | boolean>; rendered?: { subject?: string; body: string } };

/** A test run drawn on the flow: what each step would do (its first visit; a message by its own words) and, for a step that splits the
 *  line, the lane the test took (a lane's slot, null for the line going on: "They replied", "The conditions are met"). */
const WARNS = new Set(["failed", "step_failed", "held", "blocked", "paused"]);

/** …and `warn`: the steps whose line says it would fail, be held or not go out (drawn in the warning tone, 95-3 review m10). */
export function testOverlay(steps: TestLine[]): { said: Record<string, string>; lane: Record<string, string | null>; warn: Record<string, true> } {
  const said: Record<string, string> = {};
  const lane: Record<string, string | null> = {};
  const warn: Record<string, true> = {};
  for (const step of steps) {
    if (!step.nodeId) continue;
    if (!(step.nodeId in said) && WARNS.has(step.kind)) warn[step.nodeId] = true;
    if (!(step.nodeId in said))
      said[step.nodeId] =
        step.kind === "step_done" && step.rendered
          ? step.rendered.subject !== undefined
            ? `Would send the email “${step.rendered.subject}”`
            : `Would send: ${step.rendered.body}`
          : step.text;
    if (step.nodeId in lane) continue;
    const branch = step.detail?.branch;
    if (step.kind === "resumed" && step.reason === "WAIT_TIMEOUT") lane[step.nodeId] = "on_timeout";
    else if (step.kind === "resumed" && step.reason === "CONDITION_WAIT") lane[step.nodeId] = null;
    else if (step.kind === "branch" && step.detail?.split === true && typeof branch === "number") lane[step.nodeId] = `path:${branch}`;
    else if (step.kind === "branch" && typeof branch === "number") lane[step.nodeId] = `branch:${branch}`;
    else if (step.kind === "branch" && branch === "else") lane[step.nodeId] = "else";
    else if (step.kind === "step_failed" && step.detail?.then === "path") lane[step.nodeId] = "on_fail";
  }
  return { said, lane, warn };
}
