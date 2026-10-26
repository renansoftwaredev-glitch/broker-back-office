// Task R6a-5 (spec "What runs, every weekday", yield gates, "Retention and clean-up"; EN414, EN415, EN416; EN428 C2, C3, C22, C26; Review
// Focus 1 (the pipeline's half) and 5): the finding pipeline end to end against the local database, with the Tampa fixture's open map data
// (tests/fixtures/outreach/overture-tampa.json through R6a-2's own row parser), the businesses' sites on the site mock (the audit's real
// reader, robots.txt and the one-second gap) and a fake resolver: no real site and no real lookup. The light audits' speed checks run in the
// audit worker with no speed service (skipped, as with no key).
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { auditServices } from "@/lib/business-audit/services";
import { runAuditWorker } from "@/lib/business-audit/server";
import { expireJob } from "@/lib/outreach/jobs/expire";
import { findDay, type FindHooks } from "@/lib/outreach/pipeline";
import type { Dns } from "@/lib/outreach/site/mx";
import { overtureRowToPlace, type PlaceRecordInput } from "@/lib/outreach/sources/overture";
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
  });
  expect(rows["Tampa AC Repair Pros"]!.audit_id).toBeNull(); // a person looks first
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
    "Backflow Pros": "skipped:1:fits:below_tier:service@backflow-pros.example",
    "Tampa AC Repair Pros": "check:null:null:-:jobs@tampa--ac-repair.example",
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
  expect(ok(await admin.from("companies").select("id").eq("client_id", clientId).in("id", Object.values(rows).map((l) => l.company_id)), "the finder's companies")).toHaveLength(4);
  expect((await admin.from("outbound_leads").select("company_created_by_finder").eq("run_id", tampa)).data!.every((l) => l.company_created_by_finder)).toBe(true);

  // a draftFirstEmail hook, when given, is called once per finished lead
  expect(drafted.sort()).toEqual([rows["Cool Breeze Air Conditioning"]!.id, rows["Gulf Air Systems"]!.id].sort());
  await findDay(db, tampa, MONDAY, hooks({ draftFirstEmail }));
  expect(draftFirstEmail).toHaveBeenCalledTimes(2);

  // the day's funnel, as the run keeps it (the report's)
  const counts = ok(await admin.from("outbound_runs").select("find_counts, yield_gate").eq("id", tampa).single(), "the run").find_counts as Record<string, unknown>;
  console.log("R6a-5 fixture day funnel", JSON.stringify(counts));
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
  expect(all.map((l) => l.companies.name).sort()).toEqual(["Backflow Pros", "Gulf Air Systems"]); // once each, across both runs
  const audits = ok(await admin.from("business_audits").select("company_id").in("company_id", all.map((l) => l.company_id)), "their audits");
  expect(audits).toHaveLength(2); // one light audit each
});

test("a Texas area is skipped with the OB017 reason while off", { timeout: 60_000 }, async () => {
  const area = `r6a5-tx-${stamp}`;
  areas.push(area);
  places(area, [{ ...fixtureDay()[0]!, source_id: "tx", name: "Lone Star Air", state: "TX", website: "https://lonestar.example", domain: "lonestar.example", phone_e164: "+17135550109" }]);
  const texas = await run("Houston", area, "TX");
  const day = await findDay(scopedDb(admin, clientId), texas, MONDAY, hooks());
  expect(day).toMatchObject({ pulled: 0, skipped: "OB017" });
  expect(ok(await admin.from("outbound_runs").select("find_counts").eq("id", texas).single(), "the run").find_counts).toMatchObject({ skipped: "OB017" });
  expect(site.asked).toEqual([]); // no Texas site read
});

test("the yield gate trips at 7 sendable per 100 candidates and sets the notice", { timeout: 60_000 }, async () => {
  const area = `r6a5-gate-${stamp}`;
  areas.push(area);
  places(area, [{ ...fixtureDay().find((r) => r.name === "Bare Bones Plumbing")!, source_id: "gate", name: "Gate Test Plumbing" }]); // no site
  const gate = await run("Gate", area, "FL", { find_counts: { areas: { [area]: { candidates: 99, qualified: 7, addressed: 7, finished: 7, didnt: { no_site: 92 } } } } });
  const day = await findDay(scopedDb(admin, clientId), gate, MONDAY, hooks());
  expect(day).toMatchObject({ pulled: 1, gate: "low_yield", didntMakeIt: expect.objectContaining({ no_site: 1 }) }); // 7 of 100
  expect(ok(await admin.from("outbound_runs").select("yield_gate").eq("id", gate).single(), "the run").yield_gate).toBe("low_yield");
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
  expect(await expireJob.due(new Date("2026-10-27T03:16:00Z"), admin)).toBe(false);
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
