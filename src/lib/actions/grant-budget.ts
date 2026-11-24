"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { Json } from "@/lib/database.types";
import {
  BASIS_KINDS, BUDGET_CATEGORIES, BUDGET_LINES_MAX, BUDGET_PERIODS_MAX, DIRECT_CATEGORIES, FUNDING_SOURCES, INDIRECT_RATE_BP_MAX, LINE_DESCRIPTION_MAX,
  LINE_JUSTIFICATION_MAX, QUANTITY_HUNDREDTHS_MAX, UNIT_COST_CENTS_MAX,
} from "@/lib/grants/writer/budget/lines";
import { BUDGET_REFUSALS } from "@/lib/grants/writer/budget/refusals";
import { inputCurrent } from "@/lib/grants/writer/contract/currency";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, recordId, requiredText, type Supabase } from "./common";
import { requireAiOn } from "./grant-ai-on";
import type { ActionResult } from "./result";

// Grant writer Phase 4 Task 14 (spec §5.3, §12): the budget's writers. Anyone who reaches the workspace may (row-level security here, and
// each grant_budget_* writer again), only while the application is at drafting. The database works out every amount and total; nothing
// here sends one. Each refusal is read by its code (SQLSTATE or GR code) and, for a form fault (22023), by its hint, which names the field
// or rule (fix round 1, review M4: BUDGET_REFUSALS); never by the message text. GR107, GR108, GR117 and GR044 read in their own words
// (CODE_MESSAGES).

const NOT_FOUND = "This budget was not found. Open the application's budget again.";
const NO_PROPOSAL = "Start the writing for this application first.";
const NOT_DRAFTING = "This budget cannot change now: the application is not at drafting, or it is prepared outside the platform.";
const LINE_CHANGED = "This line changed while you were editing. Open the budget again.";
const RESEARCH_CHANGED = "The research changed since this budget was started. Start a new budget on the new research.";

// The budget through row-level security, in the client the page names, with the grant desk on that client's plan.
async function budgetOf(supabase: Supabase, clientId: number, budgetId: number): Promise<number> {
  const { data, error } = await supabase.from("grant_budgets").select("id").eq("id", budgetId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the budget");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(clientId, "grant_desk");
  return data.id;
}

// A line's budget, likewise.
async function lineOf(supabase: Supabase, clientId: number, lineId: number): Promise<number> {
  const { data, error } = await supabase.from("grant_budget_lines").select("id").eq("id", lineId).eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the budget line");
  if (!data) throw fail(NOT_FOUND);
  await requireModule(clientId, "grant_desk");
  return data.id;
}

// The refusals every writer shares: a form fault on a line's field comes back on that field, any other in its own words; a 22023 with no
// hint is the stage or track refusal of private.grant_plan_proposal. Anything else in the house's words.
function refused(error: { code?: string; message?: string; hint?: string } | null, what: string): asserts error is null {
  if (!error) return;
  if (error.code === "42501") throw fail(NOT_FOUND);
  if (error.code === "40001") throw fail(LINE_CHANGED);
  if (error.code === "GR101") throw fail(RESEARCH_CHANGED);
  if (error.code === "22023") {
    const said = error.hint !== undefined && Object.hasOwn(BUDGET_REFUSALS, error.hint) ? BUDGET_REFUSALS[error.hint] : undefined;
    if (!said) throw fail(NOT_DRAFTING);
    throw said.field ? invalid({ [said.field]: said.words }) : fail(said.words);
  }
  throw dbFailure(error, what);
}

const newSchema = z.object({ client_id: recordId(), application_id: recordId(), periods: z.int().min(1, "A budget has 1 to 10 periods").max(BUDGET_PERIODS_MAX, "A budget has 1 to 10 periods") });

// Starts a budget of `periods` periods (usually years) on the application's research. A budget already there stays in the history.
export async function newBudget(clientId: number, applicationId: number, periods: number): Promise<ActionResult<{ budget_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(newSchema, { client_id: clientId, application_id: applicationId, periods });
    const { data: proposal, error } = await supabase.from("grant_proposals").select("id").eq("application_id", data.application_id).eq("client_id", data.client_id).maybeSingle();
    if (error) throw dbFailure(error, "read the proposal");
    if (!proposal) throw fail(NO_PROPOSAL);
    await requireModule(data.client_id, "grant_desk");
    const { data: id, error: newError } = await supabase.rpc("grant_budget_new", { p_proposal_id: proposal.id, p_periods: data.periods });
    refused(newError, "start the budget");
    refresh();
    return { ok: true, data: { budget_id: id } };
  });
}

const refKey = z.string().regex(/^[a-z]+:-?\d{1,18}$/, "Choose a source from the list");
const whole = (max: number) => z.int({ error: "Use a whole number" }).min(0, "Use 0 or more").max(max, `Use ${max} or less`).nullable();
const lineSchema = z.object({
  id: recordId().optional(), // an existing line of the budget, replaced whole
  position: z.int().min(1).max(BUDGET_LINES_MAX).optional(),
  period: z.int().min(1).max(BUDGET_PERIODS_MAX),
  category: z.enum(BUDGET_CATEGORIES),
  description: requiredText("Say what the line pays for", LINE_DESCRIPTION_MAX),
  // Task 15 fix round 1 (I2): what the quantity counts; a blank one is none (the line is replaced whole, so none clears it)
  quantityUnit: z.string().trim().max(100, BUDGET_REFUSALS.quantityUnit!.words).nullable().optional().transform((u) => u || null),
  quantityHundredths: whole(QUANTITY_HUNDREDTHS_MAX), // 2.5 trips is 250, 25% effort is 25
  unitCostCents: whole(UNIT_COST_CENTS_MAX),
  fundingSource: z.enum(FUNDING_SOURCES),
  basisKind: z.enum(BASIS_KINDS),
  basisRefKey: refKey.nullable(),
  // review M3: direct cost categories only, each once, as SQL takes them
  indirectBaseCategories: z.array(z.enum(DIRECT_CATEGORIES, { error: "Choose direct cost categories only" }))
    .refine((c) => new Set(c).size === c.length, BUDGET_REFUSALS.indirect_base!.words).nullable(),
  indirectRateBp: whole(INDIRECT_RATE_BP_MAX),
  justification: z.string().trim().max(LINE_JUSTIFICATION_MAX, `Use ${LINE_JUSTIFICATION_MAX} characters or fewer`).nullable(),
  // review M7: a line replaced whole names its updated_at as the page read it; the database refuses a stale save (40001)
  updatedAt: z.string().min(1).max(64).optional(),
}).refine((l) => l.id === undefined || l.updatedAt !== undefined, { message: BUDGET_REFUSALS.updated_at!.words, path: ["updatedAt"] });
export type BudgetLineInput = z.input<typeof lineSchema>;
const lineSaveSchema = z.object({ client_id: recordId(), budget_id: recordId(), line: lineSchema });

// Saves one line: a new one, or (line.id) a line of this budget replaced whole. The amount is worked out by the database from the quantity
// and the unit cost. A fact or quote basis must be a source of the budget's research (GR117). A confirmed budget goes back to draft.
export async function saveBudgetLine(clientId: number, budgetId: number, line: BudgetLineInput): Promise<ActionResult<{ line_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(lineSaveSchema, { client_id: clientId, budget_id: budgetId, line });
    const id = await budgetOf(supabase, data.client_id, data.budget_id);
    const { data: lineId, error } = await supabase.rpc("grant_budget_line_save", { p_budget_id: id, p: data.line as unknown as Json });
    refused(error, "save the budget line");
    refresh();
    return { ok: true, data: { line_id: lineId } };
  });
}

const lineIdSchema = z.object({ client_id: recordId(), line_id: recordId() });

// Removes a line with its links. A confirmed budget goes back to draft.
export async function removeBudgetLine(clientId: number, lineId: number): Promise<ActionResult<{ line_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(lineIdSchema, { client_id: clientId, line_id: lineId });
    const id = await lineOf(supabase, data.client_id, data.line_id);
    const { error } = await supabase.rpc("grant_budget_line_remove", { p_line_id: id });
    refused(error, "remove the budget line");
    refresh();
    return { ok: true, data: { line_id: id } };
  });
}

const linksSchema = z.object({
  client_id: recordId(),
  line_id: recordId(),
  links: z.array(z.object({ sectionId: recordId(), sentenceId: recordId() })).max(50, "Link at most 50 sentences"),
});

// Sets which sentences of the narrative describe what the line pays for ([] removes them). A confirmed budget goes back to draft.
export async function setBudgetLinks(clientId: number, lineId: number, links: { sectionId: number; sentenceId: number }[]): Promise<ActionResult<{ line_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(linksSchema, { client_id: clientId, line_id: lineId, links });
    const id = await lineOf(supabase, data.client_id, data.line_id);
    const { error } = await supabase.rpc("grant_budget_link_set", { p_line_id: id, p_links: data.links as unknown as Json });
    refused(error, "link the budget line");
    refresh();
    return { ok: true, data: { line_id: id } };
  });
}

const PROPOSING = "A structure for this budget is being proposed. It appears here when it is ready.";
const budgetIdSchema = z.object({ client_id: recordId(), budget_id: recordId() });

// Task 15 (spec §7.1, §12.1): asks the model for a proposed structure of an empty budget, one build_budget job. The page asks "This will
// use part of this month's AI allowance. Continue?" (spec §7.3) before it calls this. grant_budget_proposal_request asks the funder's AI
// rule first, so a rule that bars AI-written text (GR043) or is not recorded (GR046) is refused here, in its own words, before anything is
// queued or spent. The proposal writes no amount; the person who asked is told when its lines are ready, or why there are none.
export async function requestBudgetProposal(clientId: number, budgetId: number): Promise<ActionResult<{ budget_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(budgetIdSchema, { client_id: clientId, budget_id: budgetId });
    const id = await budgetOf(supabase, data.client_id, data.budget_id);
    await requireAiOn(data.client_id); // ruling M-g: a switch that is off is named, and nothing is queued
    const { error } = await supabase.rpc("grant_budget_proposal_request", { p_budget_id: id });
    if (error?.code === "55000") throw fail(PROPOSING);
    refused(error, "ask for a proposed budget structure");
    refresh();
    return { ok: true, data: { budget_id: id } };
  });
}

const confirmSchema = z.object({
  client_id: recordId(),
  budget_id: recordId(),
  unlinked_notes: z.array(z.object({ lineId: recordId(), note: z.string().trim().min(10, "Say how the budget justification explains it, in 10 characters or more").max(1000) }))
    .max(BUDGET_LINES_MAX),
});

// Fix wave FW-e M4 (contract §8.2): before an approval, the research of the budget's proposal is current (GR101's words); the database
// refuses research a newer input replaced again.
async function requireCurrent(supabase: Supabase, budgetId: number): Promise<void> {
  const { data: budget, error } = await supabase.from("grant_budgets").select("proposal_id").eq("id", budgetId).single();
  if (error) throw dbFailure(error, "read the budget");
  const { data: proposal, error: proposalError } = await supabase.from("grant_proposals").select("input_id").eq("id", budget.proposal_id).single();
  if (proposalError) throw dbFailure(proposalError, "read the proposal");
  const { data: input, error: inputError } = await supabase.from("grant_writer_inputs").select("id, application_id, packet, origin, superseded_at").eq("id", proposal.input_id).single();
  if (inputError) throw dbFailure(inputError, "read the research");
  if (!(await inputCurrent(supabase, input))) throw fail(CODE_MESSAGES.GR101!);
}

// Confirms the budget (spec §12.5): refused while a line has no amount or is for the client to provide (GR107), or the request is outside
// the award range the funder states (GR108). Each line no narrative sentence describes needs a note: "explained in the budget justification
// only". The workspace's staff are told. Fix wave FW-e M4: refused while the research is not current (GR101).
export async function confirmBudget(clientId: number, budgetId: number, unlinkedNotes: { lineId: number; note: string }[]): Promise<ActionResult<{ budget_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(confirmSchema, { client_id: clientId, budget_id: budgetId, unlinked_notes: unlinkedNotes });
    const id = await budgetOf(supabase, data.client_id, data.budget_id);
    await requireCurrent(supabase, id);
    const { error } = await supabase.rpc("grant_budget_confirm", { p_budget_id: id, p_unlinked_notes: data.unlinked_notes as unknown as Json });
    refused(error, "confirm the budget");
    refresh();
    return { ok: true, data: { budget_id: id } };
  });
}
