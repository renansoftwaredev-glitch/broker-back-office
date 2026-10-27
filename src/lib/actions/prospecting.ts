"use server";

// Task R6a-7 (lead engine spec rev 8 "Screens", "How a run moves"; Screen decisions 4, 5, 13; EN428 C3, C14; EN434 M1; Ruling EN458): the
// prospecting screens' own actions (R6a-1's run, decide, erase and block actions live in outreach.ts). Thin: zod first, then the member's
// own session asks the definers, which check the member again (OB001: Trifecta's own account). The preview, the kick after Start and the
// Google reads run on the server's own access once the member's session has read the run or lead (row-level security).
import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { findPlaces, liveLookups, type PlaceCandidate, placeLive } from "@/lib/business-audit/google";
import type { PlaceLive } from "@/lib/business-audit/live";
import { START_PROBLEM_WORDS } from "@/lib/outreach/lead-words";
import { findRun } from "@/lib/outreach/find-run";
import { type Preview, previewRun } from "@/lib/outreach/preview";
import { perMinute } from "@/lib/rate-limit";
import { RUN_STATUSES } from "@/lib/outreach/types";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, recordId, type Supabase } from "./common";
import type { ActionResult } from "./result";

const KICK_MS = 50_000; // [A] the kick's share of the request: the minute's find call does the rest

// The run's next find call now, after the answer is sent (spec plan's job table: "a kick after Start"), so its leads show without waiting
// for the minute; the job's lease keeps it from running twice at once.
function kick(clientId: number, runId: number) {
  after(async () => {
    try {
      await findRun(scopedDb(createAdminSupabase(), clientId), runId, new Date(), Date.now() + KICK_MS);
    } catch (error) {
      console.error("prospecting kick failed", { runId, code: (error as { code?: string }).code ?? "UNEXPECTED" });
    }
  });
}

const runSchema = z.object({ clientId: recordId(), runId: recordId() });
// Fix round 1 (EN462, R9): a preview reads up to 50 businesses' own sites for up to 45 s, so one per account every 30 s (staff can press it)
const previews = perMinute(1, 30_000);
const PREVIEW_WAIT = "A preview of this account ran less than 30 seconds ago. Try again in a moment.";

/** The New run preview (Screen decision 5): the free steps on up to 50 candidates; nothing paid, nothing written. */
export async function previewRunAction(input: z.input<typeof runSchema>): Promise<ActionResult<Preview>> {
  return attempt<Preview>(async () => {
    const { data, supabase } = await begin(runSchema, input);
    const run = await supabase.from("outbound_runs").select("id").eq("client_id", data.clientId).eq("id", data.runId).maybeSingle();
    if (run.error) throw dbFailure(run.error, "preview the run");
    if (!run.data) throw fail("This run is not in this account. Reload the page.");
    if (previews.full(String(data.clientId))) throw fail(PREVIEW_WAIT);
    previews.add(String(data.clientId));
    try {
      return { ok: true, data: await previewRun(scopedDb(createAdminSupabase(), data.clientId), data.runId) };
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code && Object.hasOwn(CODE_MESSAGES, code)) throw fail(CODE_MESSAGES[code]!);
      console.error("prospecting preview failed", { runId: data.runId, code: code ?? "UNEXPECTED" });
      throw fail("The preview stopped. Try again in a minute.");
    }
  });
}

/**
 * Start (owners and admins): a draft goes through Review to Running (the database refuses with Check these not empty, OB003, or what is
 * missing, OB004), then the run's first find call is kicked. A refused start answers what is missing, in words.
 */
export async function startRun(input: z.input<typeof runSchema>): Promise<ActionResult<{ problems: string[] }>> {
  return attempt<{ problems: string[] }>(async () => {
    const { data, supabase } = await begin(runSchema, input);
    const run = await supabase.from("outbound_runs").select("status").eq("client_id", data.clientId).eq("id", data.runId).maybeSingle();
    if (run.error) throw dbFailure(run.error, "start the run");
    if (!run.data) throw fail("This run is not in this account. Reload the page.");
    for (const to of run.data.status === "draft" ? ["review", "running"] : ["running"]) {
      const { error } = await supabase.rpc("outbound_run_move", { p_client_id: data.clientId, p_run_id: data.runId, p_to: to });
      if (error?.code === "OB004") {
        const problems = await supabase.rpc("outbound_run_start_problems", { p_client_id: data.clientId, p_run_id: data.runId });
        if (problems.error) throw dbFailure(problems.error, "read what the run needs");
        refresh();
        return { ok: true, data: { problems: (problems.data ?? []).map((p) => START_PROBLEM_WORDS[p] ?? p) } };
      }
      if (error) throw dbFailure(error, "start the run");
    }
    kick(data.clientId, data.runId);
    refresh();
    return { ok: true, data: { problems: [] } };
  });
}

const moveSchema = runSchema.extend({ to: z.enum(RUN_STATUSES, { error: "Choose where the run goes" }) });

/** Pause, resume or stop a run (owners and admins); a run that runs again has its next find call kicked. */
export async function moveProspectingRun(input: z.input<typeof moveSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(moveSchema, input);
    const { error } = await supabase.rpc("outbound_run_move", { p_client_id: data.clientId, p_run_id: data.runId, p_to: data.to });
    if (error) throw dbFailure(error, "move the run");
    if (data.to === "running") kick(data.clientId, data.runId);
    refresh();
    return { ok: true, data: null };
  });
}

// Screen decision 4: "Show every email in full (up to 20)", and Approve exists only on an opened email
const approveSchema = z.object({ clientId: recordId(), checkIds: z.array(recordId()).min(1, "Open an email first").max(20, "Approve 20 emails or fewer at once") });

/** Approves the opened first emails, each through outreach_draft_approve; one refused says why, and the others are still approved. */
export async function approveFirstEmails(input: z.input<typeof approveSchema>): Promise<ActionResult<{ approved: number; refused: { checkId: number; error: string }[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(approveSchema, input);
    let approved = 0;
    const refused: { checkId: number; error: string }[] = [];
    for (const checkId of new Set(data.checkIds)) {
      const { error } = await supabase.rpc("outreach_draft_approve", { p_client_id: data.clientId, p_check_id: checkId });
      if (!error) approved++;
      else refused.push({ checkId, error: error.code === "55000" ? "This email was approved already. Reload to see where it is now." : dbFailure(error, "approve the email").result.error });
    }
    refresh();
    return { ok: true, data: { approved, refused } };
  });
}

const leadSchema = z.object({ clientId: recordId(), leadId: recordId() });
type Reach = { email: string | null; domain: string | null; phone: string | null; name: string; city: string | null; placeId: string | null };

// The lead as the member's session reads it: its address, its website's domain, its published number, its name and city, its place id.
async function leadReach(supabase: Supabase, clientId: number, leadId: number): Promise<Reach> {
  const { data, error } = await supabase.from("outbound_leads")
    .select("email, place_id, companies!outbound_leads_client_id_company_id_fkey(name, domain), lead_facts(kind, value)")
    .eq("client_id", clientId).eq("id", leadId).maybeSingle();
  if (error) throw dbFailure(error, "read the lead");
  if (!data) throw fail("This lead is not in this account any more. Reload the page.");
  const row = data as unknown as { email: string | null; place_id: string | null; companies: { name?: string; domain: string | null } | null; lead_facts?: { kind: string; value: Record<string, unknown> }[] };
  const fact = (kind: string, key: string) => row.lead_facts?.map((f) => (f.kind === kind ? f.value?.[key] : undefined)).find((v): v is string => typeof v === "string") ?? null;
  return { email: row.email, domain: row.companies?.domain ?? null, phone: fact("phone", "phone"), name: row.companies?.name ?? "", city: fact("location", "city"), placeId: row.place_id };
}

async function block(supabase: Supabase, clientId: number, kind: "email" | "domain" | "phone", value: string | null) {
  if (!value) return;
  const { error } = await supabase.rpc("outbound_block_add", { p_client_id: clientId, p_kind: kind, p_value: value });
  if (error) throw dbFailure(error, "add the block");
}

/** Do not contact: blocks the lead's address, its website's domain and its number in this account, for good. */
export async function doNotContact(input: z.input<typeof leadSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(leadSchema, input);
    const lead = await leadReach(supabase, data.clientId, data.leadId);
    await block(supabase, data.clientId, "email", lead.email);
    await block(supabase, data.clientId, "domain", lead.domain);
    await block(supabase, data.clientId, "phone", lead.phone);
    refresh();
    return { ok: true, data: null };
  });
}

/** Do not call: blocks the lead's number in this account, for good (calls to it are refused, OB013). Email is not blocked by this. */
export async function doNotCall(input: z.input<typeof leadSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(leadSchema, input);
    const lead = await leadReach(supabase, data.clientId, data.leadId);
    if (!lead.phone) throw fail("This lead has no published number.");
    await block(supabase, data.clientId, "phone", lead.phone);
    refresh();
    return { ok: true, data: null };
  });
}

const TOO_MANY = "That is 10 Google reads this minute. Try again in a minute.";
const NOT_SET_UP = "Google is not set up yet, so it cannot be shown.";
const googleFailed = (error: unknown, what: string) => {
  const code = error instanceof Error ? error.message : "PLACES_FAILED";
  if (code === "PLACES_NOT_SET_UP" || (error as { code?: string }).code === "PLACES_NOT_SET_UP") return fail(NOT_SET_UP);
  console.error(`prospecting ${what} failed`, { code: (error as { code?: string }).code ?? code });
  return fail("Google didn't answer. Nothing was saved and nothing else changed. Try again.");
};
async function demoAccount(supabase: Supabase, clientId: number): Promise<boolean> {
  const { data, error } = await supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the account");
  const agency = (data as { agencies: { is_demo: boolean } | { is_demo: boolean }[] | null } | null)?.agencies;
  return (Array.isArray(agency) ? agency[0] : agency)?.is_demo === true;
}

/** Show on Google, when the lead has no place yet: Google's candidates for its name and city (a demo agency calls nothing). */
export async function findLeadOnGoogle(input: z.input<typeof leadSchema>): Promise<ActionResult<{ demo: boolean; places: PlaceCandidate[] }>> {
  return attempt<{ demo: boolean; places: PlaceCandidate[] }>(async () => {
    const { data, supabase, userId } = await begin(leadSchema, input);
    const lead = await leadReach(supabase, data.clientId, data.leadId);
    if (await demoAccount(supabase, data.clientId)) return { ok: true, data: { demo: true, places: [] } };
    if (liveLookups.full(userId)) throw fail(TOO_MANY);
    liveLookups.add(userId);
    try {
      return { ok: true, data: { demo: false, places: await findPlaces({ supabase, clientId: data.clientId }, { name: lead.name, city: lead.city ?? "Florida" }) } };
    } catch (error) {
      throw googleFailed(error, "place search");
    }
  });
}

const showSchema = leadSchema.extend({ placeId: z.string().regex(/^[A-Za-z0-9_-]{1,255}$/, "Not a Google place").nullish() });

/** The lead's Google listing, live: a picked place is kept as the lead's place id (only the id); nothing of Google's answer is saved. */
export async function showLeadOnGoogle(input: z.input<typeof showSchema>): Promise<ActionResult<{ demo: boolean; place: PlaceLive | null; at: string }>> {
  return attempt<{ demo: boolean; place: PlaceLive | null; at: string }>(async () => {
    const { data, supabase, userId } = await begin(showSchema, input);
    const lead = await leadReach(supabase, data.clientId, data.leadId);
    if (data.placeId && data.placeId !== lead.placeId) {
      const { error } = await supabase.rpc("outbound_lead_place_set", { p_client_id: data.clientId, p_lead_id: data.leadId, p_place_id: data.placeId });
      if (error) throw dbFailure(error, "keep the place");
    }
    const placeId = data.placeId ?? lead.placeId;
    if (!placeId) throw fail("Pick the business on Google first.");
    if (await demoAccount(supabase, data.clientId)) return { ok: true, data: { demo: true, place: null, at: new Date().toISOString() } };
    if (liveLookups.full(userId)) throw fail(TOO_MANY);
    liveLookups.add(userId);
    try {
      return { ok: true, data: { demo: false, place: await placeLive({ supabase, clientId: data.clientId }, placeId), at: new Date().toISOString() } };
    } catch (error) {
      throw googleFailed(error, "place read");
    }
  });
}

