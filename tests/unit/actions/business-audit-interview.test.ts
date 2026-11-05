// Task AR-2 (ai-readiness-spec.md revision 2.1, §5, §6, §14.3, §15; C360): the owner interview's actions check every answer with AR-3a's
// save schema, list each problem against its field in plain words, and send the definer only the parsed answers, never the posted ones.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));

import { clearInterview, finishInterview, saveInterviewDraft } from "@/lib/actions/business-audit-interview";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { fake } from "./fake-supabase";

const base = { clientId: 7, auditId: 41, businessType: null, how: "phone" as const, ownerAgreed: true, notHealth: true };
const answers = { office_hours_week: 32, tasks: ["answering", "billing"], hours_answering: 6, hours_billing: 4.5, goal: "money" };
const SAVE = "rpc.business_audit_interview_save";

beforeEach(() => {
  fake.reset();
  refresh.mockClear();
  fake.ok("business_audits.select", { pack_key: "hvac" });
  fake.ok(SAVE, 9);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("a draft goes to the definer as the form holds it, with the member's own session, then the page reads again", async () => {
  expect(await saveInterviewDraft({ ...base, ownerAgreed: false, notHealth: false, how: null, answers: { goal: "time" } })).toEqual({ ok: true, data: { id: 9 } });
  expect(fake.one(SAVE).payload).toEqual({
    p_client_id: 7, p_audit_id: 41, p_business_type: null, p_answers: { goal: "time" }, p_how: null, p_owner_agreed: false, p_not_health: false, p_done: false,
  });
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 41]]));
  expect(refresh).toHaveBeenCalledOnce();
});

test("Save and finish sends done with the answers", async () => {
  expect(await finishInterview({ ...base, answers })).toEqual({ ok: true, data: { id: 9 } });
  expect(fake.one(SAVE).payload).toMatchObject({ p_answers: answers, p_how: "phone", p_owner_agreed: true, p_not_health: true, p_done: true });
});

// C360: zod's record discards an own __proto__ key; only the parsed output reaches the definer
test("a posted __proto__ key never reaches the definer: the parsed answers go, not the raw ones", async () => {
  const posted = JSON.parse('{"__proto__": {"admin": true}, "goal": "time"}') as Record<string, unknown>;
  expect(Object.hasOwn(posted, "__proto__")).toBe(true);
  await saveInterviewDraft({ ...base, answers: posted });
  const sent = (fake.one(SAVE).payload as { p_answers: Record<string, unknown> }).p_answers;
  expect(Object.keys(sent)).toEqual(["goal"]);
  expect(Object.hasOwn(sent, "__proto__")).toBe(false);
  expect(Object.getPrototypeOf(sent)).toBe(Object.prototype);
});

test("a key no question asks is refused before any save (the database refuses it too, C359)", async () => {
  for (const extra of [{ owner_name: "sam" }, { hours_typing: 2 }, { "Owner Name": "sam" }]) {
    expect(await saveInterviewDraft({ ...base, answers: { goal: "time", ...extra } }), JSON.stringify(extra)).toEqual({
      ok: false, error: "Check the highlighted fields.", fieldErrors: { answers: "The answers hold a question the interview does not ask." },
    });
  }
  expect(fake.all(SAVE)).toEqual([]);
});

test("a value outside its question's bound or choices gets that field's plain words, and nothing is saved", async () => {
  const cases: [Record<string, unknown>, string, string][] = [
    [{ office_hours_week: 401 }, "answers.office_hours_week", "Enter the total office hours a week, from 1 to 400."],
    [{ office_hours_week: "abc" }, "answers.office_hours_week", "Enter the total office hours a week, from 1 to 400."],
    [{ wage: 22.25 }, "answers.wage", "Enter the wage an hour in dollars, from 1 to 500, to the nearest 50 cents, or leave it blank."],
    [{ hours_billing: 0 }, "answers.hours_billing", "Enter the hours a week for: Sending invoices and chasing payments, from 0.5 to 80, in half hours."],
    [{ hours_billing: 6.3 }, "answers.hours_billing", "Enter the hours a week for: Sending invoices and chasing payments, from 0.5 to 80, in half hours."],
    [{ goal: "fame" }, "answers.goal", "Choose one of the answers to: Which matters most right now?"],
    [{ tasks: ["answering", "answering"] }, "answers.tasks", "Choose one of the answers to: Which of these take your team's time?"],
  ];
  for (const [given, field, words] of cases) {
    expect(await saveInterviewDraft({ ...base, answers: given }), JSON.stringify(given)).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { [field]: words } });
  }
  expect(fake.all(SAVE)).toEqual([]);
});

test("Save and finish lists every missing answer at once, each against its field, and saves nothing", async () => {
  const result = await finishInterview({ ...base, how: null, ownerAgreed: false, notHealth: false, answers: { tasks: ["billing"] } });
  expect(result).toEqual({
    ok: false, error: "Check the highlighted fields.",
    fieldErrors: {
      how: "Choose how we are talking.",
      ownerAgreed: CODE_MESSAGES.BA010,
      notHealth: CODE_MESSAGES.BA011,
      "answers.office_hours_week": "Enter the total office hours in a normal week.",
      "answers.hours_billing": "Enter the hours a week for: Sending invoices and chasing payments.",
      "answers.goal": "Choose what matters most right now.",
    },
  });
  expect(fake.all(SAVE)).toEqual([]);
  // a draft keeps the same partial answers
  expect(await saveInterviewDraft({ ...base, how: null, ownerAgreed: false, notHealth: false, answers: { tasks: ["billing"] } })).toMatchObject({ ok: true });
});

test("the business type: asked only when the audit has no industry, required then to finish, and an industry's own type rules the tasks", async () => {
  expect(await saveInterviewDraft({ ...base, businessType: "property", answers: {} })).toMatchObject({ fieldErrors: { businessType: "The audit's industry sets the business type." } });
  // an HVAC audit (job and estimate) has no tenants
  expect(await finishInterview({ ...base, answers: { ...answers, tasks: ["residents"], hours_residents: 3 } })).toMatchObject({
    fieldErrors: { "answers.tasks": "Only for property management: Tenant requests and maintenance jobs." },
  });
  expect(fake.all(SAVE)).toEqual([]);
  fake.ok("business_audits.select", { pack_key: null });
  expect(await finishInterview({ ...base, answers })).toMatchObject({ fieldErrors: { businessType: "Choose which of these fits best." } });
  expect(await finishInterview({ ...base, businessType: "property", answers: { ...answers, tasks: ["residents"], hours_residents: 3 } })).toMatchObject({ ok: true });
  expect(fake.one(SAVE).payload).toMatchObject({ p_business_type: "property", p_done: true });
});

test("the database's refusals come back in words; an audit the member cannot read is not found", async () => {
  fake.fail(SAVE, { code: "BA012", message: "x" });
  expect(await saveInterviewDraft({ ...base, answers: {} })).toEqual({ ok: false, error: CODE_MESSAGES.BA012 });
  fake.fail(SAVE, { code: "BA009", message: "x" });
  expect(await saveInterviewDraft({ ...base, answers: {} })).toEqual({ ok: false, error: CODE_MESSAGES.BA009 });
  fake.fail(SAVE, { code: "22023", message: "The answers are numbers and choices only (answer_keys)." });
  expect(await saveInterviewDraft({ ...base, answers: {} })).toEqual({ ok: false, error: "Could not save the interview. Please try again." });
  expect(refresh).not.toHaveBeenCalled();
  fake.reset();
  fake.ok("business_audits.select", null);
  expect(await saveInterviewDraft({ ...base, answers: {} })).toEqual({ ok: false, error: "Audit not found." });
  expect(fake.all(SAVE)).toEqual([]);
});

test("Clear deletes the audit's interview through its definer, then the page reads again", async () => {
  expect(await clearInterview({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.business_audit_interview_clear").payload).toEqual({ p_client_id: 7, p_audit_id: 41 });
  expect(refresh).toHaveBeenCalledOnce();
  fake.fail("rpc.business_audit_interview_clear", { code: "42501", message: "x" });
  expect(await clearInterview({ clientId: 7, auditId: 41 })).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
  expect(await clearInterview({ clientId: 0, auditId: 41 })).toMatchObject({ ok: false, fieldErrors: { clientId: "Invalid id" } });
});
