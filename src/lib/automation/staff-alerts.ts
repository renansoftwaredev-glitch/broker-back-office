// Task R5c-4 (C201; EN368 amendment 3): appointment alerts to the team by email and by text, sent by the engine's tick after its main loop,
// beside the other queued sends. staff_alerts_claim takes the due jobs across clients once each (a 120 s lease each), after the staff gate:
// the person still works on the client and still ticks that kind, a demo agency sends nothing, an email needs the client's sender and an
// address that never bounced, a text the client's own approved Twilio texting, a checked cell that never texted STOP, outside the person's
// quiet hours. Each claimed job then goes through its client's own scopedDb: staff_alert_begin records the message (purpose internal, no
// contact) under the lease before anything leaves, the client's own sender sends it, and staff_message_done records the outcome (a lost
// one is unknown and never sent again). Its words are src/lib/calendars/alerts.ts's. Logs are codes and ids.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl } from "@/lib/app-url";
import { alertEmail, alertText, type JobKind } from "@/lib/calendars/alerts";
import { emailSenderFor } from "@/lib/connectors/email";
import { smsSenderFor } from "@/lib/connectors/sms";
import type { Database, Tables } from "@/lib/database.types";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { localDate } from "@/lib/time";
import { classify, DbError } from "./errors";
import type { Providers } from "./run";
import { failureCode } from "./step";

export const STAFF_ALERT_BATCH = 20; // [A] alerts claimed per tick
const STAFF_ALERT_MS = 1_000; // [A] the budget one is given: a tick claims no more than its time left allows

type Claimed = Database["public"]["Functions"]["staff_alerts_claim"]["Returns"][number];

// The service-role client is used for the cross-client claim only, then each job's own client's scopedDb (the lines ruling 53's guard pins,
// tests/unit/admin-client-guard.test.ts). One job never fails the tick: its lease runs out and the next claim tries again (5 claims at most).
export async function drainStaffAlerts(admin: SupabaseClient<Database>, { providers, deadline, log }: { providers: Providers; deadline: number; log: Pick<Console, "error"> }): Promise<number> {
  const limit = Math.min(STAFF_ALERT_BATCH, Math.floor((deadline - Date.now()) / STAFF_ALERT_MS));
  if (limit < 1) return 0;
  const { data, error } = await admin.rpc("staff_alerts_claim", { p_limit: limit });
  if (error) {
    log.error("engine: staff alerts could not be claimed", { code: `DB_${error.code}` });
    return 0;
  }
  const dbs = new Map<number, ScopedDb>();
  let sent = 0;
  for (const job of data ?? []) {
    if (Date.now() >= deadline) break; // the rest wait for their lease to run out
    if (!dbs.has(job.client_id)) dbs.set(job.client_id, scopedDb(admin, job.client_id));
    try {
      if (await sendAlert(dbs.get(job.client_id)!, job, providers)) sent++;
    } catch (failure) {
      log.error("engine: a staff alert stopped", { code: failureCode(failure), clientId: job.client_id, jobId: job.job_id });
    }
  }
  return sent;
}

// Task R5d-4 fix round 1 (m4): what the client calls a no-show, as private.appointment_alerts says it in the app: the custom status the
// appointment shows (one under No-show), else the client's name for No-show; null for the usual words. Read when the alert goes.
async function noShowName(db: ScopedDb, appointmentId: number): Promise<string | null> {
  const shown = await db.select("appointments", "custom_status_id").eq("id", appointmentId).maybeSingle();
  if (shown.error) throw new DbError("read the appointment's status", shown.error.code);
  const custom = (shown.data as { custom_status_id: number | null } | null)?.custom_status_id ?? null;
  if (custom !== null) {
    // only one under No-show: one set since (the visit marked again) is no name for this alert
    const own = await db.select("appointment_statuses", "name").eq("id", custom).eq("status", "no_show").maybeSingle();
    if (own.error) throw new DbError("read the appointment's status", own.error.code);
    if (own.data) return (own.data as { name: string }).name;
  }
  const renamed = await db.select("appointment_statuses", "name").eq("custom", false).eq("status", "no_show").maybeSingle();
  if (renamed.error) throw new DbError("read the client's status names", renamed.error.code);
  return (renamed.data as { name: string } | null)?.name ?? null;
}

// One alert: its words, its message under the lease, the send, the outcome. True when it went.
async function sendAlert(db: ScopedDb, job: Claimed, providers: Providers): Promise<boolean> {
  const day = localDate(new Date(job.starts_at), job.client_zone); // the Calendar's day is the client's
  // Task R5c-3 (D22): a video booking's Meet link, for the email (the tick writes bookings to Google before these alerts)
  const meet = job.channel === "email" ? await db.select("appointments", "meeting_url").eq("id", job.appointment_id).maybeSingle() : null;
  if (meet?.error) throw new DbError("read the booking's video call", meet.error.code);
  const noShow = job.kind === "no_show" ? await noShowName(db, job.appointment_id) : null; // Task R5d-4 fix round 1 (m4)
  const facts = {
    kind: job.kind as JobKind,
    business: job.business,
    service: job.service,
    startsAt: job.starts_at,
    zone: job.zone,
    calendar: job.calendar,
    contactName: job.contact_name,
    link: appUrl(`/clients/${job.client_id}/calendar?view=day&date=${day}&open=${job.appointment_id}`),
    settingsLink: appUrl(`/clients/${job.client_id}/settings/my-alerts`),
    meeting: (meet?.data as { meeting_url: string | null } | null)?.meeting_url ?? null,
    noShow,
  };
  // the stored copy of an email leaves out the customer (fix round EN494 M5); a text never names them
  const words = job.channel === "email" ? alertEmail(facts) : { subject: null, body: alertText(facts), stored: null };
  const read = await db.select("messaging_settings", "email_provider, sms_provider").maybeSingle();
  if (read.error) throw new DbError("read the sending settings", read.error.code);
  const settings = read.data as Pick<Tables<"messaging_settings">, "email_provider" | "sms_provider"> | null;
  const email = job.channel === "email" ? (providers.email ?? emailSenderFor(db, settings)) : null;
  const sms = job.channel === "sms" ? (providers.sms ?? smsSenderFor(db, settings)) : null;
  // the generated types call every argument a string; a text has no subject
  const begun = await db.rpc("staff_alert_begin", {
    p_job_id: job.job_id,
    p_lock: job.locked_until,
    p_subject: words.subject as string,
    p_body: words.body,
    p_stored: words.stored as string,
  });
  if (begun.error) throw new DbError("record the staff alert", begun.error.code);
  const messageId = begun.data as number | null;
  if (messageId === null) return false; // the lease ran out, or another claim began it
  let outcome: { p_outcome: "sent" | "failed" | "unknown"; p_provider_id: string | null; p_code: string | null } = { p_outcome: "failed", p_provider_id: null, p_code: "CONNECTION_MISSING" };
  try {
    const sent = email
      ? await email.send({ clientId: job.client_id, to: job.to_address, subject: words.subject!, body: words.body, idempotencyKey: `staff-alert-${job.job_id}` })
      : sms && (await sms.send({ clientId: job.client_id, to: job.to_address, body: words.body, messageId }));
    if (sent) outcome = { p_outcome: "sent", p_provider_id: sent.providerId, p_code: null };
  } catch (error) {
    // at most once: a send that may have reached the provider is unknown, never tried again
    outcome = { p_outcome: classify(error, "at_most_once") === "unknown" ? "unknown" : "failed", p_provider_id: null, p_code: failureCode(error) };
  }
  // fix round (EN494 M2): the carrier says the person's cell opted out (Twilio 21610): recorded as the client's opt-out of that number, as a
  // customer's is (one-off.ts), so the gate refuses the next ones and Settings says so
  if (sms && outcome.p_code === "TWILIO_21610") {
    const { error } = await db.rpc("sms_opt_out", { p_phone: job.to_address, p_source: "21610" });
    if (error) throw new DbError("record the opt-out", error.code);
  }
  const done = await db.rpc("staff_message_done", { p_message_id: messageId, p_outcome: outcome.p_outcome, p_provider_id: outcome.p_provider_id as string, p_code: outcome.p_code as string });
  if (done.error) throw new DbError("record the staff alert's outcome", done.error.code);
  return outcome.p_outcome === "sent";
}
