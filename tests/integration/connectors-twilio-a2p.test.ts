// A2P help for the client's own Twilio account (engine Task 29), end to end against the local Supabase and the Twilio mock: the form
// prefilled and saved, the review before any fee (the website and privacy policy read through the mock's /__site), the fee tick, the
// guided Console steps (EN123: every step is Console only, so nothing is filed by API), "I did this" with the SID read back, the owner's
// own status when Twilio's API does not return a record, the daily status read, rejections in words with Fix and resubmit, gate 5, the
// numbers to add after approval, and the agency's onboarding deal. The actions run as the signed-in member.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import {
  attachTwilioNumbers,
  connectTwilio,
  disconnectProvider,
  loadA2p,
  markA2pStepDone,
  saveA2pForm,
  setA2pStatusByHand,
  submitA2p,
} from "@/lib/actions/connections";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { type A2pDraft, A2P_FEES, feeLine } from "@/lib/connectors/twilio/a2p-checks";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";
import { CAMPAIGN_SID, type MockAccount, startTwilioMock, type TwilioMock } from "./mocks/twilio";

const admin = localAdmin();
const APP = "http://app.example.test";
const PRIVACY = "Privacy policy. Mobile numbers and text messaging consent are not shared with third parties or affiliates for marketing purposes.";
const EIN = "12-3456789";
let fx: Fixture;
let owner: Member;
let staff: Member;
let twilio: TwilioMock;
let logged: unknown[][] = [];

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
async function client(name: string): Promise<number> {
  return ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}` }).select("id").single(), "make a client").id;
}
// A client with its own connected Twilio account, one number on its Messaging Service, and a website the mock serves.
async function connected(name: string): Promise<{ c: number; account: MockAccount; service: string; site: string }> {
  const c = await client(name);
  const account = twilio.addAccount();
  const number = twilio.addNumber(account, `+1312555${String(Math.floor(1000 + Math.random() * 9000))}`);
  expect(await as(owner, () => connectTwilio({ client_id: c, account_sid: account.sid, auth_token: account.token }))).toEqual({ ok: true, data: { client_id: c } });
  expect(await as(owner, () => attachTwilioNumbers({ client_id: c, provider_refs: [number.sid] }))).toMatchObject({ ok: true });
  const site = `https://acme-${c}.example`;
  twilio.sites.set(site, { status: 200, body: "<html><body><h1>Acme Heating LLC</h1><p>Heating repair in Chicago.</p></body></html>" });
  twilio.sites.set(`${site}/privacy`, { status: 200, body: `<html><body><p>${PRIVACY}</p></body></html>` });
  return { c, account, service: account.services[0]!.sid, site };
}
const form = (site: string, change: Partial<A2pDraft> = {}): A2pDraft => ({
  has_ein: "yes",
  brand_type: "low_volume_standard",
  legal_name: "Acme Heating LLC",
  ein: EIN,
  business_type: "Limited Liability Corporation",
  company_type: "private",
  industry: "Construction",
  street: "123 Main St",
  city: "Chicago",
  region: "IL",
  postal_code: "60601",
  country: "US",
  website: site,
  privacy_url: `${site}/privacy`,
  terms_url: `${site}/terms`,
  rep_first_name: "Ana",
  rep_last_name: "Silva",
  rep_title: "Owner",
  rep_email: "ana@acmeheating.example",
  rep_phone: "+13125550100",
  direct_lending: "no",
  restricted: [],
  description: "Acme Heating LLC texts customers who asked for a repair visit: booking confirmations, reminders and replies to their questions.",
  message_flow: `Customers enter their number on the booking form at ${site}/book and tick an unticked box: 'Acme Heating LLC may text me about my visit. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help.'`,
  samples: [
    "Acme Heating LLC: your repair visit is booked for [date] at [time]. Reply STOP to opt out.",
    "Acme Heating LLC: our technician [first name] is on the way and will arrive in about 30 minutes.",
  ],
  help_message: "Acme Heating LLC: for help, call +13125550100 or email help@acmeheating.example. Reply STOP to opt out.",
  stop_message: "Acme Heating LLC: you will not get any more texts from us. Reply START to get them again.",
  has_embedded_links: false,
  has_embedded_phone: false,
  ...change,
});
const registration = async (c: number) =>
  (await admin.from("a2p_registrations").select("*").eq("client_id", c).maybeSingle()).data;
const statusOf = async (c: number) => (await admin.from("messaging_settings").select("a2p_status, a2p_provider").eq("client_id", c).maybeSingle()).data;
const view = async (c: number) => {
  const loaded = await as(owner, () => loadA2p({ client_id: c }));
  if (!loaded.ok) throw new Error(`loadA2p: ${loaded.error}`);
  return loaded.data;
};
const filed = (account: MockAccount) =>
  twilio.requests.filter((r) => r.account === account.sid && r.method !== "GET" && /CustomerProfiles|BrandRegistrations|Compliance\/Usa2p/.test(r.path));
// saved, reviewed clean, fees ticked: the guided steps are open
async function submitted(c: number, site: string, change: Partial<A2pDraft> = {}) {
  expect(await as(owner, () => saveA2pForm({ client_id: c, form: form(site, change) }))).toEqual({ ok: true, data: { problems: [] } });
  expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: true }))).toEqual({ ok: true, data: { submitted: true, problems: [] } });
}
const mark = (c: number, step: "profile" | "brand" | "service_link" | "campaign", sid: string) => as(owner, () => markA2pStepDone({ client_id: c, step, sid }));
// the daily check, due now, run by one engine tick
async function poll(c: number) {
  ok(await admin.from("connections").update({ next_poll_at: new Date(Date.now() - 1_000).toISOString() }).eq("client_id", c).eq("provider", "twilio").select("id"), "make the check due");
  await tick();
}
// the profile and the brand done, the brand approved by Twilio, the service linked: the campaign step is next
async function upToCampaign(c: number, account: MockAccount, service: string) {
  expect(await mark(c, "profile", twilio.addProfile(account))).toMatchObject({ ok: true });
  const brand = twilio.addBrand(account, { status: "APPROVED", identity_status: "VERIFIED" });
  expect(await mark(c, "brand", brand.sid)).toMatchObject({ ok: true, data: { read: true } });
  expect(await mark(c, "service_link", service)).toMatchObject({ ok: true });
  return brand;
}

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  twilio = await startTwilioMock();
  vi.stubEnv("A2P_SITE_BASE_URL", twilio.url);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  staff = await fx.member("staff");
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(async () => {
  vi.restoreAllMocks();
  // no log line holds an Auth Token or the form's EIN (codes and ids only)
  const text = JSON.stringify(logged);
  for (const account of twilio.accounts.values()) expect(text).not.toContain(account.token);
  expect(text).not.toContain(EIN);
  await fx.resetClients();
});
afterAll(async () => {
  await fx.cleanup();
  await twilio.close();
  vi.unstubAllEnvs();
});

test("the form opens filled with what Trifecta holds, and the review names what carriers would reject before any fee", async () => {
  const { c, site } = await connected("A2P prefill");
  ok(await admin.from("locations").insert({ client_id: c, name: "Main", address: "123 Main St, Chicago, IL 60601", phone: "+13125550100" }).select("id"), "add a location");
  const first = await view(c);
  expect(first.prefilled).toBe(true);
  expect(first.form).toMatchObject({ street: "123 Main St", city: "Chicago", region: "IL", postal_code: "60601", rep_phone: "+13125550100" });
  expect(first.form.samples!.length).toBeGreaterThanOrEqual(2);
  expect(JSON.stringify(first.form)).not.toMatch(/\{\{/);
  expect(first.feesAccepted).toBe(false);

  // a redirecting site, a privacy policy that shares numbers, a free-mail address: each named in words with its carrier code
  twilio.sites.set(site, { status: 301, location: `https://www.acme-${c}.example/` });
  twilio.sites.set(`${site}/privacy`, { status: 200, body: "<p>We may share your phone number with third parties.</p>" });
  const saved = await as(owner, () => saveA2pForm({ client_id: c, form: form(site, { rep_email: "acme@gmail.com" }) }));
  if (!saved.ok) throw new Error(saved.error);
  expect(saved.data.problems.map((p) => p.code).sort()).toEqual(["30891", "30932", "30971"]);
  expect(saved.data.problems.find((p) => p.code === "30891")!.words).toContain(`https://www.acme-${c}.example/`);
  expect((await registration(c))!.form).toMatchObject({ legal_name: "Acme Heating LLC" });
  // staff never save or read it
  expect(await as(staff, () => saveA2pForm({ client_id: c, form: form(site) }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(staff, () => loadA2p({ client_id: c }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
});

test("nothing is submitted before the fee line is ticked, and the fees shown are A2P_FEES for the brand type", async () => {
  const { c, site, account } = await connected("A2P fees");
  expect(await as(owner, () => saveA2pForm({ client_id: c, form: form(site, { brand_type: "standard", use_case: "MIXED" }) }))).toEqual({ ok: true, data: { problems: [] } });
  const shown = await view(c);
  expect(shown.fees).toEqual({ line: feeLine("standard"), notes: expect.arrayContaining([expect.stringContaining(`Prices checked ${A2P_FEES.checkedOn}`)]) });
  expect(shown.fees!.line).toContain("$61 once and $10 a month");
  expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: false }))).toEqual({
    ok: false,
    error: "Tick the line on Twilio's fees first: nothing is filed until you do.",
  });
  expect((await registration(c))!.fees_accepted_at).toBeNull();
  expect((await view(c)).steps.every((s) => !s.open)).toBe(true);
  expect(await as(staff, () => submitA2p({ client_id: c, fees_accepted: true }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: true }))).toEqual({ ok: true, data: { submitted: true, problems: [] } });
  const row = (await registration(c))!;
  expect(row.fees_accepted_by).toBe(owner.id);
  expect(row.fees_accepted_at).not.toBeNull();
  expect(row.mode).toBe("guided");
  expect(filed(account)).toEqual([]);
});

test("the content-class gate refuses a credit-repair use case before any fee", async () => {
  const { c, site } = await connected("A2P credit repair");
  const saved = await as(owner, () => saveA2pForm({ client_id: c, form: form(site, { description: "Acme helps customers repair your credit and raise their scores with monthly plans." }) }));
  if (!saved.ok) throw new Error(saved.error);
  expect(saved.data.problems).toContainEqual(expect.objectContaining({ code: "30950", rule: "content_class", warning: false }));
  const result = await as(owner, () => submitA2p({ client_id: c, fees_accepted: true }));
  expect(result).toMatchObject({ ok: true, data: { submitted: false } });
  expect((await registration(c))!.fees_accepted_at).toBeNull(); // no fee line was recorded: nothing goes further
});

test("every step is guided: the client's own account is filed in the Console, and nothing is filed by API (EN123)", async () => {
  const { c, site, account, service } = await connected("A2P guided");
  await submitted(c, site);
  const shown = await view(c);
  expect(shown.steps.map((s) => [s.step, s.mode])).toEqual([["profile", "console"], ["brand", "console"], ["service_link", "console"], ["campaign", "console"]]);
  expect(shown.steps.map((s) => s.open)).toEqual([true, false, false, false]);
  for (const s of shown.steps) {
    expect(s.guide.link, s.step).toMatch(/^https:\/\/console\.twilio\.com\//);
    expect(s.guide.title, s.step).toMatch(/^Do this in your Twilio Console/);
  }
  expect((await registration(c))!.mode).toBe("guided");
  expect(filed(account)).toEqual([]);
  void service;
});

test("guided mode shows copy values for console-only steps and the poll completes the record", async () => {
  const { c, site, account, service } = await connected("A2P poll");
  await submitted(c, site);
  const steps = (await view(c)).steps;
  const values = (step: string) => steps.find((s) => s.step === step)!.guide.values;
  expect(values("profile")).toEqual(expect.arrayContaining([{ label: "Legal business name", value: "Acme Heating LLC" }, { label: "EIN", value: EIN }]));
  expect(values("campaign")).toEqual(expect.arrayContaining([{ label: "Sample message 1", value: form(site).samples![0] }]));
  expect(values("service_link")).toEqual(expect.arrayContaining([{ label: "Messaging Service SID", value: service }]));

  // a SID of the wrong kind is refused in words; the steps go in order
  expect(await mark(c, "brand", `BN${"a".repeat(32)}`)).toEqual({ ok: false, error: "Do the steps in order: finish the one before this first." });
  expect(await mark(c, "profile", `BN${"a".repeat(32)}`)).toMatchObject({ ok: false, fieldErrors: { sid: expect.stringContaining("BU") } });
  expect(await mark(c, "profile", twilio.addProfile(account))).toEqual({ ok: true, data: { status: "not_started", read: true } });
  const brand = twilio.addBrand(account);
  expect(await mark(c, "brand", brand.sid)).toEqual({ ok: true, data: { status: "submitted", read: true } });
  expect(await statusOf(c)).toEqual({ a2p_status: "submitted", a2p_provider: "twilio" });
  // the campaign waits for the brand's approval
  expect((await view(c)).steps.find((s) => s.step === "service_link")!.open).toBe(false);
  expect(await mark(c, "service_link", service)).toEqual({ ok: false, error: "Wait for Twilio to approve the brand: we check every day, or tell us what Twilio shows." });

  // the daily read: the brand is approved, so the service and the campaign come next
  brand.status = "APPROVED";
  await poll(c);
  expect((await registration(c))!.brand_status).toBe("APPROVED");
  expect(await mark(c, "service_link", `MG${"0".repeat(32)}`)).toMatchObject({ ok: false, fieldErrors: { sid: expect.stringContaining(`Funding desk ${c}`) } });
  expect(await mark(c, "service_link", service)).toMatchObject({ ok: true });
  const campaign = twilio.addCampaign(account, service);
  expect(await mark(c, "campaign", CAMPAIGN_SID)).toEqual({ ok: true, data: { status: "submitted", read: true } });
  expect((await registration(c))!.submitted_at).not.toBeNull();
  campaign.campaign_status = "VERIFIED";
  await poll(c);
  expect(await statusOf(c)).toEqual({ a2p_status: "approved", a2p_provider: "twilio" });
  expect((await view(c)).statusWords).toBe("Approved: texts can go out.");
  expect(filed(account)).toEqual([]);
});

test("a SID Twilio's API does not return is kept as entered by the owner, who sets the status by hand until a read works (EN123)", async () => {
  const { c, site, account, service } = await connected("A2P by hand");
  await submitted(c, site);
  expect(await mark(c, "profile", `BU${"1".repeat(32)}`)).toEqual({ ok: true, data: { status: "not_started", read: false } });
  expect(await mark(c, "brand", `BN${"2".repeat(32)}`)).toEqual({ ok: true, data: { status: "submitted", read: false } });
  const row = (await registration(c))!;
  expect(row.steps).toMatchObject({ profile: { read: false }, brand: { read: false } });
  expect((await view(c)).steps.find((s) => s.step === "brand")!.byHand).toBe(true);
  // staff cannot; an owner says what Twilio shows
  expect(await as(staff, () => setA2pStatusByHand({ client_id: c, step: "brand", status: "approved" }))).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(await as(owner, () => setA2pStatusByHand({ client_id: c, step: "brand", status: "approved" }))).toEqual({ ok: true, data: { status: "submitted" } });
  expect(await mark(c, "service_link", service)).toMatchObject({ ok: true });
  expect(await mark(c, "campaign", CAMPAIGN_SID)).toEqual({ ok: true, data: { status: "submitted", read: false } });
  expect(await as(owner, () => setA2pStatusByHand({ client_id: c, step: "campaign", status: "approved" }))).toEqual({ ok: true, data: { status: "approved" } });
  expect(await statusOf(c)).toEqual({ a2p_status: "approved", a2p_provider: "twilio" });
  // a step Twilio's API did read is never set by hand
  void account;
});

test("a failed brand step stops and shows the reason in words", async () => {
  const { c, site, account } = await connected("A2P brand failed");
  await submitted(c, site);
  expect(await mark(c, "profile", twilio.addProfile(account))).toMatchObject({ ok: true });
  const brand = twilio.addBrand(account, { status: "FAILED", errors: [{ error_code: 30918, description: "Brand name mismatch" }] });
  expect(await mark(c, "brand", brand.sid)).toEqual({ ok: true, data: { status: "rejected", read: true } });
  const shown = await view(c);
  expect(shown.status).toBe("rejected");
  expect(shown.rejection).toEqual([
    expect.objectContaining({ code: "30918", meaning: "The business name differs from the legal name.", resubmittable: true, link: "https://www.twilio.com/docs/api/errors/30918" }),
  ]);
  expect(shown.steps.filter((s) => s.open).map((s) => s.step)).toEqual([]); // nothing goes on until it is fixed
  expect(shown.reopen.sort()).toEqual(["legal_name", "samples"]);
});

test("a rejection shows each code, its meaning and its fix, and Fix and resubmit reopens only those fields", async () => {
  const { c, site, account, service } = await connected("A2P resubmit");
  await submitted(c, site);
  await upToCampaign(c, account, service);
  twilio.addCampaign(account, service, { campaign_status: "FAILED", errors: [{ error_code: 30893, description: "x" }, { error_code: 30890, description: "y" }] });
  expect(await mark(c, "campaign", CAMPAIGN_SID)).toEqual({ ok: true, data: { status: "rejected", read: true } });
  const shown = await view(c);
  expect(shown.rejection.map((r) => [r.code, r.meaning, r.fix])).toEqual([
    ["30893", "The samples do not match the use case.", expect.stringMatching(/^Write real, specific samples/)],
    ["30890", "The reply to HELP is too thin.", expect.stringMatching(/^Name the business/)],
  ]);
  expect(shown.reopen.sort()).toEqual(["help_message", "samples"]);

  // only the reopened fields change; anything else sent is kept as it was
  const fixed = form(site, {
    description: "Changed: this must not be kept by a resubmission of the samples and help reply only.",
    samples: [...form(site).samples!, "Acme Heating LLC: your invoice for the repair is ready. Reply STOP to opt out."],
    help_message: "Acme Heating LLC: for help, call +13125550199. Reply STOP to opt out.",
  });
  expect(await as(owner, () => saveA2pForm({ client_id: c, form: fixed }))).toEqual({ ok: true, data: { problems: [] } });
  const kept = (await registration(c))!.form as A2pDraft;
  expect(kept.description).toBe(form(site).description);
  expect(kept.samples).toHaveLength(3);
  expect(kept.help_message).toContain("+13125550199");

  // Fix and resubmit: the campaign step opens again (an edit in the Console is free), and marking it again sends it back for review
  expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: false }))).toEqual({ ok: true, data: { submitted: true, problems: [] } });
  const again = await view(c);
  expect(again.steps.find((s) => s.step === "campaign")).toMatchObject({ open: true, done: null });
  expect(again.rejection).toEqual([]);
  twilio.accounts.get(account.sid)!.campaigns[0]!.campaign_status = "IN_PROGRESS";
  twilio.accounts.get(account.sid)!.campaigns[0]!.errors = [];
  expect(await mark(c, "campaign", CAMPAIGN_SID)).toEqual({ ok: true, data: { status: "submitted", read: true } });
  expect((await registration(c))!.rejection_codes).toEqual([]);
});

test("a credit-repair rejection offers no resubmit", async () => {
  const { c, site, account, service } = await connected("A2P no resubmit");
  await submitted(c, site);
  await upToCampaign(c, account, service);
  twilio.addCampaign(account, service, { campaign_status: "FAILED", errors: [{ error_code: 30950, description: "credit repair" }] });
  expect(await mark(c, "campaign", CAMPAIGN_SID)).toMatchObject({ ok: true, data: { status: "rejected" } });
  const shown = await view(c);
  expect(shown.rejection).toEqual([expect.objectContaining({ code: "30950", resubmittable: false, meaning: "Carriers do not allow credit repair texts." })]);
  expect(shown.reopen).toEqual([]);
  expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: false }))).toEqual({
    ok: false,
    error: "Carriers do not accept this registration again as it is, so it cannot be resubmitted. Each code above says why.",
  });
});

test("the daily poll writes a2p_status and emits a2p.status_changed once per change", async () => {
  const { c, site, account, service } = await connected("A2P events");
  await submitted(c, site);
  const brand = await upToCampaign(c, account, service);
  const campaign = twilio.addCampaign(account, service);
  await mark(c, "campaign", CAMPAIGN_SID);
  expect(fx.a2pEvents(c).map((e) => e.subject)).toEqual([`client:${c}`]); // submitted
  await poll(c);
  await poll(c);
  expect(fx.a2pEvents(c)).toHaveLength(1); // nothing changed: nothing new
  campaign.campaign_status = "VERIFIED";
  await poll(c);
  expect(fx.a2pEvents(c)).toHaveLength(2);
  expect((await registration(c))!.checked_at).not.toBeNull();
  brand.status = "SUSPENDED";
  await poll(c);
  expect(await statusOf(c)).toEqual({ a2p_status: "suspended", a2p_provider: "twilio" });
  expect(fx.a2pEvents(c)).toHaveLength(3);
});

test("approval unblocks SMS at gate 5", async () => {
  const { c, site, account, service } = await connected("A2P gate");
  const { workflowId } = await publishWorkflow(fx, { id: c }, { schema: 1, triggers: [{ id: "t_manual01", kind: "manual", params: {} }], settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false }, goals: [], nodes: [{ id: "n_text0001", type: "action", kind: "send_sms", params: { body: "Your visit is confirmed." }, purpose: "transactional" }] } as WorkflowDefinition);
  const k = ok(await admin.from("contacts").insert({ client_id: c, first_name: "Ana", phone: "+12125550166", timezone: "America/Chicago" }).select("id").single(), "make a contact").id;
  ok(await admin.from("consents").insert({ client_id: c, contact_id: k, channel: "sms", purpose: "transactional", status: "granted", source: "form", captured_at: new Date(Date.now() - 60_000).toISOString() }).select("id"), "record consent");
  const gate = async () => ok(await owner.client.rpc("send_gate_preview", { p_client_id: c, p_contact_id: k, p_channel: "sms", p_purpose: "transactional", p_workflow_id: workflowId, p_content_class: null as unknown as string, p_send_anyway: true }), "ask the gate") as { decision: string; reason?: string };
  expect(await gate()).toMatchObject({ decision: "block", reason: "A2P_NOT_APPROVED" });
  await submitted(c, site);
  await upToCampaign(c, account, service);
  twilio.addCampaign(account, service, { campaign_status: "VERIFIED" });
  expect(await mark(c, "campaign", CAMPAIGN_SID)).toEqual({ ok: true, data: { status: "approved", read: true } });
  expect((await gate()).reason).not.toBe("A2P_NOT_APPROVED");
});

test("a number that is not on the Messaging Service is listed after approval", async () => {
  const { c, site, account, service } = await connected("A2P numbers");
  await submitted(c, site);
  await upToCampaign(c, account, service);
  twilio.addCampaign(account, service, { campaign_status: "VERIFIED" });
  await mark(c, "campaign", CAMPAIGN_SID);
  expect((await view(c)).offService).toEqual([]);
  const number = account.numbers[0]!;
  account.services[0]!.numbers = []; // taken off the service in the Twilio Console
  expect((await view(c)).offService).toEqual([{ e164: number.phone_number, provider_ref: number.sid }]);
  expect(await as(owner, () => attachTwilioNumbers({ client_id: c, provider_refs: [number.sid] }))).toMatchObject({ ok: true, data: { attached: [number.phone_number] } });
  expect((await view(c)).offService).toEqual([]);
});

test("the agency template writes the onboarding deal's A2P field and adds a task", async () => {
  const { c, site, account, service } = await connected("A2P agency");
  // the agency's own client, its A2P field, the client's onboarding deal there, and the pack's template switched on
  const hq = await client("Agency HQ");
  ok(await admin.from("agencies").update({ alert_client_id: hq }).eq("id", fx.agencyId).select("id"), "choose the alert client");
  const options = ["Not started", "Submitted", "Approved", "Rejected", "Suspended"];
  ok(await admin.from("field_definitions").insert({ client_id: hq, object: "opportunity", key: "a2p_status", label: "A2P status", type: "dropdown", options }).select("id"), "add the A2P field");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: hq, key: "delivery", name: "Onboarding" }).select("id").single(), "add a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: hq, pipeline_id: pipeline, key: "paid", name: "Paid" }).select("id").single(), "add a stage").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: hq, pipeline_id: pipeline, stage_id: stage, name: "Acme onboarding" }).select("id").single(), "add the deal").id;
  ok(await admin.from("client_billing").insert({ client_id: c, onboarding_opportunity_id: deal }).select("client_id"), "link the onboarding deal");
  const pack = JSON.parse(readFileSync("packs/overlays/ai-agency.json", "utf8")) as { workflows: Record<string, { definition: WorkflowDefinition }> };
  await publishWorkflow(fx, { id: hq }, pack.workflows.agency_a2p_status!.definition);
  await tick(); // the deal's own stage event, before the A2P one

  await submitted(c, site);
  await upToCampaign(c, account, service); // the brand step: submitted
  await tick();
  const dealRow = async () => ok(await admin.from("opportunities").select("custom").eq("id", deal).single(), "read the deal");
  expect((await dealRow()).custom).toMatchObject({ a2p_status: "Submitted" });
  twilio.addCampaign(account, service, { campaign_status: "VERIFIED" });
  await mark(c, "campaign", CAMPAIGN_SID);
  await tick();
  expect((await dealRow()).custom).toMatchObject({ a2p_status: "Approved" });
  const tasks = ok(await admin.from("tasks").select("title").eq("client_id", hq).eq("opportunity_id", deal).order("id"), "read the tasks").map((t) => t.title);
  expect(tasks).toEqual(["A2P is Submitted: check the next step", "A2P is Approved: check the next step"]);
});

test("a reconnect to the same account reads the registration again at once; another account starts it over (Task 27 concern)", async () => {
  const { c, site, account, service } = await connected("A2P reconnect");
  await submitted(c, site);
  await upToCampaign(c, account, service);
  twilio.addCampaign(account, service, { campaign_status: "VERIFIED" });
  await mark(c, "campaign", CAMPAIGN_SID);
  expect(await statusOf(c)).toEqual({ a2p_status: "approved", a2p_provider: "twilio" });
  // Disconnect resets gate 5's status (Task 27); connecting the same account again reads it back without waiting a day
  expect(await as(owner, () => disconnectProvider({ client_id: c, provider: "twilio" }))).toMatchObject({ ok: true });
  expect((await statusOf(c))!.a2p_status).toBe("not_started");
  expect(fx.a2pEvents(c)).toHaveLength(3); // submitted, approved, not started: the Disconnect was told through a2p_status_set (review M4)
  expect(await as(owner, () => connectTwilio({ client_id: c, account_sid: account.sid, auth_token: account.token }))).toMatchObject({ ok: true });
  expect(await statusOf(c)).toEqual({ a2p_status: "approved", a2p_provider: "twilio" });
  // another account: its registration is not this one's, so the steps and the fee tick start over (the form is kept)
  const other = twilio.addAccount();
  expect(await as(owner, () => connectTwilio({ client_id: c, account_sid: other.sid, auth_token: other.token }))).toMatchObject({ ok: true });
  const row = (await registration(c))!;
  expect(row).toMatchObject({ steps: {}, brand_sid: null, campaign_sid: null, brand_status: null, campaign_status: null, fees_accepted_at: null, rejection_codes: [] });
  expect((row.form as A2pDraft).legal_name).toBe("Acme Heating LLC");
  expect((await statusOf(c))!.a2p_status).toBe("not_started");
  expect(fx.a2pEvents(c)).toHaveLength(5); // approved again on the reconnect, then not started for the other account (review M4)
});

test("a campaign-only rejection entered by hand reopens the campaign's own fields only, never the registration type, and Fix and resubmit opens the step again (review I1)", async () => {
  const { c, site, account, service } = await connected("A2P rejected by hand");
  await submitted(c, site);
  expect(await mark(c, "profile", twilio.addProfile(account))).toMatchObject({ ok: true });
  twilio.addBrand(account, { status: "APPROVED", identity_status: "VERIFIED" });
  await mark(c, "brand", account.brands[0]!.sid);
  await mark(c, "service_link", service);
  await mark(c, "campaign", CAMPAIGN_SID); // not returned by the API: entered by the owner
  expect(await as(owner, () => setA2pStatusByHand({ client_id: c, step: "campaign", status: "rejected" }))).toEqual({ ok: true, data: { status: "rejected" } });
  const shown = await view(c);
  expect(shown.rejection).toEqual([]);
  // no code: the rejected step's own fields, never the EIN question or the registration type (a change there is a new registration)
  expect(shown.reopen).toEqual(expect.arrayContaining(["description", "message_flow", "samples", "help_message", "stop_message", "privacy_url"]));
  for (const field of ["has_ein", "brand_type", "legal_name", "ein"]) expect(shown.reopen, field).not.toContain(field);
  // a by-hand rejection cannot change the registration type (or the brand) through the form
  const tried = form(site, { brand_type: "standard", use_case: "MIXED", legal_name: "Other Name LLC", description: `${form(site).description!} We also send booking links.` });
  expect(await as(owner, () => saveA2pForm({ client_id: c, form: tried }))).toMatchObject({ ok: true });
  const kept = (await registration(c))!;
  expect(kept.brand_type).toBe("low_volume_standard");
  expect(kept.form).toMatchObject({ brand_type: "low_volume_standard", legal_name: "Acme Heating LLC", description: tried.description });
  expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: false }))).toEqual({ ok: true, data: { submitted: true, problems: [] } });
  // once the fix is under way the form is the Console's again: nothing else changes here
  expect(await as(owner, () => saveA2pForm({ client_id: c, form: form(site) }))).toEqual({ ok: false, error: "Twilio has this registration now. Change it in your Twilio Console." });
  const again = await view(c);
  expect(again.steps.find((s) => s.step === "campaign")).toMatchObject({ open: true, done: null });
  expect(again.reopen).toEqual([]); // the fix is under way: no second Fix and resubmit
  expect(await mark(c, "campaign", CAMPAIGN_SID)).toEqual({ ok: true, data: { status: "submitted", read: false } });
});

test("an unknown code on a failed brand reopens the brand's own fields only (review I1)", async () => {
  const { c, site, account } = await connected("A2P unknown code");
  await submitted(c, site);
  await mark(c, "profile", twilio.addProfile(account));
  const brand = twilio.addBrand(account, { status: "FAILED", errors: [{ error_code: 30999, description: "something new" }] });
  expect(await mark(c, "brand", brand.sid)).toMatchObject({ ok: true, data: { status: "rejected" } });
  const shown = await view(c);
  expect(shown.rejection).toEqual([expect.objectContaining({ code: "30999", meaning: "Twilio code 30999" })]);
  expect(shown.reopen).toEqual(expect.arrayContaining(["legal_name", "ein", "street", "rep_email"]));
  for (const field of ["has_ein", "brand_type", "description", "samples"]) expect(shown.reopen, field).not.toContain(field);
});

test("a form whose registration type no longer matches the fees accepted is a new registration that needs a new tick (review I1)", async () => {
  const { c, site } = await connected("A2P type changed");
  await submitted(c, site);
  expect((await registration(c))!.fees_brand_type).toBe("low_volume_standard");
  // written around the form (row-level security lets an owner write form and brand_type)
  ok(await owner.client.from("a2p_registrations").update({ brand_type: "standard", form: form(site, { brand_type: "standard", use_case: "MIXED" }) }).eq("client_id", c).select("client_id"), "change the type");
  expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: false }))).toEqual({
    ok: false,
    error: "The registration type changed after the fees were accepted, so this is a new registration. Tick the line on its fees, then press Submit.",
  });
  expect((await registration(c))!).toMatchObject({ fees_accepted_at: null, fees_brand_type: null, steps: {} });
  expect((await view(c)).fees!.line).toBe(feeLine("standard"));
  expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: true }))).toEqual({ ok: true, data: { submitted: true, problems: [] } });
  expect((await registration(c))!.fees_brand_type).toBe("standard");
});

// Ruling EN962 (F2-N): funding accounts connect Twilio and use its A2P help as every other pack; credit repair still cannot
test("a credit-repair client cannot use Twilio or its A2P help: its texts go through GoHighLevel (review M2)", async () => {
  const words = "This client texts through GoHighLevel, so Twilio is not used here.";
  for (const pack of ["credit-repair"]) {
    const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `A2P ${pack} ${randomUUID().slice(0, 6)}`, pack_key: pack }).select("id").single(), "make a client").id;
    const account = twilio.addAccount();
    expect(await as(owner, () => connectTwilio({ client_id: c, account_sid: account.sid, auth_token: account.token })), pack).toEqual({ ok: false, error: words });
    expect(await as(owner, () => loadA2p({ client_id: c })), pack).toEqual({ ok: false, error: words });
    expect(await as(owner, () => saveA2pForm({ client_id: c, form: form("https://x.example") })), pack).toEqual({ ok: false, error: words });
    expect(account.services, pack).toEqual([]);
  }
});

test("a funding client connects Twilio and opens its A2P help (EN962)", async () => {
  const c = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `A2P funding ${randomUUID().slice(0, 6)}`, pack_key: "funding" }).select("id").single(), "make a client").id;
  const account = twilio.addAccount();
  expect(await as(owner, () => connectTwilio({ client_id: c, account_sid: account.sid, auth_token: account.token }))).toEqual({ ok: true, data: { client_id: c } });
  expect(account.services).toHaveLength(1);
  expect(await as(owner, () => loadA2p({ client_id: c }))).toMatchObject({ ok: true });
});

test("an owner's own status is traced to the member who set it (review M3)", async () => {
  const { c, site, account } = await connected("A2P traced");
  await submitted(c, site);
  await mark(c, "profile", twilio.addProfile(account));
  await mark(c, "brand", `BN${"7".repeat(32)}`);
  expect(await as(owner, () => setA2pStatusByHand({ client_id: c, step: "brand", status: "approved" }))).toMatchObject({ ok: true });
  const row = (await registration(c))!;
  expect(row.status_set_by).toBe(owner.id);
  expect(Date.now() - Date.parse(row.status_set_at!)).toBeLessThan(60_000);
});

test("from the third brand resubmission the card says a further one may cost a fee (review M7)", async () => {
  const { c, site, account } = await connected("A2P resubmissions");
  await submitted(c, site);
  await mark(c, "profile", twilio.addProfile(account));
  const brand = twilio.addBrand(account, { status: "FAILED", errors: [{ error_code: 30918, description: "name" }] });
  for (let round = 1; round <= 3; round++) {
    expect(await mark(c, "brand", brand.sid)).toMatchObject({ ok: true, data: { status: "rejected" } });
    expect((await view(c)).resubmitNote, `round ${round}`).toBeNull();
    expect(await as(owner, () => submitA2p({ client_id: c, fees_accepted: false }))).toMatchObject({ ok: true, data: { submitted: true } });
  }
  expect((await registration(c))!.brand_resubmissions).toBe(3);
  expect(await mark(c, "brand", brand.sid)).toMatchObject({ ok: true, data: { status: "rejected" } });
  expect((await view(c)).resubmitNote).toBe("This brand has been resubmitted 3 times. Twilio says a further resubmission may cost a fee (Twilio code 21724).");
});
