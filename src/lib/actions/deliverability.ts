"use server";

// Task R6c-4 (lead engine spec rev 8 "Deliverability plan", Screen decisions 10 and 12; EN417, EN428 C21): the people's deliverability
// actions. Each runs its definer with the member's own session first (membership, aal2, Trifecta's own account; the role where it needs one);
// only then do the seed test, the spam-rate entry and Resume ask the health job's check for that account's own mailboxes at once
// (checkHealth, the service role through scopedDb), so a pause or a step up does not wait up to 6 hours. Refusals come back in words.
// Fix round 1 (Ruling EN463 D10): each action answers what was saved: the change is saved once its definer answered, so the check after it
// is best effort (a failure is logged, and the job checks again at its next time); a seed test saved again is the same one. Fix round 2
// (Ruling EN465): a seed test saved again with other results replaces them (N5); an owner or admin lifts a stopped address source (N1); an
// owner keeps or retires a domain gate 1 stopped (N3).
import { z } from "zod";
import { kickEngine } from "@/lib/automation/kick";
import { checkHealth, type HealthScope } from "@/lib/outreach/jobs/health";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { failureCode } from "@/lib/sync/worker";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
import type { ActionResult } from "./result";

const clientId = recordId("Choose a client");

/** The health check for the account's own mailboxes right after a saved change; false when it failed (the job runs it at its next time). */
async function checkNow(scope: HealthScope): Promise<boolean> {
  try {
    await checkHealth(createAdminSupabase(), new Date(), scope);
    return true;
  } catch (error) {
    console.error("health check after an action failed", { code: failureCode(error), clientId: scope.clientId });
    return false;
  }
}
export type SeedKey = "gmail_1" | "gmail_2" | "google_workspace" | "outlook_1" | "outlook_2" | "microsoft_365" | "godaddy" | "yahoo";
export type SeedPlace = "inbox" | "promotions" | "spam" | "not_arrived";
const SEED_KEYS: SeedKey[] = ["gmail_1", "gmail_2", "google_workspace", "outlook_1", "outlook_2", "microsoft_365", "godaddy", "yahoo"];
const PLACES = ["inbox", "promotions", "spam", "not_arrived"] as const;
const iso = z.iso.datetime({ offset: true, error: "Enter when the seed test was sent" });

const seedSchema = z.object({
  client_id: clientId,
  mailbox_id: recordId("Choose the mailbox that sent it"),
  sent_at: iso,
  results: z.object(Object.fromEntries(SEED_KEYS.map((k) => [k, z.enum(PLACES, "Choose where it landed")])) as Record<SeedKey, z.ZodEnum<{ [P in SeedPlace]: P }>>).strict(),
});

/** A seed test's results (8 inboxes; only Spam counts). The mailbox's health is checked at once: 2 or more in Spam pause it. */
export async function recordSeedTest(input: { client_id: number; mailbox_id: number; sent_at: string; results: Record<string, string> }): Promise<
  ActionResult<{ passed: boolean; spam: number; checked: boolean; updated: boolean }>
> {
  return attempt(async () => {
    const { data, supabase } = await begin(seedSchema, input);
    const { data: id, error } = await supabase.rpc("seed_test_record", { p_client_id: data.client_id, p_mailbox_id: data.mailbox_id, p_sent_at: data.sent_at, p_results: data.results });
    if (error || id === null) throw dbFailure(error ?? {}, "record the seed test");
    const { data: seed, error: readError } = await supabase.from("seed_tests").select("passed, spam, created_at, updated_at").eq("id", id).single();
    if (readError) throw dbFailure(readError, "read the seed test");
    const checked = await checkNow({ clientId: data.client_id, mailboxIds: [data.mailbox_id] });
    const updated = Date.parse(seed.updated_at) > Date.parse(seed.created_at); // EN465 N5: its results were replaced by this save
    return { ok: true, data: { passed: seed.passed === true, spam: seed.spam ?? 0, checked, updated } }; // generated columns, never null
  });
}

const RATE = /^\d{1,3}(\.\d{1,3})?$/;
const rateSchema = z.object({
  client_id: clientId,
  domain_id: recordId("Choose the domain"),
  week_start: z.iso.date("Choose the week"),
  rate: z.union([z.null(), z.string().trim().refine((t) => RATE.test(t) && Number(t) <= 100, "Enter the number Google shows, like 0.04, with no % sign")]),
});

/** Google's spam rate for one domain and week (null: Google shows no number). The domain's mailboxes are checked at once (0.30% stops it). */
export async function saveSpamRate(input: { client_id: number; domain_id: number; week_start: string; rate: string | null }): Promise<
  ActionResult<{ week_start: string; checked: boolean }>
> {
  return attempt(async () => {
    const { data, supabase } = await begin(rateSchema, input);
    const { error } = await supabase.rpc("postmaster_entry_save", {
      p_client_id: data.client_id, p_domain_id: data.domain_id, p_week_start: data.week_start, p_rate: (data.rate === null ? null : Number(data.rate)) as number,
    });
    if (error) throw dbFailure(error, "save Google's spam rate");
    const checked = await checkNow({ clientId: data.client_id, domainId: data.domain_id });
    return { ok: true, data: { week_start: data.week_start, checked } };
  });
}

const mailboxSchema = z.object({ client_id: clientId, mailbox_id: recordId("Choose a mailbox") });

/** Resume: a person ends a mailbox's pause (owners and admins); its cap for today is set again at once. */
export async function resumeMailbox(input: { client_id: number; mailbox_id: number }): Promise<ActionResult<{ mailbox_id: number; checked: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(mailboxSchema, input);
    const { error } = await supabase.rpc("sender_mailbox_resume", { p_client_id: data.client_id, p_mailbox_id: data.mailbox_id });
    if (error) throw dbFailure(error, "resume the mailbox");
    const checked = await checkNow({ clientId: data.client_id, mailboxIds: [data.mailbox_id] });
    kickEngine(); // its held emails try again
    return { ok: true, data: { mailbox_id: data.mailbox_id, checked } };
  });
}

const moveSchema = z.object({
  client_id: clientId,
  from: recordId("Choose the paused mailbox"),
  to: recordId("Choose the mailbox they move to"),
  lead_ids: z.array(recordId("Choose a lead")).min(1).max(500).nullable(),
});

export type NotMoved = { leadId: number; business: string; why: "busy" | "paused" };
type MoveRead = { moved: number; not_moved: { lead_id: number; business: string; why: "busy" | "paused" }[] };

/**
 * Moves a paused or unreadable mailbox's waiting leads (one, or every one when lead_ids is null) to a healthy mailbox on its domain. A lead
 * whose run the engine is working on this moment, or whose run is paused, stays and is listed with why (EN463 D4).
 */
export async function moveLeads(input: { client_id: number; from: number; to: number; lead_ids: number[] | null }): Promise<
  ActionResult<{ moved: number; notMoved: NotMoved[] }>
> {
  return attempt(async () => {
    const { data, supabase } = await begin(moveSchema, input);
    const { data: read, error } = await supabase.rpc("outbound_leads_move", {
      p_client_id: data.client_id, p_from: data.from, p_to: data.to, p_lead_ids: data.lead_ids as number[],
    });
    if (error) throw dbFailure(error, "move the leads");
    const result = read as MoveRead | null;
    const notMoved = (result?.not_moved ?? []).map((n) => ({ leadId: n.lead_id, business: n.business, why: n.why }));
    if (!result?.moved && notMoved.length === 0) throw fail("No lead could move: none of them is waiting on this mailbox any more.");
    if (result!.moved > 0) kickEngine(); // the runs sent back to their draft step are due now
    return { ok: true, data: { moved: result!.moved, notMoved } };
  });
}

const sourceSchema = z.object({ client_id: clientId, source: z.enum(["site", "paid", "upload", "unknown"], "Choose the address source") });

/** Lifts a stopped address source (owners and admins, once its cause is fixed): its Ready leads are released again from the next window. */
export async function liftSourceStop(input: { client_id: number; source: string }): Promise<ActionResult<{ source: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(sourceSchema, input);
    const { error } = await supabase.rpc("outreach_source_lift", { p_client_id: data.client_id, p_source: data.source });
    if (error) throw dbFailure(error, "lift the stop");
    return { ok: true, data: { source: data.source } };
  });
}

const domainSchema = z.object({ client_id: clientId, domain_id: recordId("Choose the domain") });

/** Keep this domain (owners): gate_stop lifts from its mailboxes and gate 1 is judged again on the next 200 sends. */
export async function keepDomain(input: { client_id: number; domain_id: number }): Promise<ActionResult<{ domain_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(domainSchema, input);
    const { error } = await supabase.rpc("outreach_domain_keep", { p_client_id: data.client_id, p_domain_id: data.domain_id });
    if (error) throw dbFailure(error, "keep the domain");
    kickEngine(); // its mailboxes' held emails try again
    return { ok: true, data: { domain_id: data.domain_id } };
  });
}

/** Retire this domain (owners): prospecting email from it stays off for good. */
export async function retireDomain(input: { client_id: number; domain_id: number }): Promise<ActionResult<{ domain_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(domainSchema, input);
    const { error } = await supabase.rpc("outreach_domain_retire", { p_client_id: data.client_id, p_domain_id: data.domain_id });
    if (error) throw dbFailure(error, "retire the domain");
    return { ok: true, data: { domain_id: data.domain_id } };
  });
}

const dollarsSchema = z.object({
  client_id: clientId,
  dollars: z.string().trim().refine((t) => /^\d{1,4}(\.\d{1,2})?$/.test(t) && Number(t) <= 1000, "Enter dollars an hour, like 25 or 32.50"),
});

/** The person-time rate (EN417), entered in dollars an hour and kept in cents (EN428 C21). Owners and admins. */
export async function saveRate(input: { client_id: number; dollars: string }): Promise<ActionResult<{ cents: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dollarsSchema, input);
    const cents = Math.round(Number(data.dollars) * 100);
    const { error } = await supabase.rpc("outreach_rate_set", { p_client_id: data.client_id, p_cents: cents });
    if (error) throw dbFailure(error, "save the rate");
    return { ok: true, data: { cents } };
  });
}

// Task R6e-1 (spec "Costs": seats, domains and seed accounts are typed in, "entered"): a month's amount in dollars, blank for not entered
const monthly = (what: string) =>
  z.string().trim().refine((t) => t === "" || (/^\d{1,5}(\.\d{1,2})?$/.test(t) && Number(t) <= 10000), `Enter ${what} a month in dollars, like 28 or 9.50, or leave it blank`);
const costsSchema = z.object({ client_id: clientId, seats: monthly("the seats"), domains: monthly("the domains"), seeds: monthly("the seed inboxes") });
const centsOf = (t: string) => (t === "" ? null : Math.round(Number(t) * 100));

/** The month's entered costs (owners and admins): outreach workspace seats, domains and seed inboxes; a blank one is "not entered". */
export async function saveOutreachCosts(input: { client_id: number; seats: string; domains: string; seeds: string }): Promise<
  ActionResult<{ seats: number | null; domains: number | null; seeds: number | null }>
> {
  return attempt(async () => {
    const { data, supabase } = await begin(costsSchema, input);
    const cents = { seats: centsOf(data.seats), domains: centsOf(data.domains), seeds: centsOf(data.seeds) };
    const { error } = await supabase.rpc("outreach_costs_set", {
      p_client_id: data.client_id, p_seats_cents: cents.seats as number, p_domains_cents: cents.domains as number, p_seeds_cents: cents.seeds as number,
    });
    if (error) throw dbFailure(error, "save the costs");
    return { ok: true, data: cents };
  });
}

const choiceSchema = z.object({
  client_id: clientId, domain_id: recordId("Choose the domain"), choice: z.enum(["new_offer", "strength_4", "stop_email"], "Choose what happens next"),
});

/** Gate 2's owner choice (carry C233; owners): a new offer and another 1,000 sends, strength 4 for the next 200, or stop email on the domain. */
export async function chooseGate2(input: { client_id: number; domain_id: number; choice: string }): Promise<ActionResult<{ choice: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(choiceSchema, input);
    const { error } = await supabase.rpc("outreach_gate2_choose", { p_client_id: data.client_id, p_domain_id: data.domain_id, p_choice: data.choice });
    if (error) throw dbFailure(error, "save the choice");
    return { ok: true, data: { choice: data.choice } };
  });
}

const suggestionSchema = z.object({ client_id: clientId, suggestion_id: recordId("Choose the suggestion"), use: z.boolean() });

/** Use or Ignore a weekly suggestion (owners and admins): Use leaves the phrase out of the run's emails on that step from now on. */
export async function decideSuggestion(input: { client_id: number; suggestion_id: number; use: boolean }): Promise<ActionResult<{ use: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(suggestionSchema, input);
    const { error } = await supabase.rpc("outreach_suggestion_decide", { p_client_id: data.client_id, p_suggestion_id: data.suggestion_id, p_use: data.use });
    if (error) throw dbFailure(error, "save the decision");
    return { ok: true, data: { use: data.use } };
  });
}
