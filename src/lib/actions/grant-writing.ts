"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { Json } from "@/lib/database.types";
import { sha256Hex } from "@/lib/grants/research/split";
import { type PointKey, POINT_WORDS } from "@/lib/grants/writer/approve/points";
import { type BudgetCheck, budgetCheckOf } from "@/lib/grants/writer/budget/reconcile";
import { inputCurrent } from "@/lib/grants/writer/contract/currency";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { namesOf, quoteLimitsOf, type Ref, refsOf } from "@/lib/grants/writer/contract/refs";
import { phase3Source } from "@/lib/grants/writer/contract/source";
import { type SectionBody, SectionBodySchema, type Sentence } from "@/lib/grants/writer/draft/body";
import { checkDraft, type Flag } from "@/lib/grants/writer/draft/check";
import { rebaseBody } from "@/lib/grants/writer/draft/rebase";
import { WRITE_ACTIONS, type WriteAction } from "@/lib/grants/writer/draft/prompts/write";
import { bannedIn } from "@/lib/grants/writer/draft/words";
import { loadComplianceState, loadExportRows } from "@/lib/grants/writer/data";
import { failureWords } from "@/lib/grants/writer/export/integrity";
import { type Manifest, RENDERER_VERSION } from "@/lib/grants/writer/export/manifest";
import { buildExport } from "@/lib/grants/writer/export/package";
import { storeClientPackage } from "@/lib/grants/writer/export/store";
import { gapOk, NOTE_TEXT_MAX, type PlanGap } from "@/lib/grants/writer/plan/notes";
import { buildSkeleton, type Limit, limitOf, wordBudgetOf } from "@/lib/grants/writer/plan/skeleton";
import { compliance } from "@/lib/grants/writer/review/compliance";
import { requireModule } from "@/lib/plans/entitlements";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  type ActionError, attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requireClientAdmin, requiredText, type Supabase,
} from "./common";
import type { ActionResult } from "./result";

// Grant writer Phase 4 Task 4 (spec §16.1; ruling P7): start the writing for an application, or send its text back to drafting. Anyone who
// reaches the workspace may (row-level security here, and grant_writing_start and grant_writing_stage_move again). Each refusal is read by
// its code (SQLSTATE or GR code), never by the message text. Task 6 (spec §9): build, edit and confirm the application plan, and ask for
// its notes (the grant_plan_* writers check reach, refs and form again). Task 9 (spec §10.3, §11): save a section by hand and go back to
// an earlier version (grant_section_version_save runs the structural sentence rules again in SQL). Task 10 (spec §10.5): ask for the
// model's text of a section (grant_section_write_request asks the AI gate first). Task 11 (spec §11): the guided edits through the same
// request, and asking for missing information (a gap sentence saved by hand, which opens its request). Task 12 (spec §10.6): model work is
// refused (GR101) while the research is not current, and taking the new research moves the writing and rebases each section onto it.
// Task 23 (spec §5.5, §16): the moves to internal review and back to drafting, each refusal in its own words; sign-offs; and the release to
// the client (owners and admins), which builds, checks and stores the client package and then moves the application to client review.

const NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const OUTSIDE = "This application is prepared outside the platform.";

// The application through row-level security, in the client the page names, with the grant desk on that client's plan.
async function reachable(supabase: Supabase, clientId: number, applicationId: number): Promise<void> {
  const { data, error } = await supabase.from("grant_applications").select("client_id").eq("id", applicationId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the grant application");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(clientId, "grant_desk");
}

const startSchema = z.object({ client_id: recordId(), application_id: recordId() });

// Starts the writing (strategy_approval to drafting). The same call again returns the same proposal. GR100 (research not ready) reads in
// its own words.
export async function startWriting(clientId: number, applicationId: number): Promise<ActionResult<{ proposal_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(startSchema, { client_id: clientId, application_id: applicationId });
    await reachable(supabase, data.client_id, data.application_id);
    const { data: id, error } = await supabase.rpc("grant_writing_start", { p_application_id: data.application_id });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(OUTSIDE);
    if (error) throw dbFailure(error, "start the grant writing");
    refresh();
    return { ok: true, data: { proposal_id: id } };
  });
}

const moveSchema = z.object({
  client_id: recordId(),
  application_id: recordId(),
  to_stage: z.enum(["drafting", "internal_review"], { error: "Choose drafting or internal review. The Release page releases to the client." }),
  note: z.string().trim().max(500, "Use 500 characters or fewer").transform((n) => n || null),
});

// Task 23 (Task 4 M1): each refusal of grant_writing_stage_move in its own words, read by its code and hint; a list the database names
// (section ids, budget line ids, point or hand-check keys, in the detail) is said with the sections' titles or the points' words.
const MOVE_WORDS: Record<string, string> = {
  outside: OUTSIDE,
  target: "Writing moves only to drafting, internal review or client review.",
  not_writing: "This application is not at a writing stage, so its writing cannot move.",
  stage: "This move is not allowed from the application's stage. Open the Writing page again.",
  no_proposal: "Start the writing for this application first.",
};
const NOTE_WORDS: Record<string, string> = {
  note: "Say why, in 10 to 500 characters",
  note_long: "Use 500 characters or fewer",
  note_sensitive: "Take the ID, card or tax number out of the note",
};
const GUARD_WORDS: Record<string, string> = {
  "GR101:budget": "The budget is on earlier research. Start a new budget on the current research, then confirm it.",
  "GR107:no_budget": "The funder states budget rules, so this application needs a confirmed budget. Build and confirm it on the Budget page.",
  "GR107:not_confirmed": "Confirm the budget on the Budget page before this step.",
  "GR110:human_judgement": "Note every finding that needs a person's judgement before this step.",
};
const SECTION_LISTS = new Set(["GR101", "GR104", "GR105", "GR106", "GR114"]);
type MoveError = { code?: string; message?: string; hint?: string | null; details?: string | null };
async function moveRefusal(supabase: Supabase, proposalId: number | null, error: MoveError): Promise<ActionError> {
  if (error.code === "42501") return fail(NOT_FOUND);
  const hint = error.hint ?? "";
  if (error.code === "22023" && hint in NOTE_WORDS) return invalid({ note: NOTE_WORDS[hint]! });
  if (error.code === "22023" && hint in MOVE_WORDS) return fail(MOVE_WORDS[hint]!);
  const listed = (error.details ?? "").split(",").filter((x) => x !== "");
  if (error.code === "GR107" && hint === "links")
    return fail(`A budget line is no longer explained by the text (${listed.length} line${listed.length === 1 ? "" : "s"}). Link it again or note it, then confirm the budget again.`);
  if (`${error.code}:${hint}` in GUARD_WORDS) return fail(GUARD_WORDS[`${error.code}:${hint}`]!);
  if (error.code === "GR112" && listed.length > 0)
    return fail(`${CODE_MESSAGES.GR112} Still to cover: ${listed.map((k) => POINT_WORDS[k as PointKey] ?? k).join(" ")}`);
  if (error.code === "GR119" && listed.length > 0)
    return fail(`${CODE_MESSAGES.GR119} ${listed.length} item${listed.length === 1 ? " is" : "s are"} not ticked.`);
  if (error.code && SECTION_LISTS.has(error.code) && listed.length > 0 && proposalId !== null) {
    const { data } = await supabase.from("grant_proposal_sections").select("id, title").eq("proposal_id", proposalId).in("id", listed.map(Number));
    const titles = (data ?? []).map((s) => `"${s.title}"`);
    return fail(titles.length === 0 ? CODE_MESSAGES[error.code]! : `${CODE_MESSAGES[error.code]} ${titles.length === 1 ? "Section" : "Sections"}: ${titles.join(", ")}.`);
  }
  return dbFailure(error, "move the grant writing stage");
}

// Moves the writing to internal review (spec §16.1: the plan confirmed, every required section with text, no flag, gap or limit breach,
// the budget confirmed where one is needed, all on the current research), or sends it back to drafting from internal review or client
// review with the reason. The owners and admins are told a release waits; going back tells the workspace's staff why. The release to the
// client is releaseToClient's.
export async function moveWritingStage(clientId: number, applicationId: number, toStage: string, note: string): Promise<ActionResult<{ application_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(moveSchema, { client_id: clientId, application_id: applicationId, to_stage: toStage, note });
    await reachable(supabase, data.client_id, data.application_id);
    const { error } = await supabase.rpc("grant_writing_stage_move", {
      p_application_id: data.application_id, p_to_stage: data.to_stage, p_note: data.note as string, // null: no note (internal review only)
    });
    if (error) {
      const { data: proposal } = await supabase.from("grant_proposals").select("id").eq("application_id", data.application_id).maybeSingle();
      throw await moveRefusal(supabase, proposal?.id ?? null, error);
    }
    refresh();
    return { ok: true, data: { application_id: data.application_id } };
  });
}

// ---------------------------------------------------------------- the plan (Task 6, spec §9)

const NO_PROPOSAL = "Start the writing for this application first.";
const HAS_TEXT = "Some sections already have text, so the plan cannot be built again. Edit it instead.";
const STALE = "This plan changed since the page was opened. Reload it and try again.";
const UNPLACED = "Place each criterion not yet placed in a section, or say how the sections answer it.";
const NOT_DRAFTING = "The plan can be changed only while the application is at drafting.";

// The application's proposal, through row-level security, in the client the page names (reachable first). T6-d: only while the
// application is at drafting and on the platform's track, said here in words (the grant_plan_* writers refuse both again with 22023).
async function proposalOf(supabase: Supabase, clientId: number, applicationId: number): Promise<{ id: number; input_id: number }> {
  await reachable(supabase, clientId, applicationId);
  // every column: prep_track (Phase 5's) does not exist on this branch, so it is read only when there
  const { data: app, error: appError } = await supabase.from("grant_applications").select("*").eq("id", applicationId).single();
  if (appError) throw dbFailure(appError, "read the grant application");
  if ((app as Record<string, unknown>).prep_track === "outside") throw fail(OUTSIDE);
  if (app.stage !== "drafting") throw fail(NOT_DRAFTING);
  const { data, error } = await supabase.from("grant_proposals").select("id, input_id").eq("application_id", applicationId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the proposal");
  if (!data) throw fail(NO_PROPOSAL);
  return data;
}

// The proposal's input, parsed before any use (GR100 for one that does not parse).
async function inputOf(supabase: Supabase, inputId: number): Promise<WriterInputV1> {
  const { data, error } = await supabase.from("grant_writer_inputs").select("packet").eq("id", inputId).single();
  if (error) throw dbFailure(error, "read the research");
  const parsed = parseWriterInput(data.packet);
  if (!parsed.ok) throw fail(CODE_MESSAGES.GR100!);
  return parsed.input;
}

// Spec §10.6: model work waits until the new research is taken (GR101); its job asks again before any spend. `words`: what the refusal
// says (Task 13 fix round 1: a restore says the T12-d words).
async function requireCurrent(supabase: Supabase, inputId: number, words = CODE_MESSAGES.GR101!): Promise<void> {
  const { data, error } = await supabase.from("grant_writer_inputs").select("origin, superseded_at").eq("id", inputId).single();
  if (error) throw dbFailure(error, "read the research");
  if (!(await inputCurrent(supabase, data))) throw fail(words);
}
const RESEARCH_CHANGED = "The research changed. Take the new research to go on."; // global constraints, fixed words (T12-d)

const appSchema = z.object({ client_id: recordId(), application_id: recordId() });

// Builds the plan from the funder's own instructions and criteria (buildSkeleton over the proposal's input); grant_plan_build refuses a key
// that is not a ref of that input (GR117). Building again replaces the sections while none has text.
export async function buildPlan(clientId: number, applicationId: number): Promise<ActionResult<{ sections: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(appSchema, { client_id: clientId, application_id: applicationId });
    const proposal = await proposalOf(supabase, data.client_id, data.application_id);
    const skeleton = buildSkeleton(await inputOf(supabase, proposal.input_id));
    const { error } = await supabase.rpc("grant_plan_build", { p_proposal_id: proposal.id, p_skeleton: skeleton as unknown as Json });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(HAS_TEXT);
    if (error) throw dbFailure(error, "build the plan");
    refresh();
    return { ok: true, data: { sections: skeleton.sections.length } };
  });
}

const refKey = z.string().regex(/^[a-z]+:-?\d{1,18}$/, "Choose a source from the list");
const staffText = (max: number) => z.string().trim().min(1, "Write something or remove it").max(max, `Use ${max} characters or fewer`);
const notesSchema = z.object({
  purpose: z.string().trim().max(600, "Use 600 characters or fewer"),
  answers: z.array(refKey).max(50),
  evidence: z.array(refKey).max(50),
  carry: z.array(refKey).max(50),
  gaps: z.array(z.union([z.strictObject({ factKey: z.string().min(1).max(100) }), z.strictObject({ docKind: z.string().min(1).max(100) }),
                         z.strictObject({ other: staffText(500) })])).max(50),
  questions: z.array(staffText(500)).max(50),
});
// Fix round 1 (ruling T7-a): a section edit names only what it changes. Notes come with the section's updated_at as the page read it, so
// grant_plan_save refuses them (40001) when the row changed since. A limit is named by its submission item only: its kind and number are
// read from the funder's item here (I2).
const sectionSchema = z.object({
  id: recordId(),
  position: z.int().min(1).max(1000).optional(),
  title: requiredText("Give the section a title", 600).optional(),
  required: z.boolean().optional(),
  sourceRefKeys: z.array(refKey).min(1, "Each section needs at least one source").max(50).optional(),
  criterionRefKeys: z.array(refKey).max(50).optional(),
  limit: z.object({ refKey }).nullable().optional(),
  planNotes: notesSchema.nullable().optional(),
  updatedAt: z.string().min(1).max(64).optional(),
}).refine((s) => s.planNotes === undefined || s.updatedAt !== undefined, { message: "Open the plan again before saving notes", path: ["updatedAt"] });
const saveSchema = z.object({
  client_id: recordId(),
  application_id: recordId(),
  sections: z.array(sectionSchema).max(50),
  unplaced: z.array(z.object({ refKey, note: z.string().trim().min(10, "Say how the sections answer it, in 10 characters or more").max(1000).nullable() }))
    .max(200).optional(),
}).refine((p) => p.sections.length > 0 || p.unplaced !== undefined, { message: "Nothing to save", path: ["sections"] });
export type PlanEdit = { sections: z.input<typeof sectionSchema>[]; unplaced?: z.input<typeof saveSchema>["unplaced"] };

const NOT_A_LIMIT = "Choose a limit the funder's documents state.";
const NOTES_CHANGED = "These notes changed while you were editing. Open the plan again.";

// Saves staff's edits to the plan: titles, order, sources, criteria, limits from the funder's items, notes, and the notes on criteria not
// yet placed; each section only in the fields it names. Word budgets are worked out again here for a section whose criteria or limit
// change (spec §9.3). Staff text with a promise or odds word is refused (GR044). Editing sections, sources, limits or the unplaced notes
// clears a confirmation (grant_plan_save compares the plan's hash).
export async function savePlan(clientId: number, applicationId: number, plan: PlanEdit): Promise<ActionResult<{ proposal_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(saveSchema, { client_id: clientId, application_id: applicationId, ...plan });
    const texts = [
      ...data.sections.flatMap((s) => (s.planNotes ? [s.planNotes.purpose, ...s.planNotes.questions, ...s.planNotes.gaps.map((g) => ("other" in g ? g.other : ""))] : [])),
      ...data.sections.map((s) => s.title ?? ""),
      ...(data.unplaced ?? []).map((u) => u.note ?? ""),
    ];
    if (texts.some((t) => bannedIn(t) !== null)) throw fail(CODE_MESSAGES.GR044!);
    const proposal = await proposalOf(supabase, data.client_id, data.application_id);
    const input = await inputOf(supabase, proposal.input_id);
    const limits = new Map(input.packet.requirements.submission.flatMap((r) => {
      const limit = limitOf(r);
      return limit ? [[limit.refKey, limit] as const] : [];
    }));
    const { data: stored, error: readError } = await supabase.from("grant_proposal_sections")
      .select("id, criterion_ref_keys, limit_kind, limit_value, limit_ref_key").eq("proposal_id", proposal.id);
    if (readError) throw dbFailure(readError, "read the plan");
    const sections = data.sections.map(({ limit: named, ...s }) => {
      const limit = named === undefined || named === null ? named : limits.get(named.refKey);
      if (limit === undefined && named !== undefined) throw fail(NOT_A_LIMIT);
      if (s.criterionRefKeys === undefined && limit === undefined) return s;
      const row = stored.find((x) => x.id === s.id);
      const storedLimit = row?.limit_kind && row.limit_value && row.limit_ref_key
        ? { kind: row.limit_kind as Limit["kind"], value: row.limit_value, refKey: row.limit_ref_key } : null;
      const wordBudget = wordBudgetOf(input, s.criterionRefKeys ?? row?.criterion_ref_keys ?? [], limit === undefined ? storedLimit : limit);
      return { ...s, ...(limit === undefined ? {} : { limit }), wordBudget };
    });
    const { error } = await supabase.rpc("grant_plan_save", {
      p_proposal_id: proposal.id,
      p_sections: sections as unknown as Json,
      ...(data.unplaced === undefined ? {} : { p_unplaced: data.unplaced as unknown as Json }),
    });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "40001") throw fail(NOTES_CHANGED);
    if (error?.code === "22023") throw fail(STALE);
    if (error) throw dbFailure(error, "save the plan");
    refresh();
    return { ok: true, data: { proposal_id: proposal.id } };
  });
}

// Confirms the plan (spec §9.4). GR118 when the funder's documents gave no section; refused while a criterion not yet placed has no note.
export async function confirmPlan(clientId: number, applicationId: number): Promise<ActionResult<{ proposal_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(appSchema, { client_id: clientId, application_id: applicationId });
    const proposal = await proposalOf(supabase, data.client_id, data.application_id);
    const { error } = await supabase.rpc("grant_plan_confirm", { p_proposal_id: proposal.id });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(UNPLACED);
    if (error) throw dbFailure(error, "confirm the plan");
    refresh();
    return { ok: true, data: { proposal_id: proposal.id } };
  });
}

const notesRequestSchema = z.object({ client_id: recordId(), application_id: recordId(), section_ids: z.array(recordId()).min(1, "Choose a section").max(50) });

// Queues plan notes for the chosen sections, one write_outline job each. The page asks "This will use part of this month's AI allowance.
// Continue?" (spec §7.3) before it calls this. The person who asked is told when the notes are ready.
export async function requestPlanNotes(clientId: number, applicationId: number, sectionIds: number[]): Promise<ActionResult<{ asked: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(notesRequestSchema, { client_id: clientId, application_id: applicationId, section_ids: sectionIds });
    const proposal = await proposalOf(supabase, data.client_id, data.application_id);
    await requireCurrent(supabase, proposal.input_id);
    const { data: asked, error } = await supabase.rpc("grant_plan_notes_request", { p_proposal_id: proposal.id, p_section_ids: data.section_ids });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023") throw fail(STALE);
    if (error) throw dbFailure(error, "ask for plan notes");
    refresh();
    return { ok: true, data: { asked: asked ?? 0 } };
  });
}

// ---------------------------------------------------------------- section versions (Task 9, spec §10.3, §11)

const SECTION_CHANGED = "This section changed while you were editing. Open it again.";
const CANNOT_SAVE = "This text cannot be saved now: the application is not at drafting, or the text is not in the expected form. Open the section again.";

// The section through row-level security, in the client the page names, with its proposal's input (reachable first).
async function sectionOf(supabase: Supabase, clientId: number, sectionId: number)
  : Promise<{ id: number; proposal_id: number; input_id: number; application_id: number; current_version_id: number | null }> {
  const { data: section, error } = await supabase.from("grant_proposal_sections").select("id, proposal_id, current_version_id").eq("id", sectionId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the section");
  if (!section) throw fail(NOT_FOUND);
  const { data: proposal, error: proposalError } = await supabase.from("grant_proposals").select("application_id, input_id").eq("id", section.proposal_id).single();
  if (proposalError) throw dbFailure(proposalError, "read the proposal");
  await reachable(supabase, clientId, proposal.application_id);
  return { id: section.id, proposal_id: section.proposal_id, input_id: proposal.input_id, application_id: proposal.application_id, current_version_id: section.current_version_id };
}

// Ruling T14-a: the proposal's current budget as the sentence check reads it (budgetCheckOf), the same lines private.grant_writer_body_valid
// takes as known cites.
async function currentBudget(supabase: Supabase, proposalId: number): Promise<BudgetCheck> {
  const { data: budget, error } = await supabase.from("grant_budgets").select("id").eq("proposal_id", proposalId).eq("current", true).maybeSingle();
  if (error) throw dbFailure(error, "read the budget");
  if (!budget) return budgetCheckOf([]);
  const { data: lines, error: linesError } = await supabase.from("grant_budget_lines").select("id, period, category, funding_source, amount_cents").eq("budget_id", budget.id);
  if (linesError) throw dbFailure(linesError, "read the budget");
  return budgetCheckOf(lines);
}

// Spec §10.3 rules 3 and 4, which need the number and name reading of checkDraft: its staff-mode flags for those two rules. The structural
// flags are set again in SQL, which takes only these from here.
function traceFlags(body: SectionBody, input: WriterInputV1, budget: BudgetCheck): Flag[] {
  const { flags } = checkDraft(body, refsOf(input), { mode: "staff", names: namesOf(input), ...budget, maxQuoteWords: quoteLimitsOf(input) });
  return flags.filter((f) => f.rule === "number_untraced" || f.rule === "name_untraced");
}

async function saveVersion(supabase: Supabase, sectionId: number, body: SectionBody | null, action: "manual_edit" | "revert", parentVersionId: number | null,
                           trace: Flag[]): Promise<number> {
  const { data: id, error } = await supabase.rpc("grant_section_version_save", {
    p_section_id: sectionId,
    p_body: body as unknown as Json,
    p_action: action,
    p_parent_version_id: parentVersionId as number, // null for a section's first version
    p_trace_flags: trace as unknown as Json,
  });
  if (error?.code === "42501") throw fail(NOT_FOUND);
  if (error?.code === "40001") throw fail(SECTION_CHANGED);
  if (error?.code === "22023") throw fail(CANNOT_SAVE);
  if (error) throw dbFailure(error, "save the section");
  refresh();
  return id;
}

const saveSectionSchema = z.object({ client_id: recordId(), section_id: recordId(), body: SectionBodySchema, parent_version_id: recordId().nullable() });

// Saves staff's text of a section as a new version on top of parentVersionId (the version the page opened; null for the first). Every
// sentence is kept: a sentence that breaks a rule is flagged, and flags block approval (GR105). A promise or odds word is refused (GR044).
export async function saveSection(clientId: number, sectionId: number, body: SectionBody, parentVersionId: number | null): Promise<ActionResult<{ version_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(saveSectionSchema, { client_id: clientId, section_id: sectionId, body, parent_version_id: parentVersionId });
    const section = await sectionOf(supabase, data.client_id, data.section_id);
    const trace = traceFlags(data.body, await inputOf(supabase, section.input_id), await currentBudget(supabase, section.proposal_id));
    return { ok: true, data: { version_id: await saveVersion(supabase, section.id, data.body, "manual_edit", data.parent_version_id, trace) } };
  });
}

const restoreSchema = z.object({ client_id: recordId(), version_id: recordId() });

// Goes back to an earlier version: its body is saved again as a new version (a revert), checked against the proposal's current research.
// Ruling T12-a: a version written on other research comes back rebased onto the current research (rebaseBody), its changed sources
// taken out and flagged source_changed, as a rebase would move it (grant_section_version_save does the same in SQL and checks the flags).
// Task 13 fix round 1 (review I2): nothing is restored while newer research waits to be taken (the T12-d words; GR101 in SQL too).
export async function restoreVersion(clientId: number, versionId: number): Promise<ActionResult<{ version_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(restoreSchema, { client_id: clientId, version_id: versionId });
    const { data: version, error } = await supabase.from("grant_section_versions").select("section_id, body, input_id").eq("id", data.version_id)
      .eq("client_id", data.client_id).maybeSingle();
    if (error) throw dbFailure(error, "read the version");
    if (!version) throw fail(NOT_FOUND);
    const section = await sectionOf(supabase, data.client_id, version.section_id);
    await requireCurrent(supabase, section.input_id, RESEARCH_CHANGED);
    const body = SectionBodySchema.safeParse(version.body);
    if (!body.success) throw fail(CANNOT_SAVE);
    const input = await inputOf(supabase, section.input_id);
    const restored = version.input_id === section.input_id ? { body: body.data, flags: [] }
      : rebaseBody(body.data, refsOf(await inputOf(supabase, version.input_id)), refsOf(input));
    const trace = [...restored.flags, ...traceFlags(restored.body, input, await currentBudget(supabase, section.proposal_id))];
    return { ok: true, data: { version_id: await saveVersion(supabase, section.id, null, "revert", data.version_id, trace) } };
  });
}

// ---------------------------------------------------------------- model drafts (Task 10, spec §10.5)

const WRITING_NOW = "This section is being written. It appears here when it is ready.";
const WRONG_ACTION = "Draft a section that has no text yet; regenerate or edit one that has text.";
const writeSchema = z.object({ client_id: recordId(), section_id: recordId(), action: z.enum(WRITE_ACTIONS) });

// Queues the model's text of a section, one write_section job (draft for a section with no text; regenerate, improve_clarity,
// strengthen_evidence or align_criteria for one with text). The page asks "This will use part of this month's AI allowance. Continue?"
// (spec §7.3) before it calls this. grant_section_write_request asks the funder's AI rule first, so a rule that bars AI-written text
// (GR043) or is not recorded (GR046) is refused here, in its own words, before anything is queued or spent; GR103 before the plan is
// confirmed. The person who asked is told when the text is ready, or why it could not be written.
export async function requestSectionWrite(clientId: number, sectionId: number, action: WriteAction): Promise<ActionResult<{ section_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(writeSchema, { client_id: clientId, section_id: sectionId, action });
    const section = await sectionOf(supabase, data.client_id, data.section_id);
    await proposalOf(supabase, data.client_id, section.application_id); // off drafting or outside the platform, in words
    await requireCurrent(supabase, section.input_id);
    const { error } = await supabase.rpc("grant_section_write_request", { p_section_id: section.id, p_action: data.action });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "55000") throw fail(WRITING_NOW);
    if (error?.code === "22023") throw fail(WRONG_ACTION);
    if (error) throw dbFailure(error, "ask for the section's text");
    refresh();
    return { ok: true, data: { section_id: section.id } };
  });
}

// ---------------------------------------------------------------- missing information (Task 11, spec §10.2, §11)

const GAP_LEAD = "Information needed: ";
const missingSchema = z.object({
  client_id: recordId(),
  section_id: recordId(),
  need: z.strictObject({ factKey: z.string().optional(), docKind: z.string().optional(), other: z.string().trim().optional() })
    .refine(gapOk, "Name one fact to confirm, one document to give, or what else is needed"),
  question: staffText(NOTE_TEXT_MAX - GAP_LEAD.length), // the request keeps a gap sentence's first 500 characters: all of this one
  after_sentence_id: recordId().nullable(),
});

// Requests missing information on a section (spec §11): the gap sentence "Information needed: <question>", naming the one need, is saved
// by hand on top of the section's current version, right after the sentence the cursor is on (afterSentenceId) or as a paragraph of its
// own at the end. The save opens the request for that need (unless one is open for it on this section), and the sentence shows
// highlighted and blocks approval (GR106) until it is filled in or removed. A cursor on a sentence the current version does not have
// means the page is out of date.
export async function requestMissingInformation(clientId: number, sectionId: number, need: PlanGap, question: string,
                                                afterSentenceId: number | null = null): Promise<ActionResult<{ version_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(missingSchema, { client_id: clientId, section_id: sectionId, need, question, after_sentence_id: afterSentenceId });
    const section = await sectionOf(supabase, data.client_id, data.section_id);
    let body: SectionBody = { paragraphs: [] };
    if (section.current_version_id !== null) {
      const { data: version, error } = await supabase.from("grant_section_versions").select("body").eq("id", section.current_version_id).single();
      if (error) throw dbFailure(error, "read the section's text");
      const stored = SectionBodySchema.safeParse(version.body);
      if (!stored.success) throw fail(CANNOT_SAVE);
      body = stored.data;
    }
    const gap: Sentence = { id: Math.max(0, ...body.paragraphs.flatMap((p) => p.sentences.map((s) => s.id))) + 1, text: GAP_LEAD + data.question, kind: "gap", cites: [], gap: data.need };
    const at = body.paragraphs.findIndex((p) => p.sentences.some((s) => s.id === data.after_sentence_id));
    if (data.after_sentence_id !== null && at < 0) throw fail(SECTION_CHANGED);
    const next: SectionBody = {
      paragraphs: at < 0 ? [...body.paragraphs, { sentences: [gap] }]
        : body.paragraphs.map((p, i) => (i !== at ? p : { sentences: p.sentences.flatMap((s) => (s.id === data.after_sentence_id ? [s, gap] : [s])) })),
    };
    const trace = traceFlags(next, await inputOf(supabase, section.input_id), await currentBudget(supabase, section.proposal_id));
    return { ok: true, data: { version_id: await saveVersion(supabase, section.id, next, "manual_edit", section.current_version_id, trace) } };
  });
}

// ---------------------------------------------------------------- new research (Task 12, spec §10.6)

const SECTION_WRITING = "A section is being written. Take the new research when it is ready.";
// a section whose rebase is refused keeps its text on the earlier research: AI-derived text the funder's rule no longer allows (GR043,
// GR046; "Start this section over by hand" is the way on), or text that changed since it was read here (22023)
const LEFT_BEHIND = ["GR043", "GR046", "22023"];

// Takes the new research for an application ("Take the new research"): Phase 3's packet through phase3Source (GR120 until Task 26
// switches the handoff on), or, for a fixture, the input the seed wrote last (tests only). The writing then moves onto it
// (grant_writing_input_move, which waits while a section is being written, and tells the workspace's staff), and each section whose text
// is on earlier research is rebased onto it (rebaseBody, one transaction each: a cite whose source changed is removed and its sentence
// flagged source_changed). A section whose rebase is refused keeps its text and comes back with the code; taking again rebases it later.
export async function takeNewResearch(clientId: number, applicationId: number)
  : Promise<ActionResult<{ input_id: number; rebased: number; refused: { section_id: number; code: string }[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(appSchema, { client_id: clientId, application_id: applicationId });
    const proposal = await proposalOf(supabase, data.client_id, data.application_id);
    const { data: taken, error: takenError } = await supabase.from("grant_writer_inputs").select("origin").eq("id", proposal.input_id).single();
    if (takenError) throw dbFailure(takenError, "read the research");
    if (taken.origin === "phase3") {
      // shortcut: phase3Source refuses (GR120) until Task 26, which writes the packet it takes here through grant_writer_input_take
      const take = await phase3Source.take(supabase, data.application_id);
      throw fail(CODE_MESSAGES[take.ok ? "GR120" : take.code]!);
    }
    const { data: inputId, error } = await supabase.rpc("grant_writing_input_move", { p_application_id: data.application_id });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "55000") throw fail(SECTION_WRITING);
    if (error?.code === "22023") throw fail(NOT_DRAFTING);
    if (error) throw dbFailure(error, "take the new research");

    const next = await inputOf(supabase, inputId);
    const newRefs = refsOf(next);
    const { data: sections, error: sectionsError } = await supabase.from("grant_proposal_sections").select("id, current_version_id")
      .eq("proposal_id", proposal.id).not("current_version_id", "is", null).order("position");
    if (sectionsError) throw dbFailure(sectionsError, "read the sections");
    const { data: behind, error: versionsError } = await supabase.from("grant_section_versions").select("id, input_id, body")
      .in("id", sections.map((s) => s.current_version_id!)).neq("input_id", inputId);
    if (versionsError) throw dbFailure(versionsError, "read the sections' text");
    const oldRefs = new Map<number, Ref[]>();
    const budget = await currentBudget(supabase, proposal.id); // budget cites stay through a rebase
    const refused: { section_id: number; code: string }[] = [];
    let rebased = 0;
    for (const section of sections) {
      const version = behind.find((v) => v.id === section.current_version_id);
      if (!version) continue; // on the new research already
      if (!oldRefs.has(version.input_id)) oldRefs.set(version.input_id, refsOf(await inputOf(supabase, version.input_id)));
      const stored = SectionBodySchema.safeParse(version.body);
      if (!stored.success) throw fail(CANNOT_SAVE);
      const { body, flags } = rebaseBody(stored.data, oldRefs.get(version.input_id)!, newRefs);
      const { error: rebaseError } = await supabase.rpc("grant_section_rebase", {
        p_section_id: section.id, p_body: body as unknown as Json, p_flags: [...flags, ...traceFlags(body, next, budget)] as unknown as Json,
      });
      if (rebaseError && LEFT_BEHIND.includes(rebaseError.code ?? "")) refused.push({ section_id: section.id, code: rebaseError.code! });
      else if (rebaseError) throw dbFailure(rebaseError, "move a section onto the new research");
      else rebased += 1;
    }
    refresh();
    return { ok: true, data: { input_id: inputId, rebased, refused } };
  });
}

// ---------------------------------------------------------------- sign-offs and the release (Task 23, spec §5.5, §16)

const SIGNOFF_STAGE = "Sign-offs are recorded while the application is at drafting or internal review, on the platform.";
const SIGNOFF_CHANGED = "The points or the items to check changed since the page was opened. Open it again.";
const SIGNOFF_KINDS = ["professional_reviewed", "professional_waived", "hand_checks_done"] as const;
const signoffSchema = z.object({
  client_id: recordId(),
  application_id: recordId(),
  kind: z.enum(SIGNOFF_KINDS, { error: "Choose a review, a waiver or the hand checks" }),
  person_name: requiredText("Name the person", 200),
  person_role: requiredText("Give their role or credential", 200),
  covers: z.array(z.string().min(1).max(200)).min(1, "Choose what this covers").max(200),
  note: requiredText("Say what was checked", 1000).refine((n) => n.length >= 10, "Use 10 characters or more"),
});
export type Signoff = { kind: (typeof SIGNOFF_KINDS)[number]; personName: string; personRole: string; covers: string[]; note: string };

// Records a sign-off of the application's current text and budget (spec §5.5): a grant professional's review of the points it covers,
// an owner's or admin's waiver acknowledging every point (GR113 for staff, GR112 for a waiver of fewer), or the "Check by hand" items
// ticked. It counts until the text or the budget changes (grant_writer_signoff_add binds it; ruling T14-c).
export async function recordSignoff(clientId: number, applicationId: number, signoff: Signoff): Promise<ActionResult<{ signoff_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(signoffSchema, {
      client_id: clientId, application_id: applicationId, kind: signoff.kind, person_name: signoff.personName, person_role: signoff.personRole,
      covers: signoff.covers, note: signoff.note,
    });
    await reachable(supabase, data.client_id, data.application_id);
    const { data: proposal, error: proposalError } = await supabase.from("grant_proposals").select("id").eq("application_id", data.application_id)
      .eq("client_id", data.client_id).maybeSingle();
    if (proposalError) throw dbFailure(proposalError, "read the proposal");
    if (!proposal) throw fail(NO_PROPOSAL);
    const { data: id, error } = await supabase.rpc("grant_writer_signoff_add", {
      p_proposal_id: proposal.id,
      p: { kind: data.kind, personName: data.person_name, personRole: data.person_role, covers: data.covers, note: data.note },
    });
    if (error?.code === "42501") throw fail(NOT_FOUND);
    if (error?.code === "22023" && error.hint === "person") throw invalid({ person_name: "Name the person and their role, in 200 characters or fewer each" });
    if (error?.code === "22023" && error.hint === "note") throw invalid({ note: "Use 10 to 1,000 characters" });
    if (error?.code === "22023" && error.hint === "covers") throw fail(SIGNOFF_CHANGED);
    if (error?.code === "22023" && error.hint === "outside") throw fail(OUTSIDE);
    if (error?.code === "22023") throw fail(SIGNOFF_STAGE);
    if (error) throw dbFailure(error, "record the sign-off");
    refresh();
    return { ok: true, data: { signoff_id: id } };
  });
}

const NOT_RELEASABLE = "Only an application at internal review is released to the client. Open the Writing page again.";
const UNREADABLE = "The client package cannot be made: the research or a section's stored text cannot be read.";
const PACKAGE_CHANGED = "The text changed while the client package was made. Release it again.";
const releaseSchema = z.object({
  client_id: recordId(),
  application_id: recordId(),
  note: requiredText("Say what was checked before the release", 500).refine((n) => n.length >= 10, "Use 10 characters or more"),
});
const sameList = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// "Release to the client" (spec §16.1, §15.1), owners and admins only. The client package is built here from the current versions, budget
// and the sign-offs that count, after two checks of our own: the compliance pass again on the current text and documents, so a critical
// code finding passes only when the newest round holds it rejected under the same rule and subject (ruling T17-a; rejecting a critical
// finding is an owner's or admin's, GR113), and integrityReport (in buildExport) on every current version, review_suggestion ones too,
// with the current budget's lines (T17-b), refusing on any failure. Then the export (grant_export_create runs every release check again,
// T22-a), stored once (storeClientPackage, the vault's sealed store), and the move, which records internal_review_passed and
// client_release_approved and tells the workspace's staff. The client approves and submits it in Phase 5; we never submit for them.
export async function releaseToClient(clientId: number, applicationId: number, note: string): Promise<ActionResult<{ export_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(releaseSchema, { client_id: clientId, application_id: applicationId, note });
    await reachable(supabase, data.client_id, data.application_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: app, error: appError } = await supabase.from("grant_applications").select("*").eq("id", data.application_id).single();
    if (appError) throw dbFailure(appError, "read the grant application");
    if ((app as Record<string, unknown>).prep_track === "outside") throw fail(OUTSIDE); // Phase 5's column, read only when there (R-b)
    if (app.stage !== "internal_review") throw fail(NOT_RELEASABLE);
    const { data: proposal, error: proposalError } = await supabase.from("grant_proposals").select("id, input_id, data_origin, workspace_id")
      .eq("application_id", app.id).eq("client_id", data.client_id).maybeSingle();
    if (proposalError) throw dbFailure(proposalError, "read the proposal");
    if (!proposal) throw fail(NO_PROPOSAL);
    if (proposal.data_origin !== "live") throw fail(CODE_MESSAGES.GR102!); // before anything is built (spec §6.3)

    const [client, sections, budget, signoffs, round] = await Promise.all([
      supabase.from("clients").select("timezone").eq("id", data.client_id).single(),
      supabase.from("grant_proposal_sections").select("current_version_id").eq("proposal_id", proposal.id),
      supabase.from("grant_budgets").select("id, confirmed_at").eq("proposal_id", proposal.id).eq("current", true).maybeSingle(),
      supabase.from("grant_writer_signoffs").select("id, kind, versions_hash, budget_id, budget_confirmed_at").eq("proposal_id", proposal.id),
      supabase.from("grant_reviews").select("id").eq("proposal_id", proposal.id).order("round_no", { ascending: false }).limit(1).maybeSingle(),
    ]);
    for (const [result, what] of [[client, "read the client"], [sections, "read the sections"], [budget, "read the budget"], [signoffs, "read the sign-offs"],
      [round, "read the review round"]] as const)
      if (result.error) throw dbFailure(result.error, what);
    const versionIds = sections.data!.flatMap((s) => s.current_version_id ?? []).sort((a, b) => a - b);
    // T14-c: a sign-off counts on the current versions (private.grant_versions_hash's twin) and the current budget's current confirmation
    const hash = sha256Hex(versionIds.join(","));
    const counting = signoffs.data!.filter((s) => (SIGNOFF_KINDS as readonly string[]).includes(s.kind) && s.versions_hash === hash
      && s.budget_id === (budget.data?.id ?? null) && s.budget_confirmed_at === (budget.data?.confirmed_at ?? null)).map((s) => s.id).sort((a, b) => a - b);

    // T17-a: the compliance pass again
    const input = await inputOf(supabase, proposal.input_id);
    const critical = compliance(input, (await loadComplianceState(supabase, proposal, client.data!.timezone)).state).filter((f) => f.severity === "critical");
    if (critical.length > 0) {
      const { data: held, error: heldError } = round.data === null ? { data: [], error: null }
        : await supabase.from("grant_review_findings").select("code_rule, kind, section_id, sentence_ids, evidence_ref_keys, text")
          .eq("review_id", round.data.id).eq("origin", "code").eq("severity", "critical").eq("status", "rejected");
      if (heldError) throw dbFailure(heldError, "read the review's findings");
      const rejected = (f: (typeof critical)[number]) => held.some((o) => o.code_rule === f.rule && o.section_id === f.sectionId
        && sameList(o.sentence_ids, f.sentenceIds) && sameList(o.evidence_ref_keys, f.evidenceRefKeys)
        // as grant_review_request matches a subject: a gap, or a finding on no section and no source, by its words too
        && (o.text === f.text.trim() || (o.kind !== "missing_evidence" && (o.section_id !== null || o.evidence_ref_keys.length > 0))));
      if (!critical.every(rejected)) throw fail(CODE_MESSAGES.GR110!);
    }

    const m: Manifest = {
      purpose: "client_package", format: "zip", proposalId: proposal.id, inputId: proposal.input_id, versionIds, budgetId: budget.data?.id ?? null,
      signoffIds: counting, dataOrigin: proposal.data_origin as Manifest["dataOrigin"], createdAt: new Date().toISOString(), rendererVersion: RENDERER_VERSION,
    };
    const rows = await loadExportRows(supabase, m, client.data!.timezone);
    if (!rows) throw fail(UNREADABLE);
    const built = await buildExport(m, rows);
    if (!built.ok) {
      const titles = new Map(rows.sections.map((s) => [s.id, s.title]));
      throw fail(`${CODE_MESSAGES[built.code] ?? CODE_MESSAGES.GR111} ${[...new Set(built.failures.map((f) => failureWords(titles, f)))].join(" ")}`.trim());
    }

    const { data: exportId, error: createError } = await supabase.rpc("grant_export_create", {
      p_proposal_id: proposal.id, p_manifest: m as unknown as Json, p_content_hash: built.contentHash,
    });
    if (createError?.code === "22023" && createError.hint === "stage") throw fail(NOT_RELEASABLE);
    if (createError?.code === "22023" || (createError?.code === "GR111" && createError.hint !== null)) throw fail(PACKAGE_CHANGED);
    if (createError) throw await moveRefusal(supabase, proposal.id, createError);
    try {
      await storeClientPackage(createAdminSupabase(), exportId, built.bytes);
    } catch (error) {
      throw dbFailure({ code: (error as { code?: string }).code, message: "client package store" }, "store the client package");
    }
    const { error: moveError } = await supabase.rpc("grant_writing_stage_move", { p_application_id: app.id, p_to_stage: "client_review", p_note: data.note });
    if (moveError) throw await moveRefusal(supabase, proposal.id, moveError);
    refresh();
    return { ok: true, data: { export_id: exportId } };
  });
}
