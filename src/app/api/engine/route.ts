import { liveProviders } from "@/lib/automation/providers";
import { runEngine } from "@/lib/automation/run";
import { sweepTranscripts } from "@/lib/calls/transcripts";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { bearerMatches, failureCode } from "@/lib/sync/worker";

// The engine tick (spec 4.2). pg_cron calls it every 30 seconds (migration engine_cron) with `Authorization: Bearer <WORKER_SECRET>`.
// It is outside the proxy's session check (src/proxy.ts), so the secret is the only thing that guards it. A tick works for
// ENGINE_BUDGET_MS (35 s), then finishes the steps in flight. Task R4b-3 fix round 1 (review I-1): then, in what is left of the minute
// (until 50 s [A]), the call transcripts sweep: transcripts whose callback never came, read by their id, and summaries an after() lost.
export const maxDuration = 60;
const SWEEP_UNTIL_MS = 50_000;

const reply = (error: string, status: number) => Response.json({ error }, { status });

// The owners' and admins' addresses for the daily "Workflow failing" alert (Task 21), read with the auth admin API here only (ruling 53,
// carry 9). Never logged: a member without one, or one that cannot be read, is left out.
async function memberEmails(userIds: string[]): Promise<string[]> {
  const admin = createAdminSupabase();
  const found = await Promise.all(userIds.map((id) => admin.auth.admin.getUserById(id)));
  return found.flatMap(({ data }) => (data.user?.email ? [data.user.email] : []));
}

export async function POST(request: Request) {
  // Trimmed as the cron job trims its Vault copy: a trailing newline in the environment variable must not lock the cron out.
  const secret = process.env.WORKER_SECRET?.trim();
  if (!secret) return reply("Engine not configured", 500); // nothing more: not which variable, not what the caller sent
  if (!bearerMatches(request.headers.get("authorization"), secret)) return reply("Unauthorized", 401);

  const began = Date.now();
  try {
    const { events, started, steps, stalled } = await runEngine({ admin: createAdminSupabase(), providers: liveProviders(), alertEmails: memberEmails });
    // EN43: steps that went up (a database error that stalls on purpose, or a lost outcome left for the next claim); each is logged
    // by run with its code, this is the tick's count
    if (stalled > 0) console.error("engine steps stalled", { count: stalled });
    // a failing sweep never fails the tick: it is logged by code and tried again on the next one
    await sweepTranscripts({ admin: createAdminSupabase(), deadline: began + SWEEP_UNTIL_MS }).catch((error: unknown) => console.error("call transcript sweep failed", { code: failureCode(error) }));
    return Response.json({ events, started, steps });
  } catch (error) {
    console.error("engine failed", { code: failureCode(error) }); // the code only: a message can hold a contact
    return reply("Engine failed", 500);
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
