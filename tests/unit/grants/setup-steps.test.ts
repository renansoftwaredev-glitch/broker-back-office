import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { nextStep, PLATFORM_TEAM_LINE, SETUP_RULE, SETUP_STEPS, setupMarkdown } from "@/lib/grants/setup-steps";

// Grant intelligence Task 24 (spec §14; rulings T24-b, Task 18 carry): the Sources page and docs/grants/setup.md render the same steps from
// one constant, which keeps spec §14 word for word but step 2's last sentence (T24-b), names the real worker route and its function
// duration, and has a step for every code a source notice can carry.
const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const T24B = "With no SAM.gov role the key allows 10 calls a day: about 3 calls for the daily refresh if SAM.gov accepts 1,000 listings a page, which is not yet confirmed. If it does not, a SAM.gov role (1,000 calls a day) is needed, and SAM_MAX_PAGES in the code must be raised.";
const REPLACED = "With no SAM.gov role the key allows 10 calls a day, which is enough for the daily refresh.";

describe("the setup steps", () => {
  test("docs/grants/setup.md holds the steps the page shows, each step's every line", () => {
    const doc = read("docs/grants/setup.md");
    expect(doc).toContain(setupMarkdown());
    for (const s of SETUP_STEPS) for (const text of [s.title, s.lead, ...s.items, ...(s.note ? [s.note] : [])]) expect(doc).toContain(text);
    expect(doc).toContain(SETUP_RULE);
  });

  test("spec §14 word for word, except step 2's last sentence (ruling T24-b)", () => {
    const spec = read("docs/superpowers/specs/2026-11-13-grant-intelligence-design.md");
    const section = spec.slice(spec.indexOf("## 14. Setup Renan does"), spec.indexOf("## 15."));
    const lines = section.split("\n").slice(1).filter((l) => l.trim() !== "");
    expect(lines.length).toBeGreaterThan(10);
    const ours = new Set(setupMarkdown().split("\n"));
    expect(lines.filter((l) => l.trim() !== REPLACED && !ours.has(l))).toEqual([]);
    expect(SETUP_STEPS[1]!.note).toBe(T24B);
    expect(setupMarkdown()).not.toContain(REPLACED);
  });

  test("step 4 names the real worker route and the function duration its route sets", () => {
    const route = "src/app/api/grants/worker/route.ts";
    expect(existsSync(route)).toBe(true);
    const seconds = /export const maxDuration = (\d+);/.exec(read(route))?.[1];
    expect(seconds).toBeDefined();
    const worker = SETUP_STEPS[3]!;
    expect(worker.lead).toContain("`/api/grants/worker`");
    expect(worker.note).toContain(`${seconds} seconds`);
    // fix wave C (L6): private.call_grants_worker calls only https, or http on this machine
    expect(worker.lead).toContain("The address must start with `https://`; `http://` works only for `localhost` or `127.0.0.1` on a local run.");
  });

  test("SAM_MAX_PAGES is the name the code gives the page limit", () => {
    expect(read("src/lib/grants/jobs/sync-sam.ts")).toMatch(/export const SAM_MAX_PAGES = \d+;/);
  });

  test("no step holds a key value: only the variables' names", () => {
    expect(setupMarkdown()).not.toMatch(/\b[A-Z][A-Z0-9_]{2,}`?\s*=/); // no VARIABLE=value, for any variable
    expect(setupMarkdown()).not.toMatch(/[A-Za-z0-9_-]{32,}/); // nothing shaped like a key
  });

  // Phase 3 Task 3: each of spec §20's nine items is a step (items 2 and 3 are Phase 2's SAM.gov and Simpler.Grants.gov steps), with the
  // names and addresses the spec gives it, so the page and docs/grants/setup.md show it
  test("spec §20's nine items each have their step, in setup-steps.ts and setup.md", () => {
    const spec = read("docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md");
    const section = spec.slice(spec.indexOf("## 20. Setup the owner does"), spec.indexOf("## 21."));
    expect(section.split("\n").filter((l) => /^\d+\. \*\*/.test(l))).toHaveLength(9);
    const items: readonly [number, string, readonly string[]][] = [
      [1, "monitor", ["`GRANT_MONITOR_AGENT_NAME`", "`GRANT_MONITOR_CONTACT_URL`", "Until both are set, pages are checked by hand."]],
      [2, "sam", ["`https://sam.gov`", "`SAM_API_KEY`"]],
      [3, "simpler", ["`SIMPLER_GRANTS_API_KEY`"]],
      [4, "fac", ["request a key at `https://api.fac.gov`", "the variable will be `FAC_API_KEY`"]],
      [5, "licensed", ["`CANDID_API_KEY`", "`OPENGRANTS_API_KEY`", "Unavailable: no license", "Nothing is bought without your yes."]],
      [6, "services", ["May cover our services"]],
      [7, "terms", ["Terms allow this use", "Only the platform owner sees this button."]],
      [8, "reskin", ["`platform_owner_set`", "No grant data needs changing."]],
      [9, "ai_rules", ["NIH", "NSF", "strategy, outlines and review only"]],
    ];
    const doc = read("docs/grants/setup.md");
    for (const [n, id, words] of items) {
      const step = SETUP_STEPS.find((s) => s.id === id);
      expect(step, `spec §20 item ${n}`).toBeDefined();
      const text = [step!.title, step!.lead, ...step!.items, step!.note ?? ""].join(" ");
      for (const w of words) expect(text, `spec §20 item ${n}`).toContain(w);
      expect(doc).toContain(`**${step!.title}**`);
    }
  });

  test("ruling T24-c: no AI vendor or model is named; step 4 says the existing AI provider key", () => {
    expect(setupMarkdown()).not.toMatch(/anthropic|claude|openai|\bopus\b|\bsonnet\b|\bhaiku\b|\bgpt/i);
    expect(SETUP_STEPS[3]!.lead).toContain("AI calls use the existing AI provider key.");
    expect(PLATFORM_TEAM_LINE).toBe("Sources and their keys are set up by the platform team. If a source stays unavailable, contact support.");
  });
});

describe("nextStep: where a source's state points", () => {
  const sam = SETUP_STEPS.find((s) => s.id === "sam")!;
  const simpler = SETUP_STEPS.find((s) => s.id === "simpler")!;

  test("SAM.gov with no key: its key step", () => {
    expect(nextStep("sam_listings", { keyPresent: false, errorCode: null })).toEqual({ step: sam, number: 2, words: "Set the SAM.gov key." });
  });

  test("a refused key (http_401, http_403): the source's own key step", () => {
    expect(nextStep("sam_listings", { keyPresent: true, errorCode: "http_401" })?.step).toBe(sam);
    expect(nextStep("grants_gov", { keyPresent: true, errorCode: "http_403" })).toEqual({ step: simpler, number: 1, words: "Check the Simpler.Grants.gov key." });
  });

  test("quota_exceeded and too_many_pages: the SAM.gov step, with the role and the page limit", () => {
    expect(nextStep("sam_listings", { keyPresent: true, errorCode: "quota_exceeded" })).toEqual({ step: sam, number: 2, words: "The daily limit was reached. A SAM.gov role raises it." });
    expect(nextStep("sam_listings", { keyPresent: true, errorCode: "too_many_pages" })).toEqual({
      step: sam, number: 2, words: "The daily sync reads at most SAM_MAX_PAGES pages. Raising it needs a SAM.gov role.",
    });
  });

  test("Phase 3 Task 3: the Federal Audit Clearinghouse and the licensed database point to their own steps", () => {
    expect(nextStep("fac", { keyPresent: false, errorCode: null })?.step.id).toBe("fac");
    expect(nextStep("licensed_database", { keyPresent: false, errorCode: null })?.step.id).toBe("licensed");
  });

  test("an available source, or a failure no setup step fixes: none", () => {
    expect(nextStep("sam_listings", { keyPresent: true, errorCode: null })).toBeNull();
    expect(nextStep("grants_gov", { keyPresent: false, errorCode: null })).toBeNull(); // the keyless API needs no key
    expect(nextStep("grants_gov", { keyPresent: false, errorCode: "http_500" })).toBeNull();
    expect(nextStep("staff", { keyPresent: false, errorCode: null })).toBeNull();
  });
});
