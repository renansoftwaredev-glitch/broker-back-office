// The engine tick (spec 4.2): POST /api/engine (Task 10) and the kick call runEngine. Until its budget is used it matches queued events to
// workflows, fires due schedules, runs the connections' due polls (polls.ts, Task 20), claims due runs (a 120 s lease each, one run per
// contact) and walks each claimed run one step (step.ts). Each of those is its own short transaction: the claim never stays open across
// a step, and no step function stays open across a provider call. A round that claims, starts and polls nothing ends the tick.
// Not "server-only": the route and the integration tests import it. Service-role access is through scopedDb, one per run's or polled
// connection's client, except the cross-client claim functions (ruling 53: engine_match_round, engine_fire_schedules, engine_claim_polls,
// engine_claim, engine_due_alerts, signing_due_reminders, signing_held_due, engine_claim_client_messages, signing_bulk_claim, invoice_send_claim, results_email_claim,
// google_events_claim, staff_alerts_claim through drainStaffAlerts) and the read of the run's
// client's own row by its id
// (tests/unit/admin-client-guard.test.ts pins this list).
import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/database.types";
import { bookingLink } from "@/lib/booking/links";
import type { CalendarProvider } from "@/lib/connectors/calendar";
import { refreshPersonBusy } from "@/lib/connectors/google/busy";
import { personFailed } from "@/lib/connectors/google/person";
import type { EmailSender } from "@/lib/connectors/email";
import type { SmsSender } from "@/lib/connectors/sms";
import type { PaymentRegistry } from "@/lib/payments/provider";
import { scopedDb, type ScopedDb } from "@/lib/sync/scoped-db";
import { isStatusOnly } from "./content";
import { parseDefinition, type WorkflowDefinition } from "./definition";
import { classify, DbError } from "./errors";
import { appUrl } from "@/lib/app-url";
import { emailSenderFor } from "@/lib/connectors/email";
import { remindSigner, resendHeld, sendBulkItem } from "@/lib/signing/mail";
import { sendClientMessage } from "@/lib/connectors/client-messages";
import { sendIssuedInvoice } from "@/lib/payments/send";
import { drainAiReplies } from "@/lib/conversations/autopilot";
import { drainScheduled } from "@/lib/conversations/drain";
import { drainStaffAlerts } from "./staff-alerts";
import { runBookingPayments } from "@/lib/booking/pay";
import { type ClaimedWrite, runWriteJob } from "./google-writes";
import { outcomeCode, sendResultsEmail } from "@/lib/results/email";
import { type SafePost, safePost } from "./net";
import { POLL_BATCH, POLL_MIN_BUDGET_MS, pollSpec } from "./polls";
import { publishErrors, RUN_CHECKS } from "./publish-check";
import { type ClientFacts, connectionFailed, failRun, failureCode, runStep } from "./step";
import { FUNDING_PACK, loadFundingFooter } from "@/lib/funding/footer";
import { sendPartnerNotices } from "@/lib/partners/notices";

// R46 budget, spec 4.2: the cron tick's budget, the kick's, runs claimed per round, events matched per round (the matcher's own cap,
// Task 7: a round that reads this many may have left more behind).
export const ENGINE_BUDGET_MS = 35_000;
export const KICK_BUDGET_MS = 8_000;
export const CLAIM_BATCH = 25;
export const EVENT_BATCH = 50;
export const REMINDER_BATCH = 20; // signing reminders claimed per tick [A]
export const CLIENT_MESSAGE_BATCH = 10; // funding and credit-repair client messages claimed per tick (Task 72)
const CLIENT_MESSAGE_TRIES = 5; // [A] claims of one message that end with no outcome before it becomes the staff task
const CLIENT_MESSAGE_MS = 1_000; // the budget one client message is given [A]: a tick claims no more than its time left allows (Task 92 C18)
// Task 92 C18 (T72 review m6): the share of the budget the main loop leaves for the jobs after it (client messages, signing reminders, bulk
// sends, repeating invoices), so a loop that always finds work never starves them; a loop that ends early leaves them all the rest [A]
const AFTER_LOOP_SHARE = 0.25;
const REMINDER_MS = 1_000; // the budget one reminder is given [A]: a tick claims no more than its time left allows
export const BULK_BATCH = 20; // bulk-send items claimed per tick [A] (Task 87)
const BULK_MS = 1_000; // the budget one bulk-send item is given [A]
export const INVOICE_SEND_BATCH = 10; // repeating invoices sent per tick [A] (Task 35)
const INVOICE_SEND_TRIES = 3; // [A] claims of one invoice that end with no outcome before its owners are told to send it
export const RESULTS_EMAIL_BATCH = 10; // monthly results emails claimed per tick [A] (Task 91)
export const GOOGLE_WRITE_BATCH = 20; // bookings written to Google Calendar per tick [A] (Task R5b-4)
const GOOGLE_WRITE_MS = 1_000; // the budget one is given [A]: a tick claims no more than its time left allows
export const PERSON_POLL_BATCH = 10; // people's own Google read per tick [A] (Task R5c-3)
const PERSON_POLL_MS = 2_000; // the budget one is given [A]

// The senders. Each connector task defines the interface it first needs: EmailSender lives in src/lib/connectors/email.ts (Task 21),
// SmsSender in src/lib/connectors/sms.ts (Task 27). A sender given here (tests) replaces the client's own.
export type { SmsSender } from "@/lib/connectors/sms";
// Calendar given here (tests) replaces the client's own (Google Calendar, Task 22); a payments registry the client's default provider (Task 24)
// An Anthropic client given here (tests: a fake) replaces the one made on Trifecta's key (Task 33).
export type Providers = { email?: EmailSender; sms?: SmsSender; calendar?: CalendarProvider; payments?: PaymentRegistry; ai?: Anthropic };

export type EngineDeps = {
  admin: SupabaseClient<Database>;
  now?: () => number; // the steps' clock (waits, retries); the claim uses the database's
  random?: () => number;
  budgetMs?: number;
  providers?: Providers;
  post?: SafePost; // outbound webhooks: safePost (the SSRF guard, net.ts) unless a test passes its own
  log?: Pick<Console, "error"> & Partial<Pick<Console, "info">>; // info: an AI step's model, token counts and label (Task 33)
  // The daily "Workflow failing" alert (Task 21): the addresses of these members, read with the auth admin API in the engine route only
  // (ruling 53; never logged). Without it (the kick) no alert is sent in that tick.
  alertEmails?: (userIds: string[]) => Promise<string[]>;
};

type Version = { def: WorkflowDefinition; number: number };

const dbError = (what: string, error: { code?: string }) => new DbError(what, error.code);

async function rows<T>(request: PromiseLike<{ data: T[] | null; error: { code?: string } | null }>, what: string): Promise<T[]> {
  const { data, error } = await request;
  if (error) throw dbError(what, error);
  return data ?? [];
}

// A version that does not read strictly, or fails a run check, is null: its runs fail closed.
async function readVersion(db: ScopedDb, id: number): Promise<Version | null> {
  const { data, error } = await db.select("workflow_versions", "version, definition").eq("id", id).maybeSingle();
  if (error) throw dbError("read a workflow version", error);
  if (!data) return null;
  const parsed = parseDefinition(data.definition, "strict");
  if (!parsed.ok || publishErrors(parsed.def).some((e) => RUN_CHECKS.has(e.code))) return null;
  return { def: parsed.def, number: data.version };
}

type ReadClient = ClientFacts & { demo: boolean; deleted: boolean; agencyName: string; alertClientId: number | null; own: boolean };
async function readClient(admin: SupabaseClient<Database>, db: ScopedDb, clientId: number): Promise<ReadClient> {
  // clients has no client_id column for scopedDb to filter on: this reads the run's own client by its id, and nothing else
  const [client, location, settings, page, own] = await Promise.all([
    admin.from("clients").select("name, timezone, booking_url, review_url, pack_key, deleted_at, agencies!clients_agency_id_fkey(name, is_demo, alert_client_id)").eq("id", clientId).single(),
    db.select("locations", "phone, address").order("id").limit(1).maybeSingle(),
    db.select("messaging_settings", "*").maybeSingle(),
    db.rpc("client_booking_path", {}), // Task R5b-3: {{business.booking_link}}, the client's default booking page
    db.rpc("own_agency_client", {}), // Ruling EN970 (F2-P): one of Trifecta's own agency's clients
  ]);
  for (const [what, result] of [["the client", client], ["its location", location], ["its sending rules", settings], ["its booking link", page], ["whether it is ours", own]] as const) {
    if (result.error) throw dbError(`read ${what}`, result.error);
  }
  const row = client.data!;
  // Task F1-1 (funding spec §9): a funding client's footer, from its broker profile (the first location's phone when it has none)
  const footer = row.pack_key === FUNDING_PACK ? await loadFundingFooter(db, { name: row.name, locationPhone: location.data?.phone ?? null }) : null;
  return {
    name: row.name,
    timezone: row.timezone,
    bookingUrl: bookingLink(page.data as string | null, row.booking_url),
    reviewUrl: row.review_url,
    packKey: row.pack_key,
    location: location.data ?? null,
    settings: (settings.data as Tables<"messaging_settings"> | null) ?? null,
    footer,
    demo: row.agencies?.is_demo === true,
    deleted: row.deleted_at !== null,
    agencyName: row.agencies?.name ?? "",
    alertClientId: row.agencies?.alert_client_id ?? null, // the client whose email account sends the agency's own mail (Task 21)
    own: own.data === true,
  };
}

const once = <K, V>(cache: Map<K, Promise<V>>, key: K, load: () => Promise<V>): Promise<V> => {
  let value = cache.get(key);
  if (!value) cache.set(key, (value = load()));
  return value;
};

// `stalled`: steps that went up, so their run waits for its lease to run out (EN43: a database error that stalls on purpose, or a send
// whose outcome is not recorded yet, EN45b). Each is logged with its code; the route logs the count.
export async function runEngine(deps: EngineDeps): Promise<{ events: number; started: number; steps: number; stalled: number }> {
  const { admin, now = Date.now, random = Math.random, budgetMs = ENGINE_BUDGET_MS, providers = {}, post = safePost, log = console, alertEmails } = deps;
  const deadline = Date.now() + budgetMs; // wall time, whatever `now` says
  const loopEnd = deadline - Math.floor(budgetMs * AFTER_LOOP_SHARE); // where the main loop and its polls stop (Task 92 C18)
  const clients = new Map<number, Promise<ReadClient>>(); // read once per client per tick
  const versions = new Map<number, Promise<Version | null>>(); // parsed once per version per tick
  const totals = { events: 0, started: 0, steps: 0, stalled: 0 };

  // One claimed run, one step. A failure here is logged by code and the run's lease runs out, so the next tick takes it again.
  async function step(run: Tables<"enrollments">) {
    const db = scopedDb(admin, run.client_id);
    try {
      const client = await once(clients, run.client_id, () => readClient(admin, db, run.client_id));
      const version = run.version_id === null ? null : await once(versions, run.version_id, () => readVersion(db, run.version_id!));
      if (!version) {
        log.error("engine: a run's version does not read", { code: "INVALID_DEFINITION", runId: run.id, clientId: run.client_id });
        return await failRun({ db, run, now: now(), random }, "INVALID_DEFINITION");
      }
      await runStep({ db, run, def: version.def, now: now(), random, demo: client.demo, statusOnly: isStatusOnly(client.packKey), own: client.own, providers, post, log, client, version: version.number, deadline });
    } catch (error) {
      totals.stalled++;
      log.error("engine: a step stopped", { code: failureCode(error), runId: run.id, clientId: run.client_id });
    }
  }

  // One claimed poll (Task 20): its provider's spec runs for the connection's client, and only this lease saves the outcome. A failure
  // keeps the cursor and stores its code; a provider's auth answer (a token it stopped) marks the connection invalid, so the card says so
  // and polling stops until the owner connects again, unless it took away one permission only (carry 8b: that permission goes, the
  // connection stays). The poll stops asking at the tick's deadline (carry 3). Logged by code and ids only; one poll never fails the tick.
  async function poll(connection: Tables<"connections">) {
    const db = scopedDb(admin, connection.client_id);
    const ids = { connectionId: connection.id, clientId: connection.client_id };
    const spec = pollSpec(connection.provider); // none: a poll that was removed; the connection is not polled again
    const lock = connection.poll_locked_until!;
    let cursor = connection.poll_cursor;
    let code: string | null = null;
    let stop = false; // the spec has nothing more to poll (PollSpec `stop`): no next time
    try {
      // the client's name, read only by a poll that needs it (an inbound text's opt-out confirmation names the business, Task 70)
      const clientName = async () => (await once(clients, connection.client_id, () => readClient(admin, db, connection.client_id))).name;
      if (spec) ({ cursor, stop = false } = await spec.run({ db, connection, now: now(), providers, deadline: loopEnd, clientName }));
    } catch (error) {
      const failed = failureCode(error);
      code = /^[A-Z0-9_]{1,64}$/.test(failed) ? failed : "UNEXPECTED";
      log.error("engine: a poll failed", { code, ...ids });
      if (classify(error, "idempotent_key") === "auth") {
        const marked = await connectionFailed(db, connection.provider, code, { id: connection.id, lock });
        if (marked.error) log.error("engine: a poll could not mark its connection", { code: `DB_${marked.error.code}`, ...ids });
      }
    }
    // through the connection's client (scopedDb adds p_client_id); the generated types call every argument a string, and the cursor, the
    // code and the next time may be null
    const done = await db.rpc("engine_poll_done", {
      p_connection_id: connection.id,
      p_lock: lock,
      p_next_poll_at: (spec && !stop ? new Date(now() + spec.everyMs + Math.floor(random() * (spec.jitterMs ?? 0))).toISOString() : null) as string,
      p_cursor: cursor as string,
      p_error_code: code as string,
    });
    if (done.error) log.error("engine: a poll could not be recorded", { code: `DB_${done.error.code}`, ...ids });
    else if (done.data === false) log.error("engine: a poll's lease ran out", { code: "STALE", ...ids });
  }

  // ponytail: the after-loop jobs that find nothing to do leave the rest of the tick idle (review M-2); going back to the loop would need
  // its own share for the alerts and results emails after it
  while (Date.now() < loopEnd) {
    const { data: round, error: matchError } = await admin.rpc("engine_match_round", { p_limit: EVENT_BATCH });
    if (matchError) throw dbError("match events", matchError);
    const { started: matched, read } = round as { started: number[]; read: number };
    const fired = await rows(admin.rpc("engine_fire_schedules", { p_limit: 10 }), "fire schedules");
    // due polls, while enough of the loop's time is left for one to finish (never in the kick's short budget); a poll stops at the loop's
    // end too, so it never takes the after-loop jobs' share (Task 92-8 fix round 1, review M-2)
    const polled = loopEnd - Date.now() > POLL_MIN_BUDGET_MS ? await rows(admin.rpc("engine_claim_polls", { p_limit: POLL_BATCH }), "claim polls") : [];
    await Promise.all(polled.map(poll));
    const claimed = await rows(admin.rpc("engine_claim", { p_limit: CLAIM_BATCH }), "claim runs");
    totals.events += matched.length;
    totals.started += matched.length + fired.length;
    totals.steps += claimed.length;
    await Promise.all(claimed.map(step));
    // Runs just started may have been claimed by another tick, or be waiting on its claim lock: one more round, rather than leave them
    // to the next tick. A full batch of events that started nothing (common: EN39) may hide a lead behind it, so a round that read one
    // goes on too (speed to lead, CW-2.2). A poll may have queued events: one more round matches them.
    if (claimed.length === 0 && matched.length === 0 && fired.length === 0 && polled.length === 0 && read < EVENT_BATCH) break;
  }
  if (Date.now() < deadline) await clientMessages();
  if (Date.now() < deadline) await partnerNotices();
  if (Date.now() < deadline) await reminders();
  if (Date.now() < deadline) await heldSigningEmails();
  if (Date.now() < deadline) await bulkSends();
  if (Date.now() < deadline) await invoiceSends();
  // Task R5d-1: paid bookings' holds that ran out, and their refunds (booking/pay.ts; never throws)
  if (Date.now() < deadline) await runBookingPayments(admin, { providers, deadline, log }).catch((error: unknown) => log.error("engine: booking payments stopped", { code: failureCode(error) }));
  if (Date.now() < deadline) await drainScheduled(admin, { providers, deadline, log }); // Send later (Task R4a-2)
  if (Date.now() < deadline) await drainAiReplies(admin, { providers, deadline, log }); // Auto-pilot and auto-suggest (Task R4c-2)
  // Task R5c-3: bookings into Google before the team's alerts, so a new video booking's alert carries the Meet link Google just made
  if (Date.now() < deadline) await googleWrites();
  if (Date.now() < deadline) await drainStaffAlerts(admin, { providers, deadline, log }); // appointment alerts by email and text (Task R5c-4)
  if (Date.now() < deadline) await personPolls(); // Task R5c-3: people's own Google busy times
  if (alertEmails) await alerts(alertEmails);
  if (alertEmails && Date.now() < deadline) await busyAlerts(alertEmails);
  if (alertEmails && Date.now() < deadline) await personAlerts(alertEmails);
  if (alertEmails && Date.now() < deadline) await resultsEmails(alertEmails);
  return totals;

  // Funding and credit-repair client messages (Task 72): the due ones claimed across clients (a 120 s lease each), then each sent through
  // its client's own scoped client (connectors/client-messages.ts). A send that stops before its outcome is recorded keeps its lease and is
  // tried again (message_begin answers a request already made, so nothing goes twice); after CLIENT_MESSAGE_TRIES it becomes the staff
  // task. Only as many are claimed as the time left allows (Task 92 C18: a claim counts a try, so a row claimed and then skipped would give
  // up early). Logs are codes and ids.
  async function clientMessages() {
    const limit = Math.min(CLIENT_MESSAGE_BATCH, Math.floor((deadline - Date.now()) / CLIENT_MESSAGE_MS));
    if (limit < 1) return;
    let due: Tables<"client_messages">[];
    try {
      due = await rows(admin.rpc("engine_claim_client_messages", { p_limit: limit }), "claim the client messages");
    } catch (error) {
      return log.error("engine: client messages could not be claimed", { code: failureCode(error) });
    }
    for (const row of due) {
      if (Date.now() >= deadline) break; // the rest wait for their lease to run out
      const db = scopedDb(admin, row.client_id);
      const ids = { clientId: row.client_id, clientMessageId: row.id };
      try {
        const client = await once(clients, row.client_id, () => readClient(admin, db, row.client_id));
        await sendClientMessage({ db, providers, client }, row);
      } catch (error) {
        const code = failureCode(error);
        log.error("engine: a client message stopped", { code, ...ids });
        if (row.attempts < CLIENT_MESSAGE_TRIES) continue;
        const gave = await db.rpc("client_message_done", { p_id: row.id, p_lock: row.locked_until!, p_status: "task", p_message_id: null as never, p_reason: /^[A-Z0-9_]{1,64}$/.test(code) ? code : "UNEXPECTED" }); // review m1: reason_code's check (DB_unknown fails it)
        if (gave.error) log.error("engine: a client message could not be given to staff", { code: `DB_${gave.error.code}`, ...ids });
      }
    }
  }

  // Broker P1 Task 8 (spec 6.3): the agents' emails from their outbox; one failure never fails the tick.
  async function partnerNotices() {
    try {
      await sendPartnerNotices(admin);
    } catch (error) {
      log.error("engine: partner notices stopped", { code: failureCode(error) });
    }
  }

  // Documents & Contracts (Task 84b): the signing reminders due, claimed once each across clients (signing_due_reminders sets their time
  // first, so each due slot is used at most once, even when the email does not go), then each sent through its client's own scoped client:
  // a reminder, or the request email again when it was held. A client in the demo agency sends nothing. One reminder never fails the tick;
  // logs are codes and ids, never the address, the name or the link.
  async function reminders() {
    const limit = Math.min(REMINDER_BATCH, Math.floor((deadline - Date.now()) / REMINDER_MS));
    if (limit < 1) return;
    let due: { client_id: number; signer_id: number }[];
    try {
      due = await rows(admin.rpc("signing_due_reminders", { p_limit: limit }), "claim the signing reminders");
    } catch (error) {
      return log.error("engine: signing reminders could not be claimed", { code: failureCode(error) });
    }
    for (const row of due) {
      // past the deadline no send starts: the slot stays claimed (at most once), and the next due slot comes as usual
      if (Date.now() >= deadline) break;
      const db = scopedDb(admin, row.client_id);
      try {
        const client = await once(clients, row.client_id, () => readClient(admin, db, row.client_id));
        if (client.demo) continue;
        const mail = await remindSigner(db, row.signer_id, { id: row.client_id, name: client.name, timezone: client.timezone }, providers.email);
        if (!mail.sent) log.error("engine: a signing reminder did not go", { code: mail.code, clientId: row.client_id, signerId: row.signer_id });
      } catch (error) {
        log.error("engine: a signing reminder failed", { code: failureCode(error), clientId: row.client_id, signerId: row.signer_id });
      }
    }
  }

  // Task 92 C118 (Task 85a review M9): the signed-copy and cancelled emails the gate held, claimed once a slot across clients
  // (signing_held_due) in the time left, then each sent again through its client's own scoped client, as the reminders are.
  async function heldSigningEmails() {
    const limit = Math.min(REMINDER_BATCH, Math.floor((deadline - Date.now()) / REMINDER_MS));
    if (limit < 1) return;
    let due: { client_id: number; signer_id: number; kind: string }[];
    try {
      due = await rows(admin.rpc("signing_held_due", { p_limit: limit }), "claim the held signing emails");
    } catch (error) {
      return log.error("engine: held signing emails could not be claimed", { code: failureCode(error) });
    }
    for (const row of due) {
      if (Date.now() >= deadline) break; // the slot stays claimed; the next slot comes as usual
      const db = scopedDb(admin, row.client_id);
      const ids = { clientId: row.client_id, signerId: row.signer_id };
      try {
        const client = await once(clients, row.client_id, () => readClient(admin, db, row.client_id));
        if (client.demo) continue;
        const mail = await resendHeld(db, row.signer_id, row.kind === "signing_done" ? "signing_done" : "signing_cancelled", { id: row.client_id, name: client.name }, providers.email);
        if (!mail.sent) log.error("engine: a held signing email did not go", { code: mail.code, ...ids });
      } catch (error) {
        log.error("engine: a held signing email failed", { code: failureCode(error), ...ids });
      }
    }
  }

  // Bulk send (Task 87): the due items of every send not paused, claimed across clients with a 2-minute lease each (signing_bulk_claim),
  // then each through its client's own scoped client: signing_bulk_send makes its request (or holds it for the send's hours or the gate,
  // or skips or fails it with a reason) and the first signer gets the request email through the gate. An item past the deadline is left
  // to its lease (claimed again by a later tick). One item never fails the tick; logs are codes and ids.
  async function bulkSends() {
    const limit = Math.min(BULK_BATCH, Math.floor((deadline - Date.now()) / BULK_MS));
    if (limit < 1) return;
    let due: { client_id: number; item_id: number; locked_until: string }[];
    try {
      due = await rows(admin.rpc("signing_bulk_claim", { p_limit: limit }), "claim the bulk sends");
    } catch (error) {
      return log.error("engine: bulk sends could not be claimed", { code: failureCode(error) });
    }
    for (const [n, row] of due.entries()) {
      const db = scopedDb(admin, row.client_id);
      const ids = { clientId: row.client_id, itemId: row.item_id };
      if (Date.now() >= deadline) {
        // fix round 1 (Minor 4): the items not reached get their leases back, and the claim is not counted as a try
        for (const rest of due.slice(n)) {
          const released = await scopedDb(admin, rest.client_id).rpc("signing_bulk_release", { p_item_id: rest.item_id, p_lock: rest.locked_until });
          if (released.error) log.error("engine: a bulk-send lease was not given back", { code: `DB_${released.error.code}`, clientId: rest.client_id, itemId: rest.item_id });
        }
        break;
      }
      try {
        const client = await once(clients, row.client_id, () => readClient(admin, db, row.client_id));
        const mail = await sendBulkItem(db, row.item_id, row.locked_until, { id: row.client_id, name: client.name, timezone: client.timezone }, providers.email);
        if (mail && !mail.sent) log.error("engine: a bulk-send email did not go", { code: mail.code, ...ids });
      } catch (error) {
        log.error("engine: a bulk-send item failed", { code: failureCode(error), ...ids });
      }
    }
  }

  // Repeating invoices (Task 35): the next invoices private.recurring_invoice_sweep made, claimed across clients with a 2-minute lease each
  // (invoice_send_claim), then each sent by email through its client's own scoped client (sendIssuedInvoice: its provider's page first, then
  // the message through the send gate). Sent, or voided meanwhile (review M-5: quietly), it leaves the queue; held by a closed day, it waits until it may go; refused (no email, no
  // consent, no provider), or still unsent after INVOICE_SEND_TRIES claims, its owners and admins are told to send it themselves. One
  // invoice never fails the tick; logs are codes and ids.
  async function invoiceSends() {
    let due: { client_id: number; invoice_id: number; tries: number }[];
    try {
      due = await rows(admin.rpc("invoice_send_claim", { p_limit: INVOICE_SEND_BATCH }), "claim the invoices to send");
    } catch (error) {
      return log.error("engine: invoices to send could not be claimed", { code: failureCode(error) });
    }
    for (const row of due) {
      if (Date.now() >= deadline) break; // the rest wait for their lease to run out
      const db = scopedDb(admin, row.client_id);
      const ids = { clientId: row.client_id, invoiceId: row.invoice_id };
      const done = async (failed: boolean, retryAt?: string) => {
        const { error } = await db.rpc("invoice_send_done", { p_invoice_id: row.invoice_id, p_failed: failed, p_retry_at: (retryAt ?? null) as string });
        if (error) log.error("engine: an invoice send was not recorded", { code: `DB_${error.code}`, ...ids });
      };
      try {
        const client = await once(clients, row.client_id, () => readClient(admin, db, row.client_id));
        const facts = { name: client.name, timezone: client.timezone, booking_url: client.bookingUrl, review_url: client.reviewUrl, pack_key: client.packKey, demo: client.demo };
        const sent = await sendIssuedInvoice(db, row.invoice_id, { ...facts, location: client.location, settings: client.settings, statusOnly: isStatusOnly(client.packKey), own: client.own }, { payments: providers.payments, email: providers.email });
        if (sent.outcome === "busy") {
          // Task C166 re-review I-1: its own earlier try, stopped by the route, holds the draft's lease: this claim tried nothing, so it
          // waits until the lease ends and gives its try back; after INVOICE_SEND_TRIES stopped tries the owners are told
          if (row.tries - 1 >= INVOICE_SEND_TRIES) await done(true);
          else {
            const { error } = await db.rpc("invoice_send_wait", { p_invoice_id: row.invoice_id, p_until: sent.until! });
            if (error) log.error("engine: an invoice send's wait was not recorded", { code: `DB_${error.code}`, ...ids });
          }
          continue;
        }
        if (sent.outcome === "failed") log.error("engine: a repeating invoice was not sent", { code: sent.code, ...ids });
        await done(sent.outcome === "failed", sent.outcome === "held" ? sent.until : undefined);
      } catch (error) {
        log.error("engine: a repeating invoice send stopped", { code: failureCode(error), ...ids });
        if (row.tries >= INVOICE_SEND_TRIES) await done(true);
      }
    }
  }

  // Bookings into Google Calendar (Task R5b-4, EN392): the app's own appointments Google does not match yet, claimed across clients with a
  // 120 s lease each (google_events_claim; never a demo agency's, never without calendar.events), then each written through its client's
  // own scoped client (google-writes.ts runWriteJob: insert, patch or delete). Done under the lease with what Google holds now: synced; a rate limit,
  // a 5xx or a lost answer tried again on the retry ladder (the id is ours, so a repeat is never a second event), failed past it; a refused
  // write takes only calendar events away from the connection (carry 8b, connectionFailed), never the whole connection; anything else
  // failed with its code. A booking never waits on this. One job never fails the tick; logs are codes and ids.
  async function googleWrites() {
    const limit = Math.min(GOOGLE_WRITE_BATCH, Math.floor((deadline - Date.now()) / GOOGLE_WRITE_MS));
    if (limit < 1) return;
    let due: ClaimedWrite[];
    try {
      due = (await rows(admin.rpc("google_events_claim", { p_limit: limit }), "claim the Google Calendar writes")) as ClaimedWrite[];
    } catch (error) {
      return log.error("engine: Google Calendar writes could not be claimed", { code: failureCode(error) });
    }
    // fix round 1 (M4): one scoped client per client, so its access token (cached per ScopedDb, oauth.ts) is fetched once a tick
    const dbs = new Map<number, ScopedDb>();
    for (const job of due) {
      if (Date.now() >= deadline) break; // the rest wait for their lease to run out
      if (!dbs.has(job.client_id)) dbs.set(job.client_id, scopedDb(admin, job.client_id));
      await runWriteJob(dbs.get(job.client_id)!, job, { now, random, log }); // google-writes.ts: never throws
    }
  }

  // Task R5c-3: the busy times of people who connected their own Google (engine_person_google_claim: due every 5 minutes, a 120 s lease
  // each), read through their own token and saved for that client (refreshPersonBusy); an auth failure marks their own Google broken
  // (the page's Fix this, the daily email below), anything else waits for the next read. One never fails the tick; logs are codes and ids.
  async function personPolls() {
    const limit = Math.min(PERSON_POLL_BATCH, Math.floor((deadline - Date.now()) / PERSON_POLL_MS));
    if (limit < 1) return;
    let due: { client_id: number; user_id: string; locked_until: string; days: number }[];
    try {
      due = await rows(admin.rpc("engine_person_google_claim", { p_limit: limit }), "claim people's own Google");
    } catch (error) {
      return log.error("engine: people's own Google could not be claimed", { code: failureCode(error) });
    }
    for (const person of due) {
      if (Date.now() >= deadline) break;
      const db = scopedDb(admin, person.client_id);
      let code: string | null = null;
      try {
        await refreshPersonBusy(db, person.client_id, person.user_id, person.days, deadline);
      } catch (error) {
        code = failureCode(error);
        log.error("engine: a person's own Google was not read", { code, clientId: person.client_id });
        if (classify(error, "idempotent_key") === "auth") await personFailed(db, person.user_id, code);
      }
      const done = await db.rpc("engine_person_google_done", { p_user: person.user_id, p_lock: person.locked_until, p_code: code as string });
      if (done.error) log.error("engine: a person's own Google read could not be recorded", { code: `DB_${done.error.code}`, clientId: person.client_id });
    }
  }

  // The daily "Workflow failing" alert (Task 21, spec section 9): one email a day [A] per workflow with a problem to the agency's owners
  // and admins, through the email sender of the client the agency chose (agencies.alert_client_id). It names the workflow and the client
  // and links to the run log; no contact data. Claimed before it goes (engine_alert_sent is true for one caller a day), so two
  // overlapping ticks send it once and a failure loses that day's alert rather than repeating it (the HQ flag still shows). No sender
  // for the alert client, or no address to send to: claimed and skipped, so the row never stays due. No new alert starts once the
  // tick's budget is spent. One alert never fails the tick; logs are codes and ids.
  async function alerts(emailsOf: (userIds: string[]) => Promise<string[]>) {
    let due: { client_id: number; workflow_id: number; workflow_name: string; problems: number; alert_client_id: number }[];
    try {
      due = await rows(admin.rpc("engine_due_alerts"), "read the due alerts");
    } catch (error) {
      return log.error("engine: alerts could not be read", { code: failureCode(error) });
    }
    for (const alert of due) {
      if (Date.now() >= deadline) break; // the next tick takes the rest
      const ids = { workflowId: alert.workflow_id, clientId: alert.client_id, alertClientId: alert.alert_client_id };
      try {
        const sending = scopedDb(admin, alert.alert_client_id);
        const from = await once(clients, alert.alert_client_id, () => readClient(admin, sending, alert.alert_client_id));
        const sender = from.demo ? null : (providers.email ?? emailSenderFor(sending, from.settings));
        let addresses: string[] = [];
        if (sender) {
          const team = await sending.rpc("engine_owners_and_admins", {});
          if (team.error) throw dbError("read the owners and admins", team.error);
          addresses = await emailsOf((team.data as string[] | null) ?? []);
        }
        const db = scopedDb(admin, alert.client_id);
        const marked = await db.rpc("engine_alert_sent", { p_workflow_id: alert.workflow_id });
        if (marked.error) throw dbError("record the alert", marked.error);
        if (marked.data !== true || !sender || addresses.length === 0) continue; // another tick has it, or skipped (marked all the same)
        const client = await once(clients, alert.client_id, () => readClient(admin, db, alert.client_id));
        const link = appUrl(`/clients/${alert.client_id}/workflows/${alert.workflow_id}/runs`);
        const problems = alert.problems === 1 ? "1 problem" : `${alert.problems} problems`;
        const subject = `Workflow failing: "${alert.workflow_name}" for ${client.name}`;
        const body = `The workflow "${alert.workflow_name}" for ${client.name} has ${problems} that need a person.\n\nSee its run log: ${link}\n`;
        for (const to of addresses) await sender.send({ clientId: alert.alert_client_id, to, subject, body });
      } catch (error) {
        log.error("engine: an alert was not sent", { code: failureCode(error), ...ids });
      }
    }
  }
  // Task R5b-1: one email a day [A] to a client's owners when its Google connection stopped while its busy times kept booking times free
  // of them (engine_busy_alerts_due; Agency HQ's Health shows the same problem), through the email account of the agency's alert client,
  // as the alert above. Claimed before it goes (engine_busy_alert_sent), so two ticks send it once; no sender or no address: claimed and
  // skipped. It names the client and links to its Connections page; codes and ids in the log.
  async function busyAlerts(emailsOf: (userIds: string[]) => Promise<string[]>) {
    let due: { client_id: number; alert_client_id: number; owners: string[] }[];
    try {
      due = await rows(admin.rpc("engine_busy_alerts_due"), "read the busy time alerts");
    } catch (error) {
      return log.error("engine: busy time alerts could not be read", { code: failureCode(error) });
    }
    for (const alert of due) {
      if (Date.now() >= deadline) break; // the next tick takes the rest
      const ids = { clientId: alert.client_id, alertClientId: alert.alert_client_id };
      try {
        const sending = scopedDb(admin, alert.alert_client_id);
        const from = await once(clients, alert.alert_client_id, () => readClient(admin, sending, alert.alert_client_id));
        const sender = from.demo ? null : (providers.email ?? emailSenderFor(sending, from.settings));
        const addresses = sender ? await emailsOf(alert.owners ?? []) : [];
        const db = scopedDb(admin, alert.client_id);
        const marked = await db.rpc("engine_busy_alert_sent", {});
        if (marked.error) throw dbError("record the busy time alert", marked.error);
        if (marked.data !== true || !sender || addresses.length === 0) continue; // another tick has it, or skipped (claimed all the same)
        const client = await once(clients, alert.client_id, () => readClient(admin, db, alert.client_id));
        const link = appUrl(`/clients/${alert.client_id}/settings/connections`);
        const subject = `Google Calendar needs connecting again for ${client.name}`;
        const body =
          `Google stopped the connection for ${client.name}, so times that are busy in Google Calendar are no longer kept out of its booking ` +
          `times. Until Google is connected again, booking times come from each person's hours in the app only.\n\nConnect Google again: ${link}\n`;
        for (const to of addresses) await sender.send({ clientId: alert.alert_client_id, to, subject, body });
      } catch (error) {
        log.error("engine: a busy time alert was not sent", { code: failureCode(error), ...ids });
      }
    }
  }
  // Task R5c-3: one email a day [A] to a person whose own Google on a client stopped (engine_person_google_alerts_due), through the email
  // account of the agency's alert client, as the busy times email above; claimed before it goes. It names the client and links to the
  // person's own Settings → My calendar; codes and ids in the log.
  async function personAlerts(emailsOf: (userIds: string[]) => Promise<string[]>) {
    let due: { client_id: number; user_id: string; alert_client_id: number }[];
    try {
      due = await rows(admin.rpc("engine_person_google_alerts_due"), "read the own Google alerts");
    } catch (error) {
      return log.error("engine: own Google alerts could not be read", { code: failureCode(error) });
    }
    for (const alert of due) {
      if (Date.now() >= deadline) break; // the next tick takes the rest
      const ids = { clientId: alert.client_id, alertClientId: alert.alert_client_id };
      try {
        const sending = scopedDb(admin, alert.alert_client_id);
        const from = await once(clients, alert.alert_client_id, () => readClient(admin, sending, alert.alert_client_id));
        const sender = from.demo ? null : (providers.email ?? emailSenderFor(sending, from.settings));
        const addresses = sender ? await emailsOf([alert.user_id]) : [];
        const db = scopedDb(admin, alert.client_id);
        const marked = await db.rpc("engine_person_google_alert_sent", { p_user: alert.user_id });
        if (marked.error) throw dbError("record the own Google alert", marked.error);
        if (marked.data !== true || !sender || addresses.length === 0) continue; // another tick has it, or skipped (claimed all the same)
        const client = await once(clients, alert.client_id, () => readClient(admin, db, alert.client_id));
        const link = appUrl(`/clients/${alert.client_id}/settings/my-calendar`);
        const subject = `Your Google Calendar needs connecting again for ${client.name}`;
        const body =
          `Google stopped your own Google Calendar connection for ${client.name}, so your bookings there are not added to your calendar and ` +
          `times that are busy in it are not kept out of your booking times. Until you connect it again, your booking times come from your ` +
          `hours in the app only.\n\nConnect it again: ${link}\n`;
        for (const to of addresses) await sender.send({ clientId: alert.alert_client_id, to, subject, body });
      } catch (error) {
        log.error("engine: an own Google alert was not sent", { code: failureCode(error), ...ids });
      }
    }
  }
  // The monthly results email (Task 91, EN224): the rows private.results_email_sweep queued (one per owner, client and month) claimed across
  // clients with a 5-minute lease each (results_email_claim), then each sent through the email account of the client its agency chose for
  // its alerts (none, or a demo agency: skipped NO_SENDER, the page says so) to the owner's address from the auth admin API (never logged).
  // Sent, or skipped with why; a failure is tried again in 15 minutes and fails after 3 tries (results_email_done). A row past the deadline
  // waits for its lease to run out. One email never fails the tick; logs are codes and ids.
  async function resultsEmails(emailsOf: (userIds: string[]) => Promise<string[]>) {
    let due: { client_id: number; user_id: string; month: string; tries: number }[];
    try {
      due = await rows(admin.rpc("results_email_claim", { p_limit: RESULTS_EMAIL_BATCH }), "claim the results emails");
    } catch (error) {
      return log.error("engine: results emails could not be claimed", { code: failureCode(error) });
    }
    for (const row of due) {
      if (Date.now() >= deadline) break; // the rest wait for their lease to run out
      const db = scopedDb(admin, row.client_id);
      const ids = { clientId: row.client_id, month: row.month };
      const done = async (outcome: "sent" | "skipped" | "retry", code?: string) => {
        const { error } = await db.rpc("results_email_done", { p_user_id: row.user_id, p_month: row.month, p_outcome: outcome, ...(code && { p_code: outcomeCode(code) }) });
        if (error) log.error("engine: a results email outcome was not recorded", { code: `DB_${error.code}`, ...ids });
      };
      try {
        const client = await once(clients, row.client_id, () => readClient(admin, db, row.client_id));
        const from = client.demo || client.alertClientId === null ? null : client.alertClientId;
        const sending = from === null ? null : scopedDb(admin, from);
        const facts = sending && from !== null ? await once(clients, from, () => readClient(admin, sending, from)) : null;
        // an alert client in Deleted sends nothing (review I-4; results_email_status says so too)
        const sender = sending && facts && !facts.demo && !facts.deleted ? (providers.email ?? emailSenderFor(sending, facts.settings)) : null;
        const [to = null] = sender ? await emailsOf([row.user_id]) : [];
        const sent = await sendResultsEmail({
          db,
          sender,
          senderClientId: from,
          to,
          userId: row.user_id,
          month: row.month,
          client: { id: row.client_id, name: client.name, packKey: client.packKey, agencyName: client.agencyName, own: client.own },
        });
        await done(sent.outcome, sent.code);
      } catch (error) {
        log.error("engine: a results email was not sent", { code: failureCode(error), ...ids });
        await done("retry", failureCode(error));
      }
    }
  }
}
