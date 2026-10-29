// The client's domain and webhook in its own Resend account (engine Task 58), with its Full access key (EN137). Facts: task-58-verify.md
// rows 7-17 (domains) and 24-25 (webhooks). Nothing here is stored: the connect and check actions decide what to keep.
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import { domainState, type DomainView, REPLIES_REFUSED, REPLIES_UNREACHED, RESEND_EVENTS, RESEND_REPLY_DOMAIN_REFUSED, type ReplyView, replyDomainOf, replyState, type ResendRecord } from "./spec";
import { resendCall } from "./client";

type Domain = { id: string; name: string; status: string; records?: unknown; capabilities?: unknown };
type Webhook = { id: string; endpoint?: unknown; signing_secret?: unknown; events?: unknown };
// Task R6d-3: the reply subdomain receives only (create-domain's capabilities, each 'enabled' or 'disabled'; at least one must be enabled)
// [R: https://resend.com/docs/api-reference/domains/create-domain]
const RECEIVING_ONLY = { sending: "disabled", receiving: "enabled" } as const;

// Task R6d-3c (C255): the account's domain named `name`, read page by page. Resend's list takes `limit` (1 to 100) and `after` (the last id
// of the page before) and says `has_more`; with no `limit` it still lists every domain, for backward compatibility only, while its newer
// lists always page [R: https://resend.com/docs/api-reference/domains/list-domains, https://resend.com/docs/api-reference/pagination].
// ponytail: at most MAX_PAGES pages (5,000 domains [A]); past them a name reads as not there (adding it again is refused, 403).
const PAGE = 100;
const MAX_PAGES = 50;
async function domainNamed(clientId: number, key: string, name: string): Promise<Domain | undefined> {
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const listed = await resendCall<{ data?: Domain[]; has_more?: unknown }>(clientId, key, `/domains?limit=${PAGE}${after ? `&after=${encodeURIComponent(after)}` : ""}`);
    const domains = Array.isArray(listed.data) ? listed.data : [];
    const found = domains.find((d) => d.name === name);
    if (found || listed.has_more !== true || domains.length === 0) return found;
    after = domains.at(-1)!.id;
  }
  return undefined;
}

/**
 * The domain's id in the client's account: the one already there with this name (connecting again), else a new one (row 17: a domain is
 * active on one Resend team at a time, so a name another account holds is refused there, 403).
 */
export async function findOrAddDomain(clientId: number, key: string, name: string, capabilities?: typeof RECEIVING_ONLY): Promise<string> {
  const found = await domainNamed(clientId, key, name);
  if (found) return found.id;
  return (await resendCall<Domain>(clientId, key, "/domains", { method: "POST", body: { name, ...(capabilities && { capabilities }) } })).id;
}

/**
 * Task R6d-3: the client's reply subdomain (reply.<domain>) in its Resend account, added for receiving only when it is not there yet
 * (connecting before this release, or a Check again after a failed add), then checked when `verify`; its status in words and its record
 * (the MX to add at the domain host). Any Resend failure here reads as "not set up yet": it never stops the domain's own connection.
 */
export async function replyDomainView(clientId: number, key: string, domain: string, opts: { verify: boolean }): Promise<ReplyView> {
  const name = replyDomainOf(domain);
  try {
    const id = await findOrAddDomain(clientId, key, name, RECEIVING_ONLY);
    // EN478 R2: read first; verify only one that is not verified yet (a verify marks it pending while Resend checks)
    let got = await getDomain(clientId, key, id);
    // EN478 R5: a reply.<domain> already in the account that does not receive (a sending domain made by hand, or another client's) is not
    // the reply subdomain: a Reply-To there would send replies to whoever runs its MX. Refused, in the same words; nothing is asked of it.
    if (!receivingOn(got)) return { domain: name, words: REPLIES_REFUSED, receiving: false, records: [], code: RESEND_REPLY_DOMAIN_REFUSED, exists: true };
    if (opts.verify && got.status !== "verified") {
      await verifyDomain(clientId, key, id);
      got = await getDomain(clientId, key, id);
    }
    return { domain: name, ...replyState(got), records: viewOf(got).records, exists: true };
  } catch (failure) {
    if (!(failure instanceof ProviderError)) throw failure;
    console.error("resend: reply domain not set up", { code: failure.code, clientId });
    // EN477 M2: a rate limit, an outage or no answer says nothing about the subdomain: receiving null keeps what is stored
    if (passing(failure)) return { domain: name, words: REPLIES_UNREACHED, receiving: null, records: [] };
    // M10: refused for good (a domain limit, a name another account holds): said so, and no record to add
    return { domain: name, words: REPLIES_REFUSED, receiving: false, records: [], code: RESEND_REPLY_DOMAIN_REFUSED };
  }
}
const passing = (failure: ProviderError) =>
  failure.status === null || failure.status === 408 || failure.status === 429 || failure.status >= 500 || failure.code === "RESEND_ANSWER_INVALID";

/** The domain's id by name; null when the client's account no longer has it. */
export async function domainIdOf(clientId: number, key: string, name: string): Promise<string | null> {
  return (await domainNamed(clientId, key, name))?.id ?? null;
}

/** Starts Resend's check of the records (row 13: it answers only {object, id}; the statuses come from reading the domain again). */
export const verifyDomain = (clientId: number, key: string, id: string) => resendCall<unknown>(clientId, key, `/domains/${encodeURIComponent(id)}/verify`, { method: "POST" });

const getDomain = (clientId: number, key: string, id: string) => resendCall<Domain>(clientId, key, `/domains/${encodeURIComponent(id)}`);
// Its receiving capability, as retrieve-domain gives it ({sending, receiving}, each "enabled" or "disabled"; receiving is disabled unless
// asked for) [R: https://resend.com/docs/api-reference/domains/get-domain]
const receivingOn = (domain: Domain) => typeof domain.capabilities === "object" && domain.capabilities !== null && (domain.capabilities as { receiving?: unknown }).receiving === "enabled";

/** The domain as the card shows it: its status in words and every record exactly as Resend gave it (carry 6). */
export async function readDomain(clientId: number, key: string, id: string): Promise<Omit<DomainView, "dmarc" | "replies">> {
  return viewOf(await getDomain(clientId, key, id));
}
function viewOf(domain: Domain): Omit<DomainView, "dmarc" | "replies"> {
  const records = (Array.isArray(domain.records) ? domain.records : []).filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null).map(
    (r): ResendRecord => ({
      type: String(r.type ?? ""),
      name: String(r.name ?? ""),
      value: String(r.value ?? ""),
      ttl: String(r.ttl ?? ""),
      status: String(r.status ?? ""),
      ...(typeof r.priority === "number" && { priority: r.priority }),
    }),
  );
  return { domain: domain.name, status: domain.status, ...domainState(domain), records };
}

/**
 * The webhook in the client's account that posts to `endpoint`, with the events Trifecta reads (RESEND_EVENTS), and its signing secret:
 * the one already there (connecting again; row 25: the list holds the secret), else a new one (EN140: made by API, no paste step).
 */
export async function ensureWebhook(clientId: number, key: string, endpoint: string): Promise<string> {
  const listed = await resendCall<{ data?: Webhook[] }>(clientId, key, "/webhooks");
  const found = (Array.isArray(listed.data) ? listed.data : []).find((w) => w.endpoint === endpoint && typeof w.signing_secret === "string");
  // Task R6d-3: a webhook made before email.received was asked for hears it from the next connect on (update-webhook: PATCH /webhooks/{id}
  // with its events [R: https://resend.com/docs/api-reference/webhooks/update-webhook])
  const events = Array.isArray(found?.events) ? found.events : [];
  if (found && RESEND_EVENTS.some((e) => !events.includes(e))) {
    await resendCall<unknown>(clientId, key, `/webhooks/${encodeURIComponent(found.id)}`, { method: "PATCH", body: { events: RESEND_EVENTS } });
  }
  const secret = found?.signing_secret ?? (await resendCall<Webhook>(clientId, key, "/webhooks", { method: "POST", body: { endpoint, events: RESEND_EVENTS } })).signing_secret;
  if (typeof secret !== "string" || !/^whsec_[A-Za-z0-9+/=]+$/.test(secret)) throw new ProviderError("RESEND_ANSWER_INVALID", 200, true, null);
  return secret;
}
