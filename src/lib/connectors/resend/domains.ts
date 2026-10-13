// The client's domain and webhook in its own Resend account (engine Task 58), with its Full access key (EN137). Facts: task-58-verify.md
// rows 7-17 (domains) and 24-25 (webhooks). Nothing here is stored: the connect and check actions decide what to keep.
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import { domainState, type DomainView, RESEND_EVENTS, type ResendRecord } from "./spec";
import { resendCall } from "./client";

type Domain = { id: string; name: string; status: string; records?: unknown; capabilities?: unknown };
type Webhook = { id: string; endpoint?: unknown; signing_secret?: unknown };

// ponytail: the first page of the account's domains (Free 3, Pro 10, row 43); an account with more than a page may add the name again,
// which Resend refuses as "registered already". Page through `has_more` if Scale clients appear.
/**
 * The domain's id in the client's account: the one already there with this name (connecting again), else a new one (row 17: a domain is
 * active on one Resend team at a time, so a name another account holds is refused there, 403).
 */
export async function findOrAddDomain(clientId: number, key: string, name: string): Promise<string> {
  const listed = await resendCall<{ data?: Domain[] }>(clientId, key, "/domains");
  const found = (Array.isArray(listed.data) ? listed.data : []).find((d) => d.name === name);
  if (found) return found.id;
  return (await resendCall<Domain>(clientId, key, "/domains", { method: "POST", body: { name } })).id;
}

/** The domain's id by name; null when the client's account no longer has it. */
export async function domainIdOf(clientId: number, key: string, name: string): Promise<string | null> {
  const listed = await resendCall<{ data?: Domain[] }>(clientId, key, "/domains");
  return (Array.isArray(listed.data) ? listed.data : []).find((d) => d.name === name)?.id ?? null;
}

/** Starts Resend's check of the records (row 13: it answers only {object, id}; the statuses come from reading the domain again). */
export const verifyDomain = (clientId: number, key: string, id: string) => resendCall<unknown>(clientId, key, `/domains/${encodeURIComponent(id)}/verify`, { method: "POST" });

/** The domain as the card shows it: its status in words and every record exactly as Resend gave it (carry 6). */
export async function readDomain(clientId: number, key: string, id: string): Promise<Omit<DomainView, "dmarc">> {
  const domain = await resendCall<Domain>(clientId, key, `/domains/${encodeURIComponent(id)}`);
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
  const secret = found?.signing_secret ?? (await resendCall<Webhook>(clientId, key, "/webhooks", { method: "POST", body: { endpoint, events: RESEND_EVENTS } })).signing_secret;
  if (typeof secret !== "string" || !/^whsec_[A-Za-z0-9+/=]+$/.test(secret)) throw new ProviderError("RESEND_ANSWER_INVALID", 200, true, null);
  return secret;
}
