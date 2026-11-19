// Grant platform Phase 5 Task 1: setApplicationLead checks its input before any query and says each database refusal in the house words,
// read by its code.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { addMilestone, moveOutsideTrack, planMilestones, setApplicationLead } from "@/lib/actions/grant-ops";
import { failure, fake } from "./fake-supabase";

const LEAD = "44444444-4444-4444-4444-444444444444";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7 });
});

test("setApplicationLead: a non-numeric id is the house invalid result, and nothing is asked of the database", async () => {
  expect(await setApplicationLead({ applicationId: "5" as unknown as number, userId: LEAD })).toMatchObject({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { applicationId: expect.any(String) },
  });
  expect(fake.all("rpc.grant_application_lead_set")).toHaveLength(0);
});

test("setApplicationLead: the database code is said in its words, whatever the text", async () => {
  fake.fail("rpc.grant_application_lead_set", failure("GR501", "any text"));
  expect(await setApplicationLead({ applicationId: 5, userId: LEAD })).toEqual({ ok: false, error: CODE_MESSAGES.GR501 });
  expect(CODE_MESSAGES.GR501).toBe("Choose a person who works on this customer's grants.");
  fake.fail("rpc.grant_application_lead_set", failure("GR004", "raw"));
  expect(await setApplicationLead({ applicationId: 5, userId: LEAD })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
  fake.fail("rpc.grant_application_lead_set", failure("42501", "application not found"));
  expect(await setApplicationLead({ applicationId: 5, userId: LEAD })).toEqual({
    ok: false,
    error: "This grant application was not found. Open the workspace's applications again.",
  });
});

test("setApplicationLead: a lead set returns the application", async () => {
  fake.ok("rpc.grant_application_lead_set", null);
  expect(await setApplicationLead({ applicationId: 5, userId: LEAD })).toEqual({ ok: true, data: { application_id: 5 } });
  expect(fake.all("rpc.grant_application_lead_set")[0]?.payload).toEqual({ p_application_id: 5, p_user_id: LEAD });
});

// Task 2: addMilestone and planMilestones
const MILESTONE = { applicationId: 5, kind: "client_documents" as const, dueAt: "2027-01-10T22:00:00Z", dueTz: "America/New_York", assigneeId: LEAD };

test("addMilestone: a kind outside the list or a time without its offset is refused before any query", async () => {
  expect(await addMilestone({ ...MILESTONE, kind: "party" as never, dueAt: "2027-01-10T22:00" })).toMatchObject({
    ok: false,
    fieldErrors: { kind: expect.any(String), dueAt: expect.any(String) },
  });
  expect(fake.all("rpc.grant_milestone_add")).toHaveLength(0);
});

test("addMilestone: sends the trimmed label (none when blank) and returns the milestone", async () => {
  fake.ok("rpc.grant_milestone_add", 41);
  expect(await addMilestone({ ...MILESTONE, label: "  Bank letters " })).toEqual({ ok: true, data: { milestone_id: 41 } });
  expect(await addMilestone({ ...MILESTONE, label: "  " })).toEqual({ ok: true, data: { milestone_id: 41 } });
  expect(fake.all("rpc.grant_milestone_add").map((c) => c.payload)).toEqual([
    { p_application_id: 5, p_kind: "client_documents", p_due_at: "2027-01-10T22:00:00Z", p_due_tz: "America/New_York", p_assignee: LEAD, p_label: "Bank letters" },
    { p_application_id: 5, p_kind: "client_documents", p_due_at: "2027-01-10T22:00:00Z", p_due_tz: "America/New_York", p_assignee: LEAD, p_label: undefined },
  ]);
});

test("addMilestone and planMilestones: each refusal is said in its words", async () => {
  fake.fail("rpc.grant_milestone_add", failure("GR501", "any text"));
  expect(await addMilestone(MILESTONE)).toEqual({ ok: false, error: CODE_MESSAGES.GR501 });
  fake.fail("rpc.grant_milestone_add", failure("P0002", "raw"));
  expect(await addMilestone(MILESTONE)).toEqual({ ok: false, error: expect.stringContaining("no primary contact") });
  fake.fail("rpc.grant_milestone_plan", failure("GR502", "raw"));
  expect(await planMilestones({ applicationId: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.GR502 });
  fake.fail("rpc.grant_milestone_plan", failure("P0002", "raw"));
  expect(await planMilestones({ applicationId: 5 })).toEqual({ ok: false, error: expect.stringContaining("no primary contact") });
  // review M1: 22023 is never read as "no primary contact"; T2 re-review: nor as the zone alone (the database raises it for the kind, the
  // time or the zone), so its words name all three
  fake.fail("rpc.grant_milestone_add", failure("22023", "raw"));
  expect(await addMilestone(MILESTONE)).toEqual({ ok: false, error: "This milestone's kind, due time or time zone was not accepted. Check all three, then add it again." });
  fake.fail("rpc.grant_milestone_plan", failure("42501", "raw"));
  expect(await planMilestones({ applicationId: 5 })).toEqual({ ok: false, error: expect.stringContaining("was not found") });
});

test("planMilestones: returns what it made and what was too late", async () => {
  fake.ok("rpc.grant_milestone_plan", { made: [3, 4], too_late: ["client_documents", "internal"] });
  expect(await planMilestones({ applicationId: 5 })).toEqual({ ok: true, data: { made: [3, 4], too_late: ["client_documents", "internal"] } });
});

// Task 6: moveOutsideTrack
const OUTSIDE = { applicationId: 5, toStage: "drafting" as const, note: "The customer prepares the file by hand." };

test("moveOutsideTrack: a bad id, a target other than drafting and a short note are refused before any query", async () => {
  expect(await moveOutsideTrack({ ...OUTSIDE, applicationId: "5" as unknown as number })).toMatchObject({ ok: false, fieldErrors: { applicationId: expect.any(String) } });
  expect(await moveOutsideTrack({ ...OUTSIDE, toStage: "client_review" as never })).toMatchObject({ ok: false, fieldErrors: { toStage: expect.any(String) } });
  expect(await moveOutsideTrack({ ...OUTSIDE, note: "short" })).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
  // T6 M5: the database counts characters, not UTF-16 units: five emoji are 10 units and 5 characters
  expect(await moveOutsideTrack({ ...OUTSIDE, note: "\u{1F600}".repeat(5) })).toMatchObject({ ok: false, fieldErrors: { note: "Use at least 10 characters" } });
  expect(fake.all("rpc.grant_application_outside_move")).toHaveLength(0);
});

test("moveOutsideTrack: a code is said in its words; a start returns the application", async () => {
  fake.fail("rpc.grant_application_outside_move", failure("GR513", "raw"));
  expect(await moveOutsideTrack(OUTSIDE)).toEqual({ ok: false, error: CODE_MESSAGES.GR513 });
  fake.fail("rpc.grant_application_outside_move", failure("GR006", "raw"));
  expect(await moveOutsideTrack(OUTSIDE)).toEqual({ ok: false, error: CODE_MESSAGES.GR006 });
  // T6 M5: with the note's length checked as the database does, its 22023 is the stage
  fake.fail("rpc.grant_application_outside_move", failure("22023", "raw"));
  expect(await moveOutsideTrack(OUTSIDE)).toEqual({ ok: false, error: "This application cannot start the outside track now. Open it again to see its stage." });
  fake.ok("rpc.grant_application_outside_move", null);
  expect(await moveOutsideTrack(OUTSIDE)).toEqual({ ok: true, data: { application_id: 5 } });
  expect(fake.all("rpc.grant_application_outside_move").at(-1)?.payload).toEqual({ p_application_id: 5, p_to_stage: "drafting", p_note: OUTSIDE.note });
});
