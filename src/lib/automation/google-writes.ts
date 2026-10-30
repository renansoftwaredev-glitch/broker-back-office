// Task R5b-4's Google Calendar write job: one claimed job brought to Google (writeAppointment: insert, patch or delete) and recorded under
// its lease with what Google holds now: synced; a rate limit, a 5xx, a lost answer or a Meet link Google is still making tried again on the
// retry ladder (the id is ours, so a repeat is never a second event), failed past it. A refused write takes only calendar events away from
// the client's connection (carry 8b, connectionFailed), never the whole connection; Task R5c-3: a refusal from a person's own Google marks
// theirs broken (person_google_failed). Anything else fails with its code. Moved here from run.ts (Task R5c-3) so the booking page can write
// its own booking at once (writeNow) and its booked step show the Meet link. Logs are codes and ids.
import type { SupabaseClient } from "@supabase/supabase-js";
import { type Held, writeAppointment, type WriteJob } from "@/lib/connectors/google/calendar";
import { personFailed } from "@/lib/connectors/google/person";
import { SCOPE_FAILURES } from "@/lib/connectors/google/spec";
import type { Database } from "@/lib/database.types";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { classify, ProviderError, retryDelayMs } from "./errors";
import { connectionFailed, failureCode } from "./step";

/** google_events_claim's row. */
export type ClaimedWrite = WriteJob & { locked_until: string; gen: number; tries: number };
type Deps = { now: () => number; random: () => number; log: Pick<Console, "error"> };
/** Fix round (EN497 I2): how soon a booking refused by the calendar that held it is tried again [A]; Ruling EN499: that many times at most
 *  [A], then on the retry ladder (an old calendar that keeps refusing, such as the business's own token dead while its connection reads on). */
const HOLDER_RETRY_MS = 60_000;
const HOLDER_TRIES = 3;

/** One claimed job, written and recorded. Never throws; answers the Meet link the booking has now (null: none). */
export async function runWriteJob(db: ScopedDb, job: ClaimedWrite, { now, random, log }: Deps): Promise<string | null> {
  const ids = { clientId: job.client_id, appointmentId: job.appointment_id };
  const held: Held = { eventId: job.event_id, eventUser: job.event_user, meetingUrl: null };
  let outcome: { p_outcome: "synced" } | { p_outcome: "failed" | "retry"; p_code: string; p_retry_at?: string } = { p_outcome: "synced" };
  try {
    await writeAppointment(db, job, held);
  } catch (error) {
    const code = failureCode(error);
    log.error("engine: a booking was not written to Google Calendar", { code, ...ids });
    const kind = classify(error, "idempotent_key");
    const ladder = kind === "rate_limit" || kind === "transient" ? retryDelayMs(job.tries - 1, null, now(), random) : null;
    // fix round 1 (M4): never sooner than Google's Retry-After (as a step's retry, step.ts)
    const wait = ladder === null ? null : Math.max(ladder, error instanceof ProviderError ? (error.retryAfterMs ?? 0) : 0);
    if (kind === "auth" && held.failedOn) await personFailed(db, held.failedOn, code);
    else if (kind === "auth" && Object.hasOwn(SCOPE_FAILURES, code)) {
      const marked = await connectionFailed(db, "google", code);
      if (marked.error) log.error("engine: a refused Google Calendar write could not mark its connection", { code: `DB_${marked.error.code}`, ...ids });
    }
    // fix round (EN497 I2): refused by the calendar that held the event, not the one it goes to (a booking given to someone else, the old
    // calendar's token dead): tried again soon, when the claim finds that calendar out of reach and writes to the new one. Ruling EN499: a
    // minute apart HOLDER_TRIES times [A], then on the retry ladder (failed past it)
    const oldHolder = kind === "auth" && held.failedOn !== undefined && held.failedOn !== job.writer;
    const retryIn = oldHolder ? (job.tries <= HOLDER_TRIES ? HOLDER_RETRY_MS : retryDelayMs(job.tries - 1, null, now(), random)) : wait;
    outcome = retryIn === null ? { p_outcome: "failed", p_code: code } : { p_outcome: "retry", p_code: code, p_retry_at: new Date(now() + retryIn).toISOString() };
  }
  // the generated types call every argument a string; the event id, its calendar and the link may be null
  const done = await db.rpc("google_event_done", {
    p_appointment_id: job.appointment_id, p_lock: job.locked_until, p_gen: job.gen, p_event_id: held.eventId as string, ...outcome,
    p_event_user: held.eventUser as string, p_meeting_url: held.meetingUrl as string,
  });
  if (done.error) log.error("engine: a Google Calendar write could not be recorded", { code: `DB_${done.error.code}`, ...ids });
  else if (done.data === false) log.error("engine: a Google Calendar write's lease ran out", { code: "STALE", ...ids });
  return held.meetingUrl ?? job.meeting_url;
}

/** How long the booking page waits for its booking's Google event and Meet link before it answers without them [A]. */
export const WRITE_NOW_MS = 4_000;

/**
 * The booking page's own booking written to Google at once, so its booked step can show the Meet link: that one job claimed (the claim's
 * service-role call, for this appointment alone, checked to be this client's), then the same job as the tick's. Google slower than
 * WRITE_NOW_MS: the answer goes without the link, and the rest of the write is handed to `handOn` (the page's after(), fix round EN497 M3)
 * so a host that freezes after the answer still finishes it. Never throws.
 */
export async function writeNow(admin: SupabaseClient<Database>, clientId: number, appointmentId: number, handOn: (rest: Promise<unknown>) => void): Promise<string | null> {
  const work = (async () => {
    const { data, error } = await admin.rpc("google_events_claim", { p_limit: 1, p_appointment: appointmentId });
    if (error) throw new Error(`DB_${error.code}`);
    const job = (data ?? [])[0] as ClaimedWrite | undefined;
    if (!job || job.client_id !== clientId) return null;
    return runWriteJob(scopedDb(admin, clientId), job, { now: Date.now, random: Math.random, log: console });
  })().catch((error: unknown) => {
    console.error("booking page: not written to Google at once", { code: error instanceof Error ? error.message : "UNEXPECTED", clientId });
    return null;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let late = false;
  const slow = new Promise<null>((resolve) => (timer = setTimeout(() => ((late = true), resolve(null)), WRITE_NOW_MS)));
  const link = await Promise.race([work, slow]);
  clearTimeout(timer);
  if (late) handOn(work);
  return link;
}
