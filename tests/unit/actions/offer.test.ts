import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { saveAgencyOffer } from "@/lib/actions/offer";
import { DEFAULT_OFFER, toOfferForm, type OfferFormValues } from "@/lib/proposals/offer";
import { fake } from "./fake-supabase";

// Task 4's test form (tests/unit/proposals/offer.test.ts).
type FormPlan = OfferFormValues["plans"]["starter"];
const line = (title: string, monthly: string, module = "crm") => ({ module, title, what: `${title}: what`, why: `${title}: why`, monthly });
const plan = (name: string, monthly = "", setup = "", groups: FormPlan["groups"] = []): FormPlan => ({ name, monthly, setup, usage: "", term: "", groups, includes: [], ai_tier: "" });
const { addon_prices, service_prices, ai } = toOfferForm(DEFAULT_OFFER);
const form: OfferFormValues = { addon_prices, service_prices, ai, plans: {
    starter: plan("Starter", "497", "497", [{ title: "Your new platform", lines: [line("Every lead in one place", "497")] }]),
    growth: plan("Growth", "1497", "2500", [{ title: "Your new platform", lines: [line("Every lead in one place", "997"), line("Moving your data over", "500")] }]),
    complete: plan("Complete") },
  annual_discount: "16.67", answer_rate: "98", text_share: "95", text_seconds: "60", pilot_days: "14", onboarding_days: "7", validity_days: "30",
  booking_url: "https://cal.example.com/renan", reply_email: "renan@example.com", demo_url: "", faq: [] };

beforeEach(() => {
  fake.reset();
  fake.ok("agency_offer.upsert", [{ agency_id: 1 }]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const errorsFor = async (values: OfferFormValues, agency_id = 1) => {
  const result = await saveAgencyOffer({ agency_id, ...values });
  return result.ok ? null : (result.fieldErrors ?? {});
};

test("saves cents, basis points, the approved answers and the session user as updated_by, upserting on the agency", async () => {
  fake.ok("agency_offer.upsert", [{ agency_id: 1 }]);
  expect(await saveAgencyOffer({ agency_id: 1, ...form, faq: [{ question: "How long is setup?", answer: "Seven days." }] })).toEqual({ ok: true, data: { agency_id: 1 } });
  const call = fake.one("agency_offer.upsert");
  expect(call.payload).toMatchObject({ agency_id: 1, annual_discount_bp: 1667, updated_by: "user-1", plans: { starter: { monthly_cents: 49_700, groups: [{ lines: [{ monthly_cents: 49_700 }] }] } },
    terms: { demo_url: "" }, faq: [{ question: "How long is setup?", answer: "Seven days." }] });
  expect(Object.keys(call.payload as object).sort()).toEqual(["agency_id", "annual_discount_bp", "faq", "guarantee", "plans", "terms", "updated_by"]);
  expect(call.options).toEqual({ onConflict: "agency_id" });
});

test("an admin's save is refused by the database with the access message", async () => {
  fake.fail("agency_offer.upsert", { code: "42501", message: "new row violates row-level security policy" });
  expect(await saveAgencyOffer({ agency_id: 1, ...form })).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
});

test("refuses text-back wording, bad amounts and lines that do not add up before any write", async () => {
  const short = plan("Growth", "1497", "2500", [{ title: "Text back every missed call", lines: [line("Every lead in one place", "1000")] }]);
  // A bad amount is a field error; the checks across fields (the sum, the text-back wording) wait until every field reads.
  expect(await errorsFor({ ...form, plans: { ...form.plans, starter: plan("Starter", "4.975", "497", form.plans.starter.groups), growth: short } }))
    .toEqual({ "plans.starter.monthly": "Enter an amount like 497 or 497.50" });
  expect(await errorsFor({ ...form, plans: { ...form.plans, growth: short } })).toEqual({
    "plans.growth.groups.0.title": "Missed-call text-back is on hold until counsel confirms it.",
    "plans.growth.monthly": "The line prices add up to $1,000.00; the monthly fee is $1,497.00. Make them equal.",
  });
  expect(fake.all("agency_offer.upsert")).toHaveLength(0);
});

test("a bad agency id never reaches the database, and no row back is Agency not found", async () => {
  expect(await errorsFor(form, 0)).toEqual({ agency_id: "Invalid id" });
  expect(fake.all("agency_offer.upsert")).toHaveLength(0);
  fake.ok("agency_offer.upsert", []);
  expect(await saveAgencyOffer({ agency_id: 1, ...form })).toEqual({ ok: false, error: "Agency not found." });
});
