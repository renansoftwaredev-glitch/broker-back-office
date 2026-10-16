"use server";

import { z } from "zod";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

// Team alerts (engine Task 82): the signed-in member marks every alert of theirs read, in one click. Row-level security limits the update
// to their own alerts of clients they reach, and the column grant to read_at.
export async function markAllAlertsRead(): Promise<ActionResult<{ count: number }>> {
  return attempt(async () => {
    const { supabase } = await begin(z.object({}), {});
    const { data, error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null).select("id");
    if (error) throw dbFailure(error, "mark the alerts read");
    return { ok: true, data: { count: data.length } };
  });
}

// System health on Agency HQ (Task 92-1 fix round 2, Ruling EN240): an owner or admin (with MFA) marks a problem that only a person closes
// done (a payment notification that could not be recorded, or a webhook failing the same way again and again). The database checks the
// role again and audits it. `done` is false when it was closed already, or is one the health check clears by itself.
export async function markHealthProblemDone(input: { id: number }): Promise<ActionResult<{ done: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { data: done, error } = await supabase.rpc("health_problem_done", { p_id: data.id });
    if (error) throw dbFailure(error, "mark the problem done");
    return { ok: true, data: { done: done === true } };
  });
}
