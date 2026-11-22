"use server";

import { refresh } from "next/cache";
import { z } from "zod";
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
async function clientOf(supabase: Supabase, clientId: number): Promise<{ timezone: string }> {
  await requireModule(clientId, "grant_desk");
  const { data, error } = await supabase.from("clients").select("timezone").eq("id", clientId).maybeSingle();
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
