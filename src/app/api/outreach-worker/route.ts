import { runJobs } from "@/lib/outreach/jobs";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { bearerMatches, failureCode } from "@/lib/sync/worker";

// The outreach worker (Task R6a-2; EN428 C13). pg_cron calls it every minute (migration outbound_imports) with
// `Authorization: Bearer <WORKER_SECRET>`. It is outside the proxy's session check (src/proxy.ts leaves every api/ path out), so the secret
// is the only thing that guards it. A run is a dispatcher over the job registry (src/lib/outreach/jobs): each due job in turn, for
// BUDGET_MS in all; one job's failure is its own. Runner A (EN430): the Overture import runs here, so the function may take 300 s
// (R6a-0 measured one area at 7 to 28 s; a licence file's batches, TDLR's 1-second pages). DuckDB loads only inside the import.
export const maxDuration = 300;
const BUDGET_MS = 240_000; // then the batch or page in flight, inside maxDuration

const reply = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  // Trimmed as the cron job trims its Vault copy: a trailing newline in the environment variable must not lock the cron out.
  const secret = process.env.WORKER_SECRET?.trim();
  if (!secret) return reply("Outreach worker not configured", 500); // nothing more: not which variable, not what the caller sent
  if (!bearerMatches(request.headers.get("authorization"), secret)) return reply("Unauthorized", 401);
  try {
    return Response.json(await runJobs(createAdminSupabase(), new Date(), Date.now() + BUDGET_MS));
  } catch (error) {
    console.error("outreach worker failed", { code: failureCode(error) }); // the code only
    return reply("Outreach worker failed", 500);
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
