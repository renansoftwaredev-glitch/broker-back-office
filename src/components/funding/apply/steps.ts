// The online application's pure pieces (Task F1-4, funding spec §11.3, §11.4, §17.4; C419, EN673 (4)): the side route's stops, the step a
// portal link opens on, §11.3's notes each under the answer it concerns, the boxes held from step 1 and what a preferences save sends while
// they are held, and money typed in dollars. Client-safe: imports only pure modules (types from link.ts).
import { APPLY_COPY } from "@/lib/funding/apply-copy";
import { INTAKE_WORDS, type IntakeFacts, type IntakeSummary, intakeWarnings } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { toCents } from "@/lib/money";
import type { PortalView } from "@/lib/vault/link";
import type { HeldGroup } from "./held";

export { type HeldGroup, preferencesToSave } from "./held";

export type StepNumber = 1 | 2 | 3 | 4 | 5;
export type RouteStop = { name: string; line: string; state: "done" | "current" | "later" };

export type Stops = readonly (readonly [name: string, hint: string])[];
export const STOPS: Stops = [
  [LINK_COPY.applyStepAbout, LINK_COPY.applyHintAbout],
  [LINK_COPY.applyStepBusiness, APPLY_COPY.hintBusiness],
  [LINK_COPY.applyStepNeed, LINK_COPY.applyHintNeed],
  [APPLY_COPY.stepStatements, APPLY_COPY.hintStatements], // F2-C1: the home address is on step 4 too
  [LINK_COPY.applyStepSign, LINK_COPY.applyHintSign],
];
// F2-C2 (funding F-2 spec §6.4): an owner's own link: their details, their identity numbers, their own copy to sign
export const OWNER_STOPS: Stops = [
  [LINK_COPY.ownerStepDetails, LINK_COPY.ownerHintDetails],
  [LINK_COPY.ownerStepNumbers, LINK_COPY.ownerHintNumbers],
  [LINK_COPY.ownerStepSign, LINK_COPY.ownerHintSign],
];

/** The steps down the side (§17.4; the application's five, or an owner's three): behind the current one done, ahead of it with its hint. */
export function routeStops(current: number, stops: Stops = STOPS): RouteStop[] {
  return stops.map(([name, hint], i) => (i + 1 < current ? { name, line: LINK_COPY.stopDone, state: "done" } : { name, line: hint, state: i + 1 === current ? "current" : "later" }));
}

const has = (answers: Record<string, unknown>, keys: string[]) => keys.every((k) => answers[k] !== null && answers[k] !== undefined && answers[k] !== "");
const STEP_2 = [
  "legal_name", "entity_type", "industry", "state", "started", "monthly_sales_cents", "existing_advances", "credit_range",
  // F2-C1: what step 2 now requires, so a file from before it opens there
  "business_street", "business_city", "business_zip", "incorporation_state", "annual_sales_cents", "property_type", "seasonal",
];
const HOME = ["home_street", "home_city", "home_state", "home_zip"];
const STEP_3 = ["amount_cents", "use_of_funds"];

/**
 * The first step still to do: Your business, What you need, then Statements and your details until the home address and the numbers are
 * in and every document reached us.
 */
export function startStep(input: { answers: Record<string, unknown>; detailsDone: boolean; documents: readonly { status: string }[] }): 2 | 3 | 4 | 5 {
  if (!has(input.answers, STEP_2)) return 2;
  if (!has(input.answers, STEP_3)) return 3;
  if (!has(input.answers, HOME) || !input.detailsDone || input.documents.some((d) => d.status === "needed" || d.status === "replace")) return 4;
  return 5;
}

export type Note = { kind: "warning" | "note"; text: string };

/**
 * EN897 M5: where focus goes after a list of rows changes (loans or advances, other owners): a row added, its key (its first field); a row
 * removed, the row before it, or "add" (the Add button) when it was the first; nothing changed, null.
 */
export function rowFocus(was: readonly number[], now: readonly number[]): number | "add" | null {
  if (now.length > was.length) return now.at(-1)!;
  if (now.length === was.length) return null;
  const gone = was.findIndex((key) => !now.includes(key));
  return gone > 0 ? was[gone - 1]! : "add";
}

/**
 * §11.3's notes, each under the answer it concerns: intakeWarnings asked one answer at a time, so a note lands where its answer is. None
 * without a summary (no lender with an agreement, or no lender hub).
 */
export function answerNotes(summary: IntakeSummary | null, values: IntakeFacts, today = new Date()): Partial<Record<keyof IntakeFacts, Note[]>> {
  if (!summary) return {};
  const notes: Partial<Record<keyof IntakeFacts, Note[]>> = {};
  for (const key of Object.keys(values) as (keyof IntakeFacts)[]) {
    if (values[key] === undefined) continue;
    const found = intakeWarnings(summary, { [key]: values[key] }, today);
    if (found.length > 0) notes[key] = found;
  }
  return notes;
}

export function heldGroups(boxes: PortalView["heldBoxes"]): HeldGroup[] {
  const groups: HeldGroup[] = [];
  for (const [key, words, match] of [
    ["marketing", INTAKE_WORDS.marketing, (b: PortalView["heldBoxes"][number]) => b.purpose === "marketing"],
    ["texts", INTAKE_WORDS.texts, (b: PortalView["heldBoxes"][number]) => b.channel === "sms"],
  ] as const) {
    const rows = boxes.filter(match);
    if (rows.length > 0) groups.push({ key, words, since: rows.map((b) => b.since).sort()[0]!, channels: [...new Set(rows.map((b) => b.channel))].sort() });
  }
  return groups;
}

/** Dollars as typed ("$90,000", "1,250.5") in cents; null for anything that is not an amount. */
export const moneyCents = (text: string): number | null => toCents(text.replace(/[$,\s]/g, ""));

/** Cents as the field shows them again: "90,000", or "1,250.50" with cents. */
export const dollarsText = (cents: number): string =>
  (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 });
