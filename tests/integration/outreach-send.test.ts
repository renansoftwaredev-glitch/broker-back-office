// Task R6c-3 (lead engine spec rev 8 "The one gate", "Footer", "Stops and blocks", Screen decisions 3 and 6; EN428 C7, C9; carries C217,
// C223, C225) against the local Supabase and the Google mock with Gmail (the outreach workspace's own app; nothing reaches Google): the
// release gives an approved lead its mailbox and starts its run; the engine's send step of a prospecting run's workflow sends the approved
// first email through the one gate (engine_begin, message_begin, send_gate) from that mailbox, with the footer and a token of its own, never
// through the account's own email; the unsubscribe link's POST blocks the address at once, and an unknown token gets the same page; the
// three caps hold under concurrent takers; by hand, the run waits for a person's Send; Stop all holds and survives the sending-rules save; a
// revoked mailbox is that mailbox's alone. The send window (Monday to Friday, 9 to 5 where the business is) is stood in for (open) for this
// file, so it runs at any hour; outreach_gate.test.sql pins the window itself.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/automation/kick", () => ({ kickEngine: () => {} })); // the tests tick the engine themselves

import { GET, POST } from "@/app/(public)/u/[token]/route";
import { saveSendingRules } from "@/lib/actions/connections";
import { chooseGate2 } from "@/lib/actions/deliverability";
import { savePostalAddress, sendOutreachNow, setOutreachStopped } from "@/lib/actions/sending";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { outreachContext } from "@/lib/automation/outreach-draft";
import { exchangeGoogleCode, googleRedirectUri } from "@/lib/connectors/google/oauth";
import { mailboxAuthUrl } from "@/lib/outreach/mailboxes";
import { runChecks, saveCheck } from "@/lib/outreach/checks-pipeline";
import { releaseLeads } from "@/lib/outreach/release";
import { prepareOutreachSend } from "@/lib/outreach/send";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate, wallClockToIso } from "@/lib/time";
import { dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type GmailMock, startGmailMock } from "./mocks/gmail";

const admin = localAdmin();
const APP = "https://app.example.test";
const OUTREACH = { id: "integration-outreach-send.apps.example.test", secret: "integration-outreach-send-secret" };
const DOMAIN = "trifectasend.example";
const POSTAL = "PO Box 2210, Tampa, FL 33601";
const DAY = 86_400_000;
let fx: Fixture;
let owner: Member;
let google: GmailMock;
let ownerBefore: number | null;
let own: number;
let runId: number;
let workflowId: number;
let domainId: number;
let made = 0;
const boxes: { id: number; address: string; refresh: string }[] = [];

const db = () => scopedDb(admin, own);
const as = (member: Member) => void (session.client = member.client);
const prospecting = (): WorkflowDefinition => JSON.parse(readFileSync(join(process.cwd(), "packs/overlays/ai-agency.json"), "utf8")).workflows.prospecting_3.definition;
// the window helper as the migration made it, put back after this file
const WINDOW = readFileSync(join(process.cwd(), "supabase/migrations/20261027064349_outreach_gate.sql"), "utf8")
  .match(/create function private\.outreach_window_opens[\s\S]*?\r?\n\$\$;\r?\n/)![0] // a CRLF checkout too (Windows, core.autocrlf)
  .replace("create function", "create or replace function");

// A mailbox of the owner's on the outreach domain, connected as the callback connects one (its token from the outreach app, in Vault)
async function connectMailbox(address: string): Promise<{ id: number; address: string; refresh: string }> {
  const id = ok(await admin.from("sender_mailboxes").insert({ client_id: own, domain_id: domainId, person_id: owner.id, first_name: "Dana", last_name: "Reyes" }).select("id").single(), "make the mailbox").id;
  google.accountEmail = address;
  const page = await fetch(mailboxAuthUrl("state-of-this-test"), { redirect: "manual" });
  const code = new URL(page.headers.get("location")!).searchParams.get("code")!;
  const exchanged = await exchangeGoogleCode(code, googleRedirectUri(), "outreach");
  const connected = await db().rpc("sender_mailbox_connected", { p_mailbox_id: id, p_address: address, p_history_id: "1", p_user: owner.id, p_secret: exchanged.refreshToken });
  expect(connected.error).toBeNull();
  ok(await admin.from("sender_mailboxes").update({ cap_today: 25 }).eq("id", id).select("id"), "today's cap (the health job's, R6c-4)");
  return { id, address, refresh: exchanged.refreshToken };
}

type Lead = { leadId: number; contactId: number; email: string; checkId: number; subject: string; body: string };
// A lead of the run at a business of its own whose site we read yesterday, its first email (as Dana wrote it) approved with both checks passed;
// `offer`: its first email names the booking offer (R6e-1 fix round 3: gate 2's new offer reads it)
async function newLead(mailboxId: number | null = null, offer = false): Promise<Lead> {
  const n = ++made;
  const domain = `harbor-air-send-${n}.example`;
  const email = `maria@${domain}`;
  const company = ok(await admin.from("companies").insert({ client_id: own, name: `Harbor Air ${n}`, domain }).select("id").single(), "make the company").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email, company_id: company, timezone: "America/New_York" }).select("id").single(), "make the contact").id;
  const leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: runId, company_id: company, contact_id: contactId, state: "approved", email, address_source: "site", mailbox_id: mailboxId })
    .select("id").single(), "make the lead").id;
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: company, url: `https://${domain}/`, mode: "light", status: "auto_done" }).select("id").single(), "its light audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({
    client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: [`https://${domain}/`], captured_at: new Date().toISOString(),
  }).select("id").single(), "its evidence").id;
  ok(await admin.from("business_audit_findings").insert({
    client_id: own, audit_id: audit, company_id: company, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
    sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - DAY).toISOString(),
  }).select("id"), "its finding");
  const subject = `About the Harbor Air ${n} website`;
  const body = `Hi Maria,\n\nI'm Dana at Trifecta. Your site has no way to book online.\n\nIf it would help, just reply to this email. (${n})`;
  const structure = {
    subject: { phrase: "subject_site", slots: [{ name: "business_name", value: `Harbor Air ${n}` }] },
    sentences: [{ phrase: "intro", slots: [{ name: "sender_first_name", value: "Dana" }, { name: "company_name", value: "Trifecta" }] },
      ...(offer ? [{ phrase: "offer_booking", slots: [] }] : [])],
  };
  const { createHash } = await import("node:crypto");
  const checkId = ok(await admin.from("outreach_checks").insert({
    client_id: own, lead_id: leadId, kind: "draft", step: 1, revision: 1, content_sha256: createHash("sha256").update(`${subject}\n\n${body}`, "utf8").digest("hex"),
    structure, company_name: "Trifecta", sender_id: owner.id, rules_result: "passed", fact_result: "supported", approved_by: owner.id,
    approved_at: new Date().toISOString(), subject, body,
  }).select("id").single(), "its approved first email").id;
  return { leadId, contactId, email, checkId, subject, body };
}
// the release job's own call (fix round 1, EN457 M1: it writes the app's origin, the one host an unaligned link may use, before it releases)
const release = () => releaseLeads(admin, new Date());
async function startRuns() {
  for (let i = 0; i < 20; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not match the events: ${error.code}`);
  }
}
const runOf = async (contactId: number) =>
  ok(await admin.from("enrollments").select("id, status, node_id, error_code, next_run_at").eq("workflow_id", workflowId).eq("contact_id", contactId).maybeSingle(), "read the run");
const due = async (enrollmentId: number) => ok(await admin.from("enrollments").update({ next_run_at: new Date().toISOString() }).eq("id", enrollmentId).select("id"), "make the run due");
const settings2 = (values: { postal_address: string | null }) => admin.from("messaging_settings").update(values).eq("client_id", own).select("client_id").then((r) => ok(r, "the settings"));
const settings = (values: { outreach_email_mode: string }) => admin.from("messaging_settings").update(values).eq("client_id", own).select("client_id").then((r) => ok(r, "the settings"));
const header = (mail: GmailMock["sent"][number], name: string) => mail.headers.filter(([key]) => key.toLowerCase() === name.toLowerCase()).map(([, value]) => value);

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("OUTREACH_GOOGLE_CLIENT_ID", OUTREACH.id);
  vi.stubEnv("OUTREACH_GOOGLE_CLIENT_SECRET", OUTREACH.secret);
  google = await startGmailMock({ clientId: OUTREACH.id, clientSecret: OUTREACH.secret });
  superuserExec("create or replace function private.outreach_window_opens(p_at timestamptz, p_zone text) returns timestamptz language sql as $$ select null::timestamptz $$");
  fx = await Fixture.create(admin);
  for (let i = 0; i < 100 && (await admin.rpc("engine_match_events", { p_limit: 50 })).data; i++);
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Trifecta ${randomUUID().slice(0, 6)}`, pack_key: "ai-agency", pack_version: 1, timezone: "America/New_York" })
    .select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  owner = await fx.owner();
  ok(await admin.from("messaging_settings").insert({ client_id: own, email_provider: "gmail", postal_address: POSTAL, outreach_email_mode: "automatic" }).select("client_id"), "the sending settings");
  // the account's own Google connection (its main email): an outreach mailbox's failure must never touch it (C223)
  ok(await admin.from("connections").insert({ client_id: own, provider: "google", status: "connected", account_ref: "owner@trifecta-main.example", scopes: ["https://www.googleapis.com/auth/gmail.send"] })
    .select("id"), "the main Google connection");
  domainId = ok(await admin.from("sender_domains").insert({ client_id: own, domain: DOMAIN, records: { mx: true, spf: true, dkim: true, dmarc: "none" } }).select("id").single(), "the outreach domain").id;
  boxes.push(await connectMailbox(`dana@${DOMAIN}`), await connectMailbox(`dana2@${DOMAIN}`));
  workflowId = (await publishWorkflow(fx, { id: own }, prospecting())).workflowId;
  runId = ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa HVAC", trades: ["hvac"], status: "running", email_mode: "automatic", created_by: owner.id, workflow_id: workflowId,
    coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "the running run").id;
}, 120_000);

beforeEach(() => as(owner));
afterEach(() => dropTestTriggers());

afterAll(async () => {
  superuserExec(WINDOW);
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await google?.close();
  vi.unstubAllEnvs();
}, 60_000);

let firstToken = "";

test("automatic: the release gives an approved lead its mailbox and starts its run; the engine sends the approved first email from that mailbox, with the footer and its own link", async () => {
  const lead = await newLead();
  const mail = fakeEmail(); // the account's own email provider: prospecting email never goes through it
  const before = google.sent.length;
  superuserExec("update private.platform_settings set app_origin = null");
  expect(await release()).toBe(1);
  // fix round 1 (EN457 M1): the release recorded the app's own origin, the one host an unaligned link may use
  expect((superuserQuery("select app_origin from private.platform_settings") as { app_origin: string | null }[])[0]!.app_origin).toBe(APP);
  const released = ok(await admin.from("outbound_leads").select("mailbox_id, released_at").eq("id", lead.leadId).single(), "the lead");
  expect(boxes.map((b) => b.id)).toContain(released.mailbox_id);
  expect(released.released_at).not.toBeNull();
  expect(await release()).toBe(0); // released once
  await startRuns();
  await tick({ providers: { email: mail.sender } });
  await tick({ providers: { email: mail.sender } });

  expect(mail.sent).toEqual([]);
  expect(google.sent).toHaveLength(before + 1);
  const sent = google.sent.at(-1)!;
  const box = boxes.find((b) => b.id === released.mailbox_id)!;
  expect(sent.from).toBe(`"Dana Reyes" <${box.address}>`);
  expect(sent.to).toBe(lead.email);
  expect(sent.subject).toBe(lead.subject);
  const [link] = header(sent, "List-Unsubscribe");
  firstToken = /^<https:\/\/app\.example\.test\/u\/([A-Za-z0-9_-]{43})>$/.exec(link ?? "")?.[1] ?? "";
  expect(firstToken).toHaveLength(43);
  expect(header(sent, "List-Unsubscribe-Post")).toEqual(["List-Unsubscribe=One-Click"]);
  // the approved text exactly, then the footer: the mailbox's person, Trifecta, the postal address, the lead's site and the day we read it
  const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(new Date(Date.now() - DAY).toLocaleDateString("en-CA", { timeZone: "America/New_York" })));
  const footer = `Dana Reyes, Trifecta, ${POSTAL}. This is a sales email from Trifecta. Why you got it: we looked at ${lead.email.split("@")[1]} on ${day}. ` +
    `Not interested? Reply "stop" or use this link and we will not email you again: ${APP}/u/${firstToken}.`;
  expect(sent.body).toBe(`${lead.body}\n\n${footer}`.replace(/\n/g, "\r\n"));

  const [message] = ok(await admin.from("messages").select("purpose, status, mailbox_id, check_id, step_run_id, enrollment_id, sent_by").eq("contact_id", lead.contactId), "the send record");
  expect(message).toMatchObject({ purpose: "outreach", status: "sent", mailbox_id: box.id, check_id: lead.checkId, sent_by: null });
  expect(message!.step_run_id).not.toBeNull(); // the engine's step and its run
  // the run goes on to its business-days wait: 3 weekdays later at the same time in the contact's zone (R6b-2's wait, moved here by EN457)
  const waiting = ok(await admin.from("enrollments").select("node_id, wait").eq("workflow_id", workflowId).eq("contact_id", lead.contactId).single(), "the run");
  expect(waiting.node_id).toBe("n_pwait001");
  const waitUntil = Date.parse((waiting.wait as { until: string }).until);
  expect(waitUntil - Date.now()).toBeGreaterThan(3 * DAY - 60_000);
  expect(waitUntil - Date.now()).toBeLessThan(5 * DAY + 3_600_000);
  expect(ok(await admin.from("outbound_leads").select("state").eq("id", lead.leadId).single(), "the lead").state).toBe("contacted"); // C217
  expect(ok(await admin.from("connections").select("status, last_error_code").eq("client_id", own).eq("provider", "google").single(), "main")).toEqual({ status: "connected", last_error_code: null });
});

test("the unsubscribe link: its POST blocks the address at once, before any tick, with no cookie and no redirect; an unknown token gets the same page", async () => {
  expect(firstToken).toHaveLength(43);
  const params = (token: string) => ({ params: Promise.resolve({ token }) });
  const url = (token: string) => `${APP}/u/${token}`;
  const unknown = "Zz".repeat(21) + "Z";
  const page = async (response: Response) => ({ status: response.status, text: await response.text(), cookie: response.headers.get("set-cookie"), location: response.headers.get("location") });
  const asked = await page(await GET(new Request(url(firstToken)), params(firstToken)));
  expect(asked).toMatchObject({ status: 200, cookie: null, location: null });
  expect(asked.text).toContain("Stop sales email from Trifecta?");
  expect(await page(await GET(new Request(url(unknown)), params(unknown)))).toEqual(asked); // no oracle

  const email = superuserQuery(`select k.email from public.messages m join public.contacts k on k.id = m.contact_id
                                 join private.outreach_links l on l.message_id = m.id where l.token_sha256 = sha256(convert_to('${firstToken}', 'UTF8'))`) as { email: string }[];
  expect(email).toHaveLength(1);
  const blocked = () => (superuserQuery(`select private.outreach_blocked(${own}, '${email[0]!.email}', null, null) as source`) as { source: string | null }[])[0]!.source;
  expect(blocked()).toBeNull();
  // the mailbox provider's one-click POST (RFC 8058): the block is written by the time it answers
  const oneClick = new Request(url(firstToken), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
  const done = await page(await POST(oneClick, params(firstToken)));
  expect(done).toMatchObject({ status: 200, cookie: null, location: null });
  expect(done.text).toContain("You will not get these emails from Trifecta again.");
  expect(blocked()).toBe("unsubscribe");
  // an unknown token: the same answer, and nothing written
  const blocks = (superuserQuery("select count(*)::int as n from private.outreach_blocks") as { n: number }[])[0]!.n;
  expect(await page(await POST(new Request(url(unknown), { method: "POST", body: "List-Unsubscribe=One-Click" }), params(unknown)))).toEqual(done);
  expect((superuserQuery("select count(*)::int as n from private.outreach_blocks") as { n: number }[])[0]!.n).toBe(blocks);
  // a marketing link still reads as before (a token of the other shape): this one does not read, so it is no longer active
  expect((await GET(new Request(url("abc.def")), params("abc.def"))).status).toBe(404);
});

test("the three caps hold under concurrent takers: 30 emails begun at once from a mailbox with a cap of 25 give exactly 25", async () => {
  const box = boxes[1]!;
  const leads = await Promise.all(Array.from({ length: 30 }, () => newLead(box.id)));
  const sends = await Promise.all(leads.map((lead) => prepareOutreachSend(db(), { leadId: lead.leadId, subject: lead.subject, body: lead.body, now: new Date() })));
  const answers = await Promise.all(leads.map((lead, i) =>
    admin.rpc("message_begin", { p_client_id: own, p_contact_id: lead.contactId, p_send: { ...sends[i]!.send, request_id: randomUUID() } }).then((r) => ok(r, "begin") as { go: boolean; reason?: string })));
  expect(answers.filter((a) => a.go)).toHaveLength(25);
  expect(new Set(answers.filter((a) => !a.go).map((a) => a.reason))).toEqual(new Set(["OUTREACH_CAP"]));
  const { count } = await admin.from("messages").select("id", { count: "exact", head: true }).eq("mailbox_id", box.id).eq("purpose", "outreach");
  expect(count).toBe(25);
  // these never went: they fail, so they no longer count today
  ok(await admin.from("messages").update({ status: "failed" }).eq("mailbox_id", box.id).eq("status", "sending").select("id"), "they failed");
  ok(await admin.from("outbound_leads").update({ state: "done" }).in("id", leads.map((l) => l.leadId)).select("id"), "out of the way");
});

test("by hand: the run waits for a person's Send; Waiting for Send lists the email; Send sends it through the gate", async () => {
  await settings({ outreach_email_mode: "by_hand" });
  try {
    const lead = await newLead(boxes[0]!.id);
    expect(await release()).toBe(1);
    await startRuns();
    await tick();
    await tick();
    const held = (await runOf(lead.contactId))!;
    expect([held.node_id, held.error_code]).toEqual(["n_psend001", "WAITING_FOR_SEND"]);
    const waiting = ok(await owner.client.rpc("outbound_waiting", { p_client_id: own }), "Waiting for Send");
    expect(waiting.find((w) => w.check_id === lead.checkId)).toMatchObject({ mailbox: boxes[0]!.address, sent_by: null, held: "WAITING_FOR_SEND", can_send: true });
    const before = google.sent.length;
    expect(await sendOutreachNow({ client_id: own, check_id: lead.checkId })).toEqual({ ok: true, data: { check_id: lead.checkId } });
    expect(Date.parse((await runOf(lead.contactId))!.next_run_at!)).toBeLessThanOrEqual(Date.now()); // woken now
    await tick();
    expect(google.sent).toHaveLength(before + 1);
    expect(google.sent.at(-1)!.to).toBe(lead.email);
    const [message] = ok(await admin.from("messages").select("status, sent_by").eq("contact_id", lead.contactId), "the send record");
    expect(message).toEqual({ status: "sent", sent_by: owner.id }); // a person's Send is theirs
    expect(await sendOutreachNow({ client_id: own, check_id: lead.checkId })).toEqual({ ok: false, error: "This email went already." });
  } finally {
    await settings({ outreach_email_mode: "automatic" });
  }
});

test("Stop all holds every outreach email and survives the sending-rules save (connections.ts)", async () => {
  expect(await setOutreachStopped({ client_id: own, stopped: true })).toEqual({ ok: true, data: { stopped: true } });
  try {
    const saved = await saveSendingRules({ client_id: own, quiet_start: "09:00", quiet_end: "20:00", sunday_start: "12:00", marketing_sms_per_day: 1, sms_per_day: 3, hold_all: false, held_workflow_ids: [] });
    expect(saved).toEqual({ ok: true, data: { client_id: own } });
    expect(ok(await admin.from("messaging_settings").select("outreach_stopped").eq("client_id", own).single(), "the settings").outreach_stopped).toBe(true);
    const lead = await newLead(boxes[0]!.id);
    expect(await release()).toBe(0); // nothing is released while it is on
    const prepared = await prepareOutreachSend(db(), { leadId: lead.leadId, subject: lead.subject, body: lead.body, now: new Date() });
    const held = ok(await admin.rpc("message_begin", { p_client_id: own, p_contact_id: lead.contactId, p_send: { ...prepared.send, request_id: randomUUID() } }), "begin") as { go: boolean; reason: string };
    expect([held.go, held.reason]).toEqual([false, "OUTREACH_STOPPED"]);
    ok(await admin.from("outbound_leads").update({ state: "done" }).eq("id", lead.leadId).select("id"), "out of the way");
  } finally {
    expect(await setOutreachStopped({ client_id: own, stopped: false })).toEqual({ ok: true, data: { stopped: false } });
  }
});

test("C223: a revoked outreach mailbox is that mailbox's alone: marked unreadable, its email freed and held, the account's own Google connection still valid", async () => {
  const box = boxes[0]!;
  const lead = await newLead(box.id);
  expect(await release()).toBe(1);
  await startRuns();
  google.revoke(box.refresh); // the person removed the app's access in the outreach workspace
  const before = google.sent.length;
  await tick();
  await tick();
  expect(google.sent).toHaveLength(before);
  expect(ok(await admin.from("sender_mailboxes").select("readable").eq("id", box.id).single(), "the mailbox").readable).toBe(false);
  const run = (await runOf(lead.contactId))!;
  expect([run.node_id, run.error_code]).toEqual(["n_psend001", "OB015"]);
  expect(ok(await admin.from("messages").select("status").eq("contact_id", lead.contactId), "the send record").map((m) => m.status)).toEqual(["failed"]);
  expect(ok(await admin.from("connections").select("status, last_error_code").eq("client_id", own).eq("provider", "google").single(), "main")).toEqual({ status: "connected", last_error_code: null });
  // held by the gate while the mailbox cannot be read
  await due(run.id);
  await tick();
  expect((await runOf(lead.contactId))!.error_code).toBe("OB015");
  expect(google.sent).toHaveLength(before);
});

test("blocks first and forever: an email to an address that asked to stop ends its run, and nothing goes", async () => {
  const lead = await newLead(boxes[1]!.id);
  superuserExec(`select private.outreach_block_write('client', ${own}, 'email', '${lead.email}', 'stop_reply')`);
  expect(await release()).toBe(1);
  await startRuns();
  const before = google.sent.length;
  await tick();
  await tick();
  const run = (await runOf(lead.contactId))!;
  expect([run.status, run.error_code]).toEqual(["exited", "OUTREACH_BLOCKED"]);
  expect(google.sent).toHaveLength(before);
  // fix round 2 (EN460 I3): the lead ends with its run, with the reason, and leaves the release's room
  expect(ok(await admin.from("outbound_leads").select("state, reason").eq("id", lead.leadId).single(), "the lead")).toEqual({ state: "ended", reason: "outreach_blocked" });
});

test("once u.<domain> answers, the link is on it; a word prospecting email never uses in the footer is refused at send (carry C217)", async () => {
  ok(await admin.from("sender_domains").update({ links_aligned_at: new Date().toISOString() }).eq("id", domainId).select("id"), "the link address answered");
  try {
    const lead = await newLead(boxes[1]!.id);
    const prepared = await prepareOutreachSend(db(), { leadId: lead.leadId, subject: lead.subject, body: lead.body, now: new Date() });
    expect(prepared.unsubscribeUrl).toMatch(new RegExp(`^https://u\.${DOMAIN.replace(".", "\.")}/u/[A-Za-z0-9_-]{43}$`));
    expect(prepared.send.body.endsWith(`${prepared.unsubscribeUrl}.`)).toBe(true);
    // a postal address written straight into the database with a restricted word never reaches an email
    await admin.from("messaging_settings").update({ postal_address: "1 Funding Plaza, Tampa, FL 33601" }).eq("client_id", own).select("client_id").then((r) => ok(r, "the postal address"));
    await expect(prepareOutreachSend(db(), { leadId: lead.leadId, subject: lead.subject, body: lead.body, now: new Date() })).rejects.toMatchObject({ code: "OB020" });
    ok(await admin.from("outbound_leads").update({ state: "done" }).eq("id", lead.leadId).select("id"), "out of the way");
  } finally {
    await admin.from("messaging_settings").update({ postal_address: POSTAL }).eq("client_id", own).select("client_id").then((r) => ok(r, "the postal address"));
    ok(await admin.from("sender_domains").update({ links_aligned_at: null }).eq("id", domainId).select("id"), "back to the app's address");
  }
});

test("C225: a lead's draft is written as its mailbox's person, with the mailbox's own names, so its intro, footer and From agree", async () => {
  ok(await admin.from("sender_mailboxes").update({ first_name: "Jordan", last_name: "Hale" }).eq("id", boxes[1]!.id).select("id"), "a mailbox named as its person signs");
  try {
    const lead = await newLead(boxes[1]!.id);
    const context = await outreachContext(db(), lead.leadId, 1);
    expect(context.render.sender).toEqual({ personId: owner.id, firstName: "Jordan", name: "Jordan Hale" });
    // a lead with no mailbox yet is written as the run's creator's first connected mailbox
    const loose = await newLead(null);
    expect((await outreachContext(db(), loose.leadId, 1)).render.sender).toEqual({ personId: owner.id, firstName: "Dana", name: "Dana Reyes" });
    ok(await admin.from("outbound_leads").update({ state: "done" }).in("id", [lead.leadId, loose.leadId]).select("id"), "out of the way");
  } finally {
    ok(await admin.from("sender_mailboxes").update({ first_name: "Dana", last_name: "Reyes" }).eq("id", boxes[1]!.id).select("id"), "back");
  }
});

test("the footer's postal address: owners and admins save one line; a word prospecting email never uses is refused before it is kept", async () => {
  expect(await savePostalAddress({ client_id: own, postal_address: "1 Funding Plaza, Tampa, FL 33601" })).toEqual({
    ok: false, error: "Check the highlighted fields.", fieldErrors: { postal_address: 'Prospecting email never uses the word "fund", so it cannot be in the postal address.' },
  });
  expect(await savePostalAddress({ client_id: own, postal_address: "PO Box 2210,\nTampa" })).toMatchObject({ ok: false, fieldErrors: { postal_address: "Use one line, with no hidden characters" } });
  expect(await savePostalAddress({ client_id: own, postal_address: `  ${POSTAL}  ` })).toEqual({ ok: true, data: { postal_address: POSTAL } });
  expect(ok(await admin.from("messaging_settings").select("postal_address").eq("client_id", own).single(), "the settings").postal_address).toBe(POSTAL);
});

// ---------------------------------------------------------------- fix round 1 (Ruling EN457)

// I1: in a prospecting run no refusal follows on_fail to the follow-ups: a refusal the account can fix holds the step and tries again
test("I1: with no postal address the email step holds (OUTREACH_FOOTER) and tries again; it never moves on to the follow-ups", async () => {
  const lead = await newLead(boxes[1]!.id);
  expect(await release()).toBe(1);
  await startRuns();
  await settings2({ postal_address: null });
  try {
    await tick();
    await tick();
    const run = (await runOf(lead.contactId))!;
    expect([run.status, run.node_id, run.error_code]).toEqual(["active", "n_psend001", "OUTREACH_FOOTER"]);
    expect(Date.parse(run.next_run_at!)).toBeGreaterThan(Date.now() + 50 * 60_000); // an hour from now
  } finally {
    await settings2({ postal_address: POSTAL });
  }
  // set again: the next try sends it
  const before = google.sent.length;
  await due((await runOf(lead.contactId))!.id);
  await tick();
  expect(google.sent).toHaveLength(before + 1);
});

test("I1: a gate refusal (OB029, a mailbox renamed since the draft) holds the step; the sequence does not go on", async () => {
  const lead = await newLead(boxes[1]!.id);
  expect(await release()).toBe(1);
  await startRuns();
  ok(await admin.from("sender_mailboxes").update({ first_name: "Danny" }).eq("id", boxes[1]!.id).select("id"), "renamed");
  try {
    await tick();
    await tick();
    const run = (await runOf(lead.contactId))!;
    expect([run.status, run.node_id, run.error_code]).toEqual(["active", "n_psend001", "OB029"]);
  } finally {
    ok(await admin.from("sender_mailboxes").update({ first_name: "Dana" }).eq("id", boxes[1]!.id).select("id"), "back");
  }
  ok(await admin.from("outbound_leads").update({ state: "done" }).eq("id", lead.leadId).select("id"), "out of the way");
});

// M8: outreach is read from the workflow's own definition, never from a run row: with no run the send step refuses (holds), never the
// account's own provider
test("M8: a prospecting workflow's email with no prospecting run behind it never goes through the account's own email", async () => {
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_manual01", kind: "manual", params: {} }],
    settings: { subject: "contact", reentry: "never", stop_on_reply: true, pause_on_closed_days: false },
    goals: [],
    nodes: [
      { id: "n_psend001", type: "action", kind: "send_email", purpose: "marketing", params: { subject: "About your site", body: "Hi Maria." }, on_fail: { mode: "task" } },
      { id: "n_pdraft02", type: "action", kind: "ai_draft", params: { name: "second", mode: "outreach", step: 2 } },
    ],
  };
  const { workflowId: lone } = await publishWorkflow(fx, { id: own }, def);
  const contactId = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email: "maria@lone.example" }).select("id").single(), "a contact").id;
  ok(await admin.from("consents").insert({ client_id: own, contact_id: contactId, channel: "email", purpose: "marketing", status: "granted", source: "test" }).select("id"), "marketing consent");
  expect((await owner.client.rpc("enrollment_start_manual", { p_workflow_id: lone, p_contact_id: contactId })).error).toBeNull();
  await startRuns();
  const mail = fakeEmail();
  await tick({ providers: { email: mail.sender } });
  expect(mail.sent).toEqual([]);
  const [run] = ok(await admin.from("enrollments").select("status, node_id, error_code").eq("workflow_id", lone), "the run");
  expect(run).toEqual({ status: "active", node_id: "n_psend001", error_code: "OUTREACH_NO_LEAD" });
});

// M9: Gmail's daily or rate limit on an outreach mailbox is being told to slow down: it waits (to the next day), and the mailbox is not broken
test("M9: Gmail's daily limit (403 dailyLimitExceeded) on an outreach mailbox waits for the next day; the mailbox stays readable", async () => {
  const lead = await newLead(boxes[1]!.id);
  expect(await release()).toBe(1);
  await startRuns();
  google.failNext.push({ status: 403, body: { error: { code: 403, message: "Daily Limit Exceeded", errors: [{ reason: "dailyLimitExceeded" }] } } });
  // C235: the engine's clock at 23:30 in the account's zone (the coming one), where the next day starts 30 minutes later, so the test holds
  // at any hour it runs: the wait is to the start of the next day, as the engine computes it (the zone's next date at 00:00), never a short retry
  const zone = "America/New_York";
  const day = localDate(new Date(), zone);
  let at = Date.parse(wallClockToIso(`${day}T23:30`, zone)!);
  if (at <= Date.now()) at = Date.parse(wallClockToIso(`${addDays(day, 1)}T23:30`, zone)!);
  vi.useFakeTimers({ toFake: ["Date"], now: at });
  try {
    await tick();
    await tick();
  } finally {
    vi.useRealTimers();
  }
  const run = (await runOf(lead.contactId))!;
  expect([run.node_id, run.error_code]).toEqual(["n_psend001", "GMAIL_DAILY_LIMIT"]);
  expect(Date.parse(run.next_run_at!)).toBe(Date.parse(wallClockToIso(`${addDays(localDate(new Date(at), zone), 1)}T00:00`, zone)!));
  expect(ok(await admin.from("sender_mailboxes").select("readable").eq("id", boxes[1]!.id).single(), "the mailbox").readable).toBe(true);
  ok(await admin.from("outbound_leads").update({ state: "done" }).eq("id", lead.leadId).select("id"), "out of the way");
});

// M6: the engine's own OB011 hold: the mailbox paused after the gate passed (between engine_begin and the send)
test("M6: a mailbox paused between the gate and the send: nothing goes, the step is freed and held (OB011)", async () => {
  const box = boxes[1]!;
  const lead = await newLead(box.id);
  expect(await release()).toBe(1);
  await startRuns();
  trackTestTrigger("pause_on_outreach_insert", "messages");
  superuserExec(`create function public.pause_on_outreach_insert() returns trigger language plpgsql as $f$ begin
      update public.sender_mailboxes set paused_reason = 'Paused by the test.' where id = new.mailbox_id; return null; end $f$`);
  superuserExec(`create trigger pause_on_outreach_insert after insert on public.messages for each row when (new.purpose = 'outreach' and new.mailbox_id = ${box.id})
      execute function public.pause_on_outreach_insert()`);
  const before = google.sent.length;
  try {
    await tick();
    await tick();
    expect(google.sent).toHaveLength(before);
    const run = (await runOf(lead.contactId))!;
    expect([run.node_id, run.error_code]).toEqual(["n_psend001", "OB011"]);
    expect(ok(await admin.from("messages").select("status").eq("contact_id", lead.contactId), "the send record").map((m) => m.status)).toEqual(["failed"]);
    expect(ok(await admin.from("outbound_leads").select("state").eq("id", lead.leadId).single(), "the lead").state).toBe("approved"); // M10: nothing went
  } finally {
    dropTestTriggers();
    ok(await admin.from("sender_mailboxes").update({ paused_reason: null }).eq("id", box.id).select("id"), "resumed");
    ok(await admin.from("outbound_leads").update({ state: "done" }).eq("id", lead.leadId).select("id"), "out of the way");
  }
});

// I2: the link outlives the message and the contact: its POST still blocks the address
test("I2: an email's unsubscribe link still blocks its address after the contact (and with it the message) is deleted", async () => {
  const lead = await newLead(boxes[1]!.id);
  const prepared = await prepareOutreachSend(db(), { leadId: lead.leadId, subject: lead.subject, body: lead.body, now: new Date() });
  const begun = ok(await admin.rpc("message_begin", { p_client_id: own, p_contact_id: lead.contactId, p_send: { ...prepared.send, request_id: randomUUID() } }), "begin") as { go: boolean };
  expect(begun.go).toBe(true);
  ok(await admin.from("contacts").delete().eq("id", lead.contactId).select("id"), "the contact deleted");
  const token = prepared.send.unsubscribe_token;
  const answer = await POST(new Request(`${APP}/u/${token}`, { method: "POST", body: "List-Unsubscribe=One-Click" }), { params: Promise.resolve({ token }) });
  expect(answer.status).toBe(200);
  expect((superuserQuery(`select private.outreach_blocked(${own}, '${lead.email}', null, null) as source`) as { source: string | null }[])[0]!.source).toBe("unsubscribe");
});


// M4: Send answers the email's true state: a failed send may be sent again; one going now, or that may have gone, is said as such
test("M4: Send answers the email's true state: sent again after a failure; being sent now; may have gone", async () => {
  await settings({ outreach_email_mode: "by_hand" });
  try {
    const lead = await newLead(boxes[1]!.id);
    ok(await admin.from("outbound_leads").update({ released_at: new Date().toISOString() }).eq("id", lead.leadId).select("id"), "released");
    const prepared = await prepareOutreachSend(db(), { leadId: lead.leadId, subject: lead.subject, body: lead.body, now: new Date() });
    ok(await admin.from("outreach_checks").update({ sent_by: owner.id }).eq("id", lead.checkId).select("id"), "Send pressed");
    const begun = ok(await admin.rpc("message_begin", { p_client_id: own, p_contact_id: lead.contactId, p_send: { ...prepared.send, user_id: owner.id, request_id: randomUUID() } }), "begin") as { go: boolean; message_id: number };
    expect(begun.go).toBe(true);
    expect(await sendOutreachNow({ client_id: own, check_id: lead.checkId })).toEqual({ ok: false, error: "This email is being sent now." });
    ok(await admin.from("messages").update({ status: "unknown" }).eq("id", begun.message_id).select("id"), "its outcome was lost");
    expect(await sendOutreachNow({ client_id: own, check_id: lead.checkId })).toEqual({ ok: false, error: "This email may have gone already, so it is not sent again." });
    ok(await admin.from("messages").update({ status: "failed", error_code: "MAILBOX_PAUSED" }).eq("id", begun.message_id).select("id"), "it failed");
    expect(await sendOutreachNow({ client_id: own, check_id: lead.checkId })).toEqual({ ok: true, data: { check_id: lead.checkId } });
    const waiting = ok(await owner.client.rpc("outbound_waiting", { p_client_id: own }), "Waiting for Send");
    expect(waiting.find((w) => w.check_id === lead.checkId)).toMatchObject({ failed: "MAILBOX_PAUSED" });
    ok(await admin.from("outbound_leads").update({ state: "done" }).eq("id", lead.leadId).select("id"), "out of the way");
  } finally {
    await settings({ outreach_email_mode: "automatic" });
  }
});

// ---------------------------------------------------------------- fix round 2 (Ruling EN460)

// A lead's run held at its send step, by hand, waiting for a person's Send (no email begun yet)
async function heldAtSend(offer = false): Promise<{ lead: Lead; runId: number }> {
  const lead = await newLead(boxes[1]!.id, offer);
  expect(await release()).toBe(1);
  await startRuns();
  await tick();
  await tick();
  const held = (await runOf(lead.contactId))!;
  expect([held.node_id, held.error_code]).toEqual(["n_psend001", "WAITING_FOR_SEND"]);
  return { lead, runId: held.id };
}
const tasksOf = async (contactId: number) => (await admin.from("tasks").select("id", { count: "exact", head: true }).eq("contact_id", contactId)).count;

// R1: a send step recorded failed whose run was never stopped (the lease ran out during the send, or the process died between the two
// writes) ends the run at its next claim; it never follows on_fail (a task, then the follow-ups)
test("R1: a failed send step whose run was not stopped ends the run at its next claim; no task, no follow-up", async () => {
  await settings({ outreach_email_mode: "by_hand" });
  try {
    const { lead, runId: held } = await heldAtSend();
    superuserExec(`insert into public.step_runs (client_id, enrollment_id, node_id, visit_no, status, error_code)
                   select client_id, id, node_id, visit_no, 'failed', 'GMAIL_BAD_RECIPIENT' from public.enrollments where id = ${held}`);
    await due(held);
    await tick();
    const run = (await runOf(lead.contactId))!;
    expect([run.status, run.error_code]).toEqual(["exited", "GMAIL_BAD_RECIPIENT"]);
    expect(run.node_id).not.toBe("n_pwait001");
    expect(await tasksOf(lead.contactId)).toBe(0);
    expect(ok(await admin.from("outbound_leads").select("state, reason").eq("id", lead.leadId).single(), "the lead")).toEqual({ state: "ended", reason: "gmail_bad_recipient" });
  } finally {
    await settings({ outreach_email_mode: "automatic" });
  }
});

// R4 (EN459(3)): retries that run out hold the step, an hour at least each time, and never end the run (R6c-4 ends a lead held too long)
for (const [name, failure, code] of [
  ["Gmail's rate limit (429)", { status: 429, body: { error: { code: 429, message: "Rate Limit Exceeded", errors: [{ reason: "rateLimitExceeded" }] } } }, "RATE_LIMIT"],
  ["a failure Gmail did not process (408)", { status: 408, body: { error: { code: 408, message: "Request Timeout" } } }, "TRANSIENT"],
] as const) {
  test(`R4: past the last retry, ${name} holds the send step an hour at least; the run goes on holding`, async () => {
    await settings({ outreach_email_mode: "by_hand" });
    const { lead, runId } = await heldAtSend().finally(() => settings({ outreach_email_mode: "automatic" }));
    ok(await admin.from("enrollments").update({ attempt: 6 }).eq("id", runId).select("id"), "past the last rung of the retries");
    google.failNext.push(failure);
    const before = google.sent.length;
    await due(runId);
    await tick();
    const run = (await runOf(lead.contactId))!;
    expect([run.status, run.node_id, run.error_code]).toEqual(["active", "n_psend001", code]);
    expect(Date.parse(run.next_run_at!)).toBeGreaterThan(Date.now() + 59 * 60_000);
    expect(google.sent).toHaveLength(before);
    expect(ok(await admin.from("outbound_leads").select("state").eq("id", lead.leadId).single(), "the lead").state).toBe("approved");
    ok(await admin.from("outbound_leads").update({ state: "done" }).eq("id", lead.leadId).select("id"), "out of the way");
  });
}

// ---------------------------------------------------------------- Task R6e-1 fix round 3 (Ruling EN490 R3)

const countOf = async (table: "step_runs" | "enrollment_events", enrollmentId: number) =>
  (await admin.from(table).select("enrollment_id", { count: "exact", head: true }).eq("enrollment_id", enrollmentId)).count;

// A new offer at gate 2 holds a released lead whose sequence began nothing: the sequence goes, with its steps and history, so the lead's next
// release starts it again (the prospecting sequence never lets a contact in twice). End to end: the choice, a new draft without the old offer
// (the editor's Rules check and save; a stand-in Fact check, no model in this file), its approval, the release and the match: step 1 takes
// the new revision and the email goes.
test("EN490 R3: after gate 2's new offer, a held lead's new draft is approved and released; its sequence starts again, step 1 takes the new revision and the email goes", async () => {
  // the round's first emails went with the booking offer
  const went = await newLead(boxes[1]!.id, true);
  expect(await release()).toBe(1);
  await startRuns();
  await tick();
  await tick();
  expect(ok(await admin.from("messages").select("status").eq("check_id", went.checkId), "the one that went")).toEqual([{ status: "sent" }]);
  // a lead released with the offer, its sequence at step 1 waiting for a person's Send: it began nothing
  await settings({ outreach_email_mode: "by_hand" });
  const { lead, runId: old } = await heldAtSend(true).finally(() => settings({ outreach_email_mode: "automatic" }));
  expect(await countOf("step_runs", old)).toBeGreaterThan(0);
  expect(await countOf("enrollment_events", old)).toBeGreaterThan(0);

  const at = new Date().toISOString();
  ok(await admin.from("outreach_gates").insert([
    { client_id: own, domain_id: domainId, gate: 1, round: 1, result: "pass", counts: { sends: 200 }, decided_at: at },
    { client_id: own, domain_id: domainId, gate: 2, round: 1, result: "fail", counts: { sends: 1000, positive: 1, booked: 0 }, decided_at: at },
  ]).select("id"), "the gates");
  expect(await chooseGate2({ client_id: own, domain_id: domainId, choice: "new_offer" })).toEqual({ ok: true, data: { choice: "new_offer" } });
  expect(ok(await admin.from("outbound_leads").select("state, released_at, mailbox_id").eq("id", lead.leadId).single(), "the lead")).toEqual({ state: "ready", released_at: null, mailbox_id: null });
  expect(ok(await admin.from("enrollments").select("id").eq("contact_id", lead.contactId), "its sequence")).toEqual([]);
  expect([await countOf("step_runs", old), await countOf("enrollment_events", old)]).toEqual([0, 0]);

  // a person's new draft: the old offer is refused now (the run leaves it out); one without it passes and is saved as the next revision
  const companyId = ok(await admin.from("outbound_leads").select("company_id").eq("id", lead.leadId).single(), "its company").company_id!;
  const name = ok(await admin.from("companies").select("name").eq("id", companyId).single(), "its name").name;
  const finding = ok(await admin.from("business_audit_findings").select("id").eq("company_id", companyId).single(), "its finding").id;
  const slots = (o: Record<string, string>) => Object.entries(o).map(([key, value]) => ({ name: key, value }));
  const draft = (offer: boolean) => ({
    subject: { phrase: "subject_site", slots: slots({ business_name: name }) },
    sentences: [
      { phrase: "greet_name", slots: slots({ first_name: "Maria" }) },
      { phrase: "intro", slots: slots({ sender_first_name: "Dana", company_name: "Trifecta" }) },
      { text: "Your site has no way to book online.", facts: [`finding:${finding}`] },
      ...(offer ? [{ phrase: "offer_booking", slots: [] }] : []),
      { phrase: "close_reply", slots: [] },
    ],
  });
  const context = await outreachContext(db(), lead.leadId, 1);
  expect((await runChecks({ structure: draft(true), ...context })).rules)
    .toContainEqual(expect.objectContaining({ code: "PHRASE_UNAVAILABLE", message: expect.stringContaining("gate 2 choice") }));
  const result = await runChecks({ structure: draft(false), ...context, fact: async () => ({ result: "supported", reasons: [] }) });
  expect(result.rules).toEqual([]);
  const newest = await saveCheck(db(), { leadId: lead.leadId, key: { kind: "draft", step: 1 }, result, editedBy: owner.id });
  const revisions = ok(await admin.from("outreach_checks").select("id, revision, passed, superseded_by").eq("lead_id", lead.leadId).order("revision"), "its first emails");
  expect(revisions.map((c) => [c.revision, c.passed, c.superseded_by])).toEqual([[1, false, revisions[1]!.id], [2, false, newest], [3, true, null]]);

  expect((await owner.client.rpc("outreach_draft_approve", { p_client_id: own, p_check_id: newest })).error).toBeNull();
  expect(ok(await admin.from("outbound_leads").select("state").eq("id", lead.leadId).single(), "the lead").state).toBe("approved");
  const before = google.sent.length;
  expect(await release()).toBe(1);
  await startRuns();
  await tick();
  await tick();
  const run = (await runOf(lead.contactId))!;
  expect([run.id === old, run.status, run.node_id]).toEqual([false, "active", "n_pwait001"]);
  expect(google.sent).toHaveLength(before + 1);
  const sent = google.sent.at(-1)!;
  expect([sent.to, sent.subject]).toEqual([lead.email, result.rendered!.subject]);
  expect(sent.body.startsWith(`${result.rendered!.body}\n\n`.replace(/\n/g, "\r\n"))).toBe(true);
  expect(ok(await admin.from("messages").select("status, check_id, enrollment_id").eq("contact_id", lead.contactId), "its send")).toEqual([{ status: "sent", check_id: newest, enrollment_id: run.id }]);
  expect(ok(await admin.from("outbound_leads").select("state").eq("id", lead.leadId).single(), "the lead").state).toBe("contacted");
}, 120_000);
