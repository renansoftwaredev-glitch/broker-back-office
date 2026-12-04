// Task R6a-6: a person check's findings rebuilt with the service role, for one client's audit, after a change that a definer made and
// checked: a dialer test call's outcome (call_outcome_set, under the member's session) and the callback job's answer (outreach_callback_set).
// The same reads and personFindings as the audit actions' own rebuild had (that file is gone in the broker product), through scopedDb.
import { DbError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { type ObservationRow, type PersonCheck, personFindings, type TestRow } from "./people";

export async function rebuildAuditFindings(db: ScopedDb, auditId: number, zone: string, checks: PersonCheck[] = ["response", "ads"]): Promise<void> {
  const [tests, observations] = await Promise.all([
    db.select("business_audit_tests", "id, channel, placed_at, outside_hours, outcome, answer_seconds, reply_at, checked_until, evidence_id").eq("audit_id", auditId),
    db.select("business_audit_observations", "check_key, field, value, seen_at, evidence_id").eq("audit_id", auditId),
  ]);
  for (const read of [tests, observations]) if (read.error) throw new DbError("read the person checks", read.error.code);
  const rows = { tests: (tests.data ?? []) as TestRow[], observations: (observations.data ?? []) as ObservationRow[] };
  for (const check of checks) {
    const findings = personFindings(check, rows, new Date(), zone || "UTC");
    const { error } = await db.rpc("business_audit_findings_replace", { p_audit_id: auditId, p_check_key: check, p_findings: findings as unknown as Json });
    if (error) throw new DbError("save the findings", error.code);
  }
}
