"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { type Duplicate, findDuplicates } from "@/lib/grants/duplicates";
import { CHECK_WHERE } from "@/lib/grants/program-words";
import { isDeadlineZone, zonedInstant } from "@/lib/grants/time";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, blankText, CODE_MESSAGES, dbFailure, fail, invalid, optionalDay, optionalDollars, recordId, requireClientAdmin, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant intelligence Task 22 (spec §9.7, §8; F2, R1; rulings T13-e, T13-i): staff add a grant the federal sources do not carry, and an owner or
// admin approves or rejects it. A grant added by hand is the agency's own (no other agency reads it), pending review, and shows Unverified
// until it is approved (grant_opportunity_add_staff; its owners and admins are told by the database). Before it is added, the Grant Finder
// is searched for the same official page or opportunity number (Review Focus 4): a match is shown instead of a second record; a match by the
// number alone (the same funder or host) can be added anyway, after staff see it (fix wave B, Minor 2). The deadline
// is kept as the funder states it (F2): a time comes with its zone, or the time is not stated; a source default is never used (T13-i).
// Each refusal is said in the house words, never the database's text.

const NOT_FOUND = "This client was not found. Open the Grant Finder again.";
const GRANT_NOT_FOUND = "This grant was not found. Open the Review page again.";

// The client's agency (row-level security), with the grant desk on its plan
async function agencyOf(supabase: Supabase, clientId: number): Promise<number> {
  await requireModule(clientId, "grant_desk");
  const { data, error } = await supabase.from("clients").select("agency_id").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the client");
  if (!data) throw fail(NOT_FOUND);
  return data.agency_id;
}

const https = (message: string) => z.string().trim().max(2000, "Use 2000 characters or fewer").refine((v) => v === "" || (/^https:\/\/\S+$/.test(v) && URL.canParse(v)), message);
const NEEDS_HTTPS = "Use the web address, starting with https://";

const manualSchema = z
  .object({
    client_id: recordId(),
    official_url: https(NEEDS_HTTPS).refine((v) => v !== "", "Enter the official page of the grant, starting with https://"),
    opportunity_number: blankText(200),
    title: requiredText("Enter the program's name", 1000),
    funder_name: requiredText("Enter the funder", 500),
    source_status: z.enum(["open", "upcoming", "closed"], { error: "Choose the grant's status" }),
    open_date: optionalDay,
    close_date: optionalDay,
    rolling: z.boolean(),
    close_time: z.string().trim().refine((t) => t === "" || /^([01]\d|2[0-3]):[0-5]\d$/.test(t), "Enter the time, such as 17:00").transform((t) => t || null),
    close_tz: z.string().trim().refine((t) => t === "" || isDeadlineZone(t), "Choose a time zone from the list").transform((t) => t || null),
    close_date_text: requiredText("Quote the funder's own words about the deadline", 500),
    award_floor: optionalDollars("10000"),
    award_ceiling: optionalDollars("50000"),
    cost_sharing: z.enum(["", "required", "none"], { error: "Choose whether cost sharing is required" }),
    additional_info_url: https(NEEDS_HTTPS).transform((v) => v || null),
    eligibility_text: blankText(20_000),
    submission_text: blankText(5_000),
    add_anyway: z.boolean().optional(), // "Add anyway": a match by the opportunity number alone does not stop it
  })
  .superRefine((d, ctx) => {
    const say = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (!d.close_date && !d.rolling) say("close_date", "Enter the close date, or choose Rolling");
    // F2: a time is kept only with the zone the funder states it in
    if (d.close_time && !d.close_tz) say("close_tz", "Choose the time zone the funder states this time in");
    if (d.close_tz && !d.close_time) say("close_time", "Enter the closing time, or choose Time not stated");
    if (d.close_time && !d.close_date) say("close_date", "Enter the close date the time belongs to");
    if (d.award_floor !== null && d.award_ceiling !== null && d.award_ceiling < d.award_floor) say("award_ceiling", "The largest award is less than the smallest");
  });
export type ManualGrantInput = z.input<typeof manualSchema>;

/**
 * Adds a grant entered by hand (spec §9.7), or, when the Grant Finder already has it (the same official page, host and path, or the same
 * opportunity number, among the public records and the agency's own: R1), returns those records and adds nothing.
 */
type Added = { opportunity_id: number } | { duplicates: Duplicate[]; anyway: boolean };
export async function addManualGrant(input: ManualGrantInput): Promise<ActionResult<Added>> {
  return attempt<Added>(async () => {
    const { data: d, supabase } = await begin(manualSchema, input);
    const agencyId = await agencyOf(supabase, d.client_id);
    const duplicates = await findDuplicates(supabase, { official_url: d.official_url, opportunity_number: d.opportunity_number, funder_name: d.funder_name, agency_id: agencyId });
    const anyway = duplicates.every((x) => x.by === "number"); // the same page is the same grant: never added twice
    if (duplicates.length > 0 && !(anyway && d.add_anyway)) return { ok: true, data: { duplicates, anyway } };
    const stated = d.close_time !== null && d.close_tz !== null && d.close_date !== null;
    const { data: id, error } = await supabase.rpc("grant_opportunity_add_staff", {
      p: {
        agency_id: agencyId,
        title: d.title,
        funder_name: d.funder_name,
        official_url: d.official_url,
        additional_info_url: d.additional_info_url,
        opportunity_number: d.opportunity_number,
        instruments: ["grant"],
        source_status: d.source_status,
        open_date: d.open_date,
        close_date: d.close_date,
        close_date_text: d.close_date_text,
        rolling: d.rolling,
        close_at: stated ? zonedInstant(d.close_date!, d.close_time!, d.close_tz!).toISOString() : null,
        close_tz: stated ? d.close_tz : null,
        close_time_basis: stated ? "stated" : "unknown",
        award_floor_cents: d.award_floor,
        award_ceiling_cents: d.award_ceiling,
        cost_sharing: d.cost_sharing === "" ? null : d.cost_sharing === "required",
        eligibility_text: d.eligibility_text,
        submission_text: d.submission_text,
      },
    });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error) throw dbFailure(error, "add the grant");
    refresh();
    return { ok: true, data: { opportunity_id: id } };
  });
}

const reviewSchema = z.object({
  client_id: recordId(),
  opportunity_id: recordId(),
  state: z.enum(["approved", "rejected"]),
  note: requiredText("Say what you checked on the official page", 2000),
});

/**
 * An owner's or admin's review of a grant entered by hand (spec §9.7): approval verifies it until its re-check and re-checks its
 * applications; rejection tells its author (both by the database). Task 43b: Open or Upcoming needs staff's check of its official page (GR039,
 * in its words through dbFailure); the re-check is then counted from the date that page was seen (spec §12.3), else 30 days.
 */
export async function reviewManualGrant(input: z.input<typeof reviewSchema>): Promise<ActionResult<{ opportunity_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(reviewSchema, input);
    await agencyOf(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { error } = await supabase.rpc("grant_opportunity_review", { p_id: data.opportunity_id, p_state: data.state, p_note: data.note });
    if (error?.code === "42501") throw fail(GRANT_NOT_FOUND);
    if (error?.code === "22023") throw invalid({ note: "Say what you checked on the official page" });
    // Task 44 (carry 9): the refusal says where staff record the check; the Review page links its verification screen beside it
    if (error?.code === "GR039" || error?.code === "GR056") throw fail(`${CODE_MESSAGES[error.code]} ${CHECK_WHERE}`);
    if (error) throw dbFailure(error, "save the grant's review");
    refresh();
    return { ok: true, data: { opportunity_id: data.opportunity_id } };
  });
}
