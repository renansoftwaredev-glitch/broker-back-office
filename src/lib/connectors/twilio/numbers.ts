// The client's Messaging Service and numbers in its own Twilio account (engine Task 27, EN28 4-6), as task-27-verify.md records Twilio's
// API: Messaging Services (rows 22-32), IncomingPhoneNumbers (33-37), AvailablePhoneNumbers Local and the Pricing API (38-42).
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import type { TwilioNumber } from "./spec";
import { type TwilioAuth, twilioCall } from "./client";

type Service = { sid: string; friendly_name?: string };
type Incoming = { sid: string; phone_number: string; friendly_name?: string; sms_url?: string | null; sms_application_sid?: string | null; voice_url?: string | null };

// ponytail: one page each of Twilio's largest page size (1000 numbers, 1000 services) and at most MAX_SERVICES services walked; an
// account past that shows its extra numbers as "not in use", and attaching one still meets 21712 if it is on another service.
const PAGE = { PageSize: "1000" };
const MAX_SERVICES = 100;

/**
 * The client's own Messaging Service: the stored one when it still exists in this account; else the account's service named exactly
 * "Trifecta <client id>" (review I1: after a Disconnect the stored id is gone, but the service and its numbers stay in the client's
 * account, so connecting again takes them back); else a new one with that name. Either way inbound texts go to `inboundUrl` and a number's
 * own SMS address no longer overrides it (row 24: UseInboundWebhookOnNumber=false), so replies and STOP reach Trifecta. Each text sets its
 * own status address, so the service has none.
 */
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
  const name = `Trifecta ${clientId}`;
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

/** The PN SIDs on each Messaging Service of the account (EN113: a number's service is visible only from the service's side). */
async function serviceMembers(auth: TwilioAuth): Promise<Map<string, string>> {
  const { services = [] } = await twilioCall<{ services?: Service[] }>(auth, "messaging", "/v1/Services", { query: PAGE });
  const owner = new Map<string, string>();
  for (const service of services.slice(0, MAX_SERVICES)) {
    const { phone_numbers = [] } = await twilioCall<{ phone_numbers?: { sid: string }[] }>(auth, "messaging", `/v1/Services/${service.sid}/PhoneNumbers`, { query: PAGE });
    for (const n of phone_numbers) owner.set(n.sid, service.sid);
  }
  return owner;
}

/** The account's numbers: ours (on the client's service), used elsewhere (on another service, or with an SMS address or app of their
 *  own), or not in use. */
export async function listNumbers(auth: TwilioAuth, serviceSid: string | null): Promise<TwilioNumber[]> {
  const [{ incoming_phone_numbers: numbers = [] }, members] = await Promise.all([
    twilioCall<{ incoming_phone_numbers?: Incoming[] }>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers.json`, { query: PAGE }),
    serviceMembers(auth),
  ]);
  return numbers.map((n) => {
    const on = members.get(n.sid);
    const state = on && on === serviceSid ? "ours" : on || n.sms_url || n.sms_application_sid ? "elsewhere" : "free";
    return { provider_ref: n.sid, e164: n.phone_number, name: n.friendly_name || n.phone_number, state };
  });
}

/** One of the account's numbers (404 when it is not this account's). */
export const readNumber = (auth: TwilioAuth, sid: string) =>
  twilioCall<Incoming>(auth, "api", `/2010-04-01/Accounts/${auth.accountSid}/IncomingPhoneNumbers/${sid}.json`);

const twilioCode = (error: unknown, code: number) => error instanceof ProviderError && error.code === `TWILIO_${code}`;

/** Adds a number to the client's service: "attached", or "elsewhere" when another service holds it (21712; 21710 is already ours). */
export async function attachNumber(auth: TwilioAuth, serviceSid: string, numberSid: string): Promise<"attached" | "elsewhere"> {
  try {
    await twilioCall(auth, "messaging", `/v1/Services/${serviceSid}/PhoneNumbers`, { method: "POST", form: { PhoneNumberSid: numberSid } });
    return "attached";
  } catch (error) {
    if (twilioCode(error, 21710)) return "attached";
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
