"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { HELD_PACKS } from "@/lib/packs/schema";
import { createServerSupabase } from "@/lib/supabase/server";
import { timeZone } from "./common";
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
});

// Plain messages only: the database error text is never passed on to the user.
function describeError(error: { code?: string; message?: string }): string {
  if (error.message === "pack not found") return "That pack does not exist.";
  // The clients insert policy is owner/admin-only (with MFA): staff, or a session without MFA, land here.
  if (error.code === "42501") return "Only owners and admins can create clients.";
  if (error.code === "23514") return "Use international format for the phone number, for example +14155550123.";
  console.error("create_client_with_pack failed", error);
  return "Could not create the client. Please try again.";
}

// Creates a client in the caller's agency with its first location and the chosen pack, in one database call.
export async function createClientWithPack(
  input: z.input<typeof createClientSchema>,
): Promise<ActionResult<{ clientId: number }>> {
  const parsed = createClientSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    return { ok: false, error: "Check the highlighted fields.", fieldErrors };
  }
  const { name, timezone, location, packKey, packVersion } = parsed.data;

  const supabase = await createServerSupabase();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: "Sign in to create a client." };

  // Row-level security shows the caller only their own agencies, and none until they have completed MFA.
  const { data: memberships, error: membershipError } = await supabase
    .from("agency_members")
    .select("agency_id")
    .eq("user_id", auth.user.id);
  if (membershipError) return { ok: false, error: describeError(membershipError) };
  const [membership, otherMembership] = memberships;
  if (!membership) {
    return { ok: false, error: "No agency found for your account. If you belong to one, complete MFA and retry." };
  }
  if (otherMembership) {
    return { ok: false, error: "Your account belongs to more than one agency, which is not supported yet." };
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
  // The sidebar's client list is read in the (app) layout, which a client-side navigation does not render again.
  revalidatePath("/", "layout");
  return { ok: true, data: { clientId } };
}
