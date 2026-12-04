// Helpers for the integration tests: the service-role client of the LOCAL Supabase, and a fixture that makes an agency with clients,
// GHL connections (a token in Vault), contacts and sync jobs, and removes them again. Never import from app code.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import type { Database, Tables, TablesUpdate } from "@/lib/database.types";
import { isLocalUrl } from "../../scripts/shared";

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} (copy .env.example to .env.local and fill it from \`npx supabase status\`)`);
  return value;
};

// The tests create and delete rows and read tokens, so they only ever talk to a local Supabase.
export function localAdmin(): SupabaseClient<Database> {
  const url = need("NEXT_PUBLIC_SUPABASE_URL");
  if (!isLocalUrl(url)) {
    const host = URL.canParse(url) ? new URL(url).host : "an address that is not a URL";
    throw new Error(`Refusing to run integration tests against ${host}: point .env.local at the local Supabase.`);
  }
  return createClient<Database>(url, need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { autoRefreshToken: false, persistSession: false } });
}

// SQL run on the LOCAL database as the superuser, through the Supabase CLI (never a linked one), for what no API role may do.
// One statement per call; an SQL error makes the CLI exit non-zero, which throws here.
const runLocal = (sql: string) =>
  execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json", sql], {
    encoding: "utf8",
    stdio: "pipe",
  });
export function superuserQuery(sql: string): unknown[] {
  return JSON.parse(runLocal(sql)) as unknown[];
}

// A statement that returns no rows (a DO block), run the same way.
export function superuserExec(sql: string): void {
  runLocal(sql);
}

// Task F2-P (Ruling EN970): names `agencyId` as Trifecta's own agency (private.platform_settings.own_agency_id), so its funding clients get
// AI, their workflow's own texts and the small money items; the function returned puts the one before back (the demo agency, locally).
export function asOwnAgency(agencyId: number): () => void {
  const before = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  superuserExec(`update private.platform_settings set own_agency_id = ${Number(agencyId)} where id`);
  return () => superuserExec(`update private.platform_settings set own_agency_id = ${before === null ? "null" : Number(before)} where id`);
}

// Task 92-1 fix round 2 (Ruling EN240): the open Health problems that webhook failures opened (they stay until an owner or admin marks them
// done). The routes record them after their answer, so this waits (at most 5 seconds) for `want` rows when it is given.
export type FailureProblem = { id: number; key: string; words: string; todo: string };
export async function webhookFailureProblems(want?: number): Promise<FailureProblem[]> {
  const read = () =>
    superuserQuery(
      "select id, key, words, todo from public.health_problems where resolved_at is null and split_part(key, ':', 1) in ('payment_unrecorded', 'webhook_repeat') order by id",
    ) as FailureProblem[];
  const deadline = Date.now() + POLL_MS;
  let rows = read();
  while (want !== undefined && rows.length !== want && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    rows = read();
  }
  return rows;
}

// Task 92-1 fix round 3 (re-review R1-m3): the triggers some tests add to fail one client's writes (public.test_<...>). Each test registers
// its own before making it; afterEach (dropTestTriggers) drops them even when the test timed out before its own `finally` ran.
const testTriggers = new Set<string>();
export function trackTestTrigger(fn: string, table: string): void {
  testTriggers.add(`${fn}|${table}`);
}
export function dropTestTriggers(): void {
  for (const entry of testTriggers) {
    const [fn, table] = entry.split("|");
    superuserExec(`drop trigger if exists ${fn} on public.${table}`);
    superuserExec(`drop function if exists public.${fn}()`);
  }
  testTriggers.clear();
}
// ... and their removal with their Errors tally, so no test leaves a problem on System health (tests/e2e/hq.spec.ts counts them)
export function clearWebhookFailures(): void {
  superuserExec("delete from public.health_problems where split_part(key, ':', 1) in ('payment_unrecorded', 'webhook_repeat')");
  superuserExec("delete from public.app_errors where kind = 'webhook' and name = 'WebhookNotRecorded'");
}

// The polls below wait at most this long by the clock (fix round 3, R1-m3: each read is a CLI process of about half a second, so a count
// of tries ran far past a test's timeout)
const POLL_MS = 5_000;

// Task 89 (review I2): a provider account's run of refused webhook deliveries (private.webhook_health). The routes write it after their
// answer, so this waits (at most 5 seconds) for `want` when it is given. Provider and account are the test's own literals.
export async function webhookFailures(provider: string, account: string, want?: number): Promise<number> {
  const read = () =>
    (superuserQuery(`select coalesce((select failures_in_row from private.webhook_health where provider = '${provider}' and account = '${account}'), 0) as n`)[0] as { n: number }).n;
  const deadline = Date.now() + POLL_MS;
  let n = read();
  while (want !== undefined && n !== want && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    n = read();
  }
  return n;
}

// Deletes the authorizations of the clients `c` that `where` picks, with the link requests that point at them (in the same statement,
// so the foreign key is checked once both are gone). Also used by the e2e cleanup (tests/e2e/helpers.ts).
export const deleteAuthorizationsSql = (where: string) => `with c as (select c.id from public.clients c where ${where}),
  r as (delete from public.document_requests r using c where r.client_id = c.id and r.authorization_id is not null returning r.id),
  a as (delete from public.authorizations a using c where a.client_id = c.id returning a.id)
  select (select count(*) from r) as requests, (select count(*) from a) as authorizations`;

/** The finished_at that `cancel` writes: a time the worker would never write, so a test sees whether the worker overwrote it. */
export const CANCELLED_AT = "2000-01-01T00:00:00.000Z";

// FX-0 fix round 1 (M1): a fee is invoiced only when it rests on the client's fee consent. A consent for the deal's contact, as the link
// records it when the client agrees (10% of the net disbursed), for a fee line's authorization_id; captured over 5 years ago, so it holds
// no client delete (FR26). Service role.
export async function feeConsentId(admin: SupabaseClient<Database>, clientId: number, opportunityId: number): Promise<number> {
  const body = "I agree to the fee terms I was given before this page.";
  const sha = `\\x${createHash("sha256").update(body, "utf8").digest("hex")}`;
  const found = ok(await admin.from("authorization_texts").select("id, body_sha256").match({ client_id: clientId, kind: "fee_terms" }).limit(1), "read the fee terms");
  const text =
    found[0] ?? ok(await admin.from("authorization_texts").insert({ client_id: clientId, kind: "fee_terms", title: "Fee terms", body, body_sha256: sha }).select("id, body_sha256").single(), "publish the fee terms");
  const deal = ok(await admin.from("opportunities").select("contact_id").eq("id", opportunityId).single(), "read the deal");
  const consent = await admin
    .from("authorizations")
    .insert({
      client_id: clientId, contact_id: deal.contact_id, opportunity_id: opportunityId, kind: "fee_terms", text_id: text.id, text_sha256: text.body_sha256, status: "granted",
      scope: { fee_bp: 1000, fee_basis: "net_disbursed" }, captured_at: new Date(Date.now() - 6 * 366 * 86_400_000).toISOString(),
    })
    .select("id")
    .single();
  return ok(consent, "record the fee consent").id;
}

export type TestClient = { id: number; name: string; locationId: string; token: string };
/** A signed-in member: their user id and a Supabase client holding their aal2 session. */
export type Member = { id: string; client: SupabaseClient<Database> };
type JobOptions = { direction?: "export" | "import"; mode?: "contacts_only" | "full" };

export const ok = <T>(result: { data: T; error: { code?: string; message?: string } | null }, what: string): NonNullable<T> => {
  if (result.error || result.data === null) throw new Error(`fixture: could not ${what}: ${result.error?.code} ${result.error?.message}`);
  return result.data as NonNullable<T>;
};

/**
 * A member of the agency with a TOTP factor, signed in with the publishable key and verified just now (MFA fresh), as the app's cookie
 * session would be. Remove the user again with `removeUser`.
 */
export async function signedInMember(admin: SupabaseClient<Database>, agencyId: number, email: string, role: "owner" | "staff" = "owner") {
  const password = randomBytes(12).toString("hex");
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`could not create the ${role}: ${error.code}`);
  ok(await admin.from("agency_members").insert({ agency_id: agencyId, user_id: data.user.id, role }).select("id"), `add the ${role}`);
  const client = createClient<Database>(need("NEXT_PUBLIC_SUPABASE_URL"), need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`could not sign in the ${role}: ${signIn.error.code}`);
  const { data: factor, error: enrollError } = await client.auth.mfa.enroll({ factorType: "totp" });
  if (enrollError) throw new Error(`could not enroll the ${role}: ${enrollError.code}`);
  const verify = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: new TOTP({ secret: Secret.fromBase32(factor.totp.secret) }).generate() });
  if (verify.error) throw new Error(`could not verify the ${role}: ${verify.error.code}`);
  return { id: data.user.id, client };
}

/** Deletes the Auth user with this email, if there is one. */
export async function removeUser(admin: SupabaseClient<Database>, email: string) {
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const user = data.users.find((u) => u.email === email);
  if (user) await admin.auth.admin.deleteUser(user.id);
}

export class Fixture {
  // Run stamp: a GHL location is unique across clients, so locations left behind by an interrupted run must not collide with this one.
  private readonly stamp = randomUUID().slice(0, 8);
  // The auth users member() made, removed by cleanup().
  private readonly users: string[] = [];

  private constructor(
    readonly admin: SupabaseClient<Database>,
    readonly agencyId: number,
  ) {}

  static async create(admin = localAdmin()) {
    const agency = ok(await admin.from("agencies").insert({ name: `Integration ${Date.now()}` }).select("id").single(), "make the agency");
    return new Fixture(admin, agency.id);
  }

  /**
   * Removes the agency; its clients, connections (and their Vault tokens), contacts and jobs go with it. An authorization under 5 years
   * old would refuse that (FR26, CR032) and no API role may delete one, so any the test wrote are removed first, as the superuser.
   */
  async cleanup() {
    const { count } = await this.admin.from("authorizations").select("id, clients!inner(agency_id)", { count: "exact", head: true }).eq("clients.agency_id", this.agencyId);
    if (count) superuserQuery(deleteAuthorizationsSql(`c.agency_id = ${Number(this.agencyId)}`));
    const { error } = await this.admin.from("agencies").delete().eq("id", this.agencyId);
    if (error) throw new Error(`fixture: could not remove the agency: ${error.code}`);
    for (const id of this.users) {
      const { error: userError } = await this.admin.auth.admin.deleteUser(id);
      if (userError) throw new Error(`fixture: could not remove a member: ${userError.code}`);
    }
  }

  /**
   * A member of the agency with a TOTP factor, signed in with the publishable key and verified just now (aal2), as the app's session is
   * (EF38: the way vault.test.ts makes one, kept here so vitest never imports the e2e users.ts). Assigned to `clientIds` (staff reach
   * only the clients they are assigned; owners and admins reach every client of the agency). cleanup() removes the user.
   */
  async member(role: "owner" | "admin" | "staff", clientIds: number[] = []): Promise<Member> {
    const email = `member-${role}-${this.stamp}-${this.users.length}@example.test`;
    const password = randomBytes(12).toString("hex");
    const { data, error } = await this.admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw new Error(`fixture: could not create the ${role}: ${error.code}`);
    const id = data.user.id;
    this.users.push(id);
    ok(await this.admin.from("agency_members").insert({ agency_id: this.agencyId, user_id: id, role }).select("id"), `add the ${role}`);
    for (const clientId of clientIds) {
      ok(await this.admin.from("client_assignments").insert({ agency_id: this.agencyId, client_id: clientId, user_id: id }).select("client_id"), "assign the member");
    }
    const client = createClient<Database>(need("NEXT_PUBLIC_SUPABASE_URL"), need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(`fixture: could not sign in the ${role}: ${signIn.error.code}`);
    const { data: factor, error: enrollError } = await client.auth.mfa.enroll({ factorType: "totp" });
    if (enrollError) throw new Error(`fixture: could not enroll the ${role}: ${enrollError.code}`);
    const code = new TOTP({ secret: Secret.fromBase32(factor.totp.secret) }).generate();
    const verify = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (verify.error) throw new Error(`fixture: could not verify the ${role}: ${verify.error.code}`);
    return { id, client };
  }

  /** An owner of the agency, signed in at aal2. */
  owner(): Promise<Member> {
    return this.member("owner");
  }

  /** A client made after the plans migration is not an own account (the launch backfill missed it): mark it as one (plans Task 8, PE1). */
  async ownAccount(clientId: number) {
    ok(await this.admin.from("client_plans").upsert({ client_id: clientId, internal: true }, { onConflict: "client_id" }).select("client_id"), "mark an own account");
  }

  /** Removes the clients (and with them their connections, contacts and jobs), so the next test starts with an empty queue. */
  async resetClients() {
    const { error } = await this.admin.from("clients").delete().eq("agency_id", this.agencyId);
    if (error) throw new Error(`fixture: could not remove the clients: ${error.code}`);
  }

  /** A client with a connected GHL connection and a token in Vault (`connect: false`: no connection at all). */
  async client(name: string, { connect = true, vault = true }: { connect?: boolean; vault?: boolean } = {}): Promise<TestClient> {
    const row = ok(await this.admin.from("clients").insert({ agency_id: this.agencyId, name }).select("id").single(), "make a client");
    const client = { id: row.id, name, locationId: `loc-${this.stamp}-${name}`, token: `pit-test-token-${name}` };
    if (connect && vault) {
      const { error } = await this.admin.rpc("ghl_connection_save", { p_client_id: client.id, p_location_id: client.locationId, p_token: client.token });
      if (error) throw new Error(`fixture: could not save the connection: ${error.code}`);
    } else if (connect) {
      ok(await this.admin.from("ghl_connections").insert({ client_id: client.id, ghl_location_id: client.locationId }).select("id").single(), "make a connection without a token");
    }
    return client;
  }

  async contacts(client: TestClient, count: number) {
    const rows = Array.from({ length: count }, (_, i) => ({ client_id: client.id, first_name: `Pat${i + 1}`, email: `pat${i + 1}.${client.name.toLowerCase()}@example.com` }));
    ok(await this.admin.from("contacts").insert(rows).select("id"), "make contacts");
  }

  async job(client: TestClient, { direction = "export", mode = "contacts_only" }: JobOptions = {}): Promise<number> {
    return ok(await this.admin.from("sync_jobs").insert({ client_id: client.id, direction, mode }).select("id").single(), "queue a job").id;
  }

  /** How many automation events a client has queued (engine Task 6; the queue is in schema private, which no API role reads), of one kind
   *  when `kind` is given. */
  automationEvents(client: Pick<TestClient, "id">, kind?: string): number {
    if (kind !== undefined && !/^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/.test(kind)) throw new Error(`not an event kind: ${kind}`);
    const ofKind = kind === undefined ? "" : ` and kind = '${kind}'`;
    const [row] = superuserQuery(`select count(*)::int as n from private.automation_events where client_id = ${Number(client.id)}${ofKind}`) as { n: number }[];
    return row!.n;
  }

  /** The client's automation events (schema private) as stored: kind, source, external id and payload, oldest first. */
  automationEventRows(client: Pick<TestClient, "id">): { kind: string; source: string; external_id: string; payload: unknown }[] {
    return superuserQuery(`select kind, source, external_id, payload from private.automation_events where client_id = ${Number(client.id)} order by id`) as {
      kind: string;
      source: string;
      external_id: string;
      payload: unknown;
    }[];
  }

  /** The client's text suppressions (engine Task 28; schema private) for one number: source and whether a START lifted it. */
  suppressions(clientId: number, phone: string): { source: string; lifted: boolean }[] {
    if (!/^\+[1-9][0-9]{1,14}$/.test(phone)) throw new Error("not an E.164 number");
    return superuserQuery(
      `select source, lifted_at is not null as lifted from private.sms_suppressions where client_id = ${Number(clientId)} and phone_sha256 = private.phone_hash('${phone}')`,
    ) as { source: string; lifted: boolean }[];
  }

  /** How many OAuth states (engine Task 20; schema private, which no API role reads) the user has open, used or not yet expired alike. */
  oauthStates(userId: string): number {
    if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error("not a user id");
    const [row] = superuserQuery(`select count(*)::int as n from private.oauth_states where user_id = '${userId}'`) as { n: number }[];
    return row!.n;
  }

  /** Moves the user's open OAuth states past their 10 minutes, as if the person had stayed on Google's page too long. */
  expireOauthStates(userId: string): void {
    if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error("not a user id");
    runLocal(`update private.oauth_states set expires_at = now() - interval '1 second' where user_id = '${userId}'`);
  }

  /**
   * Until the returned function is called, the database refuses to write this client's connection as connected (a test-only trigger, in
   * schema private, which no API role reaches), as a database outage would refuse the Google callback's last write. Call the returned
   * function in a `finally`.
   */
  refuseConnected(clientId: number): () => void {
    const n = Number(clientId);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error("not a client id");
    runLocal(`create function private.zz_test_refuse_connected_${n}() returns trigger language plpgsql set search_path = '' as $$
      begin
        if new.client_id = ${n} and new.status = 'connected' then
          raise exception 'refused for the test' using errcode = 'P0001';
        end if;
        return new;
      end $$`);
    runLocal(`create trigger zz_test_refuse_connected_${n} before insert or update on public.connections
      for each row execute function private.zz_test_refuse_connected_${n}()`);
    return () => void runLocal(`drop function private.zz_test_refuse_connected_${n}() cascade`);
  }

  /**
   * Until the returned function is called, the database refuses every new consent row of this client (a test-only trigger in schema
   * private, as refuseConnected), as an outage would refuse recording an opt-out. Call the returned function in a `finally`.
   */
  refuseConsents(clientId: number): () => void {
    const n = Number(clientId);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error("not a client id");
    runLocal(`create function private.zz_test_refuse_consents_${n}() returns trigger language plpgsql set search_path = '' as $$
      begin
        if new.client_id = ${n} then
          raise exception 'refused for the test' using errcode = 'P0001';
        end if;
        return new;
      end $$`);
    runLocal(`create trigger zz_test_refuse_consents_${n} before insert on public.consents
      for each row execute function private.zz_test_refuse_consents_${n}()`);
    return () => void runLocal(`drop function private.zz_test_refuse_consents_${n}() cascade`);
  }

  /** How many automation events of any client wait to be matched now (the engine's matcher takes them in id order, 50 at a time). */
  pendingEvents(): number {
    const [row] = superuserQuery("select count(*)::int as n from private.automation_events where processed_at is null and (not_before is null or not_before <= now())") as { n: number }[];
    return row!.n;
  }

  /** The status labels of a client's a2p.status_changed events, oldest first, with their subject (engine Task 29). */
  a2pEvents(clientId: number): { subject: string; label: string }[] {
    return superuserQuery(`select subject_type || ':' || subject_id as subject, payload #>> '{vars,status_label}' as label from private.automation_events
                           where client_id = ${Number(clientId)} and kind = 'a2p.status_changed' order by id`) as { subject: string; label: string }[];
  }

  /** Until the returned function is called, the database refuses every change to this client's numbers (as refuseConsents; Task 83). */
  refuseNumberChanges(clientId: number): () => void {
    const n = Number(clientId);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error("not a client id");
    runLocal(`create function private.zz_test_refuse_numbers_${n}() returns trigger language plpgsql set search_path = '' as $$
      begin
        if new.client_id = ${n} then
          raise exception 'refused for the test' using errcode = 'P0001';
        end if;
        return new;
      end $$`);
    runLocal(`create trigger zz_test_refuse_numbers_${n} before update on public.phone_numbers
      for each row execute function private.zz_test_refuse_numbers_${n}()`);
    return () => void runLocal(`drop function private.zz_test_refuse_numbers_${n}() cascade`);
  }

  /** Until the returned function is called, the database refuses to delete this client's connections (a refused disconnect; Task 83). */
  refuseDisconnect(clientId: number): () => void {
    const n = Number(clientId);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error("not a client id");
    runLocal(`create function private.zz_test_refuse_disconnect_${n}() returns trigger language plpgsql set search_path = '' as $$
      begin
        if old.client_id = ${n} then
          raise exception 'refused for the test' using errcode = 'P0001';
        end if;
        return old;
      end $$`);
    runLocal(`create trigger zz_test_refuse_disconnect_${n} before delete on public.connections
      for each row execute function private.zz_test_refuse_disconnect_${n}()`);
    return () => void runLocal(`drop function private.zz_test_refuse_disconnect_${n}() cascade`);
  }

  /** How many call.missed events a client has, matched or not (engine Task 83). */
  missedCalls(clientId: number): number {
    const [row] = superuserQuery(`select count(*)::int as n from private.automation_events where client_id = ${Number(clientId)} and kind = 'call.missed'`) as { n: number }[];
    return row!.n;
  }

  /** Moves a deal's stage clock `days` back, as if it had sat in its stage that long (engine Task 79). No API role can: the keep-trigger
   *  holds the clock, so it is off for this one statement (a DO block is one transaction, so no other session sees it off). */
  ageDeal(dealId: number, days: number): void {
    runLocal(`do $$ begin
      alter table public.opportunities disable trigger stage_entered_at;
      update public.opportunities set stage_entered_at = stage_entered_at - interval '${Number(days)} days' where id = ${Number(dealId)};
      alter table public.opportunities enable trigger stage_entered_at;
    end $$`);
  }

  /** Runs the hourly "Deal has not moved" sweep now and returns how many events it added (engine Task 79; no API role runs it). */
  staleSweep(): number {
    const [row] = superuserQuery("select private.stale_deal_sweep() as n") as { n: number }[];
    return row!.n;
  }

  /** Brings a bulk add's waiting events `minutes` nearer (engine Task 77), as if that much time had passed: the matcher starts an event
   *  only once its not_before is past. */
  advanceBulkAdd(jobId: number, minutes: number): void {
    superuserQuery(`with moved as (update private.automation_events set not_before = not_before - interval '${Number(minutes)} minutes'
                                   where source = 'job:${Number(jobId)}' and processed_at is null returning 1)
                    select count(*)::int as n from moved`);
  }

  async jobRow(id: number): Promise<Tables<"sync_jobs">> {
    return ok(await this.admin.from("sync_jobs").select("*").eq("id", id).single(), "read a job");
  }

  async connectionRow(client: TestClient): Promise<Tables<"ghl_connections">> {
    return ok(await this.admin.from("ghl_connections").select("*").eq("client_id", client.id).single(), "read a connection");
  }

  async setConnection(client: TestClient, values: TablesUpdate<"ghl_connections">) {
    ok(await this.admin.from("ghl_connections").update(values).eq("client_id", client.id).select("id"), "change a connection");
  }

  async cancel(jobId: number) {
    ok(
      await this.admin.from("sync_jobs").update({ status: "cancelled", locked_until: null, finished_at: CANCELLED_AT }).eq("id", jobId).select("id"),
      "cancel a job",
    );
  }

  /** The worker claims any job in the database, so a job that is not this fixture's would be run by the test. */
  async assertQueueIsOurs() {
    const mine = ok(await this.admin.from("clients").select("id").eq("agency_id", this.agencyId), "list the clients").map((c) => c.id);
    const { data, error } = await this.admin.from("sync_jobs").select("id, client_id").in("status", ["queued", "running"]);
    if (error) throw new Error(`fixture: could not read the queue: ${error.code}`);
    const foreign = (data ?? []).filter((job) => !mine.includes(job.client_id));
    if (foreign.length > 0) {
      throw new Error(`The local database has queued or running sync jobs that are not this test's (ids ${foreign.map((j) => j.id).join(", ")}). Cancel or delete them, then run again.`);
    }
  }
}

// Broker P0 Task 13: the fee agreement the funding tests sign: the Acme agreement (tests/fixtures/funding/acme-agreement.ts), written as
// the published one at version 1. As the superuser, so a second run does not number it 2 as fee_agreement_publish would.
export function publishAcmeAgreement(agreement: { clauses: readonly string[]; body: string; sha256: string; terms: object; history: readonly string[] }): void {
  const json = JSON.stringify(agreement).replaceAll("'", "''");
  superuserExec(`update private.platform_settings set fee_agreement = '${json}'::jsonb where id`);
}
