import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
// revalidatePath only works inside a running Next request; here it is a spy.
const revalidate = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidate }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { setClientInternal, setClientPlan } from "@/lib/actions/plans";
import { DEFAULT_OFFER } from "@/lib/proposals/offer";
import { fake } from "./fake-supabase";

type PlanInput = Parameters<typeof setClientPlan>[0];
const input: PlanInput = { client_id: 7, plan_key: "growth", addons: ["lender_hub"], ai_tier: "growth", fee: "plan" };
const refused = (addons: string) => ({ ok: false, error: "Check the highlighted fields.", fieldErrors: { addons } });

beforeEach(() => {
  fake.reset();
  revalidate.mockReset();
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_offer.select", DEFAULT_OFFER); // the launch setup: Growth includes AI Pro, lender hub is the one live add-on
  fake.ok("rpc.client_plan_set", true);
  fake.ok("rpc.client_internal_set", null);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

test("sends the plan change for the session's client", async () => {
  expect(await setClientPlan(input)).toEqual({ ok: true, data: { client_id: 7, fee_set: true } });
  expect(fake.one("rpc.client_plan_set").payload).toEqual({ p_client_id: 7, p_plan_key: "growth", p_addons: ["lender_hub"], p_ai_tier: "growth", p_use_plan_fee: true });
  expect(fake.one("clients.select").filters).toContainEqual(["eq", "id", 7]); // the offer is the one of the client's own agency
  expect(fake.one("agency_offer.select").filters).toContainEqual(["eq", "agency_id", 1]);
  expect(revalidate).toHaveBeenCalledOnce();
  expect(revalidate).toHaveBeenCalledWith("/", "layout"); // the sidebar, the usage notice and the client layout read the entitlements again
});

test("no AI tier of its own is sent as null, and keeping the fee says so", async () => {
  fake.ok("rpc.client_plan_set", false);
  expect(await setClientPlan({ ...input, ai_tier: null, fee: "keep" })).toEqual({ ok: true, data: { client_id: 7, fee_set: false } });
  expect(fake.one("rpc.client_plan_set").payload).toMatchObject({ p_ai_tier: null, p_use_plan_fee: false });
});

test("an own account never gets a plan fee, whatever the input says (a stale tab, a direct call)", async () => {
  fake.ok("client_plans.select", { internal: true }); // an owner marked the account while this form was open
  fake.ok("rpc.client_plan_set", false); // what the function answers when it was told not to set the fee
  expect(await setClientPlan({ ...input, fee: "plan" })).toEqual({ ok: true, data: { client_id: 7, fee_set: false } });
  expect(fake.one("rpc.client_plan_set").payload).toMatchObject({ p_client_id: 7, p_use_plan_fee: false });
  expect(fake.one("client_plans.select").filters).toContainEqual(["eq", "client_id", 7]);
  // Not an own account (or no plan row yet): the fee follows the plan as asked.
  fake.reset();
  fake.ok("clients.select", { agency_id: 1 });
  fake.ok("agency_offer.select", DEFAULT_OFFER);
  fake.ok("rpc.client_plan_set", true);
  fake.ok("client_plans.select", { internal: false });
  await setClientPlan({ ...input, fee: "plan" });
  fake.ok("client_plans.select", null);
  await setClientPlan({ ...input, fee: "plan" });
  expect(fake.all("rpc.client_plan_set").map((call) => (call.payload as { p_use_plan_fee: boolean }).p_use_plan_fee)).toEqual([true, true]);
});

test("a failed read of the own-account flag is a plain failure and changes nothing", async () => {
  fake.fail("client_plans.select", { code: "XX000", message: "boom" });
  expect(await setClientPlan(input)).toEqual({ ok: false, error: "Could not change the plan. Please try again." });
  expect(fake.all("rpc.client_plan_set")).toHaveLength(0);
});

test("an add-on listed twice is sent once", async () => {
  await setClientPlan({ ...input, addons: ["lender_hub", "lender_hub"] });
  expect(fake.one("rpc.client_plan_set").payload).toMatchObject({ p_addons: ["lender_hub"] });
});

test("a core module is refused before any call", async () => {
  expect(await setClientPlan({ ...input, addons: ["lender_hub", "crm"] })).toEqual(refused("Core modules are always included"));
  expect(await setClientPlan({ ...input, addons: ["automations"] })).toEqual(refused("Core modules are always included"));
  expect(fake.calls).toEqual([]); // not even the offer was read
  expect(revalidate).not.toHaveBeenCalled();
});

test("a planned module is refused as an add-on before any call", async () => {
  expect(await setClientPlan({ ...input, addons: ["white_label"] })).toEqual(refused("This module cannot be added yet."));
  expect(await setClientPlan({ ...input, addons: ["communities"] })).toEqual(refused("This module cannot be added yet."));
  expect(fake.all("rpc.client_plan_set")).toHaveLength(0);
  expect(revalidate).not.toHaveBeenCalled();
});

test("an AI module is refused as a one-module add-on", async () => {
  expect(await setClientPlan({ ...input, addons: ["ai_agents"] })).toEqual(refused("This comes with an AI tier, not on its own."));
  expect(fake.all("rpc.client_plan_set")).toHaveLength(0);
});

test("a module the owner put in an AI tier, or in the plan, is refused as an add-on too", async () => {
  const { starter } = DEFAULT_OFFER.plans;
  const edited = {
    ...DEFAULT_OFFER,
    plans: { ...DEFAULT_OFFER.plans, starter: { ...starter, includes: [...(starter.includes ?? []), "lender_hub" as const] } },
    addons: { ...DEFAULT_OFFER.addons, ai: { ...DEFAULT_OFFER.addons.ai, unlimited: { ...DEFAULT_OFFER.addons.ai.unlimited, includes: ["ai_agents" as const, "white_label" as const] } } },
  };
  fake.ok("agency_offer.select", edited);
  expect(await setClientPlan({ ...input, plan_key: "starter", addons: ["lender_hub"] })).toEqual(refused("This module cannot be added yet.")); // the plan has it
  expect(await setClientPlan({ ...input, addons: ["white_label"] })).toEqual(refused("This comes with an AI tier, not on its own.")); // a tier has it
  expect((await setClientPlan({ ...input, plan_key: "growth", addons: ["lender_hub"] })).ok).toBe(true); // Growth does not
  expect(fake.all("rpc.client_plan_set")).toHaveLength(1);
});

test("with no saved offer the launch setup decides", async () => {
  fake.ok("agency_offer.select", null);
  expect((await setClientPlan(input)).ok).toBe(true);
  expect(await setClientPlan({ ...input, addons: ["white_label"] })).toEqual(refused("This module cannot be added yet."));
});

test("with a saved offer that cannot be read, the launch setup decides the add-ons but the fee cannot follow the plan", async () => {
  fake.ok("agency_offer.select", { plans: "broken" }); // a row that does not pass the offer schema
  expect(await setClientPlan(input)).toEqual({ ok: false, error: "Your saved plans could not be read, so the fee cannot follow the plan. Keep the current fee." });
  expect(fake.all("rpc.client_plan_set")).toHaveLength(0);
  expect(revalidate).not.toHaveBeenCalled();
  expect((await setClientPlan({ ...input, fee: "keep" })).ok).toBe(true); // the plan itself can still change, the fee stays
  expect(fake.one("rpc.client_plan_set").payload).toMatchObject({ p_use_plan_fee: false });
});

test("a bad plan, AI tier, module key, fee choice or client id is refused before any call", async () => {
  const bad = (over: object) => setClientPlan({ ...input, ...over } as unknown as PlanInput);
  expect(await bad({ plan_key: "gold" })).toMatchObject({ ok: false, fieldErrors: { plan_key: "Choose a plan" } });
  expect(await bad({ ai_tier: "gold" })).toMatchObject({ ok: false, fieldErrors: { ai_tier: "Choose an AI tier, or none" } });
  expect(await bad({ addons: ["nope"] })).toMatchObject({ ok: false, fieldErrors: { "addons.0": "Choose a module" } });
  expect(await bad({ fee: "both" })).toMatchObject({ ok: false, fieldErrors: { fee: "Choose whether the fee follows the plan" } });
  expect(await bad({ client_id: 0 })).toMatchObject({ ok: false, fieldErrors: { client_id: "Invalid id" } });
  expect(fake.calls).toEqual([]);
});

test("a client the session cannot reach is not found", async () => {
  fake.ok("clients.select", null);
  expect(await setClientPlan(input)).toEqual({ ok: false, error: "Client not found." });
  expect(fake.all("rpc.client_plan_set")).toHaveLength(0);
});

test("staff get the owners-and-admins message", async () => {
  fake.fail("rpc.client_plan_set", { code: "CR007", message: "Only owners and admins can do this." });
  expect(await setClientPlan(input)).toEqual({ ok: false, error: CODE_MESSAGES.CR007 });
  expect(revalidate).not.toHaveBeenCalled();
});

test("another database failure reads in plain words and leaves the page as it was", async () => {
  fake.fail("rpc.client_plan_set", { code: "XX000", message: 'duplicate key value violates unique constraint "client_plans_pkey"' });
  expect(await setClientPlan(input)).toEqual({ ok: false, error: "Could not change the plan. Please try again." });
  expect(revalidate).not.toHaveBeenCalled();
});

test("an owner marks an account as Trifecta's own", async () => {
  expect(await setClientInternal({ client_id: 7, internal: true })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("rpc.client_internal_set").payload).toEqual({ p_client_id: 7, p_internal: true });
  expect(revalidate).toHaveBeenCalledWith("/", "layout");
});

test("an admin marking an own account gets the owner message", async () => {
  fake.fail("rpc.client_internal_set", { code: "PL003", message: "Only an owner can mark an account as the platform's own." });
  expect(await setClientInternal({ client_id: 7, internal: true })).toEqual({ ok: false, error: CODE_MESSAGES.PL003 });
  expect(revalidate).not.toHaveBeenCalled();
});

test("the own-account setting is a yes or no for a real client", async () => {
  expect(await setClientInternal({ client_id: 7, internal: "yes" as unknown as boolean })).toMatchObject({ ok: false, fieldErrors: { internal: expect.any(String) } });
  expect(await setClientInternal({ client_id: -1, internal: true })).toMatchObject({ ok: false, fieldErrors: { client_id: "Invalid id" } });
  expect(fake.calls).toEqual([]);
});

test("signed out, nothing is read or written", async () => {
  fake.user = null;
  expect(await setClientPlan(input)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(await setClientInternal({ client_id: 7, internal: true })).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toEqual([]);
});
