import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { sendPartnerNotice } from "./mail";
import { type NoticeKind, noticeWords } from "./notices-words";

// Broker P1 Task 8 (spec 6.3): the engine tick drains the agents' outbox. Each claimed notice (a two-minute lease) goes through the
// program client's own sender; then it is marked sent, or its try is counted with the error code (5 tries, then it is left). Never throws
// for one email; logs codes only.
export const NOTICE_BATCH = 20;

export async function sendPartnerNotices(admin: SupabaseClient<Database>, limit = NOTICE_BATCH): Promise<number> {
  const { data, error } = await admin.rpc("partner_notices_claim", { p_limit: limit });
  if (error) throw Object.assign(new Error("Could not claim the partner notices"), { code: error.code });
  let sent = 0;
  for (const n of data ?? []) {
    const mail = noticeWords(n.kind as NoticeKind, (n.detail ?? {}) as Record<string, unknown>, {
      business: n.business,
      person: n.person,
      program: n.program,
      code: n.code,
      referralId: n.referral_id,
    });
    const result = await sendPartnerNotice({ clientId: n.client_id, to: n.to_email, program: n.program, mail });
    const done = await admin.rpc("partner_notice_done", { p_id: n.id, p_sent: result.sent, p_error: result.code ?? (null as never) });
    if (done.error) console.error("partner notice could not be marked", { code: done.error.code });
    if (result.sent) sent += 1;
  }
  return sent;
}
