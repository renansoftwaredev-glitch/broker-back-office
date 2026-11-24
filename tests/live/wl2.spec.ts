import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { capAllows } from "../../src/lib/grants/research/reserve";
import { type Credentials, hydrated, localQuery, loginWithMfa } from "../e2e/helpers";
import { createPackClient, signedUp } from "../e2e/users";

// WL2's driver: Phase 3's procedure (.superpowers/sdd/2026-11-15-grant-intelligence-phase-3/wl2-brief-procedure.md §2.2, in the Phase 3
// worktree) on this checkout's local stack, through the app's own screens and its grants worker, with the real Grants.gov, the real official
// documents and the real model key (playwright.wl2.config.ts starts the app with no test override). Run from a shell that does not set
// ANTHROPIC_BASE_URL (a Claude Code shell does: prefix `env -u ANTHROPIC_BASE_URL`); the config refuses to start otherwise.
//
// Part A, the free steps (the default): steps 1 to 6 on EPA-OLEM-OBLR-26-02. The client account's monthly AI limit is held at zero headroom
// before anything can queue a model job, and checked before and after every worker run; the official documents are registered and fetched,
// their research is refused at the limit (a cap_reached run that cost nothing, nothing queued), and N is counted from the stored sections.
// The award sync step 6 queues is held (run_after a year out): it reads USAspending, which part A does not fetch; part B releases it.
// Each step records what it made in STATE, so a rerun goes on from the first step not done; nothing is ever deleted.
//
// Parts B (steps 7 to 16, the brief) and C (the writer), only on the controller's word (wl2-run-brief.md): WL2_PART=B or C, one step at a
// time with --grep "B7" and so on. Each paid step runs inside its budget (brief $45, writer $12: the limit is fixed once at the budget's
// first paid step as the month's use plus the budget) and puts the limit back to zero headroom when it ends, whatever happened; it stops at
// the first failed job of the client, and a rerun never presses again what it pressed (each press is stamped in STATE). The person steps
// carry the test owner's decisions, each read against its quote first and recorded with its reason in the report.

const PART = process.env.WL2_PART ?? "A";
const STATE = "tests/e2e/.auth/wl2-state.json"; // git-ignored: this run's ids and the owner's local sign-in, for part B
const OWNER = "grant-desk-live-owner@example.com";
const CLIENT = "Grant Desk Live Run";
const NUMBER = "EPA-OLEM-OBLR-26-02";
const GRANTS_GOV_ID = "364198";
const LISTING = "66.818";
const COMPANY = "Millbrook River Revitalization Alliance";
const CHECKED = "Confirmed by hand with the organization's executive director.";
const WORKER_RUNS_MAX = 150;

type State = {
  owner?: Credentials; clientId?: number; workspaceId?: number; grantId?: number; appId?: number; researchStarted?: boolean;
  heldAwardJobs?: number[]; times: Record<string, string>; evidence: Record<string, unknown>;
  budgets?: Partial<Record<"brief" | "writer", { cap_cents: number; fixed_at: string; use: { calls: number; cost_microcents: number } }>>;
  paid?: Record<string, unknown>[];
};
const load = (): State => (existsSync(STATE) ? (JSON.parse(readFileSync(STATE, "utf8")) as State) : { times: {}, evidence: {} });
const save = (s: State) => writeFileSync(STATE, JSON.stringify(s, null, 2));
const stamp = (s: State, step: string) => {
  s.times[step] = new Date().toISOString();
  save(s);
};
const show = (what: string, value: unknown) => console.log(`WL2 ${what}: ${JSON.stringify(value)}`);
// The local database through the Supabase CLI, tried once more when the CLI fails (it did once, connecting); every statement here is
// safe to run twice (reads, the limit's upsert, the hold, enqueues by dedupe key)
function query<T>(sql: string): T[] {
  try {
    return localQuery<T>(sql);
  } catch {
    return localQuery<T>(sql);
  }
}
const one = <T>(sql: string): T => {
  const rows = query<T>(sql);
  if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}: ${sql.slice(0, 120)}`);
  return rows[0]!;
};

// ---------------------------------------------------------------- the money stop

type Limit = { used_microcents: number; cap_cents: number };
const limitOf = (clientId: number) => one<{ f: Limit }>(`select public.ai_step_facts(${clientId}) as f`).f;
// the limit set to this month's use in whole cents (rounded down, so never above it), plus `headroom` cents. A new client account has no
// settings row (its limit is then ai_step_facts' $20 default), so the row is made as the settings form's save makes it, its other columns
// at their defaults.
function setLimit(clientId: number, headroom: number) {
  const row = one<{ client_id: number; ai_monthly_cap_cents: number }>(`insert into public.messaging_settings as m (client_id, ai_monthly_cap_cents)
    select c.id, floor(coalesce(u.cost_microcents, 0) / 1000000.0)::int + ${headroom} from public.clients c
    left join public.ai_usage u on u.client_id = c.id and u.month = private.usage_month(c.id) where c.id = ${clientId}
    on conflict (client_id) do update set ai_monthly_cap_cents = excluded.ai_monthly_cap_cents returning m.client_id, m.ai_monthly_cap_cents`);
  show("limit set", row);
}
// zero headroom: even a call whose worst case is one microcent is refused (reserve.ts capAllows, the check every model call makes first)
function expectNoHeadroom(clientId: number): Limit {
  const limit = limitOf(clientId);
  expect(capAllows(limit.used_microcents, limit.cap_cents, 1), `no headroom on the AI limit: ${JSON.stringify(limit)}`).toBe(false);
  return limit;
}
// what this client account has spent and been billed: the month's use, and every research run that cost something
const spent = (clientId: number) => one<{ used: number; paid_runs: number }>(`select coalesce((select sum(cost_microcents) from public.ai_usage
  where client_id = ${clientId}), 0)::bigint as used, (select count(*) from public.grant_research_runs where client_id = ${clientId} and cost_microcents > 0)::int as paid_runs`);
// part A's check before it starts and after every worker run: still no headroom, and nothing billed since it started
function freeOnly(clientId: number) {
  const before = spent(clientId);
  const check = () => {
    expectNoHeadroom(clientId);
    expect(spent(clientId), "nothing was spent").toEqual(before);
  };
  check();
  return check;
}

// ---------------------------------------------------------------- the grants worker, run only while every due job is one this step allows

type Job = { id: number; kind: string; client_id: number | null; payload: Record<string, unknown> };
// the due jobs, as grant_jobs_claim picks them, in its order
const dueJobs = () => query<Job>(`select j.id, j.kind, j.client_id, j.payload from public.grant_jobs j left join public.clients c on c.id = j.client_id
  where ((j.status = 'queued' and j.run_after <= now()) or (j.status = 'running' and j.locked_until < now())) and (j.client_id is null or c.deleted_at is null)
  order by j.run_after, j.id`);
// free platform jobs: the Grants.gov sync, its detail reads and the re-checks make no model call, and read only Grants.gov or nothing; the
// SAM.gov sync makes no request without SAM_API_KEY (sync-sam.ts)
const FREE = new Set(["sync_grants_gov", "fetch_detail", "recheck", "expire_facts"]);
const freePlatformJob = (j: Job) => FREE.has(j.kind) || (j.kind === "sync_sam" && !process.env.SAM_API_KEY?.trim());

// `waitFor` (part B): a job of that client queued to run within 30 minutes (a retry's backoff, the final analysis waiting for the award
// sync) is waited for, so the step ends only when none of its jobs waits; part A ends when nothing is due (its held award sync is not)
async function drain(request: APIRequestContext, allowed: (j: Job) => boolean, what: string, { after, waitFor }: { after?: () => void; waitFor?: number } = {}): Promise<number> {
  for (let run = 0; run < WORKER_RUNS_MAX;) {
    const due = dueJobs();
    if (due.length === 0) {
      const soon = waitFor ? query<{ s: number | null }>(`select extract(epoch from min(run_after) - now())::int as s from public.grant_jobs
        where client_id = ${waitFor} and status in ('queued', 'running') and run_after < now() + interval '30 minutes'`)[0]?.s : null;
      if (soon === null || soon === undefined) return run;
      await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(soon, 5), 60) * 1_000));
      continue;
    }
    run++;
    const other = due.filter((j) => !allowed(j));
    if (other.length > 0) {
      throw new Error(`Stopped before the worker: ${other.length} due job(s) this step does not allow (${what}): ${other.slice(0, 10).map((j) => `${j.id} ${j.kind}`).join(", ")}`);
    }
    const worked = await request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` }, timeout: 330_000 });
    expect(worked.status(), "the grants worker's answer").toBe(200);
    after?.();
  }
  throw new Error(`Jobs still due after ${WORKER_RUNS_MAX} worker runs (${what})`);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function confirmFact(page: Page, label: string) {
  await page.getByRole("checkbox", { name: `Confirmed: ${label}` }).check();
  await page.getByLabel(`How you checked it: ${label}`).fill(CHECKED);
}

// The grant's documents as the app stored them, with each version's sections: N, as the procedure counts it (§1.3).
function documents(grantId: number) {
  const docs = query<Record<string, unknown> & { version_id: number | null }>(`select i.id as item_id, i.title, i.source_url, i.doc_type, i.licence_status,
      i.data_origin as item_origin, i.last_check_code, v.id as version_id, v.data_origin as version_origin, v.text_status, v.text_stored, v.mime,
      v.bytes, v.pages, (select max(s.char_end) from public.grant_knowledge_sections s where s.version_id = v.id) as chars,
      private.grant_knowledge_allows(i, 'model_processing') as model_may_read
    from public.grant_knowledge_items i left join public.grant_knowledge_versions v on v.id = i.current_version_id
    where i.opportunity_id = ${grantId} order by i.id`);
  const sections = query<{ version_id: number; section_no: number; chars: number; text_chars: number | null; ok_runs: number } & Record<string, unknown>>(`select
      s.version_id, s.section_no, s.heading, s.section_kind, s.char_start, s.char_end, s.char_end - s.char_start as chars, char_length(s.text) as text_chars,
      s.page_from, s.page_to, (select count(*) from public.grant_research_runs r where r.step = 'extract' and r.source_hash = s.section_hash and r.outcome = 'ok')::int as ok_runs
    from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.current_version_id = s.version_id
    where i.opportunity_id = ${grantId} order by s.version_id, s.section_no`);
  return { docs, sections };
}

// ================================================================ part A, the free steps

test.describe.serial("WL2 part A, the free steps", () => {
  test.skip(PART !== "A", "WL2_PART is not A");

  test("A0: the client account, its owner, and the AI limit at zero headroom", async () => {
    const s = load();
    if (!s.clientId) {
      const clash = query<{ id: number }>(`select id from public.clients where name = '${CLIENT}'`);
      expect(clash, `a client named ${CLIENT} exists that ${STATE} does not record: stop and look`).toHaveLength(0);
      s.owner = await signedUp(OWNER, { role: "owner" });
      save(s);
      s.clientId = await createPackClient(s.owner, CLIENT, "funding");
      stamp(s, "A0 client created");
    }
    setLimit(s.clientId, 0);
    const limit = expectNoHeadroom(s.clientId);
    s.evidence.money_stop_before = {
      limit_row: one(`select client_id, ai_monthly_cap_cents from public.messaging_settings where client_id = ${s.clientId}`),
      month_use: query(`select client_id, month, cost_microcents, calls from public.ai_usage where client_id = ${s.clientId}`),
      ai_step_facts: limit,
      one_microcent_call_allowed: capAllows(limit.used_microcents, limit.cap_cents, 1),
      spent: spent(s.clientId),
    };
    show("money stop", s.evidence.money_stop_before);
    stamp(s, "A0 limit at zero headroom");
  });

  test("A1 (steps 1 to 3): the customer, with its facts typed and confirmed by hand", async ({ page }) => {
    const s = load();
    const clientId = s.clientId!;
    expectNoHeadroom(clientId);
    await loginWithMfa(page, s.owner!);
    if (!s.workspaceId) {
      await open(page, `/clients/${clientId}/grants/customers/new`);
      await page.getByLabel("Company name (required)").fill(COMPANY);
      await page.getByLabel("First name (required)").fill("Dana");
      await page.getByLabel("Last name (required)").fill("Whitfield");
      await page.getByRole("button", { name: "Add customer" }).click();
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/grants/customers/\\d+$`), { timeout: 60_000 });
      s.workspaceId = Number(new URL(page.url()).pathname.split("/").at(-1));
      stamp(s, "A1 customer added");
    }
    const ws = `/clients/${clientId}/grants/customers/${s.workspaceId}`;
    const confirmed = () => query<{ field_key: string }>(`select field_key from public.grant_facts where workspace_id = ${s.workspaceId} and state = 'confirmed'`).map((f) => f.field_key);
    const ELIGIBILITY = ["annual_revenue", "desired_amount", "employees", "entity_type", "founded_on", "state"];
    if (ELIGIBILITY.every((k) => confirmed().includes(k))) return; // typed and confirmed on an earlier run

    await open(page, `${ws}/onboarding/organization`);
    await page.getByLabel("Legal name", { exact: true }).fill(`${COMPANY}, Inc.`);
    await page.getByLabel("Type of organization", { exact: true }).selectOption("nonprofit_501c3");
    await page.getByLabel("State", { exact: true }).selectOption("OH");
    await page.getByLabel("City", { exact: true }).fill("Millbrook");
    await page.getByLabel("Founded on", { exact: true }).fill("2014-05-12");
    await page.getByLabel("What the organization does", { exact: true })
      .fill("Works with residents and local businesses to clean up and reuse vacant industrial land along the Millbrook River corridor.");
    for (const label of ["Legal name", "Type of organization", "State", "City", "Founded on", "What the organization does"]) await confirmFact(page, label);
    await page.getByRole("button", { name: "Save and continue" }).click();

    await expect(page).toHaveURL(new RegExp(`${ws}/onboarding/financial$`), { timeout: 60_000 });
    await hydrated(page);
    const employees = page.getByRole("group", { name: "Employees", exact: true });
    await employees.getByLabel("Number").fill("6");
    await employees.getByLabel("What it counts").fill("Average of the last 24 months");
    const revenue = page.getByRole("group", { name: "Annual revenue", exact: true });
    await revenue.getByLabel("Amount (USD)").fill("640000");
    await revenue.getByLabel("Fiscal year it ends in").fill("2025");
    for (const label of ["Employees", "Annual revenue"]) await confirmFact(page, label);
    await page.getByRole("button", { name: "Save and continue" }).click();

    await expect(page).toHaveURL(new RegExp(`${ws}/onboarding/goals$`), { timeout: 60_000 });
    await hydrated(page);
    await page.getByLabel("Amount wanted (USD)").fill("500000");
    await page.getByLabel("Intended use of the funds", { exact: true })
      .fill("Environmental site assessments and cleanup planning for vacant former industrial sites along the river corridor, with community meetings on their reuse.");
    for (const label of ["Amount wanted", "Intended use of the funds"]) await confirmFact(page, label);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page).toHaveURL(new RegExp(`${ws}/onboarding/capacity$`), { timeout: 60_000 });

    await open(page, `${ws}/evidence`);
    await expect(page.getByRole("region", { name: /^To confirm/ }).getByRole("listitem")).toHaveCount(0);
    expect(confirmed()).toEqual(expect.arrayContaining(ELIGIBILITY));
    s.evidence.facts = query(`select field_key, state, source from public.grant_facts where workspace_id = ${s.workspaceId} order by field_key, id`);
    show("facts", s.evidence.facts);
    stamp(s, "A1 facts confirmed");
  });

  test("A2 (step 4): the grant, from the daily Grants.gov sync and its full record", async ({ page, request }) => {
    test.setTimeout(120 * 60_000);
    const s = load();
    const clientId = s.clientId!;
    const guard = freeOnly(clientId);
    const row = () => query<{ id: number; data_origin: string; title: string; source_status: string; close_date: string | null; attachments: number; listings: string[]; detail: string | null }>(`select
      id, data_origin, title, source_status, close_date::text, coalesce(jsonb_array_length(attachments), 0) as attachments, assistance_listings as listings,
      detail_retrieved_at::text as detail from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${GRANTS_GOV_ID}'`)[0];
    if (!row()?.detail) {
      // what pg_cron grants-sync-daily queues at 07:00 UTC (the same key, so today's queued run is the one returned)
      show("sync queued", query(`select private.grant_job_enqueue('sync_grants_gov', '{"page":1}', null, 'sync_grants_gov:'||current_date, now()) as job_id`));
      stamp(s, "A2 sync started");
      show("worker runs (sync)", await drain(request, freePlatformJob, "the Grants.gov sync", { after: guard }));
      const synced = row();
      expect(synced, `Grants.gov's search returned ${NUMBER}`).toBeDefined();
      if (!synced!.detail) {
        query(`select private.grant_job_enqueue('fetch_detail', jsonb_build_object('opportunity_id', ${synced!.id}), null, 'fetch_detail:'||${synced!.id}, now()) as job_id`);
        show("worker runs (detail)", await drain(request, freePlatformJob, "the grant's full record", { after: guard }));
      }
      stamp(s, "A2 sync done");
    }
    const grant = row()!;
    show("grant", grant);
    expect(grant.data_origin, "the grant is live (no Grants.gov override)").toBe("live");
    expect(grant.detail, "the full record was read").not.toBeNull();
    expect(grant.listings).toContain(LISTING);
    expect(grant.attachments, "the full record lists the notice").toBeGreaterThan(0);
    s.grantId = grant.id;
    s.evidence.grant = grant;
    save(s);

    // the Grant Finder finds it, and its page reads Open
    await loginWithMfa(page, s.owner!);
    await open(page, `/clients/${clientId}/grants`);
    await page.getByRole("searchbox", { name: "Search grants" }).fill("brownfield assessment");
    await expect(page).toHaveURL(/q=brownfield\+assessment/);
    await page.getByRole("main").getByRole("link", { name: grant.title, exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/grants/${grant.id}$`), { timeout: 60_000 });
    await hydrated(page);
    await expect(page.getByRole("main").getByRole("region", { name: "Status and deadline" }).locator("[data-slot=grant-status]")).toHaveText("Open");
    stamp(s, "A2 grant open in the Finder");
  });

  test("A3 (step 5): the eligibility check opens the application", async ({ page }) => {
    const s = load();
    const clientId = s.clientId!;
    expectNoHeadroom(clientId);
    if (!s.appId) {
      await loginWithMfa(page, s.owner!);
      await open(page, `/clients/${clientId}/grants/${s.grantId}`);
      const main = page.getByRole("main");
      await main.getByLabel("Check eligibility for").selectOption({ label: COMPANY });
      await main.getByRole("button", { name: "Check eligibility" }).click();
      await expect(main.getByRole("status").filter({ hasText: `Checked ${COMPANY}` })).toBeVisible({ timeout: 60_000 });
      await main.getByRole("region", { name: "Customers checked" }).getByRole("link", { name: COMPANY }).click();
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/grants/applications/\\d+$`), { timeout: 60_000 });
      s.appId = Number(page.url().split("/").at(-1));
      stamp(s, "A3 eligibility checked");
    }
    s.evidence.application = one(`select a.id, a.stage, a.eligibility_decision, k.decision, k.reasons from public.grant_applications a
      left join public.grant_eligibility_checks k on k.id = a.latest_check_id where a.id = ${s.appId}`);
    show("application", s.evidence.application);
    save(s);
  });

  test("A4 (step 6): Research this funder registers and fetches the official documents; their research stops at the limit", async ({ page, request }) => {
    test.setTimeout(60 * 60_000);
    const s = load();
    const clientId = s.clientId!;
    const grantId = s.grantId!;
    const guard = freeOnly(clientId);
    await loginWithMfa(page, s.owner!);
    const research = `/clients/${clientId}/grants/${grantId}/research`;
    if (!s.researchStarted) {
      await open(page, research);
      await page.getByRole("button", { name: "Research this funder" }).click();
      const dialog = page.getByRole("dialog", { name: "Research this funder?" });
      s.evidence.dialog_before = await dialog.innerText();
      await dialog.getByRole("button", { name: "Start research" }).click();
      const started = page.getByRole("status").filter({ hasText: "Research started" });
      await expect(started).toBeVisible({ timeout: 60_000 });
      s.evidence.started = await started.innerText();
      s.researchStarted = true;
      stamp(s, "A4 research started");
    }
    // the award sync reads USAspending: held for part B
    const held = query<{ id: number }>(`update public.grant_jobs set run_after = now() + interval '365 days' where client_id = ${clientId}
      and kind = 'sync_awards' and status = 'queued' and payload ->> 'listing' = '${LISTING}' returning id`).map((j) => j.id);
    s.heldAwardJobs = [...new Set([...(s.heldAwardJobs ?? []), ...held])];
    save(s);
    show("award sync held", s.heldAwardJobs);

    const items = () => query<{ id: number }>(`select id from public.grant_knowledge_items where opportunity_id = ${grantId}`).map((i) => i.id);
    const ours = (j: Job) => j.kind === "fetch_official_document" && j.client_id === clientId &&
      (j.payload.opportunity_id === grantId || items().includes(Number(j.payload.item_id)));
    show("worker runs (documents)", await drain(request, (j) => freePlatformJob(j) || ours(j), "the official documents' fetch", { after: guard }));
    stamp(s, "A4 documents fetched");

    // the stop, on the stack: a cap_reached run per document that cost nothing, no research job queued, nothing spent
    const stop = {
      research_runs: query(`select id, workflow, step, model, cost_microcents, outcome, error_code, created_at from public.grant_research_runs
        where client_id = ${clientId} order by id`),
      paid_jobs: query(`select kind, status, count(*)::int as n from public.grant_jobs where client_id = ${clientId}
        and kind in ('extract_section', 'infer_profile', 'build_brief', 'extract_document') group by 1, 2`),
      client_jobs: query(`select kind, status, last_error_code, count(*)::int as n from public.grant_jobs where client_id = ${clientId} group by 1, 2, 3 order by 1, 2`),
      spent: spent(clientId),
      limit: expectNoHeadroom(clientId),
    };
    s.evidence.money_stop_after = stop;
    save(s);
    show("money stop after", stop);
    expect(stop.paid_jobs, "no research job was queued").toEqual([]);

    // the research page, as the owner sees it now, and the app's own figure for reading the stored documents (the dialog, closed unanswered)
    await open(page, research);
    s.evidence.research_status = await page.getByRole("region", { name: "Research status" }).innerText();
    await page.getByRole("button", { name: "Research this funder" }).click();
    const dialog = page.getByRole("dialog", { name: "Research this funder?" });
    s.evidence.dialog_after = await dialog.innerText();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    save(s);
    show("research page", { status: s.evidence.research_status, dialog: s.evidence.dialog_after });
  });

  test("A5: N, from the stored sections", async () => {
    const s = load();
    const { docs, sections } = documents(s.grantId!);
    const grant = one<{ data_origin: string }>(`select data_origin from public.grant_opportunities where id = ${s.grantId}`);
    s.evidence.documents = docs;
    s.evidence.sections = sections;
    const readable = docs.filter((d) => d.text_status === "read" && d.text_stored && d.model_may_read && !["link_only", "excluded"].includes(String(d.licence_status)));
    const read = new Set(readable.map((d) => d.version_id));
    const n = sections.filter((x) => read.has(x.version_id) && x.text_chars !== null);
    s.evidence.N = { N: n.length, unread_by_any_extract: n.filter((x) => x.ok_runs === 0).length, by_version: Object.fromEntries([...read].map((v) => [v, n.filter((x) => x.version_id === v).length])) };
    save(s);
    show("documents", docs);
    show("sections", sections.map(({ version_id, section_no, chars, text_chars, ok_runs }) => ({ version_id, section_no, chars, text_chars, ok_runs })));
    show("N", s.evidence.N);
    expect(grant.data_origin).toBe("live");
    for (const d of docs) {
      expect(d.item_origin, `document ${d.item_id} is live`).toBe("live");
      if (d.version_id !== null) expect(d.version_origin, `version ${d.version_id} is live`).toBe("live");
    }
    expect(n.length, "the documents were read into sections").toBeGreaterThan(0);
    stamp(s, "A5 N counted");
  });
});

// ================================================================ parts B and C, the paid steps (only on the controller's word)

type Usage = { calls: number; cost_microcents: number };
const usageOf = (clientId: number): Usage =>
  query<Usage>(`select calls, cost_microcents from public.ai_usage where client_id = ${clientId} and month = private.usage_month(${clientId})`)[0] ?? { calls: 0, cost_microcents: 0 };
// wl2-run-brief.md, Money: the brief's budget and the writer's own, in cents. A budget's limit is fixed once, at its first paid step, as the
// month's use then (whole cents, rounded down) plus the budget, and never set higher; between paid steps the limit is back at zero headroom
const BUDGETS = { brief: 4_500, writer: 1_200 } as const;
type Budget = keyof typeof BUDGETS;
function capFor(s: State, which: Budget): number {
  s.budgets ??= {};
  if (!s.budgets[which]) {
    const use = usageOf(s.clientId!);
    s.budgets[which] = { cap_cents: Math.floor(use.cost_microcents / 1_000_000) + BUDGETS[which], fixed_at: new Date().toISOString(), use };
    save(s);
  }
  return s.budgets[which]!.cap_cents;
}
function setCap(clientId: number, cents: number) {
  show("limit set", one(`update public.messaging_settings set ai_monthly_cap_cents = ${cents} where client_id = ${clientId} returning client_id, ai_monthly_cap_cents`));
}
// One paid step: the budget's limit for it, then zero headroom again whatever happened, with the month's use (calls, cost) before and after
async function paid(s: State, which: Budget, label: string, step: () => Promise<void>) {
  const clientId = s.clientId!;
  expectNoHeadroom(clientId);
  const cap = capFor(s, which);
  const before = usageOf(clientId);
  const started = new Date().toISOString();
  setCap(clientId, cap);
  try {
    await step();
  } finally {
    setLimit(clientId, 0);
    expectNoHeadroom(clientId);
    const after = usageOf(clientId);
    const record = { label, budget: which, cap_cents: cap, started, ended: new Date().toISOString(), before, after,
      calls: after.calls - before.calls, cost_microcents: after.cost_microcents - before.cost_microcents };
    s.paid = [...(s.paid ?? []), record];
    save(s);
    show("paid step", record);
  }
}
// part B and C: every worker run is followed by the spend so far, and the step stops at the first job of the client that failed since it
// began (never pressed again: wl2-run-brief.md, Money)
function watch(clientId: number, since: string) {
  return () => {
    const failed = query<{ id: number; kind: string; last_error_code: string | null }>(`select id, kind, last_error_code from public.grant_jobs
      where client_id = ${clientId} and status = 'failed' and updated_at >= '${since}' order by id`);
    const u = usageOf(clientId);
    const waiting = one<{ n: number }>(`select count(*)::int as n from public.grant_jobs where client_id = ${clientId} and status in ('queued', 'running')`).n;
    show("worker run", { calls: u.calls, cost_microcents: u.cost_microcents, waiting, at: new Date().toISOString() });
    if (failed.length > 0) throw new Error(`Stopped: a job of the client failed: ${JSON.stringify(failed)}`);
  };
}

test.describe.serial("WL2 part B, the brief", () => {
  test.skip(PART !== "B", "WL2_PART is not B");

  test("B7 (step 7): the research, read by the model", async ({ page, request }) => {
    test.setTimeout(150 * 60_000);
    const s = load();
    if (s.times["B7 done"]) return;
    const clientId = s.clientId!;
    await loginWithMfa(page, s.owner!);
    const research = ["fetch_official_document", "extract_section", "infer_profile", "sync_awards"];
    await paid(s, "brief", "B7 research", async () => {
      const since = new Date().toISOString();
      if (!s.times["B7 started"]) {
        // the held award sync is due again; the research starts again as the app says once the limit is raised
        show("award sync released", query(`update public.grant_jobs set run_after = now() where id = any(array[${(s.heldAwardJobs ?? []).join(",") || "0"}]::bigint[])
          and status = 'queued' returning id`));
        await open(page, `/clients/${clientId}/grants/${s.grantId}/research`);
        await page.getByRole("button", { name: "Research this funder" }).click();
        const dialog = page.getByRole("dialog", { name: "Research this funder?" });
        s.evidence.b7_dialog = await dialog.innerText();
        await dialog.getByRole("button", { name: "Start research" }).click();
        await expect(page.getByRole("status").filter({ hasText: "Research started" })).toBeVisible({ timeout: 60_000 });
        stamp(s, "B7 started"); // never pressed again on a rerun: the rerun only lets the worker go on
      }
      const runs = await drain(request, (j) => freePlatformJob(j) || (j.client_id === clientId && research.includes(j.kind)), "the research",
        { waitFor: clientId, after: watch(clientId, since) });
      show("worker runs (research)", runs);
    });
    s.evidence.b7_runs = query(`select step, outcome, error_code, model, count(*)::int as n, sum(input_tokens)::int as input_tokens, sum(output_tokens)::int as output_tokens,
      sum(cost_microcents)::bigint as microcents from public.grant_research_runs where client_id = ${clientId} group by 1, 2, 3, 4 order by 1, 2, 3`);
    s.evidence.b7_profile = query(`select id, status, data_origin, created_at from public.grant_funder_profiles where opportunity_id = ${s.grantId} order by id`);
    show("research runs", s.evidence.b7_runs);
    show("profiles", s.evidence.b7_profile);
    stamp(s, "B7 done");
  });
});
