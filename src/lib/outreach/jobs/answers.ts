// Task R6f-1 (carry C244; spec R6d "The yes flow", Screen decision 7): an answer the gate held after a person's Send goes by itself once it
// may. Every minute it lists Trifecta's own answers whose later send is due (outreach_answers_due) and sends each through scopedDb for its
// client (sendAnswerLater: the same checks as a person's Send, for the person who pressed it, then the gate as ever; anything changed puts
// it back in Needs you with the reason). One answer's failure is its own: logged with its code, left for the next run.
import { DbError } from "@/lib/automation/errors";
import { scopedDb } from "@/lib/sync/scoped-db";
import { sendAnswerLater } from "../answers";
import { codeOf, type Job } from "./index";

export const answersJob: Job = {
  due: async () => true,
  run: async (admin, now, deadline) => {
    const { data, error } = await admin.rpc("outreach_answers_due", { p_at: now.toISOString() });
    if (error) throw new DbError("list the held answers", error.code);
    const report = { sent: 0, held: 0, back: 0, failed: 0 };
    for (const row of data ?? []) {
      if (Date.now() >= deadline) break;
      try {
        const outcome = await sendAnswerLater(scopedDb(admin, row.client_id), { checkId: row.check_id, now });
        if (outcome?.status === "sent" || outcome?.status === "demo") report.sent++;
        else if (outcome?.status === "held") report.held++;
        else if (outcome) report.back++;
      } catch (failure) {
        report.failed++;
        console.error("held answer send failed", { code: codeOf(failure), clientId: row.client_id, checkId: row.check_id });
      }
    }
    return report;
  },
};
