"use server";

import { z } from "zod";
import { attempt, begin, dbFailure } from "./common";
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
