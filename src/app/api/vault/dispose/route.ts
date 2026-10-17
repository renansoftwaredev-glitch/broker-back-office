import { createAdminSupabase } from "@/lib/supabase/admin";
import { bearerMatches, failureCode } from "@/lib/sync/worker";
import { DISPOSE_BATCH, disposeDue, RUN_BUDGET_MS, removeListed } from "@/lib/vault/dispose";

// The daily vault disposal's endpoint (Funding Task 9). pg_cron calls it at 04:23 UTC (migration vault_dispose) with
// `Authorization: Bearer <WORKER_SECRET>`, the sync worker's secret. It is outside the proxy's session check (src/proxy.ts), so the secret
// is the only thing that guards it. A run stops starting work after DISPOSE_BUDGET_MS (40 s), then removes the files the database listed
// for removal (Task 92-11: a purged client's, orphans', superseded written versions) until RUN_BUDGET_MS (50 s) from its start. A removal
// failure after a disposal that worked is logged as its own step and answered 200 with both outcomes (fix round 1, N-2).
export const maxDuration = 60;

const reply = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  // Trimmed like the cron job trims the Vault secret it sends (as the worker route does).
  const secret = process.env.WORKER_SECRET?.trim();
  if (!secret) return reply("Worker not configured", 500); // nothing more: not which variable, not what the caller sent
  if (!bearerMatches(request.headers.get("authorization"), secret)) return reply("Unauthorized", 401);

  const started = Date.now();
  let admin: ReturnType<typeof createAdminSupabase>;
  let disposed: number;
  try {
    admin = createAdminSupabase();
    ({ disposed } = await disposeDue(admin));
  } catch (error) {
    console.error("vault disposal failed", { code: failureCode(error) });
    return reply("Disposal failed", 500);
  }
  try {
    return Response.json({ disposed, removed: await removeListed(admin, DISPOSE_BATCH, started + RUN_BUDGET_MS) });
  } catch (error) {
    console.error("vault removals failed", { code: failureCode(error) });
    return Response.json({ disposed, removed: null, error: "Removal failed" });
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
