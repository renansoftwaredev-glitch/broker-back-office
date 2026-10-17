import { createAdminSupabase } from "@/lib/supabase/admin";
import { bearerMatches, failureCode } from "@/lib/sync/worker";
import { disposeDue, removeListed } from "@/lib/vault/dispose";

// The daily vault disposal's endpoint (Funding Task 9). pg_cron calls it at 04:23 UTC (migration vault_dispose) with
// `Authorization: Bearer <WORKER_SECRET>`, the sync worker's secret. It is outside the proxy's session check (src/proxy.ts), so the secret
// is the only thing that guards it. A run stops starting work after DISPOSE_BUDGET_MS (40 s), then removes the files the database listed
// for removal (Task 92-11: a purged client's, superseded written versions) for up to REMOVE_BUDGET_MS (10 s).
export const maxDuration = 60;

const reply = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  // Trimmed like the cron job trims the Vault secret it sends (as the worker route does).
  const secret = process.env.WORKER_SECRET?.trim();
  if (!secret) return reply("Worker not configured", 500); // nothing more: not which variable, not what the caller sent
  if (!bearerMatches(request.headers.get("authorization"), secret)) return reply("Unauthorized", 401);

  try {
    const admin = createAdminSupabase();
    const { disposed } = await disposeDue(admin);
    return Response.json({ disposed, removed: await removeListed(admin) });
  } catch (error) {
    console.error("vault disposal failed", { code: failureCode(error) });
    return reply("Disposal failed", 500);
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
