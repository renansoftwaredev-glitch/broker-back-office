// Grant intelligence Task 7 (spec §7.2 step 4): which proposed facts are kept. A fact stays only when its quote is in the document's text
// once whitespace and case are folded; the pages are searched joined in order, so a quote that runs from one page onto the next is found,
// and its page is the one where it starts (never the model's word). A quote not found, a blank one, or a claim or quote too long to store
// is dropped and counted as unsupported. A typed value that fails its key's schema makes the fact a free claim with no value. Pure.
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import type { PageText } from "./text";

type Proposed = { field_key: FactKey | null; claim: string; value: unknown; quote: string; confidence: number };
export type KeptFact = { field_key: FactKey | null; claim: string; value: unknown; quote: string; page: number; confidence: number };

const CLAIM_MAX = 1_000; // grant_facts.claim
const QUOTE_MAX = 2_000; // grant_facts.quote
const fold = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

// the value as its key's schema reads it: JSON text parsed (a bare word stays the string it is), or null when it does not fit
function typed(key: FactKey, value: unknown): { ok: true; value: unknown } | { ok: false } {
  let candidate = value;
  if (typeof value === "string") {
    try {
      candidate = JSON.parse(value);
    } catch {
      candidate = value;
    }
  }
  const parsed = FACT_CATALOGUE[key].schema.safeParse(candidate);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}

export function checkQuotes(facts: readonly Proposed[], pages: readonly PageText[]): { kept: KeptFact[]; unsupported: number } {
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
  for (const fact of facts) {
    // runAiStructured sends "<" as <, so a quote may come back with it written that way
    const quote = fact.quote.replaceAll("\\u003c", "<").trim();
    const claim = fact.claim.trim();
    const at = quote ? joined.indexOf(fold(quote)) : -1;
    if (at < 0 || !claim || claim.length > CLAIM_MAX || quote.length > QUOTE_MAX) {
      unsupported++;
      continue;
    }
    const page = starts.findLast((start) => start.at <= at)!.page;
    const value = fact.field_key === null ? { ok: false as const } : typed(fact.field_key, fact.value);
    kept.push({
      field_key: value.ok ? fact.field_key : null,
      claim,
      value: value.ok ? value.value : null,
      quote,
      page,
      confidence: Math.min(1, Math.max(0, Number.isFinite(fact.confidence) ? fact.confidence : 0)),
    });
  }
  return { kept, unsupported };
}
