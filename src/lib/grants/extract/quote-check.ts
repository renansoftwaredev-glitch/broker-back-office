// Grant intelligence Task 7 (spec §7.2 step 4): which proposed facts are kept. A fact stays only when its quote is in the document's text
// once whitespace and case are folded; the pages are searched joined in order, so a quote that runs from one page onto the next is found,
// and its page is the one where it starts (never the model's word). Dropped and counted as unsupported: a quote not found, one under 12
// characters or of one word once folded (too short to back a fact, T7-k), a blank or over-long claim or quote, and one the table cannot
// store (a NUL). A fact whose claim, value or quote holds an ID number is withheld (never saved, counted apart, spec §4.2.1, T7-l). A typed
// value that fails its key's schema, or that the table would refuse, makes the fact a free claim with no value. Pure.
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import type { PageText } from "./text";

type Proposed = { field_key: FactKey | null; claim: string; value: unknown; quote: string; confidence: number };
export type KeptFact = { field_key: FactKey | null; claim: string; value: unknown; quote: string; page: number; confidence: number };

const CLAIM_MAX = 1_000; // grant_facts.claim
const QUOTE_MAX = 2_000; // grant_facts.quote
const QUOTE_MIN = 12; // [A] T7-k: characters, after folding, and at least 2 words
const VALUE_MAX = 16_000; // grant_facts.value is at most 16,384 bytes; well under it in characters too
const fold = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

// T7-l: an SSN (ddd-dd-dddd or 9 digits in a row), an EIN (dd-ddddddd), a UEI-like token (12 capital letters or digits, both kinds), or
// any 8 or more digits in a row. Only the dashes listed count as separators.
const ID_NUMBER = [/\b\d{3}-\d{2}-\d{4}\b/, /\b\d{2}-\d{7}\b/, /\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{12}\b/, /\d{8,}/];
const holdsId = (text: string) => ID_NUMBER.some((pattern) => pattern.test(text));
// the strings inside a value (its numbers are checked by the key's schema: cents and counts are not ID numbers)
const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
// a value written as JSON text, read as what it says; text that is not JSON stays as it is
function asJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

// the value as its key's schema reads it: the JSON it says, else the text as it came (a bare word, or digits a string key takes, T7-n);
// not ok when neither fits or the table would refuse it (no value, a NUL, too big)
function typed(key: FactKey, value: unknown): { ok: true; value: unknown } | { ok: false } {
  const schema = FACT_CATALOGUE[key].schema;
  const json = asJson(value);
  for (const candidate of json === value ? [value] : [json, value]) {
    const parsed = schema.safeParse(candidate);
    if (!parsed.success || parsed.data === null || parsed.data === undefined) continue;
    const stored = JSON.stringify(parsed.data);
    if (!stored.includes("\\u0000") && stored.length <= VALUE_MAX) return { ok: true, value: parsed.data };
  }
  return { ok: false };
}

export function checkQuotes(facts: readonly Proposed[], pages: readonly PageText[]): { kept: KeptFact[]; unsupported: number; withheld: number } {
  // the folded pages joined by one space, and where each starts (a page with no text adds nothing)
  const starts: { page: number; at: number }[] = [];
  let joined = "";
  for (const p of pages) {
    const text = fold(p.text);
    if (!text) continue;
    if (joined) joined += " ";
    starts.push({ page: p.page, at: joined.length });
    joined += text;
  }
  const kept: KeptFact[] = [];
  let unsupported = 0;
  let withheld = 0;
  for (const fact of facts) {
    // runAiStructured sends "<" as <, so a quote may come back with it written that way
    const quote = fact.quote.replaceAll("\\u003c", "<").trim();
    const claim = fact.claim.trim();
    const value = fact.field_key === null ? { ok: false as const } : typed(fact.field_key, fact.value);
    // what the model wrote and what would be saved (9 bare digits saved as a name's text are checked too)
    if ([claim, quote, ...strings(asJson(fact.value)), ...(value.ok ? strings(value.value) : [])].some(holdsId)) {
      withheld++;
      continue;
    }
    const folded = fold(quote);
    const at = folded.length >= QUOTE_MIN && folded.includes(" ") ? joined.indexOf(folded) : -1;
    if (at < 0 || !claim || claim.length > CLAIM_MAX || quote.length > QUOTE_MAX || `${claim}${quote}`.includes("\u0000")) {
      unsupported++;
      continue;
    }
    kept.push({
      field_key: value.ok ? fact.field_key : null,
      claim,
      value: value.ok ? value.value : null,
      quote,
      page: starts.findLast((start) => start.at <= at)!.page,
      confidence: Math.min(1, Math.max(0, Number.isFinite(fact.confidence) ? fact.confidence : 0)),
    });
  }
  return { kept, unsupported, withheld };
}
