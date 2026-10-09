// Which Trifecta modules a proposal may count. Only `live` modules are priced or counted as replaced; a planned module is shown
// as planned or hidden (spec §6). This file is imported by client components, so it must not touch the file system: the check
// that a live entry's evidence is real lives in module-evidence.ts.

export const MODULE_KEYS = ["crm", "inbox", "ai_agents", "campaigns", "attribution", "website_forms", "calendar", "billing", "integrations"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export type ModuleEntry = Readonly<{
  name: string;
  roadmap: string;
  status: "live" | "planned";
  delivered_on: "trifecta" | "managed_stack" | null;
  evidence: string | null;
}>;
export type ModuleRegistry = Readonly<Record<ModuleKey, ModuleEntry>>;

const registry: Record<ModuleKey, ModuleEntry> = {
  crm: { name: "CRM and pipelines", roadmap: "the core CRM (#1)", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/pipelines/page.tsx" },
  inbox: { name: "Conversations inbox and texting", roadmap: "the conversations inbox (#3)", status: "planned", delivered_on: null, evidence: null },
  ai_agents: { name: "AI receptionist", roadmap: "the AI receptionist (#3)", status: "planned", delivered_on: null, evidence: null },
  campaigns: { name: "Reminders, follow-up and review campaigns", roadmap: "campaigns (#5)", status: "planned", delivered_on: null, evidence: null },
  attribution: { name: "Lead-source tracking and reports", roadmap: "reporting and attribution (#6)", status: "planned", delivered_on: null, evidence: null },
  website_forms: { name: "Website and intake forms", roadmap: "website and intake forms (#7)", status: "planned", delivered_on: null, evidence: null },
  calendar: { name: "Calendar and booking", roadmap: "calendar and booking (#8)", status: "planned", delivered_on: null, evidence: null },
  billing: { name: "Memberships and billing", roadmap: "memberships and billing (#9)", status: "planned", delivered_on: null, evidence: null },
  integrations: { name: "Connections to your other tools", roadmap: "vendor integrations (#10)", status: "planned", delivered_on: null, evidence: null },
};
for (const entry of Object.values(registry)) Object.freeze(entry);

// A status changes only in the pull request that ships the module (spec §6), and that pull request edits this object by hand:
// it is frozen, so nothing can change it at run time. A service delivered today on GoHighLevel (Decision 2) is
// `status: "live"`, `delivered_on: "managed_stack"` and `evidence: "docs/offers/starter/delivery-stack.md#Tested: <what>"`, a heading
// that records the internal test with one real client (see evidenceProblem). Text-back stays out (TEXT_BACK_CLEARED).
export const MODULES: ModuleRegistry = Object.freeze(registry);

// Missed-call text-back appears nowhere until counsel confirms it (spec §6). Flip only with counsel's written answer.
export const TEXT_BACK_CLEARED = false;

// Text is normalised before it is matched, so a lookalike cannot slip through: NFKC (non-breaking and fullwidth hyphens become
// plain ones), zero-width characters dropped, every dash and the soft hyphen read as "-", then lower case.
const normalise = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/[​-‍⁠﻿]/g, "")
    .replace(/[­‐-―−﹘﹣－]/g, "-")
    .toLowerCase();

// "text-back", "textback", "texted back", "texts back", "texting back", and "text" then up to three words then "back"
// ("text the caller back"). \b before "text" keeps "context back" out, \b after "back" keeps "backed" out. It over-matches a
// sentence like "text and call back"; that is the safe side, and the false block is fixed by rewording.
const TEXT_BACK_PATTERN = /\btext(?:s|ed|ing)?(?:[\s-]+[a-z0-9']+){0,3}?[\s-]*back\b/;
export const TEXT_BACK = { test: (text: string): boolean => TEXT_BACK_PATTERN.test(normalise(text)) };

// True when `keys` is not empty and every key is live.
export const isLive = (registry: ModuleRegistry, keys: readonly ModuleKey[]): boolean => keys.length > 0 && keys.every((key) => registry[key].status === "live");

export const moduleStatusText = (entry: ModuleEntry): string =>
  entry.status === "planned" ? `Coming with ${entry.roadmap}` : entry.delivered_on === "managed_stack" ? "Live (managed stack)" : "Live";
