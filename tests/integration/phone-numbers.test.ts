// Task R4b-4 (Rulings EN344, EN345) end to end against the local Supabase and the Twilio mock: the top bar's dialer finds the contact a
// typed number belongs to, or (after the person's yes) makes one with the source Dialer, and the call then starts with that contact's id
// only; a call goes from the contact's last texted number, else the client's default; Settings > Phone numbers names a number and makes
// it the default (owners and admins); Add a number searches Twilio's numbers by area code or city and state with Twilio's price, and buys
// one at most once (two presses, or a retry after a lost answer, buy one), then puts it on the client's Messaging Service as a number
// connected today is. Nothing reaches Twilio: TWILIO_BASE_URL points at the mock for the whole file.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here

import { dialNumber, saveMyCalls, startCall } from "@/lib/actions/calls";
import { attachTwilioNumbers, buyTwilioNumber, connectTwilio, findTwilioNumbers } from "@/lib/actions/connections";
import { makeNumberDefault, setCallsAbroad, setNumberLabel } from "@/lib/actions/phone-numbers";
import { auditLabel } from "@/lib/audit/labels";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "./db";
import { type MockAccount, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const CELL = "+13125550190";
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
const openZone = () => ZONES.find((z) => hourIn(z) >= 12 && hourIn(z) <= 17)!;

// a client with its own connected Twilio account and `count` numbers on its service (as the Connections page leaves it)
async function twilioClient(name: string, count = 1) {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: openZone() }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  const numbers = Array.from({ length: count }, (_, i) => twilio.addNumber(account, `+1312555${String(2000 + Math.floor(Math.random() * 7000) + i)}`));
  expect((await as(owner, () => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).ok).toBe(true);
  if (count) expect((await as(owner, () => attachTwilioNumbers({ client_id: clientId, provider_refs: numbers.map((n) => n.sid) }))).ok).toBe(true);
  return { clientId, account, numbers };
}
const contactsWith = async (clientId: number, phone: string) => ok(await admin.from("contacts").select("id, source, first_name").eq("client_id", clientId).eq("phone", phone), "read the contacts");
const callOf = async (id: number) => ok(await admin.from("calls").select("contact_id, phone_number_id").eq("id", id).single(), "read the call");
const numberRows = async (clientId: number) =>
  ok(await admin.from("phone_numbers").select("id, e164, label, is_default, number_type, bought_in_app, provider_ref").eq("client_id", clientId).order("id"), "read the numbers");
const buys = (account: MockAccount) => twilio.requests.filter((r) => r.method === "POST" && r.account === account.sid && /IncomingPhoneNumbers\.json$/.test(r.path)).length;
const placed = (result: Awaited<ReturnType<typeof startCall>>) => {
  if (!result.ok || "ask" in result.data) throw new Error(`the call did not start: ${JSON.stringify(result)}`);
  return result.data.callId;
};

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  expect((await as(owner, () => saveMyCalls({ cell: CELL }))).ok).toBe(true);
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  const text = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) expect(text).not.toContain(account.token);
  expect(text).not.toContain("4845550123"); // a typed number is never logged
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------- the dialer (EN344)

test("a typed number that is a contact's finds that contact, makes no new one, and the call starts with its id", async () => {
  const { clientId } = await twilioClient("Dialer known");
  const ann = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", last_name: "Lee", phone: "+14845550123", timezone: openZone() }).select("id").single(), "add Ann").id;
  const found = await as(owner, () => dialNumber({ clientId, number: "(484) 555-0123" }));
  expect(found).toEqual({ ok: true, data: { contactId: ann, name: "Ann Lee", phone: "(484) 555-0123" } });
  expect(await contactsWith(clientId, "+14845550123")).toHaveLength(1);
  const call = placed(await as(owner, () => startCall({ clientId, contactId: ann })));
  expect((await callOf(call)).contact_id).toBe(ann);
});

test("a new number asks first; the yes makes a contact with the source Dialer, and the call starts with its id", async () => {
  const { clientId } = await twilioClient("Dialer new");
  // another client's contact with the same number is not this client's
  const elsewhere = await twilioClient("Dialer elsewhere");
  ok(await admin.from("contacts").insert({ client_id: elsewhere.clientId, first_name: "Bo", phone: "+14845550123" }).select("id"), "add Bo elsewhere");

  expect(await as(owner, () => dialNumber({ clientId, number: "484.555.0123" }))).toEqual({ ok: true, data: { ask: true, phone: "(484) 555-0123" } });
  expect(await contactsWith(clientId, "+14845550123")).toEqual([]); // asking makes nothing
  const made = await as(owner, () => dialNumber({ clientId, number: "484.555.0123", create: true }));
  if (!made.ok || !("contactId" in made.data)) throw new Error(JSON.stringify(made));
  expect(made.data).toEqual({ contactId: expect.any(Number), name: "(484) 555-0123", phone: "(484) 555-0123" });
  expect(await contactsWith(clientId, "+14845550123")).toEqual([{ id: made.data.contactId, source: "Dialer", first_name: null }]);
  // a second yes (a double click) finds the contact just made: still one
  const contactId = made.data.contactId;
  expect(await as(owner, () => dialNumber({ clientId, number: "484.555.0123", create: true }))).toMatchObject({ ok: true, data: { contactId } });
  expect(await contactsWith(clientId, "+14845550123")).toHaveLength(1);
  const call = await as(owner, () => startCall({ clientId, contactId, anyway: true }));
  expect((await callOf(placed(call))).contact_id).toBe(contactId);
});

test("letters, another country and a client the member does not reach are refused; nothing is made", async () => {
  const { clientId } = await twilioClient("Dialer refusals");
  // fix round 1, I-1 (EN350): premium, N11, Caribbean, Pacific and non-geographic numbers too
  for (const number of ["1-800-FLOWERS", "+44 20 7946 0958", "555-0123", "(876) 555-0123", "(900) 555-0199", "(911) 555-0123"]) {
    expect(await as(owner, () => dialNumber({ clientId, number, create: true }))).toEqual({ ok: false, error: "Enter a US or Canada number, like (312) 555-0123." });
  }
  const outsider = await fx.member("staff"); // assigned to nothing
  expect(await as(outsider, () => dialNumber({ clientId, number: "(484) 555-0123", create: true }))).toEqual({ ok: false, error: "This business was not found. Open it again." });
  const staff = await fx.member("staff", [clientId]); // staff on the client may dial
  expect(await as(staff, () => dialNumber({ clientId, number: "(484) 555-0124" }))).toEqual({ ok: true, data: { ask: true, phone: "(484) 555-0124" } });
  expect(ok(await admin.from("contacts").select("id").eq("client_id", clientId), "read the contacts")).toEqual([]);
});

test("call_start refuses a contact whose number is outside the US and Canada, in words, and nothing rings (fix round 1, I-1)", async () => {
  const { clientId, account } = await twilioClient("Destination refused");
  const jo = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Jo", phone: "+18765550111", timezone: openZone() }).select("id").single(), "add Jo").id;
  expect(await as(owner, () => startCall({ clientId, contactId: jo }))).toEqual({
    ok: false,
    error: "This contact's number can't be called from here. Calls go to US and Canada numbers unless an owner allows other countries. Premium and service numbers in the US and Canada, international premium-rate, satellite and network numbers, and some +1 numbers outside the US and Canada are never called.",
  });
  expect(account.calls).toHaveLength(0);
  expect(ok(await admin.from("calls").select("id").eq("client_id", clientId), "read the calls")).toEqual([]);
});

// Task C174 (C169): "Allow calls to other countries" is the client's, off by default, and only an owner changes it (audited). On, a
// contact in another country is called; a premium number never is. Off again, the other country is refused as before.
test("an owner allows calls to other countries: a UK contact is called, premium never is; an admin cannot change it", async () => {
  const { clientId, account } = await twilioClient("Calls abroad");
  const contactWith = async (first_name: string, phone: string) =>
    ok(await admin.from("contacts").insert({ client_id: clientId, first_name, phone, timezone: openZone() }).select("id").single(), "add a contact").id;
  const uk = await contactWith("Uma", "+442079460958");
  const premium = await contactWith("Pat", "+19005550111");
  const refused = { ok: false, error: "This contact's number can't be called from here. Calls go to US and Canada numbers unless an owner allows other countries. Premium and service numbers in the US and Canada, international premium-rate, satellite and network numbers, and some +1 numbers outside the US and Canada are never called." };
  expect(await as(owner, () => startCall({ clientId, contactId: uk }))).toEqual(refused);
  const adminMember = await fx.member("admin");
  expect(await as(adminMember, () => setCallsAbroad({ client_id: clientId, on: true }))).toEqual({ ok: false, error: "Only an owner can change calls to other countries." });
  expect(await as(owner, () => setCallsAbroad({ client_id: clientId, on: true }))).toEqual({ ok: true, data: { on: true } });
  const switched = async () => ok(await admin.from("audit_log").select("action, actor_user_id").eq("client_id", clientId).like("action", "messaging.calls_abroad%").order("id"), "read the audit");
  expect(await switched()).toEqual([{ action: "messaging.calls_abroad_on", actor_user_id: owner.id }]);
  expect(auditLabel("messaging.calls_abroad_on")).toBe("Allowed calls to other countries"); // not "Changed the sending rules"
  expect(await as(owner, () => startCall({ clientId, contactId: premium }))).toEqual(refused);
  expect(account.calls).toHaveLength(0);
  const call = placed(await as(owner, () => startCall({ clientId, contactId: uk })));
  expect(await callOf(call)).toMatchObject({ contact_id: uk });
  expect(account.calls).toHaveLength(1); // the owner's cell rings first; the UK number is dialled when they press 1
  superuserExec(`update public.calls set status = 'ended' where id = ${call}`);
  expect(await as(owner, () => setCallsAbroad({ client_id: clientId, on: false }))).toEqual({ ok: true, data: { on: false } });
  expect((await switched()).map((row) => row.action)).toEqual(["messaging.calls_abroad_on", "messaging.calls_abroad_off"]);
  expect(auditLabel("messaging.calls_abroad_off")).toBe("Stopped calls to other countries");
  expect(await as(owner, () => startCall({ clientId, contactId: uk }))).toEqual(refused);
});

// Task C174 pre-review (concern 3): the top bar's dialer follows the client's switch: on, a number typed with + and a code other than 1 is
// found or made as a contact and called, by call_start's rule; a +1 number outside the US and Canada stays refused (EN361). The person's
// own cell in My calls stays US and Canada only, the switch on or off.
test("with calls to other countries on, the dialer takes +44 and calls it; +1 876 stays refused; My calls' cell stays US and Canada", async () => {
  const { clientId, account } = await twilioClient("Dialer abroad");
  const typed = "+44 20 7946 0958";
  expect(await as(owner, () => dialNumber({ clientId, number: typed, create: true }))).toEqual({ ok: false, error: "Enter a US or Canada number, like (312) 555-0123." });
  expect(await as(owner, () => setCallsAbroad({ client_id: clientId, on: true }))).toEqual({ ok: true, data: { on: true } });
  expect(await as(owner, () => dialNumber({ clientId, number: typed }))).toEqual({ ok: true, data: { ask: true, phone: "+442079460958" } });
  const made = await as(owner, () => dialNumber({ clientId, number: typed, create: true }));
  if (!made.ok || !("contactId" in made.data)) throw new Error(`no contact: ${JSON.stringify(made)}`);
  const { contactId } = made.data;
  expect(await contactsWith(clientId, "+442079460958")).toEqual([{ id: contactId, source: "Dialer", first_name: null }]);
  const call = placed(await as(owner, () => startCall({ clientId, contactId })));
  expect(await callOf(call)).toMatchObject({ contact_id: contactId });
  expect(account.calls).toHaveLength(1);
  superuserExec(`update public.calls set status = 'ended' where id = ${call}`);
  const refused = "Enter a US or Canada number, like (312) 555-0123, or another country's with + and its code, like +44 20 7946 0958.";
  for (const number of ["+1 876 555 0123", "(876) 555-0123", "+1 900 555 0123"]) {
    expect(await as(owner, () => dialNumber({ clientId, number, create: true })), number).toEqual({ ok: false, error: refused });
  }
  expect(await as(owner, () => saveMyCalls({ cell: typed }))).toMatchObject({ ok: false });
  expect(ok(await admin.from("user_call_settings").select("cell_e164").eq("user_id", owner.id).single(), "read the cell").cell_e164).toBe(CELL);
});

// ---------------------------------------------------------------- the default number (EN345)

test("a call goes from the number the contact last texted with, else the default; owners and admins name a number and move the default", async () => {
  const { clientId } = await twilioClient("Default number", 2);
  const [first, second] = await numberRows(clientId);
  expect([first!.is_default, second!.is_default]).toEqual([true, false]); // the first number in is the default
  const ann = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", phone: "+13125550111", timezone: openZone() }).select("id").single(), "add Ann").id;
  const from = async () => {
    const id = placed(await as(owner, () => startCall({ clientId, contactId: ann })));
    await admin.from("calls").update({ status: "ended", created_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", id); // free for the next
    return (await callOf(id)).phone_number_id;
  };
  expect(await from()).toBe(first!.id);
  expect(await as(owner, () => makeNumberDefault({ phoneNumberId: second!.id }))).toEqual({ ok: true, data: { id: second!.id } });
  expect((await numberRows(clientId)).map((n) => n.is_default)).toEqual([false, true]);
  expect(await from()).toBe(second!.id);
  // a text Ann sent to the first number: calls to her go from it again
  ok(await admin.from("messages").insert({ client_id: clientId, contact_id: ann, channel: "sms", direction: "in", body: "hi", status: "received", client_number: first!.e164 }).select("id"), "Ann texts");
  expect(await from()).toBe(first!.id);

  expect(await as(owner, () => setNumberLabel({ phoneNumberId: first!.id, label: "  Front desk " }))).toEqual({ ok: true, data: { id: first!.id } });
  expect((await numberRows(clientId))[0]!.label).toBe("Front desk");
  expect(await as(owner, () => setNumberLabel({ phoneNumberId: first!.id, label: "x".repeat(61) }))).toMatchObject({ ok: false, fieldErrors: { label: "Use 60 characters or fewer." } });
  const staff = await fx.member("staff", [clientId]);
  expect(await as(staff, () => setNumberLabel({ phoneNumberId: first!.id, label: "Mine" }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(staff, () => makeNumberDefault({ phoneNumberId: first!.id }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  const other = await twilioClient("Default elsewhere");
  const theirs = (await numberRows(other.clientId))[0]!.id;
  // staff of this client on another client's number: the same refusal as a missing one
  expect(await as(staff, () => makeNumberDefault({ phoneNumberId: theirs }))).toEqual({ ok: false, error: "This number was not found. Refresh the page." });
  expect(await as(staff, () => makeNumberDefault({ phoneNumberId: 2_000_000_000 }))).toEqual({ ok: false, error: "This number was not found. Refresh the page." });
  expect((await numberRows(other.clientId))[0]!.is_default).toBe(true);
});

// ---------------------------------------------------------------- Add a number (EN345)

test("the search lists Twilio's numbers by area code, or by city and state, with Twilio's monthly price; staff cannot search", async () => {
  const { clientId } = await twilioClient("Number search", 0);
  twilio.available = [
    { phone_number: "+14845550123", friendly_name: "(484) 555-0123", address_requirements: "none", locality: "Allentown", region: "PA" },
    { phone_number: "+14845550168", friendly_name: "(484) 555-0168", address_requirements: "none", locality: "Bethlehem", region: "PA" },
    { phone_number: "+14845550199", friendly_name: "(484) 555-0199", address_requirements: "local", locality: "Allentown", region: "PA" },
  ];
  expect(await as(owner, () => findTwilioNumbers({ client_id: clientId, area_code: "484" }))).toEqual({
    ok: true,
    data: {
      monthly_price: "1.15",
      numbers: [
        { e164: "+14845550123", place: "Allentown, PA" },
        { e164: "+14845550168", place: "Bethlehem, PA" },
      ],
    },
  });
  expect(await as(owner, () => findTwilioNumbers({ client_id: clientId, city: "allentown", state: "pa" }))).toMatchObject({ ok: true, data: { numbers: [{ e164: "+14845550123" }] } });
  const search = twilio.requests.filter((r) => r.path.endsWith("/AvailablePhoneNumbers/US/Local.json")).at(-1)!;
  expect([search.query?.get("InLocality"), search.query?.get("InRegion"), search.query?.get("AreaCode")]).toEqual(["allentown", "PA", null]);
  // fix round 1, m7: numbers that text and take calls
  expect([search.query?.get("SmsEnabled"), search.query?.get("VoiceEnabled")]).toEqual(["true", "true"]);
  expect(await as(owner, () => findTwilioNumbers({ client_id: clientId }))).toMatchObject({ ok: false, fieldErrors: { area_code: "Enter an area code, or a city and its state." } });
  expect(await as(owner, () => findTwilioNumbers({ client_id: clientId, city: "Allentown" }))).toMatchObject({ ok: false, fieldErrors: { state: "Enter the state's two letters, like PA." } });
  const staff = await fx.member("staff", [clientId]);
  expect(await as(staff, () => findTwilioNumbers({ client_id: clientId, area_code: "484" }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(buys(twilio.accounts.get([...twilio.accounts.keys()].at(-1)!)!)).toBe(0); // searching buys nothing
});

test("two presses of Buy buy one number; it is recorded once, local, the default when first, and on the client's service", async () => {
  const { clientId, account } = await twilioClient("Number buy twice", 0);
  twilio.available = [{ phone_number: "+14845550123", friendly_name: "(484) 555-0123", address_requirements: "none", locality: "Allentown", region: "PA" }];
  const buy = () => as(owner, () => buyTwilioNumber({ client_id: clientId, e164: "+14845550123", monthly_price: "1.15" }));
  const [one, two] = await Promise.all([buy(), buy()]);
  expect([one, two]).toContainEqual({ ok: true, data: { e164: "+14845550123" } });
  expect(buys(account)).toBe(1);
  // the press after the first finished finds it in the account: nothing more is bought, nothing is recorded twice
  expect(await buy()).toEqual({ ok: true, data: { e164: "+14845550123" } });
  expect(buys(account)).toBe(1);
  const bought = account.numbers.find((n) => n.phone_number === "+14845550123")!;
  expect((await numberRows(clientId)).map(({ e164, is_default, number_type, bought_in_app, provider_ref }) => ({ e164, is_default, number_type, bought_in_app, provider_ref }))).toEqual([
    { e164: "+14845550123", is_default: true, number_type: "local", bought_in_app: true, provider_ref: bought.sid },
  ]);
  // as a number connected today: on the client's Messaging Service for texts; its calls are left as they were until Take calls here
  expect(account.services[0]!.numbers).toEqual([bought.sid]);
  expect(bought.voice_url ?? "").toBe("");
  // the claim is released, and it wrote no audit row (fix round 1, m3)
  expect(ok(await admin.from("audit_log").select("action").eq("client_id", clientId).eq("action", "settings.messaging_settings.update"), "read the settings audit")).toEqual([]);
  const audit = ok(await admin.from("audit_log").select("action").eq("client_id", clientId).eq("action", "messaging.number_bought"), "read the audit");
  expect(audit).toHaveLength(1);
});

test("a retry after a lost answer finds the number in the account and records it; it never buys a second", async () => {
  const { clientId, account } = await twilioClient("Number buy retry", 0);
  twilio.available = [{ phone_number: "+14845550168", friendly_name: "(484) 555-0168", address_requirements: "none" }];
  twilio.failBuy = [{ status: 500 }]; // Twilio bought it, the answer was lost
  const buy = () => as(owner, () => buyTwilioNumber({ client_id: clientId, e164: "+14845550168", monthly_price: "1.15" }));
  expect(await buy()).toEqual({
    ok: false,
    error: "Not sure it was bought. Choose the number and press Yes, buy it again: it looks in your Twilio account first and never buys a number twice.",
  });
  expect(await numberRows(clientId)).toEqual([]);
  expect(await buy()).toEqual({ ok: true, data: { e164: "+14845550168" } });
  expect(buys(account)).toBe(1);
  expect((await numberRows(clientId)).map((n) => n.e164)).toEqual(["+14845550168"]);
  // a stale claim (a server that stopped mid-buy) does not block the next buy for long
  superuserExec(`insert into private.number_buy_claims (client_id, claimed_at) values (${clientId}, now() - interval '5 minutes') on conflict (client_id) do update set claimed_at = excluded.claimed_at`);
  twilio.available = [{ phone_number: "+14845550169", friendly_name: "(484) 555-0169", address_requirements: "none" }];
  expect(await as(owner, () => buyTwilioNumber({ client_id: clientId, e164: "+14845550169", monthly_price: "1.15" }))).toEqual({ ok: true, data: { e164: "+14845550169" } });
  // a claim held now: the second buyer is told to wait, and nothing is bought
  superuserExec(`insert into private.number_buy_claims (client_id, claimed_at) values (${clientId}, now()) on conflict (client_id) do update set claimed_at = excluded.claimed_at`);
  twilio.available = [{ phone_number: "+14845550170", friendly_name: "(484) 555-0170", address_requirements: "none" }];
  expect(await as(owner, () => buyTwilioNumber({ client_id: clientId, e164: "+14845550170", monthly_price: "1.15" }))).toEqual({
    ok: false,
    error: "A number is being bought for this business now. Wait a minute, then refresh the page.",
  });
  expect(buys(account)).toBe(2);
});

test("a buy Twilio refuses for a number it sold a moment before is found in the account and recorded (fix round 1, m1)", async () => {
  const { clientId, account } = await twilioClient("Number buy refused but sold", 0);
  twilio.available = [{ phone_number: "+14845550171", friendly_name: "(484) 555-0171", address_requirements: "none" }];
  twilio.failBuy = [{ status: 400, body: { code: 21422, message: "PhoneNumber is not available" }, sold: true }];
  expect(await as(owner, () => buyTwilioNumber({ client_id: clientId, e164: "+14845550171", monthly_price: "1.15" }))).toEqual({ ok: true, data: { e164: "+14845550171" } });
  expect(buys(account)).toBe(1);
  expect((await numberRows(clientId)).map((n) => n.e164)).toEqual(["+14845550171"]);
});

test("a number the account already holds for something else is never taken as bought (fix round 1, m2)", async () => {
  const { clientId, account } = await twilioClient("Number buy owned", 0);
  const words = "This number is already in the Twilio account and set up for something else. Use it from the numbers in your Twilio account on this page, which say what that changes.";
  // an SMS address of its own (another app)
  twilio.addNumber(account, "+14845550181", { sms_url: "https://example.test/sms" });
  expect(await as(owner, () => buyTwilioNumber({ client_id: clientId, e164: "+14845550181", monthly_price: "1.15" }))).toEqual({ ok: false, error: words });
  // on another Messaging Service of the account
  const held = twilio.addNumber(account, "+14845550182");
  account.services.push({ sid: `MG${"c".repeat(32)}`, friendly_name: "Another app", inbound_request_url: null, use_inbound_webhook_on_number: false, numbers: [held.sid] });
  expect(await as(owner, () => buyTwilioNumber({ client_id: clientId, e164: "+14845550182", monthly_price: "1.15" }))).toEqual({ ok: false, error: words });
  expect(buys(account)).toBe(0);
  expect(await numberRows(clientId)).toEqual([]);
});

test("staff cannot buy", async () => {
  const { clientId, account } = await twilioClient("Number buy staff", 0);
  const staff = await fx.member("staff", [clientId]);
  expect(await as(staff, () => buyTwilioNumber({ client_id: clientId, e164: "+13125550142", monthly_price: "1.15" }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(buys(account)).toBe(0);
});
