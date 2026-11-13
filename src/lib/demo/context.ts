// Task DS-3 (demo-sprint-spec.md §4.6, §2 D-f to D-h): the typed demo's receptionist context, built by code from the prospect's row and its
// client's own hours and services, the same brain a phone call runs (voice reuses it later, §10). Pure, so the unit tests read it directly.
// Only this driver sets Context.fee (risk 5): the fee line is the one amount the receptionist says, and only from the prospect's row.
import type { Context } from "@/lib/receptionist/brain";
import { DANGER_PHRASES, END_CALL_PHRASES } from "@/lib/receptionist/checks";
import { type Fee, LINES } from "@/lib/receptionist/lines";
import { type Service, toolDefs } from "@/lib/receptionist/tools";
import { type ClosedDay, type HoursRange, hoursInput, hoursState } from "@/lib/conversations/hours";
import type { Prospect } from "./prospect";
import { TRADE_FACTS, TRADES, type Trade } from "./trades";

/** The contact fields the receptionist may write in a typed demo (D-e: the settings' allowed_fields). */
export const DEMO_FIELDS = ["contact.first_name", "contact.last_name"] as const;
/** §4.6: the chat ends itself at 40 caller lines. */
export const MAX_CALLER_LINES = 40;
/** EN812 M6: a typed line, at most this long (the session's turns and brain state are each at most 60,000 characters). */
export const LINE_MAX = 500;

/** D-g: the missed-call text-back, from the pack's own text (packs/shared/workflows.json, n_sorry001), plus the booking page when there is
 *  one. Shown on screen, never sent. */
export const textBack = (business: string, bookingUrl: string | null) =>
  `Sorry we missed your call at ${business}. How can we help?${bookingUrl ? ` Book online: ${bookingUrl}` : ""} Reply STOP to opt out.`;

/** Every fixed word the Try it page, its cards and the after-chat panel show (§8: no tool or vendor name, no promised result). */
export const DEMO_WORDS = {
  title: "Try it",
  intro: (business: string) => `Type what a caller would say. Answers come live from ${business}'s receptionist.`,
  shownNotSent: "Typed demo: nothing on this page calls or texts anyone.",
  firstName: "Caller's first name (optional)",
  firstNameHelp: "Letters only. Leave it blank for Demo caller.",
  start: "Start chat",
  starting: "Starting",
  newChat: "New chat",
  line: "What the caller says",
  send: "Send",
  sending: "Sending",
  end: "End chat",
  ending: "Ending",
  log: "The chat",
  you: "Caller",
  receptionist: "Receptionist",
  saidTwice: "Said twice on a call.",
  missedCall: "Missed call",
  missedCallHelp: "What a caller who hangs up before an answer gets.",
  missedCallButton: "Show the missed-call text",
  textBackTitle: "Missed-call text",
  textBackTag: "Shown, not sent",
  textBackTo: "As the caller's phone would show it after a missed call.",
  close: "Close",
  cards: {
    on_call: { title: "Handed to on-call", tag: "Typed demo: no call placed", body: (last4: string | null) => (last4 ? `A real call rings the on-call number ending ${last4}. You got an in-app alert.` : "A real call rings the on-call team. You got an in-app alert.") },
    team: { title: "Handed to the team", tag: "Typed demo: no call placed", body: () => "A real call rings the team in open hours." },
    gas: { title: "Gas safety alert", tag: "Typed demo: no one was called", body: () => "The caller was told to leave the building and call 911 or the gas company from outside. You got an in-app alert." },
    message: { title: "Message taken", tag: "Typed demo: nothing sent", body: (name: string) => `A task to call back ${name} is on the contact. You got an in-app alert.` },
  },
  after: {
    title: "Chat ended",
    saved: "Saved in the client's records",
    call: "The call, as a typed demo, with its transcript",
    visit: (when: string) => `The visit: ${when}`,
    task: (title: string) => `The task: ${title}`,
    open: "Open the contact page",
    noSummary: "Summary not available for this chat.",
  },
  alerts: {
    on_call: (business: string) => `Typed demo for ${business}: an urgent call was handed to on-call. No call was placed.`,
    gas: (business: string) => `Typed demo for ${business}: a gas safety call. The caller was told to leave and call 911.`,
    message: (business: string) => `Typed demo for ${business}: a caller left a message. A call-back task is on the contact.`,
  },
  // the action's refusals, in plain words (EN812 concern 4, M6; §7)
  unavailable: "This demo is not available.",
  ended: "This chat has ended. Start a new chat.",
  tooLong: `Type at most ${LINE_MAX} characters a line.`,
  empty: "Type what the caller says.",
  badName: "Use letters only for the first name, at most 50.",
  aiCap: "This demo's AI limit for the month is reached.",
  aiKey: "This demo's AI isn't set up yet. The urgent, gas, price and person questions still work.",
  aiOff: "This demo's AI is off for this business.",
} as const;

export type DemoClient ={ zone: string; services: readonly Service[]; hours: HoursRange[]; closed: ClosedDay[]; startedAt: number };

const tradeOf = (trade: string): Trade => ((TRADES as readonly string[]).includes(trade) ? (trade as Trade) : "other");

/** The fee the prospect's row holds (a whole number of cents above 0, with its label), else null: the price line as for any client. */
export function demoFee(p: Pick<Prospect, "fee_cents" | "fee_label">): Fee | null {
  const cents = p.fee_cents;
  if (cents === null || !Number.isSafeInteger(cents) || cents <= 0) return null;
  return p.fee_label === "diagnostic" || p.fee_label === "trip" ? { cents, label: p.fee_label } : null;
}

/** EN815: the summary's copy of a typed chat's transcript, with the fee line (the one amount code says) swapped for words with none, so the
 *  summary is written from fee-free lines; the stored transcript keeps the real line. */
export function feeFree(body: string, fee: Fee | null): string {
  if (!fee) return body;
  const line = LINES.feeQuote(fee);
  return body.replaceAll(line, `There is a ${fee.label} fee for the visit.`);
}

/** The notice a typed chat opens with (Flow B): as the phone line's, with "recorded and written down", and no keypad line. */
export const demoNotice = (business: string) => LINES.notice(business, { record: true, emergencies: false, lawFirm: false });

/** §4.6's short script by code: "You answer for {Business}, a {trade} company serving {area}. Find out what's wrong, then offer to book." */
export function demoScript(p: Pick<Prospect, "business_name" | "trade" | "area">): string {
  const trade = tradeOf(p.trade);
  const kind = trade === "hvac" ? "heating and cooling" : trade === "other" ? "local service" : TRADE_FACTS[trade].label.toLowerCase();
  const area = p.area?.trim() ? ` serving ${p.area.trim()}` : "";
  return `You answer for ${p.business_name}, ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} company${area}. Find out what's wrong, then offer to book with find_times.`;
}

/** §4.6: the tools a typed demo shows the model: transfer on, no texts, the two name fields, no workflows (fixed order: the cached prefix). */
export const demoTools = () => toolDefs({ transfer: true, texts: false, fields: DEMO_FIELDS, workflows: [] });

/** §4.6: the brain's Context for a typed chat in the prospect's client, now. */
export function demoContext(prospect: Prospect, client: DemoClient, now: Date): Context {
  const urgent = prospect.urgent_words.map((word) => word.trim()).filter(Boolean);
  const hours = { hours: client.hours, closed: client.closed, timeZone: client.zone, now };
  return {
    kind: "live",
    business: prospect.business_name,
    zone: client.zone,
    open: hoursState(hours).open,
    hours: hoursInput(hours) ?? "",
    startedAt: client.startedAt,
    template: { emergencies: urgent.length > 0, gas: TRADE_FACTS[tradeOf(prospect.trade)].gas, endCall: END_CALL_PHRASES, danger: DANGER_PHRASES, keys: {}, urgent },
    services: client.services,
    caller: { verified: false, firstName: null, nameGreeting: false },
    contact: { existed: false },
    team: true,
    onCall: true,
    texting: false,
    payLinks: false,
    fields: DEMO_FIELDS,
    workflows: [],
    fee: demoFee(prospect),
  };
}
