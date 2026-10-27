// Task R6a-7 (EN428 C3; spec "What runs, every weekday" step 10): one run's call of the daily pipeline with its first-email hook, for the find
// job (jobs/find.ts) and the kick after Start or Resume (src/lib/actions/prospecting.ts), so a new run's first leads show without waiting
// for the minute. Kept out of the job registry's import cycle (jobs/index.ts imports jobs/find.ts), so an action can import it.
// Step 10: each lead that reaches Ready gets its CRM contact (outbound_lead_contact: the address, the main line, the finder's company; it
// starts no workflow), then its first email (R6b-2's draftOutreachForLead, step 1), which waits with the lead in Ready to approve. findDay
// calls the hook once per lead and logs a failure's code; the lead stays in Ready without an email, and a later call tries again (fix round
// 1, EN462, R1). An address already a contact drops the lead as in_crm (R5): no email, and the hook says so.
import "server-only";
import { DbError } from "@/lib/automation/errors";
import { draftOutreachForLead } from "@/lib/automation/outreach-draft";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { findDay, type FindDayResult } from "./pipeline";

/** Step 10: the lead's contact, then its first email; "in_crm" when its address is a contact already. A failure is thrown to findDay. */
export async function draftFirstEmail(db: ScopedDb, leadId: number): Promise<"in_crm" | void> {
  const { data, error } = await db.rpc("outbound_lead_contact", { p_lead_id: leadId });
  if (error) throw new DbError("make the lead's contact", error.code);
  if (data === null) return "in_crm";
  await draftOutreachForLead(db, leadId, 1);
}

/** One run's call of the pipeline (`db`: scopedDb for the run's client), with the first-email hook. */
export const findRun = (db: ScopedDb, runId: number, now: Date, deadline: number): Promise<FindDayResult> => findDay(db, runId, now, { deadline, draftFirstEmail });
