// Grant writer Phase 4 Task 23 (spec §16.1, §16.5; rulings T17-a, T22-a; Task 4 M3) against the local Supabase: "Release to the client"
// through releaseToClient, the sign-offs through recordSignoff, and the TypeScript twin of the professional points read against SQL's.
// Live rows are written as the database owner in beforeAll (a live grant, application and input carrying the nsf-rubric-full packet with
// its test-data marks taken off, entered past the GR120 take) and deleted in afterAll: staff S start it (the proposal copies the live data
// origin, M3), the plan, the text, a confirmed budget and a finished review round are written as the database owner. A fixture application
// of the same packet, at internal review, proves GR102 on the action's path. No model.
// Task 26b (Task 23 M8): the research's currency is Phase 3's own (inputCurrent, no stand-in). The live application carries the Phase 3 rows
// packetIsCurrent reads (an Eligible check, research approved by the agency, an approved Proceed brief), and the stored packet the versions
// those rows give and no guidance sections (a fixture's negative section ids name no knowledge row).
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
// fix round 1 (M2): the compliance pass can be made to read other versions than the package names, as a save between the two reads would
const race = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/grants/writer/data", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/grants/writer/data")>();
  return {
    ...real,
    loadComplianceState: async (...args: Parameters<typeof real.loadComplianceState>) => {
      const read = await real.loadComplianceState(...args);
      return race.on ? { ...read, versionIds: [...read.versionIds, 999_999_999] } : read;
    },
  };
});

import { CODE_MESSAGES } from "@/lib/actions/common";
import { recordSignoff, releaseToClient } from "@/lib/actions/grant-release";
import { approveVersionInside, registerReleasedPackage } from "@/lib/actions/grant-versions";
import { professionalPoints } from "@/lib/grants/writer/approve/points";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { loadComplianceState, loadExportRows, loadPointsState, loadWriterSnapshot, loadWriting } from "@/lib/grants/writer/data";
import { type Manifest, RENDERER_VERSION } from "@/lib/grants/writer/export/manifest";
import { writerGuide } from "@/lib/grants/writer/guide/steps";
import { WRITER_WORDS } from "@/lib/grants/writer/guide/words";
import { buildSkeleton } from "@/lib/grants/writer/plan/skeleton";
import { compliance } from "@/lib/grants/writer/review/compliance";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";

const admin = localAdmin();
const stamp = Date.now();
let fx: Fixture;
let staff: Member;
let owner: Member;
let second: Member; // an admin who did not release (fix round 1, S I-2)
let clientId = 0;
let liveApp = 0;
let fixtureApp = 0;
let proposalId = 0;
let input: WriterInputV1;
const paths: string[] = [];
const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
const sql1 = <T>(text: string) => superuserQuery(text)[0] as T;
const exportsOf = (application: number) => sql1<{ n: number }>(`select count(*)::int as n from public.grant_exports e join public.grant_proposals p
  on p.id = e.proposal_id where p.application_id = ${application}`).n;

// the current state's manifest, as releaseToClient builds it (for the twin check)
const currentRows = async (as: Member) => {
  const { ids, budget, input_id } = sql1<{ ids: number[]; budget: number | null; input_id: number }>(`select (select coalesce(array_agg(s.current_version_id
      order by s.current_version_id), '{}') from public.grant_proposal_sections s where s.proposal_id = p.id and s.current_version_id is not null) as ids,
    (select b.id from public.grant_budgets b where b.proposal_id = p.id and b.current) as budget, p.input_id
    from public.grant_proposals p where p.id = ${proposalId}`);
  const m: Manifest = {
    purpose: "client_package", format: "zip", proposalId, inputId: input_id, versionIds: ids, budgetId: budget, signoffIds: [], dataOrigin: "live",
    createdAt: new Date().toISOString(), rendererVersion: RENDERER_VERSION,
  };
  return (await loadExportRows(as.client as never, m, "America/Chicago"))!;
};

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant release ${stamp}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  staff = await fx.member("staff", [clientId]);
  owner = await fx.owner();
  second = await fx.member("admin");

  const raw = JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8")) as Record<string, unknown> & { opportunity: Record<string, unknown> };
  const fixture = JSON.stringify(raw);
  for (const key of ["recorded", "fixture", "fixtureLabel"]) delete raw[key];
  // fix round 1 (T23-c): the research froze the funder's rule as it is now (none recorded: not_stated), so the release does not refuse GR101
  Object.assign(raw, { origin: "phase3", dataOrigin: "live", opportunity: { ...raw.opportunity, dataOrigin: "live", title: `Live release test ${stamp}` } });
  Object.assign((raw.packet as Record<string, unknown>), {
    aiUse: { rule: "not_stated", ruleId: null, citation: null, scope: "strategy_outline_review_only", disclosureText: null, disclosures: [] },
  });
  superuserExec(`do $$ declare k bigint; w bigint; o bigint; f bigint; begin
    insert into public.companies (client_id, name) values (${clientId}, 'Release test company') returning id into k;
    insert into public.grant_workspaces (client_id, company_id) values (${clientId}, k) returning id into w;
    insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, w, '${staff.id}');
    insert into public.grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
    values ('grants_gov', 'release-live-${stamp}', 'live', ${q(String(raw.opportunity.title))}, 'https://grants.gov/search-results-detail/release-${stamp}', 'posted', 'h-release')
    returning id into o;
    insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, w, o, 'strategy_approval');
    perform set_config('app.grants_seed', 'on', true);
    insert into public.grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
    values ('grants_gov', 'release-fixture-${stamp}', 'fixture', 'TEST DATA: release test', 'https://example.org/test-data/release-${stamp}', 'posted', 'h-fixture')
    returning id into f;
    insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, w, f, 'strategy_approval');
  end $$`);
  // the Phase 3 rows of the live application that packetIsCurrent reads (as grants_p4_live.test.sql writes them), and the packet's versions
  superuserExec(`do $$ declare a public.grant_applications; v_check bigint; v_profile bigint; begin
    select x.* into a from public.grant_applications x join public.grant_opportunities o on o.id = x.opportunity_id where o.source_id = 'release-live-${stamp}';
    insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash, engine_version,
                                                 trigger, checked_at)
    values (a.client_id, a.workspace_id, a.id, a.opportunity_id, 'eligible', 'open', 'h-release', 'grants-eligibility-1', 'manual', now()) returning id into v_check;
    update public.grant_applications set latest_check_id = v_check, eligibility_decision = 'eligible' where id = a.id;
    insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
    values (a.opportunity_id, 1, 'ready', repeat('b', 64), '{}', 'live') returning id into v_profile;
    insert into public.grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_at, approved_at)
    values (${fx.agencyId}, v_profile, repeat('b', 64), true, now(), now());
    insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, opportunity_hash, profile_id,
                                              profile_inputs_hash, eligibility_check_id, facts_used, recommendation, professional_review, approved_by, approved_at)
    values (a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'approved', repeat('c', 64), now(), 'h-release', v_profile, repeat('b', 64), v_check, '[]',
            'proceed', 'waived', '${owner.id}', now());
  end $$`);
  const { check, brief } = sql1<{ check: number; brief: number }>(`select a.latest_check_id as check, b.id as brief from public.grant_applications a
    join public.grant_opportunities o on o.id = a.opportunity_id join public.grant_strategy_briefs b on b.application_id = a.id where o.source_id = 'release-live-${stamp}'`);
  Object.assign(raw.packet as Record<string, unknown>, {
    versions: { opportunityHash: "h-release", profileInputsHash: "b".repeat(64), briefInputsHash: "c".repeat(64), checkId: check, engineVersion: "grants-eligibility-1",
                assessVersion: "none" },
    guidance: { examples: [], sections: [] },
    // Task 26c: the release asks the SQL currency check, which also holds the packet's brief to the one the guide reads (T26b-a)
    strategy: { ...((raw.packet as Record<string, unknown>).strategy as Record<string, unknown>), briefId: brief },
  });
  const parsed = parseWriterInput(raw);
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  input = parsed.input;
  // one packet a statement (a command line holds about 32,000 characters)
  for (const [source, origin, packet] of [["live", "phase3", JSON.stringify(raw)], ["fixture", "fixture", fixture]] as const)
    superuserExec(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      insert into public.grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
      select a.client_id, a.workspace_id, a.id, 'writer-packet/1', '${origin}', o.data_origin, '{}', ${q(packet)}::jsonb, repeat('a', 64), 'strategy_outline_review_only',
             'not_stated'
      from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id where o.source_id = 'release-${source}-${stamp}'; end $$`);
  ({ id: liveApp } = sql1<{ id: number }>(`select a.id from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id
    where o.source_id = 'release-live-${stamp}'`));
  ({ id: fixtureApp } = sql1<{ id: number }>(`select a.id from public.grant_applications a join public.grant_opportunities o on o.id = a.opportunity_id
    where o.source_id = 'release-fixture-${stamp}'`));
  proposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: liveApp }), "start the live writing");
  ok(await staff.client.rpc("grant_writing_start", { p_application_id: fixtureApp }), "start the fixture writing");

  // the plan the skeleton gives, confirmed, with one rule it does not apply; framing text in each section; a confirmed budget whose one
  // line the Project Description explains; then internal review (as the database owner)
  const sections = buildSkeleton(input).sections;
  const body = JSON.stringify({ paragraphs: [{ sentences: [{ id: 1, text: "This section sets out the proposed work and why it matters.", kind: "framing", cites: [] }] }] });
  superuserExec(`do $$ declare p public.grant_proposals; s bigint; b bigint; v bigint; l bigint; begin
    select * into p from public.grant_proposals where id = ${proposalId};
    ${sections.map((x, i) => `insert into public.grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, required, source_ref_keys,
        limit_kind, limit_value, limit_ref_key)
      values (p.client_id, p.workspace_id, p.id, ${i + 1}, ${q(x.sectionKey)}, ${q(x.title)}, ${x.required}, array[${x.sourceRefKeys.map(q).join(", ")}]::text[],
        ${x.limit ? `${q(x.limit.kind)}, ${x.limit.value}, ${q(x.limit.refKey)}` : "null, null, null"}) returning id into s;
      insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count, ai_derived)
      values (p.client_id, p.workspace_id, s, 1, p.input_id, 'manual_edit', 'staff', ${q(body)}::jsonb,
        encode(sha256(convert_to(private.grant_json_canonical(${q(body)}::jsonb), 'UTF8')), 'hex'), 10, 59, false) returning id into v;
      update public.grant_proposal_sections set current_version_id = v where id = s;`).join("\n")}
    update public.grant_proposals set plan_confirmed_at = now(), plan_confirmed_by = '${staff.id}', plan_hash = repeat('d', 64),
      plan_hand_checks = '[{"refKey": "item:-1403", "reason": "no_matching_section"}]' where id = p.id;
    insert into public.grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods, status, confirmed_at, confirmed_by)
    values (p.client_id, p.workspace_id, p.id, 1, p.input_id, 1, 'confirmed', now(), '${staff.id}') returning id into b;
    insert into public.grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_hundredths, unit_cost_cents,
      funding_source, basis_kind, justification)
    values (p.client_id, p.workspace_id, b, 1, 1, 'personnel', 'Lead engineer salary', 100, 20000000, 'request', 'staff_entry', 'The lead engineer builds the units.')
    returning id into l;
    insert into public.grant_budget_links (client_id, workspace_id, line_id, section_id, sentence_id)
    select p.client_id, p.workspace_id, l, s2.id, 1 from public.grant_proposal_sections s2 where s2.proposal_id = p.id and s2.title = 'Project Description';
    update public.grant_applications set stage = 'internal_review' where id in (${liveApp}, ${fixtureApp});
  end $$`);
}, 300_000);

afterAll(async () => {
  if (paths.length > 0) await admin.storage.from("vault").remove(paths);
  if (clientId) {
    superuserExec(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
                   update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
  superuserExec(`delete from public.grant_opportunities where source_id in ('release-live-${stamp}', 'release-fixture-${stamp}')`); // once the applications are gone
});

it("the start copied the live input's data origin (Task 4 M3)", () => {
  expect(sql1<{ data_origin: string }>(`select data_origin from public.grant_proposals where id = ${proposalId}`).data_origin).toBe("live");
});

it("professionalPoints over loadPointsState gives the points the SQL twin counts", async () => {
  const keys = professionalPoints(input, await loadPointsState(owner.client as never, liveApp, await currentRows(owner))).map((p) => p.key);
  expect(keys).toEqual(["budget", "federal", "nih_nsf", "ai_rule", "hand_checks"]);
  expect(sql1<{ k: string[] }>(`select private.grant_writer_points(${proposalId}) as k`).k).toEqual(keys);
  // staff read the same (grant_sources is the owners'; the funder chain is every member's)
  expect(professionalPoints(input, await loadPointsState(staff.client as never, liveApp, await currentRows(staff))).map((p) => p.key)).toEqual(keys);
});

it("staff record the hand checks and an owner waives every point through recordSignoff; staff cannot waive", async () => {
  session.client = staff.client;
  expect(await recordSignoff(clientId, liveApp, { kind: "professional_waived", personName: "Sam Staff", personRole: "Staff", covers: ["budget"], note: "Waived by staff here." }))
    .toEqual({ ok: false, error: CODE_MESSAGES.GR113 });
  expect(await recordSignoff(clientId, liveApp, { kind: "hand_checks_done", personName: "Sam Staff", personRole: "Staff", covers: ["plan:item:-1403"],
    note: "Every partner's letter is attached." })).toMatchObject({ ok: true });
  session.client = owner.client;
  expect(await recordSignoff(clientId, liveApp, { kind: "professional_waived", personName: "Olive Owner", personRole: "Owner", covers: ["budget"],
    note: "The owner has read the budget." })).toEqual({ ok: false, error: CODE_MESSAGES.GR112 });
  expect(await recordSignoff(clientId, liveApp, { kind: "professional_waived", personName: "Olive Owner", personRole: "Owner",
    covers: ["budget", "federal", "nih_nsf", "ai_rule", "hand_checks"], note: "The owner has read every listed point." })).toMatchObject({ ok: true });
});

it("staff cannot release, in GR113's words (fix round 1, M3)", async () => {
  session.client = staff.client;
  expect(await releaseToClient(clientId, liveApp, "Released after the review")).toEqual({ ok: false, error: CODE_MESSAGES.GR113 });
});

it("with no review round the owner is refused GR109 (fix round 1, M1), then GR110 by the release's own compliance pass (T17-a)", async () => {
  session.client = owner.client;
  expect(await releaseToClient(clientId, liveApp, "Released after the review")).toEqual({ ok: false, error: CODE_MESSAGES.GR109 });
  // a round over the current text that skipped the code pass (grant_review_request with []): the critical findings are not held either
  superuserExec(`insert into public.grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, status,
      open_critical_major, done_at)
    select p.client_id, p.workspace_id, p.id, 1, p.input_id, private.grant_proposal_versions(p.id), private.grant_versions_hash(private.grant_proposal_versions(p.id)),
           'strategy_outline_review_only', 'done', 0, now() from public.grant_proposals p where p.id = ${proposalId}`);
  expect(await releaseToClient(clientId, liveApp, "Released after the review")).toEqual({ ok: false, error: CODE_MESSAGES.GR110 });
  expect(sql1<{ n: number }>(`select count(*)::int as n from public.grant_exports where proposal_id = ${proposalId}`).n).toBe(0); // nothing made
});

it("the newest round holds each critical code finding rejected by an owner", async () => {
  const proposal = sql1<{ id: number; input_id: number; workspace_id: number }>(`select id, input_id, workspace_id from public.grant_proposals where id = ${proposalId}`);
  const critical = compliance(input, (await loadComplianceState(owner.client as never, proposal, "America/Chicago")).state).filter((f) => f.severity === "critical");
  expect(critical.map((f) => f.rule)).toContain("attachment_missing"); // the letters of support are not in the workspace
  for (const f of critical)
    superuserExec(`insert into public.grant_review_findings (client_id, workspace_id, review_id, severity, kind, section_id, sentence_ids, evidence_ref_keys, text, advice,
        origin, code_rule, status, status_note, status_by, status_at)
      select r.client_id, r.workspace_id, r.id, 'critical', ${q(f.kind)}, ${f.sectionId ?? "null"}, array[${f.sentenceIds.join(", ")}]::int[],
             array[${f.evidenceRefKeys.map(q).join(", ")}]::text[], ${q(f.text)}, ${q(f.advice)}, 'code', ${q(f.rule)}, 'rejected',
             'The client sends the letters with the form.', '${owner.id}', now()
      from public.grant_reviews r where r.proposal_id = ${proposalId}`);
});

it("a note the move would refuse is refused before anything is built or stored (fix round 1, T23-a)", async () => {
  session.client = owner.client;
  expect(await releaseToClient(clientId, liveApp, "The SSN on file is 123-45-6789, checked.")).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
  expect(exportsOf(liveApp)).toBe(0);
});

it("a section saved between the compliance pass's read and the package's is refused, nothing stored (fix round 1, M2)", async () => {
  session.client = owner.client;
  race.on = true;
  try {
    expect(await releaseToClient(clientId, liveApp, "Released after the internal review.")).toEqual({ ok: false,
      error: "The text changed while the client package was made. Release it again." });
  } finally {
    race.on = false;
  }
  expect(exportsOf(liveApp)).toBe(0);
});

// fix wave round 1 (I1): the writing guide's step 16 waits on what the release refuses (T17-a): the compliance pass's critical findings now,
// less those an owner or admin rejected in the newest round; never on the round's own open code finding the pass no longer raises (FW-e M6),
// which the release below accepts. Task 26b: a closed grant now blocks Phase 3's packet, so the research stops being current (GR101) before
// the pass's deadline_passed is reached; the critical code finding here is a limit no section applies (limit_unapplied).
it("the guide's step 16 waits on exactly the critical code findings the release refuses (fix wave round 1, I1)", async () => {
  session.client = owner.client;
  const closed = "The grant is closed: its deadline has passed, or the funder closed it or archived it.";
  const advice = "Check with the funder whether it still takes this application before going on.";
  const guide = async () => {
    const found = await loadWriting(owner.client as never, clientId, liveApp);
    const { snapshot } = await loadWriterSnapshot(owner.client as never, found!, `/clients/${clientId}/grants/applications/${liveApp}`, "America/Chicago");
    return { review: snapshot.review, step16: writerGuide(snapshot).find((s) => s.n === 16)! };
  };
  type Code = { rule: string; kind: string; text: string; advice: string; evidenceRefKeys: string[] };
  const finding = (f: Code, rejected: boolean) => superuserExec(`insert into public.grant_review_findings (client_id, workspace_id,
      review_id, severity, kind, evidence_ref_keys, text, advice, origin, code_rule, status, status_note, status_by, status_at)
    select r.client_id, r.workspace_id, r.id, 'critical', ${q(f.kind)}, array[${f.evidenceRefKeys.map(q).join(", ")}]::text[], ${q(f.text)}, ${q(f.advice)}, 'code',
      ${q(f.rule)}, ${rejected ? `'rejected', 'The limit is checked by hand.', '${owner.id}', now()` : "'open', null, null, null"}
    from public.grant_reviews r where r.proposal_id = ${proposalId} and r.round_no = 1`);
  const limit = (on: boolean) => superuserExec(`update public.grant_proposal_sections set limit_kind = ${on ? "'words'" : "null"}, limit_value = ${on ? 2500 : "null"},
    limit_ref_key = ${on ? "'item:-1401'" : "null"} where proposal_id = ${proposalId} and title = 'Project Description'`);

  finding({ rule: "deadline_passed", kind: "compliance", text: closed, advice, evidenceRefKeys: [] }, false); // the round's own record, open, of a grant the pass now finds open
  expect(await guide()).toMatchObject({ review: { openCritical: 0, codeCritical: [], openJudgement: 0 }, step16: { state: "done" } });
  limit(false);
  try {
    const proposal = sql1<{ id: number; input_id: number; workspace_id: number }>(`select id, input_id, workspace_id from public.grant_proposals where id = ${proposalId}`);
    const [unapplied, ...more] = compliance(input, (await loadComplianceState(owner.client as never, proposal, "America/Chicago")).state)
      .filter((f) => f.severity === "critical" && f.rule === "limit_unapplied");
    expect(more).toEqual([]);
    expect(await guide()).toMatchObject({ review: { codeCritical: [`${unapplied!.text} ${unapplied!.advice}`] },
      step16: { state: "current", blockedBy: `${unapplied!.text} ${unapplied!.advice} ${WRITER_WORDS.codeCriticalWays}`, action: { label: "Open the review" } } });
    expect(await releaseToClient(clientId, liveApp, "Released after the internal review.")).toEqual({ ok: false, error: CODE_MESSAGES.GR110 });
    expect(exportsOf(liveApp)).toBe(0);
    finding(unapplied!, true); // an owner rejects it with a note
    expect(await guide()).toMatchObject({ review: { codeCritical: [] }, step16: { state: "done" } });
  } finally {
    limit(true);
  }
});

// Task 26b (Task 23 M8): with the research's real currency, a grant the funder closed makes the research one that changed
it("a closed grant: the research is no longer current, step 16 says so, and nothing is released", async () => {
  session.client = owner.client;
  const grant = (status: string) => superuserExec(`update public.grant_opportunities set source_status = '${status}' where source_id = 'release-live-${stamp}'`);
  grant("closed");
  try {
    const found = await loadWriting(owner.client as never, clientId, liveApp);
    const { snapshot } = await loadWriterSnapshot(owner.client as never, found!, `/clients/${clientId}/grants/applications/${liveApp}`, "America/Chicago");
    expect(snapshot.input).toEqual({ current: false });
    expect(writerGuide(snapshot).find((s) => s.n === 16)).toMatchObject({ state: "current", action: { label: "Withdraw" },
      blockedBy: "Not ready for writing. The grant is closed. Withdraw the application and tell the client." }); // the guide's own words (Phase 5 bridge B6, fix round 1, I1)
    expect((await releaseToClient(clientId, liveApp, "Released after the internal review.")).ok).toBe(false);
    expect(exportsOf(liveApp)).toBe(0);
  } finally {
    grant("posted");
  }
});

it("the owner releases it: built, checked, stored, moved, marked consumed, told", async () => {
  session.client = owner.client;
  const released = await releaseToClient(clientId, liveApp, "Released after the internal review.");
  if (!released.ok) throw new Error(released.error);
  const [made] = superuserQuery(`select e.purpose, e.data_origin, e.grant_document_id is not null as stored, e.consumed_at is not null as consumed,
      e.manifest -> 'signoffIds' as signoffs, a.stage,
      d.storage_path from public.grant_exports e join public.grant_applications a on a.id = ${liveApp}
      join public.grant_documents g on g.id = e.grant_document_id join public.vault_documents d on d.id = g.vault_document_id
      where e.id = ${released.data.export_id}`) as { purpose: string; data_origin: string; stored: boolean; consumed: boolean; signoffs: number[]; stage: string;
      storage_path: string }[];
  paths.push(made!.storage_path);
  expect(made).toMatchObject({ purpose: "client_package", data_origin: "live", stored: true, consumed: true, stage: "client_review" }); // T23-a
  expect(exportsOf(liveApp)).toBe(1);
  expect(made!.signoffs).toEqual(superuserQuery(`select id from public.grant_writer_signoffs where proposal_id = ${proposalId}
      and kind in ('professional_waived', 'hand_checks_done') order by id`).map((r) => (r as { id: number }).id)); // the sign-offs that count (T22-a)
  expect(superuserQuery(`select kind from public.grant_writer_signoffs where proposal_id = ${proposalId} and kind in ('internal_review_passed', 'client_release_approved')
      order by kind`)).toEqual([{ kind: "client_release_approved" }, { kind: "internal_review_passed" }]);
  expect(sql1<{ n: number }>(`select count(*)::int as n from public.notifications where user_id = '${staff.id}' and engine_key like 'grant_writing_release:${liveApp}:%'`).n).toBe(1);
  expect(sql1<{ n: number }>(`select count(*)::int as n from public.audit_log where action = 'grant_writing.release' and object_id = '${liveApp}'`).n).toBe(1);

  // Phase 5 bridge B4: the released package is the application's version 1, its stored file fingerprinted, approved inside the agency by the release
  expect(released.data).toEqual({ export_id: expect.any(Number), version: "approved", words: "The released package is version 1, approved inside the agency. Next: the client's written approval." });
  const version = sql1<Record<string, unknown>>(`select v.version_no, v.source, v.export_ref, v.status, v.internal_approved_by, v.internal_note, v.test_data,
      v.fingerprint ~ '^[0-9a-f]{64}$' as hashed, v.byte_size > 0 as sized, d.storage_path from public.grant_application_versions v
      join public.vault_documents d on d.id = v.grant_document_id where v.application_id = ${liveApp}`);
  expect(version).toEqual({ version_no: 1, source: "platform_export", export_ref: released.data.export_id, status: "internal_approved", internal_approved_by: owner.id,
    internal_note: "Released after the internal review.", test_data: false, hashed: true, sized: true, storage_path: made!.storage_path });
  for (const action of ["grant_version.begin", "grant_version.fingerprint", "grant_version.internal_approve"]) {
    expect(sql1<{ n: number }>(`select count(*)::int as n from public.audit_log where action = '${action}' and client_id = ${clientId}`).n, action).toBe(1);
  }
  expect(sql1<{ n: number }>(`select count(*)::int as n from public.notifications where client_id = ${clientId} and engine_key like 'gops:version_ready:%'`).n).toBe(0); // nothing waits
});

// B4-c: a registration that failed never fails the release; "Use the released package" does it later, once, for owners and admins only
it("a released package that is no version yet is used later, by an owner or admin, with the release's note", async () => {
  const exportId = sql1<{ id: number }>(`select id from public.grant_exports e where e.consumed_at is not null and e.proposal_id = ${proposalId}`).id;
  superuserExec(`delete from public.grant_application_versions where application_id = ${liveApp}`); // as if the registration had failed
  session.client = staff.client;
  expect(await registerReleasedPackage({ applicationId: liveApp, exportId })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
  session.client = owner.client;
  expect(await registerReleasedPackage({ applicationId: liveApp, exportId })).toMatchObject({ ok: true, data: { version: "approved" } });
  expect(await registerReleasedPackage({ applicationId: liveApp, exportId })).toMatchObject({ ok: true, data: { version: "approved" } }); // again changes nothing
  expect(superuserQuery(`select version_no, status, internal_note from public.grant_application_versions where application_id = ${liveApp}`))
    .toEqual([{ version_no: 1, status: "internal_approved", internal_note: "Released after the internal review." }]);
});

// Fix round 1 (S I-2): the release's note is its releaser's; another admin approves in their own name and words
it("another admin's use of the package never carries the releaser's note, and asks for theirs while the checklist is incomplete", async () => {
  const exportId = sql1<{ id: number }>(`select id from public.grant_exports e where e.consumed_at is not null and e.proposal_id = ${proposalId}`).id;
  const versionRow = () => superuserQuery(`select status, internal_approved_by, internal_note, file_name from public.grant_application_versions where application_id = ${liveApp}`);
  superuserExec(`delete from public.grant_application_versions where application_id = ${liveApp}`); // as if the registration had failed
  superuserExec(`insert into public.grant_package_items (client_id, workspace_id, application_id, kind, title, required, source, test_data)
    select a.client_id, a.workspace_id, a.id, 'other', 'Letter from the bank', true, 'staff', false from public.grant_applications a where a.id = ${liveApp}`);
  session.client = second.client;
  expect(await registerReleasedPackage({ applicationId: liveApp, exportId })).toEqual({ ok: true, data: { version: "registered",
    words: `The released package is version 1, but it is not approved inside the agency yet. ${CODE_MESSAGES.GR516} Then press Approve for the client on the application.` } });
  expect(versionRow()).toMatchObject([{ status: "registered", internal_approved_by: null, internal_note: null }]);
  // S M-4, M-d: the customer and the grant; fix round 3 (m7): the applicant's legal name the package uses (its research), not the CRM company's ("Release test company")
  expect(versionRow()).toMatchObject([{ file_name: expect.stringMatching(/^Quillfeather-Robotics-LLC-Live-release-test-\d+-client-package-v1\.zip$/) }]);
  const { id: versionId } = sql1<{ id: number }>(`select id from public.grant_application_versions where application_id = ${liveApp}`);
  expect(await approveVersionInside({ versionId, note: "The bank sends the letter with the form." })).toMatchObject({ ok: true });
  expect(versionRow()).toMatchObject([{ status: "internal_approved", internal_approved_by: second.id, internal_note: "The bank sends the letter with the form." }]);
  // with the checklist complete nothing is asked, and no one's words stand in for theirs
  superuserExec(`delete from public.grant_package_items where application_id = ${liveApp}`);
  superuserExec(`delete from public.grant_application_versions where application_id = ${liveApp}`);
  expect(await registerReleasedPackage({ applicationId: liveApp, exportId })).toMatchObject({ ok: true, data: { version: "approved" } });
  expect(versionRow()).toMatchObject([{ status: "internal_approved", internal_approved_by: second.id, internal_note: null }]);
});

// fix wave round 1 (I1): the guide's step 16 counts the newest round's open findings as SQL's GR110 does: the reviewer's critical ones (origin
// not code, FW-e M6) and every finding for a person to judge; an open code finding the pass no longer raises is neither (the test above)
it("the guide's snapshot counts the reviewer's open critical findings as GR110 does, never the compliance pass's (fix wave round 1, I1)", async () => {
  superuserExec(`do $$ declare r public.grant_reviews; run bigint; begin
    select * into r from public.grant_reviews where proposal_id = ${proposalId} order by round_no desc limit 1;
    insert into public.grant_writing_runs (client_id, workspace_id, application_id, proposal_id, review_id, workflow, prompt_version, outcome)
    values (r.client_id, r.workspace_id, ${liveApp}, r.proposal_id, r.id, 'review', 'review-1', 'ok') returning id into run;
    insert into public.grant_review_findings (client_id, workspace_id, review_id, severity, kind, text, advice, origin, run_id) values
      (r.client_id, r.workspace_id, r.id, 'critical', 'alignment', 'The work plan contradicts the timeline.', 'Make them agree.', 'model', run),
      (r.client_id, r.workspace_id, r.id, 'human_judgement', 'alignment', 'Whether this fits the priority is a judgement.', 'Decide it.', 'model', run);
    insert into public.grant_review_findings (client_id, workspace_id, review_id, severity, kind, text, advice, origin, code_rule) values
      (r.client_id, r.workspace_id, r.id, 'major', 'compliance', 'Check by hand that the application meets this instruction of the funder.',
       'If it does not, change the text or the form before the client submits.', 'code', 'instruction_check');
  end $$`);
  const found = await loadWriting(owner.client as never, clientId, liveApp);
  const { snapshot } = await loadWriterSnapshot(owner.client as never, found!, `/clients/${clientId}/grants/applications/${liveApp}`, "America/Chicago");
  expect(snapshot.review).toMatchObject({ state: "done", roundNo: 1, openCritical: 1, codeCritical: [], openJudgement: 1 });
  // GR110's own predicate (grant_writer_release_check) counts what openCritical counts
  expect(sql1<{ n: number }>(`select count(*)::int as n from public.grant_review_findings f where f.review_id = (select max(r.id) from public.grant_reviews r
    where r.proposal_id = ${proposalId}) and f.severity = 'critical' and f.status = 'open' and f.origin <> 'code'`).n).toBe(snapshot.review.openCritical);
});

it("test data is refused GR102 before anything is built, with every sign-off", async () => {
  // fix round 1 (M6): every point waived and every item ticked on the fixture proposal first
  const { id: fixtureProposal } = sql1<{ id: number }>(`select id from public.grant_proposals where application_id = ${fixtureApp}`);
  const { points, checks } = sql1<{ points: string[]; checks: string[] }>(`select private.grant_writer_points(${fixtureProposal}) as points,
    private.grant_writer_hand_checks(${fixtureProposal}) as checks`);
  expect(points.length).toBeGreaterThan(0);
  session.client = owner.client;
  expect(await recordSignoff(clientId, fixtureApp, { kind: "professional_waived", personName: "Olive Owner", personRole: "Owner", covers: points,
    note: "The owner has read every listed point." })).toMatchObject({ ok: true });
  if (checks.length > 0)
    expect(await recordSignoff(clientId, fixtureApp, { kind: "hand_checks_done", personName: "Olive Owner", personRole: "Owner", covers: checks,
      note: "Every item was checked by hand." })).toMatchObject({ ok: true });
  expect(await releaseToClient(clientId, fixtureApp, "Released after the review")).toEqual({ ok: false, error: CODE_MESSAGES.GR102 });
  expect(exportsOf(fixtureApp)).toBe(0);
});
