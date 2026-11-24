// Task AIO-1 Part A (B3, B4; EN1000): the run ledger at every model door. Each door (step.ts runAiStep, runAiStructured, streamReceptionist;
// statement.ts readStatement; business-audit/answers.ts) takes a required `run` and asks it before each call to the model: ai_run_begin
// refuses AI001 while an owner or admin has turned AI off for the client (AiError AI_OFF, nothing called: fail closed; any other database
// failure throws DbError, nothing called either), else writes the row (client, door, model, started_at). After the call the row gets its
// result (status, tokens, cost, error code; ai_run_finish). No prompt or answer text is passed or kept. tests/unit/ai/funding-input.test.ts
// pins that every call of a door names its run, and that each door file asks a run for each call to the model.
// Fix round 1, item 12: each door names its job (AI_DOOR_JOBS); ai_run_begin refuses AI002 while that job is off for the client, which the
// door throws as the job's own code (jobOffCode), so its words name the job. A door with no job is refused there (22023, DbError: fail closed).
// Fix round 2 (security L2): AiRun is nominal; its brand (./run-brand.ts) is loaded only here and in step.ts, so the runs below are the only
// ones (the door pin keeps scriptRun in scripts/).
import "server-only";
import { DbError } from "@/lib/automation/errors";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { AI_DOOR_JOBS, type AiDoor, jobOffCode } from "./activity-words";
import { AI_RUN } from "./run-brand";
import { AiError, type AiRun } from "./step";

/** The client's run ledger for one door, through the client's own scopedDb. */
export function aiRun(db: ScopedDb, door: AiDoor): AiRun {
  const job = AI_DOOR_JOBS[door];
  return {
    [AI_RUN]: true,
    async begin(model) {
      const begun = await db.rpc("ai_run_begin", { p_door: door, p_job: job, p_model: model });
      if (begun.error) {
        if (begun.error.code === "AI001") throw new AiError("AI_OFF");
        if (begun.error.code === "AI002") throw new AiError(jobOffCode(job));
        throw new DbError("start the AI run", begun.error.code);
      }
      const id = begun.data as number;
      return async (end) => {
        const { error } = await db.rpc("ai_run_finish", {
          p_id: id,
          p_status: end.status,
          p_model: end.model,
          p_input: end.tokens.input,
          p_output: end.tokens.output,
          p_cost: end.costMicrocents,
          p_error: end.code as string, // the generated types call every argument non-null; null for a call that worked
        });
        // the call is made and paid: its answer is never thrown away for a lost ledger write (the row stays without a result)
        if (error) console.error("AI run result not saved", { door, code: error.code });
      };
    },
  };
}

/** The eval scripts' run (scripts/ only; the door pin holds it there): it belongs to no client, so it writes no ledger row and asks no switch.
 *  shortcut: an eval's calls show in no client's AI activity; give the scripts a ledger of their own if that is ever wanted. */
export function scriptRun(): AiRun {
  return { [AI_RUN]: true, begin: async () => async () => {} };
}
