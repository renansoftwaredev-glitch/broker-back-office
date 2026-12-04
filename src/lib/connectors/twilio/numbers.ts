// The client's Messaging Service and numbers in its own Twilio account (engine Task 27, EN28 4-6), as task-27-verify.md records Twilio's
// API: Messaging Services (rows 22-32), IncomingPhoneNumbers (33-37), AvailablePhoneNumbers Local and the Pricing API (38-42).
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import { getBrand } from "@/lib/brand";
import type { TwilioNumber } from "./spec";
import { type TwilioAuth, twilioCall } from "./client";

type Service = { sid: string; friendly_name?: string; inbound_request_url?: string | null; use_inbound_webhook_on_number?: boolean };
type Incoming = { sid: string; phone_number: string; friendly_name?: string; trunk_sid?: string | null } & Partial<Record<keyof NumberSettings, string | null>>;

// ponytail: one page each of Twilio's largest page size (1000 numbers, 1000 services) and at most MAX_SERVICES services walked; an
// account past that shows its extra numbers as "free", and using one still meets 21712 if it is on another service.
const PAGE = { PageSize: "1000" };
const MAX_SERVICES = 100;

/**
 * The client's own Messaging Service: the stored one when it still exists in this account; else the account's service named exactly
 * "Trifecta <client id>" (review I1: after a Disconnect the stored id is gone, but the service and its numbers stay in the client's
 * account, so connecting again takes them back); else a new one with that name. Either way inbound texts go to `inboundUrl` and a number's
 * own SMS address no longer overrides it (row 24: UseInboundWebhookOnNumber=false), so replies and STOP reach Trifecta. Each text sets its
 * own status address, so the service has none.
 */
/** Broker P0 Task 10: the name of the Messaging Service the app makes for a client, which the client sees in its Twilio Console. */
export const twilioServiceName = (brandName: string, clientId: number): string => `${brandName} ${clientId}`;

export async function ensureService(auth: TwilioAuth, clientId: number, storedSid: string | null, inboundUrl: string): Promise<string> {
  const settings = { InboundRequestUrl: inboundUrl, InboundMethod: "POST", UseInboundWebhookOnNumber: "false" };
  const reuse = async (sid: string): Promise<boolean> => {
    try {
      await twilioCall<Service>(auth, "messaging", `/v1/Services/${sid}`, { method: "POST", form: settings });
      return true;
    } catch (error) {
      if (error instanceof ProviderError && error.status === 404) return false; // gone (another account, or deleted in Twilio)
      throw error;
    }
  };
  if (storedSid && /^MG[0-9a-f]{32}$/.test(storedSid) && (await reuse(storedSid))) return storedSid;
  const name = twilioServiceName((await getBrand()).name, clientId);
  // ponytail: one page of 1000 services; an account with more could miss its own and get a second "Trifecta <id>"
  const { services = [] } = await twilioCall<{ services?: Service[] }>(auth, "messaging", "/v1/Services", { query: PAGE });
  const named = services.find((service) => service.friendly_name === name && /^MG[0-9a-f]{32}$/.test(service.sid));
  if (named && (await reuse(named.sid))) return named.sid;
  const made = await twilioCall<Service>(auth, "messaging", "/v1/Services", { method: "POST", form: { FriendlyName: name, ...settings } });
  if (!/^MG[0-9a-f]{32}$/.test(made.sid ?? "")) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
  return made.sid;
}

/** The numbers on one Messaging Service (its senders), as Twilio lists them. */
export async function serviceNumbers(auth: TwilioAuth, serviceSid: string): Promise<{ sid: string; phone_number: string }[]> {
  const { phone_numbers = [] } = await twilioCall<{ phone_numbers?: { sid: string; phone_number: string }[] }>(auth, "messaging", `/v1/Services/${serviceSid}/PhoneNumbers`, {
    query: PAGE,
  });
  return phone_numbers.filter((n) => /^PN[0-9a-f]{32}$/.test(n.sid) && /^\+[1-9][0-9]{1,14}$/.test(n.phone_number));
}

/** The account's Messaging Services, as Twilio lists them (one page, at most MAX_SERVICES). */
export async function listServices(auth: TwilioAuth): Promise<Service[]> {
  const { services = [] } = await twilioCall<{ services?: Service[] }>(auth, "messaging", "/v1/Services", { query: PAGE });
  return services.filter((service) => /^MG[0-9a-f]{32}$/.test(service.sid)).slice(0, MAX_SERVICES);
}

/** One Messaging Service of the account, read only (F2-O: a shared one is never changed); null when it is not this account's (404). */
export async function readService(auth: TwilioAuth, sid: string): Promise<Service | null> {
  try {
    return await twilioCall<Service>(auth, "messaging", `/v1/Services/${sid}`);
  } catch (error) {
    if (error instanceof ProviderError && error.status === 404) return null;
    throw error;
  }
}

/** The service holding each number of the account, by PN SID (EN113: a number's service is visible only from the service's side). */
export async function serviceMembers(auth: TwilioAuth): Promise<Map<string, { sid: string; name: string }>> {
  const owner = new Map<string, { sid: string; name: string }>();
  for (const service of await listServices(auth)) {
    for (const n of await serviceNumbers(auth, service.sid)) owner.set(n.sid, { sid: service.sid, name: service.friendly_name || service.sid });
  }
  return owner;
}

/** A web address's host, for the words ("texts go to ghl.example.com"); null when there is none to read. */
export const hostOf = (url: string | null | undefined): string | null => (url && URL.canParse(url) ? new URL(url).host : null);

/**
 * The account's numbers (F2-O, EN963): in use here (recorded for the client; on the CRM's own service, on it), used elsewhere and where
 * (another service, its own SMS address, a Twilio app; on a shared service, the other app's), or free; and what one press does: use it
 * (the CRM's own service), move it here (a shared service, EN964), or move it back (one the CRM moved). A number on another service has
 * no press: that service is chosen instead. Fix round 1: any number with a stored move offers Move back, whatever its state (a half-done
 * move, a put-back that failed at Disconnect: I3); Move here waits while the shared service keeps every text at one address (m4); where its
 * calls go is said too (m6: a move takes them).
 */
export async function listNumbers(
  auth: TwilioAuth,
  serviceSid: string | null,
  mode: { shared: boolean; recorded: Set<string>; moved: Set<string>; oneAddress: boolean },
): Promise<TwilioNumber[]> {
  const [{ incoming_phone_numbers: numbers = [] }, members] = await Promise.all([
    twilioCall<{ incoming_phone_numbers?: Incoming[] }>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers.json`, { query: PAGE }),
    serviceMembers(auth),
  ]);
  const said = (n: Incoming, smsToo: boolean): string | null => {
    const [sms, voice] = [hostOf(n.sms_url), hostOf(n.voice_url)];
    const texts = !smsToo ? null : n.sms_application_sid ? "a Twilio app" : (sms ?? (n.sms_url ? "another address" : null));
    const calls = n.voice_application_sid ? "a Twilio app" : (voice ?? (n.voice_url ? "another address" : null));
    if (texts && texts === calls) return `texts and calls go to ${texts}`;
    return [texts && `texts go to ${texts}`, calls && `calls go to ${calls}`].filter(Boolean).join("; ") || null;
  };
  return numbers.map((n): TwilioNumber => {
    const one = { provider_ref: n.sid, e164: n.phone_number, name: n.friendly_name || n.phone_number };
    const on = members.get(n.sid);
    const onOurs = on?.sid === serviceSid;
    const own = said(n, true);
    const press = mode.shared ? (mode.oneAddress ? null : "move") : "use";
    const shown = ((): TwilioNumber => {
      if (mode.recorded.has(n.sid) || (onOurs && !mode.shared)) return { ...one, state: "ours", where: null, action: null };
      if (on && !onOurs) return { ...one, state: "elsewhere", where: `on the Messaging Service ${on.name}`, action: null };
      if (on) return { ...one, state: "elsewhere", where: own ?? `on the Messaging Service ${on.name}`, action: press };
      if (n.sms_url || n.sms_application_sid) return { ...one, state: "elsewhere", where: own, action: press };
      return { ...one, state: "free", where: said(n, false), action: press };
    })();
    return mode.moved.has(n.sid) ? { ...shown, action: "back" } : shown;
  });
}

// F2-O (EN964): a number's own SMS and voice settings, by Twilio's field names and as its answer gives them: what a move stores first and a
// move back puts back exactly (an app SID takes over its addresses, so it is kept too).
const NUMBER_FIELDS = {
  SmsUrl: "sms_url",
  SmsMethod: "sms_method",
  SmsFallbackUrl: "sms_fallback_url",
  SmsFallbackMethod: "sms_fallback_method",
  SmsApplicationSid: "sms_application_sid",
  VoiceUrl: "voice_url",
  VoiceMethod: "voice_method",
  VoiceFallbackUrl: "voice_fallback_url",
  VoiceFallbackMethod: "voice_fallback_method",
  VoiceApplicationSid: "voice_application_sid",
  StatusCallback: "status_callback",
  StatusCallbackMethod: "status_callback_method",
} as const;
export type NumberSettings = Record<(typeof NUMBER_FIELDS)[keyof typeof NUMBER_FIELDS], string>;
export const numberSettings = (n: Incoming): NumberSettings =>
  Object.fromEntries(Object.values(NUMBER_FIELDS).map((key) => [key, typeof n[key] === "string" ? n[key] : ""])) as NumberSettings;
// an empty method is left out (review m7d: Twilio always gives one; an empty one sent could be refused), every address and app is sent
export const settingsForm = (b: Partial<NumberSettings>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(NUMBER_FIELDS)
      .map(([param, key]) => [param, typeof b[key] === "string" ? b[key] : ""] as const)
      .filter(([param, value]) => value !== "" || !param.endsWith("Method")),
  );

/** Sets the number's own settings: the fields given; the others are kept. */
export const pointNumber = (auth: TwilioAuth, sid: string, form: Record<string, string>) =>
  twilioCall(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers/${sid}.json`, { method: "POST", form });

/** Whether the number is one of this service's senders (one read, whatever the service's size: fix round 2, re-review N3). */
export async function onService(auth: TwilioAuth, serviceSid: string, numberSid: string): Promise<boolean> {
  try {
    await twilioCall(auth, "messaging", `/v1/Services/${serviceSid}/PhoneNumbers/${numberSid}`);
    return true;
  } catch (error) {
    if (error instanceof ProviderError && error.status === 404) return false;
    throw error;
  }
}

/** Takes a number off a Messaging Service (the move back of one the CRM added); one already off it is fine. */
export async function detachNumber(auth: TwilioAuth, serviceSid: string, numberSid: string): Promise<void> {
  try {
    await twilioCall(auth, "messaging", `/v1/Services/${serviceSid}/PhoneNumbers/${numberSid}`, { method: "DELETE" });
  } catch (error) {
    if (!(error instanceof ProviderError && error.status === 404)) throw error;
  }
}

/** One of the account's numbers (404 when it is not this account's). */
export const readNumber = (auth: TwilioAuth, sid: string) =>
  twilioCall<Incoming>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers/${sid}.json`);

const twilioCode = (error: unknown, code: number) => error instanceof ProviderError && error.code === `TWILIO_${code}`;

/** Adds a number to the client's service: "attached"; "already" when it is on that service (21710; on a shared one it may be the other
 *  app's, so the CRM did not add it: review m3); "elsewhere" when another service holds it (21712). */
export async function attachNumber(auth: TwilioAuth, serviceSid: string, numberSid: string): Promise<"attached" | "already" | "elsewhere"> {
  try {
    await twilioCall(auth, "messaging", `/v1/Services/${serviceSid}/PhoneNumbers`, { method: "POST", form: { PhoneNumberSid: numberSid } });
    return "attached";
  } catch (error) {
    if (twilioCode(error, 21710)) return "already";
    if (twilioCode(error, 21712)) return "elsewhere";
    throw error;
  }
}

/** Up to SEARCH_SIZE [A] available local numbers with texting and calls, by US area code or by city and state, that need no address on file (EN114);
 *  "address" when Twilio found some but every one needs an address. Task R4b-4: a list to choose from, with each number's place. */
export const SEARCH_SIZE = 10;
type Available = { phone_number: string; friendly_name?: string; address_requirements?: string; locality?: string | null; region?: string | null };
export async function searchLocal(
  auth: TwilioAuth,
  where: { areaCode: string } | { city: string; state: string },
): Promise<{ e164: string; place: string | null }[] | "address"> {
  const near: Record<string, string> = "areaCode" in where ? { AreaCode: where.areaCode } : { InLocality: where.city, InRegion: where.state };
  const { available_phone_numbers: found = [] } = await twilioCall<{ available_phone_numbers?: Available[] }>(
    auth,
    "api",
    `/2010-04-01/Accounts/${auth.accountSid}/AvailablePhoneNumbers/US/Local.json`,
    { query: { ...near, SmsEnabled: "true", VoiceEnabled: "true", ExcludeAllAddressRequired: "true", PageSize: String(SEARCH_SIZE) } }, // fix round 1, m7
  );
  const usable = found.filter((n) => n.address_requirements === "none" && /^\+1[2-9][0-9]{9}$/.test(n.phone_number));
  if (usable.length === 0 && found.length > 0) return "address";
  return usable.map((n) => ({ e164: n.phone_number, place: [n.locality, n.region].filter(Boolean).join(", ") || null }));
}

/** The account's own number with this E.164, or null (Task R4b-4: a buy looks here first, so a retry never buys a second). */
export async function ownedNumber(auth: TwilioAuth, e164: string): Promise<Incoming | null> {
  const { incoming_phone_numbers: numbers = [] } = await twilioCall<{ incoming_phone_numbers?: Incoming[] }>(
    auth,
    "api",
    `/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers.json`,
    { query: { PhoneNumber: e164 } },
  );
  return numbers.find((n) => n.phone_number === e164 && /^PN[0-9a-f]{32}$/.test(n.sid)) ?? null;
}

/** Twilio's monthly price of a US local number for this account (current_price: its discounts included), or null when the Pricing API
 *  will not give it to these credentials (401/403, EN114) or gives none. Prices are per number type, not per number (row 41). */
export async function localPrice(auth: TwilioAuth): Promise<string | null> {
  try {
    const { phone_number_prices: prices = [] } = await twilioCall<{ phone_number_prices?: { number_type?: string; current_price?: unknown }[] }>(
      auth,
      "pricing",
      "/v1/PhoneNumbers/Countries/US",
    );
    const price = prices.find((p) => p.number_type === "local")?.current_price;
    return typeof price === "string" && /^\d+(\.\d+)?$/.test(price) ? price : null;
  } catch (error) {
    if (error instanceof ProviderError && (error.status === 401 || error.status === 403)) return null;
    throw error;
  }
}

/** Buys the number in the client's own account. At most once: the caller never retries a lost answer. */
export async function buyNumber(auth: TwilioAuth, e164: string): Promise<Incoming> {
  const bought = await twilioCall<Incoming>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers.json`, { method: "POST", form: { PhoneNumber: e164 } });
  if (!/^PN[0-9a-f]{32}$/.test(bought.sid ?? "")) throw new ProviderError("TWILIO_ANSWER_INVALID", 201, true, null);
  return bought;
}
