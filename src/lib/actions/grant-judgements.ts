"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireModule } from "@/lib/plans/entitlements";
import { attempt, begin, dbFailure, fail, invalid, recordId, requireClientAdmin, requiredText } from "./common";
import type { ActionResult } from "./result";

// Grant intelligence Task 23b (spec §7.1, §8; ruling T23-e): staff judgements of `other` rules, from the application page. Anyone who
// reaches the application's workspace records one (grant_judgement_add checks it again: R1); only owners and admins confirm or reject
// one, checked here in code first, then by grant_fact_confirm and grant_fact_reject (GR004). Confirming or rejecting it re-checks the
// workspace's open applications through the fact triggers (never a closed grant's, T23-c); the notice of a changed decision comes from that
// re-check. Each refusal is said in the house words.

const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
const RULE_NOT_FOUND = "This rule is no longer on the grant. Open the application again: a rebuilt rule needs a new judgement.";
const ARCHIVED = "This grant workspace is archived. An owner or admin can restore it.";
const JUDGEMENT_NOT_FOUND = "This judgement was not found. Open the application again.";
const CHANGED = "This judgement was decided meanwhile, or the workspace was archived. Open the application again to see it.";
const NOTE_NEEDED = "Say what the judgement rests on: the fact or document it cites";
// fix round 1 (M-2): the database's refusal on an application that ended or a grant that closed, by its text
const ENDED_REFUSED = "This application has ended or its grant is closed, so its judgements no longer change.";
const ENDED = "This application has ended or its grant has closed, so its judgements can no longer change.";

const recordSchema = z.object({
  application_id: recordId(),
  requirement_id: recordId(),
  outcome: z.enum(["met", "not_met"], { error: "Choose whether the requirement is met" }),
  note: requiredText(NOTE_NEEDED, 1000),
});

// Records a judgement of the application's `other` rule, unconfirmed; the agency's owners and admins are told to confirm it.
export async function recordJudgement(input: z.input<typeof recordSchema>): Promise<ActionResult<{ fact_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(recordSchema, input);
    const { data: app, error: readError } = await supabase.from("grant_applications").select("client_id").eq("id", data.application_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the grant application");
    if (!app) throw fail(APPLICATION_NOT_FOUND);
    await requireModule(app.client_id, "grant_desk");
    const { data: id, error } = await supabase.rpc("grant_judgement_add", {
      p_application_id: data.application_id,
      p_requirement_id: data.requirement_id,
      p_outcome: data.outcome,
      p_note: data.note,
    });
    if (error?.code === "42501") throw fail(error.message === "requirement not found" ? RULE_NOT_FOUND : APPLICATION_NOT_FOUND);
    if (error?.code === "22023" && error.message === "Say what the judgement rests on.") throw invalid({ note: NOTE_NEEDED });
    if (error?.code === "22023" && error.message === ENDED_REFUSED) throw fail(ENDED);
    if (error?.code === "22023") throw fail(ARCHIVED);
    if (error) throw dbFailure(error, "record the judgement"); // GR006 reads "This grant is closed."
    refresh();
    return { ok: true, data: { fact_id: id } };
  });
}

const decideSchema = z.object({
  fact_id: recordId(),
  approve: z.boolean(),
  note: requiredText("Say what you checked it against, or why it is wrong", 500),
});

// An owner or admin confirms a judgement with what they checked it against, or rejects it with why (its author is told).
export async function decideJudgement(input: z.input<typeof decideSchema>): Promise<ActionResult<{ fact_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(decideSchema, input);
    const { data: fact, error: readError } = await supabase.from("grant_facts").select("client_id, field_key, value").eq("id", data.fact_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the judgement");
    if (!fact || fact.field_key !== null || fact.value === null) throw fail(JUDGEMENT_NOT_FOUND); // only a judgement is decided here
    await requireModule(fact.client_id, "grant_desk");
    await requireClientAdmin(supabase, userId, fact.client_id);
    const { error } = await supabase.rpc(data.approve ? "grant_fact_confirm" : "grant_fact_reject", { p_fact_id: data.fact_id, p_note: data.note });
    if (error?.code === "22023") throw fail(error.message === ENDED_REFUSED ? ENDED : CHANGED);
    if (error?.code === "42501") throw fail(JUDGEMENT_NOT_FOUND);
    if (error) throw dbFailure(error, data.approve ? "confirm the judgement" : "reject the judgement");
    refresh();
    return { ok: true, data: { fact_id: data.fact_id } };
  });
}
