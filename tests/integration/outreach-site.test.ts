// Task R6a-4 (spec pipeline steps 4, 5 and 8; EN428 C26): the finder against the site mock through the audit's real reader (robots.txt, the
// SSRF guard, a second between requests to one site), with a fake resolver: no real site and no real lookup. The last test reads the same
// site as the light audit later does (the audit worker's readSite, on its own reader) and prints the doubled request count and time.
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { readSite } from "@/lib/business-audit/server";
import { auditServices } from "@/lib/business-audit/services";
import { findAddresses } from "@/lib/outreach/site/addresses";
import { confirmOwnSite } from "@/lib/outreach/site/confirm";
import { type Dns, hasMx } from "@/lib/outreach/site/mx";
import { prescreen } from "@/lib/outreach/site/prescreen";
import { readSitePages } from "@/lib/outreach/site/read";
import { type SiteMock, startSiteMock } from "./mocks/site";

const fixture = (name: string) => readFileSync(`tests/fixtures/outreach/sites/${name}.html`, "utf8");
const dns: Dns = {
  resolveMx: async (host) => (host === "harbor-air.example" ? [{ exchange: "mx.harbor-air.example", priority: 10 }] : []),
  resolve4: async (host) => (host.startsWith("gone.") ? [] : ["192.0.2.10"]),
  resolve6: async () => [],
};
const HARBOR = "https://harbor-air.example";
let site: SiteMock;

const robots = (origin: string, body = "User-agent: *\nAllow: /\n") =>
  site.pages.set(`${origin}/robots.txt`, { status: 200, headers: { "content-type": "text/plain" }, body });
const reader = () => auditServices().reader;
const agents = () => new Set(site.asked.map((a) => a.agent.split("/")[0]));

function harbor() {
  robots(HARBOR);
  site.html(`${HARBOR}/`, fixture("harbor-air-home"));
  site.html(`${HARBOR}/contact-us`, fixture("harbor-air-contact"));
  site.html(`${HARBOR}/about`, fixture("harbor-air-about"));
  for (const path of ["/book-online", "/schedule", "/request-service", "/free-estimate"]) site.html(`${HARBOR}${path}`, fixture("harbor-air-book"));
  site.html(`${HARBOR}/privacy-policy`, fixture("harbor-air-privacy"));
  site.pages.set("http://harbor-air.example/robots.txt", { status: 301, headers: { location: `${HARBOR}/robots.txt` } });
  site.pages.set("http://harbor-air.example/", { status: 301, headers: { location: `${HARBOR}/` } });
}

beforeAll(async () => {
  site = await startSiteMock();
});
afterAll(async () => {
  await site?.close();
});
beforeEach(() => {
  vi.stubEnv("AUDIT_SITE_BASE_URL", site.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  site.pages.clear();
  site.asked.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("a redirect to another domain is not the business's site", { timeout: 20_000 }, async () => {
  robots("https://acme-plumbing.example");
  site.pages.set("https://acme-plumbing.example/", { status: 301, headers: { location: "https://leads-hub.example/acme" } });
  site.html("https://leads-hub.example/acme", "<p>Acme Plumbing (813) 555-0177</p>");
  const r = reader();
  expect(await prescreen("acme-plumbing.example", r, dns)).toEqual({ ok: false, reason: "http", phoneOnly: false });
  const pages = await readSitePages("acme-plumbing.example", r);
  expect(pages).toEqual([]);
  expect(confirmOwnSite(pages, { phone10: "8135550177", licenceNumbers: [], host: "acme-plumbing.example" })).toBe(false);
  expect(site.asked.some((a) => a.url.includes("leads-hub.example"))).toBe(false); // never followed
});

test("a 403 site is phone-only: asked once, as TrifectaAuditBot, never again under another name", { timeout: 20_000 }, async () => {
  robots("https://cool-breeze.example");
  site.pages.set("https://cool-breeze.example/", { status: 403, headers: { "content-type": "text/html" }, body: "<p>Forbidden</p>" });
  expect(await prescreen("https://cool-breeze.example/", reader(), dns)).toEqual({ ok: false, reason: "http", phoneOnly: true });
  expect(site.asked.map((a) => a.url)).toEqual(["https://cool-breeze.example/robots.txt", "https://cool-breeze.example/"]);
  expect(agents()).toEqual(new Set(["TrifectaAuditBot"]));
});

test("robots.txt closing the site is phone-only too; a domain that does not resolve is asked nothing", { timeout: 20_000 }, async () => {
  robots("https://closed-air.example", "User-agent: TrifectaAuditBot\nDisallow: /\n");
  expect(await prescreen("https://closed-air.example/", reader(), dns)).toEqual({ ok: false, reason: "robots", phoneOnly: true });
  expect(site.asked.map((a) => a.url)).toEqual(["https://closed-air.example/robots.txt"]);
  site.asked.length = 0;
  expect(await prescreen("https://gone.example/", reader(), dns)).toEqual({ ok: false, reason: "dns", phoneOnly: false });
  expect(site.asked).toEqual([]);
});

test("a parked page fails the pre-screen; a lead-gen site is flagged, not dropped", { timeout: 20_000 }, async () => {
  robots("https://bay-cooling.example");
  site.html("https://bay-cooling.example/", fixture("parked"));
  expect(await prescreen("https://bay-cooling.example/", reader(), dns)).toEqual({ ok: false, reason: "parked", phoneOnly: false });
  robots("https://airconditioningrepairdallastx.example");
  site.html("https://airconditioningrepairdallastx.example/", fixture("leadgen"));
  expect(await prescreen("https://airconditioningrepairdallastx.example/", reader(), dns)).toEqual({ ok: true, flagged: "leadgen" });
});

test("an own site: the privacy page is read and its notice refuses; then the light audit reads it again (the doubled fetch, recorded)",
  { timeout: 90_000 }, async () => {
    harbor();
    // the finder: the pre-screen and the address pages, on one reader
    const finder = reader();
    const t0 = performance.now();
    expect(await prescreen(`${HARBOR}/`, finder, dns)).toEqual({ ok: true, flagged: null });
    const pages = await readSitePages(`${HARBOR}/`, finder);
    const finderMs = performance.now() - t0;
    const finderAsked = site.asked.map((a) => a.url);
    expect(pages.map((p) => p.url)).toEqual([`${HARBOR}/`, `${HARBOR}/contact-us`, `${HARBOR}/about`, `${HARBOR}/book-online`, `${HARBOR}/schedule`,
      `${HARBOR}/request-service`, `${HARBOR}/privacy-policy`]);
    expect(confirmOwnSite(pages, { phone10: "8135550142", licenceNumbers: [], host: "harbor-air.example" })).toBe(true);
    expect(confirmOwnSite(pages, { licenceNumbers: ["CAC1810001"], host: "harbor-air.example" })).toBe(true);
    const found = findAddresses(pages);
    expect(found.notice).toBe("email"); // "We will never sell or share your email address", on the privacy page only
    expect(found.addresses.map((a) => a.address)).toEqual(["service@harbor-air.example", "dispatch@harbor-air.example", "joe.harbor@gmail.com",
      "billing@harbor-group.example"]);
    expect(await hasMx("harbor-air.example", dns)).toBe(true);
    expect(await hasMx("harbor-group.example", dns)).toBe(false);
    expect(agents()).toEqual(new Set(["TrifectaAuditBot"]));

    // the light audit, later, on its own reader (one per worker run)
    site.asked.length = 0;
    const t1 = performance.now();
    const audit = await readSite(reader(), `${HARBOR}/`, Date.now() + 80_000);
    const auditMs = performance.now() - t1;
    const auditAsked = site.asked.map((a) => a.url);
    expect(audit.code).toBeNull();
    const again = [...new Set(finderAsked)].filter((u) => auditAsked.includes(u));
    expect(again).toEqual(expect.arrayContaining([`${HARBOR}/robots.txt`, `${HARBOR}/`, `${HARBOR}/contact-us`, `${HARBOR}/privacy-policy`]));
    console.log(`R6a-4 doubled fetch (EN428 C26), ${HARBOR}: finder ${finderAsked.length} requests in ${(finderMs / 1000).toFixed(1)} s; light audit `
      + `${auditAsked.length} requests in ${(auditMs / 1000).toFixed(1)} s; ${again.length} addresses asked by both: ${again.join(" ")}`);
  });
