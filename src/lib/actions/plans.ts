"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Database } from "@/lib/database.types";
import { AI_TIERS, type AiTier, isCore, type OfferSetup, offerSetup, sellableAddons } from "@/lib/plans/setup";
import { loadOfferState } from "@/lib/proposals/load";
import { MODULE_KEYS, type ModuleKey, MODULES } from "@/lib/proposals/modules";
import { DEFAULT_OFFER, PLAN_KEYS, type PlanKey } from "@/lib/proposals/offer";
import { attempt, begin, dbFailure, fail, invalid, recordId } from "./common";
import type { ActionResult } from "./result";

// client_plan_set takes any well-formed key (it is for admins, and audited), so this schema and the check against the offer are the guard on
// what a client may take as an add-on (plans spec §6.2). A core module is refused here, before anything is read.
const planSchema = z.object({
  client_id: recordId(),
  plan_key: z.enum(PLAN_KEYS, { error: "Choose a plan" }),
  addons: z
    .array(z.enum(MODULE_KEYS, { error: "Choose a module" }))
    .check((ctx) => {
      if (ctx.value.some(isCore)) ctx.issues.push({ code: "custom", message: "Core modules are always included", input: ctx.value });
    })
    .transform((keys) => [...new Set(keys)]),
  ai_tier: z.enum(AI_TIERS, { error: "Choose an AI tier, or none" }).nullable(),
  fee: z.enum(["plan", "keep"], { error: "Choose whether the fee follows the plan" }),
});

// Why the add-ons cannot be taken on this plan, or null when they can: a module an AI tier includes comes with the tier, and any other
// module must be one the plan leaves to sell (live, not in the plan). Only the offer decides, so this runs after it is read.
function addonProblem(addons: ModuleKey[], setup: OfferSetup, plan: PlanKey): string | null {
  const inTier = new Set(AI_TIERS.flatMap((tier) => setup.ai[tier].includes));
  if (addons.some((key) => inTier.has(key))) return "This comes with an AI tier, not on its own.";
  const sellable = new Set(sellableAddons(MODULES, setup, plan));
  return addons.some((key) => !sellable.has(key)) ? "This module cannot be added yet." : null;
}

// The generated types call every argument a string; p_ai_tier is null for "no AI add-on of its own" (the plan's tier, if it has one, applies).
type PlanSetArgs = Database["public"]["Functions"]["client_plan_set"]["Args"];
const planSetArgs = (args: Omit<PlanSetArgs, "p_ai_tier"> & { p_ai_tier: string | null }): PlanSetArgs => args as PlanSetArgs;

// Puts a client on a plan with its add-ons and AI add-on and, when asked, sets its monthly fee to what the plan makes (spec §6.2, §10). Only
// owners and admins may (staff get CR007); the database audits what changed. A price edit on Plans and prices never reaches this fee: only
// fee "plan" here writes it (FR69). The actor is the session's user, never the input.
export async function setClientPlan(input: {
  client_id: number;
  plan_key: PlanKey;
  addons: ModuleKey[];
  ai_tier: AiTier | null;
  fee: "plan" | "keep";
}): Promise<ActionResult<{ client_id: number; fee_set: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(planSchema, input);
    const { data: client, error: clientError } = await supabase.from("clients").select("agency_id").eq("id", data.client_id).maybeSingle();
    if (clientError) throw dbFailure(clientError, "change the plan");
    if (!client) throw fail("Client not found.");
    // No saved offer: the launch setup, as in the database. One that does not read: the database reads it part by part, which this cannot
    // repeat, so the add-ons are checked against the launch setup but the fee cannot follow a plan price nobody has seen.
    const { offer, unreadable } = await loadOfferState(supabase, client.agency_id);
    if (unreadable && data.fee === "plan") throw fail("Your saved plans could not be read, so the fee cannot follow the plan. Keep the current fee.");
    const setup = offerSetup(offer ?? DEFAULT_OFFER);
    const problem = addonProblem(data.addons, setup, data.plan_key);
    if (problem) throw invalid({ addons: problem });
    // An own account is never billed (PL10): a fee written here would count in Agency HQ's revenue. The form sends "keep" for one, but a stale
    // tab (an owner marked it while this form was open) or a direct call can still ask for "plan", so the account's flag decides, as read now.
    // Owners and admins can read the row; staff get no row and CR007 from the function.
    let useFee = data.fee === "plan";
    if (useFee) {
      const { data: plan, error: planError } = await supabase.from("client_plans").select("internal").eq("client_id", data.client_id).maybeSingle();
      if (planError) throw dbFailure(planError, "change the plan");
      useFee = !plan?.internal;
    }
    const { data: feeSet, error } = await supabase.rpc(
      "client_plan_set",
      planSetArgs({ p_client_id: data.client_id, p_plan_key: data.plan_key, p_addons: data.addons, p_ai_tier: data.ai_tier, p_use_plan_fee: useFee }),
    );
    if (error) throw dbFailure(error, "change the plan");
    // The sidebar, the usage notice and the client layout read the entitlements when they render, so they must render again.
    revalidatePath("/", "layout");
    return { ok: true, data: { client_id: data.client_id, fee_set: feeSet === true } };
  });
}

const internalSchema = z.object({ client_id: recordId(), internal: z.boolean({ error: "Choose whether this is Trifecta's own account" }) });

// Marks or unmarks Trifecta's own account: every module on, no caps (FR69). Only an owner may: an admin gets PL003 from the database, which
// audits the change.
export async function setClientInternal(input: { client_id: number; internal: boolean }): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(internalSchema, input);
    const { error } = await supabase.rpc("client_internal_set", { p_client_id: data.client_id, p_internal: data.internal });
    if (error) throw dbFailure(error, "change the own-account setting");
    revalidatePath("/", "layout");
    return { ok: true, data: { client_id: data.client_id } };
  });
}
