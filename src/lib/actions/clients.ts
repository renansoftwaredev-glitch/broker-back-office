"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { HELD_PACKS, isInternalPack } from "@/lib/packs/schema";
import { PLAN_KEYS, type PlanKey } from "@/lib/proposals/offer";
import { createServerSupabase } from "@/lib/supabase/server";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, MFA_WORDS, planSetArgs, recordId, type Supabase, timeZone } from "./common";
import type { ActionResult } from "./result";

const createClientSchema = z.object({
  name: z.string().trim().min(1, "Enter a name"),
  timezone: timeZone,
  location: z.object({
    name: z.string().trim().min(1, "Enter a location name"),
    address: z.string().trim().optional(),
    // Same format as the locations.phone check: E.164, or blank.
    phone: z.string().trim().regex(/^(\+[1-9][0-9]{1,14})?$/, "Use international format, for example +14155550123").optional(),
  }),
  packKey: z
    .string()
    .regex(/^[a-z0-9_-]+$/, "Choose a pack")
    .refine((key) => !HELD_PACKS.includes(key), "Choose a pack"), // FR56: not offered while on hold
  packVersion: z.number().int("Choose a pack version").min(1, "Choose a pack version"),
  planKey: z.enum(PLAN_KEYS, { error: "Choose a plan" }),
});

// Plain messages only: the database error text is never passed on to the user.
function describeError(error: { code?: string; message?: string }): string {
  if (error.message === "pack not found") return "That pack does not exist.";
  // The clients insert policy is owner/admin-only (with MFA): staff, or a session without MFA, land here.
  if (error.code === "42501") return "Only owners and admins can create clients.";
  if (error.code === "23514") return "Use international format for the phone number, for example +14155550123.";
  if (error.code && Object.hasOwn(CODE_MESSAGES, error.code)) return CODE_MESSAGES[error.code]!; // e.g. BA006, the healthcare guard
  console.error("create_client_with_pack failed", error.code); // the code only: the message can name tables and rows
  return "Could not create the client. Please try again.";
}

// Puts a new client on its plan, with the monthly fee the plan makes. A client made on an internal pack (FR33) is one of Trifecta's own
// accounts and never gets a plan fee (PL10, PL12): it is marked as an own account instead, which only an owner may do (PL003). Returns false
// when the call failed or was refused; the client then exists without its plan, and only the error's code is logged. `outcome` is the choice
// made here, from the stored pack: the form words and routes the follow-up from it, not from what it believed when it was sent.
async function startOnPlan(supabase: Supabase, clientId: number, planKey: PlanKey, internal: boolean): Promise<boolean> {
  const call = internal ? "client_internal_set" : "client_plan_set";
  const { error } = internal
    ? await supabase.rpc("client_internal_set", { p_client_id: clientId, p_internal: true })
    : await supabase.rpc("client_plan_set", planSetArgs({ p_client_id: clientId, p_plan_key: planKey, p_addons: [], p_ai_tier: null, p_use_plan_fee: true }));
  if (error) console.error(`${call} failed`, error.code);
  return !error;
}

// Creates a client in the caller's agency with its first location and the chosen pack, in one database call, then puts it on its plan.
export async function createClientWithPack(
  input: z.input<typeof createClientSchema>,
): Promise<ActionResult<{ clientId: number; planSet: boolean; outcome: "plan" | "own" }>> {
  const parsed = createClientSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    return { ok: false, error: "Check the highlighted fields.", fieldErrors };
  }
  const { name, timezone, location, packKey, packVersion, planKey } = parsed.data;

  const supabase = await createServerSupabase();
  // SEC-1: a full MFA session (aal2), from the session's verified claims, as begin() asks
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims.sub) return { ok: false, error: "Sign in to create a client." };
  if (auth.claims.aal !== "aal2") return { ok: false, error: MFA_WORDS };
  const userId = auth.claims.sub;

  // Row-level security shows the caller only their own agencies, and none until they have completed MFA.
  const { data: memberships, error: membershipError } = await supabase
    .from("agency_members")
    .select("agency_id")
    .eq("user_id", userId);
  if (membershipError) return { ok: false, error: describeError(membershipError) };
  const [membership, otherMembership] = memberships;
  if (!membership) {
    return { ok: false, error: "No agency found for your account. If you belong to one, complete MFA and retry." };
  }
  if (otherMembership) {
    return { ok: false, error: "Your account belongs to more than one agency, which is not supported yet." };
  }

  // Whether the pack is internal is read from its stored row, never from the input. No row: the create call below refuses it.
  const { data: pack, error: packError } = await supabase.from("packs").select("definition").match({ key: packKey, version: packVersion }).maybeSingle();
  if (packError) {
    console.error("read the pack failed", packError.code);
    return { ok: false, error: "Could not create the client. Please try again." };
  }

  const { data: clientId, error } = await supabase.rpc("create_client_with_pack", {
    p_agency_id: membership.agency_id,
    p_name: name,
    p_timezone: timezone,
    p_location: { name: location.name, address: location.address || null, phone: location.phone || null },
    p_pack_key: packKey,
    p_pack_version: packVersion,
  });
  if (error) return { ok: false, error: describeError(error) };
  const internal = isInternalPack(pack?.definition);
  const planSet = await startOnPlan(supabase, clientId, planKey, internal);
  // The sidebar's client list is read in the (app) layout, which a client-side navigation does not render again.
  revalidatePath("/", "layout");
  return { ok: true, data: { clientId, planSet, outcome: internal ? "own" : "plan" } };
}

// ---------------------------------------------------------------- delete and restore (ruling EN100)

const OWNER_ONLY = "Only an owner can delete or restore a client.";
const clientIdField = recordId("Choose a client");

// CR007 here means "not an owner of the client's agency" (client_delete and client_restore are for owners only), not the shared
// "owners and admins" sentence; CR036 is the typed name, said on its field.
function trashFailure(error: { code?: string; message?: string }, what: string) {
  if (error.code === "CR007") return fail(OWNER_ONLY);
  if (error.code === "CR036") return invalid({ name: CODE_MESSAGES.CR036! });
  return dbFailure(error, what);
}

// An owner of the client's agency deletes it by typing its name (the database checks both, then MFA). It leaves every list at once and
// waits in Deleted for 30 days, then the nightly purge removes it for good.
export async function deleteClient(input: { id: number; name: string }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const schema = z.object({ id: clientIdField, name: z.string().trim().min(1, "Type the client's name").max(200, "Type the client's name") });
    const { data, supabase } = await begin(schema, input);
    const { error } = await supabase.rpc("client_delete", { p_client_id: data.id, p_name: data.name });
    if (error) throw trashFailure(error, "delete the client");
    revalidatePath("/", "layout"); // the sidebar's client list
    return { ok: true, data: null };
  });
}

// An owner brings a client back from Deleted, with the status it had and everything in it.
export async function restoreClient(input: { id: number }): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: clientIdField }), input);
    const { error } = await supabase.rpc("client_restore", { p_client_id: data.id });
    if (error) throw trashFailure(error, "restore the client");
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  });
}
