// "Send a text" through the client's own GoHighLevel account (engine Task 70; task-70-verify.md, EN131-EN135). The token is the core GHL
// connection's own, read from Vault through ghl_token_read for this call only, never copied, logged or put into an error. Before each
// send the GHL contact is read: GoHighLevel's do-not-disturb (the whole contact, or texts active or permanent) turns on the contact's
// texts switch as GoHighLevel's and fails the step GHL_DND, without recording an opt-out (EN133: GHL also sets it after carrier delivery
// errors, which are not the person's choice). At most once: GoHighLevel documents no idempotency key (row 13), so a lost answer stays
// unknown and is never sent again (step.ts).
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import type { SmsSender } from "@/lib/connectors/sms";
import { createGhlClient, type GhlClient } from "@/lib/ghl/client";
import { createThrottle, type Throttle } from "@/lib/ghl/throttle";
import { GhlAuthError, GhlRateLimitError, GhlRequestError, smsDndOn } from "@/lib/ghl/types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { countRequests } from "@/lib/sync/worker";

// A2P error 30034 ("Message from an Unregistered Number", verify row 28): the campaign or the number's link is missing in GoHighLevel. A
// hold like Twilio's 21608 (EN112, EN134): the connection is marked and the step waits for the owner to fix it and turn texting on again.
const UNREGISTERED = /\b30034\b/;

/**
 * A GoHighLevel failure as the engine reads it (only the code is kept: GHL's own words never travel on). 401/403: the key (auth). 429: a
 * rate limit with GHL's wait. Status 0: sent and then lost (unknown on a send) unless the client says it was never sent (transient). 5xx:
 * reached, unknown on a send. A 2xx without what the call needs: reached, unknown. Any other 4xx: permanent, except 30034 (a hold).
 */
export function toProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof GhlAuthError) return new ProviderError(`GHL_HTTP_${error.status}`, error.status, true, null);
  if (error instanceof GhlRateLimitError) return new ProviderError("GHL_HTTP_429", 429, false, error.retryAfterMs);
  if (error instanceof GhlRequestError) {
    if (error.status === 0) return error.repeatable ? new ProviderError("GHL_UNREACHABLE", null, false, null) : new ProviderError("GHL_TIMEOUT", null, true, null);
    if (error.status >= 400 && error.status < 500 && UNREGISTERED.test(`${error.ghlCode ?? ""} ${error.message}`)) return new ProviderError("GHL_A2P_UNREGISTERED", 401, true, null);
    if (error.status >= 200 && error.status < 300) return new ProviderError("GHL_ANSWER_INVALID", error.status, true, null);
    return new ProviderError(`GHL_HTTP_${error.status}`, error.status, true, null);
  }
  return new ProviderError("UNEXPECTED", null, true, null);
}

// A database error before anything left: a code on the ladder, never reached (twilio/client.ts's notReached).
const notReached = (code: string | undefined) => new ProviderError(code && /^[0-9A-Z]{5}$/.test(code) ? `DB_${code}` : "UNEXPECTED", null, false, null);

export type GhlTexting = { ghl: GhlClient; locationId: string; count: () => number };

// One throttle per GoHighLevel location for the whole process (review M2): sends and the reply poll of one location share its window.
// ponytail: per process; several server instances each keep their own window, so a location's burst can reach N times the limit. Share the
// window through the database (as ghl_connections.requests_today counts the day) if instances multiply.
const THROTTLES = new Map<string, Throttle>();
export function throttleFor(locationId: string): Throttle {
  let throttle = THROTTLES.get(locationId);
  if (!throttle) THROTTLES.set(locationId, (throttle = createThrottle()));
  return throttle;
}

/**
 * The client's GoHighLevel client for texting: the texting switch (connections 'ghl') must be connected, and the core GHL connection too;
 * else GHL_TEXTING_OFF (auth class, nothing sent: the step waits for the owner). `texting: false` skips the switch (enableGhlTexting's
 * check, before the switch exists). The token is read for this call only. `deadline`: a poll's.
 */
export async function ghlTexting(db: ScopedDb, opts: { texting?: boolean; deadline?: number } = {}): Promise<GhlTexting> {
  const [texting, core] = await Promise.all([
    db.select("connections", "status").eq("provider", "ghl").maybeSingle(),
    db.select("ghl_connections", "ghl_location_id, status").maybeSingle(),
  ]);
  for (const result of [texting, core]) if (result.error) throw notReached(result.error.code);
  const off = new ProviderError("GHL_TEXTING_OFF", 401, false, null);
  if ((opts.texting ?? true) && (texting.data as { status: string } | null)?.status !== "connected") throw off;
  const connection = core.data as { ghl_location_id: string; status: string } | null;
  if (connection?.status !== "connected") throw off;
  const token = await db.rpc("ghl_token_read", {});
  if (token.error) throw notReached(token.error.code);
  if (!token.data) throw off;
  const counted = countRequests(throttleFor(connection.ghl_location_id));
  try {
    const ghl = createGhlClient({ token: token.data, locationId: connection.ghl_location_id, throttle: counted.throttle, deadline: opts.deadline });
    return { ghl, locationId: connection.ghl_location_id, count: counted.count };
  } catch {
    throw off; // a token that cannot be sent (createGhlClient refuses it without quoting it)
  }
}

/** The requests a call made count against the client's daily GHL budget with the sync's (ghl_requests_add); a count lost is only logged. */
export async function countGhlRequests(db: ScopedDb, count: number): Promise<void> {
  if (count === 0) return;
  const { error } = await db.rpc("ghl_requests_add", { p_count: count });
  if (error) console.error("ghl: requests not counted", { code: `DB_${error.code ?? "unknown"}` });
}

// The GoHighLevel contact for one of ours: its sync_map row, else an upsert by the number the gate checked and the first name (GHL matches
// an existing contact by phone; nothing else is sent, so no do-not-disturb field is ever written: verify row 16), mapped once.
async function ghlContactId(db: ScopedDb, ghl: GhlClient, contactId: number, to: string): Promise<string> {
  const mapped = await db.select("sync_map", "ghl_id").eq("record_type", "contact").eq("local_id", contactId).maybeSingle();
  if (mapped.error) throw notReached(mapped.error.code);
  const known = (mapped.data as { ghl_id: string } | null)?.ghl_id;
  if (known) return known;
  const contact = await db.select("contacts", "first_name").eq("id", contactId).maybeSingle();
  if (contact.error) throw notReached(contact.error.code);
  const firstName = (contact.data as { first_name: string | null } | null)?.first_name ?? undefined;
  const { id } = await ghl.upsertContact({ phone: to, ...(firstName ? { firstName } : {}) });
  const map = await db.upsert("sync_map", { record_type: "contact", local_id: contactId, ghl_id: id }, { onConflict: "client_id,record_type,local_id", ignoreDuplicates: true });
  if (map.error && map.error.code !== "23505") throw notReached(map.error.code); // 23505: that GHL id is another contact's
  return id;
}

/** The sender for the client of `db`: its own GoHighLevel location, through the core connection's token. */
export function ghlSmsSender(db: ScopedDb): SmsSender {
  return {
    async send({ to, body, messageId }) {
      const message = await db.select("messages", "contact_id").eq("id", messageId).maybeSingle();
      if (message.error) throw notReached(message.error.code);
      const contactId = (message.data as { contact_id: number | null } | null)?.contact_id ?? null;
      if (contactId === null) throw new ProviderError("NO_CONTACT", null, false, null);
      const { ghl, count } = await ghlTexting(db);
      try {
        let ghlId: string;
        try {
          ghlId = await ghlContactId(db, ghl, contactId, to);
          if (smsDndOn(await ghl.getContact(ghlId))) {
            const switched = await db.rpc("contact_dnd_auto", { p_contact_id: contactId, p_channels: ["sms"], p_on: true, p_source: "ghl" });
            if (switched.error) throw notReached(switched.error.code);
            throw new ProviderError("GHL_DND", 400, false, null);
          }
        } catch (error) {
          // the text was not sent yet: a lost read or upsert is safe to try again (never an unknown outcome)
          const failed = toProviderError(error);
          throw failed.reached ? new ProviderError(failed.code, failed.status, false, failed.retryAfterMs) : failed;
        }
        try {
          return { providerId: (await ghl.sendSms({ contactId: ghlId, message: body, toNumber: to })).messageId };
        } catch (error) {
          throw toProviderError(error);
        }
      } finally {
        await countGhlRequests(db, count());
      }
    },
  };
}
