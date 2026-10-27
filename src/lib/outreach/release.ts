// Task R6c-3 (spec "The one gate": "Leads are released daily up to the run's cap and the room under the caps; each lead keeps its
// mailbox"): the release, asked of the database (outbound_release), which puts approved leads into their run's sequence, each with its
// mailbox, up to the day's room; the gate then decides every email. It runs inside the weekday window as Trifecta's own zone reads it [A]:
// a lead in a later zone waits in the gate for its own 9:00.
import { DbError } from "@/lib/automation/errors";
import type { Database } from "@/lib/database.types";
import type { SupabaseClient } from "@supabase/supabase-js";

export const RELEASE_ZONE = "America/New_York"; // [A] Trifecta's own zone (the Florida pilot)
const LOCAL = new Intl.DateTimeFormat("en-US", { timeZone: RELEASE_ZONE, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });

/** Whether `now` is a release time: every 15 minutes from 9:00 to 16:45 on a weekday in RELEASE_ZONE. */
export function releaseDue(now: Date): boolean {
  const parts = Object.fromEntries(LOCAL.formatToParts(now).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour);
  return !["Sat", "Sun"].includes(parts.weekday ?? "") && hour >= 9 && hour < 17 && Number(parts.minute) % 15 === 0;
}

/** Releases the leads due now; answers how many went into their sequence. */
export async function releaseLeads(admin: SupabaseClient<Database>, now: Date): Promise<number> {
  const { data, error } = await admin.rpc("outbound_release", { p_at: now.toISOString() });
  if (error) throw new DbError("release the approved leads", error.code);
  return data ?? 0;
}
