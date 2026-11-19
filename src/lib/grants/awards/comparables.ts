// Phase 3 Task 34 (spec §9.3): the comparable award records for one customer. Rules first: every award linked to the grant, ordered by five
// tiers (an exact link, the customer's recipient type, an amount near the request, the same state, then shared project words and the
// newest), and the first COMPARABLES_MAX taken. No tier is a filter: a lower tier fills in when the higher ones run out. Each award's rule
// names the tiers it met, for grant_strategy_briefs.awards_used and the page. Comparables are examples: no share or count is ever computed
// over them (C2). Pure.
import type { RecipientClass } from "./normalized";

export const COMPARABLES_MAX = 20; // [A] spec §6.7

export type ComparableCandidate = {
  award_id: number; match_level: "exact" | "program"; recipient_classes: RecipientClass[]; amount_obligated_cents: number | null;
  recipient_state: string | null; title: string | null; keywords: string[]; award_date: string | null;
};

// shortcut: shared words of four or more letters stand in for Postgres full-text rank (no stemming); move the rank to ts_rank in SQL if
// the order within a tier needs it
const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);

export function selectComparables(
  candidates: readonly ComparableCandidate[],
  customer: { recipientClass: RecipientClass | null; desiredAmountCents: number | null; state: string | null; text: string },
  max = COMPARABLES_MAX,
): { award_id: number; rule: string }[] {
  const wanted = wordsOf(customer.text);
  const desired = customer.desiredAmountCents;
  const rows = candidates.map((c) => {
    const amount = c.amount_obligated_cents;
    const exact = c.match_level === "exact";
    // an award with no class is never assumed to match
    const sameClass = customer.recipientClass !== null && c.recipient_classes.includes(customer.recipientClass);
    // half to double the request; a de-obligated (negative) amount is never near
    const near = desired !== null && desired > 0 && amount !== null && amount * 2 >= desired && amount <= desired * 2;
    const sameState = customer.state !== null && c.recipient_state === customer.state;
    const tiers = (exact ? 8 : 0) + (sameClass ? 4 : 0) + (near ? 2 : 0) + (sameState ? 1 : 0); // tiers 1 to 4, in order, as one number
    const shared = [...wordsOf(`${c.title ?? ""} ${c.keywords.join(" ")}`)].filter((w) => wanted.has(w)).length;
    const rule = [exact ? "same notice" : "same program", sameClass && "same recipient type", near && "amount near the request", sameState && "same state"]
      .filter(Boolean).join(", ");
    return { c, tiers, shared, rule };
  });
  rows.sort((a, b) => b.tiers - a.tiers || b.shared - a.shared || (b.c.award_date ?? "").localeCompare(a.c.award_date ?? "") || a.c.award_id - b.c.award_id);
  return rows.slice(0, Math.max(0, max)).map((r) => ({ award_id: r.c.award_id, rule: r.rule }));
}
