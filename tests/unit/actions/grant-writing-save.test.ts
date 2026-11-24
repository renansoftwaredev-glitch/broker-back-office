// Grant writer Phase 4 Task 9 (spec §10.3, §11): saveSection and restoreVersion. A body is checked against SectionBodySchema before
// anything is read; checkDraft runs in staff mode on the proposal's input and only its trace flags (rules 3 and 4) go to
// grant_section_version_save, which sets the structural flags itself. Each refusal is said in the house words, read by code.
import { readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { restoreVersion, saveSection } from "@/lib/actions/grant-writing";
import type { SectionBody } from "@/lib/grants/writer/draft/body";
import { failure, fake } from "./fake-supabase";

const packet = JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8"));
const body: SectionBody = {
  paragraphs: [{
    sentences: [
      { id: 1, text: "The company has 41 employees.", kind: "fact", cites: ["fact:-1105"] }, // the fact says 14
      { id: 2, text: "This section describes the team.", kind: "framing", cites: [] },
      { id: 3, text: "The team builds sensors.", kind: "fact", cites: ["fact:-9999"] }, // no such ref: a structural flag, set in SQL
    ],
  }],
};

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_proposal_sections.select", { id: 21, proposal_id: 31 });
  fake.ok("grant_proposals.select", { application_id: 5, input_id: 41 });
  fake.ok("grant_applications.select", { client_id: 7 });
  fake.ok("grant_writer_inputs.select", { packet });
  fake.ok("rpc.grant_section_version_save", 51);
});

test("saveSection passes checkDraft's trace flags, and only those, with the body as a hand edit on its parent", async () => {
  expect(await saveSection(7, 21, body, 50)).toEqual({ ok: true, data: { version_id: 51 } });
  expect(fake.one("rpc.grant_section_version_save").payload).toEqual({
    p_section_id: 21, p_body: body, p_action: "manual_edit", p_parent_version_id: 50,
    p_trace_flags: [{ sentenceId: 1, rule: "number_untraced", detail: expect.stringContaining("41") }],
  });
});

test("ruling T14-a: an amount traces to a line of the proposal's current budget, or to one of its totals, when the sentence cites a line", async () => {
  fake.ok("grant_budgets.select", { id: 61 });
  fake.ok("grant_budget_lines.select", [
    { id: 71, period: 1, category: "personnel", funding_source: "request", amount_cents: 5_000_000 },
    { id: 72, period: 1, category: "equipment", funding_source: "request", amount_cents: null }, // no amount yet: still a line
  ]);
  const priced: SectionBody = { paragraphs: [{ sentences: [
    { id: 1, text: "We request $50,000 for outreach staff.", kind: "fact", cites: ["budget:71"] },
    { id: 2, text: "The whole request is $50,000.", kind: "fact", cites: ["budget:72"] },
    { id: 3, text: "It also asks for $9,000.", kind: "fact", cites: ["budget:71"] }, // equals no line and no total
  ] }] };
  expect(await saveSection(7, 21, priced, 50)).toEqual({ ok: true, data: { version_id: 51 } });
  expect(fake.one("rpc.grant_section_version_save").payload).toMatchObject({
    p_trace_flags: [{ sentenceId: 3, rule: "number_untraced", detail: expect.stringContaining("$9,000") }],
  });
  expect(fake.one("grant_budgets.select").filters).toEqual(expect.arrayContaining([["eq", "proposal_id", 31], ["eq", "current", true]]));
  expect(fake.one("grant_budget_lines.select").filters).toEqual(expect.arrayContaining([["eq", "budget_id", 61]]));
});

test("a body that fails SectionBodySchema is refused before the RPC", async () => {
  const bad = { paragraphs: [{ sentences: [{ id: 1, text: "A plan.", kind: "story", cites: [] }] }] } as unknown as SectionBody;
  expect(await saveSection(7, 21, bad, null)).toMatchObject({ ok: false, fieldErrors: expect.any(Object) });
  const twice: SectionBody = { paragraphs: [{ sentences: [{ id: 1, text: "A.", kind: "framing", cites: [] }, { id: 1, text: "B.", kind: "framing", cites: [] }] }] };
  expect(await saveSection(7, 21, twice, null)).toMatchObject({ ok: false });
  expect(fake.all("rpc.grant_section_version_save")).toHaveLength(0);
});

test("saveSection: a stale page, a promise word, an unconfirmed plan and a section not reached, each in words", async () => {
  fake.fail("rpc.grant_section_version_save", failure("40001"));
  expect(await saveSection(7, 21, body, 50)).toEqual({ ok: false, error: "This section changed while you were editing. Open it again." });
  fake.fail("rpc.grant_section_version_save", failure("GR044"));
  expect(await saveSection(7, 21, body, 50)).toEqual({ ok: false, error: CODE_MESSAGES.GR044 });
  fake.fail("rpc.grant_section_version_save", failure("GR103"));
  expect(await saveSection(7, 21, body, 50)).toEqual({ ok: false, error: CODE_MESSAGES.GR103 });
  fake.fail("rpc.grant_section_version_save", failure("42501"));
  expect(await saveSection(7, 21, body, 50)).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
  fake.ok("grant_proposal_sections.select", null);
  expect(await saveSection(7, 21, body, 50)).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
});

test("restoreVersion writes a revert copy of the named version, with that body's trace flags", async () => {
  // the version is on the proposal's research, and that research is current (Task 13 fix round 1 asks before a restore)
  fake.ok("grant_section_versions.select", { section_id: 21, body, input_id: 41 });
  fake.ok("grant_writer_inputs.select", { packet, origin: "fixture", superseded_at: null });
  expect(await restoreVersion(7, 49)).toEqual({ ok: true, data: { version_id: 51 } });
  expect(fake.one("rpc.grant_section_version_save").payload).toEqual({
    p_section_id: 21, p_body: null, p_action: "revert", p_parent_version_id: 49,
    p_trace_flags: [{ sentenceId: 1, rule: "number_untraced", detail: expect.stringContaining("41") }],
  });
  fake.ok("grant_section_versions.select", null);
  expect(await restoreVersion(7, 49)).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
});
