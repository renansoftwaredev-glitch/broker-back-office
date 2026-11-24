// Outbound webhooks' door to the network (Task 12, spec §11): an owner or admin types the address, so the engine must never be steered
// at itself, the cloud's metadata service or anything else inside. The rules: https on port 443 only; every address the host resolves to
// is checked against the private and reserved ranges (IPv4-mapped forms read as IPv4); the socket connects to exactly the address that
// was checked, so a second DNS answer (rebinding) can never swap it; no redirect is followed; the answer is read up to 64 KB and only its
// status (and a Retry-After) comes back. Every failure leaves as a ProviderError holding a code, never the URL, a header or the body.
// Not "server-only": run.ts uses it as the engine's default post, and the route and the tests import run.ts. Node built-ins only.
// The audit's reader (Task 4) reads pages through the same door: createSafePage may also read http on port 80, and returns the headers it
// needs, and a certificate the handshake refused is its own code there (PAGE_CERTIFICATE).
import dns from "node:dns";
import http, { type ClientRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { notSent, retryAfterMs } from "@/lib/connectors/http";
import { ProviderError } from "./errors";

// An outbound POST that answers with the status only (and the Retry-After, through Task 8's clamp; carry 6).
export type SafePost = (url: string, body: string, headers: Record<string, string>) => Promise<{ status: number; retryAfterMs?: number | null }>;

// IANA special-purpose ranges a webhook may never reach: "this network", private, CGNAT, loopback, link-local (cloud metadata), IETF
// protocol assignments, documentation, benchmarking, multicast, reserved and broadcast; IPv6 unspecified, loopback and IPv4-compatible
// (::/96), discard, documentation, NAT64 (the well-known prefix and RFC 8215's local one), 6to4 (it carries an IPv4 address of any kind),
// unique local, link-local and multicast. QF-3 SI4: also the transition ranges Teredo (2001::/32), IPv4-translated (SIIT, ::ffff:0:0:0/96),
// the deprecated site-local fec0::/10 and the 6to4 relay anycast 192.88.99.0/24.
const BLOCKED = new BlockList();
const V4: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
const V6: [string, number][] = [
  ["::", 96], ["::ffff:0:0:0", 96], ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["2002::", 16], ["fc00::", 7],
  ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
];
for (const [network, prefix] of V4) BLOCKED.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of V6) BLOCKED.addSubnet(network, prefix, "ipv6");

/** Whether a webhook may never connect to `ip`. Anything that is not an IP address, or does not read, is refused. */
export function isBlockedAddress(ip: string): boolean {
  try {
    if (ip.includes("%")) return true; // a scoped address (fe80::1%eth0) is local by definition
    const family = isIP(ip);
    if (family === 4) return BLOCKED.check(ip, "ipv4");
    if (family !== 6) return true;
    // The URL parser writes every IPv6 form one way, and an IPv4-mapped address always as ::ffff:hhhh:hhhh: that one is checked as IPv4.
    const canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
    if (mapped) {
      const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
      return BLOCKED.check(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`, "ipv4");
    }
    return BLOCKED.check(canonical, "ipv6");
  } catch {
    return true;
  }
}

// Node's codes for a certificate the TLS handshake refused (expired, self-signed, another host's, an unknown issuer).
export const CERTIFICATE = /CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE/;

// Permanent, and nothing was sent.
const refused = (code: "WEBHOOK_URL_REFUSED" | "WEBHOOK_ADDRESS_REFUSED" | "WEBHOOK_REQUEST_INVALID") => new ProviderError(code, 400, false, null);

export type SafePostOptions = {
  lookup?: typeof dns.lookup;
  request?: typeof https.request;
  timeoutMs?: number; // the whole call, lookup to last byte read; default 10 s
  maxBytes?: number; // of the answer's body; default 64 KB
};
// The audit's reader only: http on port 80 too, through its own request function (Node's http.request by default).
export type SafePageOptions = SafePostOptions & { allowHttp?: boolean; httpRequest?: typeof http.request };

// `cut`: the body was longer than maxBytes and was cut there. `partial`: the body stopped early (the timer, or the connection broke off
// after the headers), so what came is only its start.
type Answer = { status: number; retryAfterMs: number | null; location: string | null; body: string; headers: IncomingHttpHeaders; cut: boolean; partial: boolean };

// One request through the guard. A POST sends `body`; a GET sends nothing and keeps the answer's body (up to maxBytes) as text.
function createSafeRequest(opts: SafePageOptions, certificateCode = false) {
  const { timeoutMs = 10_000, maxBytes = 65_536 } = opts;
  return (method: "GET" | "POST", url: string, body: string | null, headers: Record<string, string>): Promise<Answer> => {
    const keep = method === "GET";
    const target = URL.canParse(url) ? new URL(url) : null;
    const plain = opts.allowHttp === true && target?.protocol === "http:";
    // "" is the scheme's own port: 443, or 80 for http when it is allowed
    if (!target || !(target.protocol === "https:" || plain) || target.port !== "") return Promise.reject(refused("WEBHOOK_URL_REFUSED"));
    // read when called, not when made: the defaults are Node's own
    const lookup = opts.lookup ?? dns.lookup;
    const request = plain ? (opts.httpRequest ?? http.request) : (opts.request ?? https.request);
    const host = target.hostname.replace(/^\[(.*)\]$/, "$1");
    // Node looks nothing up for an IP literal, so a literal is checked here and connected to as it is.
    const literal = isIP(host) !== 0;
    if (literal && isBlockedAddress(host)) return Promise.reject(refused("WEBHOOK_ADDRESS_REFUSED"));

    return new Promise((resolve, reject) => {
      let settled = false;
      let addressRefused = false;
      // the TLS connection is up (the TCP one for http): from here a byte of the request may have left; before it none has
      let connected = false;
      let cut = false;
      let answer: Omit<Answer, "body" | "cut" | "partial"> | null = null;
      const chunks: Buffer[] = [];
      const answered = (partial = false) => ({ ...answer!, body: Buffer.concat(chunks).toString("utf8"), cut, partial });
      let req: ClientRequest | undefined;
      let res: IncomingMessage | undefined;
      const settle = (outcome: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        res?.pause(); // stops the flow at once: destroy alone lets one more chunk through
        res?.destroy();
        req?.destroy();
        outcome();
      };
      // An answer that came beats the timer: a body that never ends does not undo its status.
      const timer = setTimeout(() => settle(() => (answer ? resolve(answered(true)) : reject(new ProviderError("WEBHOOK_TIMEOUT", null, connected, null)))), timeoutMs);

      // Node asks this for the host's addresses (all of them: happy eyeballs) and connects only to what it hands back: the addresses it
      // checked, from one DNS answer.
      const guard: LookupFunction = (hostname, options, callback) => {
        lookup(hostname, { all: true }, (error, addresses) => {
          if (error) return callback(error, "");
          if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address))) {
            addressRefused = true;
            return callback(refused("WEBHOOK_ADDRESS_REFUSED"), "");
          }
          if (options.all) callback(null, addresses);
          else callback(null, addresses[0]!.address, addresses[0]!.family);
        });
      };

      try {
        req = request(
          {
            hostname: host,
            port: plain ? 80 : 443,
            path: target.pathname + target.search,
            method,
            headers: body === null ? headers : { ...headers, "content-length": String(Buffer.byteLength(body)) },
            agent: false, // a socket of its own, connected to an address checked for this call
            ...(literal ? {} : { lookup: guard, ...(plain ? {} : { servername: host }) }),
          },
          (response) => {
            res = response;
            // a 3xx is a status like any other: https.request follows nothing
            const location = response.headers.location;
            answer = {
              status: response.statusCode ?? 0,
              retryAfterMs: retryAfterMs(response.headers["retry-after"] ?? null),
              location: typeof location === "string" ? location : null,
              headers: response.headers,
            };
            const done = () => settle(() => resolve(answered()));
            let read = 0;
            response.on("data", (chunk: Buffer) => {
              if (keep) chunks.push(chunk.subarray(0, Math.max(0, maxBytes - read)));
              read += chunk.length;
              if (read >= maxBytes) {
                cut = true;
                done(); // the rest is never read
              }
            });
            response.on("end", done);
            response.on("error", () => settle(() => resolve(answered(true)))); // the answer came; a body that breaks off does not change it
          },
        );
      } catch {
        // Node refused to build the request (a header value it cannot send, for example): nothing left, and a retry would fail the same way
        return settle(() => reject(refused("WEBHOOK_REQUEST_INVALID")));
      }
      req.on("socket", (socket) => socket.once(plain ? "connect" : "secureConnect", () => void (connected = true)));
      req.on("error", (error) =>
        settle(() => {
          if (answer) resolve(answered(true));
          else if (addressRefused) reject(refused("WEBHOOK_ADDRESS_REFUSED"));
          else if (certificateCode && CERTIFICATE.test(String((error as { code?: unknown }).code ?? ""))) reject(new ProviderError("PAGE_CERTIFICATE", null, false, null)); // nothing left
          else if (notSent(error)) reject(new ProviderError("WEBHOOK_UNREACHABLE", null, false, null)); // no DNS answer, no connection
          else reject(new ProviderError("WEBHOOK_NETWORK", null, connected, null)); // after the handshake it may have got through
        }),
      );
      if (body === null) req.end();
      else req.end(body);
    });
  };
}

export function createSafePost(opts: SafePostOptions = {}): SafePost {
  const send = createSafeRequest(opts);
  return (url, body, headers) => send("POST", url, body, headers).then(({ status, retryAfterMs }) => ({ status, retryAfterMs }));
}

// Task 29: a page of a business's own website (the A2P review reads its home page and privacy policy), through the same guard. GET only,
// at most 64 KB of the body as text, no redirect followed: a 3xx comes back with the address it names.
export type SafeGet = (url: string) => Promise<{ status: number; location: string | null; text: string }>;
export function createSafeGet(opts: SafePostOptions = {}): SafeGet {
  const send = createSafeRequest(opts);
  return (url) => send("GET", url, null, { accept: "text/html, text/plain;q=0.9, */*;q=0.1" }).then(({ status, location, body }) => ({ status, location, text: body }));
}
export const safeGet = createSafeGet();

// Audit Task 4: a public page for the audit's reader. The caller sends its own headers (the bot's agent string); `cut` is true when the
// body was longer than maxBytes and was cut there; `partial` is true when it stopped early (the timer, or the connection broke off).
export type SafePage = (url: string, headers: Record<string, string>) => Promise<{ status: number; location: string | null; text: string; contentType: string | null; hsts: boolean; cut: boolean; partial: boolean }>;
export function createSafePage(opts: SafePageOptions = {}): SafePage {
  const send = createSafeRequest(opts, true);
  return (url, headers) =>
    send("GET", url, null, headers).then(({ status, location, body, headers: answer, cut, partial }) => ({
      status,
      location,
      text: body,
      contentType: answer["content-type"] ?? null,
      hsts: answer["strict-transport-security"] !== undefined,
      cut,
      partial,
    }));
}

/** The engine's default post (run.ts). */
export const safePost = createSafePost();
