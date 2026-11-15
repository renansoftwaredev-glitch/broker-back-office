// Grant intelligence Task 23b (spec §7.1, §8; ruling T23-e): the staff judgement actions against the fake database. Recording checks its
// input at the boundary and the grant desk on the plan; deciding (confirm or reject) is an owner's or admin's only, checked in code before the
// database is called (which still refuses anyone else with GR004), and only for a judgement. Every refusal is said in the house words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { ADMIN_ONLY, CODE_MESSAGES } from "@/lib/actions/common";
import { decideJudgement, recordJudgement } from "@/lib/actions/grant-judgements";
import { failure, fake } from "./fake-supabase";

const rpcs = () => fake.calls.filter((c) => c.key.startsWith("rpc.grant_")).map((c) => c.key);
const judgement = { application_id: 12, requirement_id: 80, outcome: "met", note: " Lake County is rural on the USDA map " } as const;

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7 });
  fake.ok("grant_facts.select", { client_id: 7, field_key: null, value: { outcome: "met" } });
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_members.select", { role: "admin" });
  fake.ok("rpc.grant_judgement_add", 90);
  fake.ok("rpc.grant_fact_confirm", null);
  fake.ok("rpc.grant_fact_reject", null);
});

test("recordJudgement records the outcome with the trimmed note", async () => {
  expect(await recordJudgement(judgement)).toEqual({ ok: true, data: { fact_id: 90 } });
  expect(fake.one("rpc.grant_judgement_add").payload).toEqual({ p_application_id: 12, p_requirement_id: 80, p_outcome: "met", p_note: "Lake County is rural on the USDA map" });
});

test("recordJudgement checks its input before any call: an outcome of met or not met, and a note", async () => {
  const refused = async (over: Record<string, unknown>) => ((await recordJudgement({ ...judgement, ...over } as never)) as { fieldErrors?: Record<string, string> }).fieldErrors;
  expect(await refused({ outcome: "maybe" })).toEqual({ outcome: "Choose whether the requirement is met" });
  expect(await refused({ note: "  " })).toEqual({ note: "Say what the judgement rests on: the fact or document it cites" });
  expect(await refused({ note: "x".repeat(1001) })).toHaveProperty("note");
  expect(rpcs()).toEqual([]);
});

test("recordJudgement says each refusal in the house words", async () => {
  fake.fail("rpc.grant_judgement_add", failure("GR023", "any text")); // fix wave C: by code, never by text
  expect(await recordJudgement(judgement)).toEqual({ ok: false, error: "This rule is no longer on the grant. Open the application again: a rebuilt rule needs a new judgement." });
  fake.fail("rpc.grant_judgement_add", failure("42501", "requirement not found"));
  expect(await recordJudgement(judgement)).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
  fake.fail("rpc.grant_judgement_add", failure("GR006"));
  expect(await recordJudgement(judgement)).toEqual({ ok: false, error: CODE_MESSAGES.GR006 });
  fake.fail("rpc.grant_judgement_add", failure("22023", "This grant workspace is archived."));
  expect(await recordJudgement(judgement)).toEqual({ ok: false, error: "This grant workspace is archived. An owner or admin can restore it." });
  fake.fail("rpc.grant_judgement_add", failure("GR022", "any text"));
  expect(await recordJudgement(judgement)).toMatchObject({ ok: false, fieldErrors: { note: "Say what the judgement rests on: the fact or document it cites" } });
  fake.fail("rpc.grant_judgement_add", failure("22023", "Say what the judgement rests on."));
  expect(await recordJudgement(judgement)).toEqual({ ok: false, error: "This grant workspace is archived. An owner or admin can restore it." });
  fake.ok("grant_applications.select", null);
  expect(await recordJudgement(judgement)).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
});

test("decideJudgement confirms with what it was checked against, or rejects with why", async () => {
  expect(await decideJudgement({ fact_id: 90, approve: true, note: "Checked the USDA map" })).toEqual({ ok: true, data: { fact_id: 90 } });
  expect(fake.one("rpc.grant_fact_confirm").payload).toEqual({ p_fact_id: 90, p_note: "Checked the USDA map" });
  expect(await decideJudgement({ fact_id: 90, approve: false, note: "Wrong county" })).toEqual({ ok: true, data: { fact_id: 90 } });
  expect(fake.one("rpc.grant_fact_reject").payload).toEqual({ p_fact_id: 90, p_note: "Wrong county" });
  expect(((await decideJudgement({ fact_id: 90, approve: false, note: "" })) as { fieldErrors?: object }).fieldErrors).toHaveProperty("note");
});

test("decideJudgement is an owner's or admin's only, refused in code before the database is called, and only for a judgement", async () => {
  fake.ok("agency_members.select", { role: "staff" });
  expect(await decideJudgement({ fact_id: 90, approve: true, note: "Checked" })).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(rpcs()).toEqual([]);
  fake.ok("agency_members.select", { role: "owner" });
  fake.ok("grant_facts.select", { client_id: 7, field_key: "state", value: "TX" });
  expect(await decideJudgement({ fact_id: 90, approve: true, note: "Checked" })).toEqual({ ok: false, error: "This judgement was not found. Open the application again." });
  expect(rpcs()).toEqual([]);
  fake.ok("grant_facts.select", { client_id: 7, field_key: null, value: { outcome: "met" } });
  fake.fail("rpc.grant_fact_confirm", failure("22023"));
  expect(await decideJudgement({ fact_id: 90, approve: true, note: "Checked" })).toEqual({ ok: false, error: "This judgement was decided meanwhile, or the workspace was archived. Open the application again to see it." });
  fake.fail("rpc.grant_fact_confirm", failure("GR004"));
  expect(await decideJudgement({ fact_id: 90, approve: true, note: "Checked" })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
});

test("fix round 1 (M-2): an ended application or a closed grant is refused in the house words, on record and on decide", async () => {
  const ended = "This application has ended or its grant has closed, so its judgements can no longer change.";
  const refusal = failure("GR024", "any text"); // fix wave C: by code, never by text
  fake.fail("rpc.grant_judgement_add", refusal);
  expect(await recordJudgement(judgement)).toEqual({ ok: false, error: ended });
  fake.fail("rpc.grant_fact_confirm", refusal);
  expect(await decideJudgement({ fact_id: 90, approve: true, note: "Checked" })).toEqual({ ok: false, error: ended });
  fake.fail("rpc.grant_fact_reject", refusal);
  expect(await decideJudgement({ fact_id: 90, approve: false, note: "Wrong" })).toEqual({ ok: false, error: ended });
  // the old text under 22023 is no longer read as ended
  fake.fail("rpc.grant_fact_confirm", failure("22023", "This application has ended or its grant is closed, so its judgements no longer change."));
  expect(await decideJudgement({ fact_id: 90, approve: true, note: "Checked" })).toEqual({ ok: false, error: "This judgement was decided meanwhile, or the workspace was archived. Open the application again to see it." });
});

