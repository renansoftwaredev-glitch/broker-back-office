// Task AIO-1 Part B (B11): what each call summary also says about the call: why they called (intent, one of a fixed list), how urgent
// (low, normal, urgent) and whether someone must get back to them (follow_up). The model is asked for each (step.ts, kind "call"); code
// checks each against its list and drops anything else, never guessing (callFields). call_transcripts keeps them (its checks are the same
// lists); the call card shows them and the monthly results email counts the month's calls by intent and its urgent ones. Pure.

/** The reasons a caller has, in the words staff and the results email read. */
export const CALL_INTENTS = {
  book: "Book a visit",
  change_booking: "Change or cancel a booking",
  quote: "Price or estimate",
  apply: "Apply, or ask about an application", // fix round 1 (correctness M3): a funding client's callers
  question: "A question",
  problem: "A problem or complaint",
  billing: "A bill or payment",
  sales: "Someone selling to the business",
  other: "Something else",
} as const;
export type CallIntent = keyof typeof CALL_INTENTS;
export const CALL_URGENCIES = ["low", "normal", "urgent"] as const;
export type CallUrgency = (typeof CALL_URGENCIES)[number];
export type CallFields = { intent: CallIntent | null; urgency: CallUrgency | null; follow_up: boolean | null };

const URGENCY_WORDS: Record<CallUrgency, string> = { low: "Low", normal: "Normal", urgent: "Urgent" };

/** The three fields of a model's answer, each kept only when it is exactly one of its list's values. */
export function callFields(raw: unknown): CallFields {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    intent: typeof r.intent === "string" && Object.hasOwn(CALL_INTENTS, r.intent) ? (r.intent as CallIntent) : null,
    urgency: CALL_URGENCIES.find((u) => u === r.urgency) ?? null,
    follow_up: typeof r.follow_up === "boolean" ? r.follow_up : null,
  };
}

/** The call card's lines for the fields that are there, in order: Reason, Urgency, Follow-up. */
export function callFieldLines(f: Partial<Record<keyof CallFields, unknown>>): { label: string; value: string }[] {
  const { intent, urgency, follow_up } = callFields(f);
  return [
    ...(intent ? [{ label: "Reason", value: CALL_INTENTS[intent] }] : []),
    ...(urgency ? [{ label: "Urgency", value: URGENCY_WORDS[urgency] }] : []),
    ...(follow_up === null ? [] : [{ label: "Follow-up", value: follow_up ? "Needed" : "Not needed" }]),
  ];
}
