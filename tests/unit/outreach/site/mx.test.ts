// Task R6a-4 (spec pipeline step 8, feasibility §8.3): DNS only, through node:dns/promises with a 2 s timeout; never SMTP. No real lookups here:
// every test hands in its own resolver.
import { Resolver } from "node:dns/promises";
import { afterEach, expect, test, vi } from "vitest";
import { DNS_TIMEOUT_MS, type Dns, hasMx, resolves, systemDns } from "@/lib/outreach/site/mx";

const dns = (over: Partial<Dns> = {}): Dns => ({ resolveMx: async () => [], resolve4: async () => [], resolve6: async () => [], ...over });
const notFound = () => Promise.reject(Object.assign(new Error("queryMx ENOTFOUND"), { code: "ENOTFOUND" }));

afterEach(() => vi.useRealTimers());

test("a domain with a mail exchanger has MX; asked in lower case without a trailing dot", async () => {
  const resolveMx = vi.fn(async () => [{ exchange: "mx.harbor-air.example", priority: 10 }]);
  expect(await hasMx(" Harbor-Air.EXAMPLE. ", dns({ resolveMx }))).toBe(true);
  expect(resolveMx).toHaveBeenCalledWith("harbor-air.example");
});

test("no MX, a null MX (RFC 7505), an unknown domain or an empty one is no MX", async () => {
  expect(await hasMx("harbor-air.example", dns())).toBe(false);
  expect(await hasMx("harbor-air.example", dns({ resolveMx: async () => [{ exchange: "", priority: 0 }] }))).toBe(false);
  expect(await hasMx("gone.example", dns({ resolveMx: notFound }))).toBe(false);
  expect(await hasMx("  ", dns({ resolveMx: async () => [{ exchange: "mx.x", priority: 1 }] }))).toBe(false);
});

// Task R6a-5 fix round 2 (EN451): a lookup that does not answer in 2 s, or that a server fails, is unknown (null), never "no": the finder
// asks again in a later call before a business is set aside for a year as dead or without mail.
test("a lookup that does not answer in 2 s, or fails at the server, is unknown, not no", async () => {
  vi.useFakeTimers();
  expect(DNS_TIMEOUT_MS).toBe(2_000);
  const never = () => new Promise<never>(() => {});
  const mx = hasMx("slow.example", dns({ resolveMx: never }));
  const up = resolves("slow.example", dns({ resolve4: never, resolve6: never }));
  await vi.advanceTimersByTimeAsync(DNS_TIMEOUT_MS);
  expect(await mx).toBeNull();
  expect(await up).toBeNull();
  vi.useRealTimers();
  const failing = () => Promise.reject(Object.assign(new Error("queryA ESERVFAIL"), { code: "ESERVFAIL" }));
  expect(await hasMx("broken.example", dns({ resolveMx: failing }))).toBeNull();
  expect(await resolves("broken.example", dns({ resolve4: failing, resolve6: failing }))).toBeNull();
  expect(await resolves("half.example", dns({ resolve4: failing, resolve6: notFound }))).toBeNull(); // one side unknown: unknown
  expect(await resolves("v6.example", dns({ resolve4: failing, resolve6: async () => ["2001:db8::1"] }))).toBe(true); // an address is an address
});

test("a host resolves when it has an IPv4 or IPv6 address", async () => {
  expect(await resolves("harbor-air.example", dns({ resolve4: async () => ["192.0.2.10"] }))).toBe(true);
  expect(await resolves("harbor-air.example", dns({ resolve4: notFound, resolve6: async () => ["2001:db8::1"] }))).toBe(true);
  expect(await resolves("gone.example", dns({ resolve4: notFound, resolve6: notFound }))).toBe(false);
});

test("the default is node:dns/promises' own resolver", () => {
  expect(systemDns()).toBeInstanceOf(Resolver);
});
