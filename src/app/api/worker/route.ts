import { createGhlClient } from "@/lib/ghl/client";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { bearerMatches, failureCode, runWorker } from "@/lib/sync/worker";

// The sync worker's endpoint. pg_cron calls it every minute (migration worker_cron) with `Authorization: Bearer <WORKER_SECRET>`.
// It is outside the proxy's session check (src/proxy.ts), so the secret is the only thing that guards it.
// A run uses up to 45 seconds (WORKER_BUDGET_MS) plus the GHL call it is in when the budget ends.
export const maxDuration = 60;

const reply = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET;
  if (!secret) return reply("Worker not configured", 500); // nothing more: not which variable, not what the caller sent
  if (!bearerMatches(request.headers.get("authorization"), secret)) return reply("Unauthorized", 401);

  try {
    const { processed } = await runWorker({
      admin: createAdminSupabase(),
      createGhl: (token, locationId, throttle) => createGhlClient({ token, locationId, throttle }),
    });
    return Response.json({ processed });
  } catch (error) {
    console.error("sync worker failed", { code: failureCode(error) }); // the code only: a message can hold a contact
    return reply("Worker failed", 500);
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
