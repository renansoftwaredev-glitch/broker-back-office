// Usage: npm run demo:seed     builds the demo workspace "Trifecta Demo" with six sample clients (docs/demo.md)
//        npm run demo:reset    deletes the demo workspace (its clients, all their data and their vault files) and builds it again
// LOCAL ONLY: it stops, before touching anything, unless NEXT_PUBLIC_SUPABASE_URL is localhost, 127.0.0.1 or [::1].
// Needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY and VAULT_KEK_V1 (environment or .env.local).
//
// The demo owner (demo-owner@trifecta.test) and the demo staff member (DEMO_STAFF, assigned to two clients) get a fresh random password and
// an authenticator (TOTP) factor on every run; both logins are written to .demo/login.md (git-ignored). Only the path of that file is printed.
// Each client is made through the same database function as the new-client form (create_client_with_pack, called as the signed-in demo
// owner, so row-level security applies); the sample records are then written with the service role, dated from now in the client's time zone.
// The funding client's records go through the app's own functions (seedFunding): as the demo owner where a member would act, and with the
// service role where the document link's routes act for the client.
// The agency saves the launch offer (DEFAULT_OFFER, the FR72 prices), and each client is put on its plan, or marked as an own account, through the
// Plan tab's functions (putOnPlan); the client near its AI cap has its use counted through the meter (docs/demo.md "Plans").
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import { addLenderDirectory } from "@/lib/data/lenders";
import type { Database, Json } from "@/lib/database.types";
import { type FieldDefinition, validateCustom } from "@/lib/fields/validate";
import { STATE_RULES } from "@/lib/funding/rules";
import { DOCS_REMINDER_DAYS, LINK_EXPIRY_DAYS } from "@/lib/funding/thresholds";
import { loadAllPacks } from "@/lib/packs/load";
import { DEFAULT_OFFER } from "@/lib/proposals/offer";
import { newLinkToken } from "@/lib/proposals/token";
import { localDate } from "@/lib/time";
import { generateDataKey, wrapKey } from "@/lib/vault/crypto";
import type { VaultClass } from "@/lib/vault/files";
import { DEMO_SOURCE, DEMO_STAFF, type DemoClient, demoKek, generateDemo, placeholderPdf, sealPlaceholder } from "./demo-data";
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

// A call that returns nothing (a void function): only its error.
function done(result: { error: { message: string } | null }, what: string): void {
  if (result.error) throw new Error(`Could not ${what}: ${result.error.message}`);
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

// The client's plan, through the functions the Plan tab calls, as the demo owner: an own account is marked by the owner (the funding client,
// FR70, and the agency's own client, the go-live step of PL6 done in the demo, PL14); any other client goes on its plan with no add-on and no
// AI tier of its own. The fee is not set here:
// the billing record below holds the plan's own price. Then the plan's AI use this month is counted through the meter with the service role,
// as the AI features will; it is a share of the cap, so the meter must allow it.
async function putOnPlan(db: Db, owner: DemoUser, clientId: number, plan: DemoClient): Promise<void> {
  if (plan.plan === "own") {
    done(await owner.session.rpc("client_internal_set", { p_client_id: clientId, p_internal: true }), `mark ${plan.name} as an own account`);
  } else {
    must(
      await owner.session.rpc("client_plan_set", { p_client_id: clientId, p_plan_key: plan.plan, p_addons: [], p_ai_tier: null as unknown as string, p_use_plan_fee: false }),
      `put ${plan.name} on the ${plan.plan} plan`,
    );
  }
  for (const [metric, quantity] of Object.entries(plan.aiUse)) {
    const answer = must(await db.rpc("usage_take", { p_client_id: clientId, p_metric: metric, p_qty: quantity }), `count the AI use of ${plan.name}`);
    if (answer !== "ok") throw new Error(`The demo's AI use of ${plan.name} (${quantity} ${metric}) is over its cap: ${answer}`);
  }
}

type Counts = Record<"contacts" | "deals" | "tasks" | "notes" | "stageChanges" | "consents", number>;

async function seedClient(db: Db, owner: DemoUser, agencyId: number, plan: DemoClient, kek: Uint8Array): Promise<Counts & { clientId: number }> {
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
  // The launch backfill ran before the demo existed, so the plan is set here (plans Tasks 8 and 9). It comes before the funding records:
  // the lender hub is a module, and an own account has every module.
  await putOnPlan(db, owner, clientId, plan);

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

  if (plan.funding) await seedFunding(db, owner, agencyId, plan, { clientId, contactIds, dealIds, stage }, kek);

  return { clientId, contacts: plan.contacts.length, deals: plan.deals.length, tasks: plan.tasks.length, notes: notes.length, stageChanges: moves.length, consents: plan.consents.length };
}

// ---------------------------------------------------------------- the funding demo (Funding Task 35)

// bytea as PostgREST takes it
const bytea = (bytes: Uint8Array) => `\\x${Buffer.from(bytes).toString("hex")}`;
const PDF = placeholderPdf();
const DAY_MS = 86_400_000;
// what the link's routes record as the client's browser: no browser took part
const CLIENT_AGENT = "Demo data (no browser)";

// The sealed bytes at the path the database named, as Storage keeps every vault object: octet-stream, never cached.
async function upload(db: Db, path: string, sealed: Uint8Array) {
  const { error } = await db.storage.from("vault").upload(path, sealed, { contentType: "application/octet-stream", cacheControl: "0" });
  if (error) throw new Error(`Could not upload a vault file: ${error.message}`);
}

// A placeholder PDF stored the way the vault panel stores an upload (Task 8): a fresh data key wrapped with the KEK, the pending row from
// vault_document_begin (as the demo owner), the file sealed under that row's context (FR19), uploaded with the service role to the path the
// row names, then vault_document_complete. Returns the document's id.
async function storeDocument(db: Db, owner: DemoUser, kek: Uint8Array, to: { clientId: number; contactId: number | null; opportunityId: number | null; cls: VaultClass }) {
  const dataKey = generateDataKey();
  const [row] = must(
    await owner.session.rpc("vault_document_begin", {
      p_client_id: to.clientId,
      p_contact_id: to.contactId as number, // the generated type cannot say a bigint argument may be null
      p_opportunity_id: to.opportunityId as number,
      p_class: to.cls,
      p_mime: "application/pdf",
      p_size: PDF.length,
      p_wrapped_key: bytea(await wrapKey(kek, dataKey)),
      p_kek_version: "v1",
    }),
    `start the ${to.cls} upload`,
  );
  if (!row) throw new Error(`Could not start the ${to.cls} upload: no row`);
  await upload(db, row.storage_path, await sealPlaceholder(dataKey, row.id, to.cls));
  done(await owner.session.rpc("vault_document_complete", { p_document_id: row.id }), `finish the ${to.cls} upload`);
  return row.id;
}

type Seeded = { clientId: number; contactIds: number[]; dealIds: number[]; stage: (pipeline: string, key: string) => number };

// The funding client's records (docs/demo.md "Trifecta Funding (Demo)"), in the order of Dave's path in tests/e2e/funding-hq.spec.ts.
// Lenders and their criteria are written with the service role, as tests/e2e/users.ts seedFundingLenders does (a lender's status is
// written only at insert). Everything a member does goes through the demo owner's session; what the client does on
// the link goes through the functions the /d/ routes call with the service role. The link's token is never kept, printed or logged: only
// its hash is made, so nobody can open the link. No step sets a legal hold (FR22).
async function seedFunding(db: Db, owner: DemoUser, agencyId: number, plan: DemoClient, ids: Seeded, kek: Uint8Array) {
  const f = plan.funding!;
  const { clientId } = ids;
  const mine = { client_id: clientId };

  // The research's state rules for the agency, as "Load the rules from the research" adds them (seedStateRules), so the offer's disclosure
  // gate has rules to read; and the program directory, as the lender page's reload adds it (real public programs, status prospect).
  must(
    await owner.session.from("state_rules").upsert(STATE_RULES.map((rule) => ({ ...rule, agency_id: agencyId })), { onConflict: "agency_id,state", ignoreDuplicates: true }).select("id"),
    "load the state rules",
  );
  const directory = await addLenderDirectory(owner.session, clientId);
  if (directory.error) throw new Error(`Could not load the program directory: ${directory.error.message ?? directory.error.code}`);

  // The three fictional lenders with their final status, their criteria (every value sourced as demo data) and their agreements (a signed
  // placeholder file where the plan says so; the terms it leaves out read "not stated"), and Example Capital's commission rule. The
  // agreements and the commission rule are written as the owner, as the lender page does, so the money audit row names who added the rule.
  const lenderIds = inOrder(
    must(
      await db
        .from("lenders")
        .insert(
          f.lenders.map((l) => ({
            ...mine,
            name: l.name,
            class: l.class,
            status: l.status,
            channel: l.channel,
            portal_url: l.portalUrl,
            bans_double_funding: l.bansDoubleFunding,
            turn_time_hours: l.turnTimeHours,
            turn_time_source: l.turnTimeHours === null ? null : DEMO_SOURCE,
          })),
        )
        .select("id"),
      "add the lenders",
    ),
    f.lenders.length,
    "lenders",
  );
  const sourced = { source: DEMO_SOURCE, verified_on: f.verifiedOn };
  must(
    await db
      .from("lender_criteria")
      .insert(
        f.lenders.flatMap((l, i) =>
          l.criteria.map((c) => ({ ...c.values, ...mine, lender_id: lenderIds[i]!, product: c.product, sources: Object.fromEntries(Object.keys(c.values).map((key) => [key, sourced])) })),
        ),
      )
      .select("id"),
    "enter the lender criteria",
  );
  for (const [i, l] of f.lenders.entries()) {
    const file = l.agreement.signedFile ? await storeDocument(db, owner, kek, { clientId, contactId: null, opportunityId: null, cls: "lender_agreement" }) : null;
    const agreement = must(
      await owner.session
        .from("lender_agreements")
        .insert({ ...mine, lender_id: lenderIds[i]!, signed_on: l.agreement.signedOn, vault_document_id: file, ...l.agreement.terms })
        .select("id")
        .single(),
      `record the agreement with ${l.name}`,
    );
    if (l.agreement.commission) {
      must(await owner.session.from("lender_commission_rules").insert({ ...mine, agreement_id: agreement.id, ...l.agreement.commission }).select("id"), `add the commission rule of ${l.name}`);
    }
  }

  // The five authorization texts, published by the owner as the Authorizations settings page does (no counsel-reviewed date).
  must(
    await owner.session
      .from("authorization_texts")
      .insert(
        Object.entries(f.texts).map(([kind, t]) => ({
          ...mine,
          kind,
          title: t.title,
          body: t.body,
          body_sha256: `\\x${createHash("sha256").update(t.body, "utf8").digest("hex")}`,
          published_by: owner.userId,
        })),
      )
      .select("id"),
    "publish the authorization texts",
  );

  // ---- the funded deal, through every gate
  const dealIndex = f.funded.deal;
  const dealId = ids.dealIds[dealIndex]!;
  const contactId = ids.contactIds[plan.deals[dealIndex]!.contact]!;
  const lender = f.lenders.find((l) => l.name === f.funded.lender) ?? missing(`the lender ${f.funded.lender}`);
  const lenderId = lenderIds[f.lenders.indexOf(lender)]!;
  const pullType = lender.criteria.find((c) => c.product === f.funded.product)?.values.pull_type ?? missing(`a pull type for ${f.funded.product}`);
  const named = { lender_ids: [lenderId], lender_names: [lender.name] }; // FR28: the lender by the name the client reads

  // Staff make the link (createDocumentLink): the bank statements and the five authorizations, each naming the lender
  const { hash } = newLinkToken(); // the token itself is dropped here
  const now = Date.now();
  const linkId = must(
    await owner.session.rpc("document_link_create", {
      p_client_id: clientId,
      p_contact_id: contactId,
      p_opportunity_id: dealId,
      p_token_hash: hash,
      p_expires_at: new Date(now + LINK_EXPIRY_DAYS * DAY_MS).toISOString(),
      p_due_at: new Date(now + DOCS_REMINDER_DAYS * DAY_MS).toISOString(),
      p_items: [
        ...f.funded.documents.map((d) => ({ kind: "document", title: d.title, class: d.class })),
        { kind: "authorization", authorization_kind: "e_records", scope: {} },
        { kind: "authorization", authorization_kind: "data_sharing", scope: { ...named, data_classes: ["Application", "Bank statements"] } },
        { kind: "authorization", authorization_kind: "credit_pull", scope: { ...named, pull_type: pullType } },
        { kind: "authorization", authorization_kind: "application", scope: { ...named, product: f.funded.product } },
        { kind: "authorization", authorization_kind: "fee_terms", scope: {} },
      ],
    }),
    "make the document link",
  );
  const requests = must(await db.from("document_requests").select("id, kind").eq("link_id", linkId).order("position"), "read the link's requests");

  // The client, on the link (the /d/ routes' calls): each authorization ticked, the statements uploaded and sealed under their row
  const link = { p_client_id: clientId, p_token_hash: hash };
  for (const r of requests.filter((x) => x.kind === "authorization")) {
    must(await db.rpc("link_authorize", { ...link, p_request_id: r.id, p_ip: null as unknown as string, p_user_agent: CLIENT_AGENT }), "record the client's authorization");
  }
  const statements: number[] = [];
  for (const r of requests.filter((x) => x.kind === "document")) {
    const dataKey = generateDataKey();
    const [row] = must(
      await db.rpc("link_document_begin", { ...link, p_request_id: r.id, p_mime: "application/pdf", p_size: PDF.length, p_wrapped_key: bytea(await wrapKey(kek, dataKey)), p_kek_version: "v1" }),
      "start the client's upload",
    );
    if (!row) throw new Error("Could not start the client's upload: no row");
    await upload(db, row.storage_path, await sealPlaceholder(dataKey, row.id, row.class as VaultClass));
    done(await db.rpc("link_document_complete", { ...link, p_document_id: row.id }), "finish the client's upload");
    // staff review it (the Documents panel's Accept)
    done(await owner.session.rpc("document_request_review", { p_request_id: r.id, p_status: "accepted", p_reason: null as unknown as string }), "accept the statements");
    statements.push(row.id);
  }

  // Staff package it for the lender (the package check passes: FR45 lender, the four authorizations) and mark it sent with the statements
  const submissionId = must(
    await owner.session.rpc("submission_package", {
      p_opportunity_id: dealId,
      p_lender_id: lenderId,
      p_product: f.funded.product,
      p_issuer: null as unknown as string,
      p_channel: lender.channel ?? "email",
      p_stacking_ack: false,
    }),
    "package the submission",
  );
  done(await owner.session.rpc("submission_mark_sent", { p_submission_id: submissionId, p_document_ids: statements, p_field_keys: [] }), "mark the submission sent");

  // The lender's offer: recorded, its disclosure stored and the offer published onto the client's open link
  const status = (s: string) => owner.session.rpc("submission_set_status", { p_submission_id: submissionId, p_status: s, p_decline_code: null as unknown as string });
  done(await status("offer"), "record the lender's offer");
  const offer = must(
    await owner.session.from("offers").insert({ ...mine, submission_id: submissionId, opportunity_id: dealId, ...f.funded.offer }).select("id").single(),
    "record the offer",
  );
  const disclosure = await storeDocument(db, owner, kek, { clientId, contactId, opportunityId: dealId, cls: "lender_disclosure" });
  done(await owner.session.rpc("offer_publish", { p_offer_id: offer.id, p_disclosure_document_id: disclosure, p_no_disclosure_reason: null as unknown as string }), "publish the offer");

  // The client opens the disclosure on the link (logged, no user: FR48), then accepts the offer (FR47); then staff record the lender's
  // acceptance (FR46b), move the deal to Closing, store the funding confirmation and mark it funded today: the fee line and the commission
  // come from deal_mark_funded (no direct insert: CR024)
  must(await db.rpc("link_disclosure_open", { ...link, p_offer_id: offer.id }), "open the disclosure on the link");
  done(await db.rpc("link_offer_choice", { ...link, p_offer_id: offer.id, p_choice: "accepted", p_user_agent: CLIENT_AGENT }), "record the client's choice");
  done(await status("accepted"), "record the lender's acceptance");
  done(await owner.session.rpc("move_opportunity", { p_opportunity_id: dealId, p_stage_id: ids.stage("business_funding", "closing") }), "move the deal to Closing");
  await storeDocument(db, owner, kek, { clientId, contactId, opportunityId: dealId, cls: "funding_confirmation" });
  const marked = must(
    await owner.session.rpc("deal_mark_funded", {
      p_opportunity_id: dealId,
      p_lender_id: lenderId,
      p_funded_on: localDate(new Date(), plan.timezone),
      p_funded_cents: f.funded.fundedCents,
      p_net_disbursed_cents: f.funded.netDisbursedCents,
    }),
    "mark the deal funded",
  ) as { fee?: string; commission?: string };
  if (marked.fee !== "created" || marked.commission !== "created") throw new Error(`Mark funded made no fee line or commission: ${JSON.stringify(marked)}`);

  // ---- readiness inputs (FR38's upsert) and the business credit deal's tradelines, each verified on a dated, sourced report (FR34)
  for (const r of f.readiness) {
    must(await owner.session.rpc("save_readiness_inputs", { p_client_id: clientId, p_contact_id: ids.contactIds[r.contact]!, p_inputs: r.inputs as Json }), "save the readiness inputs");
  }
  const creditDeal = ids.dealIds[f.tradelines.deal]!;
  for (const t of f.tradelines.rows) {
    const line = must(
      await owner.session
        .from("tradelines")
        .insert({ ...mine, opportunity_id: creditDeal, vendor: t.vendor, type: t.type, approved_on: t.approvedOn, limit_cents: t.limitCents, terms: t.terms })
        .select("id")
        .single(),
      `add the tradeline ${t.vendor}`,
    );
    must(
      await owner.session.from("tradeline_reports").insert({ ...mine, tradeline_id: line.id, bureau: t.bureau, seen_on: t.seenOn, source_note: t.source }).select("id").single(),
      `record the verified report of ${t.vendor}`,
    );
  }

  console.log(
    `${plan.name}: ${f.lenders.length} demo lenders, ${directory.added} directory programs, 1 deal funded ($${(f.funded.fundedCents / 100).toLocaleString("en-US")}; fee line and commission made), ${f.tradelines.rows.length} verified tradelines, 1 open document link (token not kept)`,
  );
}

// ---------------------------------------------------------------- main

async function main() {
  const arg = process.argv[2];
  if (process.argv.length > 3 || (arg !== undefined && arg !== "reset")) throw new Error("Usage: npm run demo:seed   or   npm run demo:reset");
  const reset = arg === "reset";
  const db = localServiceClient(); // stops here unless the Supabase URL is local
  const appUrl = parseAppUrl(process.env.APP_URL, "http://localhost:3000"); // for the login note; checked before anything is written
  const kek = demoKek(process.env.VAULT_KEK_V1); // and here without the vault key (.env.local is loaded by now); the value is never shown

  const { data: existing, error } = await db.from("agencies").select("id").eq("is_demo", true);
  if (error) throw error;
  if (existing.length && !reset) throw new Error("The demo workspace already exists. Run npm run demo:reset to delete it and build it again.");
  if (reset && existing.length) {
    // Only agencies flagged is_demo; their clients and everything under them go with them (on delete cascade). A deleted vault row does not
    // delete its object in Storage, so the demo's files are found first and removed once the rows are gone.
    const files = must(
      await db.from("vault_documents").select("storage_path, clients!inner(agency_id)").in("clients.agency_id", existing.map((a) => a.id)),
      "find the demo's vault files",
    );
    const { error: deleteError } = await db.from("agencies").delete().eq("is_demo", true);
    if (deleteError) throw deleteError;
    if (files.length > 0) {
      const { error: storageError } = await db.storage.from("vault").remove(files.map((file) => file.storage_path));
      if (storageError) throw new Error(`Could not remove the demo's vault files: ${storageError.message}`);
    }
    console.log(`Deleted ${existing.length} demo workspace(s) and ${files.length} vault file(s).`);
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

  // Plans and prices: the launch offer (the FR72 prices), saved as the Plans and prices page saves it, so the clients below are put on its plans.
  const { plans: offerPlans, guarantee, terms, annual_discount_bp, faq, addons } = DEFAULT_OFFER;
  must(
    await owner.session
      .from("agency_offer")
      .upsert(
        { agency_id: agency.id, plans: offerPlans as unknown as NonNullable<Json>, guarantee, terms, annual_discount_bp, faq, addons: addons as unknown as NonNullable<Json>, updated_by: owner.userId },
        { onConflict: "agency_id" },
      )
      .select("agency_id"),
    "save the demo agency's plans and prices",
  );

  const plans = generateDemo({ seed: 2026, now: new Date(), packs: loadAllPacks() });
  const total: Counts = { contacts: 0, deals: 0, tasks: 0, notes: 0, stageChanges: 0, consents: 0 };
  const clientIds = new Map<string, number>();
  for (const plan of plans) {
    const counts = await seedClient(db, owner, agency.id, plan, kek);
    clientIds.set(plan.key, counts.clientId);
    for (const key of Object.keys(total) as (keyof Counts)[]) total[key] += counts[key];
    console.log(`${plan.name}: ${counts.contacts} contacts, ${counts.deals} deals, ${counts.tasks} tasks, ${counts.notes} notes, ${counts.stageChanges} stage changes, ${counts.consents} consents, ${plan.plan === "own" ? "own account" : `${plan.plan} plan`}`);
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
