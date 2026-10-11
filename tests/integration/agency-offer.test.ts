// Final review I1: a Plans and prices row saved before plans and entitlements reads. The plans migration added agency_offer.addons with the
// default '{}' on every existing row; such a row must read as "the defaults for every part", keeping its saved plans as they were (a saved
// blank price stays blank, go-live §8 step 1). The row is written as one was before the feature: no addons, so the column's default fills it.
import { afterAll, beforeAll, expect, test } from "vitest";
import { loadOfferState } from "@/lib/proposals/load";
import { PLAN_KEYS, toOfferForm } from "@/lib/proposals/offer";
import { offer } from "../fixtures/proposal";
import { Fixture, localAdmin, ok } from "./db";

const admin = localAdmin();
let fx: Fixture;

// The fixture's plans as a row saved before the feature holds them: no includes or AI tier (Complete has a blank monthly price).
const plans = Object.fromEntries(PLAN_KEYS.map((key) => [key, { ...offer.plans[key], includes: undefined, ai_tier: undefined }]));
const saved = JSON.parse(JSON.stringify(plans)); // JSON drops the undefined parts

beforeAll(async () => {
  fx = await Fixture.create(admin);
  const { annual_discount_bp, guarantee, terms, faq } = offer;
  ok(await admin.from("agency_offer").insert({ agency_id: fx.agencyId, plans: saved, annual_discount_bp, guarantee, terms, faq }).select("agency_id"), "save a pre-feature offer");
});

afterAll(async () => {
  await fx?.cleanup();
});

test("a pre-feature row (addons '{}') reads, with its saved plans and lines kept and the defaults for every add-on part", async () => {
  expect(ok(await admin.from("agency_offer").select("addons").eq("agency_id", fx.agencyId).single(), "read the row").addons).toEqual({});
  const { offer: read, unreadable } = await loadOfferState(admin as never, fx.agencyId);
  expect(unreadable).toBe(false);
  expect(read?.plans).toEqual(saved);
  expect(read?.plans.growth.groups.flatMap((g) => g.lines.map((l) => l.title))).toEqual(["Every lead in one place", "Estimate follow-up"]);
  expect(read?.addons).toEqual({ modules: {}, ai: {}, services: {} });
  // the form keeps the saved blank price blank and shows the launch prices of the parts the row never saved
  const form = toOfferForm(read!);
  expect([form.plans.starter.monthly, form.plans.complete.monthly]).toEqual(["497.00", ""]);
  expect(form.ai.growth.name).toBe("AI Plus");
});
