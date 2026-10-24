// Which Trifecta modules a proposal may count. Only `live` modules are priced or counted as replaced; a planned module is shown
// as planned or hidden (spec §6). This file is imported by client components, so it must not touch the file system: the check
// that a live entry's evidence is real lives in module-evidence.ts.

export const MODULE_KEYS = Object.freeze([
  "crm", "automations", "inbox", "ai_agents", "campaigns", "attribution", "website_forms", "calendar", "billing", "integrations",
  "courses", "communities", "affiliates", "online_store", "gift_cards", "lender_hub", "white_label",
] as const);
export type ModuleKey = (typeof MODULE_KEYS)[number];

// `roadmap` names what ships the module, in words a prospect reads ("Coming with the AI receptionist"): never an internal roadmap number
// or phase label such as "(F)".
// `ghl` only seeds the plan defaults (src/lib/plans/setup.ts, plans spec §4.1): `included` when GoHighLevel includes it for every
// sub-account (GR §6, so every plan includes it; core keys carry it too), `ai` when it is part of GoHighLevel's paid AI Employee (GR §7, so
// both AI tiers include it), `extra` when it is beyond what GoHighLevel offers a sub-account (a paid add-on). GR is
// .superpowers/sdd/2026-10-09-automation-engine/ghl-providers-research.md; each entry's comment names its section.
export type ModuleEntry = Readonly<{
  name: string;
  roadmap: string;
  status: "live" | "planned";
  delivered_on: "trifecta" | "managed_stack" | null;
  evidence: string | null;
  ghl: "included" | "ai" | "extra";
}>;
export type ModuleRegistry = Readonly<Record<ModuleKey, ModuleEntry>>;

const registry: Record<ModuleKey, ModuleEntry> = {
  // Core. GR §6 "CRM and pipelines", "unlimited contacts and unlimited users".
  crm: { name: "CRM and pipelines", roadmap: "the core CRM", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/pipelines/page.tsx", ghl: "included" },
  // Core. GR §6 "workflow automation"; FR62. Live with the automation engine's Workflows page (Ruling EN366).
  automations: { name: "Workflows and automations", roadmap: "the automation engine", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/workflows/(list)/page.tsx", ghl: "included" },
  // GR §6 "unified conversations"; FR66. Live with the Conversations inbox (Task R4a-1; Ruling EN366).
  inbox: { name: "Conversations inbox and texting", roadmap: "the conversations inbox", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/conversations/page.tsx", ghl: "included" },
  // GR §7 AI Employee: Voice and Conversation AI.
  ai_agents: { name: "AI receptionist", roadmap: "the AI receptionist", status: "planned", delivered_on: null, evidence: null, ghl: "ai" },
  // GR §6 "reputation management"; reminders and follow-up run on "workflow automation".
  campaigns: { name: "Reminders, follow-up and review campaigns", roadmap: "campaigns", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // Not in GR §6's list; FR64 and pricing.md §4 put basic reports in every package.
  attribution: { name: "Lead-source tracking and reports", roadmap: "reporting and attribution", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // GR §6 "website and funnel builder", "domain management", "forms, surveys and quizzes".
  website_forms: { name: "Website and intake forms", roadmap: "website and intake forms", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // GR §6 "booking calendars". Live with the Calendar page and Book from the record (Task R5a-3).
  calendar: { name: "Calendar and booking", roadmap: "calendar and booking", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/calendar/page.tsx", ghl: "included" },
  // GR §6 "payments and invoicing"; FR66. Live with invoices, payment links and subscriptions (Ruling EN366).
  billing: { name: "Memberships and billing", roadmap: "memberships and billing", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/invoices/page.tsx", ghl: "included" },
  // GR §6 "API access" [A: the module is wider than API access].
  integrations: { name: "Connections to your other tools", roadmap: "vendor integrations", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // FR79 (FR67 overrides its Q1): GoHighLevel includes these for every account, so every plan includes them when they ship. Names [A], R3.
  // GR §6 "courses".
  courses: { name: "Courses and membership content", roadmap: "courses and membership content", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // GR §6 "communities".
  communities: { name: "Communities", roadmap: "communities", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // GR §6's client portal "affiliate features".
  affiliates: { name: "Affiliate manager", roadmap: "the affiliate manager", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // FR79.
  online_store: { name: "Online store", roadmap: "the online store", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // FR79.
  gift_cards: { name: "Gift cards", roadmap: "gift cards", status: "planned", delivered_on: null, evidence: null, ghl: "included" },
  // Shipped with the funding work's lender phase (F2, Funding Task 25). Phase labels and "pack" are internal words, so they stay out of
  // `roadmap`. GoHighLevel has no lender side.
  lender_hub: { name: "Lender matching, submissions and commissions", roadmap: "lender matching", status: "live", delivered_on: "trifecta", evidence: "src/lib/funding/match.ts", ghl: "extra" },
  // Beyond what GoHighLevel includes for a sub-account (FR67, FR74). Its add-on price is seeded in DEFAULT_SETUP (FR81 decision 16); no
  // plan includes it, and it cannot be taken before the white-label pull request makes it live.
  white_label: { name: "White-label: your brand and web address in the app", roadmap: "white-label per client", status: "planned", delivered_on: null, evidence: null, ghl: "extra" },
};
for (const entry of Object.values(registry)) Object.freeze(entry);

// A status changes only in the pull request that ships the module (spec §6), and that pull request edits this object by hand:
// it is frozen, so nothing can change it at run time. A service delivered today on GoHighLevel (Decision 2) is
// `status: "live"`, `delivered_on: "managed_stack"` and `evidence: "docs/offers/starter/delivery-stack.md#Tested: <what>"`, a heading
// that records the internal test with one real client (see evidenceProblem). Text-back may be offered (TEXT_BACK_CLEARED).
export const MODULES: ModuleRegistry = Object.freeze(registry);

// Missed-call text-back is available (Task 93, Ruling EN179: Renan, "dont block anything due to lawyers stuff"; the question stays in the
// lawyer packet). The switch stays so a proposal can be held again in one line if that answer ever says no.
export const TEXT_BACK_CLEARED = true;
export const TEXT_BACK_MESSAGE = "Missed-call text-back is on hold.";

// Text is normalised before it is matched, so a lookalike cannot slip through: NFKC (non-breaking and fullwidth hyphens become
// plain ones), then every default-ignorable code point is deleted (soft hyphen, combining grapheme joiner, Mongolian vowel
// separator, zero-width and directional marks, bidi embeddings, overrides and isolates, the Arabic letter mark, invisible operators,
// variation selectors, byte order mark, Hangul fillers, tag characters), then every dash is read as "-", then lower case. All written
// as escapes, so none is hidden in this source.
// `fold` is every step but the last, for a match that must keep case (the funding claims check reads "AI" in capitals).
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
const DASHES = /[\u058A\u05BE\u2010-\u2015\u2212\u2E3A\u2E3B\u301C\u30A0\uFE58\uFE63\uFF0D]/g;
export const fold = (text: string): string => text.normalize("NFKC").replace(INVISIBLE, "").replace(DASHES, "-");
export const normalise = (text: string): string => fold(text).toLowerCase();

// "text-back", "textback", "text_back", "text/back", "texted back", "texts back", "texting back", and "text" then up to three
// words then "back" ("text the caller back"). No letter may come right before "text" (so "context back" is out) or right after
// "back" (so "backed" is out). It over-matches a sentence like "text and call back" or "text. Back at nine"; that is the safe
// side, and the false block is fixed by rewording.
const TEXT_BACK_PATTERN = /(?<![a-z])text(?:s|ed|ing)?(?:[\s_./-]+[a-z0-9']+){0,3}?[\s_./-]*back(?![a-z])/;
export const TEXT_BACK = Object.freeze({ test: (text: string): boolean => TEXT_BACK_PATTERN.test(normalise(text)) });

// True when `keys` is not empty and every key is live.
export const isLive = (registry: ModuleRegistry, keys: readonly ModuleKey[]): boolean => keys.length > 0 && keys.every((key) => registry[key].status === "live");

export const moduleStatusText = (entry: ModuleEntry): string =>
  entry.status === "planned" ? `Coming with ${entry.roadmap}` : entry.delivered_on === "managed_stack" ? "Live (managed stack)" : "Live";
