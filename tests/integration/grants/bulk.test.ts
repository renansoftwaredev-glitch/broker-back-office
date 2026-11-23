// Grant intelligence Task 23a fix round 1 (review 1: Important 1, Minors 1, 2, 4, 8): Find grants' SQL pre-filter drops only what the
// engine itself calls INELIGIBLE. Property-style over a fixture set: every combination of applicant codes, record state (live and
// verified, live and out of date, test data) and close date (soon, none stated, today with the time unknown), plus a forecast, two
// staff-entered grants and a record whose approved review states a later deadline than its close date, checked for three customers (an
// LLC, a nonprofit and an organization of type `other`). The ground truth is the same engine on every record with no narrowing
// (checkRecords); bulkCheck must list each record the truth lists, in the same group, and may leave out only those the truth calls
// INELIGIBLE. Synthetic records only, written through the worker's own upsert or the seed's (no request leaves the machine), removed at
// the end.
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Json } from "@/lib/database.types";
import { bulkCheck, checkRecords } from "@/lib/grants/bulk";
import { addDays } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";

const admin = localAdmin();
const STAMP = `t23p-${Date.now()}`;
const today = new Date().toISOString().slice(0, 10);
const CODES = [[], ["12"], ["22", "23"], ["23"], ["25"], ["99"], ["07"]];
const STATES = ["fresh", "stale", "fixture"] as const;
const CLOSES = { soon: addDays(today, 5), none: null, today } as const;
let fx: Fixture;
let owner: Member;
let staff: Member;
const workspaces: Record<string, number> = {};
const ids: number[] = [];
let narrowedId = 0; // live, verified, closing soon, nonprofits only: INELIGIBLE for the LLC, dropped in SQL
let reviewedId = 0; // its close date passed, but its approved review states a deadline ten days out

const record = (sourceId: string, o: Record<string, unknown>) => ({
  source_key: "grants_gov", source_id: sourceId, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity",
  title: `Bulk property ${sourceId}`, official_url: `https://grants.gov/search-results-detail/${sourceId}`, instruments: ["grant"],
  source_status: "posted", close_time_basis: "unknown", detail: true, ...o,
});
const upsert = async (p: Record<string, unknown>) => ok(await admin.rpc("grant_opportunity_upsert", { p: p as Json }), "write a record")[0]!.id;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  const clientId = (await fx.client(`Grant bulk ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  owner = await fx.owner();
  staff = await fx.member("staff", [clientId]);
  for (const type of ["llc", "nonprofit_501c3", "other"]) {
    const company = ok(await admin.from("companies").insert({ client_id: clientId, name: `Bulk ${type} Co` }).select("id").single(), "make the company").id;
    const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: type, company_id: company }).select("id").single(), "make the contact").id;
    workspaces[type] = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: contact, p_staff: [staff.id] }), "make the workspace");
    expect((await staff.client.rpc("grant_fact_add", { p_workspace_id: workspaces[type]!, p_field_key: "entity_type", p_claim: `A ${type}`, p_value: type, p_source: "staff_entry", p_confirm: true, p_note: "Checked the filing" })).error).toBeNull();
  }

  const fixtures: string[] = [];
  for (const [c, codes] of CODES.entries()) {
    for (const state of STATES) {
      for (const [close, date] of Object.entries(CLOSES)) {
        const sourceId = `${STAMP}-${state}-${c}-${close}`;
        const p = record(sourceId, { applicant_codes: codes, close_date: date });
        if (state === "fixture") fixtures.push(JSON.stringify({ ...p, data_origin: "fixture", retrieved_from: "tests/integration/grants/bulk.test.ts" }));
        else {
          const id = await upsert(p);
          ids.push(id);
          if (state === "fresh" && codes.length === 1 && codes[0] === "12" && close === "soon") narrowedId = id;
        }
      }
    }
  }
  superuserExec(`do $$ begin perform set_config('app.grants_seed', 'on', true); ${fixtures.map((p) => `perform public.grant_opportunity_upsert('${p}'::jsonb);`).join(" ")} end $$`);
  superuserExec(`update public.grant_opportunities set last_verified_at = now() - interval '5 days' where source_id like '${STAMP}-stale-%'`);
  ids.push(await upsert(record(`${STAMP}-forecast`, { source_status: "forecasted", applicant_codes: ["12"], close_date: addDays(today, 40) })));

  // two staff-entered grants for nonprofits only: one waiting for review, one approved whose codes have no approved rule
  for (const approve of [false, true]) {
    const id = ok(await owner.client.rpc("grant_opportunity_add_staff", {
      p: { agency_id: fx.agencyId, title: `Bulk property ${STAMP} staff ${approve}`, funder_name: "Synthetic Foundation", official_url: `https://example.org/${STAMP}/${approve}`,
           instruments: ["grant"], source_status: "open", close_date: addDays(today, 20), applicant_codes: ["12"] } as Json,
    }), "add a staff grant");
    if (approve) {
      // Task 43b (ruling T43b-c): an Open staff grant is approved only after staff check it against its official page
      ok(await owner.client.rpc("grant_program_verify", {
        p: { opportunity_id: id, status_set: "open", for_profit_quote: "Nonprofits may apply (synthetic).",
             evidence: [{ url: `https://example.org/${STAMP}/${approve}`, quote: "Applications are open (synthetic).", seen_at: new Date().toISOString() }] } as Json,
      }), "check the staff grant against its official page");
      expect((await owner.client.rpc("grant_opportunity_review", { p_id: id, p_state: "approved", p_note: "Checked the official page" })).error).toBeNull();
    }
    ids.push(id);
  }

  // F2: the funder's stated deadline, from an approved review, is later than the record's close date
  // code 99 (unrestricted) gives its source-field rule saying who may apply, which ELIGIBLE needs (fix wave A, F-A1), for all three types
  reviewedId = await upsert(record(`${STAMP}-reviewed`, { close_date: addDays(today, -3), applicant_codes: ["99"] }));
  ids.push(reviewedId);
  const hash = ok(await admin.from("grant_opportunities").select("content_hash").eq("id", reviewedId).single(), "read the version").content_hash;
  const reviewId = ok(await owner.client.rpc("grant_requirement_review_save", {
    p: { agency_id: fx.agencyId, opportunity_id: reviewedId, content_hash: hash, sources_read: [{ url: `https://grants.gov/search-results-detail/${STAMP}-reviewed`, retrieved_on: today }],
         missing_sources: [], deadline_at: new Date(Date.now() + 10 * 86_400_000).toISOString(), deadline_tz: "America/New_York",
         deadline_citation: { quote: "Applications are due in ten days (synthetic).", url: "https://grants.gov/nofo.pdf" } } as Json,
  }), "save the review");
  expect((await owner.client.rpc("grant_requirement_review_approve", { p_id: reviewId })).error).toBeNull();
});

afterAll(async () => {
  superuserExec(`delete from public.grant_opportunities where source_id like '${STAMP}-%' or title like 'Bulk property ${STAMP} staff%'`);
  await fx?.cleanup();
});

type Result = Awaited<ReturnType<typeof bulkCheck>>;
const where = (r: Pick<Result, "groups" | "ineligibleRows">) => {
  const at = new Map<number, string>();
  for (const [group, rows] of Object.entries(r.groups)) for (const row of rows) at.set(row.id, group);
  for (const row of r.ineligibleRows) at.set(row.id, "ineligible");
  return at;
};

it.each(["llc", "nonprofit_501c3", "other"])("drops nothing the engine would list, for an organization of type %s", async (type) => {
  const bulk = await bulkCheck(staff.client, workspaces[type]!);
  expect(bulk.truncated).toBe(false); // otherwise this database holds too many open records for the property to be read here
  const truth = where(await checkRecords(staff.client, workspaces[type]!, ids));
  const got = where(bulk);
  const lost = ids.filter((id) => truth.has(id) && truth.get(id) !== "ineligible" && got.get(id) !== truth.get(id));
  expect(lost).toEqual([]);
  expect(ids.filter((id) => got.has(id) && got.get(id) !== truth.get(id))).toEqual([]);
  expect(got.get(reviewedId)).toBe("eligible"); // Minor 4: listed by its reviewed deadline
  if (type === "llc") {
    expect(truth.get(narrowedId)).toBe("ineligible");
    expect(got.has(narrowedId)).toBe(false); // the one kind of record the SQL may drop
  }
  if (type === "other") expect([...truth.values()].filter((g) => g === "ineligible")).toEqual([]); // I-1: never INELIGIBLE by codes
  // fix wave B (Minor 5): the ineligible count includes every record the SQL dropped (this file's and any other open one in the database)
  expect(bulk.ineligible).toBe(bulk.ineligibleRows.length + bulk.skipped);
  const dropped = ids.filter((id) => truth.get(id) === "ineligible" && !got.has(id)).length;
  expect(bulk.skipped).toBeGreaterThanOrEqual(dropped);
  if (type === "llc") expect(dropped).toBeGreaterThanOrEqual(1);
  if (type === "other") expect(bulk.skipped).toBe(0);
});
