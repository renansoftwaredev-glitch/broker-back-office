import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { loadAllPacks } from "@/lib/packs/load";
import { evidenceProblem, MANAGED_STACK_DOC } from "@/lib/proposals/module-evidence";
import { isLive, MODULE_KEYS, MODULES, moduleStatusText, TEXT_BACK, TEXT_BACK_CLEARED, type ModuleEntry } from "@/lib/proposals/modules";
import { live as registryWith } from "../../fixtures/proposal";

test("every key a pack uses is a module key, and the keys no pack uses are the plan-only ones", () => {
  const used = new Set(loadAllPacks().flatMap((p) => Object.values(p.extensions.modules as Record<string, string[]>).flat()));
  for (const key of used) expect(MODULE_KEYS, key).toContain(key);
  expect(MODULE_KEYS.filter((k) => !used.has(k))).toEqual(["automations", "courses", "communities", "affiliates", "online_store", "gift_cards", "grant_desk", "white_label"]);
});

test("the FR79 keys are planned and GoHighLevel-included", () => {
  const fr79 = { courses: "Courses and membership content", communities: "Communities", affiliates: "Affiliate manager", online_store: "Online store", gift_cards: "Gift cards" } as const;
  expect(MODULE_KEYS.slice(MODULE_KEYS.indexOf("integrations") + 1, MODULE_KEYS.indexOf("integrations") + 6)).toEqual(Object.keys(fr79));
  for (const [key, name] of Object.entries(fr79)) expect(MODULES[key as keyof typeof fr79], key).toMatchObject({ name, status: "planned", delivered_on: null, evidence: null, ghl: "included" });
});

test("automations is core and comes right after crm; white-label is a planned extra at the end", () => {
  expect(MODULE_KEYS.slice(0, 2)).toEqual(["crm", "automations"]);
  expect(MODULES.automations).toEqual({ name: "Workflows and automations", roadmap: "the automation engine", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/workflows/(list)/page.tsx", ghl: "included" });
  expect(MODULE_KEYS.at(-1)).toBe("white_label");
  expect(MODULES.white_label).toEqual({ name: "White-label: your brand and web address in the app", roadmap: "white-label per client", status: "planned", delivered_on: null, evidence: null, ghl: "extra" });
});

test("each module's GoHighLevel mapping (spec §4.1)", () =>
  expect(Object.fromEntries(MODULE_KEYS.map((k) => [k, MODULES[k].ghl]))).toEqual({
    crm: "included", automations: "included", inbox: "included", ai_agents: "ai", campaigns: "included", attribution: "included", website_forms: "included", calendar: "included",
    billing: "included", integrations: "included", courses: "included", communities: "included", affiliates: "included", online_store: "included", gift_cards: "included",
    lender_hub: "extra", grant_desk: "extra", white_label: "extra",
  }));

test("the grant desk is live once the Grant Finder ships, delivered by Trifecta with the Finder as evidence (grant Task 21, ruling T8-b)", () => {
  expect(MODULES.grant_desk).toEqual({ name: "Grant research and eligibility", roadmap: "grant research", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/grants/page.tsx", ghl: "extra" });
  expect(MODULE_KEYS.indexOf("grant_desk")).toBe(MODULE_KEYS.indexOf("lender_hub") + 1);
});

test("the lender hub is live once lender matching ships (Funding Task 25), delivered by Trifecta with the matcher as evidence", () => {
  expect(MODULES.lender_hub).toEqual({ name: "Lender matching, submissions and commissions", roadmap: "lender matching", status: "live", delivered_on: "trifecta", evidence: "src/lib/funding/match.ts", ghl: "extra" });
  expect(moduleStatusText(MODULES.lender_hub)).toBe("Live");
});

// Ruling EN366 (Audit Task 0): Workflows (the engine), the Conversations inbox and Payments (invoices, payment links, subscriptions) are built.
test("crm, workflows, the inbox, the calendar (Task R5a-3), billing, the lender hub and the grant desk (grant Task 21) are live, delivered by Trifecta", () => {
  expect(MODULE_KEYS.filter((k) => MODULES[k].status === "live")).toEqual(["crm", "automations", "inbox", "calendar", "billing", "lender_hub", "grant_desk"]);
  for (const key of MODULE_KEYS.filter((k) => MODULES[k].status === "live")) expect(MODULES[key].delivered_on, key).toBe("trifecta");
  expect(MODULES.inbox).toEqual({ name: "Conversations inbox and texting", roadmap: "the conversations inbox", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/conversations/page.tsx", ghl: "included" });
  expect(MODULES.billing).toEqual({ name: "Memberships and billing", roadmap: "memberships and billing", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/invoices/page.tsx", ghl: "included" });
  expect(MODULES.calendar).toEqual({ name: "Calendar and booking", roadmap: "calendar and booking", status: "live", delivered_on: "trifecta", evidence: "src/app/(app)/clients/[clientId]/calendar/page.tsx", ghl: "included" });
});

test("the registry, its key list and the text-back matcher are frozen", () => {
  expect(Object.isFrozen(MODULES)).toBe(true);
  for (const key of MODULE_KEYS) expect(Object.isFrozen(MODULES[key]), key).toBe(true);
  expect(() => Object.assign(MODULES.crm, { status: "planned" })).toThrow(TypeError);
  expect(() => Object.assign(MODULES.ai_agents, { status: "live" })).toThrow(TypeError);
  expect(() => Object.assign(MODULES, { inbox: MODULES.crm })).toThrow(TypeError);
  expect(Object.isFrozen(MODULE_KEYS)).toBe(true);
  expect(() => (MODULE_KEYS as unknown as string[]).push("extra")).toThrow(TypeError);
  expect(Object.isFrozen(TEXT_BACK)).toBe(true);
  expect(() => Object.assign(TEXT_BACK, { test: () => false })).toThrow(TypeError);
});

test("module-evidence.ts is server-only: its first statement is the server-only import", () => {
  const first = readFileSync("src/lib/proposals/module-evidence.ts", "utf8")
    .split(/\r?\n/)
    .find((line) => line.trim() !== "" && !line.trim().startsWith("//"));
  expect(first).toBe('import "server-only";');
});

// A throwaway repository root with the files the evidence rules look at.
const root = mkdtempSync(join(tmpdir(), "module-evidence-"));
const bareRoot = mkdtempSync(join(tmpdir(), "module-evidence-bare-"));
const fencedRoot = mkdtempSync(join(tmpdir(), "module-evidence-fenced-"));
for (const dir of [root, fencedRoot]) mkdirSync(join(dir, "docs/offers/starter"), { recursive: true });
mkdirSync(join(root, "src/lib/folder"), { recursive: true });
writeFileSync(join(root, "docs/offers/starter/delivery-stack.md"), "# Delivery stack\n\n## Why GHL wins for Starter now\n\n## Tested: GHL voice with one real client\r\n\ntext\n");
writeFileSync(
  join(fencedRoot, "docs/offers/starter/delivery-stack.md"),
  ["# Delivery stack", "", "How to record a test:", "", "```md", "## Tested: only shown as an example", "```", "", "~~~", "## Tested: also an example", "~~~", "", "## Tested: written outside any fence", ""].join("\n"),
);
writeFileSync(join(root, "src/lib/thing.ts"), "export {};\n");
writeFileSync(join(root, "package.json"), "{}\n");
afterAll(() => {
  for (const dir of [root, bareRoot, fencedRoot]) rmSync(dir, { recursive: true, force: true });
});

// A registry entry fixture: these rules hold whatever the real registry says today (a module going live changes no test here).
const PLANNED: ModuleEntry = { name: "Test module", roadmap: "the test module", status: "planned", delivered_on: null, evidence: null, ghl: "included" };
const live = (delivered_on: ModuleEntry["delivered_on"], evidence: string | null): ModuleEntry => ({ ...PLANNED, status: "live", delivered_on, evidence });
const problem = (entry: ModuleEntry, at = root) => evidenceProblem(entry, at);

test("evidenceProblem: a planned entry has no delivered_on and no evidence", () => {
  expect(problem(PLANNED)).toBeNull();
  expect(problem({ ...PLANNED, evidence: "src/lib/thing.ts" })).toMatch(/planned/);
  expect(problem({ ...PLANNED, delivered_on: "trifecta" })).toMatch(/planned/);
});

test("evidenceProblem: a live entry says who delivers it and has evidence, and a missing one is a message, not a TypeError", () => {
  expect(problem(live(null, "src/lib/thing.ts"))).toMatch(/who delivers/);
  for (const by of ["trifecta", "managed_stack"] as const) {
    for (const missing of [null, "", "   "]) expect(problem(live(by, missing)), `${by} ${JSON.stringify(missing)}`).toMatch(/needs evidence/);
  }
});

test("evidenceProblem: an unknown delivered_on or status is a problem", () => {
  const odd = (patch: object) => ({ ...live("trifecta", "src/lib/thing.ts"), ...patch }) as unknown as ModuleEntry;
  expect(problem(odd({ delivered_on: "carrier pigeon" }))).toMatch(/delivered_on must be/);
  expect(problem(odd({ delivered_on: "" }))).toMatch(/delivered_on must be/);
  expect(problem(odd({ delivered_on: undefined }))).toMatch(/delivered_on must be/);
  expect(problem(odd({ status: "shipping" }))).toMatch(/status must be/);
  expect(problem(odd({ evidence: 42 }), root)).toMatch(/needs evidence/); // not a string: a message, not a TypeError
});

test("evidenceProblem: Trifecta evidence is an existing file under src/", () => {
  expect(problem(live("trifecta", "src/lib/thing.ts"))).toBeNull();
  expect(problem(live("trifecta", "docs/offers/starter/delivery-stack.md"))).toMatch(/under src\//);
  expect(problem(live("trifecta", "src/lib/missing.ts"))).toMatch(/not an existing file/);
  expect(problem(live("trifecta", "src/lib/folder"))).toMatch(/not an existing file/); // a directory is not evidence
  expect(problem(live("trifecta", "src/../package.json"))).toMatch(/\.\./); // exists, but leaves src/
});

test("evidenceProblem: a path the file system refuses is a problem, not a throw", () => {
  expect(problem(live("trifecta", "src/lib/thing.ts/inside.ts"))).toMatch(/not an existing file/); // a file in the middle: ENOTDIR
  expect(problem(live("trifecta", "src/lib/th\u0000ing.ts"))).toMatch(/not an existing file/); // a NUL byte
  expect(() => problem(live("managed_stack", `${MANAGED_STACK_DOC}#Tested: x`), "bad\u0000root")).not.toThrow();
  expect(problem(live("managed_stack", `${MANAGED_STACK_DOC}#Tested: x`), "bad\u0000root")).toMatch(/does not exist/);
});

test("evidenceProblem: managed-stack evidence is a 'Tested: ' heading of delivery-stack.md", () => {
  const cite = (heading: string) => live("managed_stack", `${MANAGED_STACK_DOC}#${heading}`);
  expect(problem(cite("Tested: GHL voice with one real client"))).toBeNull(); // the heading line ends in CRLF
  expect(problem(cite("Why GHL wins for Starter now"))).toMatch(/starts with "Tested: "/); // a real heading, but not a test record
  expect(problem(cite("Tested: "))).toMatch(/starts with "Tested: "/);
  expect(problem(cite("Tested: a different test"))).toMatch(/has no heading/);
  expect(problem(live("managed_stack", MANAGED_STACK_DOC))).toMatch(/starts with "Tested: "/); // no heading at all
  expect(problem(live("managed_stack", "docs/other.md#Tested: GHL voice with one real client"))).toMatch(/must cite/);
  expect(problem(live("managed_stack", `src/lib/thing.ts#Tested: x`))).toMatch(/must cite/);
  expect(problem(cite("Tested: GHL voice with one real client"), bareRoot)).toMatch(/does not exist/);
});

test("evidenceProblem: a '## Tested:' line inside a code fence is an example, not a record", () => {
  const cite = (heading: string) => live("managed_stack", `${MANAGED_STACK_DOC}#${heading}`);
  expect(problem(cite("Tested: only shown as an example"), fencedRoot)).toMatch(/has no heading/); // inside ```
  expect(problem(cite("Tested: also an example"), fencedRoot)).toMatch(/has no heading/); // inside ~~~
  expect(problem(cite("Tested: written outside any fence"), fencedRoot)).toBeNull();
});

test("every real registry entry passes evidenceProblem, and the real delivery-stack.md has no test record yet", () => {
  for (const key of MODULE_KEYS) expect(evidenceProblem(MODULES[key]), key).toBeNull();
  expect(evidenceProblem(live("managed_stack", `${MANAGED_STACK_DOC}#Tested: anything`))).toMatch(/has no heading/);
});

// Invisible and lookalike characters, as escapes only: the source holds no hidden character.
const INVISIBLE = ["\u00AD", "\u034F", "\u180E", "\u200B", "\u200C", "\u200D", "\u200E", "\u200F", "\u202A", "\u202B", "\u202C", "\u202D", "\u202E", "\u2060", "\u2061", "\u2062", "\u2063", "\u2064", "\uFE00", "\uFE0F", "\uFEFF"];
const DASHES = ["\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2015", "\u2212", "\u058A", "\u05BE", "\u2E3A", "\u2E3B", "\u301C", "\u30A0", "\uFE58", "\uFE63", "\uFF0D"];

test("text-back is cleared (Task 93, EN179), and the pattern still catches its spellings should it be held again", () => {
  expect(TEXT_BACK_CLEARED).toBe(true);
  for (const s of [
    "text-back", "Text back", "texted back", "textback", "TEXT-BACK", "texts back", "texting back",
    "text_back", "text/back", "text.back", "text the caller back", "text the missed caller back", "text\nback",
    "te\u00ADxt back", // soft hyphen inside the word
    "my_text back", "1text back",
    "Missed-call text\u2011back is included",
  ]) expect(TEXT_BACK.test(s), JSON.stringify(s)).toBe(true);
  for (const s of [
    "web-form text replies go out",
    "context back to the lead", "context backed",
    "text one two three four back", // more than three words between
    "texting backed up files",
    "textbook", "feedback", "text messages", "",
  ]) expect(TEXT_BACK.test(s), JSON.stringify(s)).toBe(false);
});

test("text-back: an invisible character or a lookalike dash cannot hide it", () => {
  for (const c of INVISIBLE) {
    expect(TEXT_BACK.test(`text${c}back`), `text${JSON.stringify(c)}back`).toBe(true);
    expect(TEXT_BACK.test(`te${c}xt back`), `te${JSON.stringify(c)}xt back`).toBe(true);
    expect(TEXT_BACK.test(`context${c} back`), `context${JSON.stringify(c)} back`).toBe(false); // still a different word
  }
  for (const c of DASHES) expect(TEXT_BACK.test(`text${c}back`), `text${JSON.stringify(c)}back`).toBe(true);
  expect(TEXT_BACK.test("text\uFF0Dback")).toBe(true); // fullwidth hyphen-minus
});

test("no registry name or roadmap string mentions text-back", () => {
  for (const key of MODULE_KEYS) {
    expect(TEXT_BACK.test(MODULES[key].name), `${key} name`).toBe(false);
    expect(TEXT_BACK.test(MODULES[key].roadmap), `${key} roadmap`).toBe(false);
  }
});

test("status words", () => {
  expect(moduleStatusText(live("trifecta", "src/x"))).toBe("Live");
  expect(moduleStatusText(live("managed_stack", "src/x"))).toBe("Live (managed stack)");
  expect(moduleStatusText(PLANNED)).toBe("Coming with the test module");
});

// Roadmap numbers and phase labels such as "(F)" are internal; the names reach prospects (status text) and clients (the offer form's hints).
test("no registry name or roadmap string carries an internal roadmap number or phase label", () => {
  for (const key of MODULE_KEYS) expect(`${MODULES[key].name} ${MODULES[key].roadmap}`, key).not.toMatch(/#\d|\(F\d?\)/);
});

test("isLive needs at least one key and every key live", () => {
  const registry = registryWith("crm");
  expect(isLive(registry, ["crm"])).toBe(true);
  expect(isLive(registry, ["crm", "inbox"])).toBe(false);
  expect(isLive(registry, ["inbox"])).toBe(false);
  expect(isLive(registry, [])).toBe(false);
});
