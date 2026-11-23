// Phase 3 Task 50 (spec §5.7, §15.8; task-50-carries.md carries 1 to 5, 9, 11 and 13): the watch_page job end to end against the local database
// and the watched-site mock (GRANT_DOCS_BASE_URL: every request's path and query go there, so no test reaches a real site). The job is run
// directly, under fake timers (setTimeout and Date) that drive() moves on while the real I/O runs, so the 10-second waits take no time and the
// mock dates each request by the fake clock. Each test watches a page on a host of its own: the robots cache and the host turns are per host.
// Fixtures: agency A with a funding client, its owner, an admin and a staff member (the programs' last verifier); a registry source approved
// with automation allowed; program P (Open) and program Q (Closed), A's staff grants. The cron's own rules (one page per host, due pages of
// approved sources only) are grants_p3_watch_cron.test.sql's.
// Fix round 1 (rulings T50-b, T50-c, M-1, M-3): a redirect is recorded, never followed; a robots hold (24 hours, or the Retry-After as given)
// is stored on the page; a closed program's notice says its check is due; a refusal that never reached the network keeps its own code.
// FR-2 (security review L-1, L-3): a host's turns are the database's (grant_host_turn), so a turn another worker booked holds the job off and
// two runs at once ask a gap apart; a manual_only source with only its home page blocks that host's www. twin too.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { robotsVerdict } from "@/lib/grants/discovery/robots";
import { watchPage } from "@/lib/grants/jobs/watch-page";
import { grantStatus, type StatusInput } from "@/lib/grants/status";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";
import { startWatchedSiteMock, type WatchedSiteMock } from "../mocks/watched-site";

vi.mock("@/lib/grants/discovery/robots", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/grants/discovery/robots")>();
  return { ...real, robotsVerdict: vi.fn(real.robotsVerdict) };
});

const admin = localAdmin();
const STAMP = `t50${Date.now()}`;
const SOURCE = "watch_job_test"; // a key is letters and "_" only
const NAME = "TestGrantMonitor";
const CONTACT = "https://agency.example.com/monitor";
const AGENT = `${NAME} (+${CONTACT})`;
const HOUR = 3_600_000;
const ALLOW_ALL = { type: "text/plain", body: "User-agent: *\nAllow: /\n" };
const host = (n: string) => `${n}.${STAMP}.example.gov`;
const OPEN_TEXT = (extra = "") => `<html><body><nav>Menu</nav><main><h1>Small Business Grant</h1>${extra}<p>Apply by March 31, 2027.</p><p>Awards up to $25,000. Zebra-${STAMP}</p></main></body></html>`;
// each test's page: [name, path, program]
const PAGES = {
  cache: ["/grants/cache", null], agent: ["/grants/agent", null], delay: ["/grants/delay", null], disallow: ["/private/page", null], down: ["/grants/down", null],
  down2: ["/grants/down-two", null], busy: ["/grants/busy", null], off: ["/grants/off", null], exhausted: ["/grants/exhausted", "P"], opened: ["/grants/opened", "Q"],
  recovery: ["/grants/recovery", null], throws: ["/grants/throws", null], movedIn: ["/grants/moved-in", null], movedOut: ["/grants/moved-out", null],
  terms: ["/grants/terms", null], busyNow: ["/grants/busy-now", null], shared: ["/grants/shared", null], shared2: ["/grants/shared-two", null],
  homeOnly: ["/grants/home-only", null],
} as const;
type PageName = keyof typeof PAGES;
const HOSTS: Record<PageName, string> = {
  cache: host("cache"), agent: host("agent"), delay: host("delay"), disallow: host("disallow"), down: host("down"), down2: host("down"), busy: host("busy"), off: host("off"),
  exhausted: host("exhausted"), opened: host("opened"), recovery: host("recovery"), throws: host("throws"), movedIn: host("movedin"), movedOut: host("movedout"),
  terms: host("terms"), busyNow: host("busynow"), shared: host("shared"), shared2: host("shared"), homeOnly: host("homeonly"),
};
const TERMS_SOURCE = "watch_job_terms"; // a manual_only source that lists the terms page's host
const HOME_SOURCE = "watch_job_home_only"; // FR-2 L-3: a manual_only source with only its home page, the www. twin of the home-only page's host
const urlOf = (name: PageName) => `https://${HOSTS[name]}${PAGES[name][0]}`;
let site: WatchedSiteMock;
let fx: Fixture;
let clientId = 0;
let owner: Member;
let adminMember: Member;
let staff: Member;
const grant: Record<"P" | "Q", number> = { P: 0, Q: 0 };
const page = {} as Record<PageName, number>;

const run = (name: PageName) =>
  watchPage({ id: 0, kind: "watch_page", payload: { watched_page_id: page[name] }, client_id: null, attempts: 1 }, { admin, deadline: Date.now() + 35_000 });
// moves the fake clock on in steps of STEP ms, letting the real I/O (the database, the mock) run between them, until the job ends. The mock dates
// a request when it arrives, up to one step after it was sent, so a gap between two requests reads at least its length less one step. FR-2 L-1:
// the clock moves only while a timer waits (a host's turn, a fetch's deadline), so a database call, such as the host turn the database counts
// in real time, takes no fake time.
const STEP = 100;
async function drive(job: Promise<void>): Promise<void> {
  let done = false;
  const out = job.finally(() => void (done = true));
  out.catch(() => undefined);
  while (!done) {
    if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(STEP);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return out;
}
const paths = () => site.requests.map((r) => r.path);
const checks = async (name: PageName) =>
  ok(await admin.from("grant_source_checks").select("http_status, final_url, content_hash, changed, flags, error_code").eq("watched_page_id", page[name]).order("id"), "read the checks");
const watched = async (name: PageName) =>
  ok(await admin.from("grant_watched_pages").select("robots_status, robots_hold_until, last_hash, last_status_words, last_status, consecutive_failures").eq("id", page[name]).single(), "read the page");
// the page's robots hold, in hours from now (the fake clock)
const holdHours = async (name: PageName) => {
  const hold = (await watched(name)).robots_hold_until;
  return hold === null ? null : (new Date(hold).getTime() - Date.now()) / HOUR;
};
const program = async (key: "P" | "Q") =>
  ok(await admin.from("grant_opportunities").select("id, content_hash, source_key, record_type, data_origin, source_status, close_date, close_at, close_tz, close_time_basis, rolling, archive_date, last_verified_at, review_state, recheck_due, award_ceiling_cents").eq("id", grant[key]).single(), "read the program");
const details = async (key: "P" | "Q") =>
  ok(await admin.from("grant_program_details").select("flags, flagged_at, page_status_words").eq("opportunity_id", grant[key]).single(), "read the program's details");
const notices = async (key: "P" | "Q") =>
  ok(await admin.from("notifications").select("user_id, text, link, repeats, client_id").like("engine_key", `grant_watch:${grant[key]}:%`).order("user_id"), "read the notices");

beforeAll(async () => {
  site = await startWatchedSiteMock();
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant watch ${STAMP}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  owner = await fx.owner();
  adminMember = await fx.member("admin");
  staff = await fx.member("staff", [clientId]);
  superuserExec(`delete from public.grant_watched_pages where source_key = '${SOURCE}'`); // left by an interrupted run
  superuserExec(`delete from public.grant_sources where key in ('${SOURCE}', '${TERMS_SOURCE}', '${HOME_SOURCE}')`);
  superuserExec(`insert into public.grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, automation, status)
                 values ('${HOME_SOURCE}', 'Watch test home page', 'local', 'CA', 'watched_page', 'https://www.${host("homeonly")}/', 'manual_only', 'available')`);
  superuserExec(`insert into public.grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, allowed_hosts, automation, status, approved_at, approved_by)
                 values ('${TERMS_SOURCE}', 'Watch test terms', 'local', 'CA', 'watched_page', 'https://${host("terms")}/', array['${host("terms")}'], 'manual_only', 'available', now(), gen_random_uuid())`);
  superuserExec(`insert into public.grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, automation, check_interval_hours, status, approved_at, approved_by)
                 values ('${SOURCE}', 'Watch test city', 'local', 'CA', 'watched_page', 'https://${host("cache")}/grants', 'allowed', 168, 'available', now(), gen_random_uuid())`);
  for (const [key, status, title] of [["P", "open", "Main Street Grant"], ["Q", "closed", "Storefront Grant"]] as const) {
    grant[key] = (superuserQuery(`insert into public.grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url,
                      source_status, content_hash, review_state, recheck_due, close_date, award_ceiling_cents)
                    values ('staff', '${STAMP}-${key}', ${fx.agencyId}, 'live', 'https://${host("exhausted")}', '${title} (synthetic)', '${urlOf(key === "P" ? "exhausted" : "opened")}',
                      '${status}', 'x', 'approved', now() + interval '20 days', '2027-03-31', 2500000) returning id`) as { id: number }[])[0]!.id;
    superuserExec(`insert into public.grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, verified_by, verified_at)
                   values (${fx.agencyId}, ${grant[key]}, '${status}', '[]', '${staff.id}', now() - interval '3 days')`);
  }
  // every page due far in the future, so the local cron's hourly run queues none of them
  const values = (Object.keys(PAGES) as PageName[]).map((name) => {
    const key = PAGES[name][1];
    return `('${name}', '${urlOf(name)}', ${key ? grant[key] : "null"}, ${key ? fx.agencyId : "null"})`;
  });
  const made = superuserQuery(`with v (name, url, opp, agency) as (values ${values.join(", ")})
    insert into public.grant_watched_pages (source_key, url, opportunity_id, owner_agency_id, next_check_at)
    select '${SOURCE}', v.url, v.opp::bigint, v.agency::bigint, now() + interval '30 days' from v returning id, url`) as { id: number; url: string }[];
  for (const name of Object.keys(PAGES) as PageName[]) page[name] = made.find((m) => m.url === urlOf(name))!.id;
  superuserExec(`delete from public.notifications where client_id = ${clientId}`); // the staff grants' own "waiting for review" notices
});
afterAll(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await site?.close();
  superuserExec(`delete from public.grant_watched_pages where source_key = '${SOURCE}'`); // their checks go with them
  superuserExec(`delete from public.grant_sources where key in ('${SOURCE}', '${TERMS_SOURCE}', '${HOME_SOURCE}')`);
  await fx?.cleanup(); // the agency's programs, their details and verifications go with it
});
beforeEach(() => {
  vi.stubEnv("GRANT_DOCS_BASE_URL", site.url);
  vi.stubEnv("GRANT_MONITOR_AGENT_NAME", NAME);
  vi.stubEnv("GRANT_MONITOR_CONTACT_URL", CONTACT);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  site.requests.length = 0;
  site.pages.clear();
  site.pages.set("/robots.txt", ALLOW_ALL);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("with the monitor identity unset the job makes no request and writes no check (carry 1)", async () => {
  vi.stubEnv("GRANT_MONITOR_AGENT_NAME", "");
  site.pages.set(PAGES.off[0], { body: OPEN_TEXT() });
  await drive(run("off"));
  expect(site.requests).toEqual([]);
  expect(await checks("off")).toEqual([]);
});

it("reads robots.txt first and keeps it at most 24 hours", async () => {
  site.pages.set(PAGES.cache[0], { body: OPEN_TEXT() });
  await drive(run("cache"));
  expect(paths()).toEqual(["/robots.txt", PAGES.cache[0]]);
  vi.setSystemTime(Date.now() + 23 * HOUR);
  await drive(run("cache"));
  expect(paths()).toEqual(["/robots.txt", PAGES.cache[0], PAGES.cache[0]]); // read from the cache
  vi.setSystemTime(Date.now() + HOUR + 1);
  await drive(run("cache"));
  expect(paths()).toEqual(["/robots.txt", PAGES.cache[0], PAGES.cache[0], "/robots.txt", PAGES.cache[0]]); // over 24 hours old: read again
  expect((await watched("cache")).robots_status).toBe("allowed");
});

it("every request carries the identified user agent, and waits 10 s after the last one to the host", async () => {
  site.pages.set("/robots.txt", { type: "text/plain", body: "User-agent: *\nCrawl-delay: 5\nAllow: /\n" }); // a shorter Crawl-delay: 10 s still
  site.pages.set(PAGES.agent[0], { body: OPEN_TEXT() });
  await drive(run("agent"));
  expect(site.requests.map((r) => r.userAgent)).toEqual([AGENT, AGENT]);
  const [robots, read] = site.requests;
  expect(read!.at - robots!.at).toBeGreaterThanOrEqual(10_000 - STEP);
  expect(read!.at - robots!.at).toBeLessThan(15_000);
});

it("waits the Crawl-delay when it is longer than 10 s", async () => {
  site.pages.set("/robots.txt", { type: "text/plain", body: "User-agent: *\nCrawl-delay: 30\nAllow: /\n" });
  site.pages.set(PAGES.delay[0], { body: OPEN_TEXT() });
  await drive(run("delay"));
  const [robots, read] = site.requests;
  expect(paths()).toEqual(["/robots.txt", PAGES.delay[0]]);
  expect(read!.at - robots!.at).toBeGreaterThanOrEqual(30_000 - STEP);
  expect(read!.at - robots!.at).toBeLessThan(35_000);
});

it("never requests a disallowed path: the page becomes a manual check", async () => {
  site.pages.set("/robots.txt", { type: "text/plain", body: "User-agent: *\nDisallow: /private/\n" });
  site.pages.set(PAGES.disallow[0], { body: OPEN_TEXT() });
  await drive(run("disallow"));
  expect(paths()).toEqual(["/robots.txt"]);
  expect(await checks("disallow")).toEqual([
    { http_status: null, final_url: null, content_hash: null, changed: false, flags: ["robots_disallow"], error_code: "robots_disallow" },
  ]);
  expect((await watched("disallow")).robots_status).toBe("disallowed");
});

it("carry 13: when the robots rules cannot be read for the address (they throw), the page is disallowed and never fetched", async () => {
  vi.mocked(robotsVerdict).mockImplementationOnce(() => {
    throw new URIError("URI malformed");
  });
  site.pages.set(PAGES.throws[0], { body: OPEN_TEXT() });
  await drive(run("throws"));
  expect(paths()).toEqual(["/robots.txt"]);
  expect((await checks("throws")).map((c) => [c.flags, c.error_code])).toEqual([[["robots_disallow"], "robots_disallow"]]);
  expect((await watched("throws")).robots_status).toBe("disallowed");
});

it("a 5xx robots answer stops every request to that host", async () => {
  site.pages.set("/robots.txt", { status: 503, type: "text/plain", body: "busy" });
  site.pages.set(PAGES.down[0], { body: OPEN_TEXT() });
  site.pages.set(PAGES.down2[0], { body: OPEN_TEXT() });
  await drive(run("down"));
  expect(paths()).toEqual(["/robots.txt"]);
  await drive(run("down2")); // another page of the same host: nothing is asked, not even robots.txt
  expect(paths()).toEqual(["/robots.txt"]);
  for (const name of ["down", "down2"] as const) {
    expect((await checks(name)).map((c) => [c.http_status, c.flags, c.error_code])).toEqual([[null, [], "robots_unreachable"]]);
    expect((await watched(name)).robots_status).toBe("unreachable");
  }
  expect(await holdHours("down")).toBeCloseTo(24, 0); // T50-c: no Retry-After, so the 24-hour hold, stored for grant_watch_due
});

it("carry 11: a 429 is a complete disallow, and its Retry-After holds the next robots read off", async () => {
  site.pages.set("/robots.txt", { status: 429, type: "text/plain", headers: { "retry-after": String(48 * 3600) }, body: "slow down" });
  site.pages.set(PAGES.busy[0], { body: OPEN_TEXT() });
  await drive(run("busy"));
  expect(paths()).toEqual(["/robots.txt"]);
  expect(await holdHours("busy")).toBeCloseTo(48, 0); // T50-c: stored as given, so a fresh process (grant_watch_due) holds the host too
  vi.setSystemTime(Date.now() + 25 * HOUR); // past the 24-hour cache, inside the 48 hours asked for
  await drive(run("busy"));
  expect(paths()).toEqual(["/robots.txt"]);
  site.pages.set("/robots.txt", ALLOW_ALL);
  vi.setSystemTime(Date.now() + 24 * HOUR);
  await drive(run("busy"));
  expect(paths()).toEqual(["/robots.txt", "/robots.txt", PAGES.busy[0]]);
  expect((await checks("busy")).map((c) => c.error_code)).toEqual(["robots_unreachable", "robots_unreachable", null]);
  expect(await holdHours("busy")).toBeLessThan(0); // over: robots.txt was read again
});

it("a 429 whose Retry-After is 0 still holds the host for 24 hours (Task 50 re-review N-1)", async () => {
  site.pages.set("/robots.txt", { status: 429, type: "text/plain", headers: { "retry-after": "0" }, body: "slow down" });
  site.pages.set(PAGES.busyNow[0], { body: OPEN_TEXT() });
  await drive(run("busyNow"));
  expect(paths()).toEqual(["/robots.txt"]);
  expect(await holdHours("busyNow")).toBeCloseTo(24, 0);
  vi.setSystemTime(Date.now() + HOUR);
  await drive(run("busyNow")); // inside the hold: not even robots.txt is asked again
  expect(paths()).toEqual(["/robots.txt"]);
});

it("a page that now says funds exhausted flags its program (Unverified), and its last verifier, owners and admins are told once", async () => {
  site.pages.set(PAGES.exhausted[0], { body: OPEN_TEXT() });
  await drive(run("exhausted"));
  expect((await checks("exhausted")).map((c) => c.flags)).toEqual([[]]);
  expect((await details("P").catch(() => null))?.flagged_at ?? null).toBeNull();
  expect(grantStatus({ ...(await program("P")), reviewed_deadline: null } as unknown as StatusInput, new Date()).shown).toBe("open");

  site.pages.set(PAGES.exhausted[0], { body: OPEN_TEXT("<p>Funds exhausted. We are no longer taking applications.</p>") });
  await drive(run("exhausted"));
  const [, second] = await checks("exhausted");
  expect(second).toMatchObject({ http_status: 200, final_url: urlOf("exhausted"), changed: true, flags: ["status_word"], error_code: null });
  expect(second!.content_hash).toMatch(/^[0-9a-f]{64}$/);
  const d = await details("P");
  expect([d.flags, d.page_status_words, d.flagged_at !== null]).toEqual([["status_word"], ["funds exhausted"], true]);
  const p = await program("P");
  expect(grantStatus({ ...p, reviewed_deadline: null } as unknown as StatusInput, new Date()).shown).toBe("unverified");
  expect(p.source_status).toBe("open"); // down only: the monitor never writes a status, a date or an amount
  expect((await watched("exhausted")).last_status_words).toEqual(["funds exhausted"]);

  const told = await notices("P");
  expect(told.map((n) => n.user_id).sort()).toEqual([owner.id, adminMember.id, staff.id].sort());
  for (const n of told) {
    expect(n.link).toBe(`/clients/${clientId}/grants/programs/grant/${grant.P}`);
    expect(n.text).toBe('The official page of Main Street Grant (synthetic) now says "funds exhausted". The Grant Finder shows it as Unverified. Check the official page again; an owner or admin then approves it on Review.');
  }
  // the page still says it: no new flag, so nobody is told again
  await drive(run("exhausted"));
  expect((await checks("exhausted")).map((c) => c.flags)).toEqual([[], ["status_word"], []]);
  expect(await notices("P")).toEqual(told); // the same three notices, none repeated
});

it("only the hash and the flags are stored, never the page's text", async () => {
  const found = superuserQuery(`select
      (select count(*) from public.grant_source_checks c where c.watched_page_id = ${page.exhausted} and to_jsonb(c)::text like '%Zebra-${STAMP}%')
    + (select count(*) from public.grant_watched_pages w where w.source_key = '${SOURCE}' and to_jsonb(w)::text ilike '%zebra%')
    + (select count(*) from public.grant_program_details d where d.opportunity_id = ${grant.P} and to_jsonb(d)::text ilike '%zebra%')
    + (select count(*) from public.notifications n where n.client_id = ${clientId} and n.text ilike '%zebra%')
    + (select count(*) from public.grant_jobs j where j.payload::text ilike '%zebra%') as n`) as { n: number }[];
  expect(Number(found[0]!.n)).toBe(0);
  expect(ok(await admin.from("grant_source_checks").select("id").eq("watched_page_id", page.exhausted), "read").length).toBeGreaterThan(0);
});

it("a page that now says now open only flags: source_status never moves up", async () => {
  const before = await program("Q");
  site.pages.set(PAGES.opened[0], { body: OPEN_TEXT("<p>This round is not taking applications.</p>") });
  await drive(run("opened"));
  site.pages.set(PAGES.opened[0], { body: OPEN_TEXT("<p>Applications are now open.</p>") });
  await drive(run("opened"));
  expect((await checks("opened")).map((c) => c.flags)).toEqual([[], ["status_word"]]);
  const after = await program("Q");
  expect({ ...after, recheck_due: null }).toEqual({ ...before, recheck_due: null }); // status, dates and amounts as they were
  expect(new Date(after.recheck_due!).getTime()).toBeLessThanOrEqual(Date.now());
  expect(grantStatus({ ...after, reviewed_deadline: null } as unknown as StatusInput, new Date()).shown).toBe("closed"); // never Open
  expect((await details("Q")).page_status_words).toEqual(["now open"]);
  // M-1: a closed program reads Closed, not Unverified: its notice says its check is due
  expect((await notices("Q"))[0]!.text).toBe('The official page of Storefront Grant (synthetic) now says "now open". Its check is due now. Check the official page again; an owner or admin then approves it on Review.');
});

it("carry 9: before's final address is the last read's, so a redirect to /404 then a 200 at the page's own address is no redirect", async () => {
  site.pages.set(PAGES.recovery[0], { body: OPEN_TEXT() });
  await drive(run("recovery"));
  site.pages.set(PAGES.recovery[0], { status: 302, headers: { location: "/404" } });
  site.pages.set("/404", { status: 404, body: "gone" });
  await drive(run("recovery"));
  site.pages.set(PAGES.recovery[0], { body: OPEN_TEXT() });
  await drive(run("recovery"));
  expect(paths()).toEqual(["/robots.txt", PAGES.recovery[0], PAGES.recovery[0], PAGES.recovery[0]]); // T50-b: /404 is never asked for
  expect((await checks("recovery")).map((c) => [c.http_status, c.final_url, c.flags])).toEqual([
    [200, urlOf("recovery"), []],
    [302, `https://${HOSTS.recovery}/404`, ["redirect"]],
    [200, urlOf("recovery"), []],
  ]);
});

it("T50-b: a redirect is never followed: a 302 into a disallowed path is one request to the page, none to its target, and the fingerprint stays", async () => {
  site.pages.set("/robots.txt", { type: "text/plain", body: "User-agent: *\nDisallow: /apply/\n" });
  site.pages.set(PAGES.movedIn[0], { body: OPEN_TEXT() });
  await drive(run("movedIn")); // a read first, so the page has a fingerprint to keep
  const before = await watched("movedIn");
  site.pages.set(PAGES.movedIn[0], { status: 302, headers: { location: "/apply/login" } });
  site.pages.set("/apply/login", { body: OPEN_TEXT("<p>Sign in</p>") });
  await drive(run("movedIn"));
  expect(paths()).toEqual(["/robots.txt", PAGES.movedIn[0], PAGES.movedIn[0]]);
  expect((await checks("movedIn"))[1]).toEqual({
    http_status: 302, final_url: `https://${HOSTS.movedIn}/apply/login`, content_hash: null, changed: false, flags: ["redirect"], error_code: "http_302",
  });
  const after = await watched("movedIn");
  expect([after.last_hash, after.last_status_words]).toEqual([before.last_hash, before.last_status_words]);
});

it("T50-b: a 302 to another host is one request to the page and none to the other host", async () => {
  const other = `https://other.${STAMP}.example.gov/grants/new`;
  site.pages.set(PAGES.movedOut[0], { status: 302, headers: { location: other } });
  site.pages.set("/grants/new", { body: OPEN_TEXT() });
  await drive(run("movedOut"));
  expect(paths()).toEqual(["/robots.txt", PAGES.movedOut[0]]);
  expect((await checks("movedOut")).map((c) => [c.http_status, c.final_url, c.content_hash, c.flags])).toEqual([[302, other, null, ["redirect"]]]);
});

it("M-3: a refusal that never reached the network keeps its own code, with no request, no robots status and no hold", async () => {
  site.pages.set(PAGES.terms[0], { body: OPEN_TEXT() });
  await drive(run("terms")); // its host is one a manual_only source lists: blocked_terms before any request
  expect(site.requests).toEqual([]);
  expect((await checks("terms")).map((c) => [c.http_status, c.flags, c.error_code])).toEqual([[null, [], "blocked_terms"]]);
  const w = await watched("terms");
  expect([w.robots_status, w.robots_hold_until]).toEqual(["not_checked", null]);
});

it("FR-2 L-3: a manual_only source with only its home page blocks that host's www. twin as well: blocked_terms, nothing asked", async () => {
  site.pages.set(PAGES.homeOnly[0], { body: OPEN_TEXT() });
  await drive(run("homeOnly")); // the page is on the host the source's home page names without www.
  expect(site.requests).toEqual([]);
  // fix round 1 (fr2-review.md Minor 3): a refused host books no turn, so nobody waits for a request that is never made
  expect(superuserQuery(`select host from private.grant_host_turns where host in ('${HOSTS.homeOnly}', 'www.${HOSTS.homeOnly}')`)).toEqual([]);
  expect((await checks("homeOnly")).map((c) => [c.http_status, c.flags, c.error_code])).toEqual([[null, [], "blocked_terms"]]);
});

it("FR-2 L-1: a host's turns are the database's: a turn another worker booked holds the job off, and two runs at once ask a gap apart", async () => {
  site.pages.set(PAGES.shared[0], { body: OPEN_TEXT() });
  site.pages.set(PAGES.shared2[0], { body: OPEN_TEXT() });
  const { error } = await admin.rpc("grant_host_turn", { p_host: HOSTS.shared, p_gap_ms: 10_000 }); // another worker's request to the host, now
  expect(error).toBeNull();
  const booked = Date.now();
  await drive(Promise.all([run("shared"), run("shared2")]).then(() => undefined));
  // both runs missed the robots cache, so each read robots.txt: four requests in all, each at least 10 s after the one before
  expect(paths().sort()).toEqual([PAGES.shared[0], PAGES.shared2[0], "/robots.txt", "/robots.txt"]);
  const at = site.requests.map((r) => r.at).sort((a, b) => a - b);
  expect(at[0]! - booked).toBeGreaterThanOrEqual(10_000 - STEP);
  for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!, `request ${i}`).toBeGreaterThanOrEqual(10_000 - STEP);
});
