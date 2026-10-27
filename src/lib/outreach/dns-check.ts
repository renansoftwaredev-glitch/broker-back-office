// Task R6c-2 (spec "Sending setup": the wizard shows MX, SPF, DKIM and DMARC and checks them live; "Deliverability plan": SPF for Google,
// DKIM 2048-bit, DMARC p=none first): an outreach domain's four records, as Google Workspace asks for them. Read 2026-10-26:
// MX smtp.google.com priority 1 (knowledge.workspace.google.com/admin/domains/set-up-mx-records-for-google-workspace; older accounts have
// aspmx...google.com), SPF "v=spf1 include:_spf.google.com ~all" (.../admin/security/set-up-spf), DKIM at google._domainkey with a 2048-bit key
// made in the Admin console (.../admin/security/set-up-dkim), DMARC at _dmarc (RFC 7489 6.6.3: the organizational domain when the domain has
// none; more than one record is none). Lookups go through node:dns/promises, 2 s each; tests and the e2e run point DNS_BASE_URL at a stand-in
// that answers as Google Public DNS's JSON API does (developers.google.com/speed/public-dns/docs/doh/json; tests/integration/mocks/dns.ts).
// A lookup that fails is DNS_UNAVAILABLE, never "not found".
import "server-only";
import { createPublicKey } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { ProviderError } from "@/lib/automation/errors";
import { organizationalDomain } from "@/lib/connectors/dmarc";
import { testBase } from "@/lib/connectors/test-override";
import { type SafeGet, safeGet } from "@/lib/automation/net";
import { newUnsubscribeToken } from "./footer";

export type DmarcPolicy = "none" | "quarantine" | "reject";
export type DomainRecords = { mx: boolean; spf: boolean; dkim: boolean; dmarc: DmarcPolicy | null };

/** A domain's MX records and TXT strings (each record's parts joined); [] when there is none; throws when the lookup fails. */
export type MxRecord = { exchange: string; priority: number };
export type DomainDns = { mx(host: string): Promise<MxRecord[]>; txt(host: string): Promise<string[]> };

const TIMEOUT_MS = 2_000;
const NONE = new Set(["ENODATA", "ENOTFOUND"]);
// Names that never resolve (RFC 2606, RFC 6761): outside the test override no lookup leaves for them.
const RESERVED = /\.(test|example|invalid|localhost)$/i;

async function ask<T>(host: string, query: () => Promise<T[]>): Promise<T[]> {
  if (RESERVED.test(host)) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("ETIMEOUT")), TIMEOUT_MS);
  });
  try {
    return await Promise.race([query(), late]);
  } catch (error) {
    if (NONE.has(String((error as { code?: unknown } | null)?.code))) return [];
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function systemDns(): DomainDns {
  const resolver = new Resolver({ timeout: TIMEOUT_MS, tries: 1 });
  return {
    mx: async (host) => ask(host, () => resolver.resolveMx(host)),
    txt: async (host) => (await ask(host, () => resolver.resolveTxt(host))).map((parts) => parts.join("")),
  };
}

// A TXT answer's data: one string, or quoted parts ("a" "b"), each with \" and \\ escapes; the parts are joined as one record.
function txtData(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, "$1"));
  return parts.length > 0 ? parts.join("") : data;
}

/** The test override's reader: GET <base>/resolve?name=…&type=… answered as Google Public DNS's JSON API answers (Status 3: no such name). */
export function dohDns(base: string, fetchImpl: typeof fetch = fetch): DomainDns {
  const query = async (host: string, type: "MX" | "TXT"): Promise<string[]> => {
    const response = await fetchImpl(`${base}/resolve?name=${encodeURIComponent(host)}&type=${type}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const answer = (await response.json()) as { Status?: unknown; Answer?: { type?: unknown; data?: unknown }[] };
    if (!response.ok || (answer.Status !== 0 && answer.Status !== 3)) throw new Error(`DNS status ${String(answer.Status)}`);
    return (answer.Answer ?? []).filter((a) => a.type === (type === "MX" ? 15 : 16) && typeof a.data === "string").map((a) => a.data as string);
  };
  return {
    // "<preference> <exchange>."
    mx: async (host) =>
      (await query(host, "MX")).map((data) => {
        const [priority, exchange] = data.trim().split(/\s+/);
        return { exchange: exchange ?? "", priority: Number(priority) };
      }),
    txt: async (host) => (await query(host, "TXT")).map(txtData),
  };
}

/** The DNS the check asks: the test override's stand-in when DNS_BASE_URL is set (refused in production, Task 89), else node:dns. */
export function domainDns(): DomainDns {
  const base = testBase("DNS_BASE_URL");
  return base ? dohDns(base) : systemDns();
}

const host = (name: string) => name.trim().toLowerCase().replace(/\.+$/, "");

// Google Workspace's mail servers: smtp.google.com, or the older aspmx.l.google.com and its alternates (some on googlemail.com). Mail goes to
// the lowest preference first (RFC 5321 5.1), so every MX there must be Google's (fix round 1, EN456 M4): a forwarding MX in front of
// Google's would take the replies, bounces and stop replies the app reads.
const isGoogleMx = (exchange: string) => /(^|\.)google(mail)?\.com$/.test(host(exchange));
function mxPasses(records: MxRecord[]): boolean {
  const lowest = Math.min(...records.map((r) => r.priority));
  const first = records.filter((r) => r.priority === lowest);
  return first.length > 0 && first.every((r) => isGoogleMx(r.exchange));
}

// SPF (RFC 7208 4.5): exactly one "v=spf1" record; Google may send when it includes _spf.google.com with a pass (+ or no) qualifier.
function spfPasses(records: string[]): boolean {
  const spf = records.filter((r) => /^v=spf1(\s|$)/i.test(r.trim()));
  return spf.length === 1 && spf[0]!.trim().split(/\s+/).some((term) => /^\+?include:_spf\.google\.com$/i.test(term));
}

// A record's tags (RFC 6376 3.2, RFC 7489 6.4): "name=value" separated by ";", names lower-cased, white space around them dropped.
const tags = (record: string): Map<string, string> =>
  new Map(record.split(";").flatMap((part) => {
    const at = part.indexOf("=");
    return at < 0 ? [] : [[part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()] as [string, string]];
  }));

// DKIM (RFC 6376 3.6.1): one key record; v, if given, is DKIM1; k, if given, is rsa; p is an RSA public key of at least 2048 bits.
function dkimPasses(records: string[]): boolean {
  if (records.length !== 1) return false;
  const t = tags(records[0]!);
  if ((t.has("v") && t.get("v") !== "DKIM1") || (t.get("k") ?? "rsa").toLowerCase() !== "rsa") return false;
  const p = (t.get("p") ?? "").replace(/\s+/g, "");
  if (!p) return false;
  try {
    const details = createPublicKey({ key: Buffer.from(p, "base64"), format: "der", type: "spki" }).asymmetricKeyDetails;
    return (details?.modulusLength ?? 0) >= 2048;
  } catch {
    return false;
  }
}

// DMARC (RFC 7489 6.6.3): the one record that starts "v=DMARC1"; none, or more than one, is no policy. `fallback`: the record is the
// organizational domain's, read for one of its subdomains, so a valid sp (6.3: the subdomains' policy) comes before p (fix round 1, EN456 M5).
const POLICIES = new Set<string>(["none", "quarantine", "reject"]);
function dmarcPolicy(records: string[], fallback = false): DmarcPolicy | null | undefined {
  const dmarc = records.filter((r) => /^v\s*=\s*DMARC1\s*(;|$)/i.test(r.trim()));
  if (dmarc.length === 0) return undefined; // none here: the organizational domain is asked next
  if (dmarc.length > 1) return null;
  const t = tags(dmarc[0]!);
  const p = t.get("p")?.toLowerCase();
  const sp = t.get("sp")?.toLowerCase();
  if (fallback && sp && POLICIES.has(sp)) return sp as DmarcPolicy;
  return p && POLICIES.has(p) ? (p as DmarcPolicy) : null;
}

/** The domain's four records, checked live. Throws ProviderError DNS_UNAVAILABLE when a lookup fails (not "not found"). */
export async function checkDomainRecords(domain: string, dns: DomainDns = domainDns()): Promise<DomainRecords> {
  const name = host(domain);
  const org = organizationalDomain(name);
  try {
    const [mx, txt, dkim, dmarc] = await Promise.all([dns.mx(name), dns.txt(name), dns.txt(`google._domainkey.${name}`), dns.txt(`_dmarc.${name}`)]);
    let policy = dmarcPolicy(dmarc);
    if (policy === undefined && org !== name) policy = dmarcPolicy(await dns.txt(`_dmarc.${org}`), true);
    return { mx: mxPasses(mx), spf: spfPasses(txt), dkim: dkimPasses(dkim), dmarc: policy ?? null };
  } catch {
    throw new ProviderError("DNS_UNAVAILABLE", null, true, null);
  }
}

/** Task R6c-3: the stand-in's answer for the link address (DNS_BASE_URL/__links?url=…), as safeGet answers; refused in production (Task 89). */
function linkGet(): SafeGet {
  const base = testBase("DNS_BASE_URL");
  if (!base) return safeGet;
  return async (url) => {
    const response = await fetch(`${base}/__links?url=${encodeURIComponent(url)}`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { status: response.status, location: response.headers.get("location"), text: await response.text() };
  };
}

/**
 * Task R6c-3 (spec "Deliverability plan": the unsubscribe link on u.<outreach domain>, an app alias Renan adds): whether u.<domain> answers
 * this app's prospecting unsubscribe page (its data-links mark) for a random token, over https, through the address guard (no redirect
 * followed). No answer or another page is not aligned yet; the link then uses the app's own address and Health says so.
 */
export async function checkLinkAlias(domain: string, get: SafeGet = linkGet()): Promise<boolean> {
  try {
    const page = await get(`https://u.${host(domain)}/u/${newUnsubscribeToken()}`);
    return page.status === 200 && page.text.includes('data-links="outreach"');
  } catch {
    return false;
  }
}

export type RecordToAdd = { host: string; type: "MX" | "TXT"; value: string | null; note: string | null };

/** What the wizard asks the owner to add where the domain is registered. The DKIM key is made in the outreach workspace's admin console. */
export function recordsToAdd(domain: string): Record<keyof DomainRecords, RecordToAdd> {
  return {
    mx: { host: "@", type: "MX", value: "smtp.google.com", note: "Priority 1" },
    spf: { host: "@", type: "TXT", value: "v=spf1 include:_spf.google.com ~all", note: null },
    dkim: { host: "google._domainkey", type: "TXT", value: null, note: "Make a 2048-bit key in the outreach workspace's admin console (Authenticate email), add it here, then start authentication there." },
    dmarc: {
      host: "_dmarc",
      type: "TXT",
      value: `v=DMARC1; p=none; rua=mailto:dmarc@${host(domain)}`,
      note: "Reports go to a group or alias made in the outreach workspace. It starts at none and moves to quarantine after 30 clean days.",
    },
  };
}
