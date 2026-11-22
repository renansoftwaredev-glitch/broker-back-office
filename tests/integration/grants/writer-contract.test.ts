// Grant writer Phase 4 Task 26a (contract §3, §5; Task 3 M1) against the local Supabase. The grant header loadOpportunityHeader reads under
// the member's session from Phase 2 rows written as the superuser in beforeAll (two private grants of the member's agency, one with every
// field stated, one with none) and deleted in afterAll: every field as the record holds it, null where the funder states nothing, nothing
// for a member of another agency; and field for field the header the take's SQL check compares (private.grant_writer_header). Task 3 M1:
// the database's refs walk equals refsOf on a parsed input re-serialized, and not on the provider's raw text. Task 26b adds contract §10.2.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { loadOpportunityHeader } from "@/lib/grants/writer/contract/extras";
import { parseWriterInput } from "@/lib/grants/writer/contract/packet-v1";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import { Fixture, localAdmin, type Member, superuserExec, superuserQuery } from "../db";

const admin = localAdmin();
const stamp = Date.now();
let fx: Fixture;
let other: Fixture;
let staff: Member;
let stranger: Member;
let stated = 0;
let unstated = 0;
const sql1 = <T>(text: string) => superuserQuery(text)[0] as T;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  other = await Fixture.create(admin);
  staff = await fx.member("staff");
  stranger = await other.member("owner");
  superuserExec(`insert into public.grant_opportunities (source_key, source_id, owner_agency_id, review_state, data_origin, title, opportunity_number,
      funder_name, official_url, source_status, content_hash, award_floor_cents, award_ceiling_cents, cost_sharing, close_date, close_at, close_tz,
      close_time_basis, close_date_text)
    values ('staff', 'header-stated-${stamp}', ${fx.agencyId}, 'approved', 'live', 'Rural broadband grant', 'HDR-2026-01', 'Department of Tests',
            'https://grants.gov/search-results-detail/hdr-${stamp}', 'open', 'h-stated', 5000000, 25000000, true, '2027-03-04', '2027-03-04T22:00:00Z',
            'America/New_York', 'stated', 'March 4, 2027, 5:00 PM Eastern'),
           ('staff', 'header-unstated-${stamp}', ${fx.agencyId}, 'approved', 'live', 'A grant that states nothing', null, null,
            'https://grants.gov/search-results-detail/hdr-none-${stamp}', 'open', 'h-unstated', null, null, null, null, null, null, 'unknown', null)`);
  ({ id: stated } = sql1<{ id: number }>(`select id from public.grant_opportunities where source_id = 'header-stated-${stamp}'`));
  ({ id: unstated } = sql1<{ id: number }>(`select id from public.grant_opportunities where source_id = 'header-unstated-${stamp}'`));
}, 120_000);

afterAll(async () => {
  superuserExec(`delete from public.grant_opportunities where source_id in ('header-stated-${stamp}', 'header-unstated-${stamp}')`);
  await fx?.cleanup();
  await other?.cleanup();
});

it("reads every header field of the grant record under the member's session", async () => {
  const header = await loadOpportunityHeader(staff.client, stated);
  expect(header).toEqual({
    id: stated, title: "Rural broadband grant", opportunityNumber: "HDR-2026-01", funderName: "Department of Tests",
    officialUrl: `https://grants.gov/search-results-detail/hdr-${stamp}`, awardFloorCents: 5000000, awardCeilingCents: 25000000, costSharing: true,
    closeAt: expect.any(String), closeTz: "America/New_York", closeTimeBasis: "stated", closeDateText: "March 4, 2027, 5:00 PM Eastern", dataOrigin: "live",
  });
  expect(new Date(header!.closeAt!).toISOString()).toBe("2027-03-04T22:00:00.000Z");
});

it("passes on null where the funder states nothing", async () => {
  expect(await loadOpportunityHeader(staff.client, unstated)).toEqual({
    id: unstated, title: "A grant that states nothing", opportunityNumber: null, funderName: null,
    officialUrl: `https://grants.gov/search-results-detail/hdr-none-${stamp}`, awardFloorCents: null, awardCeilingCents: null, costSharing: null,
    closeAt: null, closeTz: null, closeTimeBasis: "unknown", closeDateText: null, dataOrigin: "live",
  });
});

it("reads nothing for a member of another agency, or for a grant that does not exist", async () => {
  expect(await loadOpportunityHeader(stranger.client, stated)).toBeNull();
  expect(await loadOpportunityHeader(stranger.client, unstated)).toBeNull();
  expect(await loadOpportunityHeader(staff.client, -1)).toBeNull();
});

it("is field for field the header the take's SQL check compares (private.grant_writer_header)", async () => {
  for (const id of [stated, unstated]) {
    const { h } = sql1<{ h: unknown }>(`select private.grant_writer_header(o) as h from public.grant_opportunities o where o.id = ${id}`);
    expect(h, String(id)).toEqual(await loadOpportunityHeader(staff.client, id));
  }
});

// Task 3 M1: the take stores the parsed input re-serialized (JSON.stringify of parseWriterInput's output), never the provider's raw text
it("the database's refs walk equals refsOf on a parsed input re-serialized, and not on raw JSON that writes an id as -3101.0", () => {
  const raw = readFileSync("tests/fixtures/grants/writer/packets/state-no-rubric.json", "utf8").replace('"id": -3101,', '"id": -3101.0,');
  expect(raw).toContain('"id": -3101.0,');
  const parsed = parseWriterInput(JSON.parse(raw));
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  const want = refsOf(parsed.input).map((r) => ({ ref_key: r.key, text_hash: r.textHash }));
  expect(want).toContainEqual(expect.objectContaining({ ref_key: "fact:-3101" }));
  const walk = (json: string) => {
    if (json.includes("$walk$")) throw new Error("The packet holds the quote tag");
    return superuserQuery(`select r.ref_key, r.text_hash from private.grant_writer_refs_of($walk$${json}$walk$::jsonb) r`);
  };
  expect(walk(JSON.stringify(parsed.input))).toEqual(want);
  const fromRaw = walk(raw);
  expect(fromRaw).toContainEqual(expect.objectContaining({ ref_key: "fact:-3101.0" }));
  expect(fromRaw).not.toEqual(want);
});
