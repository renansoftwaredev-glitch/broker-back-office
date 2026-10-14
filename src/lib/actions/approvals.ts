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
  approve: z.boolean("Choose approve or reject"),
  // the drafts a person changed, by name; a textarea sends CRLF line breaks, stored as LF
  edits: z.record(
    z.string().regex(/^[A-Za-z0-9_]{1,60}$/),
    z
      .string()
      .transform((text) => text.replace(/\r\n?/g, "\n"))
      .pipe(z.string().trim().min(1, "Write the message, or reject it").max(MAX, `Use ${MAX.toLocaleString("en-US")} characters or fewer`)),
  ),
});

export async function decideApproval(input: { enrollment_id: number; node_id: string; approve: boolean; edits: Record<string, string> }): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(schema, input);
    const { error } = await supabase.rpc("enrollment_approve", {
      p_enrollment_id: data.enrollment_id,
      p_node_id: data.node_id,
      p_approve: data.approve,
      p_edits: data.approve ? data.edits : {},
    });
    if (error) throw dbFailure(error, "save the decision");
    return { ok: true, data: true }; // a truthy result: useSubmit reads null as a failure
  });
}
