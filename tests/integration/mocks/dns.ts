// A stand-in for the DNS an outreach domain's record check asks (Task R6c-2), answering as Google Public DNS's JSON API does
// (developers.google.com/speed/public-dns/docs/doh/json, read 2026-10-26): GET /resolve?name=<host>&type=<MX|TXT> answers {Status, Answer:
// [{name, type, TTL, data}]}, type 15 for MX ("<priority> <exchange>.") and 16 for TXT (the strings in quotes), Status 3 for a name with no
// records. The app reads DNS_BASE_URL at call time (src/lib/outreach/dns-check.ts); in production it asks node:dns, never this.
// Integration tests: startDnsMock() listens on port 0 and points DNS_BASE_URL at itself until closed. E2E: the spec passes DNS_MOCK_PORT,
// and the app was started with DNS_BASE_URL already set (playwright.config.ts).
import { generateKeyPairSync } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type DnsMock = {
  url: string;
  /** host → its records; a host not here has none. */
  zones: Map<string, { mx?: string[]; txt?: string[] }>;
  /** Every question asked, as "<type> <host>", in order. */
  asked: string[];
  /** Hosts whose lookups fail (SERVFAIL). */
  failing: Set<string>;
  /** Task R6c-3: link addresses (u.<domain>) that answer the app's prospecting unsubscribe page (GET /__links?url=<https address>). */
  links: Set<string>;
  close(): Promise<void>;
};

// A 2048-bit RSA public key in base64, as a DKIM record's p= (made once per process).
let dkimKey: string | undefined;
export const DKIM_KEY = (): string => (dkimKey ??= generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" }).toString("base64"));

/** A domain set up as Google Workspace asks (MX, SPF, DKIM, DMARC p=none), less the records named in `missing`. */
export function workspaceDomain(mock: DnsMock, domain: string, missing: ("mx" | "spf" | "dkim" | "dmarc")[] = []) {
  if (!missing.includes("mx") || !missing.includes("spf")) {
    mock.zones.set(domain, { mx: missing.includes("mx") ? [] : ["1 smtp.google.com."], txt: missing.includes("spf") ? [] : ["v=spf1 include:_spf.google.com ~all"] });
  }
  if (!missing.includes("dkim")) mock.zones.set(`google._domainkey.${domain}`, { txt: [`v=DKIM1; k=rsa; p=${DKIM_KEY()}`] });
  if (!missing.includes("dmarc")) mock.zones.set(`_dmarc.${domain}`, { txt: [`v=DMARC1; p=none; rua=mailto:dmarc@${domain}`] });
}

export async function startDnsMock({ port = 0 }: { port?: number } = {}): Promise<DnsMock> {
  const mock: DnsMock = {
    url: "",
    zones: new Map(),
    asked: [],
    failing: new Set(),
    links: new Set(),
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
  const server: Server = createServer((request, response) => {
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json; charset=UTF-8" });
      response.end(JSON.stringify(body));
    };
    const url = new URL(request.url ?? "/", "http://mock.invalid");
    if (request.method === "GET" && url.pathname === "/__links") {
      const asked = URL.canParse(url.searchParams.get("url") ?? "") ? new URL(url.searchParams.get("url")!) : null;
      mock.asked.push(`LINKS ${asked?.host ?? "?"}`);
      const aligned = asked?.protocol === "https:" && mock.links.has(asked.host) && /^\/u\/[A-Za-z0-9_-]{43}$/.test(asked.pathname);
      response.writeHead(aligned ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
      return void response.end(aligned ? '<main data-links="outreach"><h1>Stop sales email from Trifecta?</h1></main>' : "Not found");
    }
    const name = (url.searchParams.get("name") ?? "").toLowerCase().replace(/\.$/, "");
    const type = (url.searchParams.get("type") ?? "").toUpperCase();
    if (request.method !== "GET" || url.pathname !== "/resolve" || !name || (type !== "MX" && type !== "TXT")) return json(400, { Status: 1 });
    mock.asked.push(`${type} ${name}`);
    if (mock.failing.has(name)) return json(200, { Status: 2, Comment: "SERVFAIL" });
    const zone = mock.zones.get(name);
    if (!zone) return json(200, { Status: 3, Question: [{ name: `${name}.`, type: type === "MX" ? 15 : 16 }] });
    const data = type === "MX" ? (zone.mx ?? []) : (zone.txt ?? []).map((text) => `"${text.replace(/["\\]/g, "\\$&")}"`);
    json(200, { Status: 0, Answer: data.map((d) => ({ name: `${name}.`, type: type === "MX" ? 15 : 16, TTL: 300, data: d })) });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  if (port === 0) {
    const before = process.env.DNS_BASE_URL;
    process.env.DNS_BASE_URL = mock.url;
    const close = mock.close;
    mock.close = async () => {
      if (before === undefined) delete process.env.DNS_BASE_URL;
      else process.env.DNS_BASE_URL = before;
      await close();
    };
  }
  return mock;
}
