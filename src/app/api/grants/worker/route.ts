import { grantJobHandlers } from "@/lib/grants/jobs/handlers";
import { runGrantWorker } from "@/lib/grants/jobs/worker";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { bearerMatches, failureCode } from "@/lib/sync/worker";

// The grant job worker (grant intelligence Task 5, spec §11). pg_cron calls it every minute (migration grants_jobs, job grants-worker) with
// `Authorization: Bearer <WORKER_SECRET>`. It is outside the proxy's session check (src/proxy.ts leaves every api/ path out), so the secret
// is the only thing that guards it, as every worker route. One run starts jobs for 35 s (worker.ts GRANT_WORKER_BUDGET_MS); a job started
// then may run on, and a fact extraction's call takes up to 240 s (Task 7 ruling T7-a, as the statement worker's 300 s).
export const maxDuration = 300;

const reply = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const started = Date.now();
  // Trimmed as the cron job trims its Vault copy: a trailing newline in the environment variable must not lock the cron out.
  const secret = process.env.WORKER_SECRET?.trim();
  if (!secret) return reply("Grants worker not configured", 500); // nothing more: not which variable, not what the caller sent
  if (!bearerMatches(request.headers.get("authorization"), secret)) return reply("Unauthorized", 401);
  try {
    return Response.json(await runGrantWorker({ admin: createAdminSupabase(), started, handlers: grantJobHandlers }));
  } catch (error) {
    console.error("grants worker failed", { code: failureCode(error) }); // the code only, never a job's payload
    return reply("Grants worker failed", 500);
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
