// Task R6a-6 (spec "Phone rules" and "Evidence tiers"; EN416, EN419, EN425, EN428 C1, C13, C14): test calls, phone blocks, the national
// registry and the Florida setting end to end against the local Supabase and the Twilio mock (nothing reaches Twilio). In Trifecta's own
// account: a test call rings as any call, is never recorded, and its outcome writes the lead's audit test and fact and the audit's finding;
// another contact of a prospect's business is a prospect too (EN443); the callback job reads the test_call facts (EN442) and marks a call
// back from that line within 48 clock hours, and none as no_callback, on a light audit's lead as on a full one's; the owner uploads the
// do-not-call file (tests/fixtures/outreach/dnc-sample.txt) in chunks, a short list is refused whole, and sales calls follow the lists and
// the Florida setting; Do not call blocks the number.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined })); // the page refresh; no page here
vi.mock("@/lib/automation/kick", () => ({ kickEngine: () => undefined }));

import { POST as outRoute } from "@/app/api/hooks/twilio/voice/out/route";
import { addDncNumbers, checkDncImport, finishDncArea, saveMyCalls, setCallOutcome, startCall, startDncImport } from "@/lib/actions/calls";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { attachTwilioNumbers, connectTwilio } from "@/lib/actions/connections";
import { saveStateSetting } from "@/lib/actions/outreach";
import { twilioSignature } from "@/lib/connectors/twilio/signature";
import { dncChunks, dncShortWords, parseDncFile } from "@/lib/outreach/dnc";
import { callbackJob } from "@/lib/outreach/jobs/callback";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { type MockAccount, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const hourIn = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
const openZone = () => ZONES.find((z) => hourIn(z) >= 12 && hourIn(z) <= 17)!; // afternoon: inside calling hours, no quiet-hours question
let fx: Fixture;
let owner: Member;
let twilio: TwilioMock;
let account: MockAccount;
let clientId = 0;
let ownerBefore: number | null = null;
let runId = 0;

const as = <T>(run: () => Promise<T>): Promise<T> => {
  session.client = owner.client;
  return run();
};
// a lead of Trifecta's prospecting run, its business, its contact on the business's main line (the number its own site shows, a lead
// fact), and (with `audit`) a running audit of the business, full or light
async function lead(first: string, phone: string, { audit = null as "full" | "light" | null } = {}) {
  const companyId = ok(await admin.from("companies").insert({ client_id: clientId, name: `${first} Comfort` }).select("id").single(), "a company").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: first, phone, timezone: openZone(), company_id: companyId }).select("id").single(), "add the contact").id;
  const auditId = audit
    ? ok(await admin.from("business_audits").insert({ client_id: clientId, company_id: companyId, url: `https://${first.toLowerCase()}.example`, mode: audit }).select("id").single(), "start an audit").id
    : null;
  const leadId = ok(await admin.from("outbound_leads").insert({ client_id: clientId, run_id: runId, company_id: companyId, contact_id: contactId, state: "ready", audit_id: auditId }).select("id").single(), "add the lead").id;
  ok(await admin.from("lead_facts").insert({ client_id: clientId, lead_id: leadId, kind: "phone", value: { phone }, source_kind: "site" }).select("id"), "its site's phone");
  return { contactId, auditId, companyId, leadId };
}
const endCalls = async () => ok(await admin.from("calls").update({ status: "ended" }).eq("client_id", clientId).in("status", ["ringing_agent", "connecting"]).select("id"), "end the calls");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Trifecta ${randomUUID().slice(0, 6)}`, pack_key: "ai-agency", pack_version: 1 }).select("id").single(), "make the client").id;
  await fx.ownAccount(clientId);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull(); // Trifecta's agency, for this file
  account = twilio.addAccount();
  const number = twilio.addNumber(account, "+13125550176");
  expect(await as(() => connectTwilio({ client_id: clientId, account_sid: account.sid, auth_token: account.token }))).toEqual({ ok: true, data: { client_id: clientId } });
  expect((await as(() => attachTwilioNumbers({ client_id: clientId, provider_refs: [number.sid] }))).ok).toBe(true);
  ok(await admin.from("phone_numbers").update({ record_calls: true }).eq("client_id", clientId).select("id"), "the number records its calls");
  expect(await as(() => saveMyCalls({ cell: "(312) 555-0190" }))).toMatchObject({ ok: true });
  runId = ok(await admin.from("outbound_runs").insert({ client_id: clientId, kind: "prospecting", name: "Tampa Bay" }).select("id").single(), "a run").id;
}, 60_000);
beforeEach(async () => {
  await endCalls();
});
afterAll(async () => {
  // the registry is the platform's: this file's lists and uploads go
  superuserExec(`delete from private.dnc_lists where import_id in (select id from private.dnc_imports where started_by = '${owner.id}')`);
  superuserExec(`delete from private.dnc_imports where started_by = '${owner.id}'`);
  expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull(); // the demo agency again
  await fx?.cleanup();
  await twilio?.close();
  vi.unstubAllEnvs();
}, 60_000);

test("a test call rings as any call, is never recorded, and its outcome writes the lead's audit test, fact and finding", async () => {
  const fl = await lead("Fl", "+18135550142", { audit: "full" });
  const started = await as(() => startCall({ clientId, contactId: fl.contactId, purpose: "test" }));
  expect(started).toMatchObject({ ok: true, data: { demo: false, cellEnding: "0190" } });
  const callId = (started as { data: { callId: number } }).data.callId;
  const placed = account.calls.at(-1)!;
  const connect = `${placed.url}&part=connect`;
  const fields = { AccountSid: account.sid, CallSid: placed.sid, From: placed.from, To: placed.to, Direction: "outbound-api", CallStatus: "in-progress", Digits: "1" };
  const answer = await outRoute(
    new Request(connect, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": twilioSignature(account.token, connect, fields) }, body: new URLSearchParams(fields).toString() }),
  );
  const body = await answer.text();
  expect(answer.status).toBe(200);
  expect(body).toContain("<Dial callerId=\"+13125550176\"><Number"); // dialed, though the number records its calls
  expect(body).not.toContain("record=");
  expect(body).not.toContain("This call may be recorded.");

  await endCalls();
  expect(await as(() => setCallOutcome({ callId, outcome: "no_answer" }))).toEqual({ ok: true, data: { outcome: "no_answer" } });
  expect(ok(await admin.from("business_audit_tests").select("channel, outcome, to_number, call_id").eq("audit_id", fl.auditId!), "the audit's tests")).toEqual([
    { channel: "call", outcome: "rang_out", to_number: "+18135550142", call_id: callId },
  ]);
  expect(ok(await admin.from("lead_facts").select("kind, value, source_kind").eq("client_id", clientId).eq("kind", "test_call"), "the lead's facts")).toEqual([
    { kind: "test_call", value: expect.objectContaining({ call_id: callId, outcome: "no_answer" }), source_kind: "person" },
  ]);
  expect(ok(await admin.from("business_audit_findings").select("key").eq("audit_id", fl.auditId!), "the findings").map((f) => f.key)).toEqual(["call_not_answered"]);

  // EN443: the owner's cell, added as another contact of that business, is a prospect too: a sales call, refused while Florida is off
  const cell = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Owner", phone: "+14045550177", timezone: openZone(), company_id: fl.companyId }).select("id").single(), "the owner's cell").id;
  expect(await as(() => startCall({ clientId, contactId: cell }))).toEqual({ ok: false, error: CODE_MESSAGES.OB019 });
  expect(await as(() => startCall({ clientId, contactId: cell, purpose: "test" }))).toMatchObject({ ok: false }); // and no test call: not the main line
});

test("the callback job reads the leads' facts: a call in from that line within 48 hours is the call back; none in 48 clock hours is no_callback", async () => {
  const back = await lead("Back", "+17275550143", { audit: "full" });
  const quiet = await lead("Quiet", "+17275550144", { audit: "light" }); // a light audit takes no row: the facts only (EN442)
  for (const l of [back, quiet]) {
    const started = await as(() => startCall({ clientId, contactId: l.contactId, purpose: "test" }));
    await endCalls();
    expect(await as(() => setCallOutcome({ callId: (started as { data: { callId: number } }).data.callId, outcome: "no_answer" }))).toMatchObject({ ok: true });
  }
  // Back's line calls our number an hour later; Quiet's test call was 49 hours ago and nothing came back
  ok(await admin.from("calls").insert({ client_id: clientId, contact_id: back.contactId, provider: "twilio", provider_call_id: `CA${randomUUID().replaceAll("-", "")}`, direction: "in", started_at: new Date(Date.now() + 3_600_000).toISOString(), answered: false }).select("id"), "a call in");
  const fact = ok(await admin.from("lead_facts").select("id, value").eq("lead_id", quiet.leadId).eq("kind", "test_call").single(), "Quiet's test call");
  const placed = new Date(Date.now() - 49 * 3_600_000).toISOString();
  ok(await admin.from("lead_facts").update({ value: { ...(fact.value as object), placed_at: placed } }).eq("id", fact.id).select("id"), "49 hours ago");
  expect(ok(await admin.from("business_audit_tests").select("id").eq("audit_id", quiet.auditId!), "the light audit's rows")).toEqual([]);

  expect(await callbackJob.run(admin, new Date(Date.now() + 2 * 3_600_000), Date.now() + 60_000)).toMatchObject({ calledBack: 1, noCallback: 1, rebuilt: 1, failed: 0 });
  const backed = ok(await admin.from("business_audit_tests").select("reply_at, checked_until").eq("audit_id", back.auditId!).single(), "Back's test");
  expect(backed.reply_at).not.toBeNull();
  expect(backed.checked_until).toBeNull();
  // the gaps only (Task AU-1, EN637: a call back in time is now the item's Found, an ok no_callback row)
  const keys = async (auditId: number) => ok(await admin.from("business_audit_findings").select("key").eq("audit_id", auditId).eq("kind", "lack").order("key"), "the findings").map((f) => f.key);
  expect(await keys(back.auditId!)).toEqual(["call_not_answered"]);
  const answer = async (leadId: number) =>
    ok(await admin.from("lead_facts").select("value").eq("lead_id", leadId).eq("kind", "call_back").single(), "the fact").value as { called_back: boolean; at: string };
  expect((await answer(back.leadId)).called_back).toBe(true);
  const ended = await answer(quiet.leadId);
  expect(ended.called_back).toBe(false);
  expect(Date.parse(ended.at) - Date.parse(placed)).toBe(48 * 3_600_000);
  // once each: the next look changes nothing
  expect(await callbackJob.run(admin, new Date(Date.now() + 2 * 3_600_000), Date.now() + 60_000)).toMatchObject({ calledBack: 0, noCallback: 0, rebuilt: 0 });
});

test("the do-not-call file goes up in chunks; sales calls follow the lists and the Florida setting", async () => {
  const listed = await lead("Listed", "+18135550101"); // on the fixture's list
  const clear = await lead("Clear", "+18135550199"); // in 813, not on it
  const georgia = await lead("Georgia", "+14045550190"); // an area code with no list
  expect(await as(() => startCall({ clientId, contactId: clear.contactId, purpose: "sales" }))).toEqual({ ok: false, error: CODE_MESSAGES.OB019 }); // Florida is off

  const parsed = parseDncFile(readFileSync("tests/fixtures/outreach/dnc-sample.txt", "utf8"));
  const today = new Date().toISOString().slice(0, 10);
  const started = await as(() => startDncImport({ clientId, downloadedOn: today }));
  expect(started).toMatchObject({ ok: true });
  const importId = (started as { data: { importId: number } }).data.importId;
  for (const numbers of dncChunks(parsed.numbers)) expect(await as(() => addDncNumbers({ clientId, importId, numbers }))).toEqual({ ok: true, data: { added: numbers.length } });
  const checked = await as(() => checkDncImport({ clientId, importId }));
  expect(checked).toEqual({ ok: true, data: { areas: [{ area_code: "727", numbers: 2, previous: null }, { area_code: "813", numbers: 4, previous: null }] } });
  for (const areaCode of ["727", "813"]) expect(await as(() => finishDncArea({ clientId, importId, areaCode }))).toMatchObject({ ok: true, data: { areaCode } });
  // a list of changes for 813 (one number) is refused whole, and 813's list stays (EN443)
  const short = (await as(() => startDncImport({ clientId, downloadedOn: today }))) as { data: { importId: number } };
  expect(await as(() => addDncNumbers({ clientId, importId: short.data.importId, numbers: ["8135550105"] }))).toMatchObject({ ok: true });
  expect(await as(() => checkDncImport({ clientId, importId: short.data.importId }))).toEqual({ ok: false, error: dncShortWords([{ area_code: "813", numbers: 1, previous: 4 }]) });
  expect(await as(() => startDncImport({ clientId, downloadedOn: "2020-01-01" }))).toMatchObject({ ok: false, fieldErrors: { downloadedOn: "Upload a list downloaded in the last 31 days." } });

  const doc = ok(await admin.from("vault_documents").insert({ client_id: clientId, class: "business_document", file_name: "counsel-letter-1.pdf", mime: "application/pdf", size_bytes: 1, status: "stored", source: "staff", storage_path: `${clientId}/${randomUUID()}` }).select("id").single(), "counsel's letter").id;
  expect(await as(() => saveStateSetting({ clientId, setting: "florida_sales_calls", on: true, documentId: doc }))).toEqual({ ok: true, data: null });
  expect(await as(() => startCall({ clientId, contactId: listed.contactId, purpose: "sales" }))).toEqual({ ok: false, error: CODE_MESSAGES.OB021 });
  expect(await as(() => startCall({ clientId, contactId: georgia.contactId }))).toEqual({ ok: false, error: CODE_MESSAGES.OB022 }); // a prospect: a sales call
  const rang = account.calls.length;
  expect(await as(() => startCall({ clientId, contactId: clear.contactId, purpose: "sales" }))).toMatchObject({ ok: true, data: { demo: false } });
  expect(account.calls).toHaveLength(rang + 1);
  expect(ok(await admin.from("calls").select("purpose").eq("contact_id", clear.contactId).single(), "the call").purpose).toBe("sales");
});

test("Do not call blocks the number for this business: it is never called again", async () => {
  const done = await lead("Done", "+17275550145");
  const started = await as(() => startCall({ clientId, contactId: done.contactId, purpose: "test" }));
  await endCalls();
  expect(await as(() => setCallOutcome({ callId: (started as { data: { callId: number } }).data.callId, outcome: "do_not_call" }))).toEqual({ ok: true, data: { outcome: "do_not_call" } });
  const rang = account.calls.length;
  expect(await as(() => startCall({ clientId, contactId: done.contactId, purpose: "test" }))).toEqual({ ok: false, error: CODE_MESSAGES.OB013 });
  expect(await as(() => startCall({ clientId, contactId: done.contactId }))).toEqual({ ok: false, error: CODE_MESSAGES.OB013 });
  expect(account.calls).toHaveLength(rang);
});
