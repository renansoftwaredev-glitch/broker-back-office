// Which Trifecta modules a proposal may count. Only `live` modules are priced or counted as replaced; a planned module is shown
// as planned or hidden (spec §6). This file is imported by client components, so it must not touch the file system: the check
// that a live entry's evidence is real lives in module-evidence.ts.

export const MODULE_KEYS = Object.freeze(["crm", "inbox", "ai_agents", "campaigns", "attribution", "website_forms", "calendar", "billing", "integrations", "lender_hub"] as const);
export type ModuleKey = (typeof MODULE_KEYS)[number];

// `roadmap` names what ships the module, in words a prospect reads ("Coming with the AI receptionist"): never an internal roadmap number
// or phase label such as "(F)".
export type ModuleEntry = Readonly<{
  name: string;
  roadmap: string;
  status: "live" | "planned";
  delivered_on: "trifecta" | "managed_stack" | null;
  evidence: string | null;
}>;
export type ModuleRegistry = Readonly<Record<ModuleKey, ModuleEntry>>;

const registry: Record<ModuleKey, ModuleEntry> = {
  crm: { name: "CRM and pipelines", roadmap: "the core CRM", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/pipelines/page.tsx" },
  inbox: { name: "Conversations inbox and texting", roadmap: "the conversations inbox", status: "planned", delivered_on: null, evidence: null },
  ai_agents: { name: "AI receptionist", roadmap: "the AI receptionist", status: "planned", delivered_on: null, evidence: null },
  campaigns: { name: "Reminders, follow-up and review campaigns", roadmap: "campaigns", status: "planned", delivered_on: null, evidence: null },
  attribution: { name: "Lead-source tracking and reports", roadmap: "reporting and attribution", status: "planned", delivered_on: null, evidence: null },
  website_forms: { name: "Website and intake forms", roadmap: "website and intake forms", status: "planned", delivered_on: null, evidence: null },
  calendar: { name: "Calendar and booking", roadmap: "calendar and booking", status: "planned", delivered_on: null, evidence: null },
  billing: { name: "Memberships and billing", roadmap: "memberships and billing", status: "planned", delivered_on: null, evidence: null },
  integrations: { name: "Connections to your other tools", roadmap: "vendor integrations", status: "planned", delivered_on: null, evidence: null },
  // Shipped with the funding work's lender phase (F2, Funding Task 25). Phase labels and "pack" are internal words, so they stay out of
  // `roadmap`.
  lender_hub: { name: "Lender matching, submissions and commissions", roadmap: "lender matching", status: "live", delivered_on: "trifecta", evidence: "src/lib/funding/match.ts" },
};
for (const entry of Object.values(registry)) Object.freeze(entry);

// A status changes only in the pull request that ships the module (spec §6), and that pull request edits this object by hand:
// it is frozen, so nothing can change it at run time. A service delivered today on GoHighLevel (Decision 2) is
// `status: "live"`, `delivered_on: "managed_stack"` and `evidence: "docs/offers/starter/delivery-stack.md#Tested: <what>"`, a heading
// that records the internal test with one real client (see evidenceProblem). Text-back stays out (TEXT_BACK_CLEARED).
export const MODULES: ModuleRegistry = Object.freeze(registry);

// Missed-call text-back appears nowhere until counsel confirms it (spec §6). Flip only with counsel's written answer.
export const TEXT_BACK_CLEARED = false;
export const TEXT_BACK_MESSAGE = "Missed-call text-back is on hold until counsel confirms it.";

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
