// The engine tick (spec 4.2): POST /api/engine (Task 10) and the kick call runEngine. Until its budget is used it matches queued events to
// workflows, fires due schedules, claims due runs (a 120 s lease each, one run per contact) and walks each claimed run one step
// (step.ts). Each of those is its own short transaction: the claim never stays open across a step, and no step function stays open across
// a provider call. A round that claims nothing and starts nothing ends the tick.
// Not "server-only": the route and the integration tests import it. Service-role access is through scopedDb, one per run's client, except
// the cross-client claim functions (ruling 53) and the read of the client's own row by its id.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/database.types";
import { scopedDb, type ScopedDb } from "@/lib/sync/scoped-db";
import { isStatusOnly } from "./content";
import { parseDefinition, type WorkflowDefinition } from "./definition";
import { DbError, ProviderError } from "./errors";
import { publishErrors } from "./publish-check";
import { type ClientFacts, failRun, failureCode, runStep } from "./step";

// R46 budget, spec 4.2: the cron tick's budget, the kick's, runs claimed per round, events matched per round (the matcher's own cap,
// Task 7: a round that reads this many may have left more behind).
export const ENGINE_BUDGET_MS = 35_000;
export const KICK_BUDGET_MS = 8_000;
export const CLAIM_BATCH = 25;
export const EVENT_BATCH = 50;

// The senders. Each connector task defines the interface it first needs; Task 21 moves EmailSender to src/lib/connectors/email.ts and
// Task 27 SmsSender to its connector, unchanged. A sender that is absent fails the step with CONNECTION_MISSING.
export type EmailSender = { send(input: { clientId: number; to: string; subject: string; body: string; headers?: Record<string, string> }): Promise<{ providerId: string }> };
export type SmsSender = { send(input: { clientId: number; to: string; body: string; messageId: number }): Promise<{ providerId: string }> };
// payments, calendar and esign join with Tasks 24, 22 and 52
export type Providers = { email?: EmailSender; sms?: SmsSender };

// An outbound POST that returns only the status. Task 12 moves it to net.ts with safePost (the SSRF guard) as the default.
export type SafePost = (url: string, body: string, headers: Record<string, string>) => Promise<{ status: number }>;

export type EngineDeps = {
  admin: SupabaseClient<Database>;
  now?: () => number; // the steps' clock (waits, retries); the claim uses the database's
  random?: () => number;
  budgetMs?: number;
  providers?: Providers;
  post?: SafePost;
  log?: Pick<Console, "error">;
};

// No webhook step exists before Task 12, so nothing may post.
const noPost: SafePost = async () => {
  throw new ProviderError("WEBHOOK_NOT_BUILT", 400, false, null);
};

// What publishing checks and running relies on, checked again on every step (an owner can publish through the RPC directly, which checks
// less; carry 8): goal and event-wait events that exist, go_to and goal targets that exist, triggers that fit the workflow's subject.
const RUN_CHECKS = new Set(["UNKNOWN_EVENT", "GOTO_TARGET", "SUBJECT_MISMATCH"]);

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

async function readClient(admin: SupabaseClient<Database>, db: ScopedDb, clientId: number): Promise<ClientFacts & { demo: boolean }> {
  // clients has no client_id column for scopedDb to filter on: this reads the run's own client by its id, and nothing else
  const [client, location, settings] = await Promise.all([
    admin.from("clients").select("name, timezone, booking_url, review_url, pack_key, agencies(is_demo)").eq("id", clientId).single(),
    db.select("locations", "phone, address").order("id").limit(1).maybeSingle(),
    db.select("messaging_settings", "*").maybeSingle(),
  ]);
  for (const [what, result] of [["the client", client], ["its location", location], ["its sending rules", settings]] as const) {
    if (result.error) throw dbError(`read ${what}`, result.error);
  }
  const row = client.data!;
  return {
    name: row.name,
    timezone: row.timezone,
    bookingUrl: row.booking_url,
    reviewUrl: row.review_url,
    packKey: row.pack_key,
    location: location.data ?? null,
    settings: (settings.data as Tables<"messaging_settings"> | null) ?? null,
    demo: row.agencies?.is_demo === true,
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
  const { admin, now = Date.now, random = Math.random, budgetMs = ENGINE_BUDGET_MS, providers = {}, post = noPost, log = console } = deps;
  const deadline = Date.now() + budgetMs; // wall time, whatever `now` says
  const clients = new Map<number, Promise<ClientFacts & { demo: boolean }>>(); // read once per client per tick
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
      await runStep({ db, run, def: version.def, now: now(), random, demo: client.demo, statusOnly: isStatusOnly(client.packKey), providers, post, log, client, version: version.number });
    } catch (error) {
      totals.stalled++;
      log.error("engine: a step stopped", { code: failureCode(error), runId: run.id, clientId: run.client_id });
    }
  }

  while (Date.now() < deadline) {
    const { data: round, error: matchError } = await admin.rpc("engine_match_round", { p_limit: EVENT_BATCH });
    if (matchError) throw dbError("match events", matchError);
    const { started: matched, read } = round as { started: number[]; read: number };
    const fired = await rows(admin.rpc("engine_fire_schedules", { p_limit: 10 }), "fire schedules");
    // (due polls: engine_claim_polls, Task 20)
    const claimed = await rows(admin.rpc("engine_claim", { p_limit: CLAIM_BATCH }), "claim runs");
    totals.events += matched.length;
    totals.started += matched.length + fired.length;
    totals.steps += claimed.length;
    await Promise.all(claimed.map(step));
    // Runs just started may have been claimed by another tick, or be waiting on its claim lock: one more round, rather than leave them
    // to the next tick. A full batch of events that started nothing (common: EN39) may hide a lead behind it, so a round that read one
    // goes on too (speed to lead, CW-2.2).
    if (claimed.length === 0 && matched.length === 0 && fired.length === 0 && read < EVENT_BATCH) break;
  }
  return totals;
}
