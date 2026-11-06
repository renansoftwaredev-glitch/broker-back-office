import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

// Task R6a-3: the printed report's page, read as a member (their session) of the agency's own account (its door, auditClient, passed)
const page = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => page.client }));
vi.mock("@/lib/business-audit/gate", () => ({ auditClient: async () => ({ timezone: "America/Chicago" }) }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // carry C214: the start action's import; no page here

import AuditReportPage from "@/app/(print)/clients/[clientId]/business-audits/[auditId]/report/page";
import { GET, POST } from "@/app/api/audit-worker/route";
import { startBusinessAudit } from "@/lib/actions/business-audits";
import { ProviderError } from "@/lib/automation/errors";
import { createReader } from "@/lib/business-audit/reader";
import { auditServices } from "@/lib/business-audit/services";
import { findingsV2, removeListedEvidence, runAuditWorker, startFullAuditForReply, startLightAudit } from "@/lib/business-audit/server";
import { parseSpeed } from "@/lib/business-audit/speed";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, ok, superuserExec } from "./db";
import { type SiteMock, startSiteMock } from "./mocks/site";

// Audit Task 7 (spec §4.2, §14): the worker claims an audit's automated checks, reads the site once through the reader (the site mock, behind
// AUDIT_SITE_BASE_URL), runs the speed test, and saves each check through scopedDb; POST /api/audit-worker is its cron entry.
// Task AU-1 (audit upgrade spec §7.1): the speed check is claimed only once the audit's booking check is finished, so it runs on the worker's
// next run (the cron's next minute); the tests run the worker again for it.

const SECRET = "audit-worker-secret-for-tests-0123456789";
const admin = localAdmin();
const AUTOMATED = ["speed", "search", "answers", "booking", "tools", "offers", "basics", "industry", "social"];
const PSI = JSON.parse(readFileSync("tests/fixtures/business-audit/psi-poor.json", "utf8")) as unknown;
const TEXT = "<p>Lumen Aesthetics cares for every client with skill. Our team of nurses and aestheticians welcomes you to our Austin studio.</p>";
let fx: Fixture;
let site: SiteMock;
let clientId: number;
const stored: string[] = [];

async function audit(url: string, client = clientId): Promise<number> {
  const company = ok(await admin.from("companies").insert({ client_id: client, name: "Lumen Aesthetics", domain: new URL(url).hostname }).select("id").single(), "make a company");
  const row = ok(await admin.from("business_audits").insert({ client_id: client, company_id: company.id, url, pack_key: "med-spa" }).select("id").single(), "make an audit");
  ok(await admin.from("business_audit_checks").insert(AUTOMATED.map((check_key) => ({ client_id: client, audit_id: row.id, check_key, status: "queued" }))).select("id"), "queue its checks");
  ok(await admin.from("business_audit_checks").insert({ client_id: client, audit_id: row.id, check_key: "response", status: "person" }).select("id"), "a person check");
  return row.id;
}
const checks = async (auditId: number) =>
  Object.fromEntries(ok(await admin.from("business_audit_checks").select("check_key, status, reason_code").eq("audit_id", auditId), "read the checks")
    .map((c) => [c.check_key, `${c.status}${c.reason_code ? `:${c.reason_code}` : ""}`]));

function lumen(home = `<html><head><title>Lumen Aesthetics</title><meta name="description" content="Med spa in Austin"></head><body>
  <h1>Lumen Aesthetics</h1>${TEXT}<a href="https://lumen.example/book">Book a consultation</a><a href="/about">About us</a>
  <a href="sms:+15125550100">Text us</a><a href="tel:+15125550100">512-555-0100</a><a href="https://www.instagram.com/lumen">Instagram</a></body></html>`) {
  site.pages.clear();
  site.asked.length = 0;
  site.pages.set("https://lumen.example/robots.txt", { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\n" });
  site.html("https://lumen.example/", home, { "strict-transport-security": "max-age=31536000" });
  site.html("https://lumen.example/about", `<html><body><h1>About</h1>${TEXT}</body></html>`);
  site.html("https://lumen.example/book", `<html><body><h1>Book</h1>${TEXT}<form><input name="name"></form></body></html>`);
  site.pages.set("http://lumen.example/robots.txt", { status: 301, headers: { location: "https://lumen.example/robots.txt" } });
  site.pages.set("http://lumen.example/", { status: 301, headers: { location: "https://lumen.example/" } });
}

beforeAll(async () => {
  site = await startSiteMock();
  fx = await Fixture.create(admin);
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta" }).select("id").single(), "make the client").id;
});
afterAll(async () => {
  if (stored.length > 0) await admin.storage.from("audit-evidence").remove(stored);
  await fx?.cleanup();
  await site?.close();
});
beforeEach(async () => {
  vi.stubEnv("AUDIT_SITE_BASE_URL", site.url);
  vi.stubEnv("WORKER_SECRET", SECRET);
  vi.stubEnv("ANTHROPIC_API_KEY", ""); // the answer sample has its own test (audit-answers.test.ts); here it reads "not set up"
  // checks another run left queued would take the claim: set them aside (local database only)
  ok(await admin.from("business_audit_checks").update({ status: "skipped", reason_code: "TEST_SET_ASIDE", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("the worker runs every automated check of an audit, reads the site once, and the audit moves to review", { timeout: 90_000 }, async () => {
  lumen();
  const id = await audit("https://lumen.example/");
  const speed = vi.fn(async () => parseSpeed(PSI));
  const services = { ...auditServices(), speed };
  expect(await runAuditWorker({ admin, services })).toEqual({ claimed: 8, saved: 8 }); // the site checks and the answer check
  expect(speed).not.toHaveBeenCalled(); // the speed check waits for the booking check (AU-1)
  expect(await runAuditWorker({ admin, services })).toEqual({ claimed: 1, saved: 1 });
  expect(await checks(id)).toEqual({
    speed: "done", search: "done", answers: "skipped:NOT_SET_UP", booking: "done", tools: "done", offers: "done", basics: "done", industry: "done",
    social: "person", response: "person",
  });
  expect(ok(await admin.from("business_audits").select("status").eq("id", id).single(), "read the audit").status).toBe("review");
  // the site is read once, with the bot's own agent: robots.txt, the home page and its picked pages; then the plain address, to see it send
  // visitors to the secure one (its robots.txt and the home page it leads to are asked again); the speed check asks the home page once
  // more, to see the reader may read it (fix round 1, M3)
  expect(site.asked.map((a) => a.url).sort()).toEqual([
    "http://lumen.example/", "http://lumen.example/robots.txt", "https://lumen.example/", "https://lumen.example/", "https://lumen.example/",
    "https://lumen.example/about", "https://lumen.example/book", "https://lumen.example/robots.txt", "https://lumen.example/robots.txt",
  ]);
  expect(new Set(site.asked.map((a) => a.agent.split(" ")[0]))).toEqual(new Set(["TrifectaAuditBot/1.0"]));
  expect(speed).toHaveBeenCalledExactlyOnceWith("https://lumen.example/");
  // the profiles the site links to, for the person's newest-post check (Audit Task 10)
  expect(ok(await admin.from("business_audit_checks").select("result").eq("audit_id", id).eq("check_key", "social").single(), "read social").result)
    .toEqual({ profiles: [{ network: "instagram", url: "https://www.instagram.com/lumen" }] });
  // the site's published number (its tel: link), for the Google listing's phone match and the test call (Audit Tasks 9 and 10)
  expect(ok(await admin.from("business_audit_checks").select("result").eq("audit_id", id).eq("check_key", "search").single(), "read search").result).toMatchObject({ phones: ["+15125550100"] });

  const findings = ok(await admin.from("business_audit_findings").select("check_key, key, kind, sentence, evidence_ids, tool").eq("audit_id", id), "read the findings");
  const keys = findings.map((f) => f.key);
  // seen on the pages: a booking link, a form, texting, a phone, social links; absent: local data, prices are not the med spa's offers
  for (const key of ["no_online_booking", "no_web_form", "no_chat_or_text", "phone_not_on_site", "no_social_links", "no_title"]) expect(keys, key).not.toContain(key);
  expect(keys).toEqual(expect.arrayContaining(["no_local_data", "no_financing_shown", "speed_poor_lab"]));
  for (const f of findings.filter((x) => x.kind === "lack")) expect(f.evidence_ids.length, f.key).toBeGreaterThan(0);
  const absent = findings.find((f) => f.key === "no_local_data")!;
  const evidence = ok(await admin.from("business_audit_evidence").select("kind, pages, content_sha256, quote").in("id", absent.evidence_ids), "read its evidence");
  expect(evidence).toEqual([{ kind: "pages_read", pages: ["https://lumen.example/", "https://lumen.example/book", "https://lumen.example/about"], content_sha256: null, quote: null }]);
  // pages that show texting make the person's test-text task
  expect(ok(await admin.from("tasks").select("title").eq("client_id", clientId), "read the tasks").map((t) => t.title)).toContain("Audit: send a test text (Lumen Aesthetics)");

  // the speed test's screenshot lands in the client's folder of the evidence bucket
  const shot = ok(await admin.from("business_audit_evidence").select("storage_path").eq("audit_id", id).eq("kind", "screenshot").single(), "read the screenshot");
  expect(shot.storage_path).toMatch(new RegExp(`^${clientId}/${id}/[0-9a-f-]{36}\\.jpg$`));
  stored.push(shot.storage_path!);
  const { data: file, error } = await admin.storage.from("audit-evidence").download(shot.storage_path!);
  expect(error).toBeNull();
  expect(file!.type).toBe("image/jpeg");
});

// Fix round 1, I1: the plain address is asked last; when it gives no answer, nothing was seen, so nothing is said. Re-review 1 R1: it
// never answers (the reader's own 10 s timeout ends it) under the run's full budget, so how fast the claim is cannot change what is read.
test("a plain address that never answers gives no 'did not send visitors' finding", { timeout: 60_000 }, async () => {
  lumen(`<html><head><title>Lumen Aesthetics</title></head><body><h1>Lumen Aesthetics</h1>${TEXT}</body></html>`);
  site.pages.delete("http://lumen.example/robots.txt"); // 404: open
  site.pages.set("http://lumen.example/", { status: 200, hang: true });
  const id = await audit("https://lumen.example/");
  await runAuditWorker({ admin, services: auditServices(), slow: false });
  expect(site.asked.map((a) => a.url)).toEqual(["https://lumen.example/robots.txt", "https://lumen.example/", "http://lumen.example/robots.txt", "http://lumen.example/"]);
  expect((await checks(id)).basics).toBe("done");
  const keys = ok(await admin.from("business_audit_findings").select("key").eq("audit_id", id).eq("check_key", "basics"), "read the findings").map((f) => f.key);
  expect(keys).not.toContain("no_https_redirect");
});

// Carry C214 (after R6a-5's one shared-host list, EN451; fix round 1, EN454 M6): a person's full audit, started through the start path
// (startBusinessAudit: the address field, then business_audit_start), still reads a business's own site on a site builder's subdomain; only
// the builder's bare domain, directories, link pages and social hosts are refused.
test("a person's full audit reads a business's own site on a site builder's subdomain", { timeout: 120_000 }, async () => {
  const { own } = await ownAccount();
  page.client = (await fx.owner()).client;
  for (const host of ["lumen.wixsite.com", "lumen.godaddysites.com", "lumen.square.site", "lumen.weebly.com"]) {
    const origin = `https://${host}`;
    site.pages.clear();
    site.asked.length = 0;
    site.pages.set(`${origin}/robots.txt`, { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\n" });
    site.html(`${origin}/`, `<html><head><title>Lumen Aesthetics</title></head><body><h1>Lumen Aesthetics</h1>${TEXT}</body></html>`);
    const started = await startBusinessAudit({ clientId: own, url: host, companyName: `Lumen ${host}`, packKey: "med-spa", notOnGoogle: true });
    if (!started.ok) throw new Error(`${host}: the start was refused: ${JSON.stringify(started)}`);
    const id = started.data.auditId;
    expect(ok(await admin.from("business_audits").select("mode, url").eq("id", id).single(), "read the audit"), host).toEqual({ mode: "full", url: `${origin}/` });
    await runAuditWorker({ admin, services: auditServices(), slow: false });
    expect(site.asked.map((a) => a.url), host).toContain(`${origin}/`);
    const status = await checks(id);
    expect(status.basics, host).toBe("done");
    expect(Object.values(status).filter((s) => s.includes("PLATFORM")), host).toEqual([]);
  }
});

test("a robots-closed home page gets no page fetch and no speed call", { timeout: 60_000 }, async () => {
  lumen();
  site.pages.set("https://lumen.example/robots.txt", { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: TrifectaAuditBot\nDisallow: /\n" });
  const id = await audit("https://lumen.example/");
  const speed = vi.fn(async () => parseSpeed(PSI));
  const services = { ...auditServices(), speed };
  for (let run = 0; run < 2; run++) await runAuditWorker({ admin, services }); // the site checks, then the speed check (AU-1)
  expect(site.asked.map((a) => a.url)).toEqual(["https://lumen.example/robots.txt"]);
  expect(speed).not.toHaveBeenCalled();
  const states = await checks(id);
  for (const key of ["speed", "search", "booking", "tools", "offers", "basics", "industry", "social"]) expect(states[key], key).toBe("skipped:ROBOTS_DISALLOWED");
});

// Fix round 1, M3: Google would follow the home page to the other site, so the speed test is not asked for a page the reader refused.
test("a home page that sends readers to another site gets no speed call", { timeout: 60_000 }, async () => {
  lumen();
  site.pages.set("https://lumen.example/", { status: 301, headers: { location: "https://elsewhere.example/" } });
  const id = await audit("https://lumen.example/");
  const speed = vi.fn(async () => parseSpeed(PSI));
  const services = { ...auditServices(), speed };
  // AU-1: the site checks fail twice (tried once more), then the speed check is claimed, and the reader refuses its page too
  for (let run = 0; run < 3; run++) await runAuditWorker({ admin, services });
  expect(speed).not.toHaveBeenCalled();
  const states = await checks(id);
  for (const key of ["search", "booking", "basics"]) expect(states[key], key).toBe("failed:READER_REDIRECT_REFUSED");
  expect(states.speed).toBe("queued:READER_REDIRECT_REFUSED"); // failed once, tried again
  expect(site.asked.map((a) => a.url)).not.toContain("https://elsewhere.example/");
});

// Fix round 1, M2: robots.txt that cannot be read closes the site, in its own words, never as the site asking not to be read.
test("a robots.txt that answers 503 gets no page fetch and no speed call, and says it could not be read", { timeout: 60_000 }, async () => {
  lumen();
  site.pages.set("https://lumen.example/robots.txt", { status: 503, headers: { "content-type": "text/plain" }, body: "" });
  const id = await audit("https://lumen.example/");
  const speed = vi.fn(async () => parseSpeed(PSI));
  const services = { ...auditServices(), speed };
  // AU-1: the site checks fail twice (tried once more), then the speed check is claimed and reads robots.txt as unreadable too
  for (let run = 0; run < 3; run++) await runAuditWorker({ admin, services });
  expect(new Set(site.asked.map((a) => a.url))).toEqual(new Set(["https://lumen.example/robots.txt"])); // no page is fetched
  expect(speed).not.toHaveBeenCalled();
  const states = await checks(id);
  for (const key of ["search", "booking", "basics"]) expect(states[key], key).toBe("failed:ROBOTS_UNREADABLE");
  expect(states.speed).toBe("queued:ROBOTS_UNREADABLE"); // failed once, tried again
});

test("an internal address is refused before connecting: the checks fail with READER_ADDRESS_REFUSED, after one more try", { timeout: 60_000 }, async () => {
  const id = await audit("https://127.0.0.1/");
  const services = { reader: createReader(), speed: null, answers: null };
  await runAuditWorker({ admin, services });
  expect((await checks(id)).booking).toBe("queued:READER_ADDRESS_REFUSED");
  await runAuditWorker({ admin, services: { reader: createReader(), speed: null, answers: null } });
  await runAuditWorker({ admin, services: { reader: createReader(), speed: null, answers: null } }); // the speed check, once booking failed (AU-1)
  const states = await checks(id);
  for (const key of ["search", "booking", "tools", "offers", "basics", "industry", "social"]) expect(states[key], key).toBe("failed:READER_ADDRESS_REFUSED");
  expect(states.speed).toBe("skipped:NOT_SET_UP");
  expect(ok(await admin.from("business_audits").select("status").eq("id", id).single(), "read the audit").status).toBe("review");
});

test("a demo agency's audit is never claimed, so no service is called for it", async () => {
  const demo = ok(await admin.from("agencies").insert({ name: `Integration demo ${Date.now()}`, is_demo: true }).select("id").single(), "make a demo agency");
  try {
    const client = ok(await admin.from("clients").insert({ agency_id: demo.id, name: "Demo Trifecta" }).select("id").single(), "make its client");
    const id = await audit("https://lumen.example/", client.id);
    lumen();
    const speed = vi.fn(async () => parseSpeed(PSI));
    expect(await runAuditWorker({ admin, services: { ...auditServices(), speed } })).toEqual({ claimed: 0, saved: 0 });
    expect(site.asked).toEqual([]);
    expect(speed).not.toHaveBeenCalled();
    expect((await checks(id)).search).toBe("queued");
  } finally {
    ok(await admin.from("agencies").delete().eq("id", demo.id).select("id"), "remove the demo agency");
  }
});

test("no log line carries a page's text, an address or a key", { timeout: 60_000 }, async () => {
  // the home page is read (the speed test runs only on a page the reader reads, fix round 1 M3); the page it links to fails
  lumen(`<html><body><p>${TEXT} secret-page-words</p><a href="/about">About</a></body></html>`);
  site.pages.set("https://lumen.example/about", { status: 500, headers: { "content-type": "text/html" }, body: `<p>${TEXT} secret-page-words</p>` });
  await audit("https://lumen.example/?visitor=lena");
  const lines: unknown[] = [];
  for (const level of ["error", "warn", "log", "info"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args));
  const speed = vi.fn(async () => {
    throw new ProviderError("SPEED_HTTP_400", 400, false, null);
  });
  const services = { ...auditServices(), speed };
  for (let run = 0; run < 2; run++) await runAuditWorker({ admin, services }); // the site checks, then the speed check (AU-1)
  const logged = JSON.stringify(lines);
  expect(lines.length).toBeGreaterThan(0);
  for (const secret of ["lumen.example", "visitor", "secret-page-words", "Lumen Aesthetics", "https://"]) expect(logged, secret).not.toContain(secret);
  expect(logged).toContain("SPEED_HTTP_400");
});

test("the site reader's test address is refused in production", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() => auditServices()).toThrow(expect.objectContaining({ code: "TEST_OVERRIDE_IN_PRODUCTION" }));
});

test("POST /api/audit-worker: 500 unconfigured, 401 without the secret, 405 on GET, and a run with it", { timeout: 60_000 }, async () => {
  const call = (authorization?: string) =>
    POST(new Request("http://localhost/api/audit-worker", { method: "POST", headers: authorization ? { Authorization: authorization } : {} }));
  vi.stubEnv("WORKER_SECRET", " ");
  expect(await (await call(`Bearer ${SECRET}`)).json()).toEqual({ error: "Audit worker not configured" });
  vi.stubEnv("WORKER_SECRET", `${SECRET}\n`);
  expect((await call("Bearer wrong")).status).toBe(401);
  expect((await call()).status).toBe(401);
  const get = GET();
  expect([get.status, get.headers.get("allow")]).toEqual([405, "POST"]);
  lumen();
  vi.stubEnv("AUDIT_GOOGLE_API_KEY", "");
  const id = await audit("https://lumen.example/");
  const response = await call(`Bearer ${SECRET}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ claimed: 8, saved: 8 });
  expect(await (await call(`Bearer ${SECRET}`)).json()).toEqual({ claimed: 1, saved: 1 }); // the speed check, on the next run (AU-1)
  expect((await checks(id)).speed).toBe("skipped:NOT_SET_UP");
});

// Audit Task 15 (spec §9; plan refresh §T15): the daily pass. The database lists the files to remove (audit-evidence-retention: the 13-month
// expiry and the orphans); the worker removes them through the Storage API and drops them for each client through scopedDb.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const bucket = () => admin.storage.from("audit-evidence");
async function files(folder: string): Promise<string[]> {
  return ok(await bucket().list(folder), "list the folder").map((f) => `${folder}/${f.name}`).sort();
}
const due = async () => ok(await admin.rpc("business_audit_removals_due", { p_limit: 1000 }), "list the due files").map((r) => r.storage_path);

test("the daily pass deletes expired screenshots and orphaned objects and keeps the evidence rows; a second pass removes nothing", { timeout: 60_000 }, async () => {
  const id = await audit("https://lumen.example/");
  const [old, kept, orphan] = [`${clientId}/${id}/${randomUUID()}.png`, `${clientId}/${id}/${randomUUID()}.png`, `${clientId}/${id + 100_000}/${randomUUID()}.png`];
  for (const path of [old, kept, orphan]) ok(await bucket().upload(path, PNG, { contentType: "image/png" }), "upload a screenshot");
  stored.push(old, kept, orphan); // afterAll removes whatever is left
  const fourteenMonths = new Date(Date.now() - 14 * 31 * 86_400_000).toISOString();
  const rows = ok(await admin.from("business_audit_evidence").insert([
    { client_id: clientId, audit_id: id, check_key: "speed", kind: "screenshot", storage_path: old, quote: "An old quote", captured_at: fourteenMonths },
    { client_id: clientId, audit_id: id, check_key: "speed", kind: "screenshot", storage_path: kept, captured_at: new Date().toISOString() },
  ]).select("id, storage_path"), "add the evidence");
  superuserExec("select private.business_audit_retention()"); // the nightly listing
  expect(await due()).toEqual(expect.arrayContaining([old, orphan]));

  expect(await removeListedEvidence({ admin, deadline: Date.now() + 10_000 })).toBeGreaterThanOrEqual(2);
  expect(await files(`${clientId}/${id}`)).toEqual([kept]); // the expired screenshot is gone, this week's stays
  expect(await files(`${clientId}/${id + 100_000}`)).toEqual([]); // the orphan is gone
  expect(await due()).not.toEqual(expect.arrayContaining([old]));
  // the evidence rows stay, with their dates: the expired one has no file and no quote any more
  const after = ok(await admin.from("business_audit_evidence").select("id, storage_path, quote, captured_at").in("id", rows.map((r) => r.id)).order("id"), "read the evidence");
  expect(after.map((e) => [e.storage_path, e.quote])).toEqual([[null, null], [kept, null]]);
  expect(Date.parse(after[0]!.captured_at)).toBe(Date.parse(fourteenMonths));
  // nothing is left to remove, so a second pass removes nothing
  expect(await removeListedEvidence({ admin, deadline: Date.now() + 10_000 })).toBe(0);
});

test("a Storage error keeps the listed files for the next run, which removes them", { timeout: 60_000 }, async () => {
  const id = await audit("https://lumen.example/");
  const orphan = `${clientId}/${id + 100_000}/${randomUUID()}.png`;
  ok(await bucket().upload(orphan, PNG, { contentType: "image/png" }), "upload a screenshot");
  stored.push(orphan);
  superuserExec("select private.business_audit_retention()");
  // Storage refuses: the rows stay listed and the object stays
  const refusing = new Proxy(admin, {
    get: (target, prop) => (prop === "storage" ? { from: () => ({ remove: async () => ({ data: null, error: { name: "StorageApiError", message: "down", status: 503 } }) }) } : Reflect.get(target, prop)),
  });
  const lines: unknown[] = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void lines.push(args));
  expect(await removeListedEvidence({ admin: refusing, deadline: Date.now() + 10_000 })).toBe(0);
  expect(await due()).toContain(orphan);
  expect(await files(`${clientId}/${id + 100_000}`)).toEqual([orphan]);
  expect(JSON.stringify(lines)).toContain("audit evidence files not removed");
  expect(JSON.stringify(lines)).not.toContain(orphan); // a code or a status, never a path
  // the next run removes it
  expect(await removeListedEvidence({ admin, deadline: Date.now() + 10_000 })).toBeGreaterThanOrEqual(1);
  expect(await due()).not.toContain(orphan);
  expect(await files(`${clientId}/${id + 100_000}`)).toEqual([]);
});

// ---------------------------------------------------------------- Task R6a-3 (Ruling EN414; EN428 C2, C22, C28): the light audit

// Trifecta's own ai-agency account in this test's agency (business_audit_light_start refuses any other, BA001), with the company Lumen
async function ownAccount() {
  const own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: "Trifecta own", pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "make the own account").id;
  await fx.ownAccount(own);
  const company = ok(await admin.from("companies").insert({ client_id: own, name: "Lumen Aesthetics", domain: "lumen.example" }).select("id").single(), "make a company").id;
  return { own, company, db: scopedDb(admin, own) };
}

test("a light audit runs exactly its 7 checks, ends auto_done with no task, and its automatic findings reach v2; it has no printed report", { timeout: 90_000 }, async () => {
  const { own, company, db } = await ownAccount();
  lumen(); // its pages show texting: a full audit would make the test-text task
  const id = await startLightAudit(db, { companyId: company, url: "https://lumen.example/", packKey: "med-spa" });
  const speed = vi.fn(async () => parseSpeed(PSI));
  const services = { ...auditServices(), speed };
  expect(await runAuditWorker({ admin, services })).toEqual({ claimed: 6, saved: 6 });
  expect(await runAuditWorker({ admin, services })).toEqual({ claimed: 1, saved: 1 }); // the speed check waits for the booking check (AU-1)
  expect(await checks(id)).toEqual({ speed: "done", search: "done", booking: "done", tools: "done", offers: "done", basics: "done", industry: "done" });
  expect(ok(await admin.from("business_audits").select("mode, status").eq("id", id).single(), "read the audit")).toEqual({ mode: "light", status: "auto_done" });
  expect(ok(await admin.from("tasks").select("title").eq("client_id", own), "read the tasks")).toEqual([]);
  stored.push(ok(await admin.from("business_audit_evidence").select("storage_path").eq("audit_id", id).eq("kind", "screenshot").single(), "read the screenshot").storage_path!);

  const found = await findingsV2(db, company);
  expect(found.map((f) => f.key)).toEqual(expect.arrayContaining(["no_local_data", "speed_poor_lab"]));
  for (const f of found) expect([f.audit_id, f.mode, f.origin, f.status, f.v, f.kind], f.key).toEqual([id, "light", "automatic", "auto_done", 2, "lack"]);

  // the print route answers 404 for it (a member of the account reads it with their own session)
  page.client = (await fx.owner()).client;
  await expect(AuditReportPage({ params: Promise.resolve({ clientId: String(own), auditId: String(id) }) })).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
});

test("a positive reply starts a full audit of the company's site, its person tasks the run owner's and marked optional (EN428 C28)", async () => {
  const { own, company, db } = await ownAccount();
  const owner = await fx.owner();
  const light = await startLightAudit(db, { companyId: company, url: "https://lumen.example/", packKey: "med-spa" });
  ok(await admin.from("business_audit_checks").update({ status: "skipped", reason_code: "TEST_SET_ASIDE" }).eq("audit_id", light).select("id"), "finish the light audit");
  ok(await admin.from("business_audits").update({ status: "auto_done" }).eq("id", light).select("id"), "it ends auto_done");

  const id = await startFullAuditForReply(db, company, owner.id, null); // Task R6f-2 (C246): with no deal, as before
  expect(ok(await admin.from("business_audits").select("mode, url, pack_key, requested_by").eq("id", id).single(), "read the audit"))
    .toEqual({ mode: "full", url: "https://lumen.example/", pack_key: "med-spa", requested_by: owner.id });
  const tasks = ok(await admin.from("tasks").select("title, assignee_user_id").eq("client_id", own).order("title"), "read the tasks");
  expect(tasks.map((t) => t.title)).toEqual([
    "Audit (optional): check the ad libraries (Lumen Aesthetics)", "Audit (optional): check the social profiles (Lumen Aesthetics)",
    "Audit (optional): place a test call after hours (Lumen Aesthetics)", "Audit (optional): place a test call in business hours (Lumen Aesthetics)",
  ]);
  expect(new Set(tasks.map((t) => t.assignee_user_id))).toEqual(new Set([owner.id]));
  // the worker's checks of a start are queued: set them aside for the next test
  ok(await admin.from("business_audit_checks").update({ status: "skipped", reason_code: "TEST_SET_ASIDE" }).eq("audit_id", id).in("status", ["queued"]).select("id"), "set aside");
});
