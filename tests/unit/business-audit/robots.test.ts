// robots.txt as RFC 9309 reads it (https://www.rfc-editor.org/rfc/rfc9309.html, read 2026-10-22).
import { expect, test } from "vitest";
import { crawlDelayMs, isAllowed, parseRobots, robotsFrom } from "@/lib/business-audit/robots";
import { ROBOTS_MAX_BYTES } from "@/lib/business-audit/thresholds";

test("robots: the TrifectaAuditBot group wins over *", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: TrifectaAuditBot\nAllow: /\n");
  expect(isAllowed(rules, "/")).toBe(true);
  expect(isAllowed(rules, "/pricing")).toBe(true);
  expect(isAllowed(rules, "/", "OtherBot")).toBe(false);
  // our group closes what * opens; the token matches in any case, and a version after it is ignored
  const closed = parseRobots("User-agent: *\nAllow: /\n\nuser-agent: trifectaauditbot/1.0\ndisallow: /\n");
  expect(isAllowed(closed, "/")).toBe(false);
});

test("robots: groups with one user-agent are merged, and consecutive user-agent lines share their rules", () => {
  const rules = parseRobots("User-agent: Googlebot\nUser-agent: TrifectaAuditBot\nDisallow: /a\n\nUser-agent: TrifectaAuditBot\nDisallow: /b\n");
  expect([isAllowed(rules, "/a"), isAllowed(rules, "/b"), isAllowed(rules, "/c"), isAllowed(rules, "/a", "Googlebot")]).toEqual([false, false, true, false]);
});

test("robots: the longest match wins and Allow wins a tie", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /services\nAllow: /services/booking\nAllow: /team\nDisallow: /team\n");
  expect(isAllowed(rules, "/services/botox")).toBe(false);
  expect(isAllowed(rules, "/services/booking/now")).toBe(true);
  expect(isAllowed(rules, "/team")).toBe(true);
  expect(isAllowed(rules, "/about")).toBe(true); // no rule matches
});

test("robots: $ and * patterns match as RFC 9309 says", () => {
  const rules = parseRobots("User-agent: *\nDisallow: /*.pdf$\nDisallow: /private*/files\nDisallow: /exact$\n# a comment\nDisallow:\n");
  expect(isAllowed(rules, "/menu.pdf")).toBe(false);
  expect(isAllowed(rules, "/menu.pdf.html")).toBe(true);
  expect(isAllowed(rules, "/private-area/files/x")).toBe(false);
  expect(isAllowed(rules, "/exact")).toBe(false);
  expect(isAllowed(rules, "/exact/more")).toBe(true);
  expect(isAllowed(rules, "/a+b(c)")).toBe(true); // regex characters in a path are plain characters
});

test("robots: a 5xx or no answer disallows everything", () => {
  for (const rules of [robotsFrom(500, "User-agent: *\nAllow: /"), robotsFrom(503, null), robotsFrom(null, null)]) {
    expect(isAllowed(rules, "/")).toBe(false);
    expect(isAllowed(rules, "/about")).toBe(false);
  }
});

test("robots: a 429 is a request to wait, so it closes everything like a 5xx (review N5)", () => {
  expect(isAllowed(robotsFrom(429, ""), "/")).toBe(false);
});

test("robots: a 4xx allows everything", () => {
  for (const status of [400, 401, 403, 404, 410]) expect(isAllowed(robotsFrom(status, "User-agent: *\nDisallow: /"), "/private")).toBe(true);
  expect(isAllowed(robotsFrom(200, "User-agent: *\nDisallow: /private"), "/private")).toBe(false);
  expect(isAllowed(robotsFrom(200, ""), "/anything")).toBe(true);
});

test("robots: parsing stops at 500 KiB", () => {
  const padding = `# ${"x".repeat(ROBOTS_MAX_BYTES)}\n`;
  const rules = parseRobots(`User-agent: *\nDisallow: /early\n${padding}Disallow: /late\n`);
  expect(isAllowed(rules, "/early")).toBe(false);
  expect(isAllowed(rules, "/late")).toBe(true);
  expect(ROBOTS_MAX_BYTES).toBe(500 * 1024);
});

test("robots: the crawl delay of the group that applies, in milliseconds, and the sitemaps listed", () => {
  const rules = parseRobots("Sitemap: https://lumen.example/sitemap.xml\nUser-agent: *\nCrawl-delay: 2.5\n\nUser-agent: TrifectaAuditBot\nCrawl-delay: 4\nDisallow: /x\n");
  expect(crawlDelayMs(rules)).toBe(4_000);
  expect(crawlDelayMs(rules, "OtherBot")).toBe(2_500);
  expect(crawlDelayMs(parseRobots("User-agent: *\nCrawl-delay: soon\n"))).toBe(0);
  expect(rules.sitemaps).toEqual(["https://lumen.example/sitemap.xml"]);
});
