// Task R6a-4 (spec pipeline step 4, feasibility §8.1): the free pre-screen. A national brand is known before any request; then DNS, then the home
// page through the reader (robots first). A site that refuses our reader is phone-only, never read again under another name.
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import type { Dns } from "@/lib/outreach/site/mx";
import { NATIONAL_BRAND_DOMAINS, prescreen } from "@/lib/outreach/site/prescreen";
import { type FakePage, fakeReader } from "./fake-reader";

const fixture = (name: string) => readFileSync(`tests/fixtures/outreach/sites/${name}.html`, "utf8");
const up: Dns = { resolveMx: async () => [], resolve4: async () => ["192.0.2.10"], resolve6: async () => [] };
const down: Dns = { ...up, resolve4: async () => [] };
const HOME = "https://harbor-air.example/";
const run = (page: FakePage, url = HOME, dns = up) => {
  const reader = fakeReader({ [HOME]: page, "https://airconditioningrepairdallastx.com/": page });
  return { reader, result: prescreen(url, reader, dns) };
};

test("an own site that answers 200 with HTML passes, not flagged", async () => {
  const { reader, result } = run({ html: fixture("harbor-air-home") });
  expect(await result).toEqual({ ok: true, flagged: null });
  expect(reader.asked).toEqual([HOME]);
});

test("a lead-gen site passes with a flag (a person checks it), never dropped", async () => {
  const { result } = run({ html: fixture("leadgen") }, "airconditioningrepairdallastx.com");
  expect(await result).toEqual({ ok: true, flagged: "leadgen" });
});

test("the sample's national brands fail before any lookup or request", async () => {
  expect(NATIONAL_BRAND_DOMAINS).toEqual(["searshomeservices.com", "trane.com", "carrierenterprise.com", "rotorooter.com", "acerts.us"]);
  for (const url of ["https://www.trane.com/residential", "hvac.acerts.us", "http://RotoRooter.com/"]) {
    const dns = { ...up, resolve4: vi.fn(up.resolve4) };
    const { reader, result } = run({ html: fixture("harbor-air-home") }, url, dns);
    expect(await result, url).toEqual({ ok: false, reason: "national_brand", phoneOnly: false });
    expect(reader.asked).toEqual([]);
    expect(dns.resolve4).not.toHaveBeenCalled();
  }
});

test("a domain that does not resolve fails on DNS, with no request", async () => {
  const { reader, result } = run({ html: fixture("harbor-air-home") }, HOME, down);
  expect(await result).toEqual({ ok: false, reason: "dns", phoneOnly: false });
  expect(reader.asked).toEqual([]);
});

// Task R6a-5 fix round 2 (EN451): a lookup that times out is not "does not resolve": the finder asks again in a later call
test("a domain whose lookup times out is unknown, with no request", async () => {
  const slow: Dns = { ...up, resolve4: () => Promise.reject(Object.assign(new Error("queryA ETIMEOUT"), { code: "ETIMEOUT" })),
    resolve6: () => Promise.reject(Object.assign(new Error("queryAaaa ETIMEOUT"), { code: "ETIMEOUT" })) };
  const { reader, result } = run({ html: fixture("harbor-air-home") }, HOME, slow);
  expect(await result).toEqual({ ok: false, reason: "dns_unknown", phoneOnly: false });
  expect(reader.asked).toEqual([]);
});

test("a parked or domain-sale page fails", async () => {
  expect(await run({ html: fixture("parked") }).result).toEqual({ ok: false, reason: "parked", phoneOnly: false });
  const sale = `<html><head><script src="https://sedoparking.com/x.js"></script></head><body><p>Welcome</p></body></html>`;
  expect(await run({ html: sale }).result).toEqual({ ok: false, reason: "parked", phoneOnly: false });
});

test("a 403 or 401 is phone-only, asked once; other HTTP failures and refused redirects are dead", async () => {
  const forbidden = run({ status: 403, html: "<p>Forbidden</p>" });
  expect(await forbidden.result).toEqual({ ok: false, reason: "http", phoneOnly: true });
  expect(forbidden.reader.asked).toEqual([HOME]);
  expect(await run({ status: 401 }).result).toEqual({ ok: false, reason: "http", phoneOnly: true });
  expect(await run({ status: 404 }).result).toEqual({ ok: false, reason: "http", phoneOnly: false });
  expect(await run({ status: 204, html: "" }).result).toEqual({ ok: false, reason: "http", phoneOnly: false });
  expect(await run({ status: 301, code: "READER_REDIRECT_REFUSED" }).result).toEqual({ ok: false, reason: "http", phoneOnly: false });
  expect(await run({ status: 0, code: "READER_UNREACHABLE" }).result).toEqual({ ok: false, reason: "http", phoneOnly: false });
  expect(await run({}, "mailto:office@harbor-air.example").result).toEqual({ ok: false, reason: "http", phoneOnly: false });
});

test("robots.txt closing the site is phone-only; a page that is not HTML fails as not_html", async () => {
  expect(await run({ status: 0, code: "ROBOTS_DISALLOWED" }).result).toEqual({ ok: false, reason: "robots", phoneOnly: true });
  expect(await run({ status: 0, code: "ROBOTS_UNREADABLE" }).result).toEqual({ ok: false, reason: "robots", phoneOnly: true });
  expect(await run({ status: 200, code: "READER_NOT_HTML" }).result).toEqual({ ok: false, reason: "not_html", phoneOnly: false });
});

// review m8: a rate limit or a challenge page (429, 503) is a site that refuses our reader for now: phone-only, not dead
test("a 429 or 503 is phone-only too", async () => {
  expect(await run({ status: 429 }).result).toEqual({ ok: false, reason: "http", phoneOnly: true });
  expect(await run({ status: 503 }).result).toEqual({ ok: false, reason: "http", phoneOnly: true });
  expect(await run({ status: 500 }).result).toEqual({ ok: false, reason: "http", phoneOnly: false });
});
