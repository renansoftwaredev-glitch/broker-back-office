import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test, vi } from "vitest";
import { loadAllPacks } from "@/lib/packs/load";
import { evidenceProblem, MANAGED_STACK_DOC } from "@/lib/proposals/module-evidence";
import { isLive, MODULE_KEYS, MODULES, moduleStatusText, TEXT_BACK, TEXT_BACK_CLEARED, type ModuleEntry } from "@/lib/proposals/modules";

// module-evidence.ts imports "server-only", which throws outside a Next.js server build.
vi.mock("server-only", () => ({}));

test("the nine module keys are exactly the ones the packs use", () => {
  const used = new Set(loadAllPacks().flatMap((p) => Object.values(p.extensions.modules as Record<string, string[]>).flat()));
  expect([...used].sort()).toEqual([...MODULE_KEYS].sort());
});

test("only crm is live at the start, delivered by Trifecta", () => {
  expect(MODULE_KEYS.filter((k) => MODULES[k].status === "live")).toEqual(["crm"]);
  expect(MODULES.crm.delivered_on).toBe("trifecta");
});

test("the registry is frozen, entry by entry", () => {
  expect(Object.isFrozen(MODULES)).toBe(true);
  for (const key of MODULE_KEYS) expect(Object.isFrozen(MODULES[key]), key).toBe(true);
  expect(() => Object.assign(MODULES.crm, { status: "planned" })).toThrow(TypeError);
  expect(() => Object.assign(MODULES.inbox, { status: "live" })).toThrow(TypeError);
  expect(() => Object.assign(MODULES, { inbox: MODULES.crm })).toThrow(TypeError);
});

// A throwaway repository root with the files the evidence rules look at.
const root = mkdtempSync(join(tmpdir(), "module-evidence-"));
const bareRoot = mkdtempSync(join(tmpdir(), "module-evidence-bare-"));
mkdirSync(join(root, "docs/offers/starter"), { recursive: true });
mkdirSync(join(root, "src/lib/folder"), { recursive: true });
writeFileSync(join(root, "docs/offers/starter/delivery-stack.md"), "# Delivery stack\n\n## Why GHL wins for Starter now\n\n## Tested: GHL voice with one real client\r\n\ntext\n");
writeFileSync(join(root, "src/lib/thing.ts"), "export {};\n");
writeFileSync(join(root, "package.json"), "{}\n");
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(bareRoot, { recursive: true, force: true });
});

const live = (delivered_on: ModuleEntry["delivered_on"], evidence: string | null): ModuleEntry => ({ ...MODULES.inbox, status: "live", delivered_on, evidence });
const problem = (entry: ModuleEntry, at = root) => evidenceProblem(entry, at);

test("evidenceProblem: a planned entry has no delivered_on and no evidence", () => {
  expect(problem(MODULES.inbox)).toBeNull();
  expect(problem({ ...MODULES.inbox, evidence: "src/lib/thing.ts" })).toMatch(/planned/);
  expect(problem({ ...MODULES.inbox, delivered_on: "trifecta" })).toMatch(/planned/);
});

test("evidenceProblem: a live entry says who delivers it and has evidence, and a missing one is a message, not a TypeError", () => {
  expect(problem(live(null, "src/lib/thing.ts"))).toMatch(/who delivers/);
  for (const by of ["trifecta", "managed_stack"] as const) {
    for (const missing of [null, "", "   "]) expect(problem(live(by, missing)), `${by} ${JSON.stringify(missing)}`).toMatch(/needs evidence/);
  }
});

test("evidenceProblem: Trifecta evidence is an existing file under src/", () => {
  expect(problem(live("trifecta", "src/lib/thing.ts"))).toBeNull();
  expect(problem(live("trifecta", "docs/offers/starter/delivery-stack.md"))).toMatch(/under src\//);
  expect(problem(live("trifecta", "src/lib/missing.ts"))).toMatch(/not an existing file/);
  expect(problem(live("trifecta", "src/lib/folder"))).toMatch(/not an existing file/); // a directory is not evidence
  expect(problem(live("trifecta", "src/../package.json"))).toMatch(/\.\./); // exists, but leaves src/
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

test("every real registry entry passes evidenceProblem, and the real delivery-stack.md has no test record yet", () => {
  for (const key of MODULE_KEYS) expect(evidenceProblem(MODULES[key]), key).toBeNull();
  expect(evidenceProblem(live("managed_stack", `${MANAGED_STACK_DOC}#Tested: anything`))).toMatch(/has no heading/);
});

test("text-back is not cleared, and the pattern catches its spellings", () => {
  expect(TEXT_BACK_CLEARED).toBe(false);
  for (const s of [
    "text-back", "Text back", "texted back", "textback", "TEXT-BACK", "texts back", "texting back",
    "text the caller back", "text the missed caller back", "text\nback",
    "text‑back", // non-breaking hyphen
    "text­back", // soft hyphen
    "text–back", // en dash
    "text－back", // fullwidth hyphen-minus
    "text​back", // zero-width space
    "Missed-call text‑back is included",
  ]) expect(TEXT_BACK.test(s), JSON.stringify(s)).toBe(true);
  for (const s of [
    "web-form text replies go out",
    "context back to the lead", "context backed",
    "text one two three four back", // more than three words between
    "texting backed up files",
    "textbook", "feedback", "text messages", "",
  ]) expect(TEXT_BACK.test(s), JSON.stringify(s)).toBe(false);
});

test("no registry name or roadmap string mentions text-back", () => {
  for (const key of MODULE_KEYS) {
    expect(TEXT_BACK.test(MODULES[key].name), `${key} name`).toBe(false);
    expect(TEXT_BACK.test(MODULES[key].roadmap), `${key} roadmap`).toBe(false);
  }
});

test("status words", () => {
  expect(moduleStatusText(MODULES.crm)).toBe("Live");
  expect(moduleStatusText({ ...MODULES.inbox, status: "live", delivered_on: "managed_stack" })).toBe("Live (managed stack)");
  expect(moduleStatusText(MODULES.ai_agents)).toBe("Coming with the AI receptionist (#3)");
});

test("isLive needs at least one key and every key live", () => {
  expect(isLive(MODULES, ["crm"])).toBe(true);
  expect(isLive(MODULES, ["crm", "inbox"])).toBe(false);
  expect(isLive(MODULES, ["inbox"])).toBe(false);
  expect(isLive(MODULES, [])).toBe(false);
});
