// Task R6a-4 (spec pipeline steps 4 and 8, feasibility §8.3): DNS only, through node:dns/promises, each lookup cut at 2 s. Never SMTP: an
// address is never probed. Tests hand in their own resolver; any failure, timeout or empty answer reads as "no".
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

// The answer, or null on any error or after 2 s (the resolver's own timeout is per server; this bounds the whole lookup).
async function ask<T>(query: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DNS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([query(), late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const host = (name: string) => name.trim().toLowerCase().replace(/\.+$/, "");

/** True when the domain names a mail exchanger (a null MX, RFC 7505, is none). */
export async function hasMx(domain: string, dns: Dns = systemDns()): Promise<boolean> {
  const name = host(domain);
  if (!name) return false;
  const records = await ask(() => dns.resolveMx(name));
  return (records ?? []).some((r) => r.exchange !== "" && r.exchange !== ".");
}

/** True when the host has an IPv4 or IPv6 address. */
export async function resolves(hostname: string, dns: Dns = systemDns()): Promise<boolean> {
  const name = host(hostname);
  if (!name) return false;
  const [v4, v6] = await Promise.all([ask(() => dns.resolve4(name)), ask(() => dns.resolve6(name))]);
  return (v4?.length ?? 0) + (v6?.length ?? 0) > 0;
}
