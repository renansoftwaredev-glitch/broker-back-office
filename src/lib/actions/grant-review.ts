"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { one } from "@/lib/data/load";
import type { Json } from "@/lib/database.types";
import { budgetCheckOf } from "@/lib/grants/writer/budget/reconcile";
import { inputCurrent } from "@/lib/grants/writer/contract/currency";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { namesOf, quoteLimitsOf, refsOf } from "@/lib/grants/writer/contract/refs";
import { type SectionBody, SectionBodySchema } from "@/lib/grants/writer/draft/body";
import { checkAnswer } from "@/lib/grants/writer/draft/edits";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import type { Limit } from "@/lib/grants/writer/plan/skeleton";
import { compliance, documentsOf } from "@/lib/grants/writer/review/compliance";
import { requireModule } from "@/lib/plans/entitlements";
import { localDate } from "@/lib/time";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Grant writer Phase 4 Task 17 (spec §13): ask for an internal review round, resolve its findings, and "Use this wording". Anyone who reaches
// the workspace may (row-level security here, and grant_review_request, grant_finding_set and grant_finding_apply again). Each refusal is
// read by its code (SQLSTATE or GR code) and, for a form fault (22023), by its hint; never by the message text. The review's code
// compliance pass (compliance.ts) is worked out here, from the proposal's research, its sections' current text and the workspace's
// documents (none disposed), and sent with the request; the model's part runs in the review_proposal jobs, and the requester and the
// owners and admins are told when the round is done.

const NOT_FOUND = "This review was not found. Open the application's Review page again.";
const NOT_NOW = "A review runs only while the application is at drafting or internal review, on the platform.";
const RUNNING = "A review of this application is running. Its findings appear here when it is done.";
const NO_TEXT = "Write a section before asking for a review.";
const RESEARCH_CHANGED = "The research changed. Take the new research to go on."; // global constraints, fixed words
const APPLY_NOT_NOW = "Wording can be used only while the application is at drafting, on the platform.";
const NO_WORDING = "This finding has no wording to use. Change the section by hand.";
const CLOSED = "This finding is closed already.";
const CHANGED = "This section changed since the review. Ask for a new review, or change it by hand.";
const NOT_TRACED = "This wording cannot be used: it says something its sources do not show. Change the sentence by hand.";
const NOTE = "Say why, in 10 characters or more";
const VERSION = "Choose a version of this section saved after the review";

// The proposal of an application through row-level security, in the client the page names, with the grant desk on that client's plan.
async function proposalOf(supabase: Supabase, clientId: number, applicationId: number): Promise<{ id: number; input_id: number; workspace_id: number }> {
  const { data, error } = await supabase.from("grant_proposals").select("id, input_id, workspace_id").eq("application_id", applicationId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the proposal");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(clientId, "grant_desk");
  return data;
}

// The proposal's input, parsed before any use (GR100 for one that does not parse), refused while newer research waits to be taken (GR101).
async function currentInput(supabase: Supabase, inputId: number): Promise<WriterInputV1> {
  const { data, error } = await supabase.from("grant_writer_inputs").select("packet, origin, superseded_at").eq("id", inputId).single();
  if (error) throw dbFailure(error, "read the research");
  if (!(await inputCurrent(supabase, data))) throw fail(RESEARCH_CHANGED);
  const parsed = parseWriterInput(data.packet);
  if (!parsed.ok) throw fail(CODE_MESSAGES.GR100!);
  return parsed.input;
}

const appSchema = z.object({ client_id: recordId(), application_id: recordId() });

// Asks for a review round of the application's current text (spec §13): the code compliance pass now, then one review_proposal job per
// published criterion (or per section with text, with no published rubric). It runs under every AI rule of the funder; the page asks "This
// will use part of this month's AI allowance. Continue?" (spec §7.3) before it calls this.
export async function requestReview(clientId: number, applicationId: number): Promise<ActionResult<{ review_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(appSchema, { client_id: clientId, application_id: applicationId });
    const proposal = await proposalOf(supabase, data.client_id, data.application_id);
    const input = await currentInput(supabase, proposal.input_id);
    const { data: client, error: clientError } = await supabase.from("clients").select("timezone").eq("id", data.client_id).single();
    if (clientError) throw dbFailure(clientError, "read the client");
    const { data: sections, error: sectionsError } = await supabase.from("grant_proposal_sections")
      .select("id, title, required, source_ref_keys, limit_kind, limit_value, limit_ref_key, current_version_id").eq("proposal_id", proposal.id).order("position").order("id");
    if (sectionsError) throw dbFailure(sectionsError, "read the sections");
    const ids = sections.flatMap((s) => s.current_version_id ?? []);
    const { data: versions, error: versionsError } = ids.length === 0 ? { data: [], error: null }
      : await supabase.from("grant_section_versions").select("id, body, input_id").in("id", ids);
    if (versionsError) throw dbFailure(versionsError, "read the sections' text");
    const { data: documents, error: documentsError } = await supabase.from("grant_documents").select("kind, text_status, valid_until, vault_documents(status)")
      .eq("workspace_id", proposal.workspace_id);
    if (documentsError) throw dbFailure(documentsError, "read the documents");
    const findings = compliance(input, {
      today: localDate(new Date(), client.timezone),
      inputId: proposal.input_id,
      sections: sections.map((s) => {
        const v = versions.find((x) => x.id === s.current_version_id);
        const body = SectionBodySchema.safeParse(v?.body);
        const limit: Limit | null = s.limit_kind && s.limit_value && s.limit_ref_key ? { kind: s.limit_kind as Limit["kind"], value: s.limit_value, refKey: s.limit_ref_key } : null;
        return { id: s.id, title: s.title, required: s.required, sourceRefKeys: s.source_ref_keys, limit, current: v && body.success ? { body: body.data, inputId: v.input_id } : null };
      }),
      documents: documentsOf(documents.map((d) => ({ ...d, vault_documents: one(d.vault_documents) }))),
    });
    const { data: id, error } = await supabase.rpc("grant_review_request", { p_proposal_id: proposal.id, p_code_findings: findings as unknown as Json });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "55000") throw fail(RUNNING);
    if (error?.code === "GR101") throw fail(RESEARCH_CHANGED);
    if (error?.code === "22023") throw fail(error.hint === "no_text" ? NO_TEXT : NOT_NOW);
    if (error) throw dbFailure(error, "ask for a review");
    refresh();
    return { ok: true, data: { review_id: id } };
  });
}

// A finding through row-level security, in the client the page names, with the grant desk on that client's plan.
async function findingOf(supabase: Supabase, clientId: number, findingId: number) {
  const { data, error } = await supabase.from("grant_review_findings").select("id, review_id, section_id, sentence_ids, suggested_text, status")
    .eq("id", findingId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the finding");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(clientId, "grant_desk");
  return data;
}

const setSchema = z.object({
  client_id: recordId(),
  finding_id: recordId(),
  status: z.enum(["fixed", "rejected", "noted"]),
  note: z.string().trim().max(1000, "Use 1,000 characters or fewer").nullable().transform((n) => n || null),
  version_id: recordId().nullable(),
}).refine((s) => s.status === "fixed" ? s.note === null || s.note.length >= 10 : (s.note?.length ?? 0) >= 10, { message: NOTE, path: ["note"] })
  .refine((s) => (s.status === "fixed") === (s.version_id !== null), { message: VERSION, path: ["version_id"] });

// Marks a finding fixed (by the version that fixed it), rejected or noted (each with a note of 10 or more characters). Rejecting or noting
// a critical finding needs an owner or admin (GR113).
export async function setFinding(clientId: number, findingId: number, status: "fixed" | "rejected" | "noted", note: string | null, versionId: number | null)
  : Promise<ActionResult<{ finding_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(setSchema, { client_id: clientId, finding_id: findingId, status, note, version_id: versionId });
    if (data.note !== null && bannedIn(data.note) !== null) throw fail(CODE_MESSAGES.GR044!);
    const finding = await findingOf(supabase, data.client_id, data.finding_id);
    const { error } = await supabase.rpc("grant_finding_set", {
      p_finding_id: finding.id, p_status: data.status, p_note: data.note as string, p_version_id: data.version_id as number, // null when not fixed
    });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023" && error.hint === "note") throw invalid({ note: NOTE });
    if (error?.code === "22023" && error.hint === "version") throw invalid({ version_id: VERSION });
    if (error?.code === "22023") throw fail(NOT_NOW);
    if (error) throw dbFailure(error, "save the finding");
    refresh();
    return { ok: true, data: { finding_id: finding.id } };
  });
}

const findingSchema = z.object({ client_id: recordId(), finding_id: recordId() });

// "Use this wording" (spec §13.6): the finding's replacement text takes the place of its sentence in the version the round reviewed, as a
// model version through the AI gate, and the finding is fixed by it. Never automatic. Refused under a funder rule that does not allow
// AI-written text (GR043, GR046), before anything else; refused when the wording says something the sentence's sources do not show (the
// model check of checkAnswer: the sentence would be dropped).
export async function applySuggestion(clientId: number, findingId: number): Promise<ActionResult<{ version_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(findingSchema, { client_id: clientId, finding_id: findingId });
    const finding = await findingOf(supabase, data.client_id, data.finding_id);
    const { data: review, error: reviewError } = await supabase.from("grant_reviews").select("proposal_id, version_ids").eq("id", finding.review_id).single();
    if (reviewError) throw dbFailure(reviewError, "read the review");
    const { data: proposal, error: proposalError } = await supabase.from("grant_proposals").select("application_id, input_id").eq("id", review.proposal_id).single();
    if (proposalError) throw dbFailure(proposalError, "read the proposal");
    // the gate first, in its own words; grant_finding_apply asks it again
    const { data: scopes, error: scopeError } = await supabase.rpc("grant_ai_drafting_scope", { p_application_id: proposal.application_id });
    if (scopeError) throw dbFailure(scopeError, "read the funder's AI rule");
    const scope = scopes[0];
    if (scope?.scope !== "full_drafting") throw fail(CODE_MESSAGES[scope?.rule === "prohibited" || scope?.rule === "no_substantial_ai" ? "GR043" : "GR046"]!);
    if (finding.suggested_text === null || finding.section_id === null || finding.sentence_ids.length !== 1) throw fail(NO_WORDING);
    if (finding.status !== "open") throw fail(CLOSED);
    const input = await currentInput(supabase, proposal.input_id);

    const { data: section, error: sectionError } = await supabase.from("grant_proposal_sections").select("current_version_id").eq("id", finding.section_id).single();
    if (sectionError) throw dbFailure(sectionError, "read the section");
    if (section.current_version_id === null || !review.version_ids.includes(section.current_version_id)) throw fail(CHANGED);
    const { data: version, error: versionError } = await supabase.from("grant_section_versions").select("body").eq("id", section.current_version_id).single();
    if (versionError) throw dbFailure(versionError, "read the section's text");
    const stored = SectionBodySchema.safeParse(version.body);
    if (!stored.success) throw fail(CHANGED);
    const target = finding.sentence_ids[0]!;
    if (!stored.data.paragraphs.some((p) => p.sentences.some((s) => s.id === target))) throw fail(CHANGED);
    const next: SectionBody = {
      paragraphs: stored.data.paragraphs.map((p) => ({ sentences: p.sentences.map((s) => (s.id === target ? { ...s, text: finding.suggested_text! } : s)) })),
    };
    // the model check of the new sentence; every other sentence is kept as it is, with its number and name flags (trace)
    const { data: budget, error: budgetError } = await supabase.from("grant_budgets").select("id").eq("proposal_id", review.proposal_id).eq("current", true).maybeSingle();
    if (budgetError) throw dbFailure(budgetError, "read the budget");
    const { data: lines, error: linesError } = budget === null ? { data: [], error: null }
      : await supabase.from("grant_budget_lines").select("id, period, category, funding_source, amount_cents").eq("budget_id", budget.id);
    if (linesError) throw dbFailure(linesError, "read the budget");
    const { dropped, trace } = checkAnswer(next, stored.data, refsOf(input), { names: namesOf(input), ...budgetCheckOf(lines), maxQuoteWords: quoteLimitsOf(input) });
    if (dropped > 0) throw fail(NOT_TRACED);

    const { data: id, error } = await supabase.rpc("grant_finding_apply", { p_finding_id: finding.id, p_trace_flags: trace as unknown as Json });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "40001") throw fail(CHANGED);
    if (error?.code === "GR101") throw fail(RESEARCH_CHANGED);
    if (error?.code === "22023") throw fail(error.hint === "no_suggestion" ? NO_WORDING : error.hint === "not_open" ? CLOSED : APPLY_NOT_NOW);
    if (error) throw dbFailure(error, "use the wording");
    refresh();
    return { ok: true, data: { version_id: id } };
  });
}
