// Send later's drain (Task R4a-2), run by the engine's tick after its main loop, beside the other queued sends (client messages, invoices):
// the engine tick is the every-minute job that already sends customer messages, with its budget and its senders (tests hand in their own).
// scheduled_messages_claim takes the due rows across clients once each (for update skip locked, a 2-minute lease), after cancelling those a
// STOP or Do not disturb reached first and moving texts out of the contact's quiet hours. Each row then goes through the same one-off send as
// the composer's Send (sendOneOff: the copy rules, the placeholders, the content gate, message_begin and every gate, the send,
// message_finish), as the member who scheduled it (sent_by), under the row's own request id, so a claim after a lost outcome finds the
// message already made and never sends twice. The outcome is recorded under the lease: sent, failed with its code, or scheduled again for
// the time the gate gave (a cap, a zone to set). Logs are codes and ids.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DbError } from "@/lib/automation/errors";
import { type OneOffResult, readRecipient, type Recipient, sendOneOff } from "@/lib/automation/one-off";
import type { Providers } from "@/lib/automation/run";
import type { Database, Tables } from "@/lib/database.types";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

export const SCHEDULED_BATCH = 10; // [A] scheduled messages claimed per tick
const SCHEDULED_MS = 1_000; // [A] the budget one is given: a tick claims no more than its time left allows

type Row = Tables<"scheduled_messages">;

// The service-role client is used for the claim (a cross-client call), each row's scopedDb, and readRecipient's read of the row's contact
// and its client by id (checked against the row's client below): the lines ruling 53's guard pins (tests/unit/admin-client-guard.test.ts).
export async function drainScheduled(admin: SupabaseClient<Database>, { providers, deadline, log }: { providers: Providers; deadline: number; log: Pick<Console, "error"> }): Promise<number> {
  const limit = Math.min(SCHEDULED_BATCH, Math.floor((deadline - Date.now()) / SCHEDULED_MS));
  if (limit < 1) return 0;
  const { data, error } = await admin.rpc("scheduled_messages_claim", { p_limit: limit });
  if (error) {
    log.error("engine: scheduled messages could not be claimed", { code: `DB_${error.code}` });
    return 0;
  }
  let sent = 0;
  for (const row of (data ?? []) as Row[]) {
    if (Date.now() >= deadline) break; // the rest wait for their lease to run out
    const ids = { clientId: row.client_id, scheduledId: row.id };
    try {
      if ((await sendScheduled(scopedDb(admin, row.client_id), await readRecipient(admin, row.contact_id), providers, row)) === "sent") sent++;
    } catch (failure) {
      log.error("engine: a scheduled message stopped", { code: failureCode(failure), ...ids }); // its lease runs out; the next claim tries again
    }
  }
  return sent;
}

async function sendScheduled(db: ScopedDb, to: Recipient | null, providers: Providers, row: Row): Promise<"sent" | "failed" | "scheduled"> {
  async function done(status: "sent" | "failed" | "scheduled", code: string | null, messageId: number | null = null, until: string | null = null) {
    const { error } = await db.rpc("scheduled_message_done", {
      p_id: row.id,
      p_lock: row.locked_until!,
      p_status: status,
      // the generated types call every argument required; these may be null
      p_error_code: code as string,
      p_message_id: messageId as number,
      p_until: until as string,
    });
    if (error) throw new DbError("record the scheduled message", error.code);
    return status;
  }

  if (!to || to.clientId !== row.client_id) return done("failed", "NO_CONTACT");
  let result: OneOffResult;
  try {
    result = await sendOneOff(
      db,
      to,
      {
        channel: row.channel === "email" ? "email" : "sms",
        subject: row.subject,
        body: row.body,
        requestId: row.request_id,
        userId: row.created_by, // sent_by: the member who scheduled it
        ...(row.from_number && { from: row.from_number }),
        ...(row.cc.length > 0 && { cc: row.cc }),
        ...(row.bcc.length > 0 && { bcc: row.bcc }),
        // Task R4c-2 (EN339): a suggestion sent later keeps its mark and nonce
        ...(row.ai_assist && row.ai_nonce && { aiAssist: row.ai_assist as "suggested" | "edited", aiNonce: row.ai_nonce }),
        typed: true, // EN968: the person's own words; EN970 (F2-P): a suggestion they scheduled too
      },
      { sms: providers.sms, email: providers.email },
    );
  } catch (failure) {
    // message_begin refuses a sender who no longer works on the client (EN001): nothing went, and it never will under their name
    if (failure instanceof DbError && failure.code === "EN001") return done("failed", "SCHEDULED_BY_GONE");
    throw failure;
  }
  // a send an earlier claim began and never finished may or may not have gone: its message says so, and it never goes again
  if (result.ok) return done("sent", result.status === "sending" ? "SEND_UNKNOWN" : null, result.messageId);
  if (result.until) return done("scheduled", result.code, null, result.until); // held by the gate: it goes at the time the gate gave
  // the message the send made, if it got that far (a provider's refusal), so the thread shows it with its own words instead of the row
  const made = result.messageId ?? (await messageOf(db, row.request_id));
  if (result.code === "SEND_UNKNOWN") return done("sent", "SEND_UNKNOWN", made);
  return done("failed", result.code === "SEND_FAILED" && result.key ? result.key : result.code, made); // the provider's own code when it gave one
}

async function messageOf(db: ScopedDb, requestId: string): Promise<number | null> {
  const { data, error } = await db.select("messages", "id").eq("request_id", requestId).maybeSingle();
  if (error) throw new DbError("read the scheduled message's send", error.code);
  return (data as { id: number } | null)?.id ?? null;
}
