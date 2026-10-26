// Task R6a-4 (spec pipeline steps 4 and 8, feasibility §8.3): DNS only, through node:dns/promises, each lookup cut at 2 s. Never SMTP: an
// address is never probed. Tests hand in their own resolver. Fix round 2 (Ruling EN451): an empty answer, no such name or no record of the
// kind reads as "no"; a timeout or any other failure (a server's) is unknown (null), so the finder asks again in a later call before it sets a
// business aside for a year.
import "server-only";
import { Resolver } from "node:dns/promises";

export const DNS_TIMEOUT_MS = 2_000;

export type Dns = {
  resolveMx(hostname: string): Promise<{ exchange: string; priority: number }[]>;
  resolve4(hostname: string): Promise<string[]>;
  resolve6(hostname: string): Promise<string[]>;
};

/** node:dns/promises' resolver, one try of at most 2 s per server. */
export const systemDns = (): Dns => new Resolver({ timeout: DNS_TIMEOUT_MS, tries: 1 });

// The answers: [] when the name or the record kind does not exist; null on any other error or after 2 s (the resolver's own timeout is per
// server; this bounds the whole lookup).
const NONE = new Set(["ENODATA", "ENOTFOUND"]);
async function ask<T>(query: () => Promise<T[]>): Promise<T[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DNS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([query(), late]);
  } catch (error) {
    return NONE.has(String((error as { code?: unknown } | null)?.code)) ? [] : null;
  } finally {
    clearTimeout(timer);
  }
}

const host = (name: string) => name.trim().toLowerCase().replace(/\.+$/, "");

/** True when the domain names a mail exchanger (a null MX, RFC 7505, is none); null when the lookup could not tell. */
export async function hasMx(domain: string, dns: Dns = systemDns()): Promise<boolean | null> {
  const name = host(domain);
  if (!name) return false;
  const records = await ask(() => dns.resolveMx(name));
  return records === null ? null : records.some((r) => r.exchange !== "" && r.exchange !== ".");
}

/** True when the host has an IPv4 or IPv6 address; null when neither does and a lookup could not tell. */
export async function resolves(hostname: string, dns: Dns = systemDns()): Promise<boolean | null> {
  const name = host(hostname);
  if (!name) return false;
  const [v4, v6] = await Promise.all([ask(() => dns.resolve4(name)), ask(() => dns.resolve6(name))]);
  if ((v4?.length ?? 0) + (v6?.length ?? 0) > 0) return true;
  return v4 === null || v6 === null ? null : false;
}
