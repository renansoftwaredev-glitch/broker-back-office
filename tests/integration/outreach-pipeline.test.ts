// Task R6a-5 (spec "What runs, every weekday", yield gates, "Retention and clean-up"; EN414, EN415, EN416; EN428 C2, C3, C22, C26; Review
// Focus 1 (the pipeline's half) and 5): the finding pipeline end to end against the local database, with the Tampa fixture's open map data
// (tests/fixtures/outreach/overture-tampa.json through R6a-2's own row parser), the businesses' sites on the site mock (the audit's real
// reader, robots.txt and the one-second gap) and a fake resolver: no real site and no real lookup. The light audits' speed checks run in the
// audit worker with no speed service (skipped, as with no key).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { PageResult, Reader } from "@/lib/business-audit/reader";
import { auditServices } from "@/lib/business-audit/services";
import { runAuditWorker, runLightAuditSite, startLightAudit } from "@/lib/business-audit/server";
import { expireJob } from "@/lib/outreach/jobs/expire";
import { findDay, type FindHooks } from "@/lib/outreach/pipeline";
import type { Dns } from "@/lib/outreach/site/mx";
import { overtureRowToPlace, type PlaceRecordInput, type Trade } from "@/lib/outreach/sources/overture";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { overtureRows } from "./mocks/outreach-data";
import { type SiteMock, startSiteMock } from "./mocks/site";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 6);
const AREA = `r6a5-tampa-${stamp}`;
const MONDAY = new Date("2026-10-26T14:00:00Z"); // 10:00 in New York
const TUESDAY = new Date("2026-10-27T14:00:00Z");
const LICENCE = `CAC18${String(Date.now()).slice(-5)}`; // a number no other file's data holds
const MX = new Set(["coolbreeze-ac.example", "gulfairsystems.example", "backflow-pros.example", "tampa--ac-repair.example"]);
const dns: Dns = {
  resolveMx: async (host) => (MX.has(host) ? [{ exchange: `mx.${host}`, priority: 10 }] : []),
  resolve4: async () => ["192.0.2.10"],
  resolve6: async () => [],
};
let fx: Fixture;
let owner: Member;
let site: SiteMock;
let clientId = 0;
let ownerBefore: number | null = null;
const areas: string[] = [AREA];

// ---------------------------------------------------------------- the businesses' sites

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
  // only a phone: no booking, no form, no chat (tier 3, only_phone)
  business("https://www.coolbreeze-ac.example", '<h1>Cool Breeze Air Conditioning</h1><p>Call <a href="tel:+18135550101">(813) 555-0101</a> or write to <a href="mailto:office@coolbreeze-ac.example">office@coolbreeze-ac.example</a>.</p>');
  // its licence on the site, a form and a text link, no booking (tier 3, no_booking)
  business("https://gulfairsystems.example", `<h1>Gulf Air Systems</h1><p>Lic. # ${LICENCE.slice(0, 3)} ${LICENCE.slice(3)}. Call <a href="tel:+18135550102">813-555-0102</a>, <a href="sms:+18135550102">text us</a> or
    email <a href="mailto:info@gulfairsystems.example">info@gulfairsystems.example</a>.</p><form><input name="name"><button>Send</button></form>`);
  // a refusing site: phone-only, asked once
  site.pages.set("https://woodlawnplumbing.example/robots.txt", { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\n" });
  site.pages.set("https://woodlawnplumbing.example/", { status: 403, headers: { "content-type": "text/html" }, body: "<p>Forbidden</p>" });
  // books online, a form and a text link: no automatic tier above 1
  business("https://backflow-pros.example", `<h1>Backflow Pros</h1><p>Call <a href="tel:+17275550107">(727) 555-0107</a>, <a href="sms:+17275550107">text us</a>,
    <a href="/book-online">Book online</a> or email <a href="mailto:service@backflow-pros.example">service@backflow-pros.example</a>.</p><form><input name="name"></form>`);
  // a lead-generation look: a keyword domain, no licence number, a long list of cities
  business("https://tampa--ac-repair.example", `<h1>AC Repair Tampa</h1><p>Call now: <a href="tel:+18135550120">(813) 555-0120</a>,
    <a href="mailto:jobs@tampa--ac-repair.example">jobs@tampa--ac-repair.example</a>.</p><p>Tampa, Brandon, Riverview, Clearwater, Largo, Seminole, Dunedin, Oldsmar,
    Lutz, Wesley Chapel, Valrico, Plant City and nearby.</p>`);
}

// ---------------------------------------------------------------- data

const lit = (v: unknown) => (v === null || v === undefined ? "null" : `'${String(v).replaceAll("'", "''")}'`);
function places(area: string, rows: PlaceRecordInput[]) {
  const values = rows.map((r) => `('overture', ${lit(`${r.source_id}-${stamp}`)}, 'r6a5', ${lit(area)}, ${lit(r.name)}, ${lit(r.category)}, ${lit(r.address)}, ${lit(r.city)},
    ${lit(r.state)}, ${lit(r.postal)}, ${lit(r.phone_e164)}, ${lit(r.website)}, ${lit(r.domain)}, ${lit(r.brand)}, ${lit(r.operating_status)})`);
  superuserExec(`insert into private.place_records (source, source_id, release, area, name, category, address, city, state, postal, phone_e164, website, domain, brand,
    operating_status) values ${values.join(", ")}`);
}
const fixtureDay = (): PlaceRecordInput[] => [
  ...overtureRows().map(overtureRowToPlace).filter((r): r is PlaceRecordInput => !("skip" in r)),
  { source_id: "leadgen", name: "Tampa AC Repair Pros", category: "hvac", address: null, city: "Tampa", state: "FL", postal: "33602", phone_e164: "+18135550120",
    website: "https://tampa--ac-repair.example", domain: "tampa--ac-repair.example", emails: [], brand: null, confidence: null, operating_status: null, licence_lines: [] },
  // Review Focus 1: a stored row with almost every field missing
  { source_id: "bare", name: "Bare Bones Plumbing", category: "plumbing", address: null, city: null, state: null, postal: null, phone_e164: null, website: null,
    domain: null, emails: [], brand: null, confidence: null, operating_status: null, licence_lines: [] },
];
async function run(name: string, area: string, state = "FL", extra: Record<string, unknown> = {}, client = clientId) {
  return ok(await admin.from("outbound_runs").insert({
    client_id: client, kind: "prospecting", name, status: "running", trades: ["hvac", "plumbing"], weekly_target: 36,
    coverage_plan: { areas: [{ key: area, name: "Tampa Bay", state }], current: 0 }, ...extra,
  } as never).select("id").single(), "make a run").id as number;
}
const leads = async (runId: number) =>
  (ok(await admin.from("outbound_leads").select("id, state, reason, strength, tier, email, audit_id, company_id, companies!outbound_leads_client_id_company_id_fkey(name)")
    .eq("run_id", runId).order("id"), "read the leads") as unknown as { id: number; state: string; reason: string | null; strength: number | null; tier: string | null;
      email: string | null; audit_id: number | null; company_id: number; companies: { name: string } }[]);
const byName = (rows: Awaited<ReturnType<typeof leads>>) => Object.fromEntries(rows.map((l) => [l.companies.name, l]));
// the audit worker until nothing is left: the light audits' speed checks (no speed service: skipped)
async function worker() {
  for (let i = 0; i < 20; i++) {
    const { claimed } = await runAuditWorker({ admin, services: { reader: auditServices().reader, speed: null, answers: null }, budgetMs: 30_000 });
    if (claimed === 0) return;
  }
}
const hooks = (extra: FindHooks = {}): FindHooks => ({ dns, ...extra });
// fix round 1 (EN448): a business of a test's own area, with its own site (only a phone, so tier 3 only_phone; an address on its domain
// unless `mail` is null; `extra` adds to its home page); its address's domain has a mail exchanger unless `mx` is false
const place = (sourceId: string, name: string, host: string | null, phone: string, over: Partial<PlaceRecordInput> = {}): PlaceRecordInput => ({
  source_id: sourceId, name, category: "hvac" as Trade, address: null, city: "Sarasota", state: "FL", postal: "34230", phone_e164: phone, website: host ? `https://${host}` : null,
  domain: host, emails: [], brand: null, confidence: null, operating_status: null, licence_lines: [], ...over,
});
function ownSite(host: string, phone: string, { mail = `office@${host}`, extra = "", mx = true }: { mail?: string | null; extra?: string; mx?: boolean } = {}) {
  business(`https://${host}`, `<h1>${host}</h1><p>Call <a href="tel:${phone}">${phone}</a>${mail ? ` or write to <a href="mailto:${mail}">${mail}</a>` : ""}.</p>${extra}`);
  if (mail && mx) MX.add(mail.split("@")[1]!);
}
// the seen ledger's keys of a domain (a business cut short is never in it)
const seen = (domain: string) => Number((superuserQuery(`select count(*)::int as n from public.outbound_seen where client_id = ${clientId} and key_kind = 'domain'
  and key_hash = private.outbound_seen_hash('domain', ${lit(domain)})`) as { n: number }[])[0]!.n);
const placeId = (sourceId: string) => Number((superuserQuery(`select id from private.place_records where source_id = ${lit(`${sourceId}-${stamp}`)}`) as { id: number }[])[0]!.id);
// the site mock's reader, with some addresses answered as the reader answers a request whose turn came after the caller's deadline
function deferring(deferred: Set<string>, before?: (url: string) => Promise<void> | void): Reader {
  const real = auditServices().reader;
  return {
    robots: (origin, notAfter) => real.robots(origin, notAfter),
    page: async (url, notAfter): Promise<PageResult> => {
      await before?.(url);
      if (!deferred.has(url)) return real.page(url, notAfter);
      return { url, final_url: url, status: 0, fetched_at: new Date().toISOString(), html: null, sha256: null, hsts: false, code: "READER_DEFERRED" };
    },
  };
}

beforeAll(async () => {
  site = await startSiteMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Trifecta ${stamp}`, pack_key: "ai-agency", pack_version: 1, timezone: "America/New_York" })
    .select("id").single(), "make the client").id;
  await fx.ownAccount(clientId);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull(); // Trifecta's agency, for this file
  places(AREA, fixtureDay());
  superuserExec(`insert into private.licence_records (state, board, licence_type, licence_number, business_name, trade, expires_on)
    values ('FL', 'dbpr_construction', 'CAC', ${lit(LICENCE)}, 'GULF AIR SYSTEMS, INC.', 'hvac', current_date + 300)`);
}, 60_000);
beforeEach(() => {
  vi.stubEnv("AUDIT_SITE_BASE_URL", site.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  site.pages.clear();
  site.asked.length = 0;
  sites();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  superuserExec(`do $$ begin delete from private.place_records where area in (${areas.map(lit).join(", ")}); delete from private.licence_records where licence_number = ${lit(LICENCE)}; end $$`);
  if (fx) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull(); // the demo agency again
  await fx?.cleanup();
  await site?.close();
}, 60_000);

let tampa = 0;
const drafted: number[] = [];
const draftFirstEmail = vi.fn(async (_db: unknown, leadId: number) => void drafted.push(leadId));

test("a Tampa fixture day produces finished leads with facts and a light audit each; findDay survives rows with missing fields", { timeout: 180_000 }, async () => {
  tampa = await run("Tampa Bay", AREA);
  const db = scopedDb(admin, clientId);
  const first = await findDay(db, tampa, MONDAY, hooks({ draftFirstEmail }));
  expect(first).toMatchObject({ pulled: 9, finished: 0, gate: "ok" });
  expect(Object.fromEntries(Object.entries(first.didntMakeIt).filter(([, n]) => n > 0))).toEqual({ chain: 1, no_site: 3, refused_reader: 1 });
  let rows = byName(await leads(tampa));
  expect(Object.fromEntries(Object.entries(rows).map(([n, l]) => [n, l.state]))).toEqual({
    "Cool Breeze Air Conditioning": "finding", "Gulf Air Systems": "finding", "Backflow Pros": "finding", "Tampa AC Repair Pros": "check",
    "Woodlawn Plumbing": "skipped", // I3: a site that refuses our reader waits as a phone-only lead
  });
  expect(rows["Tampa AC Repair Pros"]!.audit_id).toBeNull(); // a person looks first
  expect(rows["Woodlawn Plumbing"]!.audit_id).toBeNull(); // never read, never audited
  const woodlawn = ok(await admin.from("lead_facts").select("kind, value, source_kind").eq("lead_id", rows["Woodlawn Plumbing"]!.id).order("kind"), "the phone-only lead's facts") as { kind: string; value: Record<string, unknown>; source_kind: string }[];
  expect(woodlawn.map((f) => `${f.kind}:${f.source_kind}`)).toEqual(["area:overture", "location:overture", "phone:overture", "trade:overture"]);
  expect(woodlawn.find((f) => f.kind === "phone")!.value).toMatchObject({ phone: "+17275550106" });
  // review m9: the finder and the light audit read each site through one reader: its robots.txt asked once, never under another name
  expect(site.asked.filter((a) => a.url === "https://www.coolbreeze-ac.example/robots.txt")).toHaveLength(1);
  expect(site.asked.filter((a) => a.url.startsWith("https://woodlawnplumbing.example")).map((a) => a.url)).toEqual(["https://woodlawnplumbing.example/robots.txt", "https://woodlawnplumbing.example/"]);
  expect(new Set(site.asked.map((a) => a.agent.split("/")[0]))).toEqual(new Set(["TrifectaAuditBot"]));

  // the speed checks, then the verdicts; Cool Breeze's findings are made 40 days old first, so it is checked again before it can finish
  await worker();
  superuserExec(`update public.business_audit_findings set measured_at = now() - interval '40 days' where audit_id = ${rows["Cool Breeze Air Conditioning"]!.audit_id}`);
  const second = await findDay(db, tampa, MONDAY, hooks({ draftFirstEmail }));
  expect(second).toMatchObject({ pulled: 0, finished: 1 });
  expect(Object.fromEntries(Object.entries(second.didntMakeIt).filter(([, n]) => n > 0))).toEqual({ below_tier: 1 });
  const stale = rows["Cool Breeze Air Conditioning"]!.audit_id;
  rows = byName(await leads(tampa));
  expect(rows["Cool Breeze Air Conditioning"]).toMatchObject({ state: "finding" });
  expect(rows["Cool Breeze Air Conditioning"]!.audit_id).not.toBe(stale); // a new light audit
  await worker();
  const third = await findDay(db, tampa, MONDAY, hooks({ draftFirstEmail }));
  expect(third).toMatchObject({ pulled: 0, finished: 1 });
  rows = byName(await leads(tampa));
  expect(Object.fromEntries(Object.entries(rows).map(([n, l]) => [n, `${l.state}:${l.strength}:${l.tier}:${l.reason ?? "-"}:${l.email ?? "-"}`]))).toEqual({
    "Cool Breeze Air Conditioning": "ready:3:only_phone:-:office@coolbreeze-ac.example",
    "Gulf Air Systems": "ready:3:no_booking:-:info@gulfairsystems.example",
    "Backflow Pros": "skipped:1:fits:below_tier:-", // m9: a system skip keeps no address
    "Tampa AC Repair Pros": "check:null:null:-:jobs@tampa--ac-repair.example",
    "Woodlawn Plumbing": "skipped:null:null:refused_reader:-",
  });

  // each finished lead: its facts (a published main line among them, R6a-6), a light audit, its signals
  for (const name of ["Cool Breeze Air Conditioning", "Gulf Air Systems"]) {
    const lead = rows[name]!;
    const facts = ok(await admin.from("lead_facts").select("kind, value, source_kind").eq("lead_id", lead.id).order("kind"), "the facts") as { kind: string; value: Record<string, unknown>; source_kind: string }[];
    expect(facts.map((f) => `${f.kind}:${f.source_kind}`)).toEqual(expect.arrayContaining(["area:overture", "email_found:site", "location:overture", "phone:overture", "trade:overture", "website:site"]));
    expect(facts.find((f) => f.kind === "area")!.value).toMatchObject({ key: AREA, name: "Tampa Bay" });
    const audit = ok(await admin.from("business_audits").select("mode, status, company_id").eq("id", lead.audit_id!).single(), "its audit");
    expect(audit).toEqual({ mode: "light", status: "auto_done", company_id: lead.company_id });
    const signals = ok(await admin.from("lead_signals").select("kind, strength").eq("lead_id", lead.id), "its signals") as { kind: string; strength: number }[];
    expect(signals.map((s) => s.kind)).toContain("no_online_booking");
  }
  const gulf = ok(await admin.from("lead_facts").select("value").eq("lead_id", rows["Gulf Air Systems"]!.id).eq("kind", "licence").single(), "Gulf's licence").value;
  expect(gulf).toMatchObject({ label: "Licensed", number: LICENCE, board: "dbpr_construction" });
  expect(ok(await admin.from("companies").select("id").eq("client_id", clientId).in("id", Object.values(rows).map((l) => l.company_id)), "the finder's companies")).toHaveLength(5);
  expect((await admin.from("outbound_leads").select("company_created_by_finder").eq("run_id", tampa)).data!.every((l) => l.company_created_by_finder)).toBe(true);

  // a draftFirstEmail hook, when given, is called once per finished lead
  expect(drafted.sort()).toEqual([rows["Cool Breeze Air Conditioning"]!.id, rows["Gulf Air Systems"]!.id].sort());
  await findDay(db, tampa, MONDAY, hooks({ draftFirstEmail }));
  expect(draftFirstEmail).toHaveBeenCalledTimes(2);

  // the day's funnel, as the run keeps it (the report's)
  const saved = ok(await admin.from("outbound_runs").select("find_counts, find_day, find_left, yield_gate").eq("id", tampa).single(), "the run");
  const counts = saved.find_counts as Record<string, unknown>;
  console.log("R6a-5 fixture day funnel", JSON.stringify(counts));
  // m6: the day's pull in its own columns, the run's totals for the gate
  expect(saved).toMatchObject({ find_day: "2026-10-26", find_left: 0 });
  expect(Object.keys(counts)).not.toContain("left");
  expect(counts).toMatchObject({ total: { candidates: 9, qualified: 2, addressed: 2, finished: 2 } });
  expect(counts).toMatchObject({ today: { day: "2026-10-26", pulled: 9, finished: 2, didnt: { chain: 1, no_site: 3, refused_reader: 1, below_tier: 1 } },
    areas: { [AREA]: { candidates: 9, qualified: 2, addressed: 2, finished: 2 } } });
});

test("a kept lead from Check these gets its light audit and is qualified", { timeout: 120_000 }, async () => {
  const db = scopedDb(admin, clientId);
  const check = (await leads(tampa)).find((l) => l.state === "check")!;
  ok(await admin.from("outbound_leads").update({ state: "kept" }).eq("id", check.id).select("id"), "keep it");
  await findDay(db, tampa, MONDAY, hooks());
  const kept = (await leads(tampa)).find((l) => l.id === check.id)!;
  expect(kept.state).toBe("finding");
  expect(kept.audit_id).not.toBeNull();
  await worker();
  await findDay(db, tampa, MONDAY, hooks());
  expect((await leads(tampa)).find((l) => l.id === check.id)).toMatchObject({ state: "ready", tier: "only_phone", strength: 3 });
});

test("a skipped lead does not return the next day", { timeout: 60_000 }, async () => {
  const db = scopedDb(admin, clientId);
  const gulf = (await leads(tampa)).find((l) => l.companies.name === "Gulf Air Systems")!;
  const decided = await owner.client.rpc("outbound_lead_decide", { p_client_id: clientId, p_lead_id: gulf.id, p_decision: "skip", p_reason: "not_our_kind",
    p_note: null as unknown as string, p_licence_board: null as unknown as string, p_licence_number: null as unknown as string });
  expect(decided.error).toBeNull();
  const before = (await leads(tampa)).length;
  const next = await findDay(db, tampa, TUESDAY, hooks());
  expect(next.pulled).toBe(0); // every business of the area is seen: none is checked or offered again
  expect((await leads(tampa)).length).toBe(before);
  expect(ok(await admin.from("outbound_runs").select("coverage_plan").eq("id", tampa).single(), "the plan").coverage_plan).toMatchObject({ current: 1, warn: true });
  const told = ok(await admin.from("notifications").select("text").eq("client_id", clientId).eq("user_id", owner.id), "the owner's alerts").map((n) => n.text);
  expect(told).toContain("The run Tampa Bay has used up every area in its plan. Add areas or trades to this run.");
});

test("two concurrent findDay calls create each lead once", { timeout: 120_000 }, async () => {
  const area = `r6a5-two-${stamp}`;
  areas.push(area);
  places(area, fixtureDay().filter((r) => ["Gulf Air Systems", "Backflow Pros", "Woodlawn Plumbing"].includes(r.name)));
  // another own account of Trifecta's agency, whose seen ledger is still empty
  const second = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Trifecta two ${stamp}`, pack_key: "ai-agency", pack_version: 1,
    timezone: "America/New_York" }).select("id").single(), "make the second account").id;
  await fx.ownAccount(second);
  const one = await run("Two at once", area, "FL", {}, second);
  const other = await run("Same area", area, "FL", {}, second);
  const db = scopedDb(admin, second);
  const results = await Promise.all([findDay(db, one, MONDAY, hooks()), findDay(db, one, MONDAY, hooks()), findDay(db, other, MONDAY, hooks())]);
  expect(results.filter((r) => r.pulled === 0).length).toBeGreaterThanOrEqual(1); // the second call on one run waits for the lease
  const all = [...(await leads(one)), ...(await leads(other))];
  expect(all.map((l) => l.companies.name).sort()).toEqual(["Backflow Pros", "Gulf Air Systems", "Woodlawn Plumbing"]); // once each, across both runs
  const audits = ok(await admin.from("business_audits").select("company_id").in("company_id", all.map((l) => l.company_id)), "their audits");
  expect(audits).toHaveLength(2); // one light audit each
});

// Fix round 1 (EN448, review m12): while the Texas area waits, the plan's later areas are pulled; the plan does not move past it.
test("a Texas area is skipped with the OB017 reason while off, and the plan's later areas are pulled meanwhile", { timeout: 60_000 }, async () => {
  const area = `r6a5-tx-${stamp}`;
  const later = `r6a5-after-tx-${stamp}`;
  areas.push(area, later);
  places(area, [{ ...fixtureDay()[0]!, source_id: "tx", name: "Lone Star Air", state: "TX", website: "https://lonestar.example", domain: "lonestar.example", phone_e164: "+17135550109" }]);
  places(later, [place("after-tx", "Pasco Pipes", null, "+19415550190", { category: "plumbing", city: "Dade City", postal: "33523" })]); // no site
  const texas = await run("Houston", area, "TX", { coverage_plan: { areas: [{ key: area, name: "Houston", state: "TX" }, { key: later, name: "Pasco", state: "FL" }], current: 0 } });
  const day = await findDay(scopedDb(admin, clientId), texas, MONDAY, hooks());
  expect(day).toMatchObject({ pulled: 1, skipped: "OB017", didntMakeIt: expect.objectContaining({ no_site: 1 }) });
  const saved = ok(await admin.from("outbound_runs").select("find_counts, coverage_plan").eq("id", texas).single(), "the run");
  expect(saved.find_counts).toMatchObject({ skipped: "OB017" });
  expect(saved.coverage_plan).toMatchObject({ current: 0 }); // the Texas area waits as the current one
  expect(site.asked).toEqual([]); // no Texas site read
});

test("the yield gate trips at 7 sendable per 100 candidates and sets the notice", { timeout: 60_000 }, async () => {
  const area = `r6a5-gate-${stamp}`;
  areas.push(area);
  places(area, [{ ...fixtureDay().find((r) => r.name === "Bare Bones Plumbing")!, source_id: "gate", name: "Gate Test Plumbing" }]); // no site
  // m6: the 99 were counted in an area a person has since removed from the plan: its own counts go, the run's totals keep them
  const gone = `r6a5-gone-${stamp}`;
  const gate = await run("Gate", area, "FL", { find_counts: { areas: { [gone]: { candidates: 99, qualified: 7, addressed: 7, finished: 7, didnt: { no_site: 92 } } } } });
  const day = await findDay(scopedDb(admin, clientId), gate, MONDAY, hooks());
  expect(day).toMatchObject({ pulled: 1, gate: "low_yield", didntMakeIt: expect.objectContaining({ no_site: 1 }) }); // 7 of 100
  const saved = ok(await admin.from("outbound_runs").select("yield_gate, find_counts").eq("id", gate).single(), "the run");
  expect(saved.yield_gate).toBe("low_yield");
  expect(Object.keys((saved.find_counts as { areas: object }).areas)).toEqual([area]);
  expect(saved.find_counts).toMatchObject({ total: { candidates: 100, finished: 7, didnt: { no_site: 93 } } });
  const told = ok(await admin.from("notifications").select("text, link").eq("client_id", clientId).eq("user_id", owner.id).like("text", "Free sources%"), "the alert");
  expect(told).toEqual([{ text: "Free sources are running low for the run Gate: few new businesses make it. Add areas or trades, or turn on paid contact data.",
    link: `/clients/${clientId}/prospecting/runs/${gate}` }]);
});

test("expire deletes a 91-day-old uncontacted lead and its finder-created company, keeps a company with a deal, and keeps every block", { timeout: 60_000 }, async () => {
  const rows = byName(await leads(tampa));
  const old = rows["Backflow Pros"]!; // never contacted
  const dealt = rows["Cool Breeze Air Conditioning"]!;
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: `p-${stamp}`, name: "Sales" }).select("id").single(), "a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "new", name: "New" }).select("id").single(), "a stage").id;
  ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, name: "A deal", company_id: dealt.company_id }).select("id"), "a deal");
  expect((await owner.client.rpc("outbound_block_add", { p_client_id: clientId, p_kind: "email", p_value: `stop-${stamp}@backflow-pros.example` })).error).toBeNull();
  const blocks = () => Number((superuserQuery("select count(*)::int as n from private.outreach_blocks") as { n: number }[])[0]!.n);
  const blocksBefore = blocks();
  ok(await admin.from("outbound_leads").update({ expires_at: new Date(Date.now() - 86_400_000).toISOString() }).in("id", [old.id, dealt.id]).select("id"), "91 days on");

  expect(await expireJob.due(new Date("2026-10-27T03:15:00Z"), admin)).toBe(true);
  expect(await expireJob.due(new Date("2026-10-27T03:16:00Z"), admin)).toBe(true); // m7: the whole hour, so a late minute never skips a day
  expect(await expireJob.due(new Date("2026-10-27T04:15:00Z"), admin)).toBe(false);
  const report = await expireJob.run(admin, new Date(), Date.now() + 60_000);
  expect((report as { deleted: number }).deleted).toBeGreaterThanOrEqual(2);
  const left = (await leads(tampa)).map((l) => l.id);
  expect(left).not.toContain(old.id);
  expect(left).not.toContain(dealt.id);
  expect(ok(await admin.from("companies").select("id").in("id", [old.company_id, dealt.company_id]), "the companies").map((c) => c.id)).toEqual([dealt.company_id]);
  expect(ok(await admin.from("business_audits").select("id").eq("company_id", old.company_id), "the expired one's light audits")).toEqual([]);
  expect(ok(await admin.from("lead_facts").select("id").eq("lead_id", old.id), "its facts")).toEqual([]);
  expect(blocks()).toBe(blocksBefore);
});

// ---------------------------------------------------------------- fix round 1 (Ruling EN448; review task-r6a-5-review.md)

// I4, I3, m13: the address gates. A qualified business whose site carries a no-transfer notice for email, whose address's domain has no mail
// exchanger, or that shows no address stays out of Ready with its reason and keeps its strength (the notice one waits as a phone-only lead);
// a name with a word outreach never uses is cleaned out before any read; a lead-generation look that cannot finish counts as lead-gen; a
// person's skip in Check these counts with Didn't make it.
test("the address gates keep qualified leads without a usable address out of Ready, each with its reason", { timeout: 180_000 }, async () => {
  const area = `r6a5-gates-${stamp}`;
  areas.push(area);
  places(area, [
    place("notice", "Notice Air", "notice-air.example", "+19415550201"),
    place("nomx", "Dry Well Air", "drywell-air.example", "+19415550202", { postal: "34231" }),
    place("quiet", "Quiet Air", "quiet-air.example", "+19415550203", { postal: "34232" }),
    place("word", "Profit Plumbing", "profit-plumbing.example", "+19415550204", { category: "plumbing", postal: "34233" }),
    place("lg", "Sarasota AC Repair", "sarasota--ac-repair.example", "+19415550205", { postal: "34234" }),
    place("lg2", "Venice AC Repair", "venice--ac-repair.example", "+19415550206", { city: "Venice", postal: "34285" }),
  ]);
  ownSite("notice-air.example", "+19415550201");
  site.html("https://notice-air.example/privacy-policy", page("Privacy policy", `<h1>Privacy policy</h1><p>We will never share or sell your email address or any other personal information to anyone.</p>${FILLER}`));
  ownSite("drywell-air.example", "+19415550202", { mx: false });
  ownSite("quiet-air.example", "+19415550203", { mail: null });
  ownSite("profit-plumbing.example", "+19415550204");
  ownSite("sarasota--ac-repair.example", "+19415550205", { mail: null });
  ownSite("venice--ac-repair.example", "+19415550206");
  const gates = await run("Gates", area);
  const db = scopedDb(admin, clientId);
  const first = await findDay(db, gates, MONDAY, hooks());
  expect(Object.fromEntries(Object.entries(first.didntMakeIt).filter(([, n]) => n > 0))).toEqual({ restricted_word: 1, lead_gen: 1 });
  expect(site.asked.filter((a) => a.url.includes("profit-plumbing"))).toEqual([]); // cleaned out before any read
  await worker();
  await findDay(db, gates, MONDAY, hooks());
  const rows = byName(await leads(gates));
  expect(Object.fromEntries(Object.entries(rows).map(([n, l]) => [n, `${l.state}:${l.strength}:${l.tier}:${l.reason ?? "-"}:${l.email ?? "-"}`]))).toEqual({
    "Notice Air": "skipped:3:only_phone:notice:-",
    "Dry Well Air": "skipped:3:only_phone:no_mx:-",
    "Quiet Air": "skipped:3:only_phone:no_address:-",
    "Venice AC Repair": "check:null:null:-:office@venice--ac-repair.example",
  });
  // a person skips the one in Check these: it counts with Didn't make it, and in the gate
  expect((await owner.client.rpc("outbound_lead_decide", { p_client_id: clientId, p_lead_id: rows["Venice AC Repair"]!.id, p_decision: "skip", p_reason: "wrong_or_leadgen_site",
    p_note: null as unknown as string, p_licence_board: null as unknown as string, p_licence_number: null as unknown as string })).error).toBeNull();
  await findDay(db, gates, MONDAY, hooks());
  expect(ok(await admin.from("outbound_runs").select("find_counts").eq("id", gates).single(), "the run").find_counts).toMatchObject({
    by_person: 1, areas: { [area]: { candidates: 6, qualified: 3, addressed: 0, finished: 0, didnt: { notice: 1, no_mx: 1, no_address: 1, restricted_word: 1, lead_gen: 1 } } },
  });
});

// I2: a platform's page (Facebook here) is never a business's site or identity: a business with only one has no site, and a business whose
// records also hold its own site is read there.
test("a platform page is never a business's site: no site alone, its own site when another of its records has one", { timeout: 120_000 }, async () => {
  const area = `r6a5-platform-${stamp}`;
  areas.push(area);
  places(area, [
    place("fb1", "Page Only Air", "facebook.com", "+19415550801", { website: "https://www.facebook.com", city: "Tampa", postal: "33602" }),
    place("fb2", "Both Ways Air", "facebook.com", "+19415550802", { website: "https://www.facebook.com", city: "Tampa", postal: "33603", address: "1 Main St" }),
    place("own2", "Both Ways Air", "bothways-air.example", "+19415550802", { postal: "34236" }),
    // fix round 2 (EN451, M5): every shared host's origin is no site, a Google Site's origin and a link page included
    place("link", "Link Only Air", "linktr.ee", "+19415550803", { website: "https://linktr.ee", postal: "34237" }),
    place("gsite", "Google Site Air", "sites.google.com", "+19415550804", { website: "https://sites.google.com", postal: "34238" }),
  ]);
  ownSite("bothways-air.example", "+19415550802");
  site.html("https://sites.google.com/", page("Google Sites", `<p>Call <a href="tel:+19415550804">941-555-0804</a></p>${FILLER}`));
  const platform = await run("Platform", area);
  const db = scopedDb(admin, clientId);
  const day = await findDay(db, platform, MONDAY, hooks());
  expect(day).toMatchObject({ pulled: 4, didntMakeIt: expect.objectContaining({ no_site: 3, dead_site: 0, wrong_site: 0 }) });
  expect((await leads(platform)).map((l) => l.companies.name)).toEqual(["Both Ways Air"]);
  expect(site.asked.filter((a) => /facebook|linktr|sites\.google/.test(a.url))).toEqual([]);
  // M4: the first Facebook-only business left no Facebook key in the seen ledger, so another one found later is still checked
  expect(seen("facebook.com")).toBe(0);
  places(area, [place("fb3", "Page Three Air", "facebook.com", "+19415550805", { website: "https://www.facebook.com", postal: "34239" })]);
  ok(await admin.from("outbound_runs").update({ coverage_plan: { areas: [{ key: area, name: "Tampa Bay", state: "FL" }], current: 0 }, find_left: 5 } as never)
    .eq("id", platform).select("id"), "the area again"); // the first call used the area up
  expect(await findDay(db, platform, MONDAY, hooks())).toMatchObject({ pulled: 1, didntMakeIt: expect.objectContaining({ no_site: 1 }) });
});

// N3 (I2 across batches): a business whose no-site or platform record comes before its own-site record, in another batch, is read at its
// own site: the candidates bring each record's unseen twins (the same number, the same own domain).
test("a business's records in different batches settle together: its own site is read, never hidden by its no-site or platform record", { timeout: 120_000 }, async () => {
  const area = `r6a5-split-${stamp}`;
  areas.push(area);
  places(area, [
    place("split1", "Split Air", null, "+19415551001"),
    place("split2", "Split Page Air", "facebook.com", "+19415551002", { website: "https://www.facebook.com", postal: "34231" }),
    place("split3", "Split Air", "split-air.example", "+19415551001", { postal: "34232" }),
    place("split4", "Split Page Air", "splitpage-air.example", "+19415551002", { postal: "34233" }),
  ]);
  ownSite("split-air.example", "+19415551001");
  ownSite("splitpage-air.example", "+19415551002");
  // two candidates a batch: the first two records only, without their twins, under the old reading
  const split = await run("Split", area, "FL", { find_day: "2026-10-26", find_left: 2 });
  const day = await findDay(scopedDb(admin, clientId), split, MONDAY, hooks());
  expect(day).toMatchObject({ pulled: 2, didntMakeIt: expect.objectContaining({ no_site: 0 }) });
  const rows = await leads(split);
  expect(rows.map((l) => `${l.companies.name}:${l.state}`).sort()).toEqual(["Split Air:finding", "Split Page Air:finding"]);
  const websites = ok(await admin.from("lead_facts").select("value").in("lead_id", rows.map((l) => l.id)).eq("kind", "website"), "their websites")
    .map((f) => (f.value as { url: string }).url).sort();
  expect(websites).toEqual(["https://split-air.example/", "https://splitpage-air.example/"]);
});

// N2: an area that runs out in any call of the day moves the plan to the next area, whose supply is counted again first, and the next area
// is pulled in the same call (spec step 12).
test("an area that runs out after the day's first call moves the plan to the next area, which is pulled", { timeout: 60_000 }, async () => {
  const first = `r6a5-n2a-${stamp}`;
  const next = `r6a5-n2b-${stamp}`;
  areas.push(first, next);
  places(first, [place("n2a", "First Pipes", null, "+19415551101", { category: "plumbing" })]); // no site
  places(next, [place("n2b", "Second Pipes", null, "+19415551102", { category: "plumbing", postal: "34231" })]);
  const two = await run("Two areas", first, "FL", {
    find_day: "2026-10-26", find_left: 5,
    coverage_plan: { areas: [{ key: first, name: "First", state: "FL" }, { key: next, name: "Next", state: "FL" }], current: 0 },
  });
  const day = await findDay(scopedDb(admin, clientId), two, MONDAY, hooks());
  expect(day).toMatchObject({ pulled: 2, didntMakeIt: expect.objectContaining({ no_site: 2 }) });
  expect(ok(await admin.from("outbound_runs").select("coverage_plan").eq("id", two).single(), "the run").coverage_plan).toMatchObject({ current: 2 });
});

// m2: the current area by its key: a person who removes an area before it never moves the work onto the next one, and the plan still
// moves on to the area after it when it runs out.
test("a person's edit of the areas before the current one never moves the work", { timeout: 60_000 }, async () => {
  const keys = ["k1", "k2", "k3"].map((k) => `r6a5-m2${k}-${stamp}`);
  areas.push(...keys);
  keys.forEach((key, i) => places(key, [place(`m2${i}`, `Edit Pipes ${i}`, null, `+1941555120${i}`, { category: "plumbing", postal: `3427${i}` })]));
  const edited = await run("Edited", keys[0]!, "FL", { coverage_plan: { areas: keys.map((key, i) => ({ key, name: `Area ${i}`, state: "FL" })), current: 0 } });
  const db = scopedDb(admin, clientId);
  expect((await db.rpc("outbound_run_plan_set", { p_run_id: edited, p_area_key: keys[1]!, p_warn: false })).error).toBeNull(); // the plan moves to the second area
  const plan = ok(await admin.from("outbound_runs").select("coverage_plan").eq("id", edited).single(), "the plan").coverage_plan as { areas: unknown[] };
  ok(await admin.from("outbound_runs").update({ coverage_plan: { ...plan, areas: plan.areas.slice(1) }, find_day: "2026-10-26", find_left: 5 } as never).eq("id", edited)
    .select("id"), "a person removes the first area");
  const day = await findDay(db, edited, MONDAY, hooks());
  expect(day.pulled).toBe(2); // the second area's business, then the third's
  // (no sites: their numbers are their seen keys) the first area's business, removed with its area, was never pulled
  const keyed = (phone: string) => (superuserQuery(`select count(*)::int as n from public.outbound_seen where client_id = ${clientId} and key_kind = 'phone'
    and key_hash = private.outbound_seen_hash('phone', ${lit(phone)})`) as { n: number }[])[0]!.n;
  expect([keyed('+19415551200'), keyed('+19415551201'), keyed('+19415551202')]).toEqual([0, 1, 1]);
});

// C1: the deadline is checked before each business, and a business it cuts short is unfinished: never skipped or counted, never in the seen
// ledger, and a later call checks it again. A light audit's read cut short is queued again for the audit worker, never saved as a verdict.
test("a business the deadline cuts short is unfinished, never skipped or seen, and is checked again later", { timeout: 240_000 }, async () => {
  const area = `r6a5-cut-${stamp}`;
  areas.push(area);
  const names = ["One", "Two", "Three", "Four", "Five", "Six", "Seven"];
  const host = (n: string) => `${n.toLowerCase()}-air.example`;
  places(area, names.map((n, i) => place(`cut${i}`, `${n} Air`, host(n), `+1941555030${i}`, { postal: `3424${i}` })));
  for (const [i, n] of names.entries()) ownSite(host(n), `+1941555030${i}`, { extra: '<p><a href="/services">Our services</a></p>' });
  const cut = await run("Cut", area);
  const db = scopedDb(admin, clientId);
  // 50 s left: the first four businesses start together (none starts with under 45 s); each takes over 5 s (a second between requests to
  // its site), so once they are done the other two wait
  const first = await findDay(db, cut, MONDAY, hooks({ deadline: Date.now() + 50_000 }));
  expect(first.pulled).toBe(4);
  expect((await leads(cut)).map((l) => l.companies.name).sort()).toEqual(["Four Air", "One Air", "Three Air", "Two Air"]);
  expect(seen(host("Five")) + seen(host("Six")) + seen(host("Seven"))).toBe(0);
  // reads cut short: Five's contact page (the finder's own read), Six's services page (only its light audit reads it), Seven's home page
  // (the pre-screen's)
  const second = await findDay(db, cut, MONDAY, hooks({
    reader: deferring(new Set(["https://five-air.example/contact-us", "https://six-air.example/services", "https://seven-air.example/"])),
  }));
  expect(second).toMatchObject({ pulled: 1, finished: 0 });
  expect(Object.values(second.didntMakeIt).every((n) => n === 0)).toBe(true); // nothing failed or skipped
  expect(seen(host("Five")) + seen(host("Seven"))).toBe(0);
  const six = byName(await leads(cut))["Six Air"]!;
  expect(six.state).toBe("finding");
  const checks = superuserQuery(`select status, attempts, locked_until from public.business_audit_checks where audit_id = ${six.audit_id}
    and check_key in ('search', 'booking', 'tools', 'offers', 'basics', 'industry', 'social')`) as { status: string; attempts: number; locked_until: string | null }[];
  expect(checks.length).toBeGreaterThan(0);
  expect(checks.every((c) => c.status === "queued" && c.attempts === 0 && c.locked_until === null)).toBe(true); // for the worker, never a verdict
  // a later call checks Five and Seven again; the worker reads Six's site; every business finishes
  expect(await findDay(db, cut, MONDAY, hooks())).toMatchObject({ pulled: 2 });
  await worker();
  await findDay(db, cut, MONDAY, hooks());
  expect((await leads(cut)).map((l) => `${l.companies.name}:${l.state}`).sort()).toEqual(names.map((n) => `${n} Air:ready`).sort());
});

// C1 (fix round 2, re-review M1): with less than a whole read's time left a light audit claims nothing and reads nothing: its checks wait,
// untouched, for the worker.
test("a light audit with too little time left claims nothing and reads nothing", { timeout: 60_000 }, async () => {
  ownSite("short-air.example", "+19415551301");
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Short Air", domain: "short-air.example" }).select("id").single(), "a company").id;
  const db = scopedDb(admin, clientId);
  const audit = await startLightAudit(db, { companyId: company, url: "https://short-air.example/", packKey: "hvac" });
  expect(await runLightAuditSite(db, audit, auditServices().reader, Date.now() + 20_000, "America/New_York")).toEqual({ saved: 0, cut: true });
  const checks = superuserQuery(`select status, attempts, locked_until from public.business_audit_checks where audit_id = ${audit}`) as { status: string; attempts: number; locked_until: string | null }[];
  expect(checks.length).toBeGreaterThan(0);
  expect(checks.every((c) => c.status === "queued" && c.attempts === 0 && c.locked_until === null)).toBe(true);
  expect(site.asked.filter((a) => a.url.includes("short-air"))).toEqual([]);
});

// N1: a site whose Crawl-delay puts its pages past any call's window is not a deadline cut: the call goes on with the other businesses, and
// at its second deferral, in a later call, the slow site waits as a phone-only lead. Its reads stop at the call's deadline: never slept through.
test("a site with a long Crawl-delay never stalls the run and becomes a phone-only lead at its second call", { timeout: 120_000 }, async () => {
  const area = `r6a5-slow-${stamp}`;
  areas.push(area);
  const names = ["Slow", "Fast One", "Fast Two", "Fast Three", "Fast Four", "Fast Five"];
  const host = (n: string) => `${n.toLowerCase().replace(" ", "")}-air.example`;
  places(area, names.map((n, i) => place(`slow${i}`, `${n} Air`, host(n), `+1941555140${i}`, { postal: `3428${i}` })));
  for (const [i, n] of names.entries()) ownSite(host(n), `+1941555140${i}`);
  site.pages.set("https://slow-air.example/robots.txt", { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nCrawl-delay: 300\nAllow: /\n" });
  const slow = await run("Slow", area);
  const db = scopedDb(admin, clientId);
  const first = await findDay(db, slow, MONDAY, hooks());
  expect(first.pulled).toBe(5); // the five others, though the slow one opened the first group of four
  expect(seen("slow-air.example")).toBe(0);
  expect(byName(await leads(slow))["Slow Air"]).toBeUndefined();
  const second = await findDay(db, slow, MONDAY, hooks());
  expect(second).toMatchObject({ pulled: 1, didntMakeIt: expect.objectContaining({ refused_reader: 1 }) });
  expect(byName(await leads(slow))["Slow Air"]).toMatchObject({ state: "skipped", reason: "refused_reader", audit_id: null });
});

// I1: a permanent error marks that lead with its reason and the run goes on; a business whose check throws is tried at most twice, the
// second time in a later call (never seconds apart), then counted and seen.
test("a lead whose light audit cannot start is skipped, a throwing business is tried twice, and the run goes on", { timeout: 120_000 }, async () => {
  const area = `r6a5-err-${stamp}`;
  areas.push(area);
  places(area, [
    place("bad", "Under Score Air", "under-score.example", "+19415550401"),
    place("steady", "Steady Air", "steady-air.example", "+19415550402", { postal: "34251" }),
    place("shaky", "Shaky Air", "shaky-air.example", "+19415550403", { postal: "34252" }),
  ]);
  ownSite("steady-air.example", "+19415550402");
  ownSite("shaky-air.example", "+19415550403");
  const errors = await run("Errors", area);
  const db = scopedDb(admin, clientId);
  // a lead waiting for its light audit, whose site address the audit refuses (an underscore in its host: 22023)
  ok(await db.rpc("outbound_leads_add", { p_run_id: errors, p_lead: { name: "Under Score Air", domain: "under-score.example", place_record_ids: [placeId("bad")], state: "finding",
    facts: [{ kind: "website", value: { label: "Website", url: "https://under_score.example/" }, source_kind: "site" },
      { kind: "trade", value: { label: "Trade", trade: "hvac" }, source_kind: "overture" }, { kind: "area", value: { label: "Area", key: area, name: "Sarasota" }, source_kind: "overture" }] } }),
  "add the lead");
  let shaky = 0;
  const reader = deferring(new Set(), (url) => {
    if (!url.startsWith("https://shaky-air.example")) return;
    shaky += 1;
    throw new Error("socket closed");
  });
  const day = await findDay(db, errors, MONDAY, hooks({ reader }));
  expect(day.didntMakeIt).toMatchObject({ check_failed: 1 }); // the lead, at once (a permanent error)
  expect(shaky).toBe(1); // once in this call
  expect(seen("shaky-air.example")).toBe(0);
  const later = await findDay(db, errors, MONDAY, hooks({ reader }));
  expect(later.didntMakeIt).toMatchObject({ check_failed: 1 });
  expect(shaky).toBe(2); // tried again by the later call, then given up
  expect(seen("shaky-air.example")).toBeGreaterThan(0);
  const rows = byName(await leads(errors));
  expect(rows["Under Score Air"]).toMatchObject({ state: "skipped", reason: "check_failed" });
  expect(rows["Steady Air"]).toMatchObject({ state: "finding" }); // the run went on
  expect(rows["Shaky Air"]).toBeUndefined();
});

// m3: a person's skip that lands while the finder starts a kept lead's light audit is never undone.
test("a person's skip made while the finder starts a kept lead's light audit stays a skip", { timeout: 120_000 }, async () => {
  const area = `r6a5-keep-${stamp}`;
  areas.push(area);
  places(area, [place("k1", "Keep One Air", "keepone-air.example", "+19415550501"), place("k2", "Keep Two Air", "keeptwo-air.example", "+19415550502", { postal: "34261" }),
    place("k3", "Keep Three Air", "keepthree-air.example", "+19415550503", { postal: "34262" })]);
  ownSite("keepone-air.example", "+19415550501");
  ownSite("keeptwo-air.example", "+19415550502");
  ownSite("keepthree-air.example", "+19415550503");
  // the third business's site asked not to be read: its light audit start answers BA002 and the finder skips it (opted out), unless a person
  // decided it first (fix round 2, re-review M2)
  ok(await admin.from("business_audit_optouts").insert({ agency_id: fx.agencyId, domain: "keepthree-air.example" }).select("id"), "an opt-out");
  const keep = await run("Keep", area);
  const db = scopedDb(admin, clientId);
  const add = async (sourceId: string, name: string, host: string) => ok(await db.rpc("outbound_leads_add", { p_run_id: keep, p_lead: { name, domain: host,
    place_record_ids: [placeId(sourceId)], state: "check", facts: [{ kind: "website", value: { label: "Website", url: `https://${host}/` }, source_kind: "site" },
      { kind: "trade", value: { label: "Trade", trade: "hvac" }, source_kind: "overture" }, { kind: "area", value: { label: "Area", key: area, name: "Sarasota" }, source_kind: "overture" }] } }),
  "add a lead") as number;
  const one = await add("k1", "Keep One Air", "keepone-air.example");
  const two = await add("k2", "Keep Two Air", "keeptwo-air.example");
  const three = await add("k3", "Keep Three Air", "keepthree-air.example");
  ok(await admin.from("outbound_leads").update({ state: "kept" }).in("id", [one, two, three]).select("id"), "a person keeps all three");
  // the person skips the second and the third while the finder reads the first one's site for its light audit
  let skipped = false;
  const skip = async (id: number) => expect((await owner.client.rpc("outbound_lead_decide", { p_client_id: clientId, p_lead_id: id, p_decision: "skip", p_reason: "not_our_kind",
    p_note: null as unknown as string, p_licence_board: null as unknown as string, p_licence_number: null as unknown as string })).error).toBeNull();
  const reader = deferring(new Set(), async (url) => {
    if (skipped || !url.startsWith("https://keepone-air.example")) return;
    skipped = true;
    await skip(two);
    await skip(three);
  });
  const day = await findDay(db, keep, MONDAY, hooks({ reader }));
  expect(skipped).toBe(true);
  const rows = Object.fromEntries((await leads(keep)).map((l) => [l.id, l]));
  expect(rows[one]).toMatchObject({ state: "finding" });
  expect(rows[two]).toMatchObject({ state: "skipped", audit_id: null });
  expect(rows[three]).toMatchObject({ state: "skipped", reason: null }); // the person's skip, not the finder's "opted out"
  expect(day.didntMakeIt.opted_out).toBe(0);
});

// m1 (re-review M6): a pause that lands during settle starts no more light audits in that call.
test("a pause that lands during settle starts no more light audits", { timeout: 120_000 }, async () => {
  const area = `r6a5-settle-pause-${stamp}`;
  areas.push(area);
  places(area, [place("sp1", "Pause One Air", "pauseone-air.example", "+19415551501"), place("sp2", "Pause Two Air", "pausetwo-air.example", "+19415551502", { postal: "34263" })]);
  ownSite("pauseone-air.example", "+19415551501");
  ownSite("pausetwo-air.example", "+19415551502");
  const pausing = await run("Pausing", area);
  const db = scopedDb(admin, clientId);
  const add = async (sourceId: string, name: string, host: string) => ok(await db.rpc("outbound_leads_add", { p_run_id: pausing, p_lead: { name, domain: host,
    place_record_ids: [placeId(sourceId)], state: "check", facts: [{ kind: "website", value: { label: "Website", url: `https://${host}/` }, source_kind: "site" },
      { kind: "trade", value: { label: "Trade", trade: "hvac" }, source_kind: "overture" }, { kind: "area", value: { label: "Area", key: area, name: "Sarasota" }, source_kind: "overture" }] } }),
  "add a lead") as number;
  const one = await add("sp1", "Pause One Air", "pauseone-air.example");
  const two = await add("sp2", "Pause Two Air", "pausetwo-air.example");
  ok(await admin.from("outbound_leads").update({ state: "kept" }).in("id", [one, two]).select("id"), "a person keeps both");
  const reader = deferring(new Set(), async () => {
    ok(await admin.from("outbound_runs").update({ status: "paused" }).eq("id", pausing).select("id"), "a person pauses the run");
  });
  await findDay(db, pausing, MONDAY, hooks({ reader }));
  const rows = Object.fromEntries((await leads(pausing)).map((l) => [l.id, l]));
  expect(rows[one]!.audit_id).not.toBeNull();
  expect(rows[two]).toMatchObject({ state: "kept", audit_id: null });
});

// The DNS rule (EN451): a lookup that times out is asked again by a later call before a business is set aside for a year as dead or
// without mail; a second timeout settles it.
test("a lookup that times out is asked again by a later call before a business is set aside as dead or without mail", { timeout: 120_000 }, async () => {
  const area = `r6a5-dns-${stamp}`;
  areas.push(area);
  places(area, [place("fog", "Fog Air", "fog-air.example", "+19415551601"), place("mist", "Mist Air", "mist-air.example", "+19415551602", { postal: "34264" })]);
  ownSite("fog-air.example", "+19415551601");
  ownSite("mist-air.example", "+19415551602");
  const timeout = () => Promise.reject(Object.assign(new Error("query ETIMEOUT"), { code: "ETIMEOUT" }));
  let mistAnswers = false;
  const cloudy: Dns = {
    resolve4: async (h) => (h === "fog-air.example" ? timeout() : ["192.0.2.10"]),
    resolve6: async (h) => (h === "fog-air.example" ? timeout() : []),
    resolveMx: async (h) => (h === "mist-air.example" && !mistAnswers ? timeout() : dns.resolveMx(h)),
  };
  const foggy = await run("Foggy", area);
  const db = scopedDb(admin, clientId);
  const first = await findDay(db, foggy, MONDAY, hooks({ dns: cloudy }));
  expect(first.pulled).toBe(0);
  expect(seen("fog-air.example") + seen("mist-air.example")).toBe(0);
  mistAnswers = true;
  const second = await findDay(db, foggy, MONDAY, hooks({ dns: cloudy }));
  expect(second).toMatchObject({ pulled: 2, didntMakeIt: expect.objectContaining({ dead_site: 1, no_mx: 0 }) });
  expect(byName(await leads(foggy))["Mist Air"]).toMatchObject({ state: "finding", email: "office@mist-air.example" });
});

// m1: a pause that lands during a call: no lead is added after it, the business in progress waits unseen, and no later batch is read.
test("a run paused during a call adds no lead and reads no more", { timeout: 120_000 }, async () => {
  const area = `r6a5-pause-${stamp}`;
  areas.push(area);
  places(area, [place("pause", "Pause Air", "pause-air.example", "+19415550701")]);
  ownSite("pause-air.example", "+19415550701");
  const paused = await run("Pause", area);
  const reader = deferring(new Set(), async () => {
    ok(await admin.from("outbound_runs").update({ status: "paused" }).eq("id", paused).select("id"), "a person pauses the run");
  });
  const day = await findDay(scopedDb(admin, clientId), paused, MONDAY, hooks({ reader, deadline: Date.now() + 60_000 }));
  expect(day.pulled).toBe(0);
  expect(await leads(paused)).toEqual([]);
  expect(seen("pause-air.example")).toBe(0); // it waits, unseen, for the run to go on
  expect(site.asked.filter((a) => a.url === "https://pause-air.example/")).toHaveLength(2); // the pre-screen and the address pages, once
});

// m8: pulls run on weekdays only: a Friday's remainder is not pulled at the weekend, and Monday sets its own.
test("nothing is pulled at the weekend", { timeout: 60_000 }, async () => {
  const area = `r6a5-weekend-${stamp}`;
  areas.push(area);
  places(area, [place("weekend", "Weekend Pipes", null, "+19415550601", { category: "plumbing" })]); // no site
  const friday = "2026-10-30";
  const weekend = await run("Weekend", area, "FL", { find_day: friday, find_left: 50, find_counts: { day: friday, left: 50 } });
  const db = scopedDb(admin, clientId);
  expect(await findDay(db, weekend, new Date("2026-10-31T14:00:00Z"), hooks())).toMatchObject({ pulled: 0 }); // Saturday
  expect(await findDay(db, weekend, new Date("2026-11-01T14:00:00Z"), hooks())).toMatchObject({ pulled: 0 }); // Sunday
  expect(await findDay(db, weekend, new Date("2026-11-02T15:00:00Z"), hooks())).toMatchObject({ pulled: 1 }); // Monday, 10:00 in New York
});
