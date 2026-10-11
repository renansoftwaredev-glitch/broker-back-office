"use server";

import { z } from "zod";
import { one } from "@/lib/data/load";
import { requireFundingClient } from "@/lib/data/lenders";
import { ENTITY_TYPES } from "@/lib/funding/lenders";
import { isState } from "@/lib/funding/rules";
import { findSensitive } from "@/lib/funding/sensitive";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, CODE_MESSAGES, dbFailure, email, fail, idOnly, optionalDay, optionalText, optionalWhole, phone, recordId } from "./common";
import type { ActionResult } from "./result";
import { openVaultItem } from "./vault";

// The broker profile and the program hub (Funding Task 22, spec §5.2). Renan applies on each lender's own site: the hub tracks the
// application as a deal and makes its follow-up when he marks it submitted. The programs themselves come from Task 21's
// loadLenderDirectory (carry 1); vault answers open through Task 8's openVaultItem (carry 6). Each needs the lender hub on the client's
// plan (plans spec §9.4: requireModule, PL001).

const PACK_ONLY = "Programs and the broker profile are for clients on the funding pack.";
const SENSITIVE = CODE_MESSAGES.CR020!;
const PAST_SUBMITTED = "This application is already past Submitted.";

// ---------------------------------------------------------------- the broker profile

// Each field as typed; blank is not on file (null).
export type BrokerProfileInput = {
  client_id: number;
  legal_name: string;
  dba: string;
  entity_type: string;
  formed_on: string;
  address: string;
  website: string;
  privacy_policy_url: string;
  phone: string;
  email: string;
  sales_staff: string;
  states_served: string; // two-letter codes, separated by commas or spaces
  trade_references: string; // one reference per line
  insurance_carrier: string;
  insurance_expires_on: string;
};

const webAddress = z
  .string()
  .trim()
  .max(500, "Use 500 characters or fewer")
  .refine((t) => t === "" || /^https?:\/\/\S+$/i.test(t), "Use a web address that starts with https:// or http://")
  .transform((t) => t || null);

const profileSchema = z.object({
  client_id: recordId(),
  legal_name: optionalText(200),
  dba: optionalText(200),
  entity_type: z.enum(["", ...ENTITY_TYPES], { error: "Choose an entity type from the list" }).transform((v) => v || null),
  formed_on: optionalDay,
  // the database refuses an SSN or a card number here too (CR020); this names the field
  address: optionalText(500).refine((t) => !t || findSensitive(t) === null, SENSITIVE),
  website: webAddress,
  privacy_policy_url: webAddress,
  phone,
  email,
  sales_staff: optionalWhole(0, 100_000),
  states_served: z.string().transform((t, ctx) => {
    const codes = t.split(/[\s,]+/).filter(Boolean).map((s) => s.toUpperCase());
    if (!codes.every(isState) || codes.length > 60) ctx.issues.push({ code: "custom", message: "Use two-letter state codes, such as FL, NY", input: t });
    return codes.length === 0 ? null : [...new Set(codes)];
  }),
  // FC38: trade_references, as references is a reserved word. Lenders such as Kapitus ask for two.
  trade_references: z.string().transform((t, ctx) => {
    const lines = t.split("\n").map((s) => s.trim()).filter(Boolean);
    if (lines.length > 10 || lines.some((line) => line.length > 200)) ctx.issues.push({ code: "custom", message: "Use up to 10 lines of 200 characters", input: t });
    else if (lines.some((line) => findSensitive(line) !== null)) ctx.issues.push({ code: "custom", message: SENSITIVE, input: t });
    return lines.length === 0 ? null : lines.map((text) => ({ text }));
  }),
  insurance_carrier: optionalText(200),
  insurance_expires_on: optionalDay,
});

// Saves the client's one broker profile (entered once, spec §5.2). EIN, date of birth and SSN are vault values and the broker kit vault
// documents (the vault panel on the same page); the figures are computed, never typed here.
export async function saveBrokerProfile(input: BrokerProfileInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(profileSchema, input);
    await requireFundingClient(supabase, data.client_id, PACK_ONLY);
    await requireModule(data.client_id, "lender_hub");
    const { data: rows, error } = await supabase.from("broker_profiles").upsert(data, { onConflict: "client_id" }).select("id");
    if (error) throw dbFailure(error, "save the broker profile"); // a sensitive number the check above missed: CR020's words
    const row = rows?.[0];
    if (!row) throw fail("Could not save the broker profile. Please try again.");
    return { ok: true, data: { id: row.id } };
  });
}

// ---------------------------------------------------------------- applying

const programOnly = z.object({ program_id: recordId() });

// Starts the application to a program: its tracker deal in the funding pack's Lender programs pipeline at Applying, named after the
// program and stored on it (lender_programs.opportunity_id), and the lender from prospect to applying through lender_set_status (Task 21,
// which audits it; never directly). Started already: the existing deal, and nothing is added.
export async function startProgram(input: { program_id: number }): Promise<ActionResult<{ opportunity_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(programOnly, input);
    const { data: program, error } = await supabase
      .from("lender_programs")
      .select("id, client_id, lender_id, name, opportunity_id, lenders!lender_programs_client_id_lender_id_fkey(status)")
      .eq("id", data.program_id)
      .maybeSingle();
    if (error) throw dbFailure(error, "check the program");
    if (!program) throw fail("Program not found.");
    const clientId = program.client_id;
    await requireFundingClient(supabase, clientId, PACK_ONLY);
    await requireModule(clientId, "lender_hub");

    let dealId = program.opportunity_id;
    if (dealId === null) {
      const { data: stage, error: stageError } = await supabase
        .from("pipeline_stages")
        .select("id, pipeline_id, pipelines!inner(key)")
        .eq("client_id", clientId)
        .eq("key", "applying")
        .eq("pipelines.key", "lender_programs")
        .maybeSingle();
      if (stageError) throw dbFailure(stageError, "find the Lender programs pipeline");
      if (!stage) throw fail("This client has no Lender programs pipeline.");
      const { data: deals, error: dealError } = await supabase
        .from("opportunities")
        .insert({ client_id: clientId, pipeline_id: stage.pipeline_id, stage_id: stage.id, name: program.name, owner_user_id: userId })
        .select("id");
      if (dealError) throw dbFailure(dealError, "start the application");
      const made = deals?.[0]?.id;
      if (made === undefined) throw fail("Could not start the application. Please try again.");
      // stored only while no other start has stored one: two starts at once keep one deal
      const { data: linked, error: linkError } = await supabase
        .from("lender_programs")
        .update({ opportunity_id: made })
        .eq("client_id", clientId)
        .eq("id", program.id)
        .is("opportunity_id", null)
        .select("id");
      if (linkError) throw dbFailure(linkError, "start the application");
      if (linked && linked.length > 0) dealId = made;
      else {
        const { error: deleteError } = await supabase.from("opportunities").delete().eq("client_id", clientId).eq("id", made);
        if (deleteError) throw dbFailure(deleteError, "start the application");
        const { data: again, error: againError } = await supabase.from("lender_programs").select("opportunity_id").eq("id", program.id).maybeSingle();
        if (againError) throw dbFailure(againError, "start the application");
        dealId = again?.opportunity_id ?? null;
        if (dealId === null) throw fail("Could not start the application. Please try again.");
      }
    }

    if (one(program.lenders)?.status === "prospect") {
      const { error: statusError } = await supabase.rpc("lender_set_status", { p_lender_id: program.lender_id, p_status: "applying" });
      if (statusError) throw dbFailure(statusError, "mark the lender as applying");
    }
    return { ok: true, data: { opportunity_id: dealId } };
  });
}

// Renan has submitted the application on the lender's site: program_mark_submitted moves the tracker deal to Submitted and makes the
// follow-up task, due at the lender's stated reply time, else in NO_REPLY_BUSINESS_DAYS business days (the database works the date out).
export async function markProgramSubmitted(input: { program_id: number }): Promise<ActionResult<{ task_id: number; due_at: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(programOnly, input);
    // a program the caller cannot see (or the plan hides) reads as no row and goes on to the function, which refuses it
    const { data: program, error: readError } = await supabase.from("lender_programs").select("client_id").eq("id", data.program_id).maybeSingle();
    if (readError) throw dbFailure(readError, "check the program");
    if (program) await requireModule(program.client_id, "lender_hub");
    const { data: taskId, error } = await supabase.rpc("program_mark_submitted", { p_program_id: data.program_id });
    // both refusals are 22023; the function raises these two texts and no other (fix round 1, I1)
    if (error?.code === "22023") throw fail(error.message === PAST_SUBMITTED ? PAST_SUBMITTED : "Start the application first.");
    if (error) throw dbFailure(error, "mark the program submitted");
    const { data: task, error: taskError } = await supabase.from("tasks").select("due_at").eq("id", taskId).maybeSingle();
    if (taskError) throw dbFailure(taskError, "read the follow-up task");
    return { ok: true, data: { task_id: taskId, due_at: task?.due_at ?? null } };
  });
}

// ---------------------------------------------------------------- the application pack

type OpenReason = "review" | "submission" | "client_request" | "other";

// Kapitus asks for the last 4 digits of the owner's SSN (carry 5): the SSN opens through the vault's own open (openVaultItem: the vault
// power, a reason, MFA in the last 5 minutes, logged first), and only its last 4 digits leave the server. The application pack is part of
// the program hub, so the value's client needs the lender hub; a value the caller cannot see goes on to the vault's open, which refuses it.
export async function openLastFour(input: { id: number; reason: OpenReason; reason_text: string }): Promise<ActionResult<{ value: string } | { stepUp: true }>> {
  return attempt<{ value: string } | { stepUp: true }>(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { data: value, error } = await supabase.from("vault_values").select("client_id").eq("id", data.id).maybeSingle();
    if (error) throw dbFailure(error, "check the item");
    if (value) await requireModule(value.client_id, "lender_hub");
    const { reason, reason_text } = Object(input) as Partial<typeof input>;
    const opened = await openVaultItem({ kind: "value", id: data.id, reason: reason as OpenReason, reason_text: reason_text as string });
    if (!opened.ok) return opened;
    if ("stepUp" in opened.data) return { ok: true, data: { stepUp: true } };
    if (!("value" in opened.data)) return { ok: false, error: "Could not open this item. Please try again." };
    return { ok: true, data: { value: opened.data.value.slice(-4) } };
  });
}
