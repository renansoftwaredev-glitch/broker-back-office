// Task R6a-7 (spec "How a run moves" (Draft: a preview of the pipeline), Screen decision 5; Ruling EN458): the New run preview runs the free
// steps only, on up to 50 of the run's candidates, and writes nothing: no lead, no company, no light audit, no seen key, no count on the run.
// Paid data is not built yet (R6a-9, carry C229), so nothing paid can run. The Tampa fixture's open map data (R6a-2's own row parser), the
// businesses' sites on the site mock (the audit's real reader) and a fake resolver, as the pipeline's own integration test has them: the
// preview's verdicts are the pipeline's for the same day (Cool Breeze and Gulf Air finish, Backflow Pros falls below the bar, the lead-generation
// look waits for a person, Woodlawn refuses our reader).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Dns } from "@/lib/outreach/site/mx";
import { previewRun } from "@/lib/outreach/preview";
import { overtureRowToPlace, type PlaceRecordInput } from "@/lib/outreach/sources/overture";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, ok, superuserExec, superuserQuery } from "./db";
import { overtureRows } from "./mocks/outreach-data";
import { type SiteMock, startSiteMock } from "./mocks/site";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 6);
const AREA = `r6a7-tampa-${stamp}`;
const LICENCE = `CAC18${String(Date.now()).slice(-5)}`;
const MX = new Set(["coolbreeze-ac.example", "gulfairsystems.example", "backflow-pros.example", "tampa--ac-repair.example"]);
const dns: Dns = { resolveMx: async (host) => (MX.has(host) ? [{ exchange: `mx.${host}`, priority: 10 }] : []), resolve4: async () => ["192.0.2.10"], resolve6: async () => [] };
let fx: Fixture;
let site: SiteMock;
let clientId = 0;
let ownerBefore: number | null = null;

const FILLER = "<p>A family business serving homes and offices across the bay area for over twenty years, with licensed technicians and honest prices on every job we take.</p>";
const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="${title}"><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`;
const links = '<p><a href="/contact-us">Contact us</a> <a href="/privacy-policy">Privacy policy</a></p>';
function business(origin: string, home: string) {
  site.pages.set(`${origin}/robots.txt`, { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\n" });
  site.html(`${origin}/`, page("Home", `${home}${FILLER}${links}`));
  site.html(`${origin}/contact-us`, page("Contact", `<h1>Contact</h1>${FILLER}`));
  site.html(`${origin}/privacy-policy`, page("Privacy policy", `<h1>Privacy policy</h1><p>We use cookies to understand how visitors use this site.</p>${FILLER}`));
}
function sites() {
  business("https://www.coolbreeze-ac.example", '<h1>Cool Breeze Air Conditioning</h1><p>Call <a href="tel:+18135550101">(813) 555-0101</a> or write to <a href="mailto:office@coolbreeze-ac.example">office@coolbreeze-ac.example</a>.</p>');
  business("https://gulfairsystems.example", `<h1>Gulf Air Systems</h1><p>Lic. # ${LICENCE.slice(0, 3)} ${LICENCE.slice(3)}. Call <a href="tel:+18135550102">813-555-0102</a>, <a href="sms:+18135550102">text us</a> or
    email <a href="mailto:info@gulfairsystems.example">info@gulfairsystems.example</a>.</p><form><input name="name"><button>Send</button></form>`);
  site.pages.set("https://woodlawnplumbing.example/robots.txt", { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\n" });
  site.pages.set("https://woodlawnplumbing.example/", { status: 403, headers: { "content-type": "text/html" }, body: "<p>Forbidden</p>" });
  business("https://backflow-pros.example", `<h1>Backflow Pros</h1><p>Call <a href="tel:+17275550107">(727) 555-0107</a>, <a href="sms:+17275550107">text us</a>,
    <a href="/book-online">Book online</a> or email <a href="mailto:service@backflow-pros.example">service@backflow-pros.example</a>.</p><form><input name="name"></form>`);
  business("https://tampa--ac-repair.example", `<h1>AC Repair Tampa</h1><p>Call now: <a href="tel:+18135550120">(813) 555-0120</a>,
    <a href="mailto:jobs@tampa--ac-repair.example">jobs@tampa--ac-repair.example</a>.</p><p>Tampa, Brandon, Riverview, Clearwater, Largo, Seminole, Dunedin, Oldsmar,
    Lutz, Wesley Chapel, Valrico, Plant City and nearby.</p>`);
}

const lit = (v: unknown) => (v === null || v === undefined ? "null" : `'${String(v).replaceAll("'", "''")}'`);
function places(area: string, rows: PlaceRecordInput[]) {
  const values = rows.map((r) => `('overture', ${lit(`${r.source_id}-${stamp}`)}, 'r6a7', ${lit(area)}, ${lit(r.name)}, ${lit(r.category)}, ${lit(r.address)}, ${lit(r.city)},
    ${lit(r.state)}, ${lit(r.postal)}, ${lit(r.phone_e164)}, ${lit(r.website)}, ${lit(r.domain)}, ${lit(r.brand)}, ${lit(r.operating_status)})`);
  superuserExec(`insert into private.place_records (source, source_id, release, area, name, category, address, city, state, postal, phone_e164, website, domain, brand,
    operating_status) values ${values.join(", ")}`);
}
const fixtureDay = (): PlaceRecordInput[] => [
  ...overtureRows().map(overtureRowToPlace).filter((r): r is PlaceRecordInput => !("skip" in r)),
  { source_id: "leadgen", name: "Tampa AC Repair Pros", category: "hvac", address: null, city: "Tampa", state: "FL", postal: "33602", phone_e164: "+18135550120",
    website: "https://tampa--ac-repair.example", domain: "tampa--ac-repair.example", emails: [], brand: null, confidence: null, operating_status: null, licence_lines: [] },
  { source_id: "bare", name: "Bare Bones Plumbing", category: "plumbing", address: null, city: null, state: null, postal: null, phone_e164: null, website: null,
    domain: null, emails: [], brand: null, confidence: null, operating_status: null, licence_lines: [] },
];
async function draftRun(area: string, state = "FL", client = clientId): Promise<number> {
  return ok(await admin.from("outbound_runs").insert({
    client_id: client, kind: "prospecting", name: `Preview ${stamp}`, status: "draft", trades: ["hvac", "plumbing"],
    coverage_plan: { areas: [{ key: area, name: "Tampa Bay", state }], current: 0 },
  }).select("id").single(), "make a draft run").id;
}
const count = (sql: string) => Number((superuserQuery(sql) as { n: number }[])[0]!.n);

beforeAll(async () => {
  site = await startSiteMock();
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Funding desk ${stamp}`, pack_key: "ai-agency", pack_version: 1, timezone: "America/New_York" })
    .select("id").single(), "make the client").id;
  await fx.ownAccount(clientId);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  places(AREA, fixtureDay());
  superuserExec(`insert into private.licence_records (state, board, licence_type, licence_number, business_name, trade, expires_on)
    values ('FL', 'dbpr_construction', 'CAC', ${lit(LICENCE)}, 'GULF AIR SYSTEMS, INC.', 'hvac', current_date + 300)`);
}, 60_000);
beforeEach(() => {
  vi.stubEnv("AUDIT_SITE_BASE_URL", site.url);
  site.pages.clear();
  site.asked.length = 0;
  sites();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  superuserExec(`do $$ begin delete from private.place_records where area like ${lit(`r6a7-%-${stamp}`)}; delete from private.licence_records where licence_number = ${lit(LICENCE)}; end $$`);
  if (fx) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await site?.close();
}, 60_000);

test("the preview gives the day's verdicts on the free steps and writes nothing", { timeout: 120_000 }, async () => {
  const runId = await draftRun(AREA);
  const before = { companies: count(`select count(*)::int as n from public.companies where client_id = ${clientId}`) };
  const preview = await previewRun(scopedDb(admin, clientId), runId, { dns });
  expect(preview.candidates).toBe(9);
  expect(preview.finish.map((f) => [f.name, f.strength, f.hook]).sort()).toEqual([
    ["Cool Breeze Air Conditioning", 3, "only_phone"], ["Gulf Air Systems", 3, "no_booking"],
  ]);
  expect(preview.finish.find((f) => f.name === "Gulf Air Systems")).toMatchObject({ trade: "hvac", city: "Clearwater", licensed: true });
  expect(preview.flagged).toBe(1); // the lead-generation look waits in Check these once the run starts
  expect(preview.didnt).toEqual({ chain: 1, no_site: 3, refused_reader: 1, below_tier: 1 });
  expect(preview.unchecked).toBe(0);
  expect(preview.skipped).toBeNull();
  // nothing written: no lead, company, light audit, seen key, or count on the run
  expect(count(`select count(*)::int as n from public.outbound_leads where run_id = ${runId}`)).toBe(0);
  expect(count(`select count(*)::int as n from public.outbound_seen where client_id = ${clientId}`)).toBe(0);
  expect(count(`select count(*)::int as n from public.business_audits where client_id = ${clientId}`)).toBe(0);
  expect(count(`select count(*)::int as n from public.companies where client_id = ${clientId}`)).toBe(before.companies);
  expect(ok(await admin.from("outbound_runs").select("status, find_counts, find_day").eq("id", runId).single(), "the run")).toEqual({ status: "draft", find_counts: {}, find_day: null });
  // the sites were read through the audit's reader, once each
  expect(site.asked.filter((a) => a.url === "https://www.coolbreeze-ac.example/robots.txt")).toHaveLength(1);
});

test("the preview looks at no more than 50 candidates", { timeout: 120_000 }, async () => {
  const area = `r6a7-many-${stamp}`;
  places(area, Array.from({ length: 60 }, (_, i) => ({ source_id: `many${i}`, name: `No Site Air ${i}`, category: "hvac" as const, address: null, city: "Tampa", state: "FL",
    postal: "33602", phone_e164: `+1813555${String(1000 + i)}`, website: null, domain: null, emails: [], brand: null, confidence: null, operating_status: null, licence_lines: [] })));
  const preview = await previewRun(scopedDb(admin, clientId), await draftRun(area), { dns });
  expect(preview.candidates).toBe(50);
  expect(preview.didnt).toEqual({ no_site: 50 });
});

test("a Texas area is not previewed while Texas is off: OB017, and nothing is read", { timeout: 60_000 }, async () => {
  const preview = await previewRun(scopedDb(admin, clientId), await draftRun(`r6a7-tx-${stamp}`, "TX"), { dns });
  expect(preview).toMatchObject({ candidates: 0, skipped: "OB017", finish: [] });
  expect(site.asked).toEqual([]);
});

test("the preview stops at its deadline: what is left is counted as not checked yet, never as a verdict", { timeout: 60_000 }, async () => {
  const preview = await previewRun(scopedDb(admin, clientId), await draftRun(AREA), { dns, deadline: Date.now() });
  expect(preview.candidates).toBe(9);
  expect(preview.finish).toEqual([]);
  expect(preview.unchecked).toBe(9);
  expect(preview.didnt).toEqual({}); // not even the free cleaning: past the deadline nothing is judged
  expect(site.asked).toEqual([]);
});

test("another account's run is refused (OB018: open map data is Trifecta's own account's)", { timeout: 60_000 }, async () => {
  const other = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Client ${stamp}`, pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "a client").id;
  const runId = ok(await admin.from("outbound_runs").insert({ client_id: other, kind: "prospecting", name: "Theirs", trades: ["hvac"], coverage_plan: { areas: [{ key: AREA, name: "Tampa Bay", state: "FL" }], current: 0 } })
    .select("id").single(), "their run").id;
  await expect(previewRun(scopedDb(admin, other), runId, { dns })).rejects.toMatchObject({ code: "OB018" });
});
