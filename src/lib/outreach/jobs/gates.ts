// Task R6c-4 (the plan's job table: gates, daily; spec "Pilot gates"; Rulings EN417, EN420; EN428 C13, C22): per outreach domain of Trifecta's
// own account, gate 1 once its first 200 sends went (deliverability only) and gate 2 once its first 1,000 went and every lead behind them has
// matured (10 business days after its last step or its stop). Each gate is written pending with its counts until it is decided, then pass or
// fail once (outreach_gate_apply, through scopedDb). Fix round 1 (Ruling EN463 D3, Q5): gate 1 is judged 2 business days after its round's
// 200th send; after a failure (its causes act in outreach_gate_apply) it is judged again on the next 200 sends (round 2), and a second failure
// stops prospecting email on the domain. A failed gate 2 holds the domain's ramp at its cap until an owner chooses (Task R6e-1, C233): a new
// offer opens round 2 on the next 1,000 sends, strength 4 a round on the next 200; outreach_gates_read gives the current round, its size and
// its sends.
// Due from 7:00 to 7:14 in New York; a domain checked within the hour is skipped.
import { DbError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { cohortOf, type CohortRow, gate2 } from "../deliverability/cohort";
import { GATE1_SENDS, gate1, type Gate1Counts, gate1JudgedAt } from "../deliverability/gates";
import { HEALTH_ZONE } from "./health";
import type { Admin, Job } from "./index";

const LOCAL = new Intl.DateTimeFormat("en-US", { timeZone: HEALTH_ZONE, hour: "numeric", minute: "numeric", hourCycle: "h23" });
const CHECKED_WITHIN_MS = 60 * 60 * 1000;

/** Whether `now` is the gates' time: 7:00 to 7:14 in New York. */
export function gatesDue(now: Date): boolean {
  const parts = Object.fromEntries(LOCAL.formatToParts(now).map((p) => [p.type, p.value]));
  return Number(parts.hour) === 7 && Number(parts.minute) < 15;
}

type GateRow = {
  client_id: number; domain_id: number; zone: string; sends: number; gate1_round: number | null; gate1: Json; cohort: Json; decided: number[]; checked_at: string | null;
  gate2_round: number; gate2_size: number; gate2_sends: number;
};
type Gate1Read = { sends: number; last_at: string | null; bounces: Record<string, number>; spam_replies: number; spam_rate: number | null; major_seed_spam: number };

/** Gate 2's counts as Sending today shows them: the round's sends of its size (1,000, or 200 in the strength 4 round), the cohort, ready (matured)
 * and still waiting, positive, booked, the day. */
export type Gate2Counts = { sends: number; size: number; cohort: number; ready: number; waiting: number; positive: number; booked: number; judged_on: string | null };

export async function judgeGates(admin: Admin, now: Date): Promise<{ judged: number; decided: number; failed: number }> {
  const report = { judged: 0, decided: 0, failed: 0 };
  const { data, error } = await admin.rpc("outreach_gates_read", { p_at: now.toISOString() });
  if (error) throw new DbError("read the gates", error.code);
  for (const row of (data ?? []) as GateRow[]) {
    if (row.decided.includes(1) && row.decided.includes(2)) continue;
    if (row.checked_at !== null && now.getTime() - Date.parse(row.checked_at) < CHECKED_WITHIN_MS) continue;
    try {
      const db = scopedDb(admin, row.client_id);
      const apply = async (gate: 1 | 2, round: number, result: string, counts: object) => {
        const { error: applyError } = await db.rpc("outreach_gate_apply", {
          p_domain_id: row.domain_id, p_gate: gate, p_round: round, p_result: result, p_counts: counts as Json,
        });
        if (applyError) throw new DbError("write the gate", applyError.code);
        if (result !== "pending") report.decided++;
      };
      if (row.gate1_round !== null && !row.decided.includes(1)) {
        const g = row.gate1 as Gate1Read;
        const counts: Gate1Counts = { sends: g.sends, bounces: g.bounces, spamReplies: g.spam_replies, spamRate: g.spam_rate === null ? null : Number(g.spam_rate), majorSeedSpam: g.major_seed_spam };
        const judgedAt = gate1JudgedAt(g.last_at === null ? null : new Date(g.last_at), row.zone);
        const ready = counts.sends >= GATE1_SENDS && judgedAt !== null && judgedAt <= now;
        await apply(1, row.gate1_round, ready ? gate1(counts) : "pending", { ...g, judged_on: judgedAt === null ? null : judgedAt.toISOString() });
      }
      if (!row.decided.includes(2)) {
        const rows = row.cohort as CohortRow[];
        const { leads, judgedOn } = cohortOf(rows, row.zone, now);
        const ready = leads.filter((l) => l.matured).length;
        const counts: Gate2Counts = {
          sends: Math.min(row.gate2_sends, row.gate2_size), size: row.gate2_size, cohort: leads.length, ready, waiting: leads.length - ready,
          positive: leads.filter((l) => l.positive).length,
          booked: leads.filter((l) => l.booked).length, judged_on: judgedOn === null ? null : judgedOn.toISOString(),
        };
        await apply(2, row.gate2_round, row.gate2_sends >= row.gate2_size ? gate2(leads) : "pending", counts);
      }
      report.judged++;
    } catch (failure) {
      report.failed++;
      console.error("gate failed", { code: failureCode(failure), clientId: row.client_id, domainId: row.domain_id });
    }
  }
  return report;
}

export const gatesJob: Job = {
  due: async (now) => gatesDue(now),
  run: async (admin, now) => judgeGates(admin, now),
};
