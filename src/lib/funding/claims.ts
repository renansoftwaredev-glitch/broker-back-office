// The claims check for copy a funding or credit-repair client reads (spec §11 rules 10 to 12; CD G9; CR §6.4): no promise of funding,
// approval, results or a score change, no government tie, nothing that misstates cancellation, and no "AI" or tool name. Text is folded
// first (modules.ts), so a fullwidth letter or a hidden zero-width space cannot slip a word through. Pure: client pages may import it.
// ponytail: look-alike letters from other scripts (Cyrillic U+0410, Greek U+0399 for Latin "A", "I") still pass, because NFKC does not map
// them. Upgrade path: fold the text through a UTS #39 confusables skeleton map before matching.
import { fold, normalise } from "@/lib/proposals/modules";

// Rule 12's list (FR13). Services the client uses directly (SmartCredit, lenders, the payment page) may be named, so they are not here.
export const TOOL_WORDS = ["AI", "A.I.", "artificial intelligence", "Claude", "Anthropic", "ChatGPT", "GPT", "OpenAI", "Gemini", "Copilot", "chatbot",
  "GoHighLevel", "HighLevel", "Supabase", "Vercel", "CRM"] as const;

// How each word is matched in any case. Parts people write apart may be split by spaces or hyphens ("chat bot", "Chat GPT", "Open AI",
// "Go High Level", "artificial-intelligence"); "Copilot" and "HighLevel" stay joined, so "co-pilot" and "a high level of service" pass.
// The record type makes a new TOOL_WORDS entry a compile error until it has a spelling here. "AI" and "A.I." are the cased rule below.
const SPELLINGS: Record<Exclude<(typeof TOOL_WORDS)[number], "AI" | "A.I.">, string> = {
  "artificial intelligence": "artificial[-\\s]*intelligence",
  Claude: "claude",
  Anthropic: "anthropic",
  ChatGPT: "chat[-\\s]*gpt",
  GPT: "gpt",
  OpenAI: "open[-\\s]*ai",
  Gemini: "gemini",
  Copilot: "copilot",
  chatbot: "chat[-\\s]*bot",
  GoHighLevel: "go[-\\s]*high[-\\s]*level",
  HighLevel: "highlevel",
  Supabase: "supabase",
  Vercel: "vercel",
  CRM: "crm",
};

// What the facts behind this copy support: a lender's own document says "pre-approved"; the client's fee policy really has no upfront fee;
// the product is a card, so "loan" and "line of credit" would misname it.
export type ClaimContext = { cardProduct?: boolean; lenderDocument?: boolean; noUpfrontPolicy?: boolean };

// A whole word or phrase: no letter or digit right before it, and nothing in `after` right after it. The tool rules pass letters only,
// so "GPT4o" and "AI4" are caught.
const whole = (body: string, after = "\\p{L}\\p{N}") => new RegExp(`(?<![\\p{L}\\p{N}])(?:${body})(?![${after}])`, "gu");

// `cased` rules read fold(text), the rest normalise(text) (lower case) once LENDER_NAME is dropped. `skip` names the context that
// allows the phrase.
type Rule = { pattern: RegExp; cased?: true; skip?: (ctx: ClaimContext) => boolean | undefined; why: string };

const TOOL = "names a tool. Client copy names only the business.";

const START = "(?<![\\p{L}\\p{N}])";
const END = "(?![\\p{L}\\p{N}])";
// The noun after the word "personal": "personal guarantee(s)", "personal guaranty", "personal guaranties"; not "impersonal guarantee"
// and not "personal guaranteed approval".
const PERSONAL_NOUN = `(?<=${START}personal[-\\s]+)guarant(?:ee|y|ees|ies)${END}`;
// The noun phrase "guarantee fee(s)" or "guaranty fee(s)" ("the SBA guarantee fee is 3.5%"), never the verb: not right after a subject
// pronoun ("we guarantee fees will be lower", "they guarantee fees drop") (FR15b).
const FEE_NOUN = `(?<!${START}(?:i|we|you|they|he|she|it)\\s+)guarant(?:ee|y)\\s+fees?${END}`;
// FR16: a lender's name is not a promise. "Guaranty" capitalized before a capitalized word ("Guaranty Bank", "Guaranty Business
// Credit") is dropped before the any-case rules read the text; "a guaranty of approval" is still refused.
const LENDER_NAME = /(?<![\p{L}\p{N}])Guaranty(?=\s+\p{Lu})/gu;

const RULES: readonly Rule[] = [
  {
    // FR12, FR15: every form of "guarantee" or "guaranty" promises a result, except two nouns: a personal guarantee (a lender's
    // requirement) and a guarantee or guaranty fee (a fee's name).
    pattern: whole(`(?!${PERSONAL_NOUN})(?!${FEE_NOUN})guarant(?:ee(?:s|d|ing)?|y|ies|ied)`),
    why: "promises a result. Remove it.",
  },
  { pattern: whole("pre[-\\s]*approv(?:ed|als?)"), skip: (ctx) => ctx.lenderDocument, why: "can be used only when a lender's document says so." },
  { pattern: whole("no\\s+up[-\\s]*front\\s+fees?|nothing\\s+up[-\\s]*front"), skip: (ctx) => ctx.noUpfrontPolicy, why: "can be used only when the fee policy says so." },
  { pattern: whole("loans?|lines?\\s+of\\s+credit"), skip: (ctx) => !ctx.cardProduct, why: "misnames a card product." },
  {
    // Up to two words between "your" and "score", either apostrophe: "your business's credit score".
    pattern: whole("(?:improv(?:e|es|ed|ing)|rais(?:e|es|ed|ing)|increas(?:e|es|ed|ing)|boost(?:s|ed|ing)?)\\s+your\\s+(?:[\\p{L}'\u2019]+\\s+){0,2}?scores?"),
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
  // "AI", "A.I.", "A-I" and "AIs" in capitals only, so "said", "paid" and "Aidan" pass; every other tool word in any case, plural too.
  // ponytail: initials ("A.I. Smith") and schedule names ("Schedule A-I") are refused too, and get reworded. A check that knows
  // names and form labels is the upgrade, if client copy ever needs them.
  { pattern: whole("A(?:\\.I\\.?|-I|Is?)", "\\p{L}"), cased: true, why: TOOL },
  { pattern: whole(`(?:${Object.values(SPELLINGS).join("|")})s?`, "\\p{L}"), why: TOOL },
];

// One plain message per problem, naming the phrase as found; [] when the copy is clean.
export function claimProblems(text: string, ctx: ClaimContext = {}): string[] {
  const folded = fold(text);
  const lower = normalise(folded.replace(LENDER_NAME, ""));
  const problems = new Set<string>();
  for (const rule of RULES) {
    if (rule.skip?.(ctx)) continue;
    for (const match of (rule.cased ? folded : lower).matchAll(rule.pattern)) problems.add(`"${match[0].replace(/\s+/g, " ")}" ${rule.why}`);
  }
  return [...problems];
}

// Ruling EN405: software vendors an outside source may not name, beside TOOL_WORDS: the vendors our prospect-facing pack research cites and
// the catalog's best-known tools. HomeAdvisor is a lead marketplace, not software, so it may be cited. The internal funding pack's Heron
// Data sources are never offered to a prospect (loadRoiPacks drops internal packs), so Heron Data is not here.
// ponytail: a list, so a vendor not on it passes. tests/unit/packs/content.test.ts runs every prospect-visible pack source through
// outsideSourceNamesTool; add a vendor here when the research cites a new one.
export const VENDOR_WORDS = ["Zenoti", "Invoca", "KeepMe", "CallRail", "SchedulingKit", "Gymdesk", "ABC Fitness", "Clio", "Roofr", "RoofLink",
  "Toast", "ezCater", "ainora", "PupPilot", "Kemtai", "GrowthSpree", "HubSpot", "Podium", "Birdeye", "ServiceTitan",
  "Housecall Pro", "Jobber", "Calendly", "Mailchimp", "RingCentral", "Dialpad", "Mindbody", "Vagaro"] as const;
const VENDOR = new RegExp(whole(VENDOR_WORDS.map((w) => w.toLowerCase().replace(/ /g, "[-\\s]*")).join("|")).source, "u");

/** Task RXa-2 (spec rx §8.3): whether text names one of VENDOR_WORDS, in any case (the receptionist adds its own speech vendors). */
export const vendorProblem = (text: string) => VENDOR.test(normalise(text));

/**
 * Rulings EN374 and EN405, one check for the proposal and the audit report: true when an OUTSIDE source a prospect can read (a pack's
 * benchmark, or the evidence behind an estimate) names AI, a tool or a software vendor, in its name or its address. The address is also
 * read word by word in capitals, so "keepme.ai" is caught. Never used on the prospect's own site or on what we observed there, nor on a
 * catalog price of the prospect's own tool: pricing their current software is the audit's job, and "AI" in a product's name is its name.
 */
export function outsideSourceNamesTool(ref: { name: string; url: string | null }): boolean {
  const url = ref.url ?? "";
  const words = url.split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ").toUpperCase();
  return claimProblems(`${ref.name} ${url}`).length > 0 || claimProblems(words).length > 0 || vendorProblem(`${ref.name} ${url}`);
}
