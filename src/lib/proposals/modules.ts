// Which Trifecta modules a proposal may count. Only `live` modules are priced or counted as replaced; a planned module is shown
// as planned or hidden (spec §6).

export const MODULE_KEYS = ["crm", "inbox", "ai_agents", "campaigns", "attribution", "website_forms", "calendar", "billing", "integrations"] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export type ModuleEntry = {
  name: string;
  roadmap: string;
  status: "live" | "planned";
  delivered_on: "trifecta" | "managed_stack" | null;
  evidence: string | null;
};
export type ModuleRegistry = Record<ModuleKey, ModuleEntry>;

// A status changes only in the pull request that ships the module (spec §6). A service delivered today on GoHighLevel
// (Decision 2) is `status: "live"`, `delivered_on: "managed_stack"` and `evidence: "docs/offers/starter/delivery-stack.md#<heading text>"`,
// and only after it passed the internal test with one real client. Text-back stays out (TEXT_BACK_CLEARED).
export const MODULES: ModuleRegistry = {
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

// Missed-call text-back appears nowhere until counsel confirms it (spec §6). Flip only with counsel's written answer.
export const TEXT_BACK_CLEARED = false;
export const TEXT_BACK = /text(?:ed)?[\s-]*back/i;

// True when `keys` is not empty and every key is live.
export const isLive = (registry: ModuleRegistry, keys: readonly ModuleKey[]): boolean => keys.length > 0 && keys.every((key) => registry[key].status === "live");

export const moduleStatusText = (entry: ModuleEntry): string =>
  entry.status === "planned" ? `Coming with ${entry.roadmap}` : entry.delivered_on === "managed_stack" ? "Live (managed stack)" : "Live";
