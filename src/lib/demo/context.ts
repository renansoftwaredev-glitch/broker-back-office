// Task DS-3 (demo-sprint-spec.md §4.6, §2 D-f to D-h): the typed demo's receptionist context, built by code from the prospect's row and its
// client's own hours and services, the same brain a phone call runs (voice reuses it later, §10). Pure, so the unit tests read it directly.
// Only this driver sets Context.fee (risk 5): the fee line is the one amount the receptionist says, and only from the prospect's row.
import { AMOUNT, receptionistSystem } from "@/lib/ai/step";
import type { Context } from "@/lib/receptionist/brain";
import { DANGER_PHRASES, END_CALL_PHRASES } from "@/lib/receptionist/checks";
import { type Fee, LINES } from "@/lib/receptionist/lines";
import { type Service, toolDefs } from "@/lib/receptionist/tools";
import { type ClosedDay, type HoursRange, hoursInput, hoursState } from "@/lib/conversations/hours";
import type { Prospect } from "./prospect";
import { TRADE_FACTS, TRADES, type Trade } from "./trades";
export { DEMO_WORDS, LINE_MAX, textBack } from "./words";

/** The contact fields the receptionist may write in a typed demo (D-e: the settings' allowed_fields). */
export const DEMO_FIELDS = ["contact.first_name", "contact.last_name"] as const;
/** §4.6: the chat ends itself at 40 caller lines. */
export const MAX_CALLER_LINES = 40;


export type DemoClient ={ zone: string; services: readonly Service[]; hours: HoursRange[]; closed: ClosedDay[]; startedAt: number };

const tradeOf = (trade: string): Trade => ((TRADES as readonly string[]).includes(trade) ? (trade as Trade) : "other");

/** The fee the prospect's row holds (a whole number of cents above 0, with its label), else null: the price line as for any client. */
export function demoFee(p: Pick<Prospect, "fee_cents" | "fee_label">): Fee | null {
  const cents = p.fee_cents;
  if (cents === null || !Number.isSafeInteger(cents) || cents <= 0) return null;
  return p.fee_label === "diagnostic" || p.fee_label === "trip" ? { cents, label: p.fee_label } : null;
}

/** EN815: the summary's copy of a typed chat's transcript, with the fee line swapped for words with no amount, so the summary is written
 *  from fee-free lines; the stored transcript keeps the real line. The fee line is the one receptionist line that can hold an amount (a model
 *  sentence with one is never said: sentenceProblem), so a receptionist line with an amount is it; a caller's own amount stays, and the
 *  summary's own check then keeps any amount off the screen (AI_AMOUNT). */
export function feeFree(body: string, fee: Fee | null): string {
  if (!fee) return body;
  const said = "Receptionist: ";
  return body
    .split("\n")
    .map((line) => (line.startsWith(said) && AMOUNT.test(line) ? `${said}There is a ${fee.label} fee for the visit.` : line))
    .join("\n");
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

/** §4.6, DS-4 review M3: the receptionist's system prompt for a typed demo. Every prospect field (its name, area, services, website words)
 *  may come from the prospect's own website, so each goes only into the prompt's facts block (receptionistSystem's input tags, "<"
 *  escaped): code's script, the business name and the approved knowledge are data there, never instructions. The pack's never lines are
 *  rules. */
export const demoSystem = (p: Pick<Prospect, "business_name" | "trade" | "area">, never: readonly string[], knowledge: string) =>
  receptionistSystem({ business: p.business_name, never, script: demoScript(p), knowledge });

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
