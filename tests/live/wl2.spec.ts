import { execFileSync } from "node:child_process";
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
// wl2-run-brief.md, Money, as the controller amended it (ledger 48b841df): the brief's limit is 5,000 cents in total, the 37.8 cents spent
// before Phase 3's fix included (Renan raised it from use + 4,500); the writer's is the month's use at its first paid step, in whole cents
// rounded down, plus 1,200, fixed then. Neither is ever set higher; between paid steps the limit is back at zero headroom
const BUDGETS = { brief: { total: 5_000 }, writer: { more: 1_200 } } as const;
type Budget = keyof typeof BUDGETS;
function capFor(s: State, which: Budget): number {
  s.budgets ??= {};
  if (which === "brief" && s.budgets.brief?.cap_cents !== BUDGETS.brief.total) {
    s.budgets.brief = { cap_cents: BUDGETS.brief.total, fixed_at: new Date().toISOString(), use: usageOf(s.clientId!) };
    save(s);
  }
  if (which === "writer" && !s.budgets.writer) {
    const use = usageOf(s.clientId!);
    s.budgets.writer = { cap_cents: Math.floor(use.cost_microcents / 1_000_000) + BUDGETS.writer.more, fixed_at: new Date().toISOString(), use };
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
      // one press, and one more after Phase 3's output-limit fix (e0d22a3f, af078088): section 674's cut-off answer was never cached, so the
      // second press calls it fresh and reuses the answers kept; never a third
      const press = !s.times["B7 started"] ? "B7 started" : !s.times["B7 restarted after the fix"] ? "B7 restarted after the fix" : null;
      if (press) {
        // the held award sync is due again; the research starts again as the app says once the limit is raised
        show("award sync released", query(`update public.grant_jobs set run_after = now() where id = any(array[${(s.heldAwardJobs ?? []).join(",") || "0"}]::bigint[])
          and status = 'queued' returning id`));
        await open(page, `/clients/${clientId}/grants/${s.grantId}/research`);
        await page.getByRole("button", { name: "Research this funder" }).click();
        const dialog = page.getByRole("dialog", { name: "Research this funder?" });
        s.evidence[`b7_dialog ${press}`] = await dialog.innerText();
        await dialog.getByRole("button", { name: "Start research" }).click();
        await expect(page.getByRole("status").filter({ hasText: "Research started" })).toBeVisible({ timeout: 60_000 });
        stamp(s, press); // never pressed again on a rerun: the rerun only lets the worker go on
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

  // The test owner's reading of the research (ruling WL2-d) is of one version: every statement read against its quote, and where a statement
  // says more than its quote, against the stored text around it. WL2_READ names the version read (its profile id), and B8 stops on any other,
  // so a rebuilt research is read again first. In version 216 (344 statements) these three said the documents leave out what the notice states,
  // and every other statement stood (wl2-prep-report.md, Part B, step 8); each is known by its words, since a rebuilt research has new ids.
  const REMOVE: { words: RegExp; why: string }[] = [
    { words: /do not state what the letter must contain/, why: "The notice says what the letter must contain (Section 4.B.10): an acknowledgment that the applicant plans to conduct assessment activities and plans to apply for FY27 Brownfields Grant funds." },
    { words: /^The full threshold eligibility criteria are referenced by section but not set out/, why: "The notice sets out all four threshold criteria in Section 2.B (applicant eligibility, community involvement, expenditure of existing grant funds, contractors and named subrecipients), and the statements above cover each one." },
    { words: /neither the clauses nor the contact details appear/, why: "The notice lists the Regional Contacts with names, email addresses and phone numbers in Section 1.E; only the NOFO Clauses are outside the documents read." },
  ];

  test("B8 (step 8): the research review, each statement read against its quote, then its approval", async ({ page, request }) => {
    test.setTimeout(30 * 60_000);
    const s = load();
    if (s.times["B8 done"]) return;
    const clientId = s.clientId!;
    const profile = one<{ id: number }>(`select id from public.grant_funder_profiles where opportunity_id = ${s.grantId} and status = 'ready' order by version desc limit 1`).id;
    expect(profile, "WL2_READ: the research version the test owner read").toBe(Number(process.env.WL2_READ));
    await loginWithMfa(page, s.owner!);
    const research = `/clients/${clientId}/grants/${s.grantId}/research`;
    await open(page, research);
    const main = page.getByRole("main");
    const statements = query<{ id: number; text: string }>(`select id, text from public.grant_profile_items where profile_id = ${profile} order by position`);
    for (const { id, text } of statements) {
      const why = REMOVE.find((r) => r.words.test(text))?.why;
      if (why === undefined) continue;
      const item = main.getByRole("listitem", { name: text.slice(0, 120), exact: true });
      if ((await item.count()) === 0) continue; // removed on an earlier run
      await item.locator("summary", { hasText: "Remove" }).click();
      const form = item.getByRole("form", { name: `Remove: ${text.slice(0, 80)}` });
      await form.getByRole("textbox", { name: "Why it is wrong (required)" }).fill(why);
      await form.getByRole("button", { name: "Remove the statement" }).click();
      await expect(item).toHaveCount(0, { timeout: 60_000 });
      stamp(s, `B8 removed ${id}`);
    }
    const review = page.getByRole("region", { name: "Review and approval" });
    await review.getByRole("checkbox", { name: /^Each source listed is the funder's own official document/ }).check();
    await review.getByRole("button", { name: "Save review" }).click();
    await expect(review.getByRole("status")).toHaveText("Review saved.", { timeout: 60_000 });
    stamp(s, "B8 review saved");
    await page.getByRole("button", { name: "Approve research" }).click();
    await expect(page.getByRole("region", { name: "Research status" })).toContainText("Research reviewed on", { timeout: 60_000 });
    stamp(s, "B8 research approved");
    // approval drafts the rules and queues the application's re-check: free work, run now
    show("worker runs (re-check)", await drain(request, freePlatformJob, "the re-check after the research approval"));
    s.evidence.b8_review = one(`select id, removed_item_ids, removed_notes, licence_checked, reviewed_at, approved_at from public.grant_profile_reviews where profile_id = ${profile}`);
    s.evidence.b8_drafted = query(`select id, kind, review_state, requirement_text from public.grant_requirements where opportunity_id = ${s.grantId} order by id`);
    show("research review", s.evidence.b8_review);
    show("drafted rules", s.evidence.b8_drafted);
    stamp(s, "B8 done");
  });

  // The test owner's reading of the drafted rules against their sentences (ruling WL2-d), under Phase 3's FR-7: Section 2.A's list of eligible
  // entities, the definition of a local government inside it, is one `other` rule judged by hand, so no entry of it is a rule of its own and
  // every rule drafted is approved. Each rule is known by its words (a rebuilt research has new ids). `judge` is what its judgement rests on
  // (step 10); null for a rule the engine compares with the customer's facts. A rule this reading does not know stops the run: it is read first.
  const MEETS_2A = "Met: the customer is a 501(c)(3) nonprofit organization (its confirmed type of organization), an eligible entity under Section 2.A, and its application answers each Section 2.B threshold item.";
  const NOT_C4 = "Met: the customer is a 501(c)(3) nonprofit organization, not a 501(c)(4) organization (its confirmed type of organization).";
  const LIST = {
    words: /Land Clearance Authority[\s\S]*Nonprofit organization described in section 501\(c\)\(3\)[\s\S]*Qualified community development entity/,
    judge: "Met: the customer is a 501(c)(3) nonprofit organization (its confirmed type of organization), which Section 2.A lists as an eligible entity.",
  };
  const READING: { words: RegExp; judge: string | null }[] = [
    LIST,
    { words: /^Eligible entities include government organizations, Federally recognized Tribes, and 501\(c\)\(3\) nonprofit organizations/, judge: null },
    { words: /^Note, individuals, for-profit organizations, and nonprofit organizations that are not tax-exempt/, judge: null },
    { words: /^Applications must meet all threshold eligibility criteria in Section 2\.B/, judge: MEETS_2A },
    { words: /^Applications must meet all requirements in this section/, judge: MEETS_2A },
    { words: /^Applications must meet the following threshold eligibility criteria/, judge: MEETS_2A },
    { words: /^Only those applications that pass all the threshold eligibility criteria/, judge: MEETS_2A },
    { words: /^Applications must meet the eligibility requirements described in Section 2/, judge: MEETS_2A },
    { words: /^Note, if a 501\(c\)\(4\) organization lobbies the Federal government/, judge: NOT_C4 },
    { words: /^Note, organizations with 501\(c\)\(4\) tax-exempt status that do not lobby/, judge: NOT_C4 },
    { words: /^Entities with an open award \(or pending an award for\)/, judge: "Met: the customer has no open or pending Community-wide Assessment Grant for States and Tribes; it has had no EPA Brownfields grant." },
    { words: /^Applications from entities that are excluded from participation/, judge: "Met: the customer is not excluded from participation in Federal Assistance programs (checked by hand by the test owner)." },
    { words: /^All members of the Intertribal consortium must authorize/, judge: "Met: the customer is not an Intertribal consortium, so this does not apply to it." },
    { words: /^Current EPA Brownfields Assessment Grant recipients/, judge: "Met: the customer has no open EPA Brownfields Assessment or Multipurpose Grant, so the drawdown test does not apply to it." },
    { words: /^The UEI listed on the application must be registered/, judge: "Met: the customer's UEI is registered to its own SAM.gov account (checked by hand by the test owner)." },
  ];
  type Drafted = { id: number; kind: string; review_state: string; requirement_text: string };
  const drafted = (grantId: number) => query<Drafted>(`select id, kind, review_state, requirement_text from public.grant_requirements
    where opportunity_id = ${grantId} and origin = 'document_extract' order by id`);
  const readingOf = (r: Drafted) => {
    const known = READING.filter((x) => x.words.test(r.requirement_text));
    if (known.length !== 1) throw new Error(`Stopped: rule ${r.id} (${r.kind}) is not one the test owner read: ${r.requirement_text}`);
    return known[0]!;
  };
  const ruleState = (id: number) => one<{ review_state: string }>(`select review_state from public.grant_requirements where id = ${id}`).review_state;

  test("B9 (step 9): the requirement review, each drafted rule read against its sentence", async ({ page, request }) => {
    test.setTimeout(30 * 60_000);
    const s = load();
    if (s.times["B9 done"]) return;
    await loginWithMfa(page, s.owner!);
    const path = `/clients/${s.clientId}/grants/${s.grantId}/requirements`;
    await open(page, path);
    const main = page.getByRole("main");
    if (!s.times["B9 review saved"]) {
      // both official sources read in full; the record's one eligibility sentence points to the notice and sets no rule itself
      for (const radio of await main.getByRole("region", { name: "Sources to read" }).getByRole("radio", { name: "Read in full" }).all()) await radio.check();
      const sentences = main.getByRole("group", { name: /^Sentence \d+:/ });
      await expect(sentences).toHaveCount(1);
      await expect(sentences.first()).toContainText("See Section 2 of the full announcement for eligibility.");
      await sentences.first().getByRole("radio", { name: "No requirement" }).check();
      await main.getByRole("button", { name: "Save the review" }).click();
      await expect(main.getByRole("status").filter({ hasText: "Saved." })).toBeVisible({ timeout: 60_000 });
      await expect(main.getByRole("region", { name: "This version's review" })).toContainText("Complete: every source read and every sentence resolved.");
      stamp(s, "B9 review saved");
    }
    const decisions = main.getByRole("region", { name: "Your decisions" });
    const rules = drafted(s.grantId!);
    // every rule read before any is decided; the list is one rule judged by hand, and only a statement of its own has applicant codes
    expect(rules.filter((r) => readingOf(r) === LIST).map((r) => r.kind)).toEqual(["other"]);
    for (const { id, requirement_text: text, review_state } of rules) {
      if (review_state !== "pending") continue;
      await decisions.getByRole("listitem").filter({ hasText: text.slice(0, 70) }).getByRole("button", { name: "Approve", exact: true }).click();
      await expect.poll(() => ruleState(id), { timeout: 60_000 }).toBe("approved");
      await open(page, path); // the refreshed list, for the next rule
    }
    stamp(s, "B9 rules decided");
    await drain(request, freePlatformJob, "the re-checks before the review's approval");
    await open(page, path);
    await main.getByRole("region", { name: "Your decisions" }).getByRole("button", { name: "Approve the review" }).click();
    await expect(main.getByRole("region", { name: "This version's review" })).toContainText("Approved", { timeout: 60_000 });
    stamp(s, "B9 review approved");
    show("worker runs (re-check)", await drain(request, freePlatformJob, "the re-check after the review's approval"));
    s.evidence.b9_rules = query(`select id, origin, kind, review_state, review_note from public.grant_requirements where opportunity_id = ${s.grantId} order by id`);
    s.evidence.b9_review = one(`select id, sources_read, missing_sources, no_requirement, eligibility_text_resolved, outcome, approved_at from public.grant_requirement_reviews
      where opportunity_id = ${s.grantId}`);
    show("rules", s.evidence.b9_rules);
    show("requirement review", s.evidence.b9_review);
    stamp(s, "B9 done");
  });

  // Step 10: each approved rule with no comparator of its own (`other`) is judged by hand on the application page and confirmed, as a fact
  // the test owner checked for this local test application; then the check runs again until it reads Eligible.
  const CONFIRM = "Checked by the test owner against the customer's confirmed facts and the notice, for a local test application.";

  test("B10 (step 10): the rules judged by hand, then the check again until it reads Eligible", async ({ page, request }) => {
    test.setTimeout(30 * 60_000);
    const s = load();
    if (s.times["B10 done"]) return;
    await loginWithMfa(page, s.owner!);
    const path = `/clients/${s.clientId}/grants/applications/${s.appId}`;
    const judgement = (id: number) => query<{ state: string }>(`select f.state from public.grant_facts f where f.workspace_id = ${s.workspaceId}
      and f.requirement_id = ${id} and f.state in ('unconfirmed', 'confirmed') order by f.id desc limit 1`)[0]?.state ?? null;
    for (const rule of drafted(s.grantId!)) {
      const { id, requirement_text: text } = rule;
      if (rule.kind !== "other" || rule.review_state !== "approved" || judgement(id) === "confirmed") continue;
      const note = readingOf(rule).judge;
      if (note === null) throw new Error(`Stopped: rule ${id} is judged by hand, and the test owner's reading has no judgement for it: ${text}`);
      await open(page, path);
      const item = page.getByRole("region", { name: "Judged by hand" }).getByRole("listitem").filter({ hasText: text.slice(0, 70) }).first();
      if (judgement(id) === null) {
        await item.getByLabel("Does the customer meet it? (required)").selectOption({ label: "Yes, it is met" });
        await item.getByLabel("What it rests on (required)").fill(note);
        await item.getByRole("button", { name: "Record judgement" }).click();
        await expect(item.getByRole("status")).toHaveText("Recorded. An owner or admin confirms it, and then the check runs again.", { timeout: 60_000 });
      }
      await item.getByLabel("Your note (required)").fill(CONFIRM);
      await item.getByRole("button", { name: "Confirm judgement" }).click();
      await expect(item.getByRole("status")).toHaveText("Confirmed. The check runs again shortly.", { timeout: 60_000 });
      stamp(s, `B10 judged ${id}`);
    }
    show("worker runs (re-checks)", await drain(request, freePlatformJob, "the re-checks after the judgements"));
    const latest = () => one<{ decision: string; reasons: string[]; trigger: string }>(`select k.decision, k.reasons, k.trigger from public.grant_applications a
      join public.grant_eligibility_checks k on k.id = a.latest_check_id where a.id = ${s.appId}`);
    s.evidence.b10_check = latest();
    s.evidence.b10_findings = query(`select f.kind, f.outcome, f.severity, f.cause, left(f.requirement_text, 90) as rule, f.missing from public.grant_applications a
      join public.grant_eligibility_findings f on f.check_id = a.latest_check_id where a.id = ${s.appId} and f.outcome <> 'met' order by f.id`);
    save(s);
    show("check", s.evidence.b10_check);
    show("findings not met", s.evidence.b10_findings);
    if (latest().decision !== "eligible") {
      // the procedure's "Check eligibility again", once, as the page offers it
      await open(page, path);
      await page.getByRole("button", { name: "Check eligibility again" }).click();
      await drain(request, freePlatformJob, "the check again");
      s.evidence.b10_check_again = latest();
      save(s);
      show("check again", s.evidence.b10_check_again);
    }
    expect(latest().decision, "the application reads Eligible").toBe("eligible");
    stamp(s, "B10 done");
  });

  const briefOf = (appId: number) => query<Record<string, unknown> & { id: number; status: string }>(`select id, version, status, test_data, fail_code, stale_reason,
    recommendation_proposed, recommendation_cap, dropped, built_at from public.grant_strategy_briefs where application_id = ${appId} order by id desc limit 1`)[0] ?? null;

  test("B12 (steps 11 and 12): strategy research, then the brief built by the model", async ({ page, request }) => {
    test.setTimeout(60 * 60_000);
    const s = load();
    if (s.times["B12 done"]) return;
    const clientId = s.clientId!;
    await loginWithMfa(page, s.owner!);
    const strategy = `/clients/${clientId}/grants/applications/${s.appId}/strategy`;
    await drain(request, freePlatformJob, "the re-checks before the brief"); // GR058 refuses the build while a re-check waits
    if (!s.times["B11 strategy started"]) {
      await open(page, strategy);
      const start = page.getByRole("button", { name: "Start strategy research" });
      if (await start.isVisible()) {
        await start.click();
        await page.getByRole("dialog", { name: "Start strategy research?" }).getByRole("button", { name: "Start" }).click();
      }
      stamp(s, "B11 strategy started");
      await drain(request, freePlatformJob, "the re-checks after strategy research started");
    }
    await paid(s, "brief", "B12 brief", async () => {
      const since = new Date().toISOString();
      if (!s.times["B12 build pressed"]) {
        await open(page, strategy);
        await page.getByRole("button", { name: "Build the strategy brief" }).click();
        const dialog = page.getByRole("dialog", { name: "Build the strategy brief?" });
        s.evidence.b12_dialog = await dialog.innerText();
        await dialog.getByRole("button", { name: "Build the brief" }).click();
        await expect(dialog).toBeHidden({ timeout: 60_000 }); // a refusal stays in the dialog with its words, and the test stops here
        stamp(s, "B12 build pressed"); // never pressed again on a rerun
      }
      show("worker runs (brief)", await drain(request, (j) => freePlatformJob(j) || (j.client_id === clientId && j.kind === "build_brief"), "the brief",
        { waitFor: clientId, after: watch(clientId, since) }));
    });
    const brief = briefOf(s.appId!);
    s.evidence.b12_brief = brief;
    s.evidence.b12_runs = query(`select workflow, step, outcome, error_code, model, input_tokens, output_tokens, cost_microcents, created_at from public.grant_research_runs
      where client_id = ${clientId} and brief_id = ${brief?.id ?? 0} order by id`);
    save(s);
    show("brief", brief);
    show("brief runs", s.evidence.b12_runs);
    expect(brief?.status, "the brief is built").toBe("ready");
    stamp(s, "B12 done");
  });

  // Steps 13 to 15 as the test owner of this local test application (ruling WL2-d): the client's two confirmations and each missing item
  // accepted with a note (a fact added now would change the brief's inputs and send it back to be built and paid for again), the grant
  // professional's review waived point by point, then submitted and approved as Proceed, or stopped with the page's words if it is not offered.
  const WHO = "The test owner";
  const ROLE = "Test owner of this local test application";
  test("B13 to B15 (steps 13 to 15): confirmations, missing items, the waiver, submission and approval as Proceed", async ({ page, request }) => {
    test.setTimeout(30 * 60_000);
    const s = load();
    if (s.times["B15 done"]) return;
    await loginWithMfa(page, s.owner!);
    const strategy = `/clients/${s.clientId}/grants/applications/${s.appId}/strategy`;
    const record = async (form: ReturnType<Page["getByRole"]>, note: string) => {
      await form.getByLabel("Who confirmed it").fill(WHO);
      await form.getByLabel("Their role").fill(ROLE);
      await form.getByLabel("How it was confirmed (required)").fill(note);
      await form.getByRole("button", { name: "Record it" }).click();
    };
    const review = page.getByRole("region", { name: "Client confirmations and review" });
    if (!s.times["B13 confirmations"]) {
      await open(page, strategy);
      for (const [name, done] of [["Client confirmation of the objectives", "Objectives confirmed by"], ["Client confirmation of the budget", "Budget confirmed by"]] as const) {
        if ((await review.textContent())?.includes(done)) continue;
        const form = page.getByRole("form", { name });
        if (!(await form.isVisible())) await page.locator("summary", { hasText: name }).click();
        await record(form, "Confirmed by the test owner, by hand, for a test application.");
        await expect(review).toContainText(`${done} ${WHO}`, { timeout: 60_000 });
      }
      stamp(s, "B13 confirmations");
    }
    // each missing item, accepted with a note
    for (let i = 0; i < 60; i++) {
      await open(page, strategy);
      const open_ = page.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ has: page.locator("summary") });
      if ((await open_.count()) === 0) break;
      const item = open_.first();
      const words = (await item.innerText()).split("\n")[0]!.trim();
      const accepted = () => one<{ n: number }>(`select count(*)::int as n from public.grant_step_signoffs where application_id = ${s.appId} and step_key like 'evidence:%'`).n;
      const before = accepted();
      await item.locator("summary").first().click();
      await record(item.getByRole("form").first(), "Accepted by the test owner, by hand, for a test application: the writer goes on without this item.");
      await expect.poll(accepted, { timeout: 60_000 }).toBe(before + 1);
      s.evidence[`b13_accepted ${i}`] = words;
      stamp(s, `B13 accepted ${i}`);
    }
    if (!s.times["B13 waiver"]) {
      await open(page, strategy);
      await page.locator("summary", { hasText: "Grant professional's review" }).click();
      const form = page.getByRole("form", { name: "Grant professional's review" });
      await form.getByRole("radio", { name: /Waive/ }).check();
      for (const box of await form.getByRole("checkbox").all()) await box.check();
      await record(form, "Waived point by point by the test owner: this is a local test brief, and no grant professional reviews it.");
      await expect(page.getByRole("main")).toContainText("Not reviewed by a grant professional", { timeout: 60_000 });
      stamp(s, "B13 waiver");
    }
    await drain(request, freePlatformJob, "the re-checks the confirmations queued");
    if (!s.times["B14 submitted"]) {
      await open(page, strategy);
      await page.getByRole("button", { name: "Submit for approval" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Submitted for approval" })).toBeVisible({ timeout: 60_000 });
      stamp(s, "B14 submitted");
    }
    await drain(request, freePlatformJob, "the re-checks the submission queued");
    await open(page, strategy);
    const approve = page.getByRole("form", { name: "Approve the brief" });
    s.evidence.b15_form = await approve.innerText();
    save(s);
    if ((await approve.getByRole("radio", { name: "Proceed" }).count()) === 0) throw new Error(`Proceed is not offered: ${s.evidence.b15_form}`);
    await approve.getByRole("radio", { name: "Proceed" }).check();
    await approve.getByLabel("Note").fill("Approved for writing by the test owner of this local test application. The research, the requirement review and the customer's facts were checked by hand.");
    await approve.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByRole("region", { name: "Status and approval" })).toContainText("Proceed", { timeout: 60_000 });
    stamp(s, "B15 approved");
    await drain(request, freePlatformJob, "the re-checks the approval queued");
    s.evidence.b15_brief = one(`select id, status, recommendation, recommendation_note, recommendation_cap, professional_review, approved_at, test_data from public.grant_strategy_briefs where id = ${briefOf(s.appId!)!.id}`);
    s.evidence.b15_app = one(`select stage, eligibility_decision from public.grant_applications where id = ${s.appId}`);
    show("approved brief", s.evidence.b15_brief);
    show("application", s.evidence.b15_app);
    stamp(s, "B15 done");
  });

  test("B16 (step 16): getWriterPacket returns a packet, not a block", async () => {
    const s = load();
    // the app's own function under the owner's session (it reads through row-level security), run by tsx with the server-only preload as the
    // repository's scripts run; the sign-in travels in the child's environment only, never printed
    const code = `(async () => {
      const { createClient } = require("@supabase/supabase-js");
      const { Secret, TOTP } = require("otpauth");
      const { getWriterPacket } = require("./src/lib/grants/handoff/packet.ts");
      const o = JSON.parse(process.env.WL2_OWNER);
      const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
      const signIn = await db.auth.signInWithPassword({ email: o.email, password: o.password });
      if (signIn.error) throw signIn.error;
      const factors = await db.auth.mfa.listFactors();
      const mfa = await db.auth.mfa.challengeAndVerify({ factorId: factors.data.totp[0].id, code: new TOTP({ secret: Secret.fromBase32(o.totpSecret) }).generate() });
      if (mfa.error) throw mfa.error;
      const p = await getWriterPacket(db, Number(process.env.WL2_APP));
      console.log(JSON.stringify("blocked" in p ? { blocked: p.blocked, step: p.step } : {
        packet: true, application: p.application, decision: p.eligibility.decision, aiRule: p.aiUse.rule, scope: p.aiUse.scope,
        rubric: p.rubric.published ? p.rubric.criteria.length : "not published", versions: p.versions,
      }));
    })().catch((e) => { console.error(e && e.code ? e.code : String(e)); process.exit(1); });`;
    const out = execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "--require", "./scripts/server-only-preload.cjs", "-e", code],
      { encoding: "utf8", env: { ...process.env, WL2_OWNER: JSON.stringify(s.owner), WL2_APP: String(s.appId) } });
    const result = JSON.parse(out.trim().split("\n").at(-1)!) as { packet?: true; blocked?: unknown };
    s.evidence.b16_packet = result;
    save(s);
    show("writer packet", result);
    expect(result.packet, `a packet, not a block: ${JSON.stringify(result.blocked ?? null)}`).toBe(true);
    stamp(s, "B16 done");
  });
});

// ================================================================ part C, the writer (ruling WL2-f: the funder's documents state no AI rule, so the
// app keeps the model to the plan notes and the review; each section is written by hand as staff, and a staff budget is confirmed by hand)

test.describe.serial("WL2 part C, the writer", () => {
  test.skip(PART !== "C", "WL2_PART is not C");

  test("C1: Start writing (the live take), free", async ({ page }) => {
    const s = load();
    if (!s.times["C1 started"]) {
      await loginWithMfa(page, s.owner!);
      await open(page, `/clients/${s.clientId}/grants/applications/${s.appId}/writing`);
      await page.getByRole("button", { name: "Start writing" }).click();
      await expect(page).toHaveURL(new RegExp(`/applications/${s.appId}/writing/plan$`), { timeout: 120_000 });
      stamp(s, "C1 started");
    }
    const proposal = one<{ id: number; data_origin: string; plan_unplaced: unknown; plan_hand_checks: unknown }>(`select id, data_origin, plan_unplaced, plan_hand_checks
      from public.grant_proposals where application_id = ${s.appId}`);
    s.evidence.c1_proposal = proposal;
    s.evidence.c1_sections = query(`select id, position, title, required, limit_kind, limit_value, word_budget, jsonb_array_length(to_jsonb(criterion_ref_keys)) as criteria
      from public.grant_proposal_sections where proposal_id = ${proposal.id} order by position`);
    s.evidence.c1_stage = one(`select stage from public.grant_applications where id = ${s.appId}`);
    save(s);
    show("proposal", proposal);
    show("plan sections", s.evidence.c1_sections);
    show("stage", s.evidence.c1_stage);
  });

  const writing = (s: State) => `/clients/${s.clientId}/grants/applications/${s.appId}/writing`;
  const writerJobs = (s: State, kind: string) => query(`select id, status, last_error_code, started_at, finished_at,
    extract(epoch from finished_at - started_at)::numeric(8,1) as seconds from public.grant_jobs where client_id = ${s.clientId} and kind = '${kind}' order by id`);
  const writerRuns = (s: State, workflow: string) => query(`select id, workflow, section_id, criterion_ref_key, outcome, error_code, model, input_tokens, output_tokens,
    cost_microcents, created_at from public.grant_writing_runs where application_id = ${s.appId} and workflow = '${workflow}' order by id`);

  test("C2: plan notes for every section (paid, inside the writer's $12)", async ({ page, request }) => {
    test.setTimeout(90 * 60_000);
    const s = load();
    if (s.times["C2 done"]) return;
    const clientId = s.clientId!;
    await loginWithMfa(page, s.owner!);
    await paid(s, "writer", "C2 plan notes", async () => {
      const since = new Date().toISOString();
      if (!s.times["C2 pressed"]) {
        await open(page, `${writing(s)}/plan`);
        await page.getByRole("button", { name: "Write plan notes" }).click();
        const ask = page.getByRole("dialog", { name: /^Write plan notes for \d+ sections\?$/ });
        s.evidence.c2_dialog = await ask.innerText();
        await ask.getByRole("button", { name: "Yes, write the notes" }).click();
        await expect(ask).toHaveCount(0, { timeout: 60_000 });
        stamp(s, "C2 pressed"); // never pressed again on a rerun
      }
      show("worker runs (plan notes)", await drain(request, (j) => freePlatformJob(j) || (j.client_id === clientId && j.kind === "write_outline"), "the plan notes",
        { waitFor: clientId, after: watch(clientId, since) }));
    });
    s.evidence.c2_jobs = writerJobs(s, "write_outline");
    s.evidence.c2_runs = writerRuns(s, "plan");
    s.evidence.c2_sections = query(`select s.id, s.position, s.plan_notes is not null as has_notes, s.notes_error from public.grant_proposal_sections s
      join public.grant_proposals p on p.id = s.proposal_id where p.application_id = ${s.appId} order by s.position`);
    save(s);
    show("plan-note runs", s.evidence.c2_runs);
    show("sections", s.evidence.c2_sections);
    stamp(s, "C2 done");
  });

  test("C3: the plan confirmed (free)", async ({ page }) => {
    const s = load();
    if (s.times["C3 done"]) return;
    await loginWithMfa(page, s.owner!);
    await open(page, `${writing(s)}/plan`);
    await page.getByRole("button", { name: "Confirm plan" }).click();
    await expect(page).toHaveURL(new RegExp(`/applications/${s.appId}/writing$`), { timeout: 120_000 });
    s.evidence.c3_plan = one(`select plan_confirmed_at, plan_hash from public.grant_proposals where application_id = ${s.appId}`);
    save(s);
    stamp(s, "C3 done");
  });

  // C4: each section written by hand as staff (ruling WL2-f): what the confirmed facts and the brief support, no promise and no odds. A
  // framing sentence names only the customer; the fact and plan sentences each cite the confirmed fact they restate.
  const TEXT = [
    { kind: "framing", text: `This section answers this criterion for ${COMPANY}.`, source: null },
    { kind: "fact", text: "The organization works with residents and local businesses to clean up and reuse vacant industrial land along the Millbrook River corridor.", source: /^Add Fact: What the organization does/ },
    { kind: "plan", text: "The organization plans to use the funds for environmental site assessments and cleanup planning for vacant former industrial sites along the river corridor, with community meetings on their reuse.", source: /^Add Fact: Intended use of the funds/ },
  ] as const;
  const sentence = (page: Page, n: number) => page.getByRole("group", { name: `Sentence ${n}`, exact: true });

  test("C4: a short hand-written text for each section, typed as staff (free)", async ({ page }) => {
    test.setTimeout(60 * 60_000);
    const s = load();
    if (s.times["C4 done"]) return;
    await loginWithMfa(page, s.owner!);
    const sections = query<{ id: number; title: string; current_version_id: number | null }>(`select s.id, s.title, s.current_version_id from public.grant_proposal_sections s
      join public.grant_proposals p on p.id = s.proposal_id where p.application_id = ${s.appId} order by s.position`);
    for (const sec of sections) {
      if (sec.current_version_id !== null) continue; // written on an earlier run
      await open(page, `${writing(s)}/sections/${sec.id}`);
      for (const [i, t] of TEXT.entries()) {
        await page.getByRole("button", { name: i === 0 ? "Add a sentence" : "Add a sentence to paragraph 1", exact: true }).click();
        await sentence(page, i + 1).getByLabel("Kind").selectOption(t.kind);
        await sentence(page, i + 1).getByRole("textbox").fill(t.text);
        if (t.source) {
          await sentence(page, i + 1).getByRole("button", { name: "Add a source" }).click();
          const picker = page.getByRole("dialog", { name: `Add a source to sentence ${i + 1}` });
          await picker.getByRole("button", { name: t.source }).first().click();
          await picker.getByRole("button", { name: "Done" }).click();
        }
      }
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect.poll(() => one<{ v: number | null }>(`select current_version_id as v from public.grant_proposal_sections where id = ${sec.id}`).v, { timeout: 60_000 }).not.toBeNull();
      stamp(s, `C4 wrote ${sec.id}`);
    }
    s.evidence.c4_versions = query(`select s.id, s.position, v.action, v.author_kind, v.word_count, v.ai_derived from public.grant_proposal_sections s
      join public.grant_proposals p on p.id = s.proposal_id left join public.grant_section_versions v on v.id = s.current_version_id
      where p.application_id = ${s.appId} order by s.position`);
    save(s);
    show("section versions", s.evidence.c4_versions);
    stamp(s, "C4 done");
  });

  // C5: a staff budget by hand, at the request ($500,000, the customer's confirmed amount), with the tasks its intended use names; the
  // amounts are the test owner's staff entries for a test application
  const LINES = [
    { category: "contractual", description: "Phase I and Phase II environmental site assessments by a procured qualified environmental professional", quantity: "1", unit: "contract", cost: "340000" },
    { category: "contractual", description: "Site-specific cleanup planning by the procured qualified environmental professional", quantity: "1", unit: "contract", cost: "90000" },
    { category: "contractual", description: "Inventory and prioritization of vacant former industrial sites along the corridor", quantity: "1", unit: "contract", cost: "40000" },
    { category: "other_direct", description: "Community meetings on the reuse of assessed sites", quantity: "12", unit: "meetings", cost: "2500" },
  ];

  test("C5: a staff budget confirmed by hand (free)", async ({ page }) => {
    test.setTimeout(30 * 60_000);
    const s = load();
    if (s.times["C5 done"]) return;
    await loginWithMfa(page, s.owner!);
    await open(page, `${writing(s)}/budget`);
    if (await page.getByRole("button", { name: "Start the budget" }).isVisible()) {
      await page.getByLabel("Budget periods").selectOption("1");
      await page.getByRole("button", { name: "Start the budget" }).click();
      await expect(page.getByRole("main")).toContainText("No budget lines yet.", { timeout: 60_000 });
    }
    for (const l of LINES) {
      if ((await page.getByRole("main").getByText(l.description, { exact: true }).count()) > 0) continue;
      const add = page.getByRole("form", { name: "Add a line" });
      await add.getByLabel("Category").selectOption(l.category);
      await add.getByLabel("What it pays for").fill(l.description);
      await add.getByLabel("Quantity").fill(l.quantity);
      await add.getByLabel("Counted in").fill(l.unit);
      await add.getByLabel("Unit cost, in dollars").fill(l.cost);
      await add.getByLabel("Where the amount comes from").selectOption("staff_entry");
      await add.getByLabel("Justification").fill("Entered by the test owner for a local test application, from the customer's confirmed intended use of the funds.");
      await add.getByRole("button", { name: "Add the line" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Added." })).toBeVisible({ timeout: 60_000 });
      await open(page, `${writing(s)}/budget`);
    }
    await expect(page.getByRole("region", { name: "Totals" })).toContainText("$500,000.00");
    await page.getByRole("button", { name: "Confirm budget" }).first().click();
    const confirm = page.getByRole("dialog", { name: "Confirm the budget?" });
    for (const note of await confirm.getByRole("textbox").all()) await note.fill("Entered by the test owner; the narrative names this task in its plan sentence.");
    await confirm.getByRole("button", { name: "Confirm budget" }).click();
    await expect(page.getByRole("main")).toContainText("Next step: The budget is confirmed.", { timeout: 60_000 });
    s.evidence.c5_budget = query(`select b.id, b.status, b.confirmed_at, b.current from public.grant_budgets b join public.grant_proposals p on p.id = b.proposal_id where p.application_id = ${s.appId}`);
    save(s);
    show("budget", s.evidence.c5_budget);
    stamp(s, "C5 done");
  });

  test("C6: the review on every criterion (paid, inside the writer's $12)", async ({ page, request }) => {
    test.setTimeout(120 * 60_000);
    const s = load();
    if (s.times["C6 done"]) return;
    const clientId = s.clientId!;
    await loginWithMfa(page, s.owner!);
    try {
      await paid(s, "writer", "C6 review", async () => {
        const since = new Date().toISOString();
        if (!s.times["C6 pressed"]) {
          await open(page, `${writing(s)}/review`);
          await page.getByRole("button", { name: "Ask for a review" }).click();
          const ask = page.getByRole("dialog", { name: "Ask for a review?" });
          s.evidence.c6_dialog = await ask.innerText();
          await ask.getByRole("button", { name: /^Yes, review/ }).click();
          await expect(ask).toHaveCount(0, { timeout: 60_000 });
          stamp(s, "C6 pressed"); // never pressed again on a rerun
        }
        // a call the limit refuses costs nothing and ends its job; the step stops there (ruling WL2-g)
        show("worker runs (review)", await drain(request, (j) => freePlatformJob(j) || (j.client_id === clientId && j.kind === "review_proposal"), "the review",
          { waitFor: clientId, after: watch(clientId, since) }));
      });
    } finally {
      s.evidence.c6_jobs = writerJobs(s, "review_proposal");
      s.evidence.c6_runs = writerRuns(s, "review");
      s.evidence.c6_review = query(`select r.id, r.round_no, r.status, r.error, r.points, r.points_possible, r.not_judged_points, r.open_critical_major
        from public.grant_reviews r join public.grant_proposals p on p.id = r.proposal_id where p.application_id = ${s.appId} order by r.id`);
      save(s);
      show("review runs", s.evidence.c6_runs);
      show("review", s.evidence.c6_review);
    }
    stamp(s, "C6 done");
  });
});
