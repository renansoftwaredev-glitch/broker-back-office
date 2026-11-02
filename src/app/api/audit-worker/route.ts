import { auditServices, siteReader } from "@/lib/business-audit/services";
import { removeListedEvidence, retentionHour, runAuditWorker } from "@/lib/business-audit/server";
import { ProviderError } from "@/lib/automation/errors";
import { refreshKnowledge } from "@/lib/receptionist/knowledge-refresh";
import { KNOWLEDGE_MAX_CRAWL_DELAY_MS } from "@/lib/receptionist/knowledge-words";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { bearerMatches, failureCode } from "@/lib/sync/worker";

// The audit worker (Audit Task 7; spec §4.2). pg_cron calls it every minute (migration business_audit_worker) with
// `Authorization: Bearer <WORKER_SECRET>`. It is outside the proxy's session check (src/proxy.ts leaves every api/ path out), so the secret
// is the only thing that guards it. A run works AUDIT_BUDGET_MS (90 s): Google's speed test alone can take a minute (refresh §T7). In the
// 03:00 UTC hour a run then removes the evidence files the database listed, for up to 10 s more (Audit Task 15, the daily pass).
// Task RXc-1: then, while at least KNOWLEDGE_MIN_MS is left before KNOWLEDGE_END_MS, the receptionist's pages due a new read (with the same
// reader); a request whose turn comes after the end is not made.
export const maxDuration = 120;
const REMOVE_BUDGET_MS = 10_000;
const KNOWLEDGE_END_MS = 105_000; // [A] the last request may take its 10 s inside the 120
const KNOWLEDGE_MIN_MS = 15_000; // [A] room for a robots.txt and a page

const reply = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(request: Request) {
  // Trimmed as the cron job trims its Vault copy: a trailing newline in the environment variable must not lock the cron out.
  const secret = process.env.WORKER_SECRET?.trim();
  if (!secret) return reply("Audit worker not configured", 500); // nothing more: not which variable, not what the caller sent
  if (!bearerMatches(request.headers.get("authorization"), secret)) return reply("Unauthorized", 401);
  const started = Date.now();
  try {
    const result = await runAuditWorker({ admin: createAdminSupabase(), services: auditServices() });
    if (retentionHour(Date.now())) {
      // a failed listing is logged and left for the next run: it never fails the checks this run did
      await removeListedEvidence({ admin: createAdminSupabase(), deadline: Date.now() + REMOVE_BUDGET_MS })
        .catch((error: unknown) => console.error("audit evidence removal failed", { code: failureCode(error) }));
    }
    const notAfter = started + KNOWLEDGE_END_MS;
    if (notAfter - Date.now() >= KNOWLEDGE_MIN_MS) {
      try {
        await refreshKnowledge({ admin: createAdminSupabase(), reader: siteReader({ maxCrawlDelayMs: KNOWLEDGE_MAX_CRAWL_DELAY_MS }), notAfter });
      } catch (error) {
        // a failed refresh is logged and left for the next run: it never fails the audit checks this run did
        console.error("knowledge refresh failed", { code: failureCode(error) });
      }
    }
    return Response.json(result);
  } catch (error) {
    console.error("audit worker failed", { code: error instanceof ProviderError ? error.code : failureCode(error) }); // the code only
    return reply("Audit worker failed", 500);
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
}
