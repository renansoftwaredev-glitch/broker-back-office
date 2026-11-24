"use server";

import { z } from "zod";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

// The approval step (engine Task 32): a person approves or rejects a message a run waits on, with their own session. enrollment_approve
// checks everything (who may decide, the drafts the step reviews, each edit's length, one decision per wait) and audits it; the engine's
// next tick (within a minute) sends the approved text or ends the run.

const MAX = 1_600;
const schema = z.object({
  enrollment_id: recordId("Choose a message"),
  node_id: z.string().regex(/^n_[a-z0-9]{6,16}$/, "Choose a message"),
  // the wait the page read (approvals_waiting's `since`): a page left open from an earlier visit of the step decides nothing (review I1)
  since: z.iso.datetime({ offset: true, error: "Reload the page and try again" }),
  approve: z.boolean("Choose approve or reject"),
  // every draft the page showed, by name, as it read on screen; a textarea sends CRLF line breaks, stored as LF
  edits: z.record(
    z.string().regex(/^[A-Za-z0-9_]{1,60}$/),
    z
      .string()
      .transform((text) => text.replace(/\r\n?/g, "\n"))
      .pipe(z.string().trim().min(1, "Write the message, or reject it").max(MAX, `Use ${MAX.toLocaleString("en-US")} characters or fewer`)),
  ),
});

export async function decideApproval(input: { enrollment_id: number; node_id: string; since: string; approve: boolean; edits: Record<string, string> }): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(schema, input);
    const { error } = await supabase.rpc("enrollment_approve", {
      p_enrollment_id: data.enrollment_id,
      p_node_id: data.node_id,
      p_since: data.since,
      p_approve: data.approve,
      p_edits: data.approve ? data.edits : {},
    });
    if (error) throw dbFailure(error, "save the decision");
    return { ok: true, data: true }; // a truthy result: useSubmit reads null as a failure
  });
}

// AIO-1 Part B (B1): the approval's two other states. "Needs changes" sends the drafts back with a note (enrollment_send_back): the next
// tick writes them again with it and the message waits for a decision again. "Escalate" hands it to the client's owners
// (enrollment_escalate), with an optional note. Both check who decides as enrollment_approve does, and are audited.
const turnSchema = z.object({
  enrollment_id: recordId("Choose a message"),
  node_id: z.string().regex(/^n_[a-z0-9]{6,16}$/, "Choose a message"),
  since: z.iso.datetime({ offset: true, error: "Reload the page and try again" }),
  note: z
    .string()
    .transform((text) => text.replace(/\r\n?/g, "\n").trim())
    .pipe(z.string().max(500, "Use 500 characters or fewer")),
});

export async function sendBackApproval(input: z.input<typeof turnSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(turnSchema.refine((v) => v.note !== "", { path: ["note"], message: "Say what should change" }), input);
    const { error } = await supabase.rpc("enrollment_send_back", { p_enrollment_id: data.enrollment_id, p_node_id: data.node_id, p_since: data.since, p_note: data.note });
    if (error) throw dbFailure(error, "send the draft back");
    return { ok: true, data: true };
  });
}

export async function escalateApproval(input: z.input<typeof turnSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(turnSchema, input);
    const { error } = await supabase.rpc("enrollment_escalate", { p_enrollment_id: data.enrollment_id, p_node_id: data.node_id, p_since: data.since, p_note: (data.note || null) as string });
    if (error) throw dbFailure(error, "escalate the message");
    return { ok: true, data: true };
  });
}
