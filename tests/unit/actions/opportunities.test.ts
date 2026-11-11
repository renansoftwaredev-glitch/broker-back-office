import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
// the client's team (owners' emails), as the board reads it (Task QF-4: Show more names each card's owner)
vi.mock("@/lib/data/team", () => ({ getClientTeam: async () => [{ userId: "44444444-4444-4444-4444-444444444444", role: "staff", email: "jane.doe@example.com" }] }));

import { createOpportunity, moreDealCards, moveOpportunity, updateOpportunity } from "@/lib/actions/opportunities";
import { MAX_VALUE_CENTS } from "@/lib/money";
import { fake } from "./fake-supabase";

const ME = "11111111-1111-1111-1111-111111111111";
const STRANGER = "33333333-3333-3333-3333-333333333333";
const base = { client_id: 7, pipeline_id: 4, stage_id: 11, name: " Roof repair " };

beforeEach(() => {
  fake.reset();
  fake.user = { id: ME };
  fake.ok("field_definitions.select", []);
  fake.ok("pipeline_stages.select", { kind: "open" });
  fake.ok("opportunities.insert", [{ id: 21 }]);
  fake.ok("opportunities.update", [{ id: 21 }]);
  fake.ok("rpc.move_opportunity", null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- createOpportunity

test("creates a deal in an open stage of the pipeline", async () => {
  const result = await createOpportunity({ ...base, value_cents: 750050, contact_id: 5, owner_user_id: ME, custom: {} });
  expect(result).toEqual({ ok: true, data: { id: 21 } });
  expect(fake.one("pipeline_stages.select").filters).toEqual(
    expect.arrayContaining([["eq", "id", 11], ["eq", "pipeline_id", 4], ["eq", "client_id", 7]]),
  );
  expect(fake.one("opportunities.insert").payload).toEqual({
    client_id: 7,
    pipeline_id: 4,
    stage_id: 11,
    name: "Roof repair",
    value_cents: 750050,
    contact_id: 5,
    owner_user_id: ME,
    custom: {},
  });
});

test("the value is whole cents and not negative", async () => {
  for (const value_cents of [-1, 10.5, 1e20]) {
    expect(await createOpportunity({ ...base, value_cents })).toMatchObject({ ok: false, fieldErrors: { value_cents: expect.any(String) } });
  }
  expect(fake.all("opportunities.insert")).toHaveLength(0);
});

test("a deal value above MAX_VALUE_CENTS is a field error", async () => {
  const result = await createOpportunity({ ...base, value_cents: 100_000_000_001 });
  expect(result).toMatchObject({ ok: false, fieldErrors: { value_cents: "Enter $1,000,000,000.00 or less" } });
  expect(fake.all("opportunities.insert")).toHaveLength(0);
  expect(await createOpportunity({ ...base, value_cents: MAX_VALUE_CENTS })).toEqual({ ok: true, data: { id: 21 } });
});

test.each([
  ["a stage that is not in this pipeline", null, "Choose a stage from this pipeline"],
  ["a won stage", { kind: "won" }, "New deals start in an open stage"],
  ["a lost stage", { kind: "lost" }, "New deals start in an open stage"],
])("refuses %s, so status and closed_at always match the stage", async (_label, stage, message) => {
  fake.ok("pipeline_stages.select", stage);
  const result = await createOpportunity(base);
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { stage_id: message } });
  expect(fake.all("opportunities.insert")).toHaveLength(0);
});

test("custom values are checked against the client's opportunity fields", async () => {
  fake.ok("field_definitions.select", [{ key: "install_date", type: "date", options: null, required: true }]);
  expect(await createOpportunity({ ...base, custom: {} })).toMatchObject({ ok: false, fieldErrors: { "custom.install_date": "Required" } });
  expect(fake.one("field_definitions.select").filters).toContainEqual(["eq", "object", "opportunity"]);
  expect(await createOpportunity({ ...base, custom: { install_date: "2026-11-02" } })).toEqual({ ok: true, data: { id: 21 } });
});

test("an owner outside the agency team is refused", async () => {
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", []);
  const result = await createOpportunity({ ...base, owner_user_id: STRANGER });
  expect(result).toMatchObject({ ok: false, fieldErrors: { owner_user_id: "Not a team member for this client" } });
  expect(fake.all("opportunities.insert")).toHaveLength(0);
});

test("a contact of another client is a plain message, not SQL text", async () => {
  fake.fail("opportunities.insert", { code: "23503", message: 'violates foreign key constraint "opportunities_client_id_contact_id_fkey"' });
  expect(await createOpportunity({ ...base, contact_id: 99 })).toEqual({
    ok: false,
    error: "A linked record does not exist for this client.",
  });
});

test("create fails when signed out", async () => {
  fake.user = null;
  expect(await createOpportunity(base)).toEqual({ ok: false, error: "Sign in to continue." });
});

// ---------------------------------------------------------------- updateOpportunity

test("updates only the given fields; stage, pipeline and status can only change through moveOpportunity", async () => {
  const result = await updateOpportunity({
    client_id: 7,
    id: 21,
    name: "Roof replacement",
    value_cents: 900000,
    stage_id: 12,
    pipeline_id: 5,
    status: "won",
    closed_at: "2026-01-01T00:00:00Z",
  } as never);
  expect(result).toEqual({ ok: true, data: { id: 21 } });
  const call = fake.one("opportunities.update");
  expect(call.payload).toEqual({ name: "Roof replacement", value_cents: 900000 });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 21]]));
});

test("update merges custom over the stored values and validates the result; null removes a key", async () => {
  const defs = [
    { key: "install_date", type: "date", options: null, required: true },
    { key: "lost_reason", type: "text", options: null, required: false },
  ];
  fake.ok("field_definitions.select", defs);
  fake.ok("opportunities.select", { custom: { install_date: "2026-11-02", lost_reason: "price" } });
  await updateOpportunity({ client_id: 7, id: 21, custom: { lost_reason: "timing" } });
  expect(fake.one("opportunities.update").payload).toEqual({ custom: { install_date: "2026-11-02", lost_reason: "timing" } });
  await updateOpportunity({ client_id: 7, id: 21, custom: { lost_reason: null } });
  expect(fake.all("opportunities.update")[1]?.payload).toEqual({ custom: { install_date: "2026-11-02" } });
  expect(await updateOpportunity({ client_id: 7, id: 21, custom: { install_date: null } })).toMatchObject({
    ok: false,
    fieldErrors: { "custom.install_date": "Required" },
  });
  expect(fake.all("opportunities.update")).toHaveLength(2);
});

test("a funded deal's locked funding figures are refused in words, not as a sign-in problem (CR033, Funding Task 26)", async () => {
  fake.ok("field_definitions.select", [{ key: "funded_on", type: "date", options: null, required: false }]);
  fake.ok("opportunities.select", { custom: { funded_on: "2026-10-09" } });
  fake.fail("opportunities.update", { code: "CR033", message: "any wording at all" });
  expect(await updateOpportunity({ client_id: 7, id: 21, custom: { funded_on: "2026-10-08" } })).toEqual({
    ok: false,
    error: "The funding figures are locked once the deal is marked funded, so the fee and commission stay true. They cannot be edited.",
  });
});

test("update validates the owner like create", async () => {
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", []);
  expect(await updateOpportunity({ client_id: 7, id: 21, owner_user_id: STRANGER })).toMatchObject({
    ok: false,
    fieldErrors: { owner_user_id: "Not a team member for this client" },
  });
  expect(fake.all("opportunities.update")).toHaveLength(0);
});

test("update: nothing to change and not found", async () => {
  expect(await updateOpportunity({ client_id: 7, id: 21 })).toEqual({ ok: false, error: "Nothing to change." });
  fake.ok("opportunities.update", []);
  expect(await updateOpportunity({ client_id: 7, id: 21, name: "x" })).toEqual({ ok: false, error: "Deal not found." });
});

// ---------------------------------------------------------------- moveOpportunity

test("moves a deal with one database call", async () => {
  expect(await moveOpportunity(21, 12)).toEqual({ ok: true, data: { id: 21 } });
  expect(fake.calls).toHaveLength(1);
  expect(fake.one("rpc.move_opportunity").payload).toEqual({ p_opportunity_id: 21, p_stage_id: 12 });
});

test.each([
  [{ code: "CR001", message: "opportunity not found" }, "Deal not found."],
  [{ code: "CR002", message: "stage does not belong to the opportunity's pipeline" }, "That stage is not in this deal's pipeline."],
  [{ code: "42501", message: "permission denied for function move_opportunity" }, /do not have access/],
  [{ code: "23503", message: "violates foreign key constraint" }, /linked record/],
])("maps database error %j to a plain message", async (dbError, expected) => {
  fake.fail("rpc.move_opportunity", dbError);
  expect(await moveOpportunity(21, 12)).toMatchObject({ ok: false, error: typeof expected === "string" ? expected : expect.stringMatching(expected) });
});

test("the errors are told apart by code, not by message text", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.move_opportunity", { code: "P0001", message: "opportunity not found" });
  expect(await moveOpportunity(21, 12)).toEqual({ ok: false, error: "Could not move the deal. Please try again." });
  fake.fail("rpc.move_opportunity", { code: "CR001", message: "any wording at all" });
  expect(await moveOpportunity(21, 12)).toEqual({ ok: false, error: "Deal not found." });
});

test("an unknown database error does not leak its text", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.move_opportunity", { code: "XX000", message: 'relation "secret_table" exploded' });
  expect(await moveOpportunity(21, 12)).toEqual({ ok: false, error: "Could not move the deal. Please try again." });
  expect(log).toHaveBeenCalledOnce();
});

test("move refuses bad ids and a signed-out caller before any query", async () => {
  expect(await moveOpportunity(0, 12)).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  expect(await moveOpportunity(21, 1.5)).toMatchObject({ ok: false, fieldErrors: { stage_id: expect.any(String) } });
  fake.user = null;
  expect(await moveOpportunity(21, 12)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});

// ---------------------------------------------------------------- Task QF-4 (QA-2 SC1): a board column's Show more

const cardRow = (id: number, extra: Record<string, unknown> = {}) => ({
  id, name: `Deal ${id}`, value_cents: 125_000, status: "open", stage_id: 4, stage_entered_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  owner_user_id: null, contact_id: null, first_name: null, last_name: null, email: null, phone: null, ...extra,
});

test("Show more reads one column's next 20 cards, older than the last one shown, as the board's cards", async () => {
  const OWNER = "44444444-4444-4444-4444-444444444444";
  fake.ok("rpc.pipeline_board_cards", [cardRow(80, { contact_id: 9, first_name: "Ann", last_name: "Lee", owner_user_id: OWNER }), cardRow(79, { owner_user_id: "gone" })]);
  const result = await moreDealCards(7, 3, 4, 81);
  expect(fake.one("rpc.pipeline_board_cards").payload).toEqual({ p_client_id: 7, p_pipeline_id: 3, p_stage_id: 4, p_before: 81 });
  expect(result).toEqual({
    ok: true,
    data: [
      { id: 80, name: "Deal 80", value: "$1,250.00", value_cents: 125_000, status: "open", stage_id: 4, contact: "Ann Lee", owner: { email: "jane.doe@example.com", initials: "JD" }, days: 3 },
      { id: 79, name: "Deal 79", value: "$1,250.00", value_cents: 125_000, status: "open", stage_id: 4, contact: null, owner: { email: "Someone no longer on this client", initials: "?" }, days: 3 },
    ],
  });
});

test("Show more refuses bad ids and a signed-out caller before any read", async () => {
  expect(await moreDealCards(7, 3, 4, 0)).toMatchObject({ ok: false, fieldErrors: { before: expect.any(String) } });
  expect(await moreDealCards(7, 0, 4, 9)).toMatchObject({ ok: false, fieldErrors: { pipelineId: expect.any(String) } });
  fake.user = null;
  expect(await moreDealCards(7, 3, 4, 9)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});
