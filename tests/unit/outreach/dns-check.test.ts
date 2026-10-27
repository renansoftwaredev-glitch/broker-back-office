// Task R6c-2 (spec "Sending setup" and "Deliverability plan": the wizard checks MX, SPF, DKIM and DMARC live): the four records of an outreach
// domain in the separate outreach workspace, as Google Workspace asks for them (MX smtp.google.com, SPF include:_spf.google.com, DKIM 2048-bit
// at google._domainkey, DMARC p=none first). No real lookups: each test hands in its own records, and the reader of the test override is
// handed its own fetch.
import { generateKeyPairSync } from "node:crypto";
import { expect, test, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { checkDomainRecords, checkLinkAlias, type DomainDns, dohDns, recordsToAdd } from "@/lib/outreach/dns-check";

const DOMAIN = "trifectateam.example";
const key = (bits: number) => generateKeyPairSync("rsa", { modulusLength: bits }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
const KEY_2048 = key(2048);
const KEY_1024 = key(1024);

// A domain's records: host → TXT strings, and the domain's MX records (exchange, preference). Anything not listed has no record.
type Mx = { exchange: string; priority: number };
type Zone = { mx?: Mx[]; txt?: Record<string, string[]> };
const mx = (...hosts: (string | [number, string])[]): Mx[] => hosts.map((h) => (typeof h === "string" ? { exchange: h, priority: 1 } : { exchange: h[1], priority: h[0] }));
const GOOD: Zone = {
  mx: mx("smtp.google.com"),
  txt: {
    [DOMAIN]: ["google-site-verification=abc", "v=spf1 include:_spf.google.com ~all"],
    [`google._domainkey.${DOMAIN}`]: [`v=DKIM1; k=rsa; p=${KEY_2048}`],
    [`_dmarc.${DOMAIN}`]: ["v=DMARC1; p=none; rua=mailto:dmarc@trifectateam.example"],
  },
};
function dns(zone: Zone, asked: string[] = []): DomainDns {
  return {
    mx: async (host) => (asked.push(`MX ${host}`), host === DOMAIN ? (zone.mx ?? []) : []),
    txt: async (host) => (asked.push(`TXT ${host}`), zone.txt?.[host] ?? []),
  };
}
const withTxt = (host: string, records: string[]): Zone => ({ ...GOOD, txt: { ...GOOD.txt, [host]: records } });
const withMx = (records: Mx[]): Zone => ({ ...GOOD, mx: records });

test("Google Workspace's four records pass; the domain is asked in one form", async () => {
  const asked: string[] = [];
  expect(await checkDomainRecords(" TrifectaTeam.EXAMPLE. ", dns(GOOD, asked))).toEqual({ mx: true, spf: true, dkim: true, dmarc: "none" });
  expect(asked.sort()).toEqual([`MX ${DOMAIN}`, `TXT _dmarc.${DOMAIN}`, `TXT google._domainkey.${DOMAIN}`, `TXT ${DOMAIN}`]);
});

test("MX: Google's mail servers only (replies and bounces must reach the outreach mailbox to be read)", async () => {
  for (const records of [mx("smtp.google.com"), mx([1, "aspmx.l.google.com"], [5, "alt1.aspmx.l.google.com"]), mx("SMTP.GOOGLE.COM."), mx("aspmx2.googlemail.com"),
    mx([1, "smtp.google.com"], [10, "mx.other.example"]), mx([5, "aspmx.l.google.com"], [5, "alt1.aspmx.l.google.com"])]) {
    expect((await checkDomainRecords(DOMAIN, dns(withMx(records)))).mx, JSON.stringify(records)).toBe(true);
  }
  for (const records of [[], mx(""), mx("."), mx("mx.other.example"), mx("smtp.google.com.evil.example"), mx("evilgoogle.com"), mx("google.com.example")]) {
    expect((await checkDomainRecords(DOMAIN, dns(withMx(records)))).mx, JSON.stringify(records)).toBe(false);
  }
});

// Fix round 1 (EN456 M4): mail goes to the lowest preference first, so every MX there must be Google's; a forwarding MX in front of Google's
// takes the replies, bounces and stop replies the app must read
test("MX: every mail server at the lowest preference is Google's", async () => {
  const passes = async (records: Mx[]) => (await checkDomainRecords(DOMAIN, dns(withMx(records)))).mx;
  expect(await passes(mx([0, "mx.other.example"], [10, "smtp.google.com"]))).toBe(false);
  expect(await passes(mx([5, "smtp.google.com"], [5, "mx.other.example"]))).toBe(false);
  expect(await passes(mx([10, "mx.other.example"], [0, "smtp.google.com"]))).toBe(true);
});

test("SPF: exactly one v=spf1 record, and it lets Google send", async () => {
  const spf = async (records: string[]) => (await checkDomainRecords(DOMAIN, dns(withTxt(DOMAIN, records)))).spf;
  expect(await spf(["v=spf1 include:_spf.google.com -all"])).toBe(true);
  expect(await spf(["V=SPF1 +INCLUDE:_SPF.GOOGLE.COM ~ALL"])).toBe(true);
  expect(await spf(["v=spf1 ip4:192.0.2.1 include:_spf.google.com include:sendgrid.net ~all"])).toBe(true);
  expect(await spf([])).toBe(false);
  expect(await spf(["google-site-verification=abc"])).toBe(false);
  expect(await spf(["v=spf1 include:sendgrid.net ~all"])).toBe(false); // Google may not send
  expect(await spf(["v=spf1 -include:_spf.google.com ~all"])).toBe(false); // Google refused
  expect(await spf(["v=spf1 include:_spf.google.com.evil.example ~all"])).toBe(false);
  expect(await spf(["v=spf1 include:_spf.google.com ~all", "v=spf1 include:sendgrid.net ~all"])).toBe(false); // two records: a permanent error
  expect(await spf(["v=spf10 include:_spf.google.com ~all"])).toBe(false); // not an SPF record
});

test("DKIM: an RSA key of at least 2048 bits at google._domainkey", async () => {
  const dkim = async (records: string[]) => (await checkDomainRecords(DOMAIN, dns(withTxt(`google._domainkey.${DOMAIN}`, records)))).dkim;
  expect(await dkim([`v=DKIM1;k=rsa;p=${KEY_2048}`])).toBe(true);
  expect(await dkim([`p=${KEY_2048}`])).toBe(true); // v and k are optional (RFC 6376 3.6.1)
  expect(await dkim([`v=DKIM1; k=rsa; p=${KEY_2048.slice(0, 200)} ${KEY_2048.slice(200)}`])).toBe(true); // white space inside p is ignored
  expect(await dkim([`v=DKIM1; k=rsa; p=${KEY_1024}`])).toBe(false); // the spec's 2048 bits
  expect(await dkim([])).toBe(false);
  expect(await dkim(["v=DKIM1; k=rsa; p="])).toBe(false); // a revoked key
  expect(await dkim(["v=DKIM1; k=rsa; p=bm90IGEga2V5"])).toBe(false); // not a key
  expect(await dkim([`v=DKIM1; k=ed25519; p=${KEY_2048}`])).toBe(false);
  expect(await dkim([`v=DKIM2; p=${KEY_2048}`])).toBe(false);
  expect(await dkim([`v=DKIM1; p=${KEY_2048}`, `v=DKIM1; p=${KEY_2048}`])).toBe(false); // two keys under one name: no answer to trust
});

test("DMARC: the policy of the one v=DMARC1 record, from the organizational domain when the domain has none", async () => {
  const dmarc = async (records: string[], host = `_dmarc.${DOMAIN}`) => (await checkDomainRecords(DOMAIN, dns(withTxt(host, records)))).dmarc;
  expect(await dmarc(["v=DMARC1; p=quarantine; pct=100"])).toBe("quarantine");
  expect(await dmarc(["v=DMARC1;p=reject"])).toBe("reject");
  expect(await dmarc(["V=DMARC1; P=None"])).toBe("none");
  expect(await dmarc([])).toBeNull();
  expect(await dmarc(["v=DMARC1; rua=mailto:dmarc@trifectateam.example"])).toBeNull(); // no policy
  expect(await dmarc(["v=DMARC1; p=bogus"])).toBeNull();
  expect(await dmarc(["v=spf1 include:_spf.google.com ~all"])).toBeNull();
  expect(await dmarc(["v=DMARC1; p=none", "v=DMARC1; p=reject"])).toBeNull(); // RFC 7489 6.6.3: more than one record is none
  const sub = "mail.trifectateam.example";
  const zone: Zone = { mx: mx("smtp.google.com"), txt: { [`_dmarc.${DOMAIN}`]: ["v=DMARC1; p=quarantine"] } };
  const asked: string[] = [];
  const subDns: DomainDns = { mx: async (h) => (h === sub ? zone.mx! : []), txt: async (h) => (asked.push(h), zone.txt![h] ?? []) };
  expect((await checkDomainRecords(sub, subDns)).dmarc).toBe("quarantine");
  expect(asked).toContain(`_dmarc.${sub}`);
});

// Fix round 1 (EN456 M5): RFC 7489 6.3: sp is the policy for the organizational domain's subdomains, so a policy found there names sp first
test("DMARC: at the organizational domain a valid sp is the subdomain's policy; on the domain's own record p is", async () => {
  const sub = "mail.trifectateam.example";
  const policy = async (record: string, own = false) => {
    const host = own ? `_dmarc.${sub}` : `_dmarc.${DOMAIN}`;
    const subDns: DomainDns = { mx: async () => mx("smtp.google.com"), txt: async (h) => (h === host ? [record] : []) };
    return (await checkDomainRecords(sub, subDns)).dmarc;
  };
  expect(await policy("v=DMARC1; p=reject; sp=none")).toBe("none");
  expect(await policy("v=DMARC1; p=none; sp=quarantine")).toBe("quarantine");
  expect(await policy("v=DMARC1; p=reject; sp=bogus")).toBe("reject"); // an invalid sp: p
  expect(await policy("v=DMARC1; p=quarantine; sp=none", true)).toBe("quarantine"); // the domain's own record: p
});

test("a lookup that fails is not a missing record: the check says it could not look", async () => {
  const failing: DomainDns = { ...dns(GOOD), txt: async (host) => (host.startsWith("_dmarc.") ? Promise.reject(new Error("ESERVFAIL")) : dns(GOOD).txt(host)) };
  const error = await checkDomainRecords(DOMAIN, failing).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ProviderError);
  expect((error as ProviderError).code).toBe("DNS_UNAVAILABLE");
});

test("the test override's reader: Google Public DNS's JSON answers (MX data, TXT strings in quotes, no such name, a failure)", async () => {
  const answers: Record<string, unknown> = {
    "trifectateam.example/MX": { Status: 0, Answer: [{ name: "trifectateam.example.", type: 15, TTL: 300, data: "1 smtp.google.com." }] },
    "trifectateam.example/TXT": { Status: 0, Answer: [{ name: "trifectateam.example.", type: 16, TTL: 300, data: "\"v=spf1 include:_spf.google.com ~all\"" }, { type: 16, data: "plain=unquoted" }] },
    "google._domainkey.trifectateam.example/TXT": { Status: 0, Answer: [{ type: 16, data: "\"v=DKIM1; k=rsa; \" \"p=AB\\\"CD\"" }] },
    "_dmarc.trifectateam.example/TXT": { Status: 3 },
    "broken.example/MX": { Status: 2 },
  };
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    const u = new URL(String(url));
    const body = answers[`${u.searchParams.get("name")}/${u.searchParams.get("type")}`] ?? { Status: 0 };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  const reader = dohDns("http://127.0.0.1:4689", fetchImpl as typeof fetch);
  expect(await reader.mx(DOMAIN)).toEqual([{ exchange: "smtp.google.com.", priority: 1 }]);
  expect(await reader.txt(DOMAIN)).toEqual(["v=spf1 include:_spf.google.com ~all", "plain=unquoted"]);
  expect(await reader.txt(`google._domainkey.${DOMAIN}`)).toEqual(['v=DKIM1; k=rsa; p=AB"CD']); // the parts joined, escapes read
  expect(await reader.txt(`_dmarc.${DOMAIN}`)).toEqual([]); // NXDOMAIN: no record
  expect(await reader.mx("other.example")).toEqual([]); // no answer section: no record
  await expect(reader.mx("broken.example")).rejects.toThrow();
  expect(String(fetchImpl.mock.calls[0]![0])).toBe("http://127.0.0.1:4689/resolve?name=trifectateam.example&type=MX");
});

test("the records to add, as Google Workspace asks for them", () => {
  expect(recordsToAdd("hellotrifecta.example")).toEqual({
    mx: { host: "@", type: "MX", value: "smtp.google.com", note: "Priority 1" },
    spf: { host: "@", type: "TXT", value: "v=spf1 include:_spf.google.com ~all", note: null },
    dkim: { host: "google._domainkey", type: "TXT", value: null, note: expect.stringContaining("2048") },
    dmarc: { host: "_dmarc", type: "TXT", value: "v=DMARC1; p=none; rua=mailto:dmarc@hellotrifecta.example", note: expect.any(String) },
  });
});

// Task R6c-3 (spec "Deliverability plan": links on u.<outreach domain> once that alias answers): the link address answers when u.<domain>
// serves this app's own prospecting unsubscribe page (its data-links mark) over https; anything else, or no answer, is not aligned yet.
test("the link address is aligned only when u.<domain> answers the app's own unsubscribe page", async () => {
  const asked: string[] = [];
  const page = (status: number, text: string) => async (url: string) => (asked.push(url), { status, location: null, text });
  expect(await checkLinkAlias(DOMAIN, page(200, '<main data-links="outreach"><h1>Stop sales email from Trifecta?</h1></main>'))).toBe(true);
  expect(asked[0]).toMatch(new RegExp(`^https://u\.${DOMAIN.replace(".", "\.")}/u/[A-Za-z0-9_-]{43}$`));
  expect(await checkLinkAlias(DOMAIN, page(200, "<main><h1>Parked domain</h1></main>"))).toBe(false);
  expect(await checkLinkAlias(DOMAIN, page(404, '<main data-links="outreach"></main>'))).toBe(false);
  expect(await checkLinkAlias(DOMAIN, async () => { throw new ProviderError("WEBHOOK_UNREACHABLE", null, false, null); })).toBe(false);
});
