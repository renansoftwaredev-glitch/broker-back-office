"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { BRIEF_SECTIONS, CLAIM_TYPES, REF_KINDS } from "@/lib/grants/research/claims";
import { PROFESSIONAL_TRIGGERS } from "@/lib/grants/research/needs";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requiredText, type Supabase } from "./common";
import { startFunderResearch } from "./grant-research";
import type { ActionResult } from "./result";

// Phase 3 Task 37 (spec §10.2 to §10.4, §13.2, §13.3, §15.1, §15.3; task-37-carries.md notes 6 and 7): the Strategy page's actions. The
// database is the authority: grant_application_stage_move, grant_brief_request, grant_brief_claim_add, grant_brief_claim_remove,
// grant_brief_submit, grant_brief_approve and grant_signoff_add check the caller's reach and role and every guard, tell who must be told
// (the requester when the brief is ready, owners and admins when it is submitted) and write the audit log. These read the application
// through the member's own session first, so a 22023 the database raises for several reasons is said in the words of the one that applies,
// and every other refusal in the house words of its code (CODE_MESSAGES), never the database's text.

const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const BRIEF_NOT_FOUND = "This strategy brief was not found. Open the Strategy page again.";
const ARCHIVED = "This grant workspace is archived. An owner or admin can restore it.";
const NO_DECISION = "Check eligibility before starting strategy work.";
const NOT_IN_STRATEGY = "Start strategy research on this application before building its brief.";
// Phase 5 bridge B6: while the application is being written, and from client review on
const IN_FORCE = "The strategy brief is in force, or waits for its approval. It is built again only once it is out of date or approved as Investigate further.";
const AFTER_RELEASE = "The client package was made from the earlier brief. Send the writing back to drafting first.";
const WRITTEN: Readonly<Record<string, string>> = { drafting: IN_FORCE, internal_review: IN_FORCE, client_review: AFTER_RELEASE, ready_to_submit: AFTER_RELEASE };
const NOTHING_TO_REBUILD = "This brief waits for its decision. It is built again only once it is out of date or approved as Investigate further.";
// Task 42d (task-42c-review.md Minor 7): the page offers Research this funder only for research not started or stuck building, so the words
// name no button: the page read again shows what to do next
const RESEARCH_UNREAD = "We could not check the grant's research. Open this page again to see what to do next.";
// Task 42d fix round 1 (M-3): grant_brief_claim_add's 23514 names its reason (private.grant_claim_valid's code) in its text; the reasons Task 42d
// added are said plainly on the field to change, every other one in the general words
const LABEL_FAULT = "What it rests on does not fit this label. A verified fact rests on a confirmed fact; an official requirement on the funder's statement; an analysis on another statement.";
const FAULT_WORDS: Readonly<Record<string, { field: "needed_other" | "refs"; words: string }>> = {
  fact_already_usable: { field: "needed_other", words: "The customer already gave this: it is a confirmed fact. Cite the fact instead of asking for it." },
  document_already_held: { field: "needed_other", words: "This document is already in hand, so it is not missing. Say what is still missing instead." },
  fact_not_usable: { field: "refs", words: "This fact is not the customer's current confirmed value. Tick the newest confirmed fact instead." },
};
const faultOf = (message: string | undefined) => FAULT_WORDS[/\(([a-z_]+)\)\.?$/.exec(message ?? "")?.[1] ?? ""] ?? { field: "refs" as const, words: LABEL_FAULT };
// GR031 from a staff claim (fix round 1, T37-a): the claim may cite a fact, a finding or another statement, so the words name no document
const NOT_IN_SOURCES = "This number is not in the sources you cited. Write each number as a cited source writes it.";

// The application through row-level security, with the grant desk on its client's plan.
async function reachable(supabase: Supabase, applicationId: number) {
  const { data, error } = await supabase.from("grant_applications").select("id, client_id, workspace_id, opportunity_id, stage, eligibility_decision")
    .eq("id", applicationId).maybeSingle();
  if (error) throw dbFailure(error, "read the grant application");
  if (!data) throw fail(APPLICATION_NOT_FOUND);
  await requireModule(data.client_id, "grant_desk");
  const { data: ws, error: wsError } = await supabase.from("grant_workspaces").select("status").eq("id", data.workspace_id).maybeSingle();
  if (wsError) throw dbFailure(wsError, "read the grant workspace");
  if (ws?.status !== "active") throw fail(ARCHIVED);
  return data;
}

// The brief and its application, through row-level security.
async function briefOf(supabase: Supabase, briefId: number) {
  const { data, error } = await supabase.from("grant_strategy_briefs").select("id, application_id, status").eq("id", briefId).maybeSingle();
  if (error) throw dbFailure(error, "read the strategy brief");
  if (!data) throw fail(BRIEF_NOT_FOUND);
  return { brief: data, app: await reachable(supabase, data.application_id) };
}

// ---------------------------------------------------------------- into strategy work

const applicationSchema = z.strictObject({ application_id: recordId() });

// "Start strategy research" (spec §15.1), after a yes in its dialog: the application moves into strategy work (eligibility_review or
// client_information_needed to strategy_in_progress, through the database's guards: no decision, GR034, GR006), and when the grant has no
// current research yet, funder research starts too, under that same yes (startFunderResearch: the documents and award records, for this
// client). `research`: what started, or null when the research already exists.
export async function startStrategy(input: z.input<typeof applicationSchema>): Promise<ActionResult<{ research: Awaited<ReturnType<typeof startFunderResearch>> | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(applicationSchema, input);
    const app = await reachable(supabase, data.application_id);
    if (app.eligibility_decision === null) throw fail(NO_DECISION);
    if (!["eligibility_review", "client_information_needed"].includes(app.stage)) throw fail("This application is already past this step.");
    const { error } = await supabase.rpc("grant_application_stage_move", { p_application_id: app.id, p_to_stage: "strategy_in_progress", p_note: "Strategy research started" });
    if (error?.code === "22023") throw fail(NO_DECISION); // the move's other refusals (archived, a move from this stage) were read above
    if (error) throw dbFailure(error, "start strategy work"); // GR034, GR006 in their own words
    // Task 42c (carry T37-m6-a): the move is committed, so a failed read from here on is said as research not started and the page is read
    // again, where Research this funder is offered; it never reads as a failed start with Start still showing
    let research: Awaited<ReturnType<typeof startFunderResearch>> | null;
    try {
      const { data: current, error: currentError } = await supabase.rpc("grant_profile_current", { p_opportunity_id: app.opportunity_id });
      if (currentError) throw currentError;
      // Fix round 2 (re-review M-6): research still building counts as research, as the dialog says, so nothing is read again
      const { count: building, error: buildingError } = current ? { count: 0, error: null }
        : await supabase.from("grant_funder_profiles").select("id", { count: "exact", head: true }).eq("opportunity_id", app.opportunity_id).eq("status", "building");
      if (buildingError) throw buildingError;
      research = current || building ? null : await startFunderResearch({ clientId: app.client_id, opportunityId: app.opportunity_id });
    } catch (readError) {
      console.error("grant strategy research read failed", { applicationId: app.id, code: (readError as { code?: string }).code ?? "UNEXPECTED" });
      research = { ok: false, error: RESEARCH_UNREAD };
    }
    refresh();
    return { ok: true, data: { research } };
  });
}

// "Build the strategy brief" (spec §10.2), after a yes in its dialog: a building brief and its first build_brief job. Fix round 1 (T37-c, M-1):
// a brief waiting at strategy_approval that is out of date, or was approved as Investigate further, is built again by the database itself,
// which moves the application back to strategy work in the same transaction once every guard passed, so a refused request moves nothing. Phase 5
// bridge B6: at drafting and internal review on the platform such a brief is built again where the application stands.
// Refusals (carry 6): no decision yet ("Check eligibility before starting strategy work."), not in strategy work or nothing to build again,
// and the request's own codes in their words: GR050 (research not approved), GR051 (test research on a live grant), GR034, GR006, and GR058
// (final review I-1 (b): a re-check of the application waits, "Being recalculated. Try again in a minute.").
export async function requestBrief(input: z.input<typeof applicationSchema>): Promise<ActionResult<{ brief_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(applicationSchema, input);
    const app = await reachable(supabase, data.application_id);
    if (app.eligibility_decision === null) throw fail(NO_DECISION);
    const { data: id, error } = await supabase.rpc("grant_brief_request", { p_application_id: app.id });
    if (error?.code === "22023") throw fail(app.stage === "strategy_approval" ? NOTHING_TO_REBUILD : (WRITTEN[app.stage] ?? NOT_IN_STRATEGY));
    if (error) throw dbFailure(error, "ask for the strategy brief"); // GR050, GR051, GR034, GR006, GR058
    refresh();
    return { ok: true, data: { brief_id: id! } };
  });
}

// ---------------------------------------------------------------- staff edits of a ready brief (spec §10.4)

const claimSchema = z.strictObject({
  brief_id: recordId(),
  section: z.enum(BRIEF_SECTIONS, { error: "Choose the section" }),
  // staff write no pattern: only code computes one (spec §9.5)
  claim_type: z.enum(CLAIM_TYPES.filter((t) => t !== "historical_pattern") as [Exclude<(typeof CLAIM_TYPES)[number], "historical_pattern">, ...Exclude<(typeof CLAIM_TYPES)[number], "historical_pattern">[]], { error: "Choose the label" }),
  text: requiredText("Write the statement", 600),
  needed_other: z.string().trim().max(300, "Use 300 characters or fewer").transform((v) => v || null).nullish(),
  refs: z.array(z.strictObject({ kind: z.enum(REF_KINDS), id: recordId() })).min(1, "Tick what the statement rests on").max(10, "Tick at most 10 sources"),
});

// "Add a statement": a staff claim on a ready brief, with what it rests on, held to its label by the database (private.grant_claim_valid).
// A missing-evidence statement names what is missing in words. GR044 (a promise or odds) and GR031 (a number its cited sources do not write,
// carry 5; ruling T37-a) on the statement's field; sources that do not fit the label (23514) on the sources.
export async function addClaim(input: z.input<typeof claimSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(claimSchema, input);
    const { brief } = await briefOf(supabase, data.brief_id);
    if (brief.status !== "ready") throw fail("Statements are added to a ready brief, before it is approved.");
    if (data.claim_type === "missing_evidence" && !data.needed_other) throw invalid({ needed_other: "Say what is missing" });
    const { data: id, error } = await supabase.rpc("grant_brief_claim_add", {
      p_brief_id: brief.id,
      p: { section: data.section, claim_type: data.claim_type, text: data.text, refs: data.refs, ...(data.claim_type === "missing_evidence" ? { needed_other: data.needed_other } : {}) },
    });
    if (error?.code === "GR044") throw invalid({ text: CODE_MESSAGES.GR044! });
    if (error?.code === "GR031") throw invalid({ text: NOT_IN_SOURCES });
    if (error?.code === "23514") {
      const { field, words } = faultOf(error.message);
      throw invalid({ [field]: words });
    }
    if (error?.code === "22023") throw fail("Statements are added to a ready brief, before it is approved.");
    if (error) throw dbFailure(error, "add the statement"); // CR020 in its own words
    refresh();
    return { ok: true, data: { id: id! } };
  });
}

const removeSchema = z.strictObject({ claim_id: recordId(), note: requiredText("Say why it is removed", 1000) });

// "Remove": a statement of a ready brief comes off with why, and every statement built on it with it (the database's chain).
// Release 10.23 gate finding 1: like every other grant action, the grant desk on the claim's client's plan first (the RPC checks reach only).
export async function removeClaim(input: z.input<typeof removeSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(removeSchema, input);
    const { data: claim, error: claimError } = await supabase.from("grant_brief_claims").select("client_id").eq("id", data.claim_id).maybeSingle();
    if (claimError) throw dbFailure(claimError, "read the statement");
    if (!claim) throw fail(BRIEF_NOT_FOUND);
    await requireModule(claim.client_id, "grant_desk");
    const { error } = await supabase.rpc("grant_brief_claim_remove", { p_claim_id: data.claim_id, p_note: data.note });
    if (error?.code === "GR044") throw invalid({ note: CODE_MESSAGES.GR044! });
    if (error?.code === "42501") throw fail(BRIEF_NOT_FOUND);
    if (error?.code === "22023") throw fail("Statements are removed from a ready brief, before it is approved.");
    if (error) throw dbFailure(error, "remove the statement");
    refresh();
    return { ok: true, data: { id: data.claim_id } };
  });
}

// ---------------------------------------------------------------- submit and approve (spec §10.4, §13.3)

const briefSchema = z.strictObject({ brief_id: recordId() });

// "Submit for approval": a ready brief, its application moving to strategy_approval; the client's owners and admins are told (in the database).
// Phase 5 bridge B6: while the application is being written it stays at its stage.
// GR035 for a stale brief, GR034 and GR006 in their words.
export async function submitBrief(input: z.input<typeof briefSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(briefSchema, input);
    const { brief, app } = await briefOf(supabase, data.brief_id);
    if (app.eligibility_decision === null) throw fail(NO_DECISION);
    const { error } = await supabase.rpc("grant_brief_submit", { p_brief_id: brief.id });
    if (error?.code === "22023") throw fail("Only a ready brief of an application in strategy work, or being written, is submitted for approval, and only once.");
    if (error) throw dbFailure(error, "submit the brief"); // GR035, GR034, GR006
    refresh();
    return { ok: true, data: { id: brief.id } };
  });
}

const approveSchema = z.strictObject({
  brief_id: recordId(),
  recommendation: z.enum(["proceed", "investigate", "decline"], { error: "Choose a recommendation" }),
  note: z.string().trim().max(1000, "Use 1,000 characters or fewer"),
});

// "Approve" (an owner or admin): the person's recommendation, at or below the brief's cap. GR036, GR040, GR006, GR044, GR035 and GR004 in
// their own words (carry 7). Nothing else moves: the stage stays strategy_approval, or (bridge B6) drafting or internal review.
export async function approveBrief(input: z.input<typeof approveSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(approveSchema, input);
    const { brief, app } = await briefOf(supabase, data.brief_id);
    const { error } = await supabase.rpc("grant_brief_approve", { p_brief_id: brief.id, p_recommendation: data.recommendation, p_note: data.note });
    if (error?.code === "GR044") throw invalid({ note: CODE_MESSAGES.GR044! });
    if (error?.code === "22023") throw fail(WRITTEN[app.stage] === AFTER_RELEASE ? AFTER_RELEASE : "Submit the brief for approval first.");
    if (error) throw dbFailure(error, "approve the brief");
    refresh();
    return { ok: true, data: { id: brief.id } };
  });
}

// ---------------------------------------------------------------- sign-offs (spec §13.2 steps 8 and 9)

const NOTE_WORDS = "Say how it was confirmed, in 10 to 1,000 characters.";
const signoffSchema = z.strictObject({
  application_id: recordId(),
  step_key: z.union([z.enum(["objectives", "budget", "professional"]), z.string().regex(/^evidence:[1-9][0-9]{0,17}$/)], { error: "Choose what is confirmed" }),
  kind: z.enum(["client_confirmed", "professional_reviewed", "professional_waived"]),
  person_name: requiredText("Say who confirmed it", 200),
  person_role: requiredText("Say their role or title", 200),
  note: z.string().trim().min(10, NOTE_WORDS).max(1000, NOTE_WORDS),
  points_acknowledged: z.array(z.enum(PROFESSIONAL_TRIGGERS)).max(PROFESSIONAL_TRIGGERS.length),
});

// A sign-off on the application's current brief: the client's confirmation of the objectives or the budget, a missing item the client
// accepted with a note (evidence:<claim id>), or a grant professional's review (or an owner's or admin's waiver, acknowledging every listed
// point). GR040 for who, how or a staff waiver; GR044 for a promise in the note.
export async function addSignoff(input: z.input<typeof signoffSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(signoffSchema, input);
    await reachable(supabase, data.application_id);
    const { data: id, error } = await supabase.rpc("grant_signoff_add", { p: data });
    if (error?.code === "GR044") throw invalid({ note: CODE_MESSAGES.GR044! });
    if (error?.code === "22023") throw fail("Tick only the points listed, and record it on a built brief.");
    if (error) throw dbFailure(error, "record the sign-off"); // GR040 (who and how, or every point for a waiver), CR020
    refresh();
    return { ok: true, data: { id: id! } };
  });
}
