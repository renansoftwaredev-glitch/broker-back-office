"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { EXPENSE_TYPES, TOLD_HOW } from "@/lib/grants/discovery/services";
import { STATES } from "@/lib/grants/facts";
import {
  COVERAGE_WORDS, DEADLINE_KIND_WORDS, EXPENSE_WORDS, keysOf, LEAD_SOURCE_WORDS, PAYMENT_WORDS, PROVIDER_WORDS, WINDOW_WORDS,
} from "@/lib/grants/program-words";
import { zonedInstant } from "@/lib/grants/time";
import { requireModule } from "@/lib/plans/entitlements";
import { localDate } from "@/lib/time";
import { attempt, begin, blankText, CODE_MESSAGES, dbFailure, fail, invalid, isDay, optionalDay, optionalDollars, optionalWhole, recordId, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant intelligence Phase 3 Task 44 (spec §12.2 to §12.4, §15.7; task-44-carries.md): Programs to verify. Any staff member adds a program
// lead, closes one, records a check of a program's official page (the seven steps of the verification screen), or retires a program whose
// page says it ended. The database writes and audits each one and tells owners and admins "A program is waiting for review" (Task 43a). No
// model reads the page: staff paste each sentence (spec §12.4). Each refusal is said in the code's words (GR039, GR054, GR055, GR056).

const NOT_FOUND = "This client was not found. Open the Grant Finder again.";
const PROGRAM_NOT_FOUND = "This program or lead was not found. Open Programs to verify again.";

// The client's agency and time zone (row-level security), with the grant desk on its plan
async function clientOf(supabase: Supabase, clientId: number): Promise<{ timezone: string; agency_id: number }> {
  await requireModule(clientId, "grant_desk");
  const { data, error } = await supabase.from("clients").select("timezone, agency_id").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the client");
  if (!data) throw fail(NOT_FOUND);
  return data;
}

const https = (message: string) => z.string().trim().max(2000, "Use 2000 characters or fewer").refine((v) => v === "" || (/^https:\/\/\S+$/.test(v) && URL.canParse(v)), message).transform((v) => v || null);
const NEEDS_HTTPS = "Use the web address, starting with https://";
const host = (url: string) => new URL(url).host.toLowerCase().replace(/^www\./, "");

// ---------------------------------------------------------------- a lead

const leadSchema = z.object({
  client_id: recordId(),
  title: requiredText("Enter the program's name", 1000),
  funder_name: blankText(500),
  lead_url: https(NEEDS_HTTPS).refine((v) => v !== null, "Enter the page where you found it, starting with https://"),
  lead_source: z.enum(keysOf(LEAD_SOURCE_WORDS), { error: "Choose how it was found" }),
  official_url: https(NEEDS_HTTPS),
  jurisdiction: z.union([z.literal(""), z.enum(STATES)], { error: "Choose a state from the list" }).transform((v) => v || null),
  coverage: z.union([z.literal(""), z.enum(keysOf(COVERAGE_WORDS))], { error: "Choose a kind from the list" }).transform((v) => v || null),
  note: blankText(2000),
});

/** Adds a program lead to the agency's queue (spec §12.2 step 1): never a grant, and never in the Finder, until staff check it. */
export async function addProgramLead(input: z.input<typeof leadSchema>): Promise<ActionResult<{ candidate_id: number }>> {
  return attempt(async () => {
    const { data: d, supabase } = await begin(leadSchema, input);
    await clientOf(supabase, d.client_id);
    // fix round 1 (M-7): the client it is added from names the agency it is filed under (the writer checks the caller reaches that client)
    const p = { client_id: d.client_id, title: d.title, funder_name: d.funder_name, lead_url: d.lead_url, lead_source: d.lead_source, official_url: d.official_url,
      jurisdiction: d.jurisdiction, coverage: d.coverage, note: d.note };
    const { data: id, error } = await supabase.rpc("grant_program_candidate_add", { p });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "GR055") throw invalid({ note: CODE_MESSAGES.GR055! });
    if (error) throw dbFailure(error, "add the program lead");
    refresh();
    return { ok: true, data: { candidate_id: id } };
  });
}

const setSchema = z.object({
  client_id: recordId(),
  candidate_id: recordId(),
  status: z.enum(["duplicate", "dismissed"]),
  note: blankText(2000),
});

/** Closes a lead as a duplicate of a program already listed, or as dismissed (not a program for our customers), with a note on why. */
export async function setProgramCandidate(input: z.input<typeof setSchema>): Promise<ActionResult<{ candidate_id: number }>> {
  return attempt(async () => {
    const { data: d, supabase } = await begin(setSchema, input);
    await clientOf(supabase, d.client_id);
    const { error } = await supabase.rpc("grant_program_candidate_set", { p_id: d.candidate_id, p: { status: d.status, ...(d.note ? { note: d.note } : {}) } });
    if (error?.code === "42501") throw fail(PROGRAM_NOT_FOUND);
    if (error?.code === "GR055") throw invalid({ note: CODE_MESSAGES.GR055! });
    if (error?.code === "22023") throw fail("This lead is a grant now, so it cannot be closed here. Open Programs to verify again.");
    if (error) throw dbFailure(error, "close the lead");
    refresh();
    return { ok: true, data: { candidate_id: d.candidate_id } };
  });
}

// ---------------------------------------------------------------- a check of the official page (the verification screen)

const quote = blankText(2000);
const verifySchema = z
  .object({
    client_id: recordId(),
    candidate_id: recordId().optional(),
    opportunity_id: recordId().optional(),
    status_set: z.enum(["open", "upcoming", "closed", "unverifiable"], { error: "Choose what the page shows" }),
    // step 1 and 2: the official page, the sentence on its status or dates, the page it is on and the day it was seen
    official_url: https(NEEDS_HTTPS),
    quote,
    quote_url: https(NEEDS_HTTPS),
    seen_on: optionalDay,
    open_date: optionalDay,
    close_date: optionalDay,
    rolling: z.boolean(),
    // the close date the screen showed: a new one drops a stated closing time (fix round 1, M-2: a date or null, nothing else)
    stored_close_date: z.string().refine(isDay, "Open the program again.").nullable(),
    // step 3: who may apply
    for_profit_quote: quote,
    for_profit_url: https(NEEDS_HTTPS),
    // step 4: the limits the program states (blank is "not stated")
    award_floor: optionalDollars("10000"),
    award_ceiling: optionalDollars("50000"),
    payment_basis: z.enum(keysOf(PAYMENT_WORDS)),
    window_type: z.enum(keysOf(WINDOW_WORDS)),
    deadline_kind: z.enum(keysOf(DEADLINE_KIND_WORDS)),
    reapply_limit: optionalWhole(1, 1000),
    approved_provider_required: z.enum(keysOf(PROVIDER_WORDS)),
    provider_list_url: https(NEEDS_HTTPS),
    quotes_required: optionalWhole(0, 100),
    // step 5: funds and the program office
    funds_limited: z.boolean(),
    funds_quote: quote,
    contact_note: blankText(2000),
    // step 6: the expense types it names
    eligible_expense_types: z.array(z.enum(keysOf(EXPENSE_WORDS))).max(10),
    expense_quote: quote,
    excluded_expense_types: z.array(z.enum(keysOf(EXPENSE_WORDS))).max(10),
    excluded_quote: quote,
    coverage: z.union([z.literal(""), z.enum(keysOf(COVERAGE_WORDS))]).transform((v) => v || null),
  })
  .superRefine((d, ctx) => {
    const say = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if ((d.candidate_id === undefined) === (d.opportunity_id === undefined)) say("status_set", "Open the lead or the program again.");
    if (d.status_set === "unverifiable") {
      if (!d.official_url && !d.quote_url && !d.contact_note) say("contact_note", "Record what you tried: the page you opened, or who at the program office you asked.");
      return;
    }
    if (!d.official_url) say("official_url", "Enter the program's official page, starting with https://");
    if (!d.close_date && !d.rolling && d.status_set !== "closed") say("close_date", "Enter the close date, or choose Rolling");
    if (d.open_date && d.close_date && d.close_date < d.open_date) say("close_date", "The close date is before the open date");
    if (d.award_floor !== null && d.award_ceiling !== null && d.award_ceiling < d.award_floor) say("award_ceiling", "The largest award is less than the smallest");
    if (d.funds_limited && !d.funds_quote) say("funds_quote", "Paste the program's words that say its funds are limited");
    if (d.provider_list_url && d.approved_provider_required !== "yes") say("provider_list_url", "Choose Yes above, or leave the list blank");
  });
export type VerifyProgramInput = z.input<typeof verifySchema>;

/**
 * Records staff's check of a program's official page (spec §12.2 step 2, §12.4): for a lead, the pending staff grant, its details and the check
 * (grant_program_verify); for a program, its updated grant and a new check, pending review again. An owner or admin then approves it on Review.
 * Unverifiable keeps only what was tried (a lead's try counts; the third dismisses it). Open needs its official page, the sentence, the day seen
 * and the for-profit sentence (GR039, the database's words); Upcoming its page, the sentence with its dates and the day seen (GR056's words, the
 * approval's rule, checked here so nothing is saved that cannot be approved).
 */
export async function verifyProgram(input: VerifyProgramInput): Promise<ActionResult<{ verification_id: number }>> {
  return attempt(async () => {
    const { data: d, supabase } = await begin(verifySchema, input);
    const { timezone } = await clientOf(supabase, d.client_id);
    const now = new Date();
    const today = localDate(now, timezone);
    if (d.seen_on && d.seen_on > today) throw invalid({ seen_on: "Choose today or an earlier day" });
    // the day seen, as an instant: now for today (never in the future), else noon of that day where the client is
    const seenAt = d.seen_on ? (d.seen_on === today ? now : zonedInstant(d.seen_on, "12:00", timezone)).toISOString() : null;
    const pageUrl = d.quote_url ?? d.official_url;
    if (d.status_set === "upcoming" && (!d.quote || !seenAt || !pageUrl || !d.official_url || host(pageUrl) !== host(d.official_url))) throw fail(CODE_MESSAGES.GR056!);
    // no field error for Open's missing pieces: the database refuses them in GR039's words and writes nothing
    const page = pageUrl && (d.quote || seenAt || d.status_set === "unverifiable")
      ? [Object.fromEntries(Object.entries({ url: pageUrl, quote: d.quote, seen_at: seenAt }).filter(([, v]) => v !== null))]
      : [];
    const target = d.candidate_id !== undefined ? { candidate_id: d.candidate_id } : { opportunity_id: d.opportunity_id };
    const p = d.status_set === "unverifiable"
      ? { ...target, status_set: d.status_set, evidence: page, contact_note: d.contact_note }
      : {
          ...target,
          status_set: d.status_set,
          evidence: page,
          for_profit_quote: d.for_profit_quote,
          for_profit_url: d.for_profit_quote ? (d.for_profit_url ?? d.official_url) : null,
          contact_note: d.contact_note,
          grant: {
            official_url: d.official_url,
            instruments: ["grant"],
            open_date: d.open_date,
            close_date: d.rolling ? null : d.close_date,
            rolling: d.rolling,
            award_floor_cents: d.award_floor,
            award_ceiling_cents: d.award_ceiling,
            // a close date other than the one shown drops a stated closing time, which belonged to the old date
            ...((d.rolling ? null : d.close_date) !== d.stored_close_date ? { close_at: null, close_tz: null, close_time_basis: "unknown" } : {}),
          },
          details: {
            ...(d.coverage ? { coverage: d.coverage } : {}),
            eligible_expense_types: d.eligible_expense_types, expense_quote: d.expense_quote,
            excluded_expense_types: d.excluded_expense_types, excluded_quote: d.excluded_quote,
            payment_basis: d.payment_basis, window_type: d.window_type, deadline_kind: d.deadline_kind, reapply_limit: d.reapply_limit,
            approved_provider_required: d.approved_provider_required, provider_list_url: d.provider_list_url, quotes_required: d.quotes_required,
            funds_limited: d.funds_limited, funds_quote: d.funds_limited ? d.funds_quote : null,
          },
        };
    const { data: id, error } = await supabase.rpc("grant_program_verify", { p });
    if (error?.code === "42501") throw fail(PROGRAM_NOT_FOUND);
    if (error?.code === "GR055") throw invalid({ contact_note: CODE_MESSAGES.GR055! });
    if (error?.code === "22023") throw fail("This check could not be saved as it is. Open the program again and check each step.");
    if (error) throw dbFailure(error, "save the check");
    refresh();
    return { ok: true, data: { verification_id: id } };
  });
}

const retireSchema = z.object({
  client_id: recordId(),
  opportunity_id: recordId(),
  reason: requiredText("Say why it ended: the page's words, or where its address now leads", 1000),
});

/** Retires a program whose page says it ended or now leads elsewhere (spec §12.3 Retired): it shows Closed, with no re-check. */
export async function retireProgram(input: z.input<typeof retireSchema>): Promise<ActionResult<{ opportunity_id: number }>> {
  return attempt(async () => {
    const { data: d, supabase } = await begin(retireSchema, input);
    await clientOf(supabase, d.client_id);
    const { error } = await supabase.rpc("grant_program_retire", { p_opportunity_id: d.opportunity_id, p_reason: d.reason });
    if (error?.code === "42501") throw fail(PROGRAM_NOT_FOUND);
    if (error?.code === "GR055") throw invalid({ reason: CODE_MESSAGES.GR055! });
    if (error?.code === "22023") throw fail("This program is retired already.");
    if (error) throw dbFailure(error, "retire the program");
    refresh();
    return { ok: true, data: { opportunity_id: d.opportunity_id } };
  });
}

// ---------------------------------------------------------------- Task 47: the services we sell, the states we cover and the disclosure

const servicesSchema = z.strictObject({
  client_id: recordId(),
  service_expense_types: z.array(z.enum(EXPENSE_TYPES), { error: "Tick what we sell from the list" }).max(EXPENSE_TYPES.length).optional(),
  coverage_states: z.array(z.enum(STATES), { error: "Tick states from the list" }).max(STATES.length).optional(),
});

/** Sources' "Services we sell" and "States to cover" (spec §12.5, §12.6): the agency's lists (an owner or admin; GR004 for staff, in its words).
 *  A list left out keeps its value. */
export async function saveServices(input: z.input<typeof servicesSchema>): Promise<ActionResult<{ service_expense_types: string[] | null; coverage_states: string[] | null }>> {
  return attempt(async () => {
    const { data: d, supabase } = await begin(servicesSchema, input);
    const { agency_id } = await clientOf(supabase, d.client_id);
    const p = { ...(d.service_expense_types ? { service_expense_types: d.service_expense_types } : {}), ...(d.coverage_states ? { coverage_states: d.coverage_states } : {}) };
    const { error } = await supabase.rpc("grant_settings_services_save", { p_agency_id: agency_id, p });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error) throw dbFailure(error, "save the lists"); // GR004 in its words
    refresh();
    return { ok: true, data: { service_expense_types: d.service_expense_types ?? null, coverage_states: d.coverage_states ?? null } };
  });
}

const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const DISCLOSURE_NOT_FOUND = "This disclosure was not found. Open the application again.";
const disclosureSchema = z.strictObject({
  client_id: recordId(),
  application_id: recordId(),
  client_person_name: requiredText("Say who at the client was told", 200),
  told_how: z.enum(keysOf(TOLD_HOW), { error: "Choose how they were told" }),
  told_on: z.string().refine(isDay, "Choose the day they were told"),
  evidence_document_id: recordId().nullable(),
});

/**
 * Records that the client was told this grant may pay for our services, in DISCLOSURE_TEXT's words (spec §12.6): who, how, the day and,
 * optionally, a document of the customer's that shows it. The day is today (now) or an earlier day (noon where the client is). The database
 * checks the grant may cover what we sell and tells the workspace's other staff and the owners and admins that a second person must review it.
 */
export async function recordDisclosure(input: z.input<typeof disclosureSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data: d, supabase } = await begin(disclosureSchema, input);
    const { timezone } = await clientOf(supabase, d.client_id);
    const { data: app, error: appError } = await supabase.from("grant_applications").select("workspace_id, opportunity_id").eq("id", d.application_id)
      .eq("client_id", d.client_id).maybeSingle();
    if (appError) throw dbFailure(appError, "read the grant application");
    if (!app) throw fail(APPLICATION_NOT_FOUND);
    const now = new Date();
    const today = localDate(now, timezone);
    if (d.told_on > today) throw invalid({ told_on: "Choose today or an earlier day" });
    const toldAt = (d.told_on === today ? now : zonedInstant(d.told_on, "12:00", timezone)).toISOString();
    const { data: id, error } = await supabase.rpc("grant_disclosure_record", {
      p: { workspace_id: app.workspace_id, opportunity_id: app.opportunity_id, client_person_name: d.client_person_name, told_how: d.told_how, told_at: toldAt,
        ...(d.evidence_document_id === null ? {} : { evidence_document_id: d.evidence_document_id }) },
    });
    if (error?.code === "42501") throw fail(APPLICATION_NOT_FOUND);
    if (error?.code === "23505") throw fail("The disclosure is recorded already. Open the application again.");
    if (error?.code === "CR020") throw invalid({ client_person_name: CODE_MESSAGES.CR020! });
    if (error?.code === "22023" && error.hint === "package") { // Phase 5 bridge B4 (S M-2)
      throw invalid({ evidence_document_id: "A client package made here is not evidence that the client was told. Choose another document" });
    }
    if (error?.code === "22023") throw fail("This could not be recorded: the grant no longer pays for what we sell, or the document is not this customer's. Open the application again.");
    if (error) throw dbFailure(error, "record the disclosure"); // GR014 in its words
    refresh();
    return { ok: true, data: { id: id! } };
  });
}

const reviewSchema = z.strictObject({
  client_id: recordId(),
  disclosure_id: recordId(),
  note: z.string().trim().max(1000, "Use 1,000 characters or fewer").refine((v) => v === "" || v.length >= 10, "Say how you checked it, in at least 10 characters"),
});

/**
 * A second person's review of a recorded disclosure (spec §12.6), before the grant is discussed with the client: GR038 for the person who
 * recorded it (its words), unless the agency has one member only, who then says in the note how they checked it. GR044 for a promise in the note.
 */
export async function reviewDisclosure(input: z.input<typeof reviewSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data: d, supabase } = await begin(reviewSchema, input);
    await clientOf(supabase, d.client_id);
    const { data: row, error: rowError } = await supabase.from("grant_service_disclosures").select("second_reviewed_at").eq("id", d.disclosure_id)
      .eq("client_id", d.client_id).maybeSingle();
    if (rowError) throw dbFailure(rowError, "read the disclosure");
    if (!row) throw fail(DISCLOSURE_NOT_FOUND);
    if (row.second_reviewed_at !== null) throw fail("This disclosure was reviewed already. Open the application again.");
    const { error } = await supabase.rpc("grant_disclosure_review", { p_id: d.disclosure_id, p_note: d.note });
    if (error?.code === "42501") throw fail(DISCLOSURE_NOT_FOUND);
    if (error?.code === "GR044") throw invalid({ note: CODE_MESSAGES.GR044! });
    if (error?.code === "CR020") throw invalid({ note: CODE_MESSAGES.CR020! });
    // the agency's only member reviewing their own record with no note (a review made meanwhile was read above, but for a race)
    if (error?.code === "22023") throw (d.note ? fail("This disclosure was reviewed already. Open the application again.") : invalid({ note: "You are the agency's only member: say how you checked it." }));
    if (error) throw dbFailure(error, "review the disclosure"); // GR038, GR014 in their words
    refresh();
    return { ok: true, data: { id: d.disclosure_id } };
  });
}
