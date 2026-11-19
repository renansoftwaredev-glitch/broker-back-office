"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { MilestoneKind } from "@/lib/grants/ops/contract";
import { MILESTONE_WORDS } from "@/lib/grants/ops/milestones";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, dbFailure, fail, optionalText, recordId, requiredText, timeZone, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant platform Phase 5 (spec §5.1, §5.2, §5.9, §8): the application's lead and its milestones. Owners and admins choose anyone who works on
// the customer's grants; staff take an application with no lead for themselves (grant_application_lead_set decides, and tells the new lead).
// Milestones are CRM tasks on the workspace's primary contact (grant_milestone_add and grant_milestone_plan write both). Each refusal is said in
// the house words, read by its code, never by the message text.

const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
// P0002 from the milestone writers: the workspace has no primary contact (its own code, review M1)
const NO_PRIMARY_CONTACT = "This customer has no primary contact, and milestone tasks go on that contact. Choose one on the customer's workspace first.";

// The application through row-level security, with the grant desk on its client's plan.
async function reachable(supabase: Supabase, applicationId: number): Promise<void> {
  const { data, error } = await supabase.from("grant_applications").select("client_id").eq("id", applicationId).maybeSingle();
  if (error) throw dbFailure(error, "read the grant application");
  if (!data) throw fail(APPLICATION_NOT_FOUND);
  await requireModule(data.client_id, "grant_desk");
}

const leadSchema = z.object({ applicationId: recordId(), userId: z.guid({ error: "Choose a person" }) });

// Makes a person the lead of an application. GR501: not someone who works on this customer's grants; GR004: staff replacing a lead.
export async function setApplicationLead(input: z.input<typeof leadSchema>): Promise<ActionResult<{ application_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(leadSchema, input);
    await reachable(supabase, data.applicationId);
    const { error } = await supabase.rpc("grant_application_lead_set", { p_application_id: data.applicationId, p_user_id: data.userId });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error) throw dbFailure(error, "choose the lead");
    refresh();
    return { ok: true, data: { application_id: data.applicationId } };
  });
}

const milestoneSchema = z.object({
  applicationId: recordId(),
  kind: z.enum(Object.keys(MILESTONE_WORDS) as [MilestoneKind], { error: "Choose what this milestone is" }),
  dueAt: z.iso.datetime({ offset: true, error: "Enter the due date and time" }),
  dueTz: timeZone,
  assigneeId: z.guid({ error: "Choose a person" }),
  label: optionalText(200), // shown on the grant pages only, never in the CRM task
});

// Adds one milestone by hand: a CRM task for the assignee. GR501: an assignee who does not work on this customer's grants; GR014: archived.
export async function addMilestone(input: z.input<typeof milestoneSchema>): Promise<ActionResult<{ milestone_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(milestoneSchema, input);
    await reachable(supabase, data.applicationId);
    const { data: id, error } = await supabase.rpc("grant_milestone_add", {
      p_application_id: data.applicationId, p_kind: data.kind, p_due_at: data.dueAt, p_due_tz: data.dueTz, p_assignee: data.assigneeId,
      p_label: data.label ?? undefined,
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error?.code === "P0002") throw fail(NO_PRIMARY_CONTACT);
    // T2 re-review: the writer raises 22023 for the kind, the time or the zone, so the words name all three (the schema refuses most first)
    if (error?.code === "22023") throw fail("This milestone's kind, due time or time zone was not accepted. Check all three, then add it again.");
    if (error) throw dbFailure(error, "add the milestone");
    refresh();
    return { ok: true, data: { milestone_id: id } };
  });
}

const planSchema = z.object({ applicationId: recordId() });

// Plans the dates from the funder's deadline (spec §5.2): the milestones it made, and the kinds whose dates had already passed. GR502: a
// rolling grant or one with no date; GR501: choose the lead first; GR014: archived.
export async function planMilestones(input: z.input<typeof planSchema>): Promise<ActionResult<{ made: number[]; too_late: MilestoneKind[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(planSchema, input);
    await reachable(supabase, data.applicationId);
    const { data: result, error } = await supabase.rpc("grant_milestone_plan", { p_application_id: data.applicationId });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error?.code === "P0002") throw fail(NO_PRIMARY_CONTACT);
    if (error) throw dbFailure(error, "plan the dates");
    refresh();
    return { ok: true, data: result as { made: number[]; too_late: MilestoneKind[] } };
  });
}

const outsideSchema = z.object({
  applicationId: recordId(),
  toStage: z.literal("drafting", { error: "Only the start of the outside track is moved here" }), // the internal approval makes the later move
  note: requiredText("Say why this is prepared outside the platform", 1000).pipe(z.string().min(10, "Use at least 10 characters")),
});

// Starts the outside track (spec §9.5): the application goes to drafting and is prepared outside the platform. Owners and admins only
// (GR004); GR513: not eligible for the grant as it is now; GR006: closed; GR014: archived; the lead is told.
export async function moveOutsideTrack(input: z.input<typeof outsideSchema>): Promise<ActionResult<{ application_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(outsideSchema, input);
    await reachable(supabase, data.applicationId);
    const { error } = await supabase.rpc("grant_application_outside_move", {
      p_application_id: data.applicationId, p_to_stage: data.toStage, p_note: data.note,
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    // T6 M5: zod counts the note in characters as char_length does, so a note the schema passed is never this 22023: it is the stage
    if (error?.code === "22023") throw fail("This application cannot start the outside track now. Open it again to see its stage.");
    if (error) throw dbFailure(error, "start the outside track");
    refresh();
    return { ok: true, data: { application_id: data.applicationId } };
  });
}
