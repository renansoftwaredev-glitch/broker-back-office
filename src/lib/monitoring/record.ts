// Writes of the error capture and the webhook outcomes (engine Task 89, EN178) and of webhook failures that a retry would repeat (Task 92
// fix round 2, EN240) with the service role, through the database functions that take nothing else (app_error_record, webhook_outcome,
// webhook_failure_record). Never throws: a capture that fails is logged by its code, so an error report can never raise another error or
// hold back an answer.
import "server-only";
import { createAdminSupabase } from "@/lib/supabase/admin";
import type { ErrorReport } from "./scrub";

// a failure's own code, never its message (as failureCode in sync/worker.ts, without that module's Node.js imports)
const failureCode = (error: unknown): string => {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : "UNEXPECTED";
};

export type WebhookProvider = "stripe" | "twilio" | "resend" | "authorize_net";
/** Every webhook route's provider, for webhook_failure_record: the four above, Calendly, and "Webhooks in" (/api/hooks/in). */
export type FailureProvider = WebhookProvider | "calendly" | "hooks_in";
/** What a money notification was about (fix round 3, R1-m4): the Health problem's words follow it. */
export type NoticeKind = "payment" | "subscription" | "dispute" | "deauthorize" | "other";

export async function recordAppError(report: ErrorReport): Promise<void> {
  try {
    const { error } = await createAdminSupabase().rpc("app_error_record", {
      p_source: report.source,
      p_kind: report.kind,
      p_route: report.route,
      p_name: report.name,
      // the generated types mark every argument as text; the function reads null as "none"
      p_code: report.code as string,
      p_digest: report.digest as string,
      p_stack: report.stack as string,
    });
    if (error) console.error("error capture failed", { code: error.code });
  } catch (error) {
    console.error("error capture failed", { code: failureCode(error) });
  }
}

export async function recordWebhookFailure(provider: FailureProvider, clientId: number | null, event: string | null, code: string, kind: NoticeKind | null): Promise<void> {
  try {
    // the generated types mark every argument as required; the function reads null as "none"
    const { error } = await createAdminSupabase().rpc("webhook_failure_record", {
      p_provider: provider,
      p_client_id: clientId as number,
      p_event: event as string,
      p_code: code,
      p_kind: kind as string,
    });
    if (error) console.error("webhook failure not recorded", { provider, code: error.code });
  } catch (error) {
    console.error("webhook failure not recorded", { provider, code: failureCode(error) });
  }
}

export async function recordWebhookOutcome(provider: WebhookProvider, account: string, refused: boolean): Promise<void> {
  try {
    const { error } = await createAdminSupabase().rpc("webhook_outcome", { p_provider: provider, p_account: account, p_refused: refused });
    if (error) console.error("webhook outcome not recorded", { provider, code: error.code });
  } catch (error) {
    console.error("webhook outcome not recorded", { provider, code: failureCode(error) });
  }
}
