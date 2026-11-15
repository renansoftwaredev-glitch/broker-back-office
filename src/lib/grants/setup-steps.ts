// Grant intelligence Task 24 (spec §14; rulings T24-b, T24-c, T24-d, Task 18 carry): the setup done by the platform operator, keys typed by
// that person only. The Sources page renders these, and docs/grants/setup.md holds setupMarkdown() (tests/unit/grants/setup-steps.test.ts checks
// the file, spec §14 word for word but step 2's last sentence, and the worker route and its maxDuration). Text in backticks is code.
import type { SourceKey } from "./sources";

export type SetupStep = { id: string; title: string; lead: string; items: readonly string[]; note?: string };

export const SETUP_STEPS: readonly SetupStep[] = [
  {
    id: "simpler",
    title: "Optional: Simpler.Grants.gov key.",
    lead: "Without it, the keyless Grants.gov API is used.",
    items: [
      "Go to `https://simpler.grants.gov/developer`.",
      "Sign in with Login.gov, or create a Login.gov account.",
      "Choose Manage API Keys, then Create API Key.",
      "In Vercel, add `SIMPLER_GRANTS_API_KEY` to the project's environment variables. For local runs, set it in a terminal session.",
    ],
  },
  {
    id: "sam",
    title: "SAM.gov key.",
    lead: "Without it, SAM.gov shows Unavailable.",
    items: [
      "Sign in at `https://sam.gov`.",
      "Open your profile (Workspace → Profile → Public API Key).",
      "Reveal or generate the key. SAM.gov emails a one-time code.",
      "Add `SAM_API_KEY` in Vercel.",
    ],
    // T24-b: SAM.gov's docs disagree on the page cap, so the 3-call refresh is not promised
    note: "With no SAM.gov role the key allows 10 calls a day: about 3 calls for the daily refresh if SAM.gov accepts 1,000 listings a page, which is not yet confirmed. If it does not, a SAM.gov role (1,000 calls a day) is needed, and SAM_MAX_PAGES in the code must be raised.",
  },
  {
    id: "scanner",
    title: "A malware scanner (recommended).",
    lead: "Until one is connected, every upload shows \"Not scanned for malware\", and reading its facts needs a person's click (the `ask` policy). The choice of scanner is yours: a self-hosted ClamAV service or a commercial scanning API. Wiring it in is one adapter behind `scanFile`.",
    items: [],
  },
  {
    id: "worker",
    title: "Local and staging configuration.",
    lead: "On the target database, the worker needs the pg_cron Vault secret `grants_worker_url`, set to the deployed `/api/grants/worker` address. The address must start with `https://`; `http://` works only for `localhost` or `127.0.0.1` on a local run. It reuses the existing `WORKER_SECRET`, and AI calls use the existing AI provider key.",
    items: [],
    note: "In Vercel, the worker runs for up to 300 seconds (`maxDuration` in its route), so the project's function duration limit must allow 300 seconds.",
  },
];

// Ruling T24-d: what every agency but the platform's own sees instead of the steps (and its source notices say, 20261114002410)
export const PLATFORM_TEAM_LINE = "Sources and their keys are set up by the platform team. If a source stays unavailable, contact support.";

export const SETUP_RULE = "No key is ever pasted into chat, committed or printed. The Sources page shows whether each key is present (yes or no), never its value.";

/** The steps as the Markdown list docs/grants/setup.md holds (spec §14's own layout). */
export function setupMarkdown(): string {
  const steps = SETUP_STEPS.flatMap((s, i) => [`${i + 1}. **${s.title}** ${s.lead}`, ...s.items.map((t, j) => `   ${j + 1}. ${t}`), ...(s.note ? [`   ${s.note}`] : [])]);
  return [...steps, "", SETUP_RULE].join("\n");
}

const stepOf = (id: string) => {
  const at = SETUP_STEPS.findIndex((s) => s.id === id);
  return { step: SETUP_STEPS[at]!, number: at + 1 };
};

/**
 * The setup step a source's state points to, as the source notices do (20261114001810_grants_sync_notices.sql): a SAM.gov key not set; a
 * refused key (http_401, http_403); SAM.gov's daily limit (quota_exceeded); more pages than the sync reads (too_many_pages). Null otherwise.
 */
export function nextStep(source: SourceKey | "staff", s: { keyPresent: boolean; errorCode: string | null }): { step: SetupStep; number: number; words: string } | null {
  if (source === "staff") return null;
  if (source === "sam_listings" && !s.keyPresent) return { ...stepOf("sam"), words: "Set the SAM.gov key." };
  if (s.errorCode === "http_401" || s.errorCode === "http_403") {
    if (source === "sam_listings") return { ...stepOf("sam"), words: "Check the SAM.gov key." };
    return s.keyPresent ? { ...stepOf("simpler"), words: "Check the Simpler.Grants.gov key." } : null; // the keyless API has no key to check
  }
  if (s.errorCode === "quota_exceeded") return { ...stepOf("sam"), words: "The daily limit was reached. A SAM.gov role raises it." };
  if (s.errorCode === "too_many_pages") return { ...stepOf("sam"), words: "The daily sync reads at most SAM_MAX_PAGES pages. Raising it needs a SAM.gov role." };
  return null;
}
