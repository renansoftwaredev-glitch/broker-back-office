// Task F1-2c: Funding HQ's reads through the API as the page makes them (hq.ts with the signed-in member's client): the route, the money and
// the scorecard for an owner, the owner filter, and a staff member without the money grant, who gets no money key and no money read. The
// fixtures are written with the service role; every member is signed in with TOTP (aal2). Fix round 1 (I1): on a second client, the
// route's stuck files are the ones stuckReasons finds in funding_files' rows, by its five rules (INV §2.6).
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fundingFiles } from "@/lib/data/lenders";
import { hqMoney, hqRoute, hqScorecard, stuckReasons } from "@/lib/funding/hq";
import { addDays, daysBetween, localDate } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "./db";

const admin = localAdmin();
let fx: Fixture;
let clientId = 0;
let owner: Member;
let staff: Member;
let parityId = 0;
const today = new Date().toISOString().slice(0, 10);
const from = addDays(today, -40);

// The parity client (New York time): one open file stuck by each of the five rules only, and five that are not (7 days in the stage,
// documents 7 days after the link, an offer expiring in 3 days, an offer expiring tomorrow beside one the client accepted, a calm file).
// The stage clocks are stage_change activities, as the funding demo writes a deal's history, and the two clocks differ on two files
// (re-review R-I1): Stage file changed stage 9 days back while its stage_entered_at is the insert's now(); Calm's stage_entered_at is 20
// days back while it never changed stage (its clock is when it was made). Superuser: stage_entered_at is the keep-trigger's.
const paritySeed = (c: number) => `do $$
declare
  tz constant text := 'America/New_York';
  d date := (now() at time zone 'America/New_York')::date;
  p bigint;
  k bigint;
  l bigint;
begin
  insert into public.pipelines (client_id, key, name) values (${c}, 'business_funding', 'Business funding') returning id into p;
  insert into public.pipeline_stages (client_id, pipeline_id, key, name, position, kind)
    values (${c}, p, 'docs_needed', 'Docs Needed', 30, 'open'), (${c}, p, 'submitted', 'Submitted', 70, 'open'), (${c}, p, 'decisions_in', 'Decisions In', 80, 'open');
  insert into public.contacts (client_id, first_name) values (${c}, 'Parity') returning id into k;
  insert into public.lenders (client_id, name, class, status) values (${c}, 'Example Capital (Demo)', 'term', 'active') returning id into l;
  insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, name)
    select ${c}, p, s.id, k, v.n
    from (values ('Stage file', 'docs_needed'), ('Seven days', 'docs_needed'), ('No decision', 'submitted'), ('Documents late', 'docs_needed'),
                 ('Documents fresh', 'docs_needed'), ('Stip overdue', 'submitted'), ('Offer expiring', 'decisions_in'), ('Offer later', 'decisions_in'),
                 ('Offer chosen', 'decisions_in'), ('Calm', 'docs_needed')) v (n, sk)
    join public.pipeline_stages s on s.pipeline_id = p and s.key = v.sk;
  insert into public.activities (client_id, contact_id, opportunity_id, type, created_at)
    select o.client_id, o.contact_id, o.id, 'stage_change', (d - v.back + time '12:00') at time zone tz
    from (values ('Stage file', 9), ('Seven days', 7)) v (n, back) join public.opportunities o on o.client_id = ${c} and o.name = v.n;
  execute 'set local session_replication_role = replica';
  update public.opportunities set stage_entered_at = now() - interval '20 days' where client_id = ${c} and name = 'Calm';
  execute 'set local session_replication_role = origin';
  insert into public.submissions (client_id, opportunity_id, lender_id, product, status, submitted_at, decided_at, follow_up_due_at, authorization_ids)
    select ${c}, o.id, l, 'Term loan', v.st, now() - interval '2 days', v.decided, v.follow, '{}'
    from (values ('No decision', 'submitted', null::timestamptz, now() - interval '1 hour'), ('Stip overdue', 'stips_requested', null, null),
                 ('Offer expiring', 'offer', now() - interval '1 day', null), ('Offer later', 'offer', now() - interval '1 day', null),
                 ('Offer chosen', 'accepted', now() - interval '1 day', null)) v (n, st, decided, follow)
    join public.opportunities o on o.client_id = ${c} and o.name = v.n;
  insert into public.submission_stips (client_id, submission_id, title, due_on, status)
    select ${c}, x.id, 'Bank statement', d - 1, 'requested'
    from public.submissions x join public.opportunities o on o.id = x.opportunity_id where x.client_id = ${c} and o.name = 'Stip overdue';
  insert into public.offers (client_id, submission_id, opportunity_id, expires_on, published_at, no_disclosure_reason, client_choice, chosen_at)
    select ${c}, x.id, x.opportunity_id, d + v.days, now() - interval '1 hour', 'bank_financer', v.choice, case when v.choice is not null then now() end
    from (values ('Offer expiring', 2, null), ('Offer later', 3, null), ('Offer chosen', 5, 'accepted'), ('Offer chosen', 1, null)) v (n, days, choice)
    join public.opportunities o on o.client_id = ${c} and o.name = v.n
    join public.submissions x on x.client_id = ${c} and x.opportunity_id = o.id;
  insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, created_at)
    select ${c}, k, o.id, sha256(convert_to('parity ' || ${c} || ' ' || o.name, 'UTF8')), now() + interval '5 days', (d - v.back + time '12:00') at time zone tz
    from (values ('Documents late', 8), ('Documents fresh', 7)) v (n, back)
    join public.opportunities o on o.client_id = ${c} and o.name = v.n;
  insert into public.document_requests (client_id, link_id, kind, position, title, class, status)
    select ${c}, dl.id, 'document', 1, 'Bank statements', 'bank_statement', 'needed' from public.document_links dl where dl.client_id = ${c};
end $$`;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`HQ reads ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId); // every module, the lender hub among them
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "make a pipeline");
  const stage = ok(
    await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline.id, key: "docs_needed", name: "Docs Needed", position: 1, kind: "open" }).select("id").single(),
    "make a stage",
  );
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  ok(
    await admin
      .from("opportunities")
      .insert({ client_id: clientId, pipeline_id: pipeline.id, stage_id: stage.id, name: "Bakery file", owner_user_id: staff.id, custom: { amount_requested: 5000000 } })
      .select("id"),
    "make the open file",
  );
  ok(await admin.from("lenders").insert({ client_id: clientId, name: "Example Capital (Demo)", class: "term", status: "active" }).select("id"), "make a lender");
  parityId = (await fx.client(`HQ stuck parity ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "America/New_York" }).eq("id", parityId).select("id"), "put the parity client on the funding pack");
  await fx.ownAccount(parityId);
  superuserExec(paritySeed(parityId));
}, 120_000);

afterAll(async () => {
  await fx?.cleanup();
});

test("the owner reads the route with its money parts, and the owner filter keeps that owner's files", async () => {
  const route = await hqRoute(owner.client, clientId);
  expect(route.open).toEqual({ files: 1, asked_cents: 5000000 });
  expect(route.phases.map((p) => p.files)).toEqual([0, 1, 0, 0, 0, 0]);
  expect(route.money).toBe(true);
  expect(route.funded_month).toEqual({ files: 0, cents: 0 });
  expect(route.late_commissions).toEqual({ files: 0, newest: null });
  expect((await hqRoute(owner.client, clientId, staff.id)).open.files).toBe(1);
  expect((await hqRoute(owner.client, clientId, owner.id)).open.files).toBe(0);
});

test("the owner reads the money by month and the scorecard with its commission columns", async () => {
  const money = await hqMoney(owner.client, clientId, from, today);
  expect(money.months.length).toBeGreaterThanOrEqual(2);
  expect(money.to_invoice).toEqual({ files: 0, cents: 0 });
  const card = await hqScorecard(owner.client, clientId, from, today);
  expect(card.lenders).toEqual([expect.objectContaining({ name: "Example Capital (Demo)", sent: 0, promised_cents: 0, clawback_cents: 0 })]);
});

test("staff without the money grant: the same files, no money key, and no money read", async () => {
  const route = await hqRoute(staff.client, clientId);
  expect(route.open).toEqual({ files: 1, asked_cents: 5000000 });
  expect(route.money).toBe(false);
  expect(route.funded_month).toEqual({ files: 0 });
  expect(route).not.toHaveProperty("late_commissions");
  const [row] = (await hqScorecard(staff.client, clientId, from, today)).lenders;
  expect(Object.keys(row!).sort()).toEqual(["approved", "funded_files", "lender_id", "median_days_to_decision", "name", "sent", "status"]);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(hqMoney(staff.client, clientId, from, today)).rejects.toThrow("Could not load Funding HQ's money.");
  expect(log).toHaveBeenCalledWith("could not load Funding HQ's money", { code: "CR007" });
  log.mockRestore();
});

test("stuck: the route counts exactly the files stuckReasons finds stuck in funding_files' rows, by phase, and names the same oldest", async () => {
  const now = new Date();
  const route = await hqRoute(owner.client, parityId);
  const open = (await fundingFiles(owner.client, parityId, today, today)).filter((f) => f.stage_kind === "open");
  const stuck = open.filter((f) => stuckReasons(f, now).length > 0);
  expect(open).toHaveLength(10);
  expect(stuck.map((f) => [f.name, stuckReasons(f, now).map((r) => r.reason)]).sort()).toEqual([
    ["Documents late", ["documents"]],
    ["No decision", ["no_decision"]],
    ["Offer expiring", ["offer_expiring"]],
    ["Stage file", ["stage"]],
    ["Stip overdue", ["stip"]],
  ]);
  const phaseOf: Record<string, string> = { "Docs Needed": "documents", Submitted: "lenders", "Decisions In": "offers" };
  const inPhase = (phase: string) => stuck.filter((f) => phaseOf[f.stage_name] === phase).length;
  expect(route.stuck.files).toBe(stuck.length);
  expect(Object.fromEntries(route.phases.map((p) => [p.phase, p.stuck]))).toEqual({
    apply: 0,
    documents: inPhase("documents"),
    review: 0,
    lenders: inPhase("lenders"),
    offers: inPhase("offers"),
    funded: 0,
  });
  const days = (f: (typeof open)[number]) => daysBetween(localDate(new Date(f.entered_stage_at), f.time_zone), f.today);
  const oldest = [...stuck].sort((a, b) => days(b) - days(a) || a.opportunity_id - b.opportunity_id)[0]!;
  expect(route.stuck.oldest).toEqual({
    opportunity_id: oldest.opportunity_id,
    name: oldest.name,
    stage: oldest.stage_name,
    phase: phaseOf[oldest.stage_name],
    days: days(oldest),
    reasons: stuckReasons(oldest, now).map((r) => r.reason),
  });
});
