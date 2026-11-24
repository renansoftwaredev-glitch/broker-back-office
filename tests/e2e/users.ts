// Test-only helpers: service-role access to the local Supabase and its mail catcher. Never import from app code.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { PDFDocument } from "@pdfme/pdf-lib";
import { createClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import type { Database, Json } from "../../src/lib/database.types";
import type { ProposalContent } from "../../src/lib/proposals/build";
import type { ProposalDraft } from "../../src/lib/proposals/draft";
import type { ModuleKey } from "../../src/lib/proposals/modules";
import { DEFAULT_OFFER, PLAN_KEYS, type PlanKey } from "../../src/lib/proposals/offer";
import { newLinkToken, tokenHash } from "../../src/lib/proposals/token";
import { findUserByEmail, isLocalUrl } from "../../scripts/shared";
import { fromBase64, generateDataKey, seal, wrapKey } from "../../src/lib/vault/crypto";
import { documentContext, type VaultClass } from "../../src/lib/vault/files";
import type { Role } from "../../src/lib/team/users";
import { addDays, localDate, localPeriod, wallClockToIso } from "../../src/lib/time";

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} (copy .env.example to .env.local and fill it from \`npx supabase status\`)`);
  return value;
};

// These helpers create and delete users, so they only ever talk to a local Supabase.
function localSupabaseUrl() {
  const url = need("NEXT_PUBLIC_SUPABASE_URL");
  if (!isLocalUrl(url)) {
    const host = URL.canParse(url) ? new URL(url).host : "an address that is not a URL";
    throw new Error(`Refusing to run e2e helpers against ${host}: they create and delete users. Point .env.local at the local Supabase.`);
  }
  return url;
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const adminClient = () => createClient<Database>(localSupabaseUrl(), need("SUPABASE_SERVICE_ROLE_KEY"), options);

// Unwraps a seed query: its row(s), or an error saying what could not be done.
const must = <T>(result: { data: T; error: { message: string } | null }, what = "run a seed query"): NonNullable<T> => {
  if (result.error || result.data === null || result.data === undefined) throw new Error(`Could not ${what}: ${result.error?.message ?? "no row"}`);
  return result.data as NonNullable<T>;
};

export const totp = (secret: string) => new TOTP({ secret: Secret.fromBase32(secret) });
export const randomPassword = () => randomBytes(12).toString("hex");

export async function deleteUserByEmail(email: string) {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (user) {
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
  }
}

// Deletes the clients with exactly this name; their contacts, notes and settings go with them (on delete cascade). A deleted vault row
// does not delete its object in Storage, so the clients' files are found first and removed once the rows are gone: a delete that a legal
// hold refuses (55000) leaves them in place.
export async function deleteClientsNamed(name: string) {
  const admin = adminClient();
  const files = must(await admin.from("vault_documents").select("storage_path, clients!inner(name)").eq("clients.name", name), "find the vault files");
  const { error } = await admin.from("clients").delete().eq("name", name);
  if (error) throw error;
  if (files.length > 0) {
    const { error: storageError } = await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
    if (storageError) throw storageError;
  }
}

// The client's core GHL connection with its token in Vault, as Settings → GHL saves it (ghl_connection_save, service role). Engine Task 70.
export async function saveGhlConnection(clientId: number, locationId: string, token: string) {
  const { error } = await adminClient().rpc("ghl_connection_save", { p_client_id: clientId, p_location_id: locationId, p_token: token });
  if (error) throw error;
}

// A vault object as stored: its sealed bytes.
export async function vaultObject(path: string): Promise<Uint8Array> {
  const { data, error } = await adminClient().storage.from("vault").download(path);
  if (error) throw error;
  return new Uint8Array(await data.arrayBuffer());
}

// Deletes the opportunities with exactly this name, as another team member could while a board is open.
export async function deleteOpportunitiesNamed(name: string) {
  const { error } = await adminClient().from("opportunities").delete().eq("name", name);
  if (error) throw error;
}

// Adds `count` per-record errors to a sync job (the sync worker writes these; no e2e step does).
export async function seedSyncErrors(jobId: number, count: number) {
  const admin = adminClient();
  const { data: job, error } = await admin.from("sync_jobs").select("client_id").eq("id", jobId).single();
  if (error) throw error;
  const rows = Array.from({ length: count }, (_, i) => ({ client_id: job.client_id, job_id: jobId, record_type: "contact", record_id: String(i + 1), message: `Error number ${i + 1}` }));
  const { error: insertError } = await admin.from("sync_errors").insert(rows);
  if (insertError) throw insertError;
}

// The design pass's data for one client built from the HVAC pack: five contacts, five deals in its first pipeline, four tasks
// assigned to `assigneeEmail` and one consent. Every time is relative to now. Returns Dana's contact id and "Design open A"'s id.
export async function seedDesignData(clientId: number, assigneeEmail: string): Promise<{ contactId: number; dealId: number }> {
  const admin = adminClient();
  const assignee = await findUserByEmail(admin, assigneeEmail);
  if (!assignee) throw new Error(`No user ${assigneeEmail} to assign the tasks to`);
  const DAY = 86_400_000;
  const now = Date.now();
  const at = (offsetMs = 0) => new Date(now + offsetMs).toISOString();

  const contacts = must(
    await admin
      .from("contacts")
      .insert(
        [
          ["Dana", "Google Ads", 0], ["Eli", "Google Ads", 0], ["Fay", "Referral", 0], ["Gus", null, 0], ["Old", "Website", -8 * DAY],
        ].map(([first_name, source, age]) => ({ client_id: clientId, first_name: first_name as string, last_name: "Design", source: source as string | null, created_at: at(age as number) })),
      )
      .select("id, first_name"),
  );
  const dana = contacts.find((c) => c.first_name === "Dana")!.id;

  const pipeline = must(await admin.from("pipelines").select("id").eq("client_id", clientId).order("position").order("id").limit(1).single());
  const stages = must(await admin.from("pipeline_stages").select("id, name").eq("pipeline_id", pipeline.id));
  const stage = (name: string) => {
    const found = stages.find((s) => s.name === name);
    if (!found) throw new Error(`The first pipeline has no stage ${name}`);
    return found.id;
  };
  const deals = must(
    await admin
      .from("opportunities")
      .insert(
        [
          { name: "Design open A", value_cents: 100_000, stage: "New Lead", status: "open", contact_id: dana },
          { name: "Design open B", value_cents: 250_000, stage: "Financing Pending", status: "open" },
          { name: "Design won now", value_cents: 400_000, stage: "Sold", status: "won", closed_at: at() },
          { name: "Design won old", value_cents: 900_000, stage: "Sold", status: "won", closed_at: at(-40 * DAY) },
          { name: "Design lost", value_cents: 50_000, stage: "Lost", status: "lost", closed_at: at() },
        ].map(({ stage: stageName, ...deal }) => ({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage(stageName), ...deal })),
      )
      .select("id, name"),
  );

  // ponytail: "today 23:59 Chicago" is in the past for the last minute of the local day; the specs that read it run well before that.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
  const dueToday = wallClockToIso(`${today}T23:59`, "America/Chicago");
  if (!dueToday) throw new Error(`Could not read today's date in Chicago from "${today}"`);
  must(
    await admin
      .from("tasks")
      .insert(
        [
          { title: "Design call today", due_at: dueToday },
          { title: "Design overdue", due_at: at(-DAY) },
          { title: "Design tomorrow", due_at: at(2 * DAY) },
          { title: "Design done", due_at: at(-DAY), done_at: at() },
        ].map((task) => ({ client_id: clientId, contact_id: dana, assignee_user_id: assignee.id, ...task })),
      )
      .select("id"),
  );

  must(
    await admin
      .from("consents")
      .insert({ client_id: clientId, contact_id: dana, channel: "email", purpose: "marketing", status: "granted", source: "e2e", captured_at: at() })
      .select("id"),
  );
  return { contactId: dana, dealId: deals.find((d) => d.name === "Design open A")!.id };
}

// One contact created by an import this week, through the same import_contacts RPC the CSV screen and the GHL import call. The dashboard
// must not count it as a new lead. It has a source, so a wrong count would also show in the source breakdown. Returns its id.
export async function seedImportedContact(clientId: number): Promise<number> {
  const { data, error } = await adminClient().rpc("import_contacts", { p_client_id: clientId, p_rows: [{ first_name: "Ivy", last_name: "Design", source: "Google Ads" }] });
  if (error) throw error;
  const row = data?.[0];
  if (!row?.created || row.contact_id === null) throw new Error("The import did not create the contact");
  return row.contact_id;
}

// A contact with an email address and marketing email consent, for the unsubscribe link (engine Task 21). Returns its id.
export async function seedEmailContact(clientId: number): Promise<number> {
  const admin = adminClient();
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Lin", email: "lin.public-links@example.com" }).select("id").single(), "make a contact");
  must(
    await admin.from("consents").insert({ client_id: clientId, contact_id: contact.id, channel: "email", purpose: "marketing", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"),
    "record consent",
  );
  return contact.id;
}

// The contact's revoked email marketing consents, oldest first.
export async function emailMarketingRevokes(contactId: number): Promise<{ status: string; source: string | null }[]> {
  return must(await adminClient().from("consents").select("status, source").eq("contact_id", contactId).eq("channel", "email").eq("purpose", "marketing").eq("status", "revoked").order("id"), "read the consents");
}

// One contact made by an import (so the dashboard does not count it as a new lead) with a long unbroken email and source, to see whether the
// contacts table copes with text that has no place to wrap. Returns its id.
export async function seedLongContact(clientId: number, email: string, source: string): Promise<number> {
  const { data, error } = await adminClient().rpc("import_contacts", { p_client_id: clientId, p_rows: [{ first_name: "Long", last_name: "Unbroken", email, source }] });
  if (error) throw error;
  const row = data?.[0];
  if (!row?.created || row.contact_id === null) throw new Error("The import did not create the contact");
  return row.contact_id;
}

// For a client built from the ai-agency pack: contact "Casey Checklist" with a won deal "Checklist live" at Onboarding / Live (which has a
// checklist of five tasks) and an open deal "Checklist sourced" at Sales / Sourced (which has none). Returns the deal ids.
export async function seedChecklistDeals(clientId: number): Promise<{ live: number; sourced: number }> {
  const admin = adminClient();
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Casey", last_name: "Checklist" }).select("id").single(), "make the contact");
  const deal = async (pipelineKey: string, stageKey: string, name: string, won: boolean) => {
    const pipeline = must(await admin.from("pipelines").select("id").match({ client_id: clientId, key: pipelineKey }).single(), `find pipeline ${pipelineKey}`);
    const stage = must(await admin.from("pipeline_stages").select("id").match({ pipeline_id: pipeline.id, key: stageKey }).single(), `find stage ${stageKey}`);
    const row = { client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contact.id, name, ...(won ? { status: "won", closed_at: new Date().toISOString() } : {}) };
    return must(await admin.from("opportunities").insert(row).select("id").single(), `make deal ${name}`).id;
  };
  return { live: await deal("delivery", "live", "Checklist live", true), sourced: await deal("sales", "sourced", "Checklist sourced", false) };
}

// Writes a membership the way the app does: add_agency_member, the database call of the one invite path, with the clients a staff member
// reaches (staff with none reach no client at all). No actor: like the add-member script, so the team rules for an inviter do not apply.
async function addMembership(agencyId: number, userId: string, role: Role, clientIds: number[] = []) {
  const { error } = await adminClient().rpc("add_agency_member", {
    p_agency_id: agencyId,
    p_user_id: userId,
    p_role: role,
    p_client_ids: clientIds,
    p_actor: null as unknown as string, // the generated type cannot say a uuid argument may be null
  });
  if (error) throw error;
}

// A second agency's membership for an account that already belongs to one. QF-3 SA1: add_agency_member (the invite path) refuses that
// (CR041), but the state exists: the demo owner is in their own agency and the demo one (scripts/seed-demo.ts writes it straight in). So
// it is written straight in here too, with the service role, and the staff member's clients with it.
async function addSecondMembership(agencyId: number, userId: string, role: Role, clientIds: number[] = []) {
  const admin = adminClient();
  must(await admin.from("agency_members").insert({ agency_id: agencyId, user_id: userId, role }).select("id"), "add the second membership");
  if (clientIds.length) {
    must(await admin.from("client_assignments").insert(clientIds.map((c) => ({ agency_id: agencyId, client_id: c, user_id: userId }))).select("client_id"), "assign the clients");
  }
}

// Assigns an existing staff member to clients created after their membership (each client's own agency), as the Team page's "Assign
// clients" would. Clients already assigned stay as they are. Never assign e2e staff to an ai-agency client of shared data (ruling TR3);
// a spec may assign its own staff to an ai-agency client it created itself (ruling TR6).
export async function assignClients(email: string, clientIds: number[]): Promise<void> {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (!user) throw new Error(`No user ${email} to assign`);
  const clients = must(await admin.from("clients").select("id, agency_id").in("id", clientIds), "find the clients");
  if (clients.length !== new Set(clientIds).size) throw new Error(`Not every client of ${clientIds.join(", ")} exists`);
  const rows = clients.map((c) => ({ agency_id: c.agency_id, client_id: c.id, user_id: user.id }));
  const { error } = await admin.from("client_assignments").upsert(rows, { onConflict: "client_id,user_id", ignoreDuplicates: true });
  if (error) throw error;
}

// Gives an assigned staff member the money or vault grant on a client, as an owner or admin would on its Access settings page (Funding
// Task 1). The member must already be assigned to the client: a grant needs its assignment (the insert fails otherwise). Grants already
// held stay as they are.
export async function grantAccess(clientId: number, email: string, grants: ("money" | "vault")[]): Promise<void> {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (!user) throw new Error(`No user ${email} to give access`);
  const rows = grants.map((kind) => ({ client_id: clientId, user_id: user.id, kind }));
  const { error } = await admin.from("client_grants").upsert(rows, { onConflict: "client_id,user_id,kind", ignoreDuplicates: true });
  if (error) throw error;
}

// The user (recreated with a fresh random password) as an admin or staff member of this agency, staff with the given clients of it. The
// agency must already exist.
export async function addMemberToAgency(email: string, agencyId: number, role: "admin" | "staff", clientIds: number[] = []): Promise<{ email: string; password: string }> {
  const admin = adminClient();
  await deleteUserByEmail(email);
  const password = randomPassword();
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  await addMembership(agencyId, created.user.id, role, clientIds);
  return { email, password };
}

// HQ counts "this week" and "this month" in each client's own time zone, and the specs seed rows at the moment they run. A run that straddles
// a local Monday midnight or the 1st of the month would move those rows into the previous period between seeding and the page load. So
// when one of those boundaries is within `marginMs` ahead, this waits until the boundary has passed; the rows seeded after it then stay in
// the current period for days. (The clock this reads is the machine's; the local database runs on the same one.) A run can wait up to
// `marginMs`, about once in a thousand runs, so the hook that calls it needs a timeout above `marginMs`.
export async function waitPastPeriodBoundary(timeZones: string[], marginMs = 10 * 60_000): Promise<void> {
  const now = new Date();
  const ends = timeZones.flatMap((zone) => (["week", "month"] as const).map((unit) => Date.parse(localPeriod(unit, now, zone).end)));
  const next = Math.max(...ends.filter((end) => end - now.getTime() <= marginMs), 0); // the furthest boundary within the margin, if any
  if (next > 0) await new Promise((resolve) => setTimeout(resolve, next - now.getTime() + 5_000));
}

// Three clients for the Agency HQ page, in three time zones. "Today" below is each client's own local date; every time is relative to now.
//   HQ Alpha (Chicago): billing active, $497.00 a month, started 90 days ago, live 60 days ago, term ends in 10 days; two leads and one imported
//     contact; one open deal ($1,000.00) and one won now ($2,000.00); a task 5 days overdue; sync done, then failed.
//   HQ Beta (Tokyo): added 90 days ago, billing past due, $300.00 a month, no contacts.
//   HQ Gamma (UTC): no billing record, one lead.
// Returns the client ids.
export async function seedHqClients(agencyId: number): Promise<{ alpha: number; beta: number; gamma: number }> {
  await waitPastPeriodBoundary(["America/Chicago", "UTC"]); // Alpha's week and month are Chicago's, Gamma's lead counts in UTC's week
  const admin = adminClient();
  const DAY = 86_400_000;
  const now = new Date();
  const at = (offsetMs = 0) => new Date(now.getTime() + offsetMs).toISOString();
  const client = async (name: string, timezone: string, created_at?: string) =>
    must(await admin.from("clients").insert({ agency_id: agencyId, name, timezone, ...(created_at ? { created_at } : {}) }).select("id").single(), `make ${name}`).id;
  const billing = async (client_id: number, timezone: string, billing_status: string, monthly_fee_cents: number, started: number, live: number, ends: number) => {
    const day = (offset: number) => addDays(localDate(now, timezone), offset);
    must(
      await admin
        .from("client_billing")
        .insert({ client_id, billing_status, monthly_fee_cents, started_on: day(started), went_live_on: day(live), term_ends_on: day(ends) })
        .select("client_id")
        .single(),
      "make the billing record",
    );
  };

  const alpha = await client("HQ Alpha", "America/Chicago");
  const beta = await client("HQ Beta", "Asia/Tokyo", at(-90 * DAY));
  const gamma = await client("HQ Gamma", "UTC");
  await billing(alpha, "America/Chicago", "active", 49_700, -90, -60, 10);
  await billing(beta, "Asia/Tokyo", "past_due", 30_000, -100, -90, 200);

  must(
    await admin
      .from("contacts")
      .insert([
        { client_id: alpha, first_name: "Ann", last_name: "Alpha" },
        { client_id: alpha, first_name: "Ben", last_name: "Alpha" },
        { client_id: alpha, first_name: "Imp", last_name: "Alpha", imported_at: at() }, // made by an import, so not a new lead
        { client_id: gamma, first_name: "Gus", last_name: "Gamma" },
      ])
      .select("id"),
    "make the contacts",
  );

  const pipeline = must(await admin.from("pipelines").insert({ client_id: alpha, key: "sales", name: "Sales" }).select("id").single(), "make the pipeline");
  const stages = must(
    await admin
      .from("pipeline_stages")
      .insert([
        { client_id: alpha, pipeline_id: pipeline.id, key: "new", name: "New", kind: "open" },
        { client_id: alpha, pipeline_id: pipeline.id, key: "won", name: "Won", kind: "won" },
      ])
      .select("id, key"),
    "make the stages",
  );
  const stage = (key: string) => stages.find((s) => s.key === key)!.id;
  must(
    await admin
      .from("opportunities")
      .insert([
        { client_id: alpha, pipeline_id: pipeline.id, stage_id: stage("new"), name: "Alpha open", value_cents: 100_000, status: "open" },
        { client_id: alpha, pipeline_id: pipeline.id, stage_id: stage("won"), name: "Alpha won", value_cents: 200_000, status: "won", closed_at: at() },
      ])
      .select("id"),
    "make the deals",
  );

  must(await admin.from("tasks").insert({ client_id: alpha, title: "Alpha overdue", due_at: at(-5 * DAY) }).select("id").single(), "make the task");

  // The newest job decides the status, so the failed one goes in second.
  for (const status of ["done", "failed"]) {
    must(await admin.from("sync_jobs").insert({ client_id: alpha, direction: "export", mode: "full", status }).select("id").single(), `make a ${status} sync job`);
  }
  return { alpha, beta, gamma };
}

// Deletes one agency; its members' memberships and all its clients' data go with it (on delete cascade).
export async function deleteAgency(id: number) {
  const { error } = await adminClient().from("agencies").delete().eq("id", id);
  if (error) throw error;
}

// Recreates the user with a fresh random password and makes them a member of the single agency, an owner unless `role` says otherwise,
// staff with `clientIds` (clients of that agency; none: the staff member reaches no client). The agency is created only if none exists, so
// scripts/add-member.ts keeps working against this database. A demo agency made by `npm run demo:seed` (is_demo) is not "the agency"
// here, so the demo can stay in the local database while the suite runs. `createdAgencyId` is the agency's id when this call created it,
// so whoever started the run can remove it again.
export async function createMember(
  email: string,
  { role = "owner", clientIds = [] }: { role?: Role; clientIds?: number[] } = {},
): Promise<{ email: string; password: string; createdAgencyId: number | null }> {
  const admin = adminClient();
  await deleteUserByEmail(email);
  const password = randomPassword();
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;

  const { data: agencies, error: agencyError } = await admin.from("agencies").select("id").eq("is_demo", false).limit(2);
  if (agencyError) throw agencyError;
  if (agencies.length > 1) throw new Error("More than one agency exists; the e2e suite expects a single agency.");
  let agencyId = agencies[0]?.id;
  let createdAgencyId: number | null = null;
  if (agencyId === undefined) {
    const { data: agency, error: insertError } = await admin.from("agencies").insert({ name: "E2E Agency" }).select("id").single();
    if (insertError) throw insertError;
    agencyId = createdAgencyId = agency.id;
  }
  await addMembership(agencyId, created.user.id, role, clientIds);
  return { email, password, createdAgencyId };
}

// Makes an existing user (with their TOTP factor) a staff member of the single ordinary agency too, assigned to `clientIds` of it, for a
// person who reaches both a demo and a real agency. Removing the user removes the membership.
export async function addToSingleAgency(email: string, clientIds: number[]) {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (!user) throw new Error(`No user ${email} to add`);
  const { data: agencies, error } = await admin.from("agencies").select("id").eq("is_demo", false).limit(2);
  if (error) throw error;
  if (agencies.length !== 1) throw new Error("The e2e suite expects a single agency.");
  await addSecondMembership(agencies[0]!.id, user.id, "staff", clientIds);
}

// A client made straight in the database, as if another person had created it in another session. Goes into the single agency
// (not a demo agency).
export async function createClientAsAdmin(name: string): Promise<number> {
  const admin = adminClient();
  const { data: agencies, error } = await admin.from("agencies").select("id").eq("is_demo", false).limit(2);
  if (error) throw error;
  if (agencies.length !== 1) throw new Error("The e2e suite expects a single agency.");
  const { data: client, error: insertError } = await admin.from("clients").insert({ agency_id: agencies[0]!.id, name, timezone: "America/Chicago" }).select("id").single();
  if (insertError) throw insertError;
  return client.id;
}

const EMPTY_AGENCY = "E2E Empty Agency";
const STAFF_AGENCY = "E2E Staff Agency";
const DEMO_AGENCY = "E2E Demo Agency";

// The agencies this member belongs to, removed (C468): a spec's afterAll that runs after its beforeAll timed out, before the agency's id was
// known, still leaves no second agency behind to fail every spec after it ("More than one agency exists").
export async function deleteAgenciesOf(email: string) {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (!user) return;
  const ids = must(await admin.from("agency_members").select("agency_id").eq("user_id", user.id), "find the member's agencies").map((m) => m.agency_id);
  if (ids.length > 0) must(await admin.from("agencies").delete().in("id", ids).select("id"), "remove the member's agencies");
}

// Removes the agencies a crashed run may have left behind (exactly these names, nothing else). Global setup calls it before createMember,
// which refuses to run while a second agency exists.
export async function deleteStaleEmptyAgency() {
  const { error } = await adminClient().from("agencies").delete().in("name", [EMPTY_AGENCY, STAFF_AGENCY, DEMO_AGENCY]);
  if (error) throw error;
}

// A second agency in which the existing user is staff assigned to its one client, "HQ Delta" (UTC), that has an active billing record
// ($123.00 a month, term ending in 10 days) which the user must never see. Names the agency, so global setup removes it after a crashed run;
// otherwise remove it with deleteAgency(agencyId). Returns the agency's and the client's ids.
export async function seedAgencyWhereStaff(email: string): Promise<{ agencyId: number; clientId: number }> {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (!user) throw new Error(`No user ${email} to make staff`);
  const { data: agency, error } = await admin.from("agencies").insert({ name: STAFF_AGENCY }).select("id").single();
  if (error) throw error;
  const { data: client, error: clientError } = await admin.from("clients").insert({ agency_id: agency.id, name: "HQ Delta", timezone: "UTC" }).select("id").single();
  if (clientError) throw clientError;
  await addSecondMembership(agency.id, user.id, "staff", [client.id]);
  const today = localDate(new Date(), "UTC");
  const { error: billingError } = await admin
    .from("client_billing")
    .insert({ client_id: client.id, billing_status: "active", monthly_fee_cents: 12_300, started_on: addDays(today, -90), went_live_on: addDays(today, -60), term_ends_on: addDays(today, 10) });
  if (billingError) throw billingError;
  return { agencyId: agency.id, clientId: client.id };
}

// Sets a client's monthly fee, as an owner could in its Billing tab. The client needs a billing record.
export async function setMonthlyFee(clientId: number, cents: number) {
  const { data, error } = await adminClient().from("client_billing").update({ monthly_fee_cents: cents }).eq("client_id", clientId).select("client_id");
  if (error) throw error;
  if (data.length !== 1) throw new Error(`Client ${clientId} has no billing record`);
}

// A member of a demo agency of their own (is_demo, as the demo script sets it) with one client, "E2E Demo client". The app shell reads the
// flag with the client list, so the agency needs a client for the badge to show. Names the agency, so global setup removes it after a
// crashed run; otherwise remove it with deleteAgency(agencyId).
export async function createMemberInDemoAgency(email: string): Promise<{ email: string; password: string; agencyId: number; clientId: number }> {
  const admin = adminClient();
  await deleteUserByEmail(email);
  const password = randomPassword();
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const { data: agency, error: agencyError } = await admin.from("agencies").insert({ name: DEMO_AGENCY, is_demo: true }).select("id").single();
  if (agencyError) throw agencyError;
  const { error: memberError } = await admin.from("agency_members").insert({ agency_id: agency.id, user_id: created.user.id, role: "owner" });
  if (memberError) throw memberError;
  const { data: client, error: clientError } = await admin.from("clients").insert({ agency_id: agency.id, name: "E2E Demo client", timezone: "UTC" }).select("id").single();
  if (clientError) throw clientError;
  return { email, password, agencyId: agency.id, clientId: client.id };
}

// A member of an agency of their own that has no clients, for the screens an empty agency shows. The suite expects a single agency
// (createMember refuses otherwise), so remove it with deleteAgency(agencyId) as soon as the test is done.
export async function createMemberInEmptyAgency(email: string): Promise<{ email: string; password: string; agencyId: number }> {
  const admin = adminClient();
  await deleteUserByEmail(email);
  const password = randomPassword();
  const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const { data: agency, error: agencyError } = await admin.from("agencies").insert({ name: EMPTY_AGENCY }).select("id").single();
  if (agencyError) throw agencyError;
  const { error: memberError } = await admin.from("agency_members").insert({ agency_id: agency.id, user_id: created.user.id, role: "owner" });
  if (memberError) throw memberError;
  return { email, password, agencyId: agency.id };
}

// Signs in with the password and completes TOTP enrollment. Returns the base32 secret.
export async function enrollTotp(email: string, password: string) {
  const user = createClient<Database>(localSupabaseUrl(), need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), options);
  const signIn = await user.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  const { data: factor, error } = await user.auth.mfa.enroll({ factorType: "totp" });
  if (error) throw error;
  const { data: challenge, error: challengeError } = await user.auth.mfa.challenge({ factorId: factor.id });
  if (challengeError) throw challengeError;
  const verify = await user.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code: totp(factor.totp.secret).generate() });
  if (verify.error) throw verify.error;
  return factor.totp.secret;
}

// createMember, then TOTP enrollment: the credentials loginWithMfa takes.
export async function signedUp(email: string, memberOptions?: Parameters<typeof createMember>[1]) {
  const { password } = await createMember(email, memberOptions);
  return { email, password, totpSecret: await enrollTotp(email, password) };
}

// ---- proposals (Task 11)

type Member = { email: string; password: string; totpSecret: string };

// The member signed in with the publishable key, then TOTP to aal2: what the app's own calls run as.
async function memberSession(member: Member) {
  const user = createClient<Database>(localSupabaseUrl(), need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), options);
  const signIn = await user.auth.signInWithPassword({ email: member.email, password: member.password });
  if (signIn.error) throw signIn.error;
  const { data: factors, error: factorsError } = await user.auth.mfa.listFactors();
  if (factorsError) throw factorsError;
  const factor = factors.totp[0];
  if (!factor) throw new Error(`${member.email} has no TOTP factor`);
  const { error: mfaError } = await user.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(member.totpSecret).generate() });
  if (mfaError) throw mfaError;
  return { user, userId: signIn.data.user.id };
}

// A client built from the newest version of `packKey`, created the way the New client form does: by the member (signed in with the
// publishable key, then TOTP to aal2) through create_client_with_pack, in the member's agency. Returns the client's id.
export async function createPackClient(member: Member, name: string, packKey: string): Promise<number> {
  const { user, userId } = await memberSession(member);
  const admin = adminClient();
  const membership = must(await admin.from("agency_members").select("agency_id").eq("user_id", userId).single(), "find the member's agency");
  const pack = must(await admin.from("packs").select("version").eq("key", packKey).order("version", { ascending: false }).limit(1).single(), `find pack ${packKey}`);
  const { data: clientId, error } = await user.rpc("create_client_with_pack", {
    p_agency_id: membership.agency_id, p_name: name, p_timezone: "America/Chicago", p_location: { name: "Main office" }, p_pack_key: packKey, p_pack_version: pack.version,
  });
  if (error) throw error;
  // The launch rule (FR70, PL6): a client on the internal funding or credit-repair pack is Trifecta's own account. The launch backfill ran
  // before this client existed, so mark it here (plans Task 8, PE1); a client on any other pack, ai-agency included, gets no plan row.
  if (packKey === "funding" || packKey === "credit-repair") await putOnPlan(clientId, { internal: true });
  return clientId;
}

// A deal in the client's `sales` pipeline (or `pipelineKey`) at `stageKey`, with its own company and contact, owned by `ownerEmail`.
// Returns its id.
export async function seedDeal(
  clientId: number,
  deal: { name: string; stageKey: string; custom: Record<string, Json>; company: string; contactFirst: string; contactLast: string; ownerEmail: string; pipelineKey?: string },
): Promise<number> {
  const admin = adminClient();
  const owner = await findUserByEmail(admin, deal.ownerEmail);
  if (!owner) throw new Error(`No user ${deal.ownerEmail} to own the deal`);
  const pipelineKey = deal.pipelineKey ?? "sales";
  const pipeline = must(await admin.from("pipelines").select("id").match({ client_id: clientId, key: pipelineKey }).single(), `find the ${pipelineKey} pipeline`);
  const stage = must(await admin.from("pipeline_stages").select("id").match({ pipeline_id: pipeline.id, key: deal.stageKey }).single(), `find stage ${deal.stageKey}`);
  const company = must(await admin.from("companies").insert({ client_id: clientId, name: deal.company }).select("id").single(), "make the company");
  const contact = must(
    await admin.from("contacts").insert({ client_id: clientId, first_name: deal.contactFirst, last_name: deal.contactLast, company_id: company.id }).select("id").single(),
    "make the contact",
  );
  const row = { client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, name: deal.name, custom: deal.custom, company_id: company.id, contact_id: contact.id, owner_user_id: owner.id };
  return must(await admin.from("opportunities").insert(row).select("id").single(), `make deal ${deal.name}`).id;
}

// A proposal on the deal, sent as version 1 by `senderEmail` with `build(proposalId)` as its content, and a live link that lasts to the end
// of `validUntil` in the client's time zone (as proposal_send sets it). Service role, so no app code runs. `draft` is the proposal's saved
// draft (none: the table's empty default). Returns the id and the token.
export async function seedSentProposal(
  clientId: number,
  dealId: number,
  senderEmail: string,
  build: (proposalId: number) => ProposalContent,
  validUntil: string,
  draft?: ProposalDraft,
): Promise<{ proposalId: number; token: string }> {
  const admin = adminClient();
  const sender = await findUserByEmail(admin, senderEmail);
  if (!sender) throw new Error(`No user ${senderEmail} to send the proposal`);
  const client = must(await admin.from("clients").select("timezone").eq("id", clientId).single(), "read the client's time zone");
  const expires = wallClockToIso(`${addDays(validUntil, 1)}T00:00`, client.timezone);
  if (!expires) throw new Error(`Could not read the end of ${validUntil} in ${client.timezone}`);
  const { token, hash } = newLinkToken();
  // the link is written with the row: once a proposal exists, its hash changes only through proposal_issue_token (Ruling EN154)
  const proposal = must(
    await admin
      .from("proposals")
      .insert({ client_id: clientId, opportunity_id: dealId, created_by: sender.id, link_token_hash: hash, link_expires_at: expires, ...(draft ? { draft: draft as unknown as NonNullable<Json> } : {}) })
      .select("id")
      .single(),
    "make the proposal",
  );
  must(
    await admin
      .from("proposal_versions")
      .insert({ proposal_id: proposal.id, client_id: clientId, version: 1, content: build(proposal.id) as unknown as NonNullable<Json>, valid_until: validUntil, sent_by: sender.id })
      .select("id")
      .single(),
    "send version 1",
  );
  return { proposalId: proposal.id, token };
}

// What an open of the link left behind: the visit count, the deal's system timeline texts and the deal's tasks.
export async function proposalState(proposalId: number): Promise<{ visit_count: number; activities: string[]; tasks: { title: string; assignee_user_id: string | null }[] }> {
  const admin = adminClient();
  const proposal = must(await admin.from("proposals").select("visit_count, client_id, opportunity_id").eq("id", proposalId).single(), "read the proposal");
  const deal = { client_id: proposal.client_id, opportunity_id: proposal.opportunity_id };
  const activities = must(await admin.from("activities").select("body").match({ ...deal, type: "system" }).order("id"), "read the timeline");
  const tasks = must(await admin.from("tasks").select("title, assignee_user_id").match(deal).order("id"), "read the tasks");
  return { visit_count: proposal.visit_count, activities: activities.map((a) => String((a.body as { text?: unknown }).text)), tasks };
}

// Turns the link off (as "Turn off" does), moves its expiry into the past, or replaces it with a new token (as "New link" does), so the
// old token is dead.
export async function setProposalLink(proposalId: number, change: { revoked?: true; expired?: true; replaced?: true }): Promise<void> {
  const admin = adminClient();
  if (change.replaced) {
    // a new token, issued as the server issues it (Ruling EN154: the hash changes only through proposal_issue_token)
    const { client_id } = must(await admin.from("proposals").select("client_id").eq("id", proposalId).single(), "read the proposal");
    const { error } = await admin.rpc("proposal_issue_token", { p_client_id: client_id, p_proposal_id: proposalId, p_token_hash: newLinkToken().hash });
    if (error) throw new Error(`Could not replace the link: ${error.code}`);
  }
  const past = new Date(Date.now() - 60_000).toISOString();
  const set = { ...(change.revoked ? { link_revoked_at: past } : {}), ...(change.expired ? { link_expires_at: past } : {}) };
  if (Object.keys(set).length > 0) must(await admin.from("proposals").update(set).eq("id", proposalId).select("id").single(), "change the link");
}

// ---- the document link (Funding Task 12)

export const LINK_TEXTS = {
  data_sharing: { title: "Sharing your application", body: "I agree that my application and bank statements may be shared with the kinds of lender listed here." },
  texts: { title: "Text messages", body: "I agree to receive text messages about my file at the number on record." },
} as const;

// A contact with a deal in the client's business funding pipeline, the published data-sharing and texts authorization texts, and a live
// link (14 days) asking for "Bank statements" and those two authorizations, the data sharing scoped to two kinds of lender and two kinds
// of document. Service role, as document_link_create would write them (the staff screen is Task 13). Returns the token (shown once).
export async function seedDocumentLink(clientId: number): Promise<{ token: string; dealId: number; contactId: number }> {
  const admin = adminClient();
  const sha256 = (body: string) => `\\x${createHash("sha256").update(body, "utf8").digest("hex")}`;
  const texts = must(
    await admin
      .from("authorization_texts")
      .insert(Object.entries(LINK_TEXTS).map(([kind, t]) => ({ client_id: clientId, kind, title: t.title, body: t.body, body_sha256: sha256(t.body) })))
      .select("id, kind"),
    "publish the texts",
  );
  const textId = (kind: string) => texts.find((t) => t.kind === kind)!.id;
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Linkmore", email: "robin.linkmore@example.com" }).select("id").single(), "make the contact");
  const pipeline = must(await admin.from("pipelines").select("id").match({ client_id: clientId, key: "business_funding" }).single(), "find the funding pipeline");
  const stage = must(await admin.from("pipeline_stages").select("id").match({ pipeline_id: pipeline.id, key: "docs_needed" }).single(), "find the stage");
  const deal = must(
    await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, name: "Link deal", contact_id: contact.id }).select("id").single(),
    "make the deal",
  );
  const { token, hash } = newLinkToken();
  const expires = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const link = must(
    await admin.from("document_links").insert({ client_id: clientId, contact_id: contact.id, opportunity_id: deal.id, token_hash: hash, expires_at: expires }).select("id").single(),
    "make the link",
  );
  const request = { client_id: clientId, link_id: link.id };
  must(
    await admin
      .from("document_requests")
      .insert([
        { ...request, kind: "document", position: 1, title: "Bank statements", class: "bank_statement", scope: {} }, // a bulk insert sends every column: no default
        {
          ...request,
          kind: "authorization",
          position: 2,
          title: LINK_TEXTS.data_sharing.title,
          authorization_kind: "data_sharing",
          text_id: textId("data_sharing"),
          scope: { lender_classes: ["Banks", "Online lenders"], data_classes: ["Bank statements", "Application"] },
        },
        { ...request, kind: "authorization", position: 3, title: LINK_TEXTS.texts.title, authorization_kind: "texts", text_id: textId("texts"), scope: {} },
      ])
      .select("id"),
    "ask for the documents and authorizations",
  );
  return { token, dealId: deal.id, contactId: contact.id };
}

// Moves the link's expiry into the past, so the token is dead.
export async function expireDocumentLink(token: string): Promise<void> {
  const past = new Date(Date.now() - 60_000).toISOString();
  must(await adminClient().from("document_links").update({ expires_at: past }).eq("token_hash", tokenHash(token)).select("id").single(), "expire the link");
}

// ---- signing (engine Task 84a)

// A contract sent for signature to a new contact ("Casey Signer"), written as signing_create writes it, with the service role as
// seedDocumentLink does: the PDF sealed under its vault row with this run's KEK (as the vault and document link specs read theirs), the
// request, its signer with a 30-day link, the sent event and the timeline line. The private key row and the event (append-only for every
// API role) are written as the superuser. Returns the token (shown once).
export async function seedSigningRequest(clientId: number, pdf: Uint8Array): Promise<string> {
  const admin = adminClient();
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Casey", last_name: "Signer", email: "casey.signer@example.com" }).select("id").single(), "make the signer");
  const doc = must(
    await admin
      .from("vault_documents")
      .insert({ client_id: clientId, contact_id: contact.id, class: "contract", file_name: "contract-1.pdf", mime: "application/pdf", size_bytes: pdf.length, status: "stored", source: "staff", storage_path: `${clientId}/${randomUUID()}` })
      .select("id, storage_path")
      .single(),
    "store the contract's row",
  );
  const dataKey = generateDataKey();
  const wrapped = await wrapKey(fromBase64(need("VAULT_KEK_V1")), dataKey);
  superuser(`insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (${Number(clientId)}, ${Number(doc.id)}, decode('${Buffer.from(wrapped).toString("hex")}', 'hex'), 'v1') returning id`);
  const sealed = await seal(dataKey, pdf, documentContext(doc.id, "contract"));
  const { error } = await admin.storage.from("vault").upload(doc.storage_path, sealed, { contentType: "application/octet-stream" });
  if (error) throw error;
  const { token, hash } = newLinkToken();
  const request = must(
    await admin
      .from("signing_requests")
      .insert({
        client_id: clientId,
        contact_id: contact.id,
        title: "E2E Service agreement",
        source: "upload",
        original_document_id: doc.id,
        original_sha256: `\\x${createHash("sha256").update(pdf).digest("hex")}`,
        page_count: (await PDFDocument.load(pdf)).getPageCount(),
      })
      .select("id")
      .single(),
    "make the request",
  );
  const signer = must(
    await admin
      .from("signing_signers")
      .insert({ client_id: clientId, request_id: request.id, contact_id: contact.id, name: "Casey Signer", email: "casey.signer@example.com", token_hash: hash, expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString() })
      .select("id")
      .single(),
    "make the signer",
  );
  superuser(`insert into public.signing_events (client_id, signer_id, kind, email) values (${Number(clientId)}, ${Number(signer.id)}, 'sent', 'casey.signer@example.com') returning id`);
  must(await admin.from("activities").insert({ client_id: clientId, contact_id: contact.id, type: "system", body: { signing_id: request.id, event: "sent" } }).select("id"), "add the timeline line");
  return token;
}

// A vault row's file sealed as seedSigningRequest seals its contract (QF-6 round 2, EN807): the data key wrapped with this run's KEK in
// private.vault_secrets (as the superuser), the bytes sealed under the row's context and uploaded to its path, so the app can open it.
export async function sealVaultFile(clientId: number, doc: { id: number; storage_path: string }, vaultClass: VaultClass, bytes: Uint8Array): Promise<void> {
  const dataKey = generateDataKey();
  const wrapped = await wrapKey(fromBase64(need("VAULT_KEK_V1")), dataKey);
  superuser(`insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) values (${Number(clientId)}, ${Number(doc.id)}, decode('${Buffer.from(wrapped).toString("hex")}', 'hex'), 'v1') returning id`);
  const sealed = await seal(dataKey, bytes, documentContext(doc.id, vaultClass));
  const { error } = await adminClient().storage.from("vault").upload(doc.storage_path, sealed, { contentType: "application/octet-stream" });
  if (error) throw error;
}

// How the client's signed requests were signed ("typed" or "drawn"), oldest first.
export async function signingMethods(clientId: number): Promise<string[]> {
  const rows = must(await adminClient().from("signing_signers").select("method").eq("client_id", clientId).not("method", "is", null).order("id"), "read the signers");
  return rows.map((r) => r.method!);
}

// Overwrites the stored signed copy of the link's request with other bytes, as a changed file in Storage would be.
export async function corruptSignedCopy(token: string): Promise<void> {
  const admin = adminClient();
  const signer = must(await admin.from("signing_signers").select("request_id").eq("token_hash", tokenHash(token)).single(), "find the signer");
  const request = must(await admin.from("signing_requests").select("signed_document_id").eq("id", signer.request_id).single(), "find the request");
  const doc = must(await admin.from("vault_documents").select("storage_path").eq("id", request.signed_document_id!).single(), "find the signed copy");
  const { error } = await admin.storage.from("vault").update(doc.storage_path, new Uint8Array([1, 2, 3]), { contentType: "application/octet-stream" });
  if (error) throw error;
}

// The events of the link's signer, oldest first, as "kind" or "kind:dest" when the event says how the document was seen.
// Task ES-2a (item 8): gives the signer of this link an access code (hashed as src/lib/signing/identity.ts does: scrypt of the code without
// spaces or dashes, upper case, with a random salt), as the send form would; the checks table is private, so the superuser writes it.
export function setSigningAccessCode(token: string, code: string): void {
  const salt = randomBytes(16);
  const hash = scryptSync(code.replace(/[\s-]/g, "").toUpperCase(), salt, 32);
  superuser(
    `insert into private.signing_identities (signer_id, client_id, check_kind, access_salt, access_hash) select id, client_id, 'access_code', decode('${salt.toString("hex")}', 'hex'), decode('${hash.toString("hex")}', 'hex') from public.signing_signers where token_hash = decode('${tokenHash(token).slice(2)}', 'hex') returning signer_id`,
  );
}

// ES-2a fix round 3 (D1): gives the signer of this link the emailed one-time code check (the checks table is private: the superuser writes it)
export function setSigningEmailCode(token: string): void {
  superuser(
    `insert into private.signing_identities (signer_id, client_id, check_kind) select id, client_id, 'email_code' from public.signing_signers where token_hash = decode('${tokenHash(token).slice(2)}', 'hex') on conflict (signer_id) do update set check_kind = 'email_code' returning signer_id`,
  );
}

// ES-2a fix round 3 (D1): makes the client a typed demo client (public.demo_prospects, which only the superuser writes here), or real again
export function setDemoClient(clientId: number, demo: boolean): void {
  superuser(
    demo
      ? `insert into public.demo_prospects (agency_id, client_id, business_name, trade) select agency_id, id, 'Demo Plumbing', 'plumbing' from public.clients where id = ${Number(clientId)} returning id`
      : `delete from public.demo_prospects where client_id = ${Number(clientId)} returning id`,
  );
}

// ES-2a fix round 1 (items 9, 15): puts one box for the link's signer on page 1 of its request (as fractions of the page), as the editor's send
// would; the superuser writes it, the request being out already.
export function addSigningField(token: string, kind: "signature" | "initials" | "text", box: { x: number; y: number; w: number; h: number }): void {
  const [x, y, w, h] = [box.x, box.y, box.w, box.h].map(Number);
  const known = ({ signature: "signature", initials: "initials", text: "text" } as const)[kind]; // never a word from outside into the SQL
  superuser(
    `insert into public.signing_fields (client_id, request_id, signer_position, kind, page, x, y, w, h, required) select client_id, request_id, position, '${known}', 1, ${x}, ${y}, ${w}, ${h}, ${known !== "text"} from public.signing_signers where token_hash = decode('${tokenHash(token).slice(2)}', 'hex') returning id`,
  );
}

export async function signingEventKinds(token: string): Promise<string[]> {
  const admin = adminClient();
  const signer = must(await admin.from("signing_signers").select("id").eq("token_hash", tokenHash(token)).single(), "find the signer");
  const rows = must(await admin.from("signing_events").select("kind, detail").eq("signer_id", signer.id).order("id"), "read the events");
  return rows.map((r) => {
    const dest = (r.detail as { dest?: string } | null)?.dest;
    return dest ? `${r.kind}:${dest}` : r.kind;
  });
}

// ---- signing, the staff side (engine Task 84b)

// The client sends its email through Resend (the mock's account `key`, From `from` on a domain the mock holds as verified), and the deal's
// contact gets `email`, as an owner connecting Resend on the Connections card would leave it.
export async function seedSigningSender(clientId: number, contactId: number, email: string, resend: { key: string; from: string }): Promise<void> {
  await connectResendSender(clientId, resend);
  must(await adminClient().from("contacts").update({ email }).eq("id", contactId).select("id"), "give the contact an email");
}

// The client sends its email through Resend (the mock's account `key`, from `from`), as connectResend leaves it. Service role.
export async function connectResendSender(clientId: number, resend: { key: string; from: string }): Promise<void> {
  const admin = adminClient();
  const name = `conn_resend_${clientId}`; // the name connectResend gives it (connection_secret_name_check)
  const { error } = await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: name, p_secret: resend.key });
  if (error) throw error;
  must(await admin.from("connections").upsert({ client_id: clientId, provider: "resend", status: "connected", account_ref: resend.from, vault_secret_name: name }, { onConflict: "client_id,provider" }).select("id"), "connect Resend");
  must(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "send email through Resend");
}

// The client is closed today (and the days either side), so the send gate holds every email; `false` opens it again.
export async function closeClientToday(clientId: number, closed: boolean): Promise<void> {
  const admin = adminClient();
  must(await admin.from("client_closed_days").delete().eq("client_id", clientId).eq("label", "E2E closed").select("id"), "open the client");
  if (!closed) return;
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  must(await admin.from("client_closed_days").insert({ client_id: clientId, label: "E2E closed", starts_on: day(-1), ends_on: day(1) }).select("id"), "close the client");
}

// The contact of a deal.
export async function dealContact(dealId: number): Promise<number> {
  return must(await adminClient().from("opportunities").select("contact_id").eq("id", dealId).single(), "find the deal's contact").contact_id!;
}

// A deal's status and stage key (Task 85b: the "Contract signed: deal won" workflow moved it).
export async function dealStage(dealId: number): Promise<{ status: string; stage: string }> {
  const row = must(await adminClient().from("opportunities").select("status, pipeline_stages!inner(key)").eq("id", dealId).single(), "read the deal's stage");
  return { status: row.status, stage: (row.pipeline_stages as unknown as { key: string }).key };
}

// ---- release safety (Task 89): an open health problem as the health check would open it, and its removal; the errors a spec's route made.
export async function seedHealthProblem(key: string, words: string, todo: string): Promise<void> {
  must(await adminClient().from("health_problems").insert({ key, words, todo }).select("id"), "add the health problem");
}
export async function removeHealthProblem(key: string): Promise<void> {
  must(await adminClient().from("health_problems").delete().eq("key", key).select("id"), "remove the health problem");
}
export async function removeAppErrors(routePrefix: string): Promise<void> {
  must(await adminClient().from("app_errors").delete().like("route", `${routePrefix}%`).select("id"), "remove the errors");
}

// A number taking calls with these forward numbers, as one saved before the call rule would hold them (Task C174, C169).
export async function setForwardTo(clientId: number, e164: string, forward: string[]): Promise<void> {
  must(await adminClient().from("phone_numbers").update({ voice_on: true, forward_to: forward }).eq("client_id", clientId).eq("e164", e164).select("id"), "set the forward numbers");
}

// The codes of the errors recorded on one route (Task C174, C173: the HQ list leaves some out).
export async function appErrorCodes(route: string): Promise<(string | null)[]> {
  return must(await adminClient().from("app_errors").select("code").eq("route", route), "read the errors").map((e) => e.code);
}

// One statement as the local superuser (the CLI, never a linked database), for rows no API role may write.
export function superuser(sql: string) {
  execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json", sql], { encoding: "utf8", stdio: "pipe" });
}

// ---- lenders (Funding Task 21)

// Two fictional lenders of a funding client, each with criteria sourced "Demo data, not a real lender": "Example Capital (Demo)", active,
// with an agreement (signed Oct 1, 2026; 30 days' notice, section 4.2; every other term not stated) and a 3% commission rule on its
// merchant cash advances; and "Sample Funding (Demo)", paused, which bans double funding and states no turn time. Service role: a status is
// written at insert (lender_set_status changes it afterwards). Returns the two lenders' ids.
export async function seedFundingLenders(clientId: number): Promise<{ active: number; paused: number }> {
  const admin = adminClient();
  const demo = { source: "Demo data, not a real lender", verified_on: "2026-10-01" };
  const lenders = must(
    await admin
      .from("lenders")
      .insert([
        {
          client_id: clientId, name: "Example Capital (Demo)", class: "mca", status: "active", channel: "portal", portal_url: "https://portal.example.com",
          credentials_location: "Agency password manager, entry Example Capital", turn_time_hours: 24, turn_time_source: "Demo data, not a real lender",
        },
        { client_id: clientId, name: "Sample Funding (Demo)", class: "term", status: "paused", bans_double_funding: true },
      ])
      .select("id, name"),
    "make the lenders",
  );
  const active = lenders.find((l) => l.name === "Example Capital (Demo)")!.id;
  const paused = lenders.find((l) => l.name === "Sample Funding (Demo)")!.id;
  must(
    await admin
      .from("lender_criteria")
      .insert([
        { client_id: clientId, lender_id: active, product: "Merchant cash advance", min_months: 6, min_avg_deposits_cents: 1_500_000, sources: { min_months: demo, min_avg_deposits_cents: demo } },
        { client_id: clientId, lender_id: paused, product: "Term loan", min_months: 24, min_score: 650, sources: { min_months: demo, min_score: demo } },
      ])
      .select("id"),
    "enter the criteria",
  );
  const agreement = must(
    await admin.from("lender_agreements").insert({ client_id: clientId, lender_id: active, signed_on: "2026-10-01", notice_days: 30, section_refs: { notice_days: "4.2" } }).select("id").single(),
    "record the agreement",
  );
  must(
    await admin
      .from("lender_commission_rules")
      .insert({ client_id: clientId, agreement_id: agreement.id, product: "Merchant cash advance", rate_bp: 300, basis: "funded_amount" })
      .select("id"),
    "add the commission rule",
  );
  return { active, paused };
}

// A deal of `cents` funded today (in the client's time zone) by `lenderId`, as the app funds one (Task 26): a direct deal at Closing in the
// client's business funding pipeline with its funding confirmation stored (service role), then Mark funded as `member`, which moves it to
// Funded and writes funded_on and funded_amount. No API role may insert a funding deal already won (CR024). The broker figures count it
// (Task 22).
export async function seedFundedDeal(member: Member, clientId: number, lenderId: number, cents: number): Promise<number> {
  const admin = adminClient();
  const client = must(await admin.from("clients").select("timezone").eq("id", clientId).single(), "find the client");
  const pipeline = must(await admin.from("pipelines").select("id").match({ client_id: clientId, key: "business_funding" }).single(), "find the business funding pipeline");
  const stage = must(await admin.from("pipeline_stages").select("id").match({ pipeline_id: pipeline.id, key: "closing" }).single(), "find the Closing stage");
  const deal = must(
    await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, name: "Funded deal (Demo)" }).select("id").single(),
    "make the deal",
  );
  await storeFundingConfirmation(clientId, deal.id);
  const { user } = await memberSession(member);
  const { error } = await user.rpc("deal_mark_funded", {
    p_opportunity_id: deal.id, p_lender_id: lenderId, p_funded_on: localDate(new Date(), client.timezone), p_funded_cents: cents, p_net_disbursed_cents: cents,
  });
  if (error) throw error;
  return deal.id;
}

// Task F2-C2: Ask Luis as the member presses it (owner_link_ask in their own session, aal2), then a token of the owner's link the server
// would send, added with the service role; returns the token (shown once) and the link's id.
export async function seedOwnerLink(member: Member, clientId: number, dealId: number, contactId: number): Promise<{ token: string; linkId: number }> {
  const { user } = await memberSession(member);
  const { data: linkId, error } = await user.rpc("owner_link_ask", { p_opportunity_id: dealId, p_contact_id: contactId });
  if (error) throw error;
  const { token, hash } = newLinkToken();
  const added = await adminClient().rpc("link_token_add", { p_client_id: clientId, p_link_id: linkId, p_token_hash: hash, p_reason: "staff" });
  if (added.error) throw added.error;
  return { token, linkId };
}

// F2-H: a token of the client's own for a link a staff Ask made, as the send's email adds one, so a test can act as the client on it.
export async function linkToken(clientId: number, linkId: number): Promise<string> {
  const { token, hash } = newLinkToken();
  const added = await adminClient().rpc("link_token_add", { p_client_id: clientId, p_link_id: linkId, p_token_hash: hash, p_reason: "email" });
  if (added.error) throw added.error;
  return token;
}

// The lender's funding confirmation on the deal, stored (service role: a row only, as the vault upload would leave it), which Mark funded
// needs (CR025).
export async function storeFundingConfirmation(clientId: number, dealId: number): Promise<void> {
  must(
    await adminClient()
      .from("vault_documents")
      .insert({
        client_id: clientId, opportunity_id: dealId, class: "funding_confirmation", file_name: "funding-confirmation-1.pdf", mime: "application/pdf", size_bytes: 1,
        status: "stored", source: "demo", storage_path: `${clientId}/${randomUUID()}`,
      })
      .select("id"),
    "store the funding confirmation",
  );
}

// A deal at Closing in the client's business funding pipeline (Task 27) with its own company and a contact, the product in its fields,
// and a submission of that product to `lenderId` already at `status` (accepted unless said), as the superuser would seed it: the
// lender's answers are Task 25's tests. Returns the deal's id.
export async function seedClosingDeal(
  clientId: number,
  deal: { name: string; product: string; ownerEmail: string; company: string; lenderId: number; status?: string },
): Promise<number> {
  const id = await seedDeal(clientId, {
    name: deal.name, stageKey: "closing", pipelineKey: "business_funding", company: deal.company, contactFirst: "Robin", contactLast: "Closing", ownerEmail: deal.ownerEmail,
    custom: { product: deal.product },
  });
  must(
    await adminClient()
      .from("submissions")
      .insert({
        client_id: clientId, opportunity_id: id, lender_id: deal.lenderId, product: deal.product, authorization_ids: [], status: deal.status ?? "accepted",
        submitted_at: new Date().toISOString(),
      })
      .select("id"),
    "seed the submission",
  );
  return id;
}

// Deletes the deal as the member would through the app (publishable key, aal2); the refusal's code, or null when it was deleted.
export async function deleteDealAs(member: Member, dealId: number): Promise<string | null> {
  const { user } = await memberSession(member);
  const { error } = await user.from("opportunities").delete().eq("id", dealId);
  return error?.code ?? null;
}

// ---- submissions (Funding Task 24)

// Published texts of the four kinds the package check reads, each with a title of its own (the link names each box by it).
export const SUBMISSION_TEXTS = {
  data_sharing: { title: "Sharing your file with lenders", body: "I agree that my application and bank statements may be shared with the lenders named here." },
  credit_pull: { title: "Credit check", body: "I agree that the lenders named here may check my credit in the way named here." },
  application: { title: "Your application", body: "I agree that my application for the product named here may be sent to the lenders named here." },
  fee_terms: { title: "Fee terms", body: "I agree to the fee terms I was given before this page." },
} as const;

export async function publishAuthorizationTexts(clientId: number, texts: Record<string, { title: string; body: string }>): Promise<void> {
  const sha256 = (body: string) => `\\x${createHash("sha256").update(body, "utf8").digest("hex")}`;
  must(
    await adminClient()
      .from("authorization_texts")
      .insert(Object.entries(texts).map(([kind, t]) => ({ client_id: clientId, kind, title: t.title, body: t.body, body_sha256: sha256(t.body) })))
      .select("id"),
    "publish the texts",
  );
}

// FX-0 (C397): the client's fee consent for the deal's contact, as the link records it when the client agrees: the fee staff named, an
// amount (fee_cents) or a percent of what it is of (fee_bp, fee_basis). Publishes the Fee terms text first when the client has none.
// Superuser (no API role writes an authorization). Captured over 5 years ago, so it holds no client or agency delete (FR26) and a spec
// needs no authorization cleanup for it; a consent stays in force until revoked, whatever its age.
// F2-A: the fee agreement's terms may come with it (due days, the late fee a business day and its cap), as F2-B's link will record them.
type LateScope = Partial<{ due_business_days: number; late_cents_per_business_day: number; late_max_business_days: number; agreement_version: number }>;
export async function seedFeeConsent(
  clientId: number,
  dealId: number,
  scope: ({ fee_cents: number } | { fee_bp: number; fee_basis: "funded_amount" | "net_disbursed" }) & LateScope,
): Promise<number> {
  const texts = must(await adminClient().from("authorization_texts").select("id").eq("client_id", clientId).eq("kind", "fee_terms"), "read the fee terms text");
  if (texts.length === 0) await publishAuthorizationTexts(clientId, { fee_terms: SUBMISSION_TEXTS.fee_terms });
  const [made] = superuserRows(
    `insert into public.authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
     select o.client_id, o.contact_id, o.id, 'fee_terms', t.id, t.body_sha256, 'granted', '${JSON.stringify(scope)}'::jsonb, now() - interval '6 years'
     from public.opportunities o
     join lateral (select t.id, t.body_sha256 from public.authorization_texts t where t.client_id = o.client_id and t.kind = 'fee_terms' order by t.version desc limit 1) t on true
     where o.id = ${dealId} returning id`,
  ) as { id: number }[];
  return made!.id;
}

// Three more fictional lenders of a funding client, beside seedFundingLenders' two, with criteria sourced "Demo data, not a real lender":
// "Third Lender (Demo)" (active, signed; merchant cash advances from 24 months in business), "Fourth Lender (Demo)" (not applied yet, with
// a program on the hub; merchant cash advances from a 650 score) and "Personal Lender (Demo)" (active, signed; personal loans to 40%
// debt-to-income and $60,000 a year in income, with a bank statement and a tax return). Example Capital's merchant cash advances get a
// stated soft pull, so its package check can pass. Service role. Returns the three new lenders' ids.
export async function seedSubmissionLenders(clientId: number): Promise<{ third: number; fourth: number; personal: number }> {
  const admin = adminClient();
  const demo = { source: "Demo data, not a real lender", verified_on: "2026-10-01" };
  const lenders = must(
    await admin
      .from("lenders")
      .insert([
        { client_id: clientId, name: "Third Lender (Demo)", class: "mca", status: "active" },
        { client_id: clientId, name: "Fourth Lender (Demo)", class: "mca", status: "prospect" },
        { client_id: clientId, name: "Personal Lender (Demo)", class: "personal", status: "active" },
      ])
      .select("id, name"),
    "make the lenders",
  );
  const id = (name: string) => lenders.find((l) => l.name === name)!.id;
  const [third, fourth, personal] = [id("Third Lender (Demo)"), id("Fourth Lender (Demo)"), id("Personal Lender (Demo)")];
  must(
    await admin
      .from("lender_criteria")
      .insert([
        { client_id: clientId, lender_id: third, product: "Merchant cash advance", min_months: 24, sources: { min_months: demo } },
        { client_id: clientId, lender_id: fourth, product: "Merchant cash advance", min_score: 650, sources: { min_score: demo } },
        {
          client_id: clientId, lender_id: personal, product: "Personal loan", max_dti_bp: 4000, min_annual_income_cents: 6_000_000, required_documents: ["bank_statement", "tax_return"],
          pull_type: "soft", sources: { max_dti_bp: demo, min_annual_income_cents: demo, required_documents: demo, pull_type: demo },
        },
      ])
      .select("id"),
    "enter the criteria",
  );
  must(await admin.from("lender_agreements").insert([third, personal].map((lender_id) => ({ client_id: clientId, lender_id, signed_on: "2026-10-01" }))).select("id"), "record the agreements");
  must(await admin.from("lender_programs").insert({ client_id: clientId, lender_id: fourth, key: "fourth_demo", name: "Fourth Lender partner program (Demo)" }).select("id"), "add the program");
  await stateExampleSoftPull(clientId);
  return { third, fourth, personal };
}

// Example Capital's merchant cash advances (seedFundingLenders) get a stated soft pull, sourced "Demo data, not a real lender", so its
// package check can pass (Task 24). Service role.
export async function stateExampleSoftPull(clientId: number): Promise<void> {
  const admin = adminClient();
  const example = must(await admin.from("lenders").select("id").match({ client_id: clientId, name: "Example Capital (Demo)" }).single(), "find Example Capital");
  const criteria = must(
    await admin.from("lender_criteria").select("id, sources").match({ client_id: clientId, lender_id: example.id, product: "Merchant cash advance" }).single(),
    "find its criteria",
  );
  const demo = { source: "Demo data, not a real lender", verified_on: "2026-10-01" };
  must(
    await admin
      .from("lender_criteria")
      .update({ pull_type: "soft", sources: { ...(criteria.sources as Record<string, Json>), pull_type: demo } })
      .eq("id", criteria.id)
      .select("id"),
    "state its pull type",
  );
}

// ---- plans and entitlements (Task 4)

// A client's plan setup as the Plan tab will save it, written by the service role (no audit row). Every field you leave out is written as its
// blank (no plan, no add-ons, the plan's own AI tier, not an own account), so a call states the whole setup. A client made after the
// launch backfill has no row, which reads as the core only.
export async function putOnPlan(
  clientId: number,
  setup: { plan_key?: "starter" | "growth" | "complete" | null; addons?: string[]; ai_tier?: "growth" | "unlimited" | null; internal?: boolean },
): Promise<void> {
  const row = { client_id: clientId, plan_key: setup.plan_key ?? null, addons: setup.addons ?? [], ai_tier: setup.ai_tier ?? null, internal: setup.internal ?? false };
  const { error } = await adminClient().from("client_plans").upsert(row, { onConflict: "client_id" });
  if (error) throw error;
}

// A deal's fee line ($4,850: 10% of $48,500 net disbursed) and its lender's commission ($2,500 expected), written with the service
// role as Mark funded would leave them, so a spec can show which part of the deal's Money section a plan shows (plans Task 8).
export async function seedDealMoney(clientId: number, dealId: number, lenderId: number): Promise<void> {
  const admin = adminClient();
  must(await admin.from("deal_fees").insert({ client_id: clientId, opportunity_id: dealId, base_cents: 4_850_000, rate_bp: 1000 }).select("id"), "add the fee line");
  must(await admin.from("commissions").insert({ client_id: clientId, opportunity_id: dealId, lender_id: lenderId, expected_cents: 250_000 }).select("id"), "add the commission");
}

// Counts `quantity` units of a metric against the client's allowance this month, as the AI features will; `p_always` counts them even
// past the cap, so a spec can take a client to or beyond it in one call. It adds to what is already counted.
export async function useAllowance(clientId: number, metric: string, quantity: number): Promise<void> {
  const { error } = await adminClient().rpc("usage_take", { p_client_id: clientId, p_metric: metric, p_qty: quantity, p_always: true });
  if (error) throw error;
}

// ---- plans and entitlements (Task 6)

// The agency's saved offer, written by the service role from DEFAULT_OFFER with these prices in cents: a plan's monthly fee (its first line is set
// to it and the others to 0, so the lines add up to it, as the schema requires) and an add-on's monthly price (its setup fee stays the default's, none for a key with no default).
// It replaces whatever the agency saved, so a spec can start from the launch setup plus the prices it needs.
export async function saveOffer(
  agencyId: number,
  prices: { plans?: Partial<Record<PlanKey, number>>; addons?: Partial<Record<ModuleKey, number>> },
): Promise<void> {
  const plans = Object.fromEntries(
    PLAN_KEYS.map((key) => {
      const plan = DEFAULT_OFFER.plans[key];
      const cents = prices.plans?.[key];
      // The first line carries the whole price and every other line is 0, so the lines add up to the fee whatever shape the default plan has.
      const lines = (group: (typeof plan.groups)[number], g: number) => group.lines.map((line, l) => ({ ...line, monthly_cents: g === 0 && l === 0 ? (cents ?? 0) : 0 }));
      return [key, cents === undefined ? plan : { ...plan, monthly_cents: cents, groups: plan.groups.map((group, g) => ({ ...group, lines: lines(group, g) })) }];
    }),
  );
  const modules = { ...DEFAULT_OFFER.addons.modules };
  for (const [key, cents] of Object.entries(prices.addons ?? {}) as [ModuleKey, number][]) modules[key] = { monthly_cents: cents, setup_cents: modules[key]?.setup_cents ?? null };
  const { guarantee, terms, annual_discount_bp, faq, addons } = DEFAULT_OFFER;
  const { error } = await adminClient()
    .from("agency_offer")
    .upsert({ agency_id: agencyId, plans: plans as unknown as NonNullable<Json>, guarantee, terms, annual_discount_bp, faq, addons: { ...addons, modules } as unknown as NonNullable<Json> }, { onConflict: "agency_id" });
  if (error) throw error;
}

// A second location for a client, as the Locations tab adds one (service role): a client's prices count every location.
export async function addLocation(clientId: number, name: string): Promise<void> {
  const { error } = await adminClient().from("locations").insert({ client_id: clientId, name });
  if (error) throw error;
}

// ---- local mail catcher (Mailpit, same API on the Inbucket port)

const mailUrl = () => process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";

export async function clearMail(email: string) {
  await fetch(`${mailUrl()}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`, { method: "DELETE" });
}

// Waits for the newest email to `email` and returns the first link in it that carries a token_hash.
export async function waitForTokenLink(email: string): Promise<string> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const search = await fetch(`${mailUrl()}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=1`);
    const { messages } = (await search.json()) as { messages?: { ID: string }[] };
    const id = messages?.[0]?.ID;
    if (id) {
      const { HTML } = (await (await fetch(`${mailUrl()}/api/v1/message/${id}`)).json()) as { HTML: string };
      const link = /href="([^"]*token_hash=[^"]*)"/.exec(HTML)?.[1];
      if (link) return link.replaceAll("&amp;", "&");
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No email with a token link arrived for ${email}`);
}

// ---- workflows (engine Task 13)

// Two runs of a client's published workflow, as the engine leaves them: one failed, one waiting a day (never due during a run), each for a
// contact of its own, both at the version's first step (so a newer version that keeps that step can take them). Removed with the client.
export async function seedWorkflowRuns(clientId: number, workflowName: string): Promise<void> {
  const admin = adminClient();
  const workflow = must(await admin.from("workflows").select("id, current_version_id").eq("client_id", clientId).eq("name", workflowName).single(), "find the workflow");
  if (workflow.current_version_id === null) throw new Error(`${workflowName} is not published`);
  const version = must(await admin.from("workflow_versions").select("definition").eq("id", workflow.current_version_id).single(), "read the version");
  const first = (version.definition as { nodes?: { id: string }[] }).nodes?.[0]?.id ?? null;
  const contacts = must(await admin.from("contacts").insert([{ client_id: clientId, first_name: "Failed" }, { client_id: clientId, first_name: "Waiting" }]).select("id, first_name"), "add the contacts");
  const runs = contacts.map((contact) => ({
    client_id: clientId,
    workflow_id: workflow.id,
    version_id: workflow.current_version_id,
    contact_id: contact.id,
    subject_type: "contact",
    subject_id: contact.id,
    node_id: first,
    status: contact.first_name === "Failed" ? "failed" : "active",
    error_code: contact.first_name === "Failed" ? "TRANSIENT" : null,
    next_run_at: contact.first_name === "Failed" ? null : new Date(Date.now() + 86_400_000).toISOString(),
  }));
  must(await admin.from("enrollments").insert(runs).select("id"), "add the runs");
}

// ---- the run log (engine Task 14; Task 16 reuses seedFailedRuns, EF45)

type Definition = { nodes?: { id: string; type?: string; kind?: string; paths?: { id: string }[] }[] };

async function liveVersion(admin: ReturnType<typeof adminClient>, workflowId: number) {
  const workflow = must(await admin.from("workflows").select("id, client_id, current_version_id").eq("id", workflowId).single(), "find the workflow");
  if (workflow.current_version_id === null) throw new Error(`workflow ${workflowId} is not published`);
  const version = must(await admin.from("workflow_versions").select("id, version, definition").eq("id", workflow.current_version_id).single(), "read the version");
  return { workflow, version, nodes: (version.definition as Definition).nodes ?? [] };
}

// A workflow named `name` with version 1 published (a "Contact created" trigger, or with `trigger: "manual"` a "Started from a contact" one,
// then one tag step), as workflow_publish leaves one, so seedFailedRuns has a live version to put runs on. Off unless `enabled` (no event
// starts it during a run then: the local engine tick has no address to call); `needs` is the version's connection providers. Removed with
// the client.
export async function seedPublishedWorkflow(
  clientId: number,
  name: string,
  { enabled = false, needs = [] as string[], trigger = "contact.created" as "contact.created" | "manual" } = {},
): Promise<number> {
  const admin = adminClient();
  const definition = {
    schema: 1,
    triggers: [trigger === "manual" ? { id: "t_manual01", kind: "manual", params: {} } : { id: "t_created1", kind: "contact.created", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "lead" } }],
  };
  const workflow = must(await admin.from("workflows").insert({ client_id: clientId, name, draft: definition, enabled }).select("id").single(), "make the workflow");
  const version = must(
    await admin.from("workflow_versions").insert({ client_id: clientId, workflow_id: workflow.id, version: 1, definition, needs }).select("id").single(),
    "publish the workflow",
  );
  must(await admin.from("workflows").update({ current_version_id: version.id, trigger_kinds: [trigger] }).eq("id", workflow.id).select("id"), "make the version live");
  return workflow.id;
}

// Puts a workflow in Deleted, or takes it out again, as workflow_delete and workflow_restore leave its row (final review C-I1: a counsel
// hold must outlive the trash). The workflow must be off.
export async function setWorkflowDeleted(workflowId: number, deleted: boolean): Promise<void> {
  must(await adminClient().from("workflows").update({ deleted_at: deleted ? new Date().toISOString() : null }).eq("id", workflowId).select("id"), "move the workflow");
}

// The workflow ids the client's counsel holds name, as the send gate reads them ([] before the first save).
export async function heldWorkflowIds(clientId: number): Promise<number[]> {
  const { data, error } = await adminClient().from("messaging_settings").select("holds").eq("client_id", clientId).maybeSingle();
  if (error) throw new Error(`could not read the holds: ${error.code}`);
  const workflows = (data?.holds as { workflows?: unknown } | undefined)?.workflows;
  return Array.isArray(workflows) ? (workflows as number[]) : [];
}

// A saved list named `name` of `n` new contacts ("<name> 1" …) tagged for it, the first `agreed` of whom agreed to marketing texts (Task 77).
// Returns their ids in order. Removed with the client.
export async function seedBulkList(clientId: number, name: string, n: number, agreed = 0): Promise<number[]> {
  const admin = adminClient();
  const tag = `list-${randomBytes(4).toString("hex")}`;
  const contacts = must(
    await admin.from("contacts").insert(Array.from({ length: n }, (_, i) => ({ client_id: clientId, first_name: name, last_name: String(i + 1), tags: [tag] }))).select("id").order("id"),
    "add the contacts",
  );
  must(await admin.from("segments").insert({ client_id: clientId, name, filter: { all: [{ field: "tags", op: "contains", value: tag }] } }).select("id"), "save the list");
  if (agreed > 0) {
    const consents = contacts.slice(0, agreed).map((c) => ({ client_id: clientId, contact_id: c.id, channel: "sms", purpose: "marketing", status: "granted", source: "test" }));
    must(await admin.from("consents").insert(consents).select("id"), "record the consents");
  }
  return contacts.map((c) => c.id);
}

// How many bulk adds a workflow has (Task 77), as the database holds them.
export async function countBulkAdds(workflowId: number): Promise<number> {
  const { count, error } = await adminClient().from("enrollment_jobs").select("id", { count: "exact", head: true }).eq("workflow_id", workflowId);
  if (error) throw new Error(`could not count the bulk adds: ${error.code}`);
  return count ?? 0;
}

// A live run of a published workflow for a contact, waiting a day at its first step (never due during a run). Removed with the client.
export async function seedLiveRun(workflowId: number, contactId: number): Promise<void> {
  const admin = adminClient();
  const { workflow, nodes } = await liveVersion(admin, workflowId);
  const run = {
    client_id: workflow.client_id,
    workflow_id: workflowId,
    version_id: workflow.current_version_id,
    contact_id: contactId,
    subject_type: "contact",
    subject_id: contactId,
    node_id: nodes[0]?.id ?? null,
    next_run_at: new Date(Date.now() + 86_400_000).toISOString(),
  };
  must(await admin.from("enrollments").insert(run).select("id"), "add the run");
}

// Task 23: the client's installed "Speed to lead" switched on, and a contact ("Rita Replies") whose run of it waits for a reply after the
// first email and text, as the engine leaves it (Task 100b: the second call task 30 minutes away). Returns the contact's id. Removed with
// the client.
export async function seedReplyWait(clientId: number): Promise<number> {
  const admin = adminClient();
  const workflow = must(await admin.from("workflows").select("id, current_version_id").eq("client_id", clientId).eq("key", "speed_to_lead").single(), "find Speed to lead");
  must(await admin.from("workflows").update({ enabled: true, enabled_at: new Date().toISOString() }).eq("id", workflow.id).select("id"), "switch it on");
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Rita", last_name: "Replies", email: "rita@example.test" }).select("id").single(), "add the contact");
  const timeout = new Date(Date.now() + 30 * 60_000).toISOString();
  must(
    await admin
      .from("enrollments")
      .insert({
        client_id: clientId,
        workflow_id: workflow.id,
        version_id: workflow.current_version_id,
        contact_id: contact.id,
        subject_type: "contact",
        subject_id: contact.id,
        node_id: "n_wait01",
        next_run_at: timeout,
        wait: { node: "n_wait01", event: "message.replied", timeout_at: timeout },
      })
      .select("id"),
    "add the run",
  );
  return contact.id;
}

// The client's connection to `provider` in `status` ("invalid": the provider refused its credentials), as the engine leaves one. No secret.
// Removed with the client.
export async function seedConnection(clientId: number, provider: string, status: "pending" | "connected" | "invalid"): Promise<void> {
  must(await adminClient().from("connections").insert({ client_id: clientId, provider, status }).select("id"), "add the connection");
}

// A Business Profile location of the client with Google's own rating and count, and its reviews as the 30-minute poll stores them (engine
// Task 31): `daysAgo` is when each was written. Removed with the client.
export async function seedReviews(
  clientId: number,
  location: { ref: string; title: string; average: number; total: number },
  reviews: { id: string; name: string; stars: number; comment: string; daysAgo: number }[],
): Promise<void> {
  const admin = adminClient();
  must(
    await admin
      .from("review_locations")
      .upsert(
        { client_id: clientId, location_ref: location.ref, title: location.title, average_rating: location.average, total_reviews: location.total, polled_at: new Date().toISOString(), next_poll_at: new Date(Date.now() + 30 * 60_000).toISOString() },
        { onConflict: "client_id,location_ref" },
      )
      .select("id"),
    "add the location",
  );
  const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  must(
    await admin
      .from("reviews")
      .insert(reviews.map((r) => ({ client_id: clientId, location_ref: location.ref, review_ref: `${location.ref}/reviews/${r.id}`, rating: r.stars, reviewer_name: r.name, comment: r.comment, reviewed_at: at(r.daysAgo), review_updated_at: at(r.daysAgo) })))
      .select("id"),
    "add the reviews",
  );
}

// A contact of the client, as the contacts page would add it. Removed with the client.
export async function addContact(clientId: number, firstName: string, lastName: string, email: string | null = null): Promise<number> {
  const admin = adminClient();
  return must(await admin.from("contacts").insert({ client_id: clientId, first_name: firstName, last_name: lastName, email }).select("id").single(), "add the contact").id;
}

// `n` failed runs of a published workflow, as the engine leaves them (a step that kept failing: TRANSIENT), each for a contact of its own
// ("Failed run 1" …), at the live version's first step. Removed with the client.
export async function seedFailedRuns(clientId: number, workflowId: number, n: number): Promise<number[]> {
  const admin = adminClient();
  const { workflow, nodes } = await liveVersion(admin, workflowId);
  const contacts = must(
    await admin.from("contacts").insert(Array.from({ length: n }, (_, i) => ({ client_id: clientId, first_name: "Failed run", last_name: String(i + 1) }))).select("id"),
    "add the contacts",
  );
  const runs = contacts.map((contact) => ({
    client_id: clientId,
    workflow_id: workflowId,
    version_id: workflow.current_version_id,
    contact_id: contact.id,
    subject_type: "contact",
    subject_id: contact.id,
    node_id: nodes[0]?.id ?? null,
    status: "failed",
    error_code: "TRANSIENT",
  }));
  return must(await admin.from("enrollments").insert(runs).select("id"), "add the runs").map((run) => run.id);
}

// Adds a tag to a contact the way any write does: the database's capture trigger queues the event a "Tag added" trigger starts on.
export async function tagContact(contactId: number, tag: string): Promise<void> {
  const admin = adminClient();
  const contact = must(await admin.from("contacts").select("tags").eq("id", contactId).single(), "read the contact");
  must(await admin.from("contacts").update({ tags: [...contact.tags, tag] }).eq("id", contactId).select("id"), "tag the contact");
}

// The A/B split of a published workflow, as the engine leaves its history (Task 75): `perPath[i]` runs that took path i, each for a contact of
// its own ("Split run 1" …) with one branch line at the split step, and one test run whose line must never count. Removed with the client.
export async function seedSplitLines(workflowId: number, perPath: number[]): Promise<void> {
  const admin = adminClient();
  const { workflow, version, nodes } = await liveVersion(admin, workflowId);
  const split = nodes.find((node) => node.type === "split");
  if (!split) throw new Error("the live version has no split");
  const pathIds = split.paths?.map((path) => path.id) ?? [];
  if (pathIds.length < perPath.length) throw new Error("the split has fewer paths than counts");
  const took = [...perPath.flatMap((n, path) => Array.from({ length: n }, () => path)), 0]; // the last is the test run, on path 0
  const contacts = must(
    await admin.from("contacts").insert(took.map((_, i) => ({ client_id: workflow.client_id, first_name: "Split run", last_name: String(i + 1) }))).select("id").order("id"),
    "add the contacts",
  );
  const runs = must(
    await admin
      .from("enrollments")
      .insert(
        contacts.map((contact, i) => ({
          client_id: workflow.client_id,
          workflow_id: workflowId,
          version_id: i === took.length - 1 ? null : version.id,
          contact_id: contact.id,
          subject_type: "contact",
          subject_id: contact.id,
          status: "completed",
          test: i === took.length - 1,
        })),
      )
      .select("id, test")
      .order("id"),
    "add the runs",
  );
  must(
    await admin
      .from("enrollment_events")
      .insert(runs.map((run, i) => ({ client_id: workflow.client_id, enrollment_id: run.id, workflow_id: workflowId, version: version.version, node_id: split.id, kind: "branch", detail: { branch: took[i]!, path: pathIds[took[i]!]!, split: true }, test: run.test })))
      .select("id"),
    "add the split lines",
  );
}

// What the engine tick does first (Task 10): match the queued events to workflows, so runs start. No step runs.
export async function matchEvents(): Promise<void> {
  const admin = adminClient();
  for (let round = 0; round < 40; round++) {
    const { read } = must(await admin.rpc("engine_match_round", { p_limit: 50 }), "match the events") as { read: number };
    if (read < 50) return;
  }
}

// Two step results on a contact's run of a workflow, as the executor writes them: the live version's email step held for quiet hours,
// and its first step done. Returns the email step's id.
export async function seedStepResults(workflowId: number, contactId: number): Promise<string> {
  const admin = adminClient();
  const { workflow, version, nodes } = await liveVersion(admin, workflowId);
  const email = nodes.find((node) => node.kind === "send_email");
  if (!email) throw new Error("the live version has no email step");
  const run = must(await admin.from("enrollments").select("id").eq("workflow_id", workflowId).eq("contact_id", contactId).eq("test", false).limit(1).single(), "find the run");
  const line = { client_id: workflow.client_id, enrollment_id: run.id, workflow_id: workflowId, version: version.version };
  const until = new Date(Date.now() + 86_400_000).toISOString();
  must(
    await admin
      .from("enrollment_events")
      .insert([
        { ...line, node_id: nodes[0]!.id, kind: "step_done", detail: {} },
        { ...line, node_id: email.id, kind: "held", reason_code: "QUIET_HOURS", detail: { until } },
      ])
      .select("id"),
    "add the step results",
  );
  return email.id;
}

// Task 22: one contact with two deals (in the client's first stage) and an appointment on each, plus an upcoming appointment of the
// contact's own, all booked by hand. Removed with the client.
export async function seedAppointments(clientId: number): Promise<{ contactId: number; deals: [number, number] }> {
  const admin = adminClient();
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Nora", last_name: "Appointments" }).select("id").single(), "add the contact");
  const stage = must(await admin.from("pipeline_stages").select("id, pipeline_id").eq("client_id", clientId).order("position").order("id").limit(1).single(), "find a stage");
  const deal = (name: string) => ({ client_id: clientId, pipeline_id: stage.pipeline_id, stage_id: stage.id, contact_id: contact.id, name });
  const [first, second] = must(await admin.from("opportunities").insert([deal("Furnace repair"), deal("AC install")]).select("id").order("id"), "make the deals");
  const at = (days: number, hours = 0) => new Date(Date.now() + days * 86_400_000 + hours * 3_600_000).toISOString();
  const visit = (title: string, days: number, opportunityId: number | null) => ({
    client_id: clientId,
    contact_id: contact.id,
    opportunity_id: opportunityId,
    title,
    starts_at: at(days),
    ends_at: at(days, 1),
    status: "booked",
  });
  must(
    await admin.from("appointments").insert([visit("Tune-up visit", 2, null), visit("Furnace repair visit", 3, first!.id), visit("AC install visit", 4, second!.id)]).select("id"),
    "book the appointments",
  );
  return { contactId: contact.id, deals: [first!.id, second!.id] };
}

// ---- calls (engine Task 83)

// A missed call with a voicemail on the client's first number, from a new contact, as the voice route records it (call_record, service
// role). Returns the contact's and the call's ids.
export async function seedVoicemail(clientId: number, recordingSid: string, seconds: number): Promise<{ contactId: number; callId: number }> {
  const admin = adminClient();
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Vi", phone: "+12125550199" }).select("id").single(), "make a contact");
  const phone = must(await admin.from("phone_numbers").select("id").eq("client_id", clientId).order("id").limit(1).single(), "find the number");
  const call = {
    provider: "twilio",
    provider_call_id: `CA${randomBytes(16).toString("hex")}`,
    direction: "in",
    contact_id: contact.id,
    phone_number_id: phone.id,
    started_at: new Date(Date.now() - 120_000).toISOString(),
    answered: false,
    duration_seconds: 50,
    voicemail_ref: recordingSid,
    voicemail_seconds: seconds,
  };
  const callId = must(await admin.rpc("call_record", { p_client_id: clientId, p_call: call }), "record the call");
  return { contactId: contact.id, callId };
}

// ---- texts (Task 102)

// A customer's text to the client, stored as the inbound route stores it (service role); the database writes its timeline line.
export async function seedInboundText(clientId: number, contactId: number, body: string): Promise<void> {
  const text = { client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SM${randomBytes(16).toString("hex")}`, body };
  must(await adminClient().from("messages").insert(text).select("id"), "store the text");
}

// ---- payments (engine Task 24)

// One contact with two deals in the client's first pipeline (its first stage), and one open manual invoice on each deal, made as server
// code makes them (the service role). Returns the ids and the invoices' numbers (INV-0001 and INV-0002: numbered per client, EN158).
export async function seedInvoicedDeals(clientId: number): Promise<{ contactId: number; deals: [number, number]; numbers: [string, string] }> {
  const admin = adminClient();
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Pia", last_name: "Payments" }).select("id").single(), "add the contact");
  const stage = must(await admin.from("pipeline_stages").select("id, pipeline_id").eq("client_id", clientId).eq("kind", "open").order("position").order("id").limit(1).single(), "find a stage");
  const deal = (name: string) => ({ client_id: clientId, pipeline_id: stage.pipeline_id, stage_id: stage.id, contact_id: contact.id, name });
  const [first, second] = must(await admin.from("opportunities").insert([deal("Furnace repair"), deal("AC install")]).select("id").order("id"), "make the deals");
  const invoice = (opportunity_id: number, description: string, total_cents: number) => ({
    client_id: clientId, contact_id: contact.id, opportunity_id, provider: "manual", status: "open", total_cents, description,
  });
  const [a, b] = must(
    await admin.from("invoices").insert([invoice(first!.id, "Furnace repair", 125_000), invoice(second!.id, "AC install", 80_000)]).select("number").order("id"),
    "make the invoices",
  );
  return { contactId: contact.id, deals: [first!.id, second!.id], numbers: [a!.number!, b!.number!] };
}

// The client's saved default payment provider, or null with no row yet.
export async function paymentDefault(clientId: number): Promise<string | null> {
  const { data, error } = await adminClient().from("payment_settings").select("default_provider").eq("client_id", clientId).maybeSingle();
  if (error) throw error;
  return data?.default_provider ?? null;
}

// Task 41: an open payment link of `cents` on a provider, kept under the provider's reference (as a link step keeps it).
export async function seedProviderInvoice(clientId: number, provider: string, ref: string, cents: number, description: string): Promise<number> {
  const row = { client_id: clientId, provider, provider_invoice_id: ref, kind: "payment_link", status: "open", total_cents: cents, description };
  return must(await adminClient().from("invoices").insert(row).select("id").single(), "make the invoice").id;
}

// A provider's payment of `cents`, paid now, as payment_record keeps it (no invoice): what HQ's "Collected for clients this month" counts.
export async function seedPayment(clientId: number, cents: number): Promise<void> {
  const payment = { client_id: clientId, provider: "stripe", provider_payment_id: `pi_${randomBytes(8).toString("hex")}`, amount_cents: cents, status: "succeeded", method: "card", paid_at: new Date().toISOString() };
  must(await adminClient().from("payments").insert(payment).select("id").single(), "record a payment");
}

// Task 26: a client's own Stripe account, connected (the OAuth page itself is Stripe's, so the spec writes the row the callback writes), and
// a Google connection with its refresh token in Vault, for Disconnect.
export async function connectStripeAccount(clientId: number, account: string) {
  must(await adminClient().from("connections").upsert({ client_id: clientId, provider: "stripe", status: "connected", account_ref: account, scopes: ["read_write"] }, { onConflict: "client_id,provider" }).select("id"), "connect Stripe");
}
export async function connectGoogleWithToken(clientId: number, refreshToken: string) {
  const admin = adminClient();
  must(await admin.from("connections").upsert({ client_id: clientId, provider: "google", status: "connected", account_ref: "owner@e2e-payments.example.test", vault_secret_name: `conn_google_${clientId}`, scopes: [] }, { onConflict: "client_id,provider" }).select("id"), "connect Google");
  const { error } = await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: `conn_google_${clientId}`, p_secret: refreshToken });
  if (error) throw error;
}
export async function connectionOf(clientId: number, provider: string) {
  const { data, error } = await adminClient().from("connections").select("status").eq("client_id", clientId).eq("provider", provider).maybeSingle();
  if (error) throw error;
  return data;
}

// Task 34a: a funding deal at Closing with a contact and a client fee line of 10% of `baseCents` (written as deal_mark_funded leaves it),
// for "Invoice this fee".
export async function seedFeeDeal(clientId: number, baseCents: number): Promise<{ dealId: number; contactId: number }> {
  const admin = adminClient();
  const pipeline = must(await admin.from("pipelines").select("id").match({ client_id: clientId, key: "business_funding" }).single(), "find the business funding pipeline");
  const stage = must(await admin.from("pipeline_stages").select("id").match({ pipeline_id: pipeline.id, key: "closing" }).single(), "find the Closing stage");
  const contactId = await addContact(clientId, "Fern", "Fee", "fern.fee@example.test");
  const deal = must(
    await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contactId, name: "Fee deal" }).select("id").single(),
    "make the deal",
  );
  // FX-0 fix round 1 (M1): the fee line rests on the client's fee consent, or it is not invoiced
  const consent = await seedFeeConsent(clientId, deal.id, { fee_bp: 1000, fee_basis: "net_disbursed" });
  must(await admin.from("deal_fees").insert({ client_id: clientId, opportunity_id: deal.id, base_cents: baseCents, rate_bp: 1000, authorization_id: consent }).select("id").single(), "make the fee line");
  return { dealId: deal.id, contactId };
}

// Task 32: a workflow on for `clientId` whose first step waits for an owner's or admin's approval of the draft "reply", then emails it, and
// the contact's run waiting there with `draft` written, as the engine leaves it. Returns the run's id. Removed with the client.
export async function seedApprovalWait(clientId: number, contactId: number, draft: string): Promise<number> {
  const admin = adminClient();
  const definition = {
    schema: 1,
    triggers: [{ id: "t_manual01", kind: "manual", params: {} }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [
      { id: "n_appr0001", type: "approval", approver: { role: "owner_or_admin" }, reviews: ["reply"], timeout_hours: 72, on_timeout: [] },
      { id: "n_mail0001", type: "action", kind: "send_email", params: { subject: "Thanks", body: "{{draft.reply}}" }, purpose: "transactional" },
    ],
  };
  const workflow = must(await admin.from("workflows").insert({ client_id: clientId, name: "Reply with approval", draft: definition, enabled: true }).select("id").single(), "make the workflow");
  const version = must(await admin.from("workflow_versions").insert({ client_id: clientId, workflow_id: workflow.id, version: 1, definition }).select("id").single(), "publish it");
  must(await admin.from("workflows").update({ current_version_id: version.id, trigger_kinds: ["manual"] }).eq("id", workflow.id).select("id"), "make the version live");
  const timeout = new Date(Date.now() + 72 * 3_600_000).toISOString();
  const run = {
    client_id: clientId,
    workflow_id: workflow.id,
    version_id: version.id,
    contact_id: contactId,
    subject_type: "contact",
    subject_id: contactId,
    node_id: "n_appr0001",
    next_run_at: timeout,
    wait: { node: "n_appr0001", event: "approval.decided", timeout_at: timeout, since: new Date().toISOString() },
    vars: { draft_reply: draft },
  };
  return must(await admin.from("enrollments").insert(run).select("id").single(), "add the run").id;
}

// A run's wait and vars (Task 32: what a decision wrote).
export async function runWaitAndVars(runId: number): Promise<{ wait: Record<string, unknown>; vars: Record<string, unknown> }> {
  const row = must(await adminClient().from("enrollments").select("wait, vars").eq("id", runId).single(), "read the run");
  return { wait: row.wait as Record<string, unknown>, vars: row.vars as Record<string, unknown> };
}

// ---- the partner portal (Task 94a)

// The client sends its email through Resend (the mock's account `key`, From `from` on a domain the mock holds as verified), as an owner
// connecting Resend on the Connections card would leave it.
export async function seedEmailSender(clientId: number, resend: { key: string; from: string }): Promise<void> {
  const admin = adminClient();
  const name = `conn_resend_${clientId}`; // the name connectResend gives it (connection_secret_name_check)
  const { error } = await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: name, p_secret: resend.key });
  if (error) throw error;
  must(await admin.from("connections").upsert({ client_id: clientId, provider: "resend", status: "connected", account_ref: resend.from, vault_secret_name: name }, { onConflict: "client_id,provider" }).select("id"), "connect Resend");
  must(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "send email through Resend");
}

// Forgets the partner sign-in tries (10 per address per 15 minutes), so a run soon after another one starts clean.
export async function clearPartnerSignInTries(): Promise<void> {
  must(await adminClient().from("partner_sign_in_tries").delete().gte("id", 0).select("id"), "clear the partner sign-in tries");
}

// Task 94b: a contact the client already has, for a partner to refer again (a claim).
export async function seedKnownContact(clientId: number, email: string): Promise<number> {
  return must(await adminClient().from("contacts").insert({ client_id: clientId, first_name: "Known", last_name: "Owner", email }).select("id").single(), "make a contact").id;
}

// Task 94b: every deal of the client gets this value, so a page can be checked for it (acceptance 9).
export async function setDealValues(clientId: number, cents: number): Promise<void> {
  must(await adminClient().from("opportunities").update({ value_cents: cents }).eq("client_id", clientId).select("id"), "set the deal values");
}

// Task 33: the AI add-on on the client's billing (null takes it away) and this month's AI use, in cents, as the engine records it.
export async function setAiAddon(clientId: number, tier: "growth" | "unlimited" | null, usedCents = 0): Promise<void> {
  const admin = adminClient();
  must(await admin.from("client_billing").upsert({ client_id: clientId, ai_addon: tier }, { onConflict: "client_id" }).select("client_id"), "set the AI add-on");
  // the month in the client's zone (createPackClient makes clients in America/Chicago), as ai_usage_add keys it
  const month = `${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit" }).format(new Date())}-01`;
  must(await admin.from("ai_usage").upsert({ client_id: clientId, month, cost_microcents: usedCents * 1_000_000, calls: 1 }, { onConflict: "client_id,month" }).select("client_id"), "set this month's AI use");
}

/** A workflow folder at the top (Task 92-10a, C70: a client with folders and no workflow). */
export async function seedWorkflowFolder(clientId: number, name: string): Promise<number> {
  return must(await adminClient().from("workflow_folders").insert({ client_id: clientId, name }).select("id").single(), `make the folder ${name}`).id;
}

/** The id of the client's workflow made from a pack template, by its key. */
export async function workflowIdByKey(clientId: number, key: string): Promise<number> {
  return must(await adminClient().from("workflows").select("id").eq("client_id", clientId).eq("key", key).single(), `find the ${key} workflow`).id;
}

/** A finished run of a review workflow (Task 31b: the review is the run's subject, no contact), with its review: 5 of 5, today. */
export async function seedReviewRun(clientId: number, workflowId: number): Promise<void> {
  const admin = adminClient();
  const { version } = await liveVersion(admin, workflowId);
  const ref = `accounts/1/locations/${clientId}`;
  must(await admin.from("review_locations").upsert({ client_id: clientId, location_ref: ref, title: "Main St" }, { onConflict: "client_id,location_ref" }).select("client_id"), "add the location");
  const review = must(
    await admin.from("reviews").insert({ client_id: clientId, location_ref: ref, review_ref: `${ref}/reviews/e2e-${Date.now()}`, rating: 5, reviewed_at: new Date().toISOString() }).select("id").single(),
    "add the review",
  );
  must(
    await admin
      .from("enrollments")
      .insert({ client_id: clientId, workflow_id: workflowId, version_id: version.id, subject_type: "review", subject_id: review.id, node_id: null, status: "completed" })
      .select("id"),
    "add the run",
  );
}

// Task 94d: a referral from the partner (by name) whose deal's fee is paid, the way a money holder or a paid invoice marks it: a contact, a
// deal in the program's first pipeline worth `valueCents`, the referral, and a fee of 10% of `baseCents` moved to invoiced, then paid. The
// fee trigger then makes the partner's commission line. Returns the deal's id.
export async function seedPaidReferralFee(clientId: number, partnerName: string, business: string, baseCents: number, valueCents: number): Promise<number> {
  const db = adminClient();
  const partner = must(await db.from("partners").select("id").eq("client_id", clientId).eq("name", partnerName).single(), "find the partner");
  const stage = must(
    await db.from("pipeline_stages").select("id, pipeline_id, pipelines!inner(key)").eq("client_id", clientId).eq("pipelines.key", "business_funding").eq("key", "closing").single(),
    "find the closing stage",
  );
  const contact = must(await db.from("contacts").insert({ client_id: clientId, first_name: "Owner", last_name: business, email: `owner-${randomUUID().slice(0, 8)}@example.test` }).select("id").single(), "make a contact");
  const deal = must(
    await db.from("opportunities").insert({ client_id: clientId, pipeline_id: stage.pipeline_id, stage_id: stage.id, contact_id: contact.id, name: business, value_cents: valueCents }).select("id").single(),
    "make a deal",
  );
  must(
    await db
      .from("referrals")
      .insert({ client_id: clientId, partner_id: partner.id, source: "form", contact_id: contact.id, opportunity_id: deal.id, first_name: "Owner", last_name: "One", business_name: business, purpose: "Equipment", outcome: "created", consent_version: "v2", consent_sha256: "a".repeat(64) })
      .select("id"),
    "make the referral",
  );
  const fee = must(await db.from("deal_fees").insert({ client_id: clientId, opportunity_id: deal.id, base_cents: baseCents, rate_bp: 1000 }).select("id, amount_cents").single(), "make the fee");
  must(await db.from("deal_fees").update({ status: "invoiced" }).eq("id", fee.id).select("id"), "invoice the fee");
  const today = new Date().toISOString().slice(0, 10);
  must(await db.from("deal_fees").update({ status: "paid", paid_on: today, paid_cents: fee.amount_cents }).eq("id", fee.id).select("id"), "pay the fee");
  return deal.id;
}

// Task 91: a month of results for a client (one superuser statement, rows no API role writes: payments with their effects, messages of
// runs, audit lines). `month` and `before` are "YYYY-MM"; every row is made on the 10th at 10 AM Chicago time (15:00Z). In `month`:
// leads Google Ads ×3, Website form ×2, no source ×1; a paid invoice of $1,250 on a Google Ads lead's deal, paid after its workflow's
// reminder text went (recovered), an installment of $400 paid on a split invoice of a Website form lead; four texts and two emails sent by a workflow,
// one text by a missed-call workflow; two review replies (one by a workflow); one approval; two bookings through Calendly. In `before`:
// Google Ads ×2 and one text.
export async function seedMonthlyResults(clientId: number, month: string, before: string): Promise<void> {
  const at = (m: string) => `'${m}-10 15:00Z'::timestamptz`;
  superuser(`do $$
declare
  c bigint := ${Number(clientId)};
  v_agency bigint;
  v_pipe bigint;
  v_stage bigint;
  v_wf bigint;
  v_tb bigint;
  v_ver bigint;
  v_tbver bigint;
  k bigint;
  d bigint;
  i bigint;
  r bigint;
begin
  select agency_id into v_agency from public.clients where id = c;
  select p.id, s.id into v_pipe, v_stage from public.pipelines p join public.pipeline_stages s on s.pipeline_id = p.id and s.kind = 'open'
    where p.client_id = c order by p.position, p.id, s.position limit 1;
  insert into public.workflows (client_id, name, draft, trigger_kinds) values (c, 'E2E results follow-up', '{}', array['contact.created']) returning id into v_wf;
  insert into public.workflows (client_id, name, draft, trigger_kinds) values (c, 'E2E results text back', '{}', array['call.missed']) returning id into v_tb;
  insert into public.workflow_versions (client_id, workflow_id, version, definition) values (c, v_wf, 1, '{"schema": 1, "triggers": [], "settings": {}, "goals": [], "nodes": []}') returning id into v_ver;
  insert into public.workflow_versions (client_id, workflow_id, version, definition) values (c, v_tb, 1, '{"schema": 1, "triggers": [], "settings": {}, "goals": [], "nodes": []}') returning id into v_tbver;
  insert into public.contacts (client_id, first_name, last_name, source, created_at)
    select c, 'Lead', 'Number ' || g, case when g <= 3 then 'Google Ads' when g <= 5 then 'Website form' end, ${at(month)} from generate_series(1, 6) g;
  insert into public.contacts (client_id, first_name, last_name, source, created_at) select c, 'Earlier', 'Lead ' || g, 'Google Ads', ${at(before)} from generate_series(1, 2) g;
  -- a paid invoice on a Google Ads lead's deal, while a workflow ran for it
  select id into k from public.contacts where client_id = c and last_name = 'Number 1';
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name, value_cents) values (c, v_pipe, v_stage, k, 'E2E results job', 125000) returning id into d;
  insert into public.invoices (client_id, contact_id, opportunity_id, provider, status, total_cents, description, created_at) values (c, k, d, 'manual', 'open', 125000, 'Furnace repair', ${at(month)} - interval '3 days') returning id into i;
  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id) values (c, v_wf, v_ver, k, 'invoice', i) returning id into r;
  -- made 3 days before, its reminder went an hour before the payment (EN227, EN228: a reminder went first, not at once)
  insert into public.messages (client_id, contact_id, enrollment_id, channel, direction, purpose, status, created_at)
    values (c, k, r, 'sms', 'out', 'transactional', 'sent', ${at(month)} - interval '1 hour');
  insert into public.payments (client_id, invoice_id, provider, provider_payment_id, amount_cents, status, paid_at) values (c, i, 'manual', 'e2e-results-' || i, 125000, 'succeeded', ${at(month)}) returning id into r;
  perform private.payment_effects(r, null, 0, null);
  -- a split invoice of a Website form lead: its first installment paid
  select id into k from public.contacts where client_id = c and last_name = 'Number 4';
  insert into public.invoices (client_id, contact_id, provider, status, total_cents, description) values (c, k, 'manual', 'open', 100000, 'New system') returning id into i;
  insert into public.invoices (client_id, contact_id, provider, status, total_cents, description, installment_of, installment_seq)
    values (c, k, 'manual', 'open', 40000, 'Deposit', i, 1), (c, k, 'manual', 'open', 60000, 'Payment 2 of 2', i, 2);
  select id into i from public.invoices where client_id = c and description = 'Deposit';
  insert into public.payments (client_id, invoice_id, provider, provider_payment_id, amount_cents, status, paid_at) values (c, i, 'manual', 'e2e-results-' || i, 40000, 'succeeded', ${at(month)}) returning id into r;
  perform private.payment_effects(r, null, 0, null);
  -- what workflows sent
  select id into k from public.contacts where client_id = c and last_name = 'Number 2';
  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id) values (c, v_wf, v_ver, k, 'contact', k) returning id into r;
  insert into public.messages (client_id, contact_id, enrollment_id, channel, direction, purpose, status, created_at)
    select c, k, r, ch, 'out', 'transactional', st, ${at(month)} from (values ('sms', 'sent'), ('sms', 'sent'), ('sms', 'delivered'), ('sms', 'sent'), ('email', 'sent'), ('email', 'delivered')) v (ch, st);
  insert into public.messages (client_id, contact_id, enrollment_id, channel, direction, purpose, status, created_at) values (c, k, r, 'sms', 'out', 'transactional', 'sent', ${at(before)});
  insert into public.enrollment_events (client_id, enrollment_id, workflow_id, kind, created_at) values (c, r, v_wf, 'approved', ${at(month)});
  insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id) values (c, v_tb, v_tbver, k, 'contact', k) returning id into r;
  insert into public.messages (client_id, contact_id, enrollment_id, channel, direction, purpose, status, created_at) values (c, k, r, 'sms', 'out', 'transactional', 'sent', ${at(month)});
  insert into public.audit_log (agency_id, client_id, action, actor_user_id, created_at)
    values (v_agency, c, 'review.replied', null, ${at(month)}),
           (v_agency, c, 'review.replied', (select m.user_id from public.agency_members m where m.agency_id = v_agency and m.role = 'owner' limit 1), ${at(month)});
  insert into public.appointments (client_id, contact_id, title, starts_at, ends_at, source, created_at)
    values (c, k, 'Tune-up', ${at(month)} + interval '3 days', ${at(month)} + interval '3 days 1 hour', 'calendly', ${at(month)}),
           (c, k, 'Repair', ${at(month)} + interval '4 days', ${at(month)} + interval '4 days 1 hour', 'calendly', ${at(month)});
end $$`);
}

// Task 91: the agency's alert client (whose email account sends the agency's own mail, the monthly results among it). Returns the one it
// replaced, for the spec to put back. `withSender`: the client gets Gmail as its email provider.
export async function setAlertClient(clientId: number | null, withSender = true): Promise<number | null> {
  const db = adminClient();
  const agency = must(await db.from("agencies").select("id, alert_client_id").eq("is_demo", false).limit(1).single(), "find the agency");
  if (clientId !== null && withSender) must(await db.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "give it a sender");
  must(await db.from("agencies").update({ alert_client_id: clientId }).eq("id", agency.id).select("id"), "set the alert client");
  return agency.alert_client_id;
}

// Task 37: a subscription at the client's Stripe account, as the connected-accounts webhook mirrors it (subscription_from_provider), for
// the contact with that email: active, $49.00 a month, renewing in 20 days. Returns the mirrored row's id.
export async function seedSubscription(clientId: number, email: string, providerId: string, description = "Gold membership"): Promise<number> {
  const { data, error } = await adminClient().rpc("subscription_from_provider", {
    p_client_id: clientId, p_provider: "stripe", p_subscription_id: providerId, p_customer_id: "cus_e2e_subscriber", p_email: email, p_status: "active",
    p_description: description, p_amount_cents: 4_900, p_interval: "month", p_interval_count: 1, p_next_charge_at: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    p_trial_ends_at: null as unknown as string, p_cancel_at_period_end: false, p_canceled_at: null as unknown as string,
    p_started_at: new Date(Date.now() - 90 * 86_400_000).toISOString(), p_synced_at: new Date(Date.now() - 60_000).toISOString(), p_amount_varies: false, // Task 37 fix round 1
  });
  if (error) throw error;
  return data as number;
}

// Task R4a-1: a client's conversations as the app stores them (the service role, as handleInboundSms and call_record write): Rosa (owned by
// `ownerEmail`) texted and waits unread; Theo (no owner, tagged new_lead) called and was missed, unread; Uma (no owner, with an email) got
// a team member's email and has nothing unread. The conversations triggers make the three conversations. Removed with the client.
export async function seedConversations(clientId: number, ownerEmail: string): Promise<{ rosa: number; theo: number; uma: number }> {
  const admin = adminClient();
  const owner = await findUserByEmail(admin, ownerEmail);
  if (!owner) throw new Error(`No user ${ownerEmail}`);
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const person = async (first: string, last: string, fields: { phone?: string; email?: string; owner_user_id?: string; tags?: string[] }) =>
    must(await admin.from("contacts").insert({ client_id: clientId, first_name: first, last_name: last, ...fields }).select("id").single(), `add ${first}`).id;
  const uma = await person("Uma", "Emailed", { email: "uma.e2e@example.test" });
  const theo = await person("Theo", "Missed", { phone: "+13125550162", tags: ["new_lead"] });
  const rosa = await person("Rosa", "Inbound", { phone: "+13125550161", owner_user_id: owner.id });
  must(
    await admin
      .from("messages")
      .insert({ client_id: clientId, contact_id: uma, channel: "email", direction: "out", purpose: "transactional", status: "sent", provider: "resend", subject: "Your estimate", body: "Here is the estimate we talked about.", sent_by: owner.id, sent_at: ago(90), created_at: ago(90) })
      .select("id"),
    "email Uma",
  );
  must(
    await admin.from("calls").insert({ client_id: clientId, contact_id: theo, provider: "twilio", provider_call_id: `CAe2e${clientId}`, direction: "in", answered: false, started_at: ago(30), created_at: ago(30) }).select("id"),
    "record Theo's missed call",
  );
  must(
    await admin.from("messages").insert({ client_id: clientId, contact_id: rosa, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SMe2e${clientId}`, body: "Can you come Thursday morning?", created_at: ago(10) }).select("id"),
    "text from Rosa",
  );
  return { rosa, theo, uma };
}

// Task R4a-1 fix round 2: `n` conversations for the Load more test, "Bulk 1" (newest) to "Bulk n", each one text out a minute apart; and a
// new contact who texts now, so the first page gains a row. Removed with the client.
export async function seedBulkConversations(clientId: number, n: number): Promise<void> {
  const admin = adminClient();
  const contacts = must(
    await admin.from("contacts").insert(Array.from({ length: n }, (_, i) => ({ client_id: clientId, first_name: "Bulk", last_name: String(i + 1) }))).select("id, last_name"),
    "add the bulk contacts",
  );
  const at = (i: number) => new Date(Date.now() - (i + 1) * 60_000).toISOString();
  must(
    await admin
      .from("messages")
      .insert(contacts.map((c) => ({ client_id: clientId, contact_id: c.id, channel: "sms", direction: "out", purpose: "transactional", status: "sent", provider: "twilio", body: `Hello ${c.last_name}`, created_at: at(Number(c.last_name) - 1) })))
      .select("id"),
    "text the bulk contacts",
  );
}
export async function textFromNewContact(clientId: number, firstName: string): Promise<void> {
  const admin = adminClient();
  const contact = must(await admin.from("contacts").insert({ client_id: clientId, first_name: firstName, phone: "+13125550169" }).select("id").single(), "add the new contact");
  must(await admin.from("messages").insert({ client_id: clientId, contact_id: contact.id, channel: "sms", direction: "in", status: "received", provider: "twilio", body: "Are you open today?" }).select("id"), "text from the new contact");
}

// Task R4a-2: the composer's client texts through a Twilio connection marked connected (texting on; nothing is sent: the gate refuses Dex's
// text, he never agreed to texts, and Send later is cancelled before it goes) with one number. Dex texted in (the switch starts on Text);
// Cara (a phone and an email) was emailed last (it starts on Email). Both live in a zone where it is afternoon now, so a text scheduled a
// few minutes ahead is never in their quiet hours. Removed with the client.
export async function seedComposer(clientId: number): Promise<{ dex: number; cara: number; number: string }> {
  const admin = adminClient();
  const zones = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
  const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const timezone = zones.find((z) => hourIn(z) >= 12 && hourIn(z) <= 17); // from noon: Sundays open at 12:00 (as C154)
  if (!timezone) throw new Error("no zone is in the afternoon now");
  const number = `+1312555${String(clientId % 10000).padStart(4, "0")}`;
  must(await admin.from("messaging_settings").upsert({ client_id: clientId, sms_provider: "twilio", email_provider: "resend" }, { onConflict: "client_id" }).select("client_id"), "text through Twilio, email through Resend");
  // email on too (fix round 1, M5: Email is off when no email account is connected); no email is sent here
  must(await admin.from("connections").upsert({ client_id: clientId, provider: "resend", status: "connected", account_ref: "hello@composer.example.test" }, { onConflict: "client_id,provider" }).select("id"), "connect Resend");
  must(await admin.from("connections").upsert({ client_id: clientId, provider: "twilio", status: "connected", account_ref: "AC" + "0".repeat(32) }, { onConflict: "client_id,provider" }).select("id"), "connect Twilio");
  must(await admin.from("phone_numbers").insert({ client_id: clientId, provider: "twilio", e164: number, provider_ref: `PN${String(clientId).padStart(32, "0")}` }).select("id"), "add the number");
  const person = async (first: string, last: string, fields: { phone?: string; email?: string }) =>
    must(await admin.from("contacts").insert({ client_id: clientId, first_name: first, last_name: last, timezone, ...fields }).select("id").single(), `add ${first}`).id;
  const dex = await person("Dex", "Texter", { phone: "+13125550171" });
  const cara = await person("Cara", "Both", { phone: "+13125550172", email: "cara.e2e@example.test" });
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  must(
    await admin.from("messages").insert({ client_id: clientId, contact_id: dex, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SMe2ecomposer${clientId}`, body: "Is Friday open?", created_at: ago(5), client_number: number }).select("id"),
    "text from Dex",
  );
  must(
    await admin
      .from("messages")
      .insert({ client_id: clientId, contact_id: cara, channel: "email", direction: "out", purpose: "transactional", status: "sent", provider: "resend", subject: "Your estimate", body: "Here it is.", sent_at: ago(20), created_at: ago(20) })
      .select("id"),
    "email Cara",
  );
  return { dex, cara, number };
}

// Fix round 2 (EN283): in a demo agency's client, Mara (a phone and an email, emailed last), so her conversation opens on Email with Text
// also on. Fix round 3 (EN284): the client's texting approved as the demo seed approves it (demoSendingRules, demo.test.ts's state), and
// Mara agreed to texts and lives where it is afternoon now, so a text meets every gate and is recorded "Demo: not sent". Removed with the
// agency.
export async function seedDemoConversation(clientId: number): Promise<number> {
  const admin = adminClient();
  const zones = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
  const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const timezone = zones.find((z) => hourIn(z) >= 12 && hourIn(z) <= 17); // from noon: Sundays open at 12:00 (as C154)
  if (!timezone) throw new Error("no zone is in the afternoon now");
  must(await admin.from("messaging_settings").upsert({ client_id: clientId, sms_provider: "twilio", a2p_status: "approved", a2p_provider: "twilio" }, { onConflict: "client_id" }).select("client_id"), "approve the demo client's texting");
  const mara = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Mara", last_name: "Demo", phone: "+13125550181", email: "mara.e2e@example.test", timezone }).select("id").single(), "add Mara").id;
  must(
    await admin.from("consents").insert({ client_id: clientId, contact_id: mara, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"),
    "Mara agrees to texts",
  );
  must(
    await admin
      .from("messages")
      .insert({ client_id: clientId, contact_id: mara, channel: "email", direction: "out", purpose: "transactional", status: "demo", provider: "demo", subject: "Your estimate", body: "Here it is." })
      .select("id"),
    "email Mara",
  );
  return mara;
}

// F2-N fix round 1 (Ruling EN968): the client on the funding pack (a demo agency's, so a send is recorded, never sent) and Fay, who texted in
// and never agreed to texts, where it is afternoon now. Removed with the agency.
export async function seedFundingTexter(clientId: number): Promise<number> {
  const admin = adminClient();
  const zones = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
  const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const timezone = zones.find((z) => hourIn(z) >= 12 && hourIn(z) <= 17);
  if (!timezone) throw new Error("no zone is in the afternoon now");
  must(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  const fay = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Fay", last_name: "Funding", phone: "+13125550184", timezone }).select("id").single(), "add Fay").id;
  await seedInboundText(clientId, fay, "Did you get my statements?");
  return fay;
}

// Task R4a-3: four customers for notes, search, bulk actions, export and live updates. Ann, Ben and Cy texted (unread); Dot was emailed (read).
// Nobody owns them. Removed with the client.
export async function seedTeamInbox(clientId: number): Promise<{ ann: number; ben: number; cy: number; dot: number }> {
  const admin = adminClient();
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const person = async (first: string, last: string, fields: { phone?: string; email?: string }) =>
    must(await admin.from("contacts").insert({ client_id: clientId, first_name: first, last_name: last, ...fields }).select("id").single(), `add ${first}`).id;
  const dot = await person("Dot", "Mailed", { email: "dot.e2e@example.test" });
  const cy = await person("Cy", "Thanks", { phone: "+13125550193" });
  const ben = await person("Ben", "Tuesday", { phone: "+13125550192" });
  const ann = await person("Ann", "Rattle", { phone: "+13125550191" });
  must(
    await admin
      .from("messages")
      .insert({ client_id: clientId, contact_id: dot, channel: "email", direction: "out", purpose: "transactional", status: "sent", provider: "resend", subject: "Your visit", body: "See you soon.", sent_at: ago(40), created_at: ago(40) })
      .select("id"),
    "email Dot",
  );
  const text = (contact: number, body: string, minutes: number) => ({
    client_id: clientId, contact_id: contact, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SMe2eteam${contact}`, body, created_at: ago(minutes),
  });
  must(
    await admin.from("messages").insert([text(cy, "Thanks!", 30), text(ben, "Can you come Tuesday?", 20), text(ann, "My furnace makes a rattling noise", 10)]).select("id"),
    "the customers' texts",
  );
  return { ann, ben, cy, dot };
}

// Fix round 4 (M5): the composer's client with its email account connected (Resend, marked connected, as seedComposer leaves it) or not
// (no connection and no email provider), for the test that Email is off with why.
export async function emailConnected(clientId: number, on: boolean): Promise<void> {
  const admin = adminClient();
  if (on) {
    must(await admin.from("messaging_settings").update({ email_provider: "resend" }).eq("client_id", clientId).select("client_id"), "email through Resend");
    must(await admin.from("connections").upsert({ client_id: clientId, provider: "resend", status: "connected", account_ref: "hello@composer.example.test" }, { onConflict: "client_id,provider" }).select("id"), "connect Resend");
    return;
  }
  must(await admin.from("connections").delete().eq("client_id", clientId).eq("provider", "resend").select("id"), "disconnect Resend");
  must(await admin.from("messaging_settings").update({ email_provider: null }).eq("client_id", clientId).select("client_id"), "no email provider");
}

// Task R4b-1: a client calling through its own Twilio account (the mock's), as Connect and "Use these numbers" leave it: the account, its
// Auth Token in Vault, the connection marked connected and one number; and Ann Caller with a phone. Returns Ann's id.
export async function seedCallingClient(clientId: number, account: { sid: string; token: string }, number: string): Promise<number> {
  const admin = adminClient();
  must(await admin.from("messaging_settings").upsert({ client_id: clientId, sms_provider: "twilio", twilio_account_sid: account.sid }, { onConflict: "client_id" }).select("client_id"), "text through Twilio");
  const name = `conn_twilio_${clientId}`; // the name connectTwilio gives it (connection_secret_name_check)
  const { error } = await admin.rpc("connection_secret_store", { p_client_id: clientId, p_name: name, p_secret: account.token });
  if (error) throw new Error(`Could not store the Twilio token: ${error.message}`);
  must(await admin.from("connections").upsert({ client_id: clientId, provider: "twilio", status: "connected", account_ref: account.sid, vault_secret_name: name }, { onConflict: "client_id,provider" }).select("id"), "connect Twilio");
  must(await admin.from("phone_numbers").insert({ client_id: clientId, provider: "twilio", e164: number, provider_ref: `PN${String(clientId).padStart(32, "0")}` }).select("id"), "add the number");
  // where it is afternoon now, so the Call button asks no quiet-hours question (EN313)
  const zones = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const timezone = zones.find((z) => hour(z) >= 12 && hour(z) <= 17)!;
  return must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", last_name: "Caller", phone: "+13125550111", timezone }).select("id").single(), "add Ann").id;
}

// Task R4b-1: a published workflow, on, that tags the contact "booked_by_phone" After a call whose outcome is Booked.
export async function seedOutcomeWorkflow(clientId: number): Promise<void> {
  const admin = adminClient();
  const definition = {
    schema: 1,
    triggers: [{ id: "t_outcome1", kind: "call.outcome", params: { outcome: "booked" } }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_tag00001", type: "action", kind: "add_tag", params: { tag: "booked_by_phone" } }],
  } as unknown as { [key: string]: Json };
  const workflow = must(await admin.from("workflows").insert({ client_id: clientId, name: "Tag a booked call", draft: definition, enabled: true }).select("id").single(), "make the workflow");
  const version = must(await admin.from("workflow_versions").insert({ client_id: clientId, workflow_id: workflow.id, version: 1, definition }).select("id").single(), "publish it");
  must(await admin.from("workflows").update({ current_version_id: version.id, trigger_kinds: ["call.outcome"] }).eq("id", workflow.id).select("id"), "make it current");
}

// Task R4b-1: what the contact page and the inbox read
export async function contactTags(contactId: number): Promise<string[]> {
  return must(await adminClient().from("contacts").select("tags").eq("id", contactId).single(), "read the tags").tags;
}
export async function conversationOf(contactId: number): Promise<number> {
  return must(await adminClient().from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation").id;
}

// Task R4b-2: how a person takes calls (their own call settings row, as My calls saves it); their user id, for the browser's client address
export async function setCallMode(email: string, mode: "phone" | "browser" | "both", cell: string | null): Promise<string> {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (!user) throw new Error(`No user ${email}`);
  must(await admin.from("user_call_settings").upsert({ user_id: user.id, mode, cell_e164: cell }, { onConflict: "user_id" }).select("user_id"), "save the call settings");
  return user.id;
}
// Task R4b-2: an open deal for the contact, in the client's first pipeline and its first stage; the stage's name
export async function seedOpenDeal(clientId: number, contactId: number, name: string): Promise<string> {
  const admin = adminClient();
  const stage = must(
    await admin.from("pipeline_stages").select("id, name, pipeline_id").eq("client_id", clientId).eq("kind", "open").order("pipeline_id").order("position").limit(1).single(),
    "find an open stage",
  );
  must(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: stage.pipeline_id, stage_id: stage.id, contact_id: contactId, name }).select("id"), "add the deal");
  return stage.name;
}

// Task R4b-3: the calling client's number takes calls and records them; `ai` gives the client Stripe's AI add-on (EN217), so a call's
// summary is written (by the Claude stand-in the e2e app server is pointed at)
export async function seedRecordingNumber(clientId: number, ai: boolean): Promise<void> {
  const admin = adminClient();
  must(await admin.from("phone_numbers").update({ voice_on: true, record_calls: true }).eq("client_id", clientId).select("id"), "record the number's calls");
  if (ai) must(await admin.from("client_billing").upsert({ client_id: clientId, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the AI add-on");
}

// C354: whether the app has saved the transcript id Twilio answered with (requestTranscript, after Twilio's answer): Twilio's ready
// callback finds its call by that id only
export async function transcriptIdSaved(transcriptSid: string): Promise<boolean> {
  const { data, error } = await adminClient().from("call_transcripts").select("call_id").eq("transcript_sid", transcriptSid).maybeSingle();
  if (error) throw new Error(`could not read the transcript: ${error.code}`);
  return data !== null;
}

// Task R4c-1: Ann (seedCallingClient) agreed to texts and asked something; the client's texting is A2P approved and `ai` gives it Stripe's
// AI add-on, so Suggest reply shows; `service`: the Messaging Service (in the Twilio mock's account) a text goes through. Returns the
// conversation's id.
export async function seedReplyThread(clientId: number, contactId: number, ai: boolean, service: string | null = null): Promise<number> {
  const admin = adminClient();
  must(
    await admin.from("messaging_settings").update({ a2p_status: "approved", a2p_provider: "twilio", messaging_service_sid: service }).eq("client_id", clientId).select("client_id"),
    "approve texting",
  );
  must(
    await admin.from("consents").insert({ client_id: clientId, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"),
    "Ann agrees to texts",
  );
  must(
    await admin
      .from("messages")
      .insert({ client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SMe2esuggest${contactId}`, body: "Thursday works. Should I clear some space around the unit?" })
      .select("id"),
    "Ann's text",
  );
  if (ai) must(await admin.from("client_billing").upsert({ client_id: clientId, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the AI add-on");
  return must(await admin.from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation").id;
}
// Task R4c-1: how each message out to the contact came from a suggestion, oldest first
// AIO-1 Part B (B2): a client's standing rules as stored, oldest first
export async function aiRules(clientId: number): Promise<{ body: string; status: string; active: boolean; from_edit: boolean }[]> {
  return must(await adminClient().from("ai_rules").select("body, status, active, from_edit").eq("client_id", clientId).order("id"), "read the rules");
}

export async function aiAssists(contactId: number): Promise<(string | null)[]> {
  return must(await adminClient().from("messages").select("ai_assist").eq("contact_id", contactId).eq("direction", "out").order("id"), "read the messages").map((m) => m.ai_assist);
}

// Task R4b-4: a contact (no phone when `phone` is null) with one message in, so it has a conversation; the contact's and the
// conversation's ids
export async function seedThreadWith(clientId: number, first: string, phone: string | null): Promise<{ contactId: number; conversationId: number }> {
  const admin = adminClient();
  const contactId = must(
    await admin.from("contacts").insert({ client_id: clientId, first_name: first, last_name: "Thread", phone, email: phone ? null : `${first.toLowerCase()}.r4b4@example.test` }).select("id").single(),
    `add ${first}`,
  ).id;
  must(
    await admin
      .from("messages")
      .insert(
        phone
          ? { client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SMe2er4b4${contactId}`, body: "Hello there" }
          : { client_id: clientId, contact_id: contactId, channel: "email", direction: "out", purpose: "transactional", status: "sent", provider: "resend", subject: "Hello", body: "Hello there", sent_at: new Date().toISOString() },
      )
      .select("id"),
    `${first}'s message`,
  );
  return { contactId, conversationId: must(await admin.from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation").id };
}
// Task R4b-4: the client's contacts with this phone, oldest first
export async function contactsWithPhone(clientId: number, e164: string): Promise<{ id: number; source: string | null }[]> {
  return must(await adminClient().from("contacts").select("id, source").eq("client_id", clientId).eq("phone", e164).order("id"), "read the contacts");
}
// Task R4b-4: the person's calls out are over (call_start holds a second call while one rang in the last 45 seconds)
export async function endCallsOf(email: string): Promise<void> {
  const admin = adminClient();
  const user = await findUserByEmail(admin, email);
  if (!user) throw new Error(`No user ${email}`);
  must(await admin.from("calls").update({ status: "ended", created_at: new Date(Date.now() - 120_000).toISOString() }).eq("placed_by", user.id).select("id"), "end the calls");
}
// Task R4b-4: the client's Messaging Service in the Twilio mock's account (a bought number joins it)
export async function setMessagingService(clientId: number, service: string): Promise<void> {
  must(await adminClient().from("messaging_settings").update({ messaging_service_sid: service }).eq("client_id", clientId).select("client_id"), "set the Messaging Service");
}
// Task R4b-4: the client's numbers, oldest first: number, name, default
export async function phoneNumbersOf(clientId: number): Promise<{ e164: string; label: string | null; is_default: boolean }[]> {
  return must(await adminClient().from("phone_numbers").select("e164, label, is_default").eq("client_id", clientId).order("created_at").order("id"), "read the numbers");
}
// Task R4b-4: the contact a call was made to
export async function callContact(callId: number): Promise<number | null> {
  return must(await adminClient().from("calls").select("contact_id").eq("id", callId).single(), "read the call").contact_id;
}

// Task R4c-2: `count` suggested replies sent (each with its own nonce) to another contact of the client, toward Auto-pilot's unlock (20)
export async function seedSuggestedSent(clientId: number, count: number): Promise<void> {
  const admin = adminClient();
  const other = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Bo", last_name: "Unlock", phone: `+1312555${String(1000 + count)}` }).select("id").single(), "add Bo").id;
  must(
    await admin
      .from("messages")
      .insert(Array.from({ length: count }, () => ({ client_id: clientId, contact_id: other, channel: "sms", direction: "out", status: "sent", body: "A suggested reply.", ai_assist: "suggested", ai_nonce: randomUUID() })))
      .select("id"),
    "the suggested replies",
  );
}
// Task R4c-2: a text in from the contact, queued for Auto-pilot or auto-suggest at once (as handleInboundSms queues it, without the 60 s wait)
export async function textInQueued(clientId: number, contactId: number, body: string): Promise<void> {
  const admin = adminClient();
  must(
    await admin.from("messages").insert({ client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", provider_id: `SMe2eauto${randomUUID().replaceAll("-", "")}`, body }).select("id"),
    "the text in",
  );
  const { data, error } = await admin.rpc("ai_reply_queue_add", { p_client_id: clientId, p_contact_id: contactId, p_settle_seconds: 0 });
  if (error || data !== true) throw new Error(`Could not queue the text (${error?.code ?? "not queued"})`);
}
// Task R4c-2: how each message out to the contact came about, oldest first
export async function sentMarks(contactId: number): Promise<{ ai_assist: string | null; body: string | null }[]> {
  return must(await adminClient().from("messages").select("ai_assist, body").eq("contact_id", contactId).eq("direction", "out").order("id"), "read the messages");
}

// C600 (rulings EN994, EN998): Ana's invoice email out, stored with its figures as our own funding client's copy keeps them since F2-P, its
// timeline line as message_finish writes one, and her text in with a figure. Returns her id and the conversation's.
export const AMOUNT_TEXTS = { subject: "Invoice INV-7 for $1,200.00", body: "Hi Ana, your invoice for $1,200.00 is due Friday.", in: "I can send 50 dollars today" };
export async function seedAmountThread(clientId: number): Promise<{ contactId: number; conversationId: number }> {
  const admin = adminClient();
  const contactId = must(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ana", last_name: "Amounts", phone: "+13125550177" }).select("id").single(), "add Ana").id;
  const out = must(
    await admin
      .from("messages")
      .insert({ client_id: clientId, contact_id: contactId, channel: "email", direction: "out", purpose: "transactional", status: "sent", provider: "resend", subject: AMOUNT_TEXTS.subject, body: AMOUNT_TEXTS.body, created_at: new Date(Date.now() - 120_000).toISOString() })
      .select("id")
      .single(),
    "store the invoice email",
  ).id;
  must(await admin.from("activities").insert({ client_id: clientId, contact_id: contactId, type: "email", body: { message_id: out } }).select("id"), "its timeline line");
  must(
    await admin.from("messages").insert({ client_id: clientId, contact_id: contactId, channel: "sms", direction: "in", status: "received", provider: "twilio", body: AMOUNT_TEXTS.in, created_at: new Date(Date.now() - 60_000).toISOString() }).select("id"),
    "store her text",
  );
  return { contactId, conversationId: must(await admin.from("conversations").select("id").eq("contact_id", contactId).single(), "find the conversation").id };
}

// Task R6a-6: a spec's own ai-agency account made Trifecta's own account (private.platform_settings names its agency; no API role writes it),
// and put back to what it was after; the do-not-call lists a person uploaded go with them (the registry is the platform's).
export const superuserRows = (sql: string) =>
  JSON.parse(execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json", sql], { encoding: "utf8", stdio: "pipe" })) as unknown[];
export async function makePlatformOwner(clientId: number): Promise<number | null> {
  const before = (superuserRows("select own_agency_id from private.platform_settings")[0] as { own_agency_id: number | null } | undefined)?.own_agency_id ?? null;
  const agency = must(await adminClient().from("clients").select("agency_id").eq("id", clientId).single(), "find the client's agency").agency_id;
  superuser(`update private.platform_settings set own_agency_id = ${agency}`);
  return before;
}
// C608: the single ordinary agency named Trifecta's own (only our own agency's owner saves a demo prospect), for a spec that sets the demo
// line up through its pages; returns the one before, which restoreOwnAgency puts back.
export async function makeSingleAgencyOwn(): Promise<number | null> {
  const agencies = must(await adminClient().from("agencies").select("id").eq("is_demo", false).limit(2), "find the agency");
  if (agencies.length !== 1) throw new Error("The e2e suite expects a single agency.");
  const before = (superuserRows("select own_agency_id from private.platform_settings")[0] as { own_agency_id: number | null } | undefined)?.own_agency_id ?? null;
  superuser(`update private.platform_settings set own_agency_id = ${agencies[0]!.id}`);
  return before;
}
export const restoreOwnAgency = (before: number | null) => superuser(`update private.platform_settings set own_agency_id = ${before ?? "null"}`);
export async function restorePlatformOwner(before: number | null, uploaderEmail: string): Promise<void> {
  superuser(`update private.platform_settings set own_agency_id = ${before ?? "null"}`);
  const user = await findUserByEmail(adminClient(), uploaderEmail);
  if (!user) return;
  superuser(`delete from private.dnc_lists where import_id in (select id from private.dnc_imports where started_by = '${user.id}')`);
  superuser(`delete from private.dnc_imports where started_by = '${user.id}'`);
}

// ---- Task R6a-7: the prospecting screens' fixtures, in a spec's own account (made Trifecta's own with makePlatformOwner)

// The account writes first emails (AI for the account; the Claude stand-in answers), from its owner, who has a name; the footer's postal
// address where Settings → Sending keeps it, once that column exists (lane 1's R6c-3).
export async function seedProspectingAccount(clientId: number, ownerEmail: string): Promise<void> {
  const admin = adminClient();
  must(await admin.from("client_billing").upsert({ client_id: clientId, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "give the account AI");
  const user = await findUserByEmail(admin, ownerEmail);
  if (!user) throw new Error(`No user ${ownerEmail}`);
  const named = await admin.auth.admin.updateUserById(user.id, { user_metadata: { full_name: "Dana Reyes" } });
  if (named.error) throw named.error;
  superuser(`do $$ begin insert into public.messaging_settings (client_id) values (${clientId}) on conflict (client_id) do nothing;
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'messaging_settings' and column_name = 'postal_address') then
      execute 'update public.messaging_settings set postal_address = ''PO Box 2210, Tampa, FL 33601'' where client_id = ${clientId}'; end if; end $$`);
  // R6c-4 (the merge's C232): Start on a run that sends email needs a readable outreach mailbox whose newest seed test passed (the start
  // problem mailbox): the owner's, on an outreach domain of the account, with every seed in Inbox
  const seeds = JSON.stringify(Object.fromEntries(["gmail_1", "gmail_2", "google_workspace", "outlook_1", "outlook_2", "microsoft_365", "godaddy", "yahoo"].map((k) => [k, "inbox"])));
  superuser(`with d as (insert into public.sender_domains (client_id, domain, records)
      values (${clientId}, 'e2e-prospecting-${clientId}.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}') returning id),
    b as (insert into public.sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, connected_at, ramp_cap, cap_today)
      select ${clientId}, d.id, '${user.id}', 'Dana', 'Reyes', 'dana@e2e-prospecting-${clientId}.example', 'connected', true, now() - interval '90 days', 25, 25 from d returning id)
    insert into public.seed_tests (client_id, mailbox_id, sent_at, results) select ${clientId}, b.id, now() - interval '1 hour', '${seeds}'::jsonb from b`);
}

// Open map data rows of an area (the import's table, which no API role reaches), tagged so the spec removes its own.
export function seedPlaceRecords(area: string, tag: string, rows: { name: string; phone: string; website?: string; brand?: string; closed?: boolean }[]): void {
  const lit = (v: string | null | undefined) => (v ? `'${v.replaceAll("'", "''")}'` : "null");
  superuser(`insert into private.place_records (source, source_id, release, area, name, category, city, state, postal, phone_e164, website, domain, brand, operating_status)
    values ${rows.map((r, i) => `('overture', '${tag}-${i}', 'e2e', ${lit(area)}, ${lit(r.name)}, 'hvac', 'Moore Haven', 'FL', '33471', ${lit(r.phone)}, ${lit(r.website)},
      ${lit(r.website ? new URL(r.website).hostname : null)}, ${lit(r.brand)}, ${r.closed ? "'permanently_closed'" : "null"})`).join(", ")}`);
}
export function removePlaceRecords(tag: string): void {
  superuser(`delete from private.place_records where source_id like '${tag}-%'`);
}

// Leads a run's pipeline left being checked: each with its finder's company, a light audit done that found no way to book online, its
// address and its main line from its own site. The run's next find call (the kick after Start, or after Resume) puts them in Ready.
export async function seedFindingLeads(clientId: number, runId: number, names: string[]): Promise<number[]> {
  const admin = adminClient();
  const ids: number[] = [];
  for (const [i, name] of names.entries()) {
    const domain = `${name.toLowerCase().replace(/[^a-z]+/g, "-")}.example`;
    const companyId = must(await admin.from("companies").insert({ client_id: clientId, name, domain }).select("id").single(), "the finder's company").id;
    const audit = must(await admin.from("business_audits").insert({ client_id: clientId, company_id: companyId, url: `https://${domain}/`, mode: "light", status: "auto_done" })
      .select("id").single(), "its light audit").id;
    const leadId = must(await admin.from("outbound_leads").insert({ client_id: clientId, run_id: runId, company_id: companyId, company_created_by_finder: true, audit_id: audit,
      state: "finding", email: `office@${domain}` }).select("id").single(), "the lead").id;
    must(await admin.from("lead_facts").insert([
      { client_id: clientId, lead_id: leadId, kind: "trade", value: { label: "Trade", trade: "hvac" }, source_kind: "overture", attribution: "Data from Meta, Microsoft" },
      { client_id: clientId, lead_id: leadId, kind: "location", value: { label: "Location", city: "Moore Haven", county: null, state: "FL" }, source_kind: "overture", attribution: "Data from Meta, Microsoft" },
      { client_id: clientId, lead_id: leadId, kind: "website", value: { label: "Website", url: `https://${domain}/` }, source_kind: "site", source_ref: `https://${domain}/` },
      { client_id: clientId, lead_id: leadId, kind: "phone", value: { label: "Phone", phone: `+1863555${String(2000 + i)}` }, source_kind: "site", source_ref: `https://${domain}/` },
      { client_id: clientId, lead_id: leadId, kind: "email_found", value: { label: "Email found on", page: `https://${domain}/contact` }, source_kind: "site", source_ref: `https://${domain}/contact` },
    ]).select("id"), "its facts");
    const evidence = must(await admin.from("business_audit_evidence").insert({
      client_id: clientId, audit_id: audit, check_key: "booking", kind: "pages_read", pages: [`https://${domain}/`], captured_at: new Date().toISOString(),
    }).select("id").single(), "its evidence").id;
    must(await admin.from("business_audit_findings").insert({
      client_id: clientId, audit_id: audit, company_id: companyId, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
      sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - 3_600_000).toISOString(),
    }).select("id"), "its finding");
    ids.push(leadId);
  }
  return ids;
}

// A lead the pre-screen flagged as a possible lead-generation site: it waits in Check these.
export async function seedFlaggedLead(clientId: number, runId: number, name: string): Promise<number> {
  const admin = adminClient();
  const domain = `${name.toLowerCase().replace(/[^a-z]+/g, "-")}.example`;
  const companyId = must(await admin.from("companies").insert({ client_id: clientId, name, domain }).select("id").single(), "the finder's company").id;
  const leadId = must(await admin.from("outbound_leads").insert({ client_id: clientId, run_id: runId, company_id: companyId, company_created_by_finder: true, state: "check",
    email: `jobs@${domain}` }).select("id").single(), "the flagged lead").id;
  must(await admin.from("lead_facts").insert([
    { client_id: clientId, lead_id: leadId, kind: "trade", value: { label: "Trade", trade: "hvac" }, source_kind: "overture" },
    { client_id: clientId, lead_id: leadId, kind: "location", value: { label: "Location", city: "Clewiston", county: null, state: "FL" }, source_kind: "overture" },
    { client_id: clientId, lead_id: leadId, kind: "site_flag", value: { label: "Check this site", why: "It looks like a lead-generation site" }, source_kind: "site", source_ref: `https://${domain}/` },
  ]).select("id"), "its facts");
  return leadId;
}

// What the screens did, read back as the service role
export async function prospectingLeads(runId: number): Promise<{ id: number; state: string; reason: string | null; contact_id: number | null; name: string }[]> {
  const rows = must(await adminClient().from("outbound_leads").select("id, state, reason, contact_id, companies!outbound_leads_client_id_company_id_fkey(name)").eq("run_id", runId).order("id"), "read the leads");
  return (rows as unknown as { id: number; state: string; reason: string | null; contact_id: number | null; companies: { name: string } }[])
    .map(({ companies, ...l }) => ({ ...l, name: companies.name }));
}
export async function firstEmailsOf(runId: number): Promise<{ lead_id: number; approved_at: string | null; passed: boolean | null }[]> {
  const leads = (await prospectingLeads(runId)).map((l) => l.id);
  return must(await adminClient().from("outreach_checks").select("lead_id, approved_at, passed").in("lead_id", leads).eq("step", 1).is("superseded_by", null).order("lead_id"), "read the first emails");
}
export async function leadFactsOf(leadId: number): Promise<{ kind: string; source_kind: string; value: Json }[]> {
  return must(await adminClient().from("lead_facts").select("kind, source_kind, value").eq("lead_id", leadId).order("id"), "read the facts");
}
export async function setContactZone(contactId: number, timezone: string): Promise<void> {
  must(await adminClient().from("contacts").update({ timezone }).eq("id", contactId).select("id"), "set the zone");
}
export async function callsOfContact(contactId: number): Promise<{ id: number; purpose: string | null; status: string | null }[]> {
  return must(await adminClient().from("calls").select("id, purpose, status").eq("contact_id", contactId).order("id"), "read the calls");
}
export function erasureRows(leadId: number): { actor_user_id: string | null; after: Json }[] {
  return superuserRows(`select actor_user_id, after from public.audit_log where action = 'outreach.lead_erased' and object_id = '${leadId}'`) as { actor_user_id: string | null; after: Json }[];
}

// R6c-3 (EN460 I3, EN461): a released lead whose run ended before its email went, with the run's reason
export async function seedEndedLead(clientId: number, runId: number, name: string, reason: string): Promise<number> {
  const admin = adminClient();
  const companyId = must(await admin.from("companies").insert({ client_id: clientId, name, domain: `${name.toLowerCase().replace(/[^a-z]+/g, "-")}.example` }).select("id").single(), "the finder's company").id;
  return must(await admin.from("outbound_leads").insert({ client_id: clientId, run_id: runId, company_id: companyId, company_created_by_finder: true, state: "ended", reason, strength: 3,
    tier: "no_booking" }).select("id").single(), "the ended lead").id;
}
// the seen ledger's reasons for a lead's business (a person's skip writes its reason there, so it is not found again for 12 months)
export async function seenReasons(leadId: number): Promise<string[]> {
  return must(await adminClient().from("outbound_seen").select("reason").eq("lead_id", leadId), "read the seen ledger").map((r) => r.reason);
}
// R6a-7 fix round 1 (EN462, R1): a Ready lead whose first email could not be written: both of its draft's model calls used (the call ledger,
// which no API role writes), no usable answer, so no draft
export async function seedUnwrittenLead(clientId: number, runId: number, name: string): Promise<number> {
  const admin = adminClient();
  const domain = `${name.toLowerCase().replace(/[^a-z]+/g, "-")}.example`;
  const companyId = must(await admin.from("companies").insert({ client_id: clientId, name, domain }).select("id").single(), "the finder's company").id;
  const leadId = must(await admin.from("outbound_leads").insert({ client_id: clientId, run_id: runId, company_id: companyId, company_created_by_finder: true, state: "ready",
    email: `office@${domain}`, strength: 3, tier: "no_booking" }).select("id").single(), "the lead").id;
  superuser(`insert into private.outreach_draft_calls (client_id, lead_id, step, attempt, outcome)
    values (${Number(clientId)}, ${Number(leadId)}, 1, 1, 'AI_BAD_OUTPUT'), (${Number(clientId)}, ${Number(leadId)}, 1, 2, 'AI_BAD_OUTPUT')`);
  return leadId;
}
// R6a-7 fix round 1 (R2): an email that went to a contact (its send record keeps the contact through Erase)
export async function seedSentEmail(clientId: number, contactId: number): Promise<void> {
  must(await adminClient().from("messages").insert({ client_id: clientId, contact_id: contactId, channel: "email", direction: "out", status: "sent", body: "Hello" }).select("id"), "the email");
}
export async function contactEmailOf(contactId: number): Promise<string | null> {
  const rows = must(await adminClient().from("contacts").select("email").eq("id", contactId), "read the contact");
  return rows[0]?.email ?? null;
}

// Task DS-10 (C549): a repeating visit with the member, booked as the Book dialog's "Repeats every..." books it (appointment_series_book, Book
// anyway): weekly on its first visit's weekday, three visits. Returns the first visit's id.
export async function bookSeries(member: Member, calendarId: number, contactId: number, startsAt: Date): Promise<number> {
  const { user, userId } = await memberSession(member);
  const { error } = await user.rpc("appointment_series_book", {
    p_calendar: calendarId, p_starts_at: startsAt.toISOString(), p_contact: contactId, p_new: null as unknown as Json, p_service: null as unknown as number, p_member: userId,
    p_notes: null as unknown as string, p_deal: null as unknown as number, p_timezone: null as unknown as string, p_anyway: true,
    p_rule: { freq: "weekly", every: 1, weekdays: [startsAt.getUTCDay()], month_by: null, until: null, count: 3 }, p_taken: "skip", p_dry_run: false,
  });
  if (error) throw error;
  return must(await adminClient().from("appointments").select("id").eq("contact_id", contactId).eq("starts_at", startsAt.toISOString()).single(), "find the first visit").id;
}

// Task DS-3 (demo spec §9 DS-3: DS-4's pages may not exist yet): a demo prospect as DS-4's Save leaves it, made with DS-2's own definers as
// the owner (aal2): the client marked as Trifecta's own with the AI tier, the "Service visits" calendar at the customer's address hosted by
// the owner on weekdays (fixture rows, as the superuser), business hours every day, and demo_prospect_save with that calendar (the
// receptionist settings, live). HVAC's prefilled urgent words, an $89 diagnostic fee, on-call +1 610 555 9876. Returns the prospect's id.
export async function seedDemoProspect(member: Member, clientId: number, business: string, urgent: readonly string[]): Promise<number> {
  const { user, userId } = await memberSession(member);
  const internal = await user.rpc("client_internal_set", { p_client_id: clientId, p_internal: true });
  if (internal.error) throw internal.error;
  const plan = await user.rpc("client_plan_set", { p_client_id: clientId, p_plan_key: "starter", p_addons: [], p_ai_tier: "growth", p_use_plan_fee: false });
  if (plan.error) throw plan.error;
  superuser(`do $$ declare wk bigint; begin
    insert into public.availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${userId}', 'Week', 'America/Chicago') returning id into wk;
    insert into public.availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, wk, d, '08:00', '17:00' from generate_series(1, 5) d;
    insert into public.calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
    values (${clientId}, 'Service visits', 'service-visits', 'service_menu', '${userId}', 60, 60, 0, 60, 'customer_address');
    insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id) select k.client_id, k.id, '${userId}', wk from public.calendars k where k.client_id = ${clientId} and k.slug = 'service-visits';
    insert into public.client_business_hours (client_id, weekday, opens, closes) select ${clientId}, d, '00:00', '23:59' from generate_series(0, 6) d on conflict do nothing;
  end $$`);
  const calendar = must(await adminClient().from("calendars").select("id").eq("client_id", clientId).eq("slug", "service-visits").single(), "find the calendar");
  // C608: only our own agency's owner saves a demo prospect, so the client's agency is named ours for the save and put back after (C609: a
  // chat needs it too, so a spec that chats names the agency ours for its whole run, makeSingleAgencyOwn)
  const before = await makePlatformOwner(clientId);
  try {
    const saved = await user.rpc("demo_prospect_save", {
      p_client_id: clientId, p_business_name: business, p_business_phone: "+16105551234", p_website: "https://comfort-e2e.example.com", p_trade: "hvac", p_area: "Allentown, PA",
      p_fee_cents: 8_900, p_fee_label: "diagnostic", p_urgent_words: [...urgent], p_on_call_phone: "+16105559876", p_timezone: "America/Chicago", p_calendar_id: calendar.id,
    });
    if (saved.error) throw saved.error;
    return saved.data;
  } finally {
    restoreOwnAgency(before);
  }
}
