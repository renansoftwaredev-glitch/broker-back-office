import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { DETAILS_MASK, findPlaces, FIND_MASK, liveGoogle, NEARBY_MASK } from "@/lib/business-audit/google";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { MARKER, markerPlace, type PlacesMock, startPlacesMock } from "./mocks/places";

// Audit Task 9 (spec §5.6, §5.7, §5.10, §7, §12): Google's live data through the Places mock (PLACES_BASE_URL), with a member's own session.
// Places values are shown and never written: no table holds a marker value afterwards. Each answered call adds one to the usage meter.
const admin = localAdmin();
let fx: Fixture;
let owner: Member;
let places: PlacesMock;
let clientId = 0;
let demoClient = 0;
let demoFx: Fixture;

async function audit(client: number, placeId: string | null): Promise<number> {
  const company = ok(await admin.from("companies").insert({ client_id: client, name: "Lumen Aesthetics", domain: "lumen.example" }).select("id").single(), "make a company");
  const row = ok(await admin.from("business_audits").insert({ client_id: client, company_id: company.id, url: "https://lumen.example/", pack_key: "med-spa", place_id: placeId, status: "review" })
    .select("id").single(), "make an audit");
  ok(await admin.from("business_audit_checks").insert({ client_id: client, audit_id: row.id, check_key: "search", status: "done", result: { read: [], phones: ["+15125550100"] } }).select("id"), "a search check");
  return row.id;
}
const usage = async (agency: number) =>
  Object.fromEntries(ok(await admin.from("business_audit_usage").select("sku, calls").eq("agency_id", agency), "read usage").map((u) => [u.sku, u.calls]));

beforeAll(async () => {
  places = await startPlacesMock();
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta", pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "make the client").id;
  await fx.ownAccount(clientId);
  owner = await fx.owner();
  demoFx = await Fixture.create(admin);
  ok(await admin.from("agencies").update({ is_demo: true }).eq("id", demoFx.agencyId).select("id"), "make it a demo agency");
  demoClient = ok(await admin.from("clients").insert({ agency_id: demoFx.agencyId, name: "Demo Trifecta", pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "make the demo client").id;
  await demoFx.ownAccount(demoClient);
});
afterAll(async () => {
  await fx?.cleanup();
  await demoFx?.cleanup();
  await places?.close();
});
beforeEach(() => {
  vi.stubEnv("PLACES_BASE_URL", places.url);
  vi.stubEnv("AUDIT_GOOGLE_API_KEY", "places-test-key");
  places.requests.length = 0;
  places.status = null;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("the field masks ask for the Pro and Enterprise fields only, with pageSize, never reviews or photos", async () => {
  const id = await audit(clientId, "ChIJ_lumen");
  places.nearby = [markerPlace("ChIJ_lumen"), ...[1, 2, 3].map((n) => markerPlace(`ChIJ_near_${n}`, { userRatingCount: 900000 + n }))];
  await findPlaces({ supabase: owner.client, clientId }, { name: "Lumen Aesthetics", city: "Austin, TX" });
  const live = await liveGoogle(owner.client, clientId, id);
  expect(places.requests.map((r) => [r.method, r.path, r.mask, r.key])).toEqual([
    ["POST", "/v1/places:searchText", FIND_MASK, true],
    ["GET", "/v1/places/ChIJ_lumen", DETAILS_MASK, true],
    ["POST", "/v1/places:searchText", NEARBY_MASK, true],
  ]);
  expect(places.requests[0]!.body).toEqual({ textQuery: "Lumen Aesthetics, Austin, TX", pageSize: 5 });
  expect(places.requests[2]!.body).toEqual({ textQuery: `med spa near ${MARKER.address}`, pageSize: 4 });
  for (const r of places.requests) expect(r.mask).not.toMatch(/reviews|photos|editorialSummary|maxResultCount/);
  // the prospect is removed from its own nearby list; 3 stay; its phone differs from the site's (a live gap)
  expect(live).toMatchObject({ state: "ok", term: "med spa", place: { name: MARKER.name, reviews: MARKER.reviews } });
  if (live.state !== "ok") throw new Error("no data");
  expect(live.nearby.map((n) => n.id)).toEqual(["ChIJ_near_1", "ChIJ_near_2", "ChIJ_near_3"]);
  expect(live.findings.map((f) => f.key).sort()).toEqual(["profile_phone_mismatch", "reviews_fewer_than_nearby"]);
});

test("each live call adds one to the usage meter for its SKU", async () => {
  const id = await audit(clientId, "ChIJ_meter");
  const before = await usage(fx.agencyId);
  await liveGoogle(owner.client, clientId, id);
  await findPlaces({ supabase: owner.client, clientId }, { name: "Lumen", city: "Austin" });
  const after = await usage(fx.agencyId);
  for (const sku of ["places_details_enterprise", "places_text_search_enterprise", "places_text_search_pro"]) expect((after[sku] ?? 0) - (before[sku] ?? 0), sku).toBe(1);
  // an error answer is billed too, and becomes a code
  places.status = 503;
  expect(await liveGoogle(owner.client, clientId, id)).toEqual({ state: "error", code: "PLACES_HTTP_503" });
  expect((await usage(fx.agencyId)).places_details_enterprise).toBe(after.places_details_enterprise! + 1);
});

test("no Places value is written to any table, and none reaches a log line", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const id = await audit(clientId, "ChIJ_scan");
  await liveGoogle(owner.client, clientId, id);
  await findPlaces({ supabase: owner.client, clientId }, { name: "Lumen", city: "Austin" });
  places.status = 500;
  await liveGoogle(owner.client, clientId, id);
  // every text, varchar and jsonb column of every public table, scanned as the superuser for the marker values
  superuserExec(`do $$ declare r record; hit boolean; begin
    for r in select c.table_name t, c.column_name col from information_schema.columns c join information_schema.tables x
               on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
             where c.table_schema = 'public' and c.data_type in ('text', 'character varying', 'jsonb', 'json', 'ARRAY') loop
      execute format('select exists (select 1 from public.%I where %I::text ~ %L)', r.t, r.col, 'MARKER-|\\m873419\\M|555-0917') into hit;
      if hit then raise exception 'a Places value is in %.%', r.t, r.col; end if;
    end loop; end $$`);
  expect(JSON.stringify(errors.mock.calls)).not.toMatch(/MARKER|873419|555-0917|lumen/i);
  expect(superuserQuery("select 1 as one")).toHaveLength(1);
});

test("a demo agency and an audit with no listing make no call", async () => {
  const demo = await audit(demoClient, "ChIJ_demo");
  const demoOwner = await demoFx.owner();
  expect(await liveGoogle(demoOwner.client, demoClient, demo)).toEqual({ state: "demo" });
  const none = await audit(clientId, null);
  expect(await liveGoogle(owner.client, clientId, none)).toEqual({ state: "no_place" });
  expect(places.requests).toEqual([]);
});

test("without a key or a test override, nothing is called", async () => {
  vi.stubEnv("PLACES_BASE_URL", "");
  vi.stubEnv("AUDIT_GOOGLE_API_KEY", "");
  const id = await audit(clientId, "ChIJ_nokey");
  expect(await liveGoogle(owner.client, clientId, id)).toEqual({ state: "not_set_up" });
  await expect(findPlaces({ supabase: owner.client, clientId }, { name: "Lumen", city: "Austin" })).rejects.toThrow("PLACES_NOT_SET_UP");
  expect(places.requests).toEqual([]);
});
