// Usage: npm run demo:seed     builds the demo workspace "Trifecta Demo" with six sample clients (docs/demo.md); once built, it changes nothing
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
// Workflows (seedWorkflows): the templates each client's pack installed are switched on by the demo owner as the Workflows page does, and
// their sample runs (demoWorkflows) are written with the service role, every message as "Demo: not sent". Last, the seed reads Agency HQ as
// the demo owner and stops unless "Workflow failing" is on exactly the client with the failed sample run.
// Audits (seedAudit, seedReadiness): Trifecta (Demo)'s two prospects, each frozen as Freeze report does; the HVAC prospect's owner interview
// is saved through the save definer as the demo owner, and its report shows page 2 with Show hours and money back on (docs/demo.md "Audit").
// The funding client also gets the 10/10 walk-through's set (seedWalkThrough, Task C581: funding F-2 spec §16).
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomInt, randomUUID, scryptSync } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import { addLenderDirectory } from "@/lib/data/lenders";
import { parseDefinition, type WorkflowNode } from "@/lib/automation/definition";
import { applyAuditToDraft, loadAuditForProposal } from "@/lib/business-audit/for-proposal";
import { INDUSTRY_AUDITS } from "@/lib/business-audit/industries";
import type { SavedInterview } from "@/lib/business-audit/interview";
import { getAudit } from "@/lib/business-audit/load";
import { answersFinishSchema, answersReadSchema, type BusinessType, PACK_BUSINESS_TYPES } from "@/lib/business-audit/readiness-registry";
import { buildAuditReport } from "@/lib/business-audit/report";
import { connectionProviders, neededConnectors, type NeedsStatus, workflowNeeds } from "@/lib/automation/needs";
import { publishErrors } from "@/lib/automation/publish-check";
import type { Database, Json } from "@/lib/database.types";
import { type FieldDefinition, validateCustom } from "@/lib/fields/validate";
import { plural } from "@/lib/format";
import { clientFlags, FLAG_LABELS } from "@/lib/hq/flags";
import { type RawHqRow, toHqRows } from "@/lib/hq/summary";
import { DOCS_REMINDER_DAYS, LINK_EXPIRY_DAYS } from "@/lib/funding/thresholds";
import { formatPhone } from "@/lib/contacts/phone";
import { answersJson, applicationAnswers, applicationPdf, type ApplicationRows, applicationText } from "@/lib/funding/application-pdf";
import { footedPlain } from "@/lib/funding/footer";
import { FUNDING_KINDS, homeSchema, INTAKE_FORM_VERSION, intakeFormText, step2Schema, step3Schema } from "@/lib/funding/intake";
import { type FigureKey, proposeFigures, type SavedPeriod } from "@/lib/funding/statements";
import { portalDisclosureText } from "@/lib/signing/disclosure";
import { describeScope, signedApplicationText } from "@/lib/vault/link-text";
import { loadAllPacks } from "@/lib/packs/load";
import { CATALOG } from "@/lib/proposals/catalog";
import { prefillDraft, type RoiPack } from "@/lib/proposals/draft";
import { MODULES } from "@/lib/proposals/modules";
import { DEFAULT_OFFER } from "@/lib/proposals/offer";
import { newLinkToken } from "@/lib/proposals/token";
import { localDate } from "@/lib/time";
import { generateDataKey, seal, wrapKey } from "@/lib/vault/crypto";
import { runChecks, saveCheck } from "@/lib/outreach/checks-pipeline";
import { loadCompanyFacts } from "@/lib/outreach/company-facts";
import type { FactCheck } from "@/lib/outreach/fact-check";
import type { FactSheet } from "@/lib/outreach/fact-sheet";
import { TRADE_WORDS } from "@/lib/outreach/phrases";
import { scopedDb } from "@/lib/sync/scoped-db";
import { documentContext, type VaultClass } from "@/lib/vault/files";
import {
  DEMO_CALENDAR_EMAILS,
  DEMO_OWNER_NAME,
  DEMO_SOURCE,
  DEMO_STAFF,
  DEMO_WEEK,
  type DemoApplicant,
  type DemoAuditPlan,
  type DemoClient,
  type DemoStatements,
  type DemoRunStep,
  type DemoWalkFile,
  type DemoWorkflowPlan,
  demoAudit,
  demoCalendars,
  demoReadiness,
  demoProspecting,
  demoConversations,
  demoSendingRules,
  demoKek,
  demoFolders,
  demoWorkflows,
  generateDemo,
  placeholderPdf,
  sealPlaceholder,
  statementPeriod,
  WALK_FUNDED_BUSINESS_DAYS,
  walkThroughPlan,
  withChanges,
} from "./demo-data";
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
async function createDemoUser(db: Db, email: string, name?: string): Promise<DemoUser> {
  const password = randomBytes(18).toString("base64url");
  const { data: created, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, ...(name && { user_metadata: { full_name: name } }) });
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

function writeLogin(owner: DemoUser, staff: DemoUser, appUrl: string, portals: PortalLink[]): string {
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
      // Task F1-8: the funding client's portal pages, as its clients would open them (docs/demo.md "The funding walk-through")
      "## Funding portal links (no login: each opens the client's own page)",
      "",
      ...portals.map((p) => `- ${p.label}: ${appUrl}/d/${p.token}`),
      "",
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

async function seedClient(db: Db, owner: DemoUser, agencyId: number, plan: DemoClient, kek: Uint8Array): Promise<Counts & { ids: Seeded; portals: PortalLink[] }> {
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

  // The web leads come last in the plan and are delivered through the client's lead webhook later (seedWorkflows), so nothing here may
  // point at them: they get their ids when they are delivered.
  const handMade = plan.contacts.filter((c) => !c.delivered);
  const lead = (i: number | null) => i !== null && i >= handMade.length;
  if (plan.contacts.slice(handMade.length).some((c) => !c.delivered)) throw new Error(`${plan.name}: the web leads must come last in the plan`);
  if ([...plan.deals.map((d) => d.contact), ...plan.tasks.map((t) => t.contact), ...plan.notes.map((n) => n.contact), ...plan.consents.map((c) => c.contact)].some(lead)) {
    throw new Error(`${plan.name}: a record of the plan points at a web lead before it is delivered`);
  }
  const contactIds = inOrder(
    must(
      await db
        .from("contacts")
        .insert(
          handMade.map((c) => ({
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
    handMade.length,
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

  // A stage checklist a workflow added is dated when it did, and goes to the deal's owner as the engine assigns it; the rest are the owner's.
  const madeNow = new Date().toISOString();
  const taskIds = inOrder(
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
            assignee_user_id: t.unassigned ? null : owner.userId,
            checklist_stage_id: t.checklist ? stage(t.checklist.pipeline, t.checklist.stage) : null,
            checklist_item: t.checklist ? t.checklist.item : null,
            created_at: t.createdAt ?? madeNow,
          })),
        )
        .select("id"),
      "add the tasks",
    ),
    plan.tasks.length,
    "tasks",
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

  const ids: Seeded = { clientId, contactIds, dealIds, taskIds, stage };
  const portals = plan.funding ? await seedFunding(db, owner, plan, ids, kek) : [];

  return { ids, portals, contacts: plan.contacts.length, deals: plan.deals.length, tasks: plan.tasks.length, notes: notes.length, stageChanges: moves.length, consents: plan.consents.length };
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

type Seeded = { clientId: number; contactIds: number[]; dealIds: number[]; taskIds: number[]; stage: (pipeline: string, key: string) => number };

// The funding client's records (docs/demo.md "Trifecta Funding (Demo)"), in the order of Dave's path in tests/e2e/funding-hq.spec.ts.
// Lenders and their criteria are written with the service role, as tests/e2e/users.ts seedFundingLenders does (a lender's status is
// written only at insert). Everything a member does goes through the demo owner's session; what the client does on
// the link goes through the functions the /d/ routes call with the service role. The link's token is never kept, printed or logged: only
// its hash is made, so nobody can open the link. No step sets a legal hold (FR22).
async function seedFunding(db: Db, owner: DemoUser, plan: DemoClient, ids: Seeded, kek: Uint8Array): Promise<PortalLink[]> {
  const f = plan.funding!;
  const { clientId } = ids;
  const mine = { client_id: clientId };

  // The program directory, as the lender page's reload adds it (real public programs, status prospect). Task F1-8: no state rules are loaded
  // (Renan 2026-11-07: no state rules, warnings or registration tracker; EN757: no state deadline shows on either HQ); every offer of the demo
  // is published with the lender's disclosure, which needs none.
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
  const now = Date.now();
  const expiresAt = new Date(now + LINK_EXPIRY_DAYS * DAY_MS).toISOString();
  const linkId = must(
    await owner.session.rpc("document_link_create", {
      p_client_id: clientId,
      p_contact_id: contactId,
      p_opportunity_id: dealId,
      p_expires_at: expiresAt,
      p_due_at: new Date(now + DOCS_REMINDER_DAYS * DAY_MS).toISOString(),
      p_items: [
        ...f.funded.documents.map((d) => ({ kind: "document", title: d.title, class: d.class })),
        { kind: "authorization", authorization_kind: "e_records", scope: {} },
        { kind: "authorization", authorization_kind: "data_sharing", scope: { ...named, data_classes: ["Application", "Bank statements"] } },
        { kind: "authorization", authorization_kind: "credit_pull", scope: { ...named, pull_type: pullType } },
        { kind: "authorization", authorization_kind: "application", scope: { ...named, product: f.funded.product } },
        { kind: "authorization", authorization_kind: "fee_terms", scope: f.funded.fee }, // FX-0: the fee consent names the fee
      ],
    }),
    "make the document link",
  );
  // the server issues its token (EN153, as issueDocumentLink does); the token itself is dropped here
  const { hash } = newLinkToken();
  done(await db.rpc("document_link_issue_token", { p_client_id: clientId, p_link_id: linkId, p_token_hash: hash, p_expires_at: expiresAt }), "issue the link's token");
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
    `${plan.name}: ${f.lenders.length} demo lenders, ${directory.added} directory programs, 1 deal funded ($${(f.funded.fundedCents / 100).toLocaleString("en-US")}; fee line and commission made), ${f.tradelines.rows.length} verified tradelines`,
  );
  const portals = await seedDesk(db, owner, plan, ids, kek, { lenderIds, fundedLink: linkId });
  console.log(`  Walk-through (funding F-2 spec §16): ${await seedWalkThrough(db, owner, plan, clientId, kek, lenderIds)}`);
  return portals;
}

// ---------------------------------------------------------------- the funding desk (Task F1-8)

// A portal page's address for .demo/login.md (git-ignored, local only): a token added to the link as a staff link's issue adds one, its hash
// stored and the token itself written only to that file, so the funding portal can be shown in a demo. Never printed.
type PortalLink = { label: string; token: string };
async function portalToken(db: Db, clientId: number, linkId: number, label: string): Promise<PortalLink> {
  const { token, hash } = newLinkToken();
  done(await db.rpc("link_token_add", { p_client_id: clientId, p_link_id: linkId, p_token_hash: hash, p_reason: "staff" }), "add a portal link's token");
  return { label, token };
}

// The superuser's query on the local stack (`supabase db query --local`, as the e2e fixtures run theirs; the checks above already proved the
// stack is local). Only for rows no API role may write, which the app writes only from its reader's worker: the statement reads.
// One statement (the CLI prepares it); it throws on an error. localRun is for a statement with no rows (a DO block), whose output is not JSON.
const localRun = (query: string) =>
  execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json", query], {
    encoding: "utf8",
    stdio: "pipe",
  });
function localSql<T>(query: string): T[] {
  return JSON.parse(localRun(query)) as T[];
}
const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`;
const sqlArray = (values: readonly (number | string)[], type: string) => `'{${values.join(",")}}'::${type}[]`;

// Three months of statements on a deal, each a placeholder bank statement the owner stores in the vault, read as the reader's worker saves
// a read: the read, its month and its flag written as rows (never through a queued read a worker could take: no model is called, nothing
// is sent anywhere). With `confirmed`, the owner confirms the six numbers through the Review panel's own function, each at what the
// reader's rule (proposeFigures) gives, the proposal kept with it (C471).
async function readStatements(db: Db, owner: DemoUser, kek: Uint8Array, clientId: number, contactId: number | null, dealId: number, s: DemoStatements) {
  const saved: SavedPeriod[] = [];
  const readIds: number[] = [];
  for (const m of s.months) {
    const documentId = await storeDocument(db, owner, kek, { clientId, contactId, opportunityId: dealId, cls: "bank_statement" });
    const sha = createHash("sha256").update(`demo statement ${documentId}`).digest("hex");
    const p = statementPeriod(m);
    const [read] = localSql<{ id: number }>(
      `with r as (insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, requested_by, file_sha256, page_count, pages_scanned, read_at)
                  values (${clientId}, ${dealId}, ${documentId}, 'read', '${owner.userId}', '\\x${sha}'::bytea, 4, '{1,2,3,4}', clock_timestamp()) returning id)
       insert into public.statement_periods (client_id, read_id, opportunity_id, account_last4, period_start, period_end, beginning_cents, beginning_page, ending_cents, ending_page,
                                             deposits_cents, deposits_page, withdrawals_cents, withdrawals_page, non_sales_cents, non_sales_pages, balance_sum_cents, balance_days,
                                             balance_pages, lowest_balance_cents, nsf_dates, nsf_pages, negative_dates, negative_pages, positions, unread_pages)
       select ${clientId}, r.id, ${dealId}, ${sqlText(p.account_last4!)}, '${p.period_start}', '${p.period_end}', ${p.beginning_cents}, ${p.beginning_page}, ${p.ending_cents},
              ${p.ending_page}, ${p.deposits_cents}, ${p.deposits_page}, ${p.withdrawals_cents}, ${p.withdrawals_page}, ${p.non_sales_cents}, ${sqlArray(p.non_sales_pages, "int")},
              ${p.balance_sum_cents}, ${p.balance_days}, ${sqlArray(p.balance_pages, "int")}, ${p.lowest_balance_cents}, ${sqlArray(p.nsf_dates, "date")},
              ${sqlArray(p.nsf_pages, "int")}, ${sqlArray(p.negative_dates, "date")}, ${sqlArray(p.negative_pages, "int")}, '[]'::jsonb, ${sqlArray(p.unread_pages, "int")}
       from r returning read_id as id`,
    );
    saved.push({ ...p, read_id: read!.id, file: `statement-${m.month}.pdf`, file_sha256: sha, page_count: 4, pages_scanned: [1, 2, 3, 4] });
    readIds.push(read!.id);
  }
  localSql(
    `insert into public.statement_flags (client_id, read_id, kind, page, detail) values (${clientId}, ${readIds[s.flag.month]}, ${sqlText(s.flag.kind)}, ${s.flag.page}, ${sqlText(s.flag.detail)}) returning id`,
  );
  if (!s.confirmed) return;
  const proposal = proposeFigures(saved);
  // after every read above, as the database wrote them (FN008 refuses a confirm only for a read newer than this)
  const seen = localSql<{ at: string }>(`select to_char(max(read_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at from public.statement_reads where client_id = ${clientId} and opportunity_id = ${dealId}`)[0]!.at;
  for (const [key, figure] of Object.entries(proposal.figures) as [FigureKey, { value: number | null }][]) {
    if (figure.value === null) throw new Error(`The demo statements give no ${key}`);
    done(
      await owner.session.rpc("statement_figure_confirm", {
        p_opportunity_id: dealId, p_key: key, p_value: figure.value, p_note: null as unknown as string, p_seen_at: seen, p_corrected: false, p_proposed: figure.value,
      }),
      `confirm the ${key} number`,
    );
  }
}

// ES-2a fix round 4 (EN1001): the portal signs only for a browser that passed the code emailed to the link's contact (fix round 1, item 1),
// so the applicant passes it as /d/<token>/code does: link_code_message_begin and link_code_message_finish as sendLinkCode calls them, with
// the seed in the email provider's place (the demo client is no typed demo one, so the code is emailed, not shown; the seed reads it from
// its own mock, as the integration tests read theirs, and calls no provider), then link_identity_try as tryLinkCode calls it. The stored
// email is sendLinkCode's, with the funding footer. Returns the pass's session hash, which the sign definers check (p_session_hash).
async function passPortalCode(db: Db, clientId: number, on: { p_client_id: number; p_token_hash: string }) {
  const client = must(await db.from("clients").select("name, pack_key").eq("id", clientId).single(), "read the client");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0"); // as emailCode
  const salt = randomBytes(16);
  const hash = bytea(scryptSync(code, salt, 32)); // as codeHash; the typed code hashes the same with the salt link_identity_state gives
  const text = [
    "Hello there,", "", `Your code to sign your documents with ${client.name} is [code]`, "", "Type it on your secure page, above the Sign button. It works for 10 minutes, once.",
    "", "If you did not ask for a code, you can ignore this email. Nobody can sign or open the document without it.", "", client.name,
  ].join("\n");
  const { body } = await footedPlain(scopedDb(db, clientId), client, text);
  const begun = must(
    await db.rpc("link_code_message_begin", { ...on, p_code_salt: bytea(salt), p_code_hash: hash, p_subject: `Your code to sign with ${client.name}`, p_body: body }),
    "ask for the portal's code",
  ) as { go: boolean; message_id?: number; reason?: string };
  if (!begun.go || !begun.message_id) throw new Error(`The portal's code was not sent: ${begun.reason ?? "no reason"}`);
  done(
    await db.rpc("link_code_message_finish", { p_client_id: clientId, p_message_id: begun.message_id, p_provider_id: `demo-${begun.message_id}`, p_error_code: null as unknown as string }),
    "record the code email",
  );
  const session = newLinkToken();
  const tried = must(await db.rpc("link_identity_try", { ...on, p_hash: hash, p_session_hash: session.hash, p_ip: null as unknown as string, p_user_agent: CLIENT_AGENT }), "type the portal's code");
  if (tried !== "passed") throw new Error(`The portal's code did not pass: ${tried}`);
  return session.hash;
}

// Someone applying on the client's online application (/apply/<slug>): step 1 through the page's own definer (as the send route calls it,
// with the service role), then steps 2 and 3 as the portal's answers route posts them, checked by the same schemas. With `sign`, the
// portal's sign steps: the two permissions ticked (link_authorize), the application composed from the deal's answers (application-pdf.ts),
// its PDF sealed and stored, link_application_sign, the exact text kept (link_application_text: View shows it), then the signature itself
// recorded on the request, as signing's sign step leaves it (the signed copy a placeholder PDF). Returns the deal and its link.
async function apply(db: Db, owner: DemoUser, kek: Uint8Array, plan: DemoClient, clientId: number, slug: string, a: DemoApplicant, broker: { email: string; phone: string }) {
  const answer = must(
    await db.rpc("funding_intake_submit", {
      p_client: slug,
      p_answers: { first_name: a.first, last_name: a.last, email: a.email, phone: a.phone, ownership_percent: a.share, texts: a.texts, marketing: false } as Json,
      p_ip: "",
      p_user_agent: CLIENT_AGENT,
      p_form_version: INTAKE_FORM_VERSION,
      p_form_sha256: `\\x${createHash("sha256").update(intakeFormText(), "utf8").digest("hex")}`,
    }),
    `submit ${a.first} ${a.last}'s application`,
  );
  if (answer !== "email") throw new Error(`The online application answered ${answer} for ${a.email}`);
  const contact = must(await db.from("contacts").select("id").eq("client_id", clientId).eq("email", a.email).single(), "find the applicant");
  const link = must(
    await db.from("document_links").select("id, opportunity_id").eq("client_id", clientId).eq("contact_id", contact.id).eq("source", "online_application").single(),
    "find the application's link",
  );
  const dealId = link.opportunity_id!;
  must(await owner.session.from("opportunities").update({ owner_user_id: owner.userId }).eq("id", dealId).select("id"), "take the new file"); // the specialist card names them
  const { token, hash } = newLinkToken();
  done(await db.rpc("link_token_add", { p_client_id: clientId, p_link_id: link.id, p_token_hash: hash, p_reason: "continue" }), "add the application's token");
  const on = { p_client_id: clientId, p_token_hash: hash };
  const day = new Date(`${localDate(new Date(), plan.timezone)}T12:00:00Z`); // the client's today, as the page checks the steps (C469)
  done(await db.rpc("link_application_answers", { ...on, p_step: 2, p_answers: step2Schema(day).parse(a.step2) as Json }), "save step 2");
  if (a.step3) {
    const { kind, ...rest } = step3Schema(day).parse(a.step3);
    done(await db.rpc("link_application_answers", { ...on, p_step: 3, p_answers: { ...rest, product: FUNDING_KINDS[kind] } as Json }), "save step 3");
  }
  if (a.home) done(await db.rpc("link_application_answers", { ...on, p_step: 4, p_answers: homeSchema.parse(a.home) as Json }), "save step 4"); // F2-C1
  if (!a.sign) return { dealId, token };

  // the permissions signed with the application, each ticked
  const boxes = must(
    await db.from("document_requests").select("id, kind, authorization_kind, scope, authorization_texts(title, body)").eq("link_id", link.id).eq("kind", "authorization").order("position"),
    "read the application's permissions",
  );
  for (const box of boxes) must(await db.rpc("link_authorize", { ...on, p_request_id: box.id, p_ip: null as unknown as string, p_user_agent: CLIENT_AGENT }), "tick a permission");
  // the application as the sign route composes it: the deal's answers, its applicant and business, nothing on file in the vault
  const deal = must(await db.from("opportunities").select("custom, contacts(id, first_name, last_name, email, phone, custom, company_id)").eq("id", dealId).single(), "read the application");
  const person = deal.contacts!;
  const company = person.company_id === null ? null : must(await db.from("companies").select("name, domain, custom").eq("id", person.company_id).single(), "read the business");
  // F2-D: the loans or advances step 2 saved are the deal's rows, as the sign route reads them
  const advances = must(await db.from("funding_advances").select("lender_name, balance_cents, payment_cents, payment_every, source").eq("opportunity_id", dealId).order("id"), "read the advances");
  // EN918 (M3): typed as the sign route's rows, so a field the answers need is never left out unseen; only the jsonb custom values are cast
  const custom = (v: unknown) => v as Record<string, unknown> | null;
  const rows: ApplicationRows = {
    deal: { custom: custom(deal.custom) },
    applicant: { ...person, custom: custom(person.custom) },
    company: company && { ...company, custom: custom(company.custom) },
    others: [],
    values: [],
    advances,
  };
  const answers = applicationAnswers(rows);
  const { bytes, pages } = await applicationPdf(answers, plan.name);
  const dataKey = generateDataKey();
  const [begun] = must(
    await db.rpc("link_application_document_begin", { ...on, p_size: bytes.length, p_wrapped_key: bytea(await wrapKey(kek, dataKey)), p_kek_version: "v1" }),
    "start the application's file",
  );
  await upload(db, begun!.storage_path, await seal(dataKey, bytes, documentContext(begun!.id, "contract")));
  const passed = { ...on, p_session_hash: await passPortalCode(db, clientId, on) }; // the code step, before Sign
  const signed = must(
    await db.rpc("link_application_sign", {
      ...passed,
      p_document_id: begun!.id,
      p_sha256: `\\x${createHash("sha256").update(bytes).digest("hex")}`,
      p_page_count: pages,
      p_answers_sha256: `\\x${createHash("sha256").update(answersJson(answers)).digest("hex")}`, // C575, as the sign route keeps it (EN908 M9)
    }),
    "sign the application",
  ) as { request_id: number; signer_id: number };
  // the text step 5 showed, kept with the request, as the sign route builds it (Task F1-11 part B, C479: signedApplicationText from the pure
  // link-text module, each permission with its scope in words, so View shows the scope lines too)
  const disclosure = portalDisclosureText({ name: plan.name, email: broker.email, phone: formatPhone(broker.phone) });
  const lines = signedApplicationText(
    applicationText(answers, plan.name),
    boxes.flatMap((b) => (b.authorization_texts ? [{ ...b.authorization_texts, scope: describeScope(b.scope, b.authorization_kind) }] : [])),
    disclosure,
  );
  done(await db.rpc("link_application_text", { ...passed, p_request_id: signed.request_id, p_lines: lines }), "keep the signed application's text");
  const at = new Date().toISOString();
  const copy = await storeDocument(db, owner, kek, { clientId, contactId: person.id, opportunityId: dealId, cls: "contract" });
  must(
    await db.from("signing_signers").update({ status: "signed", signed_at: at, signed_name: `${a.first} ${a.last}`, method: "typed" }).eq("id", signed.signer_id).select("id"),
    "record the signature",
  );
  must(
    await db
      .from("signing_requests")
      .update({ status: "signed", signed_at: at, signed_document_id: copy, signed_sha256: `\\x${createHash("sha256").update(PDF).digest("hex")}` })
      .eq("id", signed.request_id)
      .select("id"),
    "record the signed application",
  );
  return { dealId, token };
}

// Task F1-8 (funding spec §23's F1-8 row; docs/demo.md "The funding walk-through"): the records that light up every F-1 screen. The broker
// profile (§9) and the online application's page; two online applications, one stopped after step 2 and one signed; statements read as
// rows on two deals, one with the six numbers confirmed; the client's file at Offers on its portal (two lenders' offers with the new figures,
// a lender's item asked, texts agreed); five files funded in earlier months through Mark funded, with the lender's payments, a clawback and a
// late one; the funded file's contact stopping sharing. Members' steps go through the demo owner's session and the app's own functions;
// the rows the e2e fixtures write as rows (the reads, the lenders' submissions, a consent on record) with the service role. Everything stays
// in the demo agency's funding client, so demo:reset deletes it with the agency (and its vault files from Storage).
async function seedDesk(db: Db, owner: DemoUser, plan: DemoClient, ids: Seeded, kek: Uint8Array, made: { lenderIds: number[]; fundedLink: number }): Promise<PortalLink[]> {
  const f = plan.funding!;
  const d = f.desk;
  const { clientId } = ids;
  const mine = { client_id: clientId };
  const lenderOf = (name: string) => made.lenderIds[f.lenders.findIndex((l) => l.name === name)] ?? missing(`the lender ${name}`);
  const contactOf = (deal: number) => ids.contactIds[plan.deals[deal]!.contact]!;
  const portals: PortalLink[] = [];

  // (a) the broker profile, as its page saves it, and the online application's page (the client's booking slug)
  must(await owner.session.from("broker_profiles").upsert({ ...mine, ...d.broker }, { onConflict: "client_id" }).select("id"), "save the broker profile");
  must(await db.from("clients").update({ booking_slug: d.slug }).eq("id", clientId).select("id"), "set the online application's address");

  // files funded on earlier days (fix round 1, EN756 I2: each record after what it rests on): the client's permissions to share the file with
  // Example Capital and for its soft credit check, on the day the plan gives (rows on the local stack, as the link's agreement leaves
  // them; link_authorize stamps only now); Example Capital's submission after them, sent and accepted (a row, as the e2e fixtures seed it);
  // the funding confirmation stored, then Mark funded on its day, whose close and stage change are put on that day too; then what the
  // lender paid, and a clawback
  const capital = lenderOf("Example Capital (Demo)");
  const capitalNamed = `jsonb_build_object('lender_ids', jsonb_build_array(${capital}), 'lender_names', jsonb_build_array('Example Capital (Demo)'))`;
  for (const h of d.history) {
    const dealId = ids.dealIds[h.deal]!;
    const grants = localSql<{ id: number }>(
      `insert into public.authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at, user_agent)
       select ${clientId}, ${contactOf(h.deal)}, ${dealId}, t.kind, 'granted', t.id, t.body_sha256,
              ${capitalNamed} || case t.kind when 'data_sharing' then '{"data_classes": ["Application", "Bank statements"]}'::jsonb else '{"pull_type": "soft"}'::jsonb end,
              ${sqlText(h.agreedAt)}::timestamptz, ${sqlText(CLIENT_AGENT)}
       from public.authorization_texts t where t.client_id = ${clientId} and t.kind in ('data_sharing', 'credit_pull') order by t.kind returning id`,
    );
    must(
      await db
        .from("submissions")
        .insert({
          ...mine, opportunity_id: dealId, lender_id: capital, product: "Term loan", authorization_ids: grants.map((g) => g.id), status: "accepted",
          submitted_at: h.sentAt, offer_at: h.decidedAt, decided_at: h.decidedAt,
        })
        .select("id"),
      `send ${plan.deals[h.deal]!.name} to Example Capital`,
    );
    await storeDocument(db, owner, kek, { clientId, contactId: contactOf(h.deal), opportunityId: dealId, cls: "funding_confirmation" });
    const marked = must(
      await owner.session.rpc("deal_mark_funded", {
        p_opportunity_id: dealId, p_lender_id: lenderOf("Example Capital (Demo)"), p_funded_on: h.fundedOn, p_funded_cents: h.cents, p_net_disbursed_cents: h.cents,
      }),
      `mark ${plan.deals[h.deal]!.name} funded`,
    ) as { commission?: string };
    if (marked.commission !== "created") throw new Error(`Mark funded made no commission for ${plan.deals[h.deal]!.name}: ${JSON.stringify(marked)}`);
    // Mark funded closes the deal and logs its move to Funded now; the file funded on its own day, so both are put on that day (C483: at
    // 11:00, or now when the file funds today and it is not 11:00 yet)
    localSql(
      `with o as (update public.opportunities set closed_at = ${sqlText(h.fundedAt)}::timestamptz where client_id = ${clientId} and id = ${dealId} returning id)
       update public.activities a set created_at = ${sqlText(h.fundedAt)}::timestamptz from o
       where a.client_id = ${clientId} and a.opportunity_id = o.id and a.type = 'stage_change' and a.created_at > now() - interval '10 minutes' returning a.id`,
    );
    const commission = must(await owner.session.from("commissions").select("id").eq("opportunity_id", dealId).single(), "find the commission");
    if (h.paid) done(await owner.session.rpc("commission_record", { p_commission_id: commission.id, p_received_cents: h.paid.cents, p_received_on: h.paid.on }), "record the lender's payment");
    if (h.clawback) {
      done(await owner.session.rpc("commission_clawback", { p_commission_id: commission.id, p_cents: h.clawback.cents, p_on: h.clawback.on, p_reason: h.clawback.reason }), "record the clawback");
    }
  }

  // the funded file's contact stops sharing with lenders, as the consent card's Stop sharing does: What you signed says "Stopped on"
  const fundedContact = contactOf(d.stopSharing);
  const grants = must(
    await owner.session.from("authorizations").select("id").eq("contact_id", fundedContact).eq("kind", "data_sharing").eq("status", "granted"),
    "find the sharing permission",
  );
  for (const g of grants) must(await owner.session.rpc("authorization_revoke", { p_authorization_id: g.id, p_note: "Stop sharing with lenders" }), "stop sharing");
  portals.push(await portalToken(db, clientId, made.fundedLink, `${plan.deals[d.stopSharing]!.name.split(": ")[0]} (funded; sharing stopped)`));

  // statements read on the deal in Review, its six numbers waiting for a person
  await readStatements(db, owner, kek, clientId, contactOf(d.review.deal), ids.dealIds[d.review.deal]!, d.review);

  // ---- the client's file at Offers, on its portal
  const p = d.portal;
  const dealId = ids.dealIds[p.deal]!;
  const contactId = contactOf(p.deal);
  // texts agreed on the form the file was opened with (the contact's consent on record)
  must(
    await db
      .from("consents")
      .insert({ ...mine, contact_id: contactId, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: p.textsAt, evidence: "Demo data: ticked on a sample form" })
      .select("id"),
    "record the texts consent",
  );
  await readStatements(db, owner, kek, clientId, contactId, dealId, p.statements);
  // staff ask on a link: a photo ID, and the permissions naming both lenders (the client agrees to each on the link)
  const lenders = p.offers.map((o) => ({ id: lenderOf(o.lender), name: o.lender }));
  const named = { lender_ids: lenders.map((l) => l.id), lender_names: lenders.map((l) => l.name) };
  const expiresAt = new Date(`${p.linkExpiresOn}T23:00:00Z`).toISOString();
  const linkId = must(
    await owner.session.rpc("document_link_create", {
      p_client_id: clientId,
      p_contact_id: contactId,
      p_opportunity_id: dealId,
      p_expires_at: expiresAt,
      p_due_at: new Date(Date.now() + DOCS_REMINDER_DAYS * DAY_MS).toISOString(),
      p_items: [
        { kind: "document", title: "A photo ID for each owner", class: "identity", item_key: "owner_id" },
        { kind: "authorization", authorization_kind: "data_sharing", scope: { ...named, data_classes: ["Application", "Bank statements"] } },
        { kind: "authorization", authorization_kind: "credit_pull", scope: { ...named, pull_type: "soft" } },
      ],
    }),
    "make the client's link",
  );
  const { hash } = newLinkToken(); // the server issues its token (EN153); this one is dropped, the demo's own is added below
  done(await db.rpc("document_link_issue_token", { p_client_id: clientId, p_link_id: linkId, p_token_hash: hash, p_expires_at: expiresAt }), "issue the link's token");
  for (const r of must(await db.from("document_requests").select("id").eq("link_id", linkId).eq("kind", "authorization"), "read the link's permissions")) {
    must(await db.rpc("link_authorize", { p_client_id: clientId, p_token_hash: hash, p_request_id: r.id, p_ip: null as unknown as string, p_user_agent: CLIENT_AGENT }), "agree on the link");
  }
  // each lender's submission, sent after the client agreed to share the file and answered with an offer (rows, as the e2e fixtures seed
  // them; fix round 1, EN756 I2: never dated before the agreement they rest on), Sample Funding's condition asked of the client in the band's
  // one press, then each offer recorded with its disclosure stored and published onto the link
  const agreed = must(
    await db.from("authorizations").select("id, captured_at").eq("client_id", clientId).eq("opportunity_id", dealId).eq("status", "granted").order("captured_at", { ascending: false }),
    "read the client's agreements",
  );
  const sentAt = new Date(Date.parse(agreed[0]!.captured_at) + 1).toISOString(); // a millisecond after the last of them
  for (const [i, o] of p.offers.entries()) {
    const submission = must(
      await db
        .from("submissions")
        .insert({ ...mine, opportunity_id: dealId, lender_id: lenders[i]!.id, product: o.product, authorization_ids: agreed.map((a) => a.id), status: "offer", submitted_at: sentAt, offer_at: sentAt })
        .select("id")
        .single(),
      `send the file to ${o.lender}`,
    );
    if (o.lender === p.stip.lender) {
      const stip = must(
        await owner.session.from("submission_stips").insert({ ...mine, submission_id: submission.id, title: p.stip.title, item_key: p.stip.itemKey, status: "requested", due_on: p.stip.dueOn }).select("id").single(),
        "record the lender's condition",
      );
      // on the open link above (it answers null: no link made)
      done(await owner.session.rpc("stips_ask_client", { p_stip_ids: [stip.id], p_due_at: new Date(Date.now() + DOCS_REMINDER_DAYS * DAY_MS).toISOString(), p_expires_at: expiresAt }), "ask the client for the lender's item");
    }
    const offer = must(await owner.session.from("offers").insert({ ...mine, opportunity_id: dealId, submission_id: submission.id, ...o.offer }).select("id").single(), `record ${o.lender}'s offer`);
    const disclosure = await storeDocument(db, owner, kek, { clientId, contactId, opportunityId: dealId, cls: "lender_disclosure" });
    done(await owner.session.rpc("offer_publish", { p_offer_id: offer.id, p_disclosure_document_id: disclosure, p_no_disclosure_reason: null as unknown as string }), `publish ${o.lender}'s offer`);
  }
  portals.push(await portalToken(db, clientId, linkId, `${plan.deals[p.deal]!.name.split(": ")[0]} (two offers to choose from)`));

  // ---- two online applications: one stopped after step 2, one signed
  for (const a of d.applicants) {
    const applied = await apply(db, owner, kek, plan, clientId, d.slug, a, d.broker);
    portals.push({ label: `${a.first} ${a.last}'s online application (${a.sign ? "signed" : "stopped after step 2"})`, token: applied.token });
  }

  console.log(
    `  Funding desk: broker profile, /apply/${d.slug}, ${d.applicants.length} online applications (1 signed), statements read on 2 deals (6 numbers confirmed on 1), 2 offers on a client's link, ${d.history.length} files funded on earlier days, 1 sharing stopped; ${portals.length} portal links in ${LOGIN_FILE}`,
  );
  return portals;
}

// ---------------------------------------------------------------- the 10/10 walk-through (Task C581, ruling EN926)

// Funding F-2 spec §16 "Before the walk-through": the files the walk-through opens on the funding demo client (a demo client, so every send
// ends at the demo guard). The funded file's day is SQL's (70 business days back, holidays out: G4); every other date is the plan's, from
// the client's today. Each file's business, person, deal, moves and marketing consent are written as seedClient writes the plan's, and its
// permissions and sends as rows, as the history files' are (the Fee Agreement's grant on its exact terms, as link_authorize leaves it).
// Then the app's own functions close each one, as the demo owner: Mark funded (the fee line on the agreement's terms, our funding's row with
// the offer's daily payment and payback), the bill and the payment on that fee line; a move to Changed Mind (the 120-day watch's trigger
// opens the watch and its two tasks) or to Declined by All (every lender declined it: no watch). Each close and the watch go on their day.
async function seedWalkThrough(db: Db, owner: DemoUser, plan: DemoClient, clientId: number, kek: Uint8Array, lenderIds: number[]): Promise<string> {
  const f = plan.funding!;
  const mine = { client_id: clientId };
  const lenderOf = (name: string) => lenderIds[f.lenders.findIndex((l) => l.name === name)] ?? missing(`the lender ${name}`);
  const [day] = localSql<{ on: string }>(
    `select private.add_business_days(private.add_business_days(private.client_today(${clientId}), 1), -${WALK_FUNDED_BUSINESS_DAYS + 1})::text as on`,
  );
  const w = walkThroughPlan(new Date(), plan.timezone, day!.on);
  const pipeline = must(await db.from("pipelines").select("id").eq("client_id", clientId).eq("key", "business_funding").single(), "read the business funding pipeline");
  const stages = must(await db.from("pipeline_stages").select("id, key").eq("pipeline_id", pipeline.id), "read its stages");
  const stage = (key: string) => stages.find((s) => s.key === key)?.id ?? missing(`the stage business_funding/${key}`);
  const fields = must(await db.from("field_definitions").select("object, key, type, options, required").eq("client_id", clientId), "read the fields");
  const defs = (object: string): FieldDefinition[] => fields.filter((d) => d.object === object);
  const { id: locationId } = must(await db.from("locations").select("id").eq("client_id", clientId).order("id").limit(1).single(), "read the location");
  // a close made now, put on its day: the deal's closed_at and the move the close logged (as the history files')
  const putOn = (dealId: number, at: string) =>
    localSql(
      `with o as (update public.opportunities set closed_at = ${sqlText(at)}::timestamptz where client_id = ${clientId} and id = ${dealId} returning id)
       update public.activities a set created_at = ${sqlText(at)}::timestamptz from o
       where a.client_id = ${clientId} and a.opportunity_id = o.id and a.type = 'stage_change' and a.created_at > now() - interval '10 minutes' returning a.id`,
    );

  const made = new Map<DemoWalkFile, { deal: number; contact: number; sends: number[] }>();
  for (const file of [w.funded, w.closed, w.declined]) {
    const { first, last, email, phone } = file.person;
    const company = must(await db.from("companies").insert({ ...mine, name: file.business, created_at: file.contactAt, updated_at: file.contactAt }).select("id").single(), `add ${file.business}`);
    const contact = must(
      await db
        .from("contacts")
        .insert({
          ...mine, location_id: locationId, company_id: company.id, first_name: first, last_name: last, email, phone, source: "Referral", tags: [],
          custom: stored(defs("contact"), { purpose_of_funds: "Business" }, `${first} ${last}`), owner_user_id: owner.userId, created_at: file.contactAt, updated_at: file.contactAt,
        })
        .select("id")
        .single(),
      `add ${first} ${last}`,
    );
    const deal = must(
      await db
        .from("opportunities")
        .insert({
          ...mine, location_id: locationId, pipeline_id: pipeline.id, stage_id: stage(file.stage), contact_id: contact.id, company_id: company.id, name: `${file.label}: ${last}`,
          value_cents: Number(file.custom.amount_requested) * 100, status: "open", owner_user_id: owner.userId, custom: stored(defs("opportunity"), file.custom, file.label),
          created_at: file.openedAt, updated_at: file.moves.at(-1)!.at,
        })
        .select("id")
        .single(),
      `add ${file.label}`,
    );
    const moves = file.moves.map((m) => ({
      ...mine, contact_id: contact.id, opportunity_id: deal.id, type: "stage_change", body: { from_stage_id: stage(m.from), to_stage_id: stage(m.to) }, actor_user_id: owner.userId,
      created_at: m.at, updated_at: m.at,
    }));
    must(await db.from("activities").insert(moves).select("id"), `add the moves of ${file.label}`);
    if (file.emailConsent) {
      const consent = { ...mine, contact_id: contact.id, channel: "email", purpose: "marketing", status: "granted", source: "Entered by staff", evidence: "Agreed to email updates; noted by staff.", captured_at: file.emailConsent };
      must(await db.from("consents").insert(consent).select("id"), `record ${first}'s email consent`);
    }
    // the permissions to share the file and check credit, naming its lenders, and the Fee Agreement on its exact terms (its text made on
    // first use, as an applicant link's request makes it): rows on the local stack, as the link's agreement leaves them (link_authorize
    // stamps only now); then each send, as the history files' are
    const lenders = [...new Set(file.sends.map((s) => s.lender))];
    const named = `jsonb_build_object('lender_ids', to_jsonb(array[${lenders.map(lenderOf).join(", ")}]::bigint[]), 'lender_names', to_jsonb(array[${lenders.map(sqlText).join(", ")}]::text[]))`;
    const grants = localSql<{ id: number }>(
      `insert into public.authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at, user_agent)
       select ${clientId}, ${contact.id}, ${deal.id}, t.kind, 'granted', t.id, t.body_sha256,
              ${named} || case t.kind when 'data_sharing' then '{"data_classes": ["Application", "Bank statements"]}'::jsonb else '{"pull_type": "soft"}'::jsonb end,
              ${sqlText(file.agreedAt)}::timestamptz, ${sqlText(CLIENT_AGENT)}
       from public.authorization_texts t where t.client_id = ${clientId} and t.kind in ('data_sharing', 'credit_pull') order by t.kind returning id`,
    );
    if (file.agreement) {
      localSql(
        `insert into public.authorizations (client_id, contact_id, opportunity_id, kind, status, text_id, text_sha256, scope, captured_at, user_agent)
         select ${clientId}, ${contact.id}, ${deal.id}, 'fee_terms', 'granted', t.id, t.body_sha256, private.fee_agreement_terms(), ${sqlText(file.agreedAt)}::timestamptz, ${sqlText(CLIENT_AGENT)}
         from (select private.fee_agreement_text_id(${clientId}) as id) a join public.authorization_texts t on t.id = a.id returning id`,
      );
    }
    const sends = file.sends.map((s) => ({
      ...mine, opportunity_id: deal.id, lender_id: lenderOf(s.lender), product: s.product, authorization_ids: grants.map((g) => g.id), status: s.status, submitted_at: s.sentAt,
      offer_at: s.offerAt, decided_at: s.decidedAt, decline_code: s.declineCode,
    }));
    const sent = inOrder(must(await db.from("submissions").insert(sends).select("id"), `send ${file.label}`), sends.length, `sends of ${file.label}`);
    made.set(file, { deal: deal.id, contact: contact.id, sends: sent });
  }

  // ---- the funded file: the lender's offer (published with its disclosure, the client's yes taken on a call), the funding confirmation,
  // Mark funded on SQL's day, its close and move put on that day; then the bill and the payment on its fee line, on the days the client had
  const fd = made.get(w.funded)!;
  const disclosure = await storeDocument(db, owner, kek, { clientId, contactId: fd.contact, opportunityId: fd.deal, cls: "lender_disclosure" });
  const offer = {
    ...mine, opportunity_id: fd.deal, submission_id: fd.sends[0]!, ...w.funded.offer, disclosure_document_id: disclosure, published_at: w.funded.sends[0]!.offerAt,
    client_choice: "accepted", chosen_at: w.funded.chosenAt, chosen_by: owner.userId, chosen_note: w.funded.chosenNote,
  };
  must(await db.from("offers").insert(offer).select("id").single(), "record the funded file's offer");
  await storeDocument(db, owner, kek, { clientId, contactId: fd.contact, opportunityId: fd.deal, cls: "funding_confirmation" });
  const marked = must(
    await owner.session.rpc("deal_mark_funded", {
      p_opportunity_id: fd.deal, p_lender_id: lenderOf(w.funded.lender), p_funded_on: w.funded.close.on, p_funded_cents: w.funded.cents, p_net_disbursed_cents: w.funded.netCents,
    }),
    `mark ${w.funded.label} funded`,
  ) as { fee?: string };
  if (marked.fee !== "created") throw new Error(`Mark funded made no fee line for ${w.funded.label}: ${JSON.stringify(marked)}`);
  putOn(fd.deal, w.funded.close.at);
  const fee = must(await owner.session.from("deal_fees").select("id, amount_cents, due_on").eq("opportunity_id", fd.deal).single(), "find the fee line");
  done(
    await owner.session.rpc("fee_update", {
      p_fee_id: fee.id, p_rate_bp: null as unknown as number, p_status: "invoiced", p_invoice_ref: null as unknown as string, p_invoiced_on: w.funded.close.on,
      p_paid_on: null as unknown as string, p_paid_cents: null as unknown as number,
    }),
    "record the bill",
  );
  const paid = must(await owner.session.rpc("fee_payment_add", { p_fee_id: fee.id, p_cents: fee.amount_cents ?? missing("the fee line's amount"), p_on: fee.due_on ?? missing("the fee line's due day") }), "record the payment") as { status?: string };
  if (paid.status !== "paid") throw new Error(`The walk-through's fee line is not paid: ${JSON.stringify(paid)}`);

  // ---- the closed and declined files, closed by a move as the deal page's Move does; the watch the closed file's move opened (its signed
  // fee agreement, two lenders that did not decline) and its two tasks are put on its closing day, so the midway check is due today
  for (const file of [w.closed, w.declined]) {
    const { deal } = made.get(file)!;
    done(await owner.session.rpc("move_opportunity", { p_opportunity_id: deal, p_stage_id: stage(file.close.to) }), `close ${file.label}`);
    putOn(deal, file.close.at);
  }
  const { on, at } = w.closed.close;
  const tasks = localSql<{ id: number }>(
    `with w as (update public.funding_watches x set starts_on = ${sqlText(on)}::date, ends_on = ${sqlText(on)}::date + 120, created_at = ${sqlText(at)}::timestamptz
                where x.client_id = ${clientId} and x.opportunity_id = ${made.get(w.closed)!.deal} and x.outcome is null and x.cancelled_on is null
                returning x.client_id, x.starts_on, x.mid_task_id, x.end_task_id)
     update public.tasks t set created_at = ${sqlText(at)}::timestamptz,
            due_at = (w.starts_on + case when t.id = w.mid_task_id then 60 else 120 end + time '17:00') at time zone ${sqlText(plan.timezone)}
     from w where t.client_id = w.client_id and t.id in (w.mid_task_id, w.end_task_id) returning t.id`,
  );
  if (tasks.length !== 2) throw new Error(`${w.closed.label} closed without its 120-day watch and two tasks (${tasks.length} tasks)`);
  const [unwatched] = localSql<{ n: number }>(`select count(*)::int as n from public.funding_watches where client_id = ${clientId} and opportunity_id = ${made.get(w.declined)!.deal}`);
  if (unwatched!.n !== 0) throw new Error(`${w.declined.label} has a 120-day watch, but every lender declined it`);

  return (
    `${w.funded.business} funded ${w.funded.close.on} (${WALK_FUNDED_BUSINESS_DAYS} business days back) on a daily-payment offer, its fee billed and paid; ` +
    `${w.closed.business} closed ${on} after 2 lenders, its 120-day watch at the midway check; ${w.declined.business} declined by ${w.declined.sends.length} lenders; ` +
    `email consent on 2 contacts (the renewal date of the funded file comes with F2-F's Mark funded)`
  );
}

// ---------------------------------------------------------------- workflow folders (Task 97)

// The client's conversations (demoConversations, Task R4a-1), stored as the app stores them: an inbound text as handleInboundSms does (its
// timeline line comes from the inbound_message_activity trigger), the owner's text as a one-off message the demo records but never sends
// ("Demo: not sent", sent_by the owner) with its timeline line, a call as call_record leaves it with its line. The conversations triggers
// keep the inbox; the ones the owner has read are marked read as the inbox does, through conversation_read.
async function seedConversations(db: Db, owner: DemoUser, plan: DemoClient, ids: Seeded, now: Date): Promise<string> {
  const entries = demoConversations(plan, now);
  if (entries.length === 0) return "none";
  const { clientId } = ids;
  const contactOf = (i: number) => ids.contactIds[i] ?? missing(`the contact ${i}`);
  for (const [n, e] of entries.entries()) {
    const at = { created_at: e.at, updated_at: e.at };
    if (e.kind === "call") {
      const call = must(
        await db
          .from("calls")
          .insert({ client_id: clientId, contact_id: contactOf(e.contact), provider: "demo", provider_call_id: `demo-${n}`, direction: "in", started_at: e.at, answered: e.answered, duration_seconds: e.durationSeconds, ...at })
          .select("id")
          .single(),
        "record a demo call",
      );
      must(await db.from("activities").insert({ client_id: clientId, contact_id: contactOf(e.contact), type: "call", body: { call_id: call.id }, ...at }).select("id"), "add the call to the timeline");
    } else if (e.direction === "in") {
      must(await db.from("messages").insert({ client_id: clientId, contact_id: contactOf(e.contact), channel: "sms", direction: "in", status: "received", provider: "demo", body: e.body, ...at }).select("id"), "record a demo text in");
    } else {
      const sent = must(
        await db
          .from("messages")
          .insert({ client_id: clientId, contact_id: contactOf(e.contact), channel: "sms", direction: "out", purpose: "transactional", status: "demo", provider: "demo", body: e.body, sent_by: owner.userId, sent_at: e.at, request_id: crypto.randomUUID(), ...at })
          .select("id")
          .single(),
        "record a demo text out",
      );
      must(await db.from("activities").insert({ client_id: clientId, contact_id: contactOf(e.contact), type: "sms", body: { message_id: sent.id }, ...at }).select("id"), "add the text to the timeline");
    }
  }
  const read = [...new Set(entries.filter((e) => e.read).map((e) => contactOf(e.contact)))];
  const opened = must(await db.from("conversations").select("id, inbound_seq").eq("client_id", clientId).in("contact_id", read), "read the demo conversations");
  // as the inbox does: up to the inbound events the owner saw (Ruling EN261)
  for (const { id, inbound_seq } of opened) done(await owner.session.rpc("conversation_read", { p_id: id, p_seen_seq: inbound_seq }), "mark a demo conversation read");
  const unread = must(await db.from("conversations").select("id").eq("client_id", clientId).gt("unread", 0), "count the unread conversations");
  return `${new Set(entries.map((e) => e.contact)).size} with texts and calls, ${unread.length} unread`;
}

// The client's folders (demoFolders), made and filled by the owner as the Workflows page does: a folder insert, then the workflows' folder.
// Northside's calendars (Task R5a-1, the R5 mockups; demoCalendars): its three booking people join as staff assigned to Northside (with no
// sign-in), each gets a week, the pack's services get example prices, and the three calendars are made and staffed through the functions
// Settings will call, as the demo owner. The pack's own "Book a visit" (a service menu) gets the three people and is turned off, as the
// mockups' "Book a service". The visits are written with the service role, as sample records are; each emits appointment.booked, which no
// workflow of Northside's that is on answers.
async function seedCalendars(db: Db, owner: DemoUser, agencyId: number, plan: DemoClient, ids: Seeded, now: Date): Promise<string> {
  const cal = demoCalendars(plan, now);
  if (!cal) return "none";
  const clientId = ids.clientId;
  const people: string[] = [];
  for (const person of cal.people) {
    // Task R5c-1: their name, so a booking page's confirmation says who took the booking ("With Marcus")
    const { data, error } = await db.auth.admin.createUser({ email: person.email, email_confirm: true, user_metadata: { full_name: person.name } });
    if (error) throw error;
    must(await db.rpc("add_agency_member", { p_agency_id: agencyId, p_user_id: data.user.id, p_role: "staff", p_client_ids: [clientId], p_actor: owner.userId }), `add ${person.name}`);
    people.push(data.user.id);
  }
  const services = must(await db.from("services").select("id, name, duration_min, sort").eq("client_id", clientId), "read the services");
  const service = (name: string) => services.find((s) => s.name === name) ?? missing(`the service ${name}`);
  for (const [name, cents] of Object.entries(cal.prices)) {
    const s = service(name);
    must(await owner.session.rpc("service_save", { p_client_id: clientId, p_id: s.id, p_service: { name, duration_min: s.duration_min, price_cents: cents, active: true, sort: s.sort } }), `price ${name}`);
  }
  for (const own of cal.ownServices) {
    must(
      await owner.session.rpc("service_save", { p_client_id: clientId, p_id: null as unknown as number, p_service: { name: own.name, duration_min: own.durationMin, price_cents: own.priceCents, active: true, sort: services.length } }),
      `add ${own.name}`,
    );
  }
  const schedules: number[] = [];
  for (const [i, person] of cal.people.entries()) {
    const rules: { weekday: number; opens: string; closes: string }[] = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, ...DEMO_WEEK.weekdays }));
    if (person.saturday) rules.push({ weekday: 6, ...DEMO_WEEK.saturday });
    schedules.push(must(
      await owner.session.rpc("schedule_save", { p_client_id: clientId, p_id: null as unknown as number, p_schedule: { name: `${person.name}'s week`, timezone: plan.timezone, owner_user_id: people[i]!, rules } }),
      `save ${person.name}'s week`,
    ));
  }
  const members = (who: number[]) => who.map((i) => ({ user_id: people[i]!, schedule_id: schedules[i]!, priority: 1 }));
  const calendarIds: number[] = [];
  for (const c of cal.calendars) {
    const id = must(
      await owner.session.rpc("calendar_save", {
        p_client_id: clientId,
        p_id: null as unknown as number,
        p_calendar: {
          name: c.name, slug: c.slug, type: c.type, owner_user_id: c.type === "personal" ? people[c.people[0]!]! : null, service_id: service(c.service).id,
          duration_min: c.durationMin, slot_interval_min: 30, min_notice_min: 120, max_days_ahead: 60, location_kind: "customer_address", color: c.color,
        },
      }),
      `make the ${c.name} calendar`,
    );
    done(await owner.session.rpc("calendar_members_set", { p_calendar: id, p_members: members(c.people) }), `staff the ${c.name} calendar`);
    calendarIds.push(id);
  }
  const { id: menu } = must(await db.from("calendars").select("id").eq("client_id", clientId).eq("slug", "book-a-visit").single(), "find Book a visit");
  done(await owner.session.rpc("calendar_members_set", { p_calendar: menu, p_members: members([0, 1, 2]) }), "staff Book a visit");
  done(await owner.session.rpc("calendar_archive", { p_id: menu, p_archived: true }), "turn Book a visit off");
  // Task R5c-1: one link for the three calendars, as Settings → Calendars → Groups makes it
  must(
    await owner.session.rpc("calendar_group_save", {
      p_client_id: clientId, p_id: null as unknown as number, p_group: { name: cal.group.name, slug: cal.group.slug, description: cal.group.description },
      p_calendars: cal.group.calendars.map((i) => calendarIds[i]!),
    }),
    "make the calendars' group",
  );
  must(
    await db
      .from("appointments")
      .insert(
        cal.appointments.map((a) => {
          const c = cal.calendars[a.calendar]!;
          return {
            client_id: clientId, contact_id: ids.contactIds[a.contact] ?? missing(`contact ${a.contact}`), title: c.service, starts_at: a.startsAt, ends_at: a.endsAt,
            status: a.status, calendar_id: calendarIds[a.calendar]!, assigned_user_id: people[a.person]!, service_id: service(c.service).id, notes: a.notes,
          };
        }),
      )
      .select("id"),
    "book the visits",
  );
  return `${cal.calendars.length} calendars (and Book a visit, off) in a group, ${cal.people.length} people, ${cal.appointments.length} visits in the next two weeks`;
}

// ---------------------------------------------------------------- the demo prospecting run (Task R6a-7)

const DEMO_CREDIT = "Data from Meta, Microsoft"; // the open map data's credit line, as a record's licence lines give it
// the light check's findings of a finished lead's hook: no online booking, and for "only a phone" no form and no chat or text either
const HOOK_FINDINGS: Record<"only_phone" | "no_booking", [string, string][]> = {
  only_phone: [["no_online_booking", "We did not find a way to book online on the pages we read."], ["no_web_form", "We did not find a contact form on the pages we read."],
    ["no_chat_or_text", "We did not find a way to send a message or a text on the pages we read."]],
  no_booking: [["no_online_booking", "We did not find a way to book online on the pages we read."]],
};
// a demo agency's Fact check answers without the model (as the app's demoFactCheck does)
const demoFact: FactCheck = async () => ({ result: "supported", reasons: [] });

// Trifecta (Demo)'s fictional prospecting run (demoProspecting; docs/demo.md "Prospecting"): the run, running, and the rows a pipeline day
// leaves, written with the service role as sample records are (a demo agency's runs are never worked by the find job, so no site is read
// and no model is called): each lead's finder's company and facts; a finished lead's light check and its findings, its CRM contact
// (outbound_lead_contact, as step 10 makes it) and its first email, checked by the real Rules check with the demo's Fact check and saved as
// the lead's step-1 revision; the approved lead approved as the owner (outreach_draft_approve); the day's counts on the run.
async function seedProspecting(db: Db, owner: DemoUser, plan: DemoClient, ids: Seeded, now: Date): Promise<string> {
  const p = demoProspecting(plan, now);
  if (!p) return "none";
  const clientId = ids.clientId;
  const scoped = scopedDb(db, clientId);
  const workflow = must(await db.from("workflows").select("id").eq("client_id", clientId).eq("key", "prospecting_3").is("deleted_at", null), "read the prospecting sequence")[0];
  const finished = p.leads.filter((l) => l.state === "ready" || l.state === "approved");
  const didnt: Record<string, number> = {};
  for (const l of p.leads) if (l.reason) didnt[l.reason] = (didnt[l.reason] ?? 0) + 1;
  const pulled = p.leads.length;
  const area = { candidates: pulled, qualified: finished.length + (didnt.no_address ?? 0) + (didnt.notice ?? 0), addressed: finished.length, finished: finished.length, didnt };
  const run = must(
    await db.from("outbound_runs").insert({
      client_id: clientId, kind: "prospecting", name: p.run.name, status: "running", trades: ["hvac", "plumbing"], sources: ["overture", "state_record"],
      coverage_plan: { areas: p.run.areas, current: 0, current_key: p.run.areas[0]!.key }, weekly_target: p.run.weeklyTarget, min_strength: 3, email_mode: "by_hand",
      workflow_id: workflow?.id ?? null, created_by: owner.userId, created_at: p.run.createdAt, yield_gate: "ok", find_day: p.today, find_left: 0,
      find_counts: { today: { day: p.today, pulled, finished: finished.length, didnt }, total: area, areas: { [p.run.areas[0]!.key]: area }, supply_weeks: 6.4, by_person: 0, skipped: null },
    } as never).select("id").single(),
    "add the prospecting run",
  );
  // Task R6e-1: the month's entered costs, as an owner types them on Settings, Sending (Results shows them as Entered)
  must(await db.from("messaging_settings").upsert({ client_id: clientId, cost_seats_cents: p.costs.seatsCents, cost_domains_cents: p.costs.domainsCents,
    cost_seeds_cents: p.costs.seedsCents }, { onConflict: "client_id" }).select("client_id"), "enter the month's prospecting costs");
  let emails = 0;
  for (const l of p.leads) {
    const createdAt = new Date(now.getTime() - l.foundHoursAgo * 3_600_000).toISOString();
    const company = must(await db.from("companies").insert({ client_id: clientId, name: l.name, domain: l.domain }).select("id").single(), `add ${l.name}`);
    const done = l.state === "ready" || l.state === "approved";
    const lead = must(
      await db.from("outbound_leads").insert({
        client_id: clientId, run_id: run.id, company_id: company.id, company_created_by_finder: true, state: l.state === "approved" ? "ready" : l.state,
        email: done || l.state === "check" ? `office@${l.domain}` : null, strength: done ? 3 : l.reason === "below_tier" ? 1 : null, tier: l.hook ?? null,
        verdict: done ? "fits" : null, reason: l.reason ?? null, decided_at: l.state === "skipped" ? createdAt : null, created_at: createdAt,
        expires_at: new Date(now.getTime() + 90 * 86_400_000).toISOString(),
      }).select("id").single(),
      `add the lead ${l.name}`,
    );
    const site = `https://${l.domain}/`;
    must(await db.from("lead_facts").insert([
      { client_id: clientId, lead_id: lead.id, kind: "trade", value: { label: "Trade", trade: l.trade }, source_kind: "overture", attribution: DEMO_CREDIT, fetched_at: createdAt },
      { client_id: clientId, lead_id: lead.id, kind: "area", value: { label: "Area", key: p.run.areas[0]!.key, name: p.run.areas[0]!.name }, source_kind: "overture", attribution: DEMO_CREDIT, fetched_at: createdAt },
      { client_id: clientId, lead_id: lead.id, kind: "location", value: { label: "Location", city: l.city, county: null, state: "FL" }, source_kind: "overture", attribution: DEMO_CREDIT, fetched_at: createdAt },
      ...(l.reason === "no_site" ? [] : [{ client_id: clientId, lead_id: lead.id, kind: "website", value: { label: "Website", url: site }, source_kind: "site", source_ref: site, fetched_at: createdAt }]),
      // the main line its own site shows (a test call goes only to a published main line, R6a-6)
      { client_id: clientId, lead_id: lead.id, kind: "phone", value: { label: "Phone", phone: l.phone }, source_kind: "site", source_ref: site, fetched_at: createdAt },
      ...(done ? [{ client_id: clientId, lead_id: lead.id, kind: "email_found", value: { label: "Email found on", page: `${site}contact` }, source_kind: "site", source_ref: `${site}contact`, fetched_at: createdAt }] : []),
      ...(l.licence ? [{ client_id: clientId, lead_id: lead.id, kind: "licence", source_kind: "state_record", attribution: "State licence record", fetched_at: createdAt,
        value: { label: "Licensed", text: `${l.licence.number}, active until ${l.licence.expires}`, board: "dbpr_construction", number: l.licence.number, type: "CAC", expires_on: l.licence.expires } }] : []),
      ...(l.state === "check" ? [{ client_id: clientId, lead_id: lead.id, kind: "site_flag", value: { label: "Check this site", why: "It looks like a lead-generation site" }, source_kind: "site", source_ref: site, fetched_at: createdAt }] : []),
    ] as never).select("id"), `add the facts of ${l.name}`);
    if (!done || !l.hook) continue;

    // its light check, done, and the findings behind its hook
    const audit = must(await db.from("business_audits").insert({ client_id: clientId, company_id: company.id, url: site, mode: "light", status: "auto_done", started_at: createdAt })
      .select("id").single(), `add the light check of ${l.name}`);
    must(await db.from("outbound_leads").update({ audit_id: audit.id }).eq("id", lead.id).select("id"), "link the light check");
    const evidence = must(await db.from("business_audit_evidence").insert({ client_id: clientId, audit_id: audit.id, check_key: "booking", kind: "pages_read", pages: [site, `${site}contact`], captured_at: createdAt })
      .select("id").single(), "add the light check's evidence");
    const findings = must(await db.from("business_audit_findings").insert(HOOK_FINDINGS[l.hook].map(([key, sentence]) => ({
      client_id: clientId, audit_id: audit.id, company_id: company.id, check_key: "booking", key, kind: "lack", severity: key === "no_online_booking" ? 3 : 2, sentence,
      evidence_ids: [evidence.id], measured_at: createdAt,
    }))).select("id, key"), "add the light check's findings");
    must(await db.from("lead_signals").insert(findings.map((f) => ({ client_id: clientId, lead_id: lead.id, kind: f.key, strength: 3, finding_id: f.id }))).select("id"), "add the lead's signals");

    // step 10: its contact, then its first email through the real checks (the demo's Fact check), as the lead's step-1 revision
    const contact = await db.rpc("outbound_lead_contact", { p_client_id: clientId, p_lead_id: lead.id });
    if (contact.error) throw new Error(`Could not make the contact of ${l.name}: ${contact.error.message}`);
    const booking = findings.find((f) => f.key === "no_online_booking")!;
    const trade = TRADE_WORDS[l.trade];
    const sheet: FactSheet = {
      leadId: lead.id, business: { name: l.name, domain: l.domain, city: l.city, county: null, state: "FL" }, contactFirstName: null, trade: { key: l.trade, ...trade },
      area: { key: p.run.areas[0]!.key, name: p.run.areas[0]!.name }, company: loadCompanyFacts(now),
      facts: findings.map((f) => ({ id: `finding:${f.id}`, kind: "finding" as const, key: f.key, check: "booking", text: HOOK_FINDINGS[l.hook!].find(([k]) => k === f.key)![1], need: null,
        topic: "online booking and after-hours", date: createdAt.slice(0, 10), source: "light audit" })),
    };
    const result = await runChecks({
      structure: {
        subject: { phrase: "subject_site", slots: [{ name: "business_name", value: l.name }] },
        sentences: [
          { phrase: "greet_team", slots: [{ name: "business_name", value: l.name }] },
          { phrase: "intro", slots: [{ name: "sender_first_name", value: p.sender.firstName }, { name: "company_name", value: "Trifecta" }] },
          { text: l.hook === "only_phone" ? "Your site has no way to book online, and no form, chat or text option." : "Your site has no way to book online.", facts: [`finding:${booking.id}`] },
          { phrase: "close_reply", slots: [] },
        ],
      },
      sheet,
      ctx: { kind: "draft", step: 1, earlierStepSent: false, conversationOnRecord: false, names: [], replyText: null },
      render: { sender: { personId: owner.userId, firstName: p.sender.firstName, name: p.sender.name }, postalAddress: p.postalAddress, unsubscribeLink: `${parseAppUrl(process.env.APP_URL, "http://localhost:3000")}/u/`, previous: null },
      fact: demoFact,
    });
    if (result.rules.length > 0) throw new Error(`The demo's first email for ${l.name} did not pass the Rules check: ${result.rules.map((r) => r.code).join(", ")}`);
    const checkId = await saveCheck(scoped, { leadId: lead.id, key: { kind: "draft", step: 1 }, result });
    emails++;
    if (l.state === "approved") {
      const { error } = await owner.session.rpc("outreach_draft_approve", { p_client_id: clientId, p_check_id: checkId });
      if (error) throw new Error(`Could not approve the first email of ${l.name}: ${error.message}`);
    }
  }
  return `${p.run.name}: ${finished.length} finished leads with ${emails} first emails, ${p.leads.filter((l) => l.state === "check").length} to check, ${p.leads.filter((l) => l.state === "skipped").length} didn't make it`;
}

// ---------------------------------------------------------------- the demo prospect's audit (Audit Task 16)

// A 1 x 1 PNG: the demo's placeholder for a person's screenshot of their phone's call log (its evidence note says so).
const PLACEHOLDER_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

// Trifecta (Demo)'s prospect Lumen Aesthetics (Demo) (demoAudit; docs/demo.md "Audit"): the company, a contact and the deal at Discovery
// held, then the audit's rows as the worker and a person would have left them, written with the service role as sample records are (a
// demo agency's audits are never claimed, so no worker or service runs). The report is built from those rows read back as the owner (the
// review's own builder and check) and frozen with business_audit_review, as Freeze report does; then a proposal draft that uses its gaps.
async function seedAudit(db: Db, owner: DemoUser, plan: DemoClient, ids: Seeded, now: Date): Promise<string> {
  const a = demoAudit(plan, now);
  if (!a) return "none";
  const clientId = ids.clientId;
  const { auditId, dealId } = await seedAuditRows(db, owner, ids, a);
  // p_interview_updated_at: this audit has no owner interview (the med-spa prospect cannot take one, BA009), so none was read (C358)
  const { report, roi } = await freezeAudit(db, owner, plan, { clientId, auditId, packKey: a.audit.packKey }, now, null);

  // the deal's proposal draft, as "Use audit findings" leaves it once saved (Audit Task 14): read back through the owner's own session
  const feed = (await loadAuditForProposal(owner.session, clientId, dealId, CATALOG)) ?? missing("the reviewed audit, read for the proposal");
  const prefill = prefillDraft({ business: a.company.name, person: `${a.contact.firstName} ${a.contact.lastName}`, custom: a.deal.custom }, roi ? [roi] : []);
  const { draft } = applyAuditToDraft(prefill, feed, CATALOG);
  must(
    await owner.session.from("proposals").insert({ client_id: clientId, opportunity_id: dealId, draft: draft as unknown as NonNullable<Json>, created_by: owner.userId }).select("id").single(),
    "save the proposal draft that uses the audit",
  );
  return `${a.company.name}: a reviewed audit (${report.lacks.length} gaps on the page, ${a.tests.length} test calls, ${plural(feed.tools.length, "tool")} seen) and a proposal draft that uses it`;
}

// Task AR-6 (docs/demo.md "The owner interview and page 2"): Trifecta (Demo)'s Florida HVAC prospect (demoReadiness). Its audit's rows as
// seedAudit writes them; then the owner interview through AR-1's save definer, called as the signed-in demo owner (AR-1's decision: never a
// direct insert), after the checks Save and finish runs first (AR-3a's save schema and finish rules); then the report frozen with Show hours
// and money back on, passing the interview's updated_at as it was read back (C374, the C358 race check), as freezeAuditReport does.
async function seedReadiness(db: Db, owner: DemoUser, plan: DemoClient, ids: Seeded, now: Date): Promise<string> {
  const r = demoReadiness(plan, now);
  if (!r) return "none";
  const clientId = ids.clientId;
  const { auditId } = await seedAuditRows(db, owner, ids, r);
  const type = PACK_BUSINESS_TYPES[r.audit.packKey] ?? null;
  const answers = answersFinishSchema(type).safeParse(r.interview.answers);
  if (!answers.success) throw new Error(`The demo interview's answers do not pass Save and finish: ${answers.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  must(
    await owner.session.rpc("business_audit_interview_save", {
      p_client_id: clientId, p_audit_id: auditId, p_business_type: null as unknown as string, p_answers: answers.data as Json, p_how: r.interview.how,
      p_owner_agreed: true, p_not_health: true, p_done: true,
    }),
    "save the demo owner interview",
  );
  // the interview as getInterview reads it with the member's session (interview.ts is server-only, so its mapping is repeated here)
  const row = must(
    await owner.session.from("business_audit_interviews").select("status, business_type, answers, how, owner_agreed_at, not_health_at, finished_at, updated_at")
      .eq("client_id", clientId).eq("audit_id", auditId).single(),
    "read the demo owner interview back",
  );
  const interview: SavedInterview = {
    status: row.status === "done" ? "done" : "draft", businessType: row.business_type as BusinessType | null, how: row.how as SavedInterview["how"],
    ownerAgreed: row.owner_agreed_at !== null, notHealth: row.not_health_at !== null, answers: answersReadSchema.parse(row.answers), savedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
  const { report } = await freezeAudit(db, owner, plan, { clientId, auditId, packKey: r.audit.packKey }, now, interview);
  const part = report.readiness ?? missing("page 2 in the frozen report");
  return `${r.company.name}: a finished owner interview and a reviewed audit (${report.lacks.length} gaps on page 1; page 2 with ${part.dated.text} and "${part.hours?.tile ?? "no hours"}")`;
}

// The company, a contact, the deal and the audit's rows as the worker and a person would have left them (demoAudit, demoReadiness), written
// with the service role as sample records are (a demo agency's audits are never claimed, so no worker or service runs).
async function seedAuditRows(db: Db, owner: DemoUser, ids: Seeded, a: DemoAuditPlan): Promise<{ auditId: number; dealId: number }> {
  const clientId = ids.clientId;
  const company = must(await db.from("companies").insert({ client_id: clientId, name: a.company.name, domain: a.company.domain }).select("id").single(), "add the audit's company");
  const { id: locationId } = must(await db.from("locations").select("id").eq("client_id", clientId).order("id").limit(1).single(), "read the location");
  const contact = must(
    await db.from("contacts").insert({
      client_id: clientId, location_id: locationId, company_id: company.id, first_name: a.contact.firstName, last_name: a.contact.lastName, email: a.contact.email,
      phone: a.contact.phone, source: "Referral", tags: ["prospect"], created_at: a.deal.createdAt, updated_at: a.deal.createdAt,
    }).select("id").single(),
    "add the audit's contact",
  );
  const pipelines = must(await db.from("pipelines").select("id, key").eq("client_id", clientId).eq("key", a.deal.pipeline), "read the pipeline");
  const defs = must(await db.from("field_definitions").select("object, key, type, options, required").eq("client_id", clientId).eq("object", "opportunity"), "read the deal fields");
  const deal = must(
    await db.from("opportunities").insert({
      client_id: clientId, pipeline_id: pipelines[0]?.id ?? missing(`the pipeline ${a.deal.pipeline}`), stage_id: ids.stage(a.deal.pipeline, a.deal.stage), company_id: company.id,
      contact_id: contact.id, name: a.deal.name, value_cents: a.deal.valueCents, custom: stored(defs as FieldDefinition[], a.deal.custom, "the audit's deal"), owner_user_id: owner.userId,
      created_at: a.deal.createdAt, updated_at: a.deal.createdAt,
    }).select("id").single(),
    "add the audit's deal",
  );

  const audit = must(
    await db.from("business_audits").insert({
      client_id: clientId, company_id: company.id, opportunity_id: deal.id, url: a.audit.url, pack_key: a.audit.packKey, place_id: a.audit.placeId, city: a.audit.city,
      status: "review", requested_by: owner.userId, started_at: a.audit.startedAt,
    }).select("id").single(),
    "add the audit",
  );
  must(
    await db.from("business_audit_checks").insert(a.checks.map((c) => ({ client_id: clientId, audit_id: audit.id, check_key: c.key, status: c.status, reason_code: c.reason, result: c.result }))).select("id"),
    "add the audit's checks",
  );
  // the placeholder screenshot, in the audit's own folder of the private bucket, as a person's upload lands
  const paths = a.evidence.map((e) => (e.screenshot ? `${clientId}/${audit.id}/${randomUUID()}.png` : null));
  for (const path of paths) {
    if (!path) continue;
    const { error } = await db.storage.from("audit-evidence").upload(path, PLACEHOLDER_PNG, { contentType: "image/png", upsert: false });
    if (error) throw new Error(`Could not store the audit's placeholder screenshot: ${error.message}`);
  }
  const evidenceIds = inOrder(
    must(
      await db.from("business_audit_evidence").insert(a.evidence.map((e, i) => ({
        client_id: clientId, audit_id: audit.id, check_key: e.check_key, kind: e.kind, url: e.url, pages: e.pages, quote: e.quote, note: e.note, captured_at: e.captured_at,
        storage_path: paths[i], recorded_by: e.kind === "person" ? owner.userId : null,
      }))).select("id"),
      "add the audit's evidence",
    ),
    a.evidence.length,
    "audit evidence",
  );
  const evidence = (i: number) => evidenceIds[i] ?? missing(`evidence ${i}`);
  must(
    await db.from("business_audit_findings").insert(a.findings.map((f) => ({
      client_id: clientId, audit_id: audit.id, company_id: company.id, check_key: f.check_key, key: f.key, kind: f.kind, severity: f.severity, sentence: f.sentence,
      values: f.values ?? [], tool: f.tool, evidence_ids: f.evidence.map(evidence), measured_at: f.measured_at, origin: f.origin,
    }))).select("id"),
    "add the audit's findings",
  );
  must(
    await db.from("business_audit_tests").insert(a.tests.map((t) => ({
      client_id: clientId, audit_id: audit.id, channel: t.channel, to_number: t.toNumber, placed_at: t.placedAt, placed_by: owner.userId, outside_hours: t.outsideHours,
      outcome: t.outcome, answer_seconds: t.answerSeconds, checked_until: t.checkedUntil, note: t.note, evidence_id: evidence(t.evidence),
    }))).select("id"),
    "add the audit's test calls",
  );
  must(
    await db.from("business_audit_observations").insert(a.observations.map((o) => ({
      client_id: clientId, audit_id: audit.id, check_key: o.check_key, field: o.field, value: o.value as NonNullable<Json>, seen_at: o.seen_at, seen_by: owner.userId, evidence_id: evidence(o.evidence),
    }))).select("id"),
    "add the audit's Google reviews check",
  );
  return { auditId: audit.id, dealId: deal.id };
}

// Freeze report, as the review does (freezeAuditReport): built from the rows and the interview read back with the owner's own session,
// refused on any problem. With an interview, page 2 shows its hours and money (Show hours and money back on) and the freeze passes the
// interview's updated_at as read (C374); with none, null (C358). No evidence page.
async function freezeAudit(db: Db, owner: DemoUser, plan: DemoClient, audit: { clientId: number; auditId: number; packKey: string }, now: Date, interview: SavedInterview | null) {
  const { clientId, auditId, packKey } = audit;
  const detail = (await getAudit(owner.session, clientId, auditId)) ?? missing("the audit, read as the owner");
  const pack = loadAllPacks().find((p) => p.key === packKey);
  const roi: RoiPack | null = pack?.roi ? { key: pack.key, name: pack.name, version: pack.version, roi: pack.roi } : null;
  const built = buildAuditReport({
    audit: detail, pack: roi, audit_block: INDUSTRY_AUDITS[packKey] ?? null, catalog: CATALOG, modules: MODULES, prepared_by: AGENCY_NAME, show_estimates: {},
    today: localDate(now, plan.timezone), include_evidence_page: false, zone: plan.timezone, interview, show_readiness_figures: interview !== null,
  });
  if (!built.report) throw new Error(`The demo audit's report does not pass its check: ${built.blockers.join("; ")}`);
  done(await db.rpc("business_audit_review", {
    p_client_id: clientId, p_audit_id: auditId, p_report: built.report as unknown as Json, p_user_id: owner.userId,
    p_interview_updated_at: (interview?.savedAt ?? null) as unknown as string,
  }), "freeze the demo audit's report");
  return { report: built.report, roi };
}

async function seedFolders(owner: DemoUser, plan: DemoClient, clientId: number): Promise<string> {
  const folders = demoFolders(plan);
  if (folders.length === 0) return "none";
  const ids = new Map<string, number>();
  for (const f of folders) {
    const parent = f.parent === null ? null : (ids.get(f.parent) ?? missing(`the folder ${f.parent}`));
    const made = must(await owner.session.from("workflow_folders").insert({ client_id: clientId, name: f.name, parent_id: parent }).select("id").single(), `make the folder ${f.name}`);
    ids.set(f.name, made.id);
    const moved = must(await owner.session.from("workflows").update({ folder_id: made.id }).eq("client_id", clientId).in("key", f.workflows).select("key"), `file workflows in ${f.name}`);
    if (moved.length !== f.workflows.length) missing(`the workflows ${f.workflows.join(", ")} for ${f.name}`);
  }
  return folders.map((f) => (f.parent === null ? f.name : `${f.parent} › ${f.name}`)).join(", ");
}

// ---------------------------------------------------------------- workflows (engine Task 19)

// Every step id of a definition, nested lists included.
const stepIds = (nodes: WorkflowNode[]): string[] =>
  nodes.flatMap((node) => [
    node.id,
    ...stepIds(
      node.type === "if_else"
        ? [...node.branches.flatMap((b) => b.nodes), ...node.else]
        : node.type === "split"
          ? node.paths.flatMap((p) => p.nodes)
          : node.type === "wait" && "on_timeout" in node.wait
            ? node.wait.on_timeout
            : [],
    ),
  ]);

const later = (at: string, ms: number) => new Date(Date.parse(at) + ms).toISOString();
const LEASE_MS = 120_000; // engine_claim's lease, which a send's step run keeps (step_runs.lease_until)

// The client's workflows (docs/demo.md): the templates its pack installed are switched on, and their sample runs written as the engine
// writes a run (tests/integration/demo.test.ts runs the real engine for a demo agency; this mirrors what it records): the run, one step run
// per step, its history in the run log's order, each message with status demo (shown as "Demo: not sent", never "sent") and its timeline
// entry, and what the steps did to the records (the deal, the tag, the tasks). In three stages:
//   1. what the steps did, before any workflow is on: a contact, deal or task write queues an automation event, and a workflow fires only
//      for events from after it was switched on (EN39), so none of these starts a run (nor does any event the seed queued earlier);
//   2. the workflows switched on as the owner does on the Workflows page (workflow_set_enabled: enabled_at, the audit row);
//   3. the runs, step runs, messages, timeline entries and history, which no automation event watches.
async function seedWorkflows(db: Db, owner: DemoUser, plan: DemoClient, wf: DemoWorkflowPlan, ids: Seeded): Promise<string> {
  if (wf.on.length === 0) return "no workflow on";
  const { clientId, contactIds, dealIds, taskIds } = ids;

  // 0. the owner's changes to an installed template, published as its next version as the builder does: the draft saved, then
  //    workflow_publish with the needs the publish action works out (EN90: Clearflow's first email stops the workflow when it cannot go out)
  const published: string[] = [];
  for (const key of [...new Set(wf.changes.map((c) => c.workflow))]) {
    const row = must(await owner.session.from("workflows").select("id, name, draft, updated_at").eq("client_id", clientId).eq("key", key).single(), `read ${key}`);
    const stored = parseDefinition(row.draft, "strict");
    if (!stored.ok) throw new Error(`The installed ${key} does not read`);
    const def = withChanges(stored.def, key, wf.changes);
    const problems = publishErrors(def);
    if (problems.length) throw new Error(`The demo's change to ${key} does not publish: ${problems.map((p) => p.code).join(", ")}`);
    const saved = must(
      await owner.session.from("workflows").update({ draft: def as unknown as NonNullable<Json> }).eq("id", row.id).eq("updated_at", row.updated_at).select("updated_at").single(),
      `save the change to ${row.name}`,
    );
    const settings = await owner.session.from("messaging_settings").select("email_provider, sms_provider").eq("client_id", clientId).maybeSingle();
    if (settings.error) throw new Error(`Could not read the sending settings: ${settings.error.message}`);
    const version = must(
      await owner.session.rpc("workflow_publish", { p_workflow_id: row.id, p_expected_updated_at: saved.updated_at, p_needs: connectionProviders(neededConnectors(def), settings.data) }),
      `publish the change to ${row.name}`,
    );
    published.push(`${row.name} version ${version} published by the owner`);
  }

  // 0b. the client's lead webhook, made by the owner as the Webhooks page does (an inbound endpoint whose deliveries are leads), and each
  //     web lead delivered to it as the inbound route delivers one after checking the sender: webhook_delivery saves the contact (no
  //     owner, no import mark, the form's source) and queues its "New lead" event (lead.received), the event that starts Speed to lead
  //     (EN91). It is queued before the workflow is switched on, so it starts nothing now (EN39); the sample run records it as its cause.
  //     The contact is dated when the lead came in, and the endpoint shows its last delivery as the route records it.
  const leadEvent = new Map<number, number>(); // contact (plan index) -> its lead.received event
  if (wf.webhook) {
    const [endpoint] = must(
      await owner.session.rpc("webhook_endpoint_create", {
        p_client_id: clientId,
        p_direction: "in",
        p_name: wf.webhook,
        p_url: null as unknown as string,
        p_preset: null as unknown as string,
        p_lead_source: true,
        p_field_list: null as unknown as string[],
      }),
      `make the ${wf.webhook} webhook`,
    ); // its secret is the one time it leaves the database; it is not kept
    if (!endpoint) throw new Error(`Could not make the ${wf.webhook} webhook: no row`);
    let last: string | null = null;
    for (const [i, c] of plan.contacts.entries()) {
      if (!c.delivered) continue;
      const row = { first_name: c.firstName, last_name: c.lastName, ...(c.email && { email: c.email }), ...(c.phone && { phone: c.phone }), ...(c.source && { source: c.source }), missing_required: [] };
      const [delivered] = must(
        await db.rpc("webhook_delivery", { p_client_id: clientId, p_endpoint_id: endpoint.id, p_external_id: `msg_${randomBytes(12).toString("hex")}`, p_row: row, p_consents: [] }),
        `deliver a lead to ${wf.webhook}`,
      );
      if (!delivered?.contact_id || !delivered.event_id || delivered.duplicate) throw new Error(`The ${wf.webhook} webhook did not save a new lead`);
      contactIds[i] = delivered.contact_id;
      leadEvent.set(i, delivered.event_id);
      must(await db.from("contacts").update({ created_at: c.createdAt }).eq("id", delivered.contact_id).select("id"), "date the web lead");
      last = c.createdAt;
    }
    if (last) must(await db.from("webhook_endpoints").update({ last_delivery_at: last, last_status: 200 }).eq("id", endpoint.id).select("id"), "record the last delivery");
    published.push(`${wf.webhook} lead webhook made by the owner, ${leadEvent.size} lead${leadEvent.size === 1 ? "" : "s"} delivered to it`);
  }
  const installed = must(await db.from("workflows").select("id, key, name, current_version_id").eq("client_id", clientId), "read the workflows");
  const workflow = (key: string) => installed.find((w) => w.key === key) ?? missing(`the workflow ${key}`);
  const versions = must(
    await db
      .from("workflow_versions")
      .select("id, version, definition")
      .in("id", wf.on.map((key) => workflow(key).current_version_id ?? missing(`a published version of ${key}`))),
    "read the workflow versions",
  );
  const live = (key: string) => {
    const v = versions.find((x) => x.id === workflow(key).current_version_id)!;
    const parsed = parseDefinition(v.definition, "strict");
    if (!parsed.ok) throw new Error(`The installed ${key} does not read`);
    return { id: v.id, version: v.version, steps: stepIds(parsed.def.nodes) };
  };
  for (const run of wf.runs) {
    const { steps } = live(run.workflow);
    for (const step of run.steps) if (!steps.includes(step.node)) missing(`the step ${step.node} in ${run.workflow}`);
  }
  // create_deal with no keys uses the client's first pipeline (lowest position) and its first open stage
  const first = must(await db.from("pipelines").select("id, key").eq("client_id", clientId).order("position").order("id").limit(1).single(), "read the first pipeline");
  const contactOf = (run: DemoWorkflowPlan["runs"][number]) => contactIds[run.contact]!;
  const dealOf = (run: DemoWorkflowPlan["runs"][number]) => (run.deal === null ? null : dealIds[run.deal]!);

  // 1. what the steps did, keyed by run and step
  const made = new Map<DemoRunStep, number>(); // a deal or task step: the id it made
  for (const run of wf.runs) {
    for (const step of run.steps) {
      if (step.did === "deal") {
        if (step.pipeline !== first.key) throw new Error(`A sample run's deal goes to ${step.pipeline}, not ${plan.name}'s first pipeline`);
        const { id } = must(
          await db
            .from("opportunities")
            .insert({ client_id: clientId, pipeline_id: first.id, stage_id: ids.stage(step.pipeline, step.stage), contact_id: contactOf(run), name: step.name, value_cents: 0, status: "open", created_at: step.at, updated_at: step.at })
            .select("id")
            .single(),
          "add a sample run's deal",
        );
        made.set(step, id);
      } else if (step.did === "task" || (step.did === "blocked" && step.then === "task")) {
        const t = step.task;
        const { id } = must(
          await db
            .from("tasks")
            .insert({ client_id: clientId, contact_id: contactOf(run), opportunity_id: dealOf(run), title: t.title, due_at: t.dueAt, done_at: t.doneAt, created_at: t.createdAt })
            .select("id")
            .single(),
          "add a sample run's task",
        );
        made.set(step, id);
      }
    }
  }
  const tagged = new Map<number, string[]>(); // contact -> its tags, as the runs leave them
  for (const run of wf.runs) {
    for (const step of run.steps) {
      if (step.did !== "tag") continue;
      const tags = tagged.get(run.contact) ?? [...plan.contacts[run.contact]!.tags];
      if (!tags.includes(step.tag)) tags.push(step.tag);
      tagged.set(run.contact, tags);
    }
  }
  for (const [contact, tags] of tagged) must(await db.from("contacts").update({ tags }).eq("id", contactIds[contact]!).select("id"), "tag a sample run's contact");

  // 2. on, as the owner switches them on
  for (const key of wf.on) done(await owner.session.rpc("workflow_set_enabled", { p_workflow_id: workflow(key).id, p_enabled: true }), `switch on ${workflow(key).name}`);

  // 3. the runs
  const runIds = inOrder(
    must(
      await db
        .from("enrollments")
        .insert(
          wf.runs.map((run) => {
            const last = run.steps.at(-1)!;
            // Task 100b: a run still waiting (its wait gives up after now) is active there, due when the wait gives up, as the engine leaves it
            const waiting = run.status === "active" && last.did === "wait" ? last : null;
            if (run.status === "active" && !waiting) throw new Error(`An active sample run of ${run.workflow} does not end at a wait`);
            return {
              client_id: clientId,
              workflow_id: workflow(run.workflow).id,
              version_id: live(run.workflow).id,
              contact_id: contactOf(run),
              subject_type: run.subject,
              subject_id: run.subject === "contact" ? contactOf(run) : dealOf(run)!,
              status: run.status,
              node_id: last.node,
              visit_no: run.steps.length, // one visit per step
              next_run_at: waiting ? waiting.until : (run.steps.at(-2)?.at ?? run.startedAt), // the last move on to a step
              ...(waiting && { wait: { node: waiting.node, event: waiting.event, timeout_at: waiting.until } }),
              error_code: last.did === "blocked" && last.then === "stop" ? last.reason : null,
              trigger_id: run.trigger,
              caused_by_event_id: leadEvent.get(run.contact) ?? null,
              started_at: run.startedAt,
              ended_at: run.status === "completed" ? last.at : null, // a failed run waits for a person: Retry, Skip or Remove
              created_at: run.startedAt,
              updated_at: last.at,
            };
          }),
        )
        .select("id"),
      "add the sample runs",
    ),
    wf.runs.length,
    "sample runs",
  );

  // one step run per step (a step that stopped the run made none), then each message with its step run, then the step runs' message ids
  const stepRows = wf.runs.flatMap((run, r) =>
    run.steps.flatMap((step, i) =>
      step.did === "blocked" && step.then === "stop" // engine_begin refused it and the step stopped the run: no step run
        ? []
        : [{ step, row: { client_id: clientId, enrollment_id: runIds[r]!, node_id: step.node, visit_no: i + 1, status: "done", attempt: 0, provider: step.did === "message" ? "demo" : null, provider_ref: step.did === "message" ? "demo" : null, lease_until: step.did === "message" ? later(step.at, LEASE_MS) : null, created_at: step.at, updated_at: step.at } }],
    ),
  );
  const stepRunIds = inOrder(must(await db.from("step_runs").insert(stepRows.map((x) => x.row)).select("id"), "add the sample runs' steps"), stepRows.length, "steps");
  const stepRun = new Map(stepRows.map((x, i) => [x.step, stepRunIds[i]!]));
  // Task 100b: a team notice's alert in the app, for the owner (the owners and admins: a new lead has no owner), dated when the step ran
  for (const [r, run] of wf.runs.entries()) {
    for (const step of run.steps) {
      if (step.did !== "notice") continue;
      const key = `alert:${runIds[r]}:${step.node}:1:${owner.userId}`;
      done(
        await db.rpc("notification_add", { p_client_id: clientId, p_user_id: owner.userId, p_text: step.text, p_link: `/clients/${clientId}/contacts/${contactOf(run)}`, p_engine_key: key, p_workflow_id: workflow(run.workflow).id }),
        "add a sample run's alert",
      );
      must(await db.from("notifications").update({ created_at: step.at, last_at: step.at }).eq("client_id", clientId).eq("engine_key", key).select("id"), "date a sample run's alert");
    }
  }
  const sends = wf.runs.flatMap((run, r) => run.steps.flatMap((step) => (step.did === "message" ? [{ run, r, step }] : [])));
  const messageIds = sends.length
    ? inOrder(
        must(
          await db
            .from("messages")
            .insert(
              sends.map(({ run, r, step }) => ({
                client_id: clientId,
                contact_id: contactOf(run),
                enrollment_id: runIds[r]!,
                step_run_id: stepRun.get(step)!,
                channel: step.channel,
                direction: "out",
                purpose: step.purpose,
                status: step.status, // "demo": a demo agency's sends are recorded, never sent
                provider: "demo",
                subject: step.subject,
                body: step.body,
                sent_at: step.at,
                created_at: step.at,
                updated_at: step.at,
              })),
            )
            .select("id"),
          "record the sample runs' messages",
        ),
        sends.length,
        "messages",
      )
    : [];
  const message = new Map(sends.map((x, i) => [x.step, messageIds[i]!]));
  for (const { step } of sends) must(await db.from("step_runs").update({ message_id: message.get(step)! }).eq("id", stepRun.get(step)!).select("id"), "link a message to its step");
  if (sends.length) {
    must(
      await db
        .from("activities")
        .insert(sends.map(({ run, step }) => ({ client_id: clientId, contact_id: contactOf(run), opportunity_id: dealOf(run), type: step.channel, body: { message_id: message.get(step)! }, created_at: step.at, updated_at: step.at })))
        .select("id"),
      "add the messages to the timeline",
    );
  }

  // the history, as the engine writes it (a step's own line, then the line the executor holds for it)
  const lines = wf.runs.flatMap((run, r) => {
    const base = { client_id: clientId, enrollment_id: runIds[r]!, workflow_id: workflow(run.workflow).id, version: live(run.workflow).version, actor_user_id: null, test: false };
    const line = (node: string, at: string, kind: string, reason: string | null, detail: NonNullable<Json>) => ({ ...base, node_id: node, kind, reason_code: reason, detail, created_at: at, updated_at: at });
    const out = [line(run.steps[0]!.node, run.startedAt, "started", null, {})];
    for (const step of run.steps) {
      const { node, at } = step;
      const then = later(at, 5);
      // a text the gate refused first (Task 30): its line is written once the email's engine_begin answers, before the step's own
      if (step.textBlocked) out.push(line(node, at, "blocked", step.textBlocked, { channel: "sms", then: "email" }));
      if (step.did === "deal") out.push(line(node, at, "step_done", null, { kind: "deal_create", opportunity_id: made.get(step)! }));
      else if (step.did === "tag") out.push(line(node, at, "step_done", null, { kind: "tag_add", contact_id: contactOf(run) }));
      else if (step.did === "message") out.push(line(node, at, "step_done", null, { message_id: message.get(step)!, step_run_id: stepRun.get(step)! }));
      else if (step.did === "blocked" && step.then === "task") out.push(line(node, at, "step_done", null, { kind: "task_create", task_id: made.get(step)! }), line(node, then, "blocked", step.reason, { channel: step.channel, then: "task" }));
      // Task 100b: a text with no email fallback, blocked, whose "if it fails" goes on
      else if (step.did === "blocked" && step.then === "continue") out.push(line(node, at, "step_done", null, { kind: "none" }), line(node, then, "blocked", step.reason, { channel: step.channel, then: "continue" }));
      // a team notice told the owners and admins in the app (a new lead has no owner: ASSIGNED_NONE); the demo client has no email sender
      else if (step.did === "notice") out.push(line(node, at, "step_done", "ASSIGNED_NONE", { step_run_id: stepRun.get(step)! }));
      // fix round 1 (I2): the path a branch took, as runBranch writes it
      else if (step.did === "branch") out.push(line(node, at, "step_done", null, { kind: "none" }), line(node, then, "branch", null, { branch: step.branch }));
      // the step stopped the run: engine_stop's line, then the gate's (held until the stop succeeded)
      else if (step.did === "blocked") out.push(line(node, at, "failed", step.reason, {}), line(node, then, "blocked", step.reason, { channel: step.channel, then: "stop" }));
      else if (step.did === "wait") out.push(line(node, at, "step_done", null, { kind: "none" }), line(node, then, "waiting", null, { until: step.until }));
      else if (step.did === "timeout") out.push(line(node, at, "step_done", null, { kind: "none" }), line(node, then, "resumed", "WAIT_TIMEOUT", {}));
      else if (step.did === "task") out.push(line(node, at, "step_done", null, { kind: "task_create", task_id: made.get(step)! }));
      else {
        const deal = plan.deals[run.deal!]!;
        out.push(line(node, at, "step_done", null, { kind: "checklist_add", opportunity_id: dealOf(run)!, stage_id: ids.stage(deal.pipeline, deal.stage), added: step.tasks.length }));
        for (const i of step.tasks) if (!taskIds[i]) missing(`the checklist task ${i}`);
      }
    }
    const last = run.steps.at(-1)!;
    if (run.status === "completed") out.push(line(last.node, last.at, "completed", null, {}));
    return out;
  });
  must(await db.from("enrollment_events").insert(lines).select("id"), "write the sample runs' history");

  const names = wf.on.map((key) => workflow(key).name).join(", ");
  const failed = wf.runs.filter((run) => run.status === "failed").length;
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const steps = wf.runs.flatMap((run) => run.steps);
  const deals = steps.filter((step) => step.did === "deal").length;
  const tasks = steps.filter((step) => step.did === "task" || (step.did === "blocked" && step.then === "task")).length;
  return `${[...published, `${names} on`].join("; ")}; ${count(wf.runs.length, "sample run")} (${failed} failed), which made ${count(deals, "deal")} and ${count(tasks, "task")}; ${count(sends.length, "email")} recorded "Demo: not sent"`;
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
  // C581: run again, demo:seed changes nothing and succeeds (only demo:reset deletes the workspace)
  if (existing.length && !reset) {
    console.log("The demo workspace already exists, so nothing was changed. Run npm run demo:reset to delete it and build it again.");
    return;
  }
  if (reset && existing.length) {
    // Only agencies flagged is_demo; their clients and everything under them go with them (on delete cascade). A deleted vault row does not
    // delete its object in Storage, so the demo's files are found first and removed once the rows are gone.
    const files = must(
      await db.from("vault_documents").select("storage_path, clients!inner(agency_id)").in("clients.agency_id", existing.map((a) => a.id)),
      "find the demo's vault files",
    );
    // and the demo audit's placeholder screenshots (Audit Task 16), removed the same way
    const shots = must(
      await db.from("business_audit_evidence").select("storage_path, clients!inner(agency_id)").in("clients.agency_id", existing.map((a) => a.id)).not("storage_path", "is", null),
      "find the demo's audit screenshots",
    );
    const { error: deleteError } = await db.from("agencies").delete().eq("is_demo", true);
    if (deleteError) throw deleteError;
    if (files.length > 0) {
      const { error: storageError } = await db.storage.from("vault").remove(files.map((file) => file.storage_path));
      if (storageError) throw new Error(`Could not remove the demo's vault files: ${storageError.message}`);
    }
    if (shots.length > 0) {
      const { error: storageError } = await db.storage.from("audit-evidence").remove(shots.map((shot) => shot.storage_path!));
      if (storageError) throw new Error(`Could not remove the demo's audit screenshots: ${storageError.message}`);
    }
    console.log(`Deleted ${existing.length} demo workspace(s) and ${files.length} vault file(s).`);
  }
  for (const email of [OWNER_EMAIL, DEMO_STAFF.email, ...DEMO_CALENDAR_EMAILS]) {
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

  const owner = await createDemoUser(db, OWNER_EMAIL, DEMO_OWNER_NAME); // Task F1-8 fix round 1 (M1): the portal's specialist card names them
  const agency = must(await db.from("agencies").insert({ name: AGENCY_NAME, is_demo: true }).select("id").single(), "create the demo agency");
  must(await db.from("agency_members").insert({ agency_id: agency.id, user_id: owner.userId, role: "owner" }).select("id").single(), "add the demo owner");
  // R6a-1 (EN434): locally the demo agency is the platform owner, so Trifecta (Demo) prospects and reads open map data (OB001, OB018).
  // Deleting the agency (demo:reset) clears the setting, so every seed sets it again.
  done(await db.rpc("platform_owner_set", { p_agency_id: agency.id }), "make the demo agency the platform owner");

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

  const now = new Date();
  const packs = loadAllPacks();
  const plans = generateDemo({ seed: 2026, now, packs });
  const workflows = new Map(plans.map((plan) => [plan.key, demoWorkflows(plan, now, packs)]));
  const total: Counts = { contacts: 0, deals: 0, tasks: 0, notes: 0, stageChanges: 0, consents: 0 };
  const clientIds = new Map<string, number>();
  const portals: PortalLink[] = [];
  for (const plan of plans) {
    const counts = await seedClient(db, owner, agency.id, plan, kek);
    clientIds.set(plan.key, counts.ids.clientId);
    portals.push(...counts.portals);
    for (const key of Object.keys(total) as (keyof Counts)[]) total[key] += counts[key];
    console.log(`${plan.name}: ${counts.contacts} contacts, ${counts.deals} deals, ${counts.tasks} tasks, ${counts.notes} notes, ${counts.stageChanges} stage changes, ${counts.consents} consents, ${plan.plan === "own" ? "own account" : `${plan.plan} plan`}`);
    console.log(`  Workflows: ${await seedWorkflows(db, owner, plan, workflows.get(plan.key)!, counts.ids)}`);
    console.log(`  Workflow folders: ${await seedFolders(owner, plan, counts.ids.clientId)}`);
    console.log(`  Calendars: ${await seedCalendars(db, owner, agency.id, plan, counts.ids, now)}`);
    console.log(`  Audit: ${await seedAudit(db, owner, plan, counts.ids, now)}`);
    console.log(`  Owner interview: ${await seedReadiness(db, owner, plan, counts.ids, now)}`);
    console.log(`  Prospecting: ${await seedProspecting(db, owner, plan, counts.ids, now)}`);
    console.log(`  Conversations: ${await seedConversations(db, owner, plan, counts.ids, now)}`);
    // Ruling EN284: texting approved (demoSendingRules), set last, so the pack's workflows were published as before; nothing is connected
    const rules = demoSendingRules(plan);
    must(await db.from("messaging_settings").upsert({ client_id: counts.ids.clientId, ...rules }, { onConflict: "client_id" }).select("client_id"), `approve ${plan.name}'s texting`);
    console.log(`  Texting: approved through ${rules.sms_provider === "ghl" ? "GoHighLevel" : "Twilio"} (no account connected; every text is recorded, never sent)`);
  }
  // Task QF-2 (QA-1 C3): the deals and their stage moves were written back-dated, but the keep-trigger started every stage clock now, so
  // every card read "here today". As the stage-clock backfill did (20261011191726_stale_deals.sql; dropped in 20261011201030 because run
  // again it rewrote every deal's clock), but for the demo's own clients only: each deal's newest stage move (none in the future), else its
  // creation, past the keep-trigger and set_updated_at, in one block so the triggers are never left off.
  const demoClients = sqlArray([...clientIds.values()], "bigint");
  localRun(
    `do $$ begin
       alter table public.opportunities disable trigger stage_entered_at;
       alter table public.opportunities disable trigger set_updated_at;
       update public.opportunities o
       set stage_entered_at = coalesce((select max(a.created_at) from public.activities a
                                        where a.client_id = o.client_id and a.opportunity_id = o.id and a.type = 'stage_change' and a.created_at <= now()
                                          and isfinite(a.created_at)), o.created_at)
       where o.client_id = any (${demoClients});
       alter table public.opportunities enable trigger set_updated_at;
       alter table public.opportunities enable trigger stage_entered_at;
     end $$`,
  );
  const [clocks] = localSql<{ n: number }>(`select count(*)::int as n from public.opportunities where client_id = any (${demoClients}) and stage_entered_at < now() - interval '1 hour'`);
  console.log(`Stage clocks: ${clocks?.n ?? 0} deals dated from their history`);
  console.log(`Demo workspace "${AGENCY_NAME}": ${plans.length} clients, ${total.contacts} contacts, ${total.deals} deals, ${total.tasks} tasks, ${total.notes} notes, ${total.stageChanges} stage changes, ${total.consents} consents`);

  // The staff member joins the way the Team page adds one (add_agency_member, invited by the owner), with their two clients.
  const staff = await createDemoUser(db, DEMO_STAFF.email);
  const staffClients = DEMO_STAFF.clientKeys.map((key) => clientIds.get(key) ?? missing(`the client ${key}`));
  must(
    await db.rpc("add_agency_member", { p_agency_id: agency.id, p_user_id: staff.userId, p_role: "staff", p_client_ids: staffClients, p_actor: owner.userId }),
    "add the demo staff member",
  );
  console.log(`Demo staff member ${DEMO_STAFF.email}: ${DEMO_STAFF.clientKeys.length} clients`);

  // Agency HQ as the demo owner reads it (agency_hq_summary and the page's own flag rule): "Workflow failing" must be on exactly the
  // clients with a failed sample run (Clearflow), or the seed stops here (docs/demo.md promises it).
  const hq = toHqRows(must(await owner.session.rpc("agency_hq_summary"), "read Agency HQ") as unknown as RawHqRow[]);
  const failing = hq.filter((row) => clientFlags(row, row.today).includes("workflow_failing")).map((row) => row.name).sort();
  const expected = plans.filter((plan) => workflows.get(plan.key)!.runs.some((run) => run.status === "failed")).map((plan) => plan.name).sort();
  if (failing.join() !== expected.join()) throw new Error(`Agency HQ shows "${FLAG_LABELS.workflow_failing}" for ${failing.join(", ") || "no client"}; the demo expects ${expected.join(", ") || "none"}`);
  console.log(`Agency HQ: "${FLAG_LABELS.workflow_failing}" on ${failing.join(", ")}`);

  // The Workflows list's Needs for every workflow the demo switched on, by the list's own rule (needs.ts workflowNeeds, with a webhook
  // connector set up once the client has a webhook, as load.ts clientFacts reads it), read as the owner: none may ask for a webhook (EN91:
  // the leads that start Speed to lead come through the client's lead webhook).
  const checked: string[] = [];
  for (const plan of plans) {
    if (workflows.get(plan.key)!.on.length === 0) continue;
    const clientId = clientIds.get(plan.key)!;
    const hooks = must(await owner.session.from("webhook_endpoints").select("id").eq("client_id", clientId), "read the webhooks");
    const on = must(await owner.session.from("workflows").select("name, current_version_id").eq("client_id", clientId).eq("enabled", true), "read the workflows that are on");
    const live = must(await owner.session.from("workflow_versions").select("id, definition").in("id", on.map((w) => w.current_version_id!)), "read their versions");
    const status: NeedsStatus = { email: false, sms: false, sending: null, a2p: "not_started", payments: false, calendar: false, connected: new Set(hooks.length ? ["webhooks"] : []), gaps: [] };
    for (const w of on) {
      const parsed = parseDefinition(live.find((v) => v.id === w.current_version_id)?.definition, "strict");
      if (!parsed.ok) throw new Error(`${plan.name}: ${w.name} does not read`);
      const hint = workflowNeeds(parsed.def, status).find((line) => /webhook/i.test(line));
      if (hint) throw new Error(`${plan.name}: the Workflows list says "${hint}" for ${w.name}, which is on`);
    }
    checked.push(plan.name);
  }
  console.log(`Workflows list: no workflow that is on asks for a webhook (${checked.join(", ")})`);
  console.log(`Sign-in details: ${writeLogin(owner, staff, appUrl, portals)}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
