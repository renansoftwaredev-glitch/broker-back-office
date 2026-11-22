// The content gate for outgoing messages (spec 5, gate 8), in plain TypeScript: no server imports, no database.
// - contentCheck reads the RENDERED text: a card number or SSN, Reg Z credit terms in marketing, a promise of revenue.
// - clientCopyProblem reads the step's AUTHORED text, placeholders unfilled (EF7), for a status-only client. It never sees rendered output,
//   so a contact or business called "Claude" never blocks a message. F's own templates go through F's messageProblems instead.
// The claims rules and the card/SSN check are F's (src/lib/funding): one list, one Luhn (EF31).
import { claimProblems } from "@/lib/funding/claims";
import { findSensitive } from "@/lib/funding/sensitive";
import { fold, normalise } from "@/lib/proposals/modules";
import { firstSmsText } from "./first-sms";

// Clients whose customers get status updates only (F rule 14). The SQL twin is private.status_only_sms (Task 5); content.test.ts reads
// the newest migration that defines it and fails if the two lists differ.
export const STATUS_ONLY_PACKS = ["funding", "credit-repair"] as const;
export const isStatusOnly = (packKey: string | null): boolean => packKey !== null && (STATUS_ONLY_PACKS as readonly string[]).includes(packKey);
// Ruling EN962 (F2-N): a status-only pack that may not use Twilio for texts, calls or numbers: every one but funding, so credit repair today
// (its texts go through GoHighLevel only, gate 2a). Funding accounts are Trifecta's own and may. The SQL twin is private.twilio_off.
export const twilioOff = (packKey: string | null): boolean => isStatusOnly(packKey) && packKey !== "funding";
// Ruling EN970 (F2-P): a funding client of Trifecta's own agency (`own`: the database's private.is_own_agency_client, read on the server by
// src/lib/clients/own-agency.ts; never a demo agency, nobody while own_agency_id is unset) gets AI help, its workflow's own texts and the
// small money items. Credit repair keeps every limit, ours too. SQL twin: private.own_funding_client.
export const ownFunding = (packKey: string | null, own: boolean): boolean => own && packKey === "funding";
// No AI for a status-only client but our own funding client (SQL twin: private.ai_off).
export const aiOff = (packKey: string | null, own: boolean): boolean => isStatusOnly(packKey) && !ownFunding(packKey, own);

// A card number that passes Luhn, or an SSN (F's findSensitive), read on folded text (EN41): fullwidth digits, en-dash separators and
// hidden zero-width characters are the same number to the customer, so no card number or SSN reaches any message.
export const hasCardNumber = (text: string): boolean => findSensitive(fold(text)) !== null;

// [A] Reg Z (12 CFR 1026.24) trigger terms, marketing only (CH 9): an amount per month, a number of payments, a down payment, a finance
// charge, a number of months of financing. Run on normalised (folded, lower case) text.
// ponytail: a number of payments is matched in digits ("12 payments"), not in words ("twelve payments").
const REG_Z_TERMS: readonly RegExp[] = [
  /\$\s?\d[\d,.]*\s*(\/|per|a)\s*mo(nth)?\b/i,
  /\b\d+\s+(?:(?:monthly|weekly|biweekly|bi-weekly|equal|easy|quarterly)\s+)?payments?\b/i,
  /\bdown[-\s]*payments?\b/i,
  /\bfinance\s+charges?\b/i,
  /\bmonths?\s+(?:of\s+)?financing\b/i,
];

// [A] CW rule 4: a promise of results. "Near" is the same sentence, within 60 characters, in either order. A period inside a number
// ("20.5%") does not end the sentence.
const GUARANTEE = "\\bguarant(?:ee(?:s|d|ing)?|y|ies|ied)\\b";
const RESULT = "\\b(?:revenue|jobs?|leads?|sales?|savings?)\\b";
const NEAR = "(?:[^.!?;]|\\.(?=\\d)){0,60}?";
const REVENUE_PROMISES: readonly RegExp[] = [
  new RegExp(`${GUARANTEE}${NEAR}${RESULT}`, "i"),
  new RegExp(`${RESULT}${NEAR}${GUARANTEE}`, "i"),
  /\bdouble\s+your\b/i,
  /\bwe(?:\s+will|['’]ll)\s+make\s+you\b/i,
];

const anyMatch = (patterns: readonly RegExp[], text: string) => patterns.some((pattern) => pattern.test(text));

export type ContentCheck = { ok: true; text: string } | { ok: false; code: "CARD_NUMBER" | "REG_Z_TERM" | "REVENUE_PROMISE" };

// The first problem wins: card number, then Reg Z (marketing only), then a revenue promise (every purpose). A first SMS then gets the
// business name in front when the text lacks it and the opt-out line at the end when the text lacks "reply stop" (Twilio, CH 2). Both are
// added after the checks, so the business name is never read as copy.
export function contentCheck(
  text: string,
  opts: { channel: "sms" | "email"; purpose: "marketing" | "transactional" | "internal"; firstSms: boolean; businessName: string },
): ContentCheck {
  if (hasCardNumber(text)) return { ok: false, code: "CARD_NUMBER" };
  const folded = normalise(text);
  if (opts.purpose === "marketing" && anyMatch(REG_Z_TERMS, folded)) return { ok: false, code: "REG_Z_TERM" };
  if (anyMatch(REVENUE_PROMISES, folded)) return { ok: false, code: "REVENUE_PROMISE" };
  if (opts.channel !== "sms" || !opts.firstSms) return { ok: true, text };
  return { ok: true, text: firstSmsText(text, opts.businessName) }; // the composer's counter uses the same rule (Task R4a-2)
}

// "{{key}}" tokens are names of values, not copy: a key such as {{event.crm_id}} is not a tool word. Malformed ones are refused elsewhere.
const PLACEHOLDER = /\{\{[^{}]*\}\}/g;

// For a status-only client's customer message: the step's own text, before any placeholder is filled. Any claim, "AI", tool or CRM name
// (F rules 11 and 12) is a problem.
export function clientCopyProblem(authored: string): "CLIENT_COPY_CLAIM" | null {
  return claimProblems(authored.replace(PLACEHOLDER, " ")).length > 0 ? "CLIENT_COPY_CLAIM" : null;
}
