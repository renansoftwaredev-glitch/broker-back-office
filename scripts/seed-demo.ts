// Usage: npm run demo:seed     builds the demo workspace "Trifecta Demo" with five sample clients (docs/demo.md)
//        npm run demo:reset    deletes the demo workspace (its clients and all their data) and builds it again
// LOCAL ONLY: it stops, before touching anything, unless NEXT_PUBLIC_SUPABASE_URL is localhost, 127.0.0.1 or [::1].
// Needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY (environment or .env.local).
//
// The demo owner (demo-owner@trifecta.test) and the demo staff member (DEMO_STAFF, assigned to two clients) get a fresh random password and
// an authenticator (TOTP) factor on every run; both logins are written to .demo/login.md (git-ignored). Only the path of that file is printed.
// Each client is made through the same database function as the new-client form (create_client_with_pack, called as the signed-in demo
// owner, so row-level security applies); the sample records are then written with the service role, dated from now in the client's time zone.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import type { Database, Json } from "@/lib/database.types";
import { type FieldDefinition, validateCustom } from "@/lib/fields/validate";
import { loadAllPacks } from "@/lib/packs/load";
import { DEMO_STAFF, type DemoClient, generateDemo } from "./demo-data";
import { findUserByEmail, localServiceClient, parseAppUrl, portOf } from "./shared";

const OWNER_EMAIL = "demo-owner@trifecta.test";
const AGENCY_NAME = "Trifecta Demo";
const LOGIN_FILE = ".demo/login.md";

type Db = SupabaseClient<Database>;

// Unwraps a query: its data, or an error that says what could not be done.
function must<T>(result: { data: T; error: { message: string } | null }, what: string): NonNullable<T> {
  if (result.error || result.data === null || result.data === undefined) throw new Error(`Could not ${what}: ${result.error?.message ?? "no data"}`);
  return result.data as NonNullable<T>;
}

// A plan's `custom` object (money in dollars, as a person types it) as stored (money in cents), through the client's own field definitions.
function stored(defs: FieldDefinition[], custom: Record<string, unknown>, what: string): NonNullable<Json> {
  const result = validateCustom(defs, custom);
  if (!result.ok) throw new Error(`The demo data does not fit the fields of ${what}: ${JSON.stringify(result.errors)}`);
  return result.value as NonNullable<Json>;
}

const missing = (what: string): never => {
  throw new Error(`The demo plan names ${what}, which the client does not have`);
};

// Ids come back in the order of the rows sent (identity values rise in that order); a different order would mix up the links below.
function inOrder(rows: { id: number }[], count: number, what: string): number[] {
  if (rows.length !== count || rows.some((row, i) => i > 0 && row.id <= rows[i - 1]!.id)) throw new Error(`Could not make the ${what}: the rows did not come back in order`);
  return rows.map((row) => row.id);
}

// ---------------------------------------------------------------- the demo users

type DemoUser = { email: string; userId: string; password: string; totpUri: string; session: Db };

// A fresh demo user: confirmed, random password, one TOTP factor, and a session at aal2 (the same steps as the e2e helper enrollTotp).
async function createDemoUser(db: Db, email: string): Promise<DemoUser> {
  const password = randomBytes(18).toString("base64url");
  const { data: created, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;

  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!key) throw new Error("Missing NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  const session: Db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await session.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  const { data: factor, error: enrollError } = await session.auth.mfa.enroll({ factorType: "totp" });
  if (enrollError) throw enrollError;
  const { data: challenge, error: challengeError } = await session.auth.mfa.challenge({ factorId: factor.id });
  if (challengeError) throw challengeError;
  const code = new TOTP({ secret: Secret.fromBase32(factor.totp.secret) }).generate();
  const verify = await session.auth.mfa.verify({ factorId: factor.id, challengeId: challenge.id, code });
  if (verify.error) throw verify.error;
  return { email, userId: created.user.id, password, totpUri: factor.totp.uri, session };
}

function writeLogin(owner: DemoUser, staff: DemoUser, appUrl: string): string {
  const file = resolve(LOGIN_FILE);
  const port = portOf(appUrl);
  mkdirSync(resolve(".demo"), { recursive: true, mode: 0o700 });
  rmSync(file, { force: true }); // the mode below applies when a file is created, so a file from an earlier run must go first
  writeFileSync(
    file,
    [
      "# Demo login",
      "",
      "Local only. Written by `npm run demo:seed` and replaced by every `npm run demo:reset`. Never commit it (`/.demo/` is git-ignored).",
      "",
      `Start the app with \`npm run dev${port === 3000 ? "" : ` -- -p ${port}`}\`, then sign in at ${appUrl}/login.`,
      "",
      ...(
        [
          ["Owner", owner],
          ["Staff (sees two clients only; settings are read-only)", staff],
        ] as const
      ).flatMap(([title, user]) => [
        `## ${title}`,
        "",
        `- Email: ${user.email}`,
        `- Password: ${user.password}`,
        "- Authenticator: after the password the app asks for a 6-digit code. Add this link to an authenticator app (scan it as a QR code, or paste it where the app takes a setup link):",
        "",
        `      ${user.totpUri}`,
        "",
      ]),
    ].join("\n"),
    { mode: 0o600 }, // owner only (the file holds the password)
  );
  return file;
}

// ---------------------------------------------------------------- one client

type Counts = Record<"contacts" | "deals" | "tasks" | "notes" | "stageChanges" | "consents", number>;

async function seedClient(db: Db, owner: DemoUser, agencyId: number, plan: DemoClient): Promise<Counts & { clientId: number }> {
  // The client, its first location and its pack: the call the new-client form makes.
  const clientId = must(
    await owner.session.rpc("create_client_with_pack", {
      p_agency_id: agencyId,
      p_name: plan.name,
      p_timezone: plan.timezone,
      p_location: plan.location,
      p_pack_key: plan.packKey,
      p_pack_version: plan.packVersion,
    }),
    `create ${plan.name}`,
  );

  // The custom build, on top of the pack: what the settings screens would add by hand.
  if (plan.customBuild) {
    const { pipelines, fields, tags } = plan.customBuild;
    const positions = must(await db.from("pipelines").select("position").eq("client_id", clientId), "read the pipelines");
    let position = Math.max(-1, ...positions.map((p) => p.position)) + 1;
    for (const pipeline of pipelines) {
      const { id } = must(await db.from("pipelines").insert({ client_id: clientId, key: pipeline.key, name: pipeline.name, position: position++ }).select("id").single(), `add the ${pipeline.name} pipeline`);
      must(
        await db.from("pipeline_stages").insert(pipeline.stages.map((s, i) => ({ client_id: clientId, pipeline_id: id, key: s.key, name: s.name, kind: s.kind, position: i }))).select("id"),
        `add the stages of ${pipeline.name}`,
      );
    }
    const existing = must(await db.from("field_definitions").select("object, position").eq("client_id", clientId), "read the fields");
    const next = (object: string) => Math.max(-1, ...existing.filter((f) => f.object === object).map((f) => f.position)) + 1;
    for (const field of fields) {
      const row = { client_id: clientId, object: field.object, key: field.key, label: field.label, type: field.type, options: field.options ?? null, position: next(field.object) };
      must(await db.from("field_definitions").insert(row).select("id").single(), `add the field ${field.label}`);
      existing.push({ object: field.object, position: row.position });
    }
    const { tag_options } = must(await db.from("clients").select("tag_options").eq("id", clientId).single(), "read the tags");
    must(await db.from("clients").update({ tag_options: [...tag_options, ...tags] }).eq("id", clientId).select("id"), "add the tags");
  }

  // Ids to link the sample records to.
  const pipelineRows = must(await db.from("pipelines").select("id, key").eq("client_id", clientId), "read the pipelines");
  const stageRows = must(await db.from("pipeline_stages").select("id, key, pipeline_id").eq("client_id", clientId), "read the stages");
  const stageId = new Map(stageRows.map((s) => [`${pipelineRows.find((p) => p.id === s.pipeline_id)?.key}/${s.key}`, s.id]));
  const stage = (pipeline: string, key: string) => stageId.get(`${pipeline}/${key}`) ?? missing(`the stage ${pipeline}/${key}`);
  const pipelineId = (key: string) => pipelineRows.find((p) => p.key === key)?.id ?? missing(`the pipeline ${key}`);
  const defRows = must(await db.from("field_definitions").select("object, key, type, options, required").eq("client_id", clientId), "read the fields");
  const defs = (object: string): FieldDefinition[] => defRows.filter((d) => d.object === object);
  const { id: locationId } = must(await db.from("locations").select("id").eq("client_id", clientId).order("id").limit(1).single(), "read the location");

  const contactIds = inOrder(
    must(
      await db
        .from("contacts")
        .insert(
          plan.contacts.map((c) => ({
            client_id: clientId,
            location_id: locationId,
            first_name: c.firstName,
            last_name: c.lastName,
            email: c.email,
            phone: c.phone,
            source: c.source,
            tags: c.tags,
            custom: stored(defs("contact"), c.custom, `${plan.name} contacts`),
            owner_user_id: c.mine ? owner.userId : null,
            created_at: c.createdAt,
            updated_at: c.createdAt,
            imported_at: c.importedAt,
          })),
        )
        .select("id"),
      "add the contacts",
    ),
    plan.contacts.length,
    "contacts",
  );

  const dealIds = inOrder(
    must(
      await db
        .from("opportunities")
        .insert(
          plan.deals.map((d) => ({
            client_id: clientId,
            location_id: locationId,
            pipeline_id: pipelineId(d.pipeline),
            stage_id: stage(d.pipeline, d.stage),
            contact_id: contactIds[d.contact]!,
            name: d.name,
            value_cents: d.valueCents,
            status: d.status,
            owner_user_id: d.mine ? owner.userId : null,
            custom: stored(defs("opportunity"), d.custom, `${plan.name} deals`),
            closed_at: d.closedAt,
            created_at: d.createdAt,
            updated_at: d.updatedAt,
          })),
        )
        .select("id"),
      "add the deals",
    ),
    plan.deals.length,
    "deals",
  );

  // The timeline: notes, and the stage changes that led each deal to where it is.
  const moves = plan.deals.flatMap((d, i) =>
    d.moves.map((m) => ({
      client_id: clientId,
      contact_id: contactIds[d.contact]!,
      opportunity_id: dealIds[i]!,
      type: "stage_change",
      body: { from_stage_id: stage(d.pipeline, m.from), to_stage_id: stage(d.pipeline, m.to) },
      actor_user_id: owner.userId,
      created_at: m.at,
      updated_at: m.at,
    })),
  );
  const notes = plan.notes.map((n) => ({
    client_id: clientId,
    contact_id: contactIds[n.contact]!,
    opportunity_id: n.deal === null ? null : dealIds[n.deal]!,
    type: "note",
    body: { text: n.text },
    actor_user_id: owner.userId,
    created_at: n.at,
    updated_at: n.at,
  }));
  must(await db.from("activities").insert([...notes, ...moves]).select("id"), "add the timeline");

  must(
    await db
      .from("tasks")
      .insert(
        plan.tasks.map((t) => ({
          client_id: clientId,
          contact_id: t.contact === null ? null : contactIds[t.contact]!,
          opportunity_id: t.deal === null ? null : dealIds[t.deal]!,
          title: t.title,
          due_at: t.dueAt,
          done_at: t.doneAt,
          assignee_user_id: owner.userId,
          checklist_stage_id: t.checklist ? stage(t.checklist.pipeline, t.checklist.stage) : null,
          checklist_item: t.checklist ? t.checklist.item : null,
        })),
      )
      .select("id"),
    "add the tasks",
  );

  must(
    await db
      .from("consents")
      .insert(
        plan.consents.map((c) => ({
          client_id: clientId,
          contact_id: contactIds[c.contact]!,
          channel: c.channel,
          purpose: "marketing",
          status: c.status,
          source: c.source,
          evidence: c.evidence,
          captured_at: c.capturedAt,
        })),
      )
      .select("id"),
    "add the consents",
  );

  if (plan.billing) {
    const b = plan.billing;
    must(
      await db
        .from("client_billing")
        .insert({
          client_id: clientId,
          monthly_fee_cents: b.monthlyFeeCents,
          setup_fee_cents: b.setupFeeCents,
          term_months: b.termMonths,
          started_on: b.startedOn,
          went_live_on: b.wentLiveOn,
          term_ends_on: b.termEndsOn,
          billing_status: b.status,
          notes: b.notes,
        })
        .select("client_id")
        .single(),
      "add the billing record",
    );
  }

  return { clientId, contacts: plan.contacts.length, deals: plan.deals.length, tasks: plan.tasks.length, notes: notes.length, stageChanges: moves.length, consents: plan.consents.length };
}

// ---------------------------------------------------------------- main

async function main() {
  const arg = process.argv[2];
  if (process.argv.length > 3 || (arg !== undefined && arg !== "reset")) throw new Error("Usage: npm run demo:seed   or   npm run demo:reset");
  const reset = arg === "reset";
  const db = localServiceClient(); // stops here unless the Supabase URL is local
  const appUrl = parseAppUrl(process.env.APP_URL, "http://localhost:3000"); // for the login note; checked before anything is written

  const { data: existing, error } = await db.from("agencies").select("id").eq("is_demo", true);
  if (error) throw error;
  if (existing.length && !reset) throw new Error("The demo workspace already exists. Run npm run demo:reset to delete it and build it again.");
  if (reset) {
    // Only agencies flagged is_demo; their clients and everything under them go with them (on delete cascade).
    const { error: deleteError } = await db.from("agencies").delete().eq("is_demo", true);
    if (deleteError) throw deleteError;
    console.log(`Deleted ${existing.length} demo workspace(s).`);
  }
  for (const email of [OWNER_EMAIL, DEMO_STAFF.email]) {
    const leftover = await findUserByEmail(db, email); // a new password and authenticator on every run
    if (leftover) {
      const { error: userError } = await db.auth.admin.deleteUser(leftover.id);
      if (userError) throw userError;
    }
  }

  // Packs first: create_client_with_pack needs them in the database.
  try {
    console.log(execFileSync(process.execPath, ["--import", "tsx", "scripts/seed-packs.ts"], { encoding: "utf8" }).trim());
  } catch (e) {
    throw new Error(`Could not seed the packs:\n${(e as { stderr?: string }).stderr ?? (e instanceof Error ? e.message : String(e))}`);
  }

  const owner = await createDemoUser(db, OWNER_EMAIL);
  const agency = must(await db.from("agencies").insert({ name: AGENCY_NAME, is_demo: true }).select("id").single(), "create the demo agency");
  must(await db.from("agency_members").insert({ agency_id: agency.id, user_id: owner.userId, role: "owner" }).select("id").single(), "add the demo owner");

  const plans = generateDemo({ seed: 2026, now: new Date(), packs: loadAllPacks() });
  const total: Counts = { contacts: 0, deals: 0, tasks: 0, notes: 0, stageChanges: 0, consents: 0 };
  const clientIds = new Map<string, number>();
  for (const plan of plans) {
    const counts = await seedClient(db, owner, agency.id, plan);
    clientIds.set(plan.key, counts.clientId);
    for (const key of Object.keys(total) as (keyof Counts)[]) total[key] += counts[key];
    console.log(`${plan.name}: ${counts.contacts} contacts, ${counts.deals} deals, ${counts.tasks} tasks, ${counts.notes} notes, ${counts.stageChanges} stage changes, ${counts.consents} consents`);
  }
  console.log(`Demo workspace "${AGENCY_NAME}": ${plans.length} clients, ${total.contacts} contacts, ${total.deals} deals, ${total.tasks} tasks, ${total.notes} notes, ${total.stageChanges} stage changes, ${total.consents} consents`);

  // The staff member joins the way the Team page adds one (add_agency_member, invited by the owner), with their two clients.
  const staff = await createDemoUser(db, DEMO_STAFF.email);
  const staffClients = DEMO_STAFF.clientKeys.map((key) => clientIds.get(key) ?? missing(`the client ${key}`));
  must(
    await db.rpc("add_agency_member", { p_agency_id: agency.id, p_user_id: staff.userId, p_role: "staff", p_client_ids: staffClients, p_actor: owner.userId }),
    "add the demo staff member",
  );
  console.log(`Demo staff member ${DEMO_STAFF.email}: ${DEMO_STAFF.clientKeys.length} clients`);
  console.log(`Sign-in details: ${writeLogin(owner, staff, appUrl)}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
