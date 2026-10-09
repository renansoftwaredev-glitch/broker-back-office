// The claims check for copy a funding or credit-repair client reads (spec §11 rules 10 to 12; CD G9; CR §6.4): no promise of funding,
// approval, results or a score change, no government tie, nothing that misstates cancellation, and no "AI" or tool name. Text is folded
// first (modules.ts), so a fullwidth letter or a hidden zero-width space cannot slip a word through. Pure: client pages may import it.
import { fold, normalise } from "@/lib/proposals/modules";

// Rule 12's list. Services the client uses directly (SmartCredit, lenders, the payment page) may be named, so they are not here.
export const TOOL_WORDS = ["AI", "artificial intelligence", "Claude", "Anthropic", "GPT", "chatbot", "GoHighLevel", "HighLevel", "Supabase", "Vercel", "CRM"] as const;

// What the facts behind this copy support: a lender's own document says "pre-approved"; the client's fee policy really has no upfront fee;
// the product is a card, so "loan" and "line of credit" would misname it.
export type ClaimContext = { cardProduct?: boolean; lenderDocument?: boolean; noUpfrontPolicy?: boolean };

// A whole word or phrase: no letter or digit right before or after it.
const whole = (body: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`, "gu");

// `cased` rules read fold(text), the rest normalise(text) (lower case). `skip` names the context that allows the phrase.
type Rule = { pattern: RegExp; cased?: true; skip?: (ctx: ClaimContext) => boolean | undefined; why: string };

const RULES: readonly Rule[] = [
  { pattern: whole("guarantee(?:s|d|ing)?"), why: "promises a result. Remove it." },
  { pattern: whole("pre[-\\s]*approved"), skip: (ctx) => ctx.lenderDocument, why: "can be used only when a lender's document says so." },
  { pattern: whole("no\\s+up[-\\s]*front\\s+fees?|nothing\\s+up[-\\s]*front"), skip: (ctx) => ctx.noUpfrontPolicy, why: "can be used only when the fee policy says so." },
  { pattern: whole("loans?|lines?\\s+of\\s+credit"), skip: (ctx) => !ctx.cardProduct, why: "misnames a card product." },
  {
    pattern: whole("(?:improv(?:e|es|ed|ing)|rais(?:e|es|ed|ing)|increas(?:e|es|ed|ing)|boost(?:s|ed|ing)?)\\s+your\\s+(?:\\p{L}+\\s+){0,2}?scores?"),
    why: "promises a score change. Remove it.",
  },
  {
    // Phrases only: a bare "government" is fine ("a government ID").
    pattern: whole(
      "government[-\\s]+(?:programs?|backed|approved|agency|agencies)|federal\\s+programs?|sba[-\\s]+approved|approved\\s+by\\s+the\\s+sba|affiliated\\s+with\\s+the\\s+(?:sba|government)",
    ),
    why: "suggests a government tie. Remove it.",
  },
  { pattern: whole("too\\s+late\\s+to\\s+cancel"), why: "misstates the right to cancel. Remove it." },
  { pattern: whole("(?:remov|delet)(?:e|es|ed|ing)\\s+accurate"), why: "promises to remove accurate items. Remove it." },
  // "AI" in capitals only, so "said", "paid" and "Aidan" pass; every other tool word in any case.
  { pattern: whole("AI"), cased: true, why: "names a tool. Client copy names only the business." },
  {
    pattern: whole(TOOL_WORDS.filter((word) => word !== "AI").map((word) => word.toLowerCase().replaceAll(" ", "\\s+")).join("|")),
    why: "names a tool. Client copy names only the business.",
  },
];

// One plain message per problem, naming the phrase as found; [] when the copy is clean.
export function claimProblems(text: string, ctx: ClaimContext = {}): string[] {
  const folded = fold(text);
  const lower = normalise(text);
  const problems = new Set<string>();
  for (const rule of RULES) {
    if (rule.skip?.(ctx)) continue;
    for (const match of (rule.cased ? folded : lower).matchAll(rule.pattern)) problems.add(`"${match[0].replace(/\s+/g, " ")}" ${rule.why}`);
  }
  return [...problems];
}
