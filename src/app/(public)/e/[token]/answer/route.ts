import { NextResponse } from "next/server";
import { endPage } from "@/lib/signing/link";
import { answerCounted, answerLimited, openAcceptedInvoice } from "@/lib/payments/estimates";
import { isLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { smallBody } from "@/lib/vault/link";

const MAX_BODY = 8192; // [A]: a reason of 500 characters in any script, form-encoded (review M-1: 4 KB refused accents, CJK and emoji)
const MAX_REASON = 500;
const CONTROL = /(?![\t\n\r])\p{Cc}/u; // a reason keeps its line breaks
const INVISIBLE = /(?!\u200d)\p{Cf}/gu; // review M-6: direction overrides and other invisible marks go; the joiner inside an emoji stays

// The customer's Accept or Decline on the estimate page /e/<token> (engine Task 36). Only a POST decides, so a link scanner or preview that
// opens the page changes nothing. The token is the only check: estimate_decide (service role) finds the estimate by the token's hash,
// locks it and answers it once; a repeat, a race or a late answer changes nothing. An acceptance then makes its invoice at the provider and
// opens it; if that fails, or the deal already has a payment request (review I-1), the invoice stays a draft and the owners and admins are
// told why. The answer is a
// 303 back to the page, which says what happened (the address holds only the token). Answers are limited per link (a made-up token is
// never counted); the log keeps codes only.
export async function POST(request: Request, { params }: RouteContext<"/e/[token]/answer">) {
  const { token } = await params;
  if (!isLinkToken(token)) return reply("Link not active", "This estimate link does not open an estimate. Ask the business that sent it for a new link.", 404);
  if (answerLimited(token)) return reply("Too many tries", "Wait a minute, then go back to the estimate and try again.", 429, { "Retry-After": "60" });
  if (!smallBody(request, MAX_BODY)) return reply("Shorten the reason", `Go back to the estimate and use ${MAX_REASON} characters or fewer.`, 400);
  const form = await request.formData().catch(() => null);
  const choice = form?.get("choice");
  const reason = String(form?.get("reason") ?? "").replace(INVISIBLE, "").trim();
  if (choice !== "accept" && choice !== "decline") return reply("Choose an answer", "Go back to the estimate and choose Accept or Decline.", 400);
  if ([...reason].length > MAX_REASON || CONTROL.test(reason)) return reply("Shorten the reason", `Go back to the estimate and use ${MAX_REASON} characters or fewer.`, 400);

  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("estimate_decide", { p_token: token, p_choice: choice, p_reason: reason || (null as unknown as string) });
  if (error) {
    console.error("estimate link: the answer was not recorded", { code: error.code });
    return reply("Please try again", "Your answer was not recorded. Go back to the estimate and try again in a minute.", 500);
  }
  const answer = data as { outcome?: string; client_id?: number; invoice_id?: number; review?: boolean } | null;
  if (answer?.outcome !== "not_found") answerCounted(token); // only a token that opens an estimate is counted (fix round 1, m1)
  if (answer?.outcome === "accepted" && answer.client_id && answer.invoice_id) {
    // review I-1: the deal already has a payment request, so the invoice stays a draft for the owners and admins to check
    if (answer.review) await tell(admin, answer.client_id, answer.invoice_id, "review");
    else await finish(admin, answer.client_id, answer.invoice_id);
  }
  return NextResponse.redirect(new URL(`/e/${token}`, request.url), 303);
}

// The accepted estimate's invoice, made at the provider and opened; a failure tells the owners and admins (no amount, EN10).
async function finish(admin: ReturnType<typeof createAdminSupabase>, clientId: number, invoiceId: number) {
  const db = scopedDb(admin, clientId);
  try {
    const { data: client, error } = await admin.from("clients").select("pack_key").eq("id", clientId).maybeSingle();
    if (error) throw Object.assign(new Error("CLIENT_READ"), { code: error.code });
    await openAcceptedInvoice(db, invoiceId, client?.pack_key ?? null);
  } catch (failure) {
    console.error("estimate link: the invoice was not opened", { code: (failure as { code?: unknown })?.code ?? (failure instanceof Error ? failure.message : "UNEXPECTED"), clientId });
    await tell(admin, clientId, invoiceId, "failed");
  }
}

// The owners and admins told the accepted estimate's invoice is a draft, and why (no amount, EN10). A failure here is logged only.
async function tell(admin: ReturnType<typeof createAdminSupabase>, clientId: number, invoiceId: number, why: "review" | "failed") {
  const db = scopedDb(admin, clientId);
  try {
    const { data: invoice } = await db.select("invoices", "number, contact_id, estimate_id").eq("id", invoiceId).maybeSingle();
    const row = invoice as { number: string | null; contact_id: number | null; estimate_id: number | null } | null;
    const { data: estimate } = row?.estimate_id ? await db.select("invoices", "number").eq("id", row.estimate_id).maybeSingle() : { data: null };
    const from = `Invoice ${row?.number ?? ""} from accepted estimate ${(estimate as { number: string | null } | null)?.number ?? ""}`;
    const text = why === "review" ? `${from} is a draft: this deal already has a payment request. Check it before sending.` : `${from} is a draft. Open it to send it.`;
    const { data: users } = await db.rpc("engine_owners_and_admins", {});
    const link = row?.contact_id ? `/clients/${clientId}/contacts/${row.contact_id}` : `/clients/${clientId}/invoices`;
    for (const user of (users as string[] | null) ?? []) {
      await db.rpc("notification_add", { p_user_id: user, p_text: text, p_link: link, p_engine_key: `estimate-invoice:${invoiceId}:${user}` });
    }
  } catch {
    console.error("estimate link: the owners were not told", { clientId });
  }
}

// A short page of its own (endPage: escaped, noindex, no-store) with the status that says what it is.
function reply(heading: string, words: string, status: number, headers: Record<string, string> = {}): Response {
  const page = endPage(heading, words);
  return new Response(page.body, { status, headers: { ...Object.fromEntries(page.headers), ...headers } });
}
