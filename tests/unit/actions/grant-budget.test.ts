// Grant writer Phase 4 Task 14 fix round 1 (review M3, M4, M7, M10): the budget actions' schemas and their refusals in words. A field the
// database refuses comes back on that field (its hint names it); every hint the budget migrations raise has words.
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));
// final merge fix round 1 (ruling M-g): the AI switches are read with the service role (grant-ai-on.test.ts); here the same fake, both on
vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("./fake-supabase");
  return { createAdminSupabase: () => fake.client() };
});

import { CODE_MESSAGES } from "@/lib/actions/common";
import { type BudgetLineInput, confirmBudget, newBudget, requestBudgetProposal, saveBudgetLine, setBudgetLinks } from "@/lib/actions/grant-budget";
import { BUDGET_REFUSALS } from "@/lib/grants/writer/budget/refusals";
import { failure, fake } from "./fake-supabase";

const line: BudgetLineInput = {
  period: 1, category: "personnel", description: "A coordinator", quantityUnit: "years of effort", quantityHundredths: 100, unitCostCents: 6_000_000, fundingSource: "request",
  basisKind: "staff_entry", basisRefKey: null, indirectBaseCategories: null, indirectRateBp: null, justification: null,
};
const refusedWith = (hint: string) => ({ ...failure("22023"), hint });

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_budgets.select", { id: 9, proposal_id: 3 });
  fake.ok("grant_budget_lines.select", { id: 11 });
  fake.ok("grant_proposals.select", { id: 3, input_id: 4 });
  fake.ok("grant_writer_inputs.select", { origin: "fixture", superseded_at: null });
  fake.ok("rpc.grant_budget_line_save", 11);
});

test("a line is sent as the schema took it, and its id comes back", async () => {
  expect(await saveBudgetLine(7, 9, line)).toEqual({ ok: true, data: { line_id: 11 } });
  expect(fake.one("rpc.grant_budget_line_save").payload).toEqual({ p_budget_id: 9, p: line });
});

test("Task 15 fix round 1 (I2): a unit too long is refused before the database is asked; a blank one is none", async () => {
  expect(await saveBudgetLine(7, 9, { ...line, quantityUnit: "x".repeat(101) })).toMatchObject({ ok: false, fieldErrors: { "line.quantityUnit": expect.any(String) } });
  expect(fake.all("rpc.grant_budget_line_save")).toHaveLength(0);
  expect(await saveBudgetLine(7, 9, { ...line, quantityUnit: "  " })).toMatchObject({ ok: true });
  expect(fake.one("rpc.grant_budget_line_save").payload).toEqual({ p_budget_id: 9, p: { ...line, quantityUnit: null } });
  fake.fail("rpc.grant_budget_line_save", refusedWith("quantityUnit"));
  expect(await saveBudgetLine(7, 9, line)).toMatchObject({ fieldErrors: { "line.quantityUnit": BUDGET_REFUSALS.quantityUnit!.words } });
});

test("M3: indirect and repeated categories are refused as a base before the database is asked", async () => {
  const indirect = { ...line, category: "indirect" as const, indirectRateBp: 1000 };
  const ownBase = { ...indirect, indirectBaseCategories: ["indirect"] } as unknown as BudgetLineInput; // the type already leaves it out
  expect(await saveBudgetLine(7, 9, ownBase)).toMatchObject({ ok: false, fieldErrors: { "line.indirectBaseCategories.0": expect.any(String) } });
  expect(await saveBudgetLine(7, 9, { ...indirect, indirectBaseCategories: ["personnel", "personnel"] }))
    .toMatchObject({ ok: false, fieldErrors: { "line.indirectBaseCategories": "Choose each direct cost category at most once." } });
  expect(fake.all("rpc.grant_budget_line_save")).toHaveLength(0);
});

test("M7: a line replaced whole names when the page read it; the database refuses a stale one (40001)", async () => {
  expect(await saveBudgetLine(7, 9, { ...line, id: 11 })).toMatchObject({ ok: false, fieldErrors: { "line.updatedAt": expect.any(String) } });
  const read = { ...line, id: 11, updatedAt: "2026-11-18T10:00:00.123456+00:00" };
  expect(await saveBudgetLine(7, 9, read)).toEqual({ ok: true, data: { line_id: 11 } });
  fake.fail("rpc.grant_budget_line_save", failure("40001"));
  expect(await saveBudgetLine(7, 9, read)).toEqual({ ok: false, error: "This line changed while you were editing. Open the budget again." });
});

test("M4: a field the database refuses comes back on that field, in its own words", async () => {
  fake.fail("rpc.grant_budget_line_save", refusedWith("period"));
  expect(await saveBudgetLine(7, 9, line)).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { "line.period": BUDGET_REFUSALS.period!.words } });
  fake.fail("rpc.grant_budget_line_save", refusedWith("basis_fact"));
  expect(await saveBudgetLine(7, 9, line)).toMatchObject({ fieldErrors: { "line.basisRefKey": "Choose one of the client's confirmed facts as where the amount comes from." } });
  fake.fail("rpc.grant_budget_line_save", refusedWith("basis_quote"));
  expect(await saveBudgetLine(7, 9, line)).toMatchObject({ fieldErrors: { "line.basisRefKey": "Choose a rate or amount the funder's documents state as where the amount comes from." } });
  fake.fail("rpc.grant_budget_line_save", refusedWith("total_max"));
  expect(await saveBudgetLine(7, 9, line)).toEqual({ ok: false, error: BUDGET_REFUSALS.total_max!.words });
  fake.fail("rpc.grant_budget_line_save", failure("22023")); // off drafting or outside the platform: no hint
  expect(await saveBudgetLine(7, 9, line)).toEqual({ ok: false, error: "This budget cannot change now: the application is not at drafting, or it is prepared outside the platform." });
  fake.fail("rpc.grant_budget_line_save", failure("GR117"));
  expect(await saveBudgetLine(7, 9, line)).toEqual({ ok: false, error: CODE_MESSAGES.GR117 });
  fake.fail("rpc.grant_budget_line_save", failure("GR101"));
  expect(await saveBudgetLine(7, 9, line)).toEqual({ ok: false, error: "The research changed since this budget was started. Start a new budget on the new research." });
  fake.fail("rpc.grant_budget_line_save", failure("42501"));
  expect(await saveBudgetLine(7, 9, line)).toEqual({ ok: false, error: "This budget was not found. Open the application's budget again." });
});

test("M4: the other writers' refusals, each in its own words", async () => {
  fake.fail("rpc.grant_budget_new", refusedWith("periods"));
  expect(await newBudget(7, 5, 2)).toEqual({ ok: false, error: BUDGET_REFUSALS.periods!.words });
  fake.fail("rpc.grant_budget_link_set", refusedWith("link_sentence"));
  expect(await setBudgetLinks(7, 11, [{ sectionId: 4, sentenceId: 9 }])).toEqual({ ok: false, error: BUDGET_REFUSALS.link_sentence!.words });
  fake.fail("rpc.grant_budget_confirm", refusedWith("note_missing"));
  expect(await confirmBudget(7, 9, [])).toEqual({ ok: false, error: BUDGET_REFUSALS.note_missing!.words });
  fake.fail("rpc.grant_budget_confirm", failure("GR107"));
  expect(await confirmBudget(7, 9, [])).toEqual({ ok: false, error: CODE_MESSAGES.GR107 });
  fake.fail("rpc.grant_budget_confirm", failure("GR108"));
  expect(await confirmBudget(7, 9, [])).toEqual({ ok: false, error: CODE_MESSAGES.GR108 });
});

test("Task 15: a proposed structure is asked once, for an empty budget, and its refusals read in words", async () => {
  fake.ok("rpc.grant_budget_proposal_request", null);
  expect(await requestBudgetProposal(7, 9)).toEqual({ ok: true, data: { budget_id: 9 } });
  expect(fake.one("rpc.grant_budget_proposal_request").payload).toEqual({ p_budget_id: 9 });
  fake.fail("rpc.grant_budget_proposal_request", failure("55000"));
  expect(await requestBudgetProposal(7, 9)).toEqual({ ok: false, error: "A structure for this budget is being proposed. It appears here when it is ready." });
  fake.fail("rpc.grant_budget_proposal_request", refusedWith("has_lines"));
  expect(await requestBudgetProposal(7, 9)).toEqual({ ok: false, error: BUDGET_REFUSALS.has_lines!.words });
  fake.fail("rpc.grant_budget_proposal_request", failure("GR046"));
  expect(await requestBudgetProposal(7, 9)).toEqual({ ok: false, error: CODE_MESSAGES.GR046 });
});

test("every hint the budget migrations raise has words, and no words are left over", () => {
  // Tasks 14 and 15's four budget migrations (re-stamped at the final merge, ruling M-c)
  const sql = readdirSync("supabase/migrations").filter((f) => /^20261124100(390|400|410|420)_/.test(f))
    .map((f) => readFileSync(`supabase/migrations/${f}`, "utf8")).join("\n");
  const hints = new Set([...sql.matchAll(/hint = '([a-z_A-Z]+)'/g)].map((m) => m[1]!));
  // private.grant_budget_int names the field it was given
  for (const m of sql.matchAll(/private\.grant_budget_int\(p -> '[a-zA-Z]+', \d+, '([a-zA-Z]+)'\)/g)) hints.add(m[1]!);
  expect([...hints].sort()).toEqual(Object.keys(BUDGET_REFUSALS).sort());
  for (const r of Object.values(BUDGET_REFUSALS)) expect(r.words).toMatch(/^[A-Z].*\.$/);
});

// Fix wave FW-e M4 (contract §8.2): every approval asks whether the research is current; confirming the budget is one
test("confirmBudget: refused while the proposal's research is not current (GR101), before anything is confirmed", async () => {
  fake.ok("grant_writer_inputs.select", { origin: "fixture", superseded_at: "2026-11-19T12:00:00Z" }); // newer research waits to be taken
  expect(await confirmBudget(7, 9, [])).toEqual({ ok: false, error: CODE_MESSAGES.GR101 });
  expect(fake.all("rpc.grant_budget_confirm")).toEqual([]);
  fake.ok("grant_writer_inputs.select", { origin: "fixture", superseded_at: null });
  fake.ok("rpc.grant_budget_confirm", null);
  expect(await confirmBudget(7, 9, [])).toEqual({ ok: true, data: { budget_id: 9 } });
});
