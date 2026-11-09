import { runStatementWorker } from "@/lib/funding/statement-server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { bearerMatches, failureCode } from "@/lib/sync/worker";

// The bank-statement reader's worker (Task F1-3b; funding spec §16.1 step 4, §19). pg_cron calls it every minute (migration
// funding_f1_statements, job statement-worker) with `Authorization: Bearer <WORKER_SECRET>`. It is outside the proxy's session check
// (src/proxy.ts leaves every api/ path out), so the secret is the only thing that guards it, as every worker route. One run reads one file:
// the checks before the call (20 s at most) and one call of at most 240 s, inside the 300 s here (statement-server.ts WORKER_BUDGET_MS).
export const maxDuration = 300;

const reply = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const started = Date.now();
  // Trimmed as the cron job trims its Vault copy: a trailing newline in the environment variable must not lock the cron out.
  const secret = process.env.WORKER_SECRET?.trim();
  if (!secret) return reply("Statement worker not configured", 500); // nothing more: not which variable, not what the caller sent
  if (!bearerMatches(request.headers.get("authorization"), secret)) return reply("Unauthorized", 401);
  try {
    return Response.json(await runStatementWorker({ admin: createAdminSupabase(), started }));
  } catch (error) {
    // the code only: never the file, its text or a number (the read's lease ends and the claim takes it again, then fails it, C404)
    console.error("statement worker failed", { code: failureCode(error) });
    return reply("Statement worker failed", 500);
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
