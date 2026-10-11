import "server-only";
import { after } from "next/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { failureCode } from "@/lib/sync/worker";
import { liveProviders } from "./providers";
import { KICK_BUDGET_MS, runEngine } from "./run";

// A short engine tick after the response, so an intake (a webhook, a form, a reply) is answered within the minute (CW-2.2). Intake routes
// call it after their commit. It races the cron tick harmlessly: one claimer at a time, and a run's lease keeps it to one executor
// (spec 4.2). It never throws into the route and never holds its answer back: a kick that cannot run is logged by code, and the cron tick
// (every 30 seconds) picks the work up.
export function kickEngine(): void {
  const failed = (error: unknown) => console.error("engine kick failed", { code: failureCode(error) });
  try {
    after(async () => {
      try {
        await runEngine({ admin: createAdminSupabase(), providers: liveProviders(), budgetMs: KICK_BUDGET_MS });
      } catch (error) {
        failed(error);
      }
    });
  } catch (error) {
    failed(error); // after() outside a request scope
  }
}
