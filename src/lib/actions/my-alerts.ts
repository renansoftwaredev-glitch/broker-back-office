"use server";

// Settings, My appointment alerts (Task R5c-4, C201): each person's own alert settings (user_alert_settings: row-level security keeps each to
// their own row, after MFA) and the code that checks their cell. The code is made here (never by the database, so no session can read it
// back), and only after the person's own session read the client (my_alerts: membership, aal2) and their cell is the client reached through
// scopedDb: staff_cell_code_make keeps the code's hash and records the text without it, the client's own number texts it, and
// staff_message_done records the outcome. staff_cell_verify checks the code with the person's own session. Logs are codes and ids.
import { randomInt } from "node:crypto";
import { refresh } from "next/cache";
import { z } from "zod";
import { classify, ProviderError } from "@/lib/automation/errors";
import { CODE_STORED, codeText, MY_ALERTS_WORDS, textsOffWords } from "@/lib/calendars/alerts";
import { smsSenderFor } from "@/lib/connectors/sms";
import type { Tables } from "@/lib/database.types";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, fail, recordId } from "./common";
import { ActionError, type ActionResult } from "./result";

const kinds = z
  .array(z.enum(["booked", "cancelled", "moved", "confirmed", "no_show"], "Choose an alert from the list"))
  .max(5)
  .transform((list) => [...new Set(list)]);
const saveSchema = z.object({ email: kinds, sms: kinds, others: z.boolean() });

/** The person's own kinds by email and by text, and whether they hear of their calendars' bookings that are someone else's. */
export async function saveMyAlerts(input: z.input<typeof saveSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(saveSchema, input);
    const { error } = await supabase
      .from("user_alert_settings")
      .upsert({ user_id: userId, email_kinds: data.email, sms_kinds: data.sms, others: data.others }, { onConflict: "user_id" });
    if (error) throw dbFailure(error, "save your alerts");
    refresh();
    return { ok: true, data: true };
  });
}

const REFUSED: Record<string, string> = {
  NOT_A_MEMBER: MY_ALERTS_WORDS.notMember,
  NO_CELL: MY_ALERTS_WORDS.noCell,
  OPTED_OUT: MY_ALERTS_WORDS.optedOut,
  TOO_SOON: MY_ALERTS_WORDS.tooSoon,
  TOO_MANY: MY_ALERTS_WORDS.tooMany,
};

/** Texts the person a code from the client's own number, to their cell on My calls. `ending`: the cell's last 4 digits. */
export async function sendCellCode(input: { clientId: number }): Promise<ActionResult<{ ending: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ clientId: recordId() }), input);
    const [view, client] = await Promise.all([
      supabase.rpc("my_alerts", { p_client_id: data.clientId }),
      supabase.from("clients").select("name").eq("id", data.clientId).maybeSingle(),
    ]);
    if (view.error) throw dbFailure(view.error, "read your alerts");
    if (client.error || !client.data) throw dbFailure(client.error ?? {}, "read the business");
    const mine = view.data as { cell: string | null; texts_off: string | null };
    if (!mine.cell) throw fail(MY_ALERTS_WORDS.noCell);
    if (mine.texts_off) throw fail(textsOffWords(mine.texts_off)!);
    const business = client.data.name;
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const db = scopedDb(createAdminSupabase(), data.clientId);
    const made = await db.rpc("staff_cell_code_make", { p_user_id: userId, p_code: code, p_stored: CODE_STORED(business) });
    if (made.error) throw dbFailure(made.error, "make the code");
    const answer = made.data as { refused?: string; cell?: string; message_id?: number };
    if (answer.refused) throw fail(REFUSED[answer.refused] ?? textsOffWords(answer.refused)!);
    const settings = await db.select("messaging_settings", "sms_provider").maybeSingle();
    const sender = settings.error ? null : smsSenderFor(db, settings.data as Pick<Tables<"messaging_settings">, "sms_provider"> | null);
    let outcome: { p_outcome: "sent" | "failed" | "unknown"; p_provider_id: string | null; p_code: string | null } = { p_outcome: "failed", p_provider_id: null, p_code: "CONNECTION_MISSING" };
    try {
      const sent = sender && (await sender.send({ clientId: data.clientId, to: answer.cell!, body: codeText(business, code), messageId: answer.message_id! }));
      if (sent) outcome = { p_outcome: "sent", p_provider_id: sent.providerId, p_code: null };
    } catch (error) {
      // at most once: a text that may have reached the provider is unknown
      outcome = { p_outcome: classify(error, "at_most_once") === "unknown" ? "unknown" : "failed", p_provider_id: null, p_code: error instanceof ProviderError ? error.code : "UNEXPECTED" };
    }
    const done = await db.rpc("staff_message_done", { p_message_id: answer.message_id!, p_outcome: outcome.p_outcome, p_provider_id: outcome.p_provider_id as string, p_code: outcome.p_code as string });
    if (done.error) console.error("my alerts: the code's outcome was not recorded", { code: done.error.code, clientId: data.clientId });
    if (outcome.p_outcome !== "sent") {
      console.error("my alerts: the code did not go", { code: outcome.p_code, clientId: data.clientId });
      throw fail(MY_ALERTS_WORDS.codeFailed);
    }
    return { ok: true, data: { ending: answer.cell!.slice(-4) } };
  });
}

const checkSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, MY_ALERTS_WORDS.codeShape) });

/** The code from the text: the cell is checked, and alerts the person chose by text go to it. */
export async function checkCellCode(input: z.input<typeof checkSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(checkSchema, input);
    const { data: checked, error } = await supabase.rpc("staff_cell_verify", { p_code: data.code });
    if (error) throw dbFailure(error, "check the code");
    if (!checked) throw new ActionError({ ok: false, error: MY_ALERTS_WORDS.codeWrong, fieldErrors: { code: MY_ALERTS_WORDS.codeWrong } });
    refresh();
    return { ok: true, data: true };
  });
}
