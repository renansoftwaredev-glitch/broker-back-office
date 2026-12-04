// Task R6d-1 (lead engine spec rev 8 R6d "Reading"; Rulings EN463 (the R6c-4 contract); EN428 C13, C29) against the local Supabase, the Google
// mock with Gmail's inbox (users.history.list, users.messages.get and list) and the Claude mock: the engine sends a prospecting run's first
// email from an outreach mailbox, then the poll reads that mailbox. A DSN bounce is recorded on the send (never its status) and suppresses the
// address; "remove me" blocks it before the next tick without a model call; a reply ends the sequence (message.replied, the workflow stops on
// a reply); a spam reply pauses the mailbox and blocks the address for every account; the poll keeps its cursor after Gmail's 500 or 429 and
// reads from it again, reads the recent inbox again after an out-of-date cursor, marks a revoked mailbox unreadable (its reconnect keeps the
// cursor), records Google's warning, and the job reads each due mailbox. The send window is stood in for (open), as outreach-send.test.ts does.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

vi.mock("@/lib/automation/kick", () => ({ kickEngine: () => {} })); // the tests tick the engine themselves

import type { WorkflowDefinition } from "@/lib/automation/definition";
import { exchangeGoogleCode, googleRedirectUri } from "@/lib/connectors/google/oauth";
import { JOBS } from "@/lib/outreach/jobs";
import { mailboxAuthUrl } from "@/lib/outreach/mailboxes";
import { releaseLeads } from "@/lib/outreach/release";
import { pollMailbox } from "@/lib/outreach/replies/poll";
import { scopedDb } from "@/lib/sync/scoped-db";
import { dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";
import { type GmailMock, type MockPart, startGmailMock } from "./mocks/gmail";

const admin = localAdmin();
const APP = "https://app.example.test";
const OUTREACH = { id: "integration-outreach-replies.apps.example.test", secret: "integration-outreach-replies-secret" };
const DOMAIN = "trifectareplies.example";
const DAY = 86_400_000;
const RUN = randomUUID().slice(0, 8); // blocks outlive a run (never deleted): each run's addresses are its own
let fx: Fixture;
let owner: Member;
let google: GmailMock;
let claude: AnthropicMock;
let ownerBefore: number | null;
let own: number;
let runId: number;
let workflowId: number;
let domainId: number;
let made = 0;
const boxes: { id: number; address: string; refresh: string }[] = [];

const db = () => scopedDb(admin, own);
const prospecting = (): WorkflowDefinition => JSON.parse(readFileSync(join(process.cwd(), "packs/overlays/ai-agency.json"), "utf8")).workflows.prospecting_3.definition;
const WINDOW = readFileSync(join(process.cwd(), "supabase/migrations/20261027064349_outreach_gate.sql"), "utf8")
  .match(/create function private\.outreach_window_opens[\s\S]*?\r?\n\$\$;\r?\n/)![0]
  .replace("create function", "create or replace function");
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");

// A mailbox connected as the callback connects one; an existing one signs in again (a reconnect)
async function connectMailbox(address: string, existing?: number): Promise<{ id: number; address: string; refresh: string }> {
  const id = existing ?? ok(await admin.from("sender_mailboxes").insert({ client_id: own, domain_id: domainId, person_id: owner.id, first_name: "Dana", last_name: "Reyes" }).select("id").single(), "make the mailbox").id;
  google.accountEmail = address;
  const page = await fetch(mailboxAuthUrl("state-of-this-test"), { redirect: "manual" });
  const code = new URL(page.headers.get("location")!).searchParams.get("code")!;
  const exchanged = await exchangeGoogleCode(code, googleRedirectUri(), "outreach");
  const connected = await db().rpc("sender_mailbox_connected", { p_mailbox_id: id, p_address: address, p_history_id: google.historyId, p_user: owner.id, p_secret: exchanged.refreshToken });
  expect(connected.error).toBeNull();
  ok(await admin.from("sender_mailboxes").update({ cap_today: 25 }).eq("id", id).select("id"), "today's cap (the health job's, R6c-4)");
  return { id, address, refresh: exchanged.refreshToken };
}

type Sent = { leadId: number; contactId: number; email: string; mailboxId: number; gmailId: string };
// A lead of the run with its approved first email, released, started and sent by the engine from an outreach mailbox
async function sentLead(): Promise<Sent> {
  const n = ++made;
  const domain = `harbor-air-${RUN}-${n}.example`;
  const email = `maria@${domain}`;
  const company = ok(await admin.from("companies").insert({ client_id: own, name: `Harbor Air ${n}`, domain }).select("id").single(), "make the company").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email, company_id: company, timezone: "America/New_York" }).select("id").single(), "make the contact").id;
  const leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: runId, company_id: company, contact_id: contactId, state: "approved", email, address_source: "site" })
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
  ok(await admin.from("outreach_checks").insert({
    client_id: own, lead_id: leadId, kind: "draft", step: 1, revision: 1, content_sha256: createHash("sha256").update(`${subject}\n\n${body}`, "utf8").digest("hex"),
    structure: { subject: { phrase: "subject_site", slots: [{ name: "business_name", value: `Harbor Air ${n}` }] }, sentences: [{ phrase: "intro", slots: [{ name: "sender_first_name", value: "Dana" }, { name: "company_name", value: "Trifecta" }] }] },
    company_name: "Trifecta", sender_id: owner.id, rules_result: "passed", fact_result: "supported", approved_by: owner.id, approved_at: new Date().toISOString(), subject, body,
  }).select("id"), "its approved first email");
  expect(await releaseLeads(admin, new Date())).toBe(1);
  const mail = fakeEmail();
  const sendOf = async () => (await admin.from("messages").select("mailbox_id, provider_id, status").eq("contact_id", contactId).eq("purpose", "outreach").maybeSingle()).data;
  for (let i = 0; i < 6 && !(await sendOf()); i++) {
    for (let j = 0; j < 5 && (await admin.rpc("engine_match_events", { p_limit: 50 })).data; j++);
    await tick({ providers: { email: mail.sender } });
  }
  const send = await sendOf();
  if (!send) throw new Error(`not sent: ${JSON.stringify(superuserQuery(`select status, error_code, node_id, next_run_at from public.enrollments where contact_id = ${contactId}`))}`);
  expect(send.status).toBe("sent");
  return { leadId, contactId, email, mailboxId: send.mailbox_id!, gmailId: send.provider_id! };
}
const runOf = async (contactId: number) => ok(await admin.from("enrollments").select("status, error_code, node_id").eq("workflow_id", workflowId).eq("contact_id", contactId).single(), "the run");
const box = async (id: number) =>
  ok(await admin.from("sender_mailboxes").select("history_id, readable, paused_kind, paused_reason, google_warning_at, last_poll_at, backlog_pending, poll_failing_since, resync_after, resync_page")
    .eq("id", id).single(), "the mailbox");
const blocked = (email: string, client = own) =>
  (superuserQuery(`select private.outreach_blocked(${client}, '${email}', null, '+12125550100') as source`) as { source: string | null }[])[0]!.source;
const replyOf = async (gmailId: string) =>
  (await admin.from("messages").select("id, contact_id, mailbox_id, direction, channel, body, reply_label, label_by, purpose").eq("provider", "gmail").eq("provider_id", gmailId).maybeSingle()).data;
const poll = (mailboxId: number) => pollMailbox(db(), mailboxId);
const thread = (s: Sent) => `On Tue, Oct 27, 2026 at 10:14 AM Dana Reyes <${boxes.find((b) => b.id === s.mailboxId)!.address}> wrote:\n> Hi Maria,\n> Not interested? Reply "stop" or use this link`;
// Gmail's own "Address not found" for the send to `s`, in its thread
// (fix round 1: any action and status; without its recipient when `recipient` is false, so only its thread matches it)
const dsnFor = (s: Sent, o: { action?: string; status?: string; recipient?: boolean } = {}): MockPart => ({
  mimeType: "multipart/report",
  headers: [{ name: "Content-Type", value: 'multipart/report; boundary="b"; report-type=delivery-status' }],
  parts: [
    { mimeType: "text/plain", body: { data: b64(`Address not found. Your message wasn't delivered to ${o.recipient === false ? "them" : s.email}.`) } },
    { mimeType: "message/delivery-status", body: { data: b64(`Reporting-MTA: dns; googlemail.com\n\n${o.recipient === false ? "" : `Final-Recipient: rfc822; ${s.email}\n`}` +
      `Action: ${o.action ?? "failed"}\nStatus: ${o.status ?? "5.1.1"}\n`) } },
  ],
});
const daemon = "Mail Delivery Subsystem <mailer-daemon@googlemail.com>";
const GMAIL_500 = { status: 500, body: { error: { code: 500, message: "Backend Error", errors: [{ reason: "backendError" }] } } };
const GMAIL_400 = { status: 400, body: { error: { code: 400, message: "Invalid id value", errors: [{ reason: "invalidArgument" }] } } };

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("OUTREACH_GOOGLE_CLIENT_ID", OUTREACH.id);
  vi.stubEnv("OUTREACH_GOOGLE_CLIENT_SECRET", OUTREACH.secret);
  google = await startGmailMock({ clientId: OUTREACH.id, clientSecret: OUTREACH.secret });
  claude = await startAnthropicMock();
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "int-anthropic-mock-only");
  superuserExec("create or replace function private.outreach_window_opens(p_at timestamptz, p_zone text) returns timestamptz language sql as $$ select null::timestamptz $$");
  fx = await Fixture.create(admin);
  for (let i = 0; i < 100 && (await admin.rpc("engine_match_events", { p_limit: 50 })).data; i++);
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Funding desk ${randomUUID().slice(0, 6)}`, pack_key: "ai-agency", pack_version: 1, timezone: "America/New_York" })
    .select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  owner = await fx.owner();
  ok(await admin.from("messaging_settings").insert({ client_id: own, email_provider: "gmail", postal_address: "PO Box 2210, Tampa, FL 33601", outreach_email_mode: "automatic" }).select("client_id"), "the sending settings");
  ok(await admin.from("client_billing").upsert({ client_id: own, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "the account's AI");
  domainId = ok(await admin.from("sender_domains").insert({ client_id: own, domain: DOMAIN, records: { mx: true, spf: true, dkim: true, dmarc: "none" } }).select("id").single(), "the outreach domain").id;
  boxes.push(await connectMailbox(`dana@${DOMAIN}`));
  workflowId = (await publishWorkflow(fx, { id: own }, prospecting())).workflowId;
  runId = ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa HVAC", trades: ["hvac"], status: "running", email_mode: "automatic", created_by: owner.id, workflow_id: workflowId,
    coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "the running run").id;
}, 120_000);

afterEach(() => dropTestTriggers());

afterAll(async () => {
  superuserExec(WINDOW);
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await google?.close();
  await claude?.close();
  vi.unstubAllEnvs();
}, 60_000);

test("a DSN bounce is recorded on the send, which stays sent, suppresses the address and counts toward the mailbox's bounces", async () => {
  const s = await sentLead();
  google.deliver({ from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", subject: "Delivery Status Notification (Failure)", payload: dsnFor(s), threadId: s.gmailId });
  expect(await poll(s.mailboxId)).toEqual({ read: 0, bounces: 1, stops: 0 });
  const send = ok(await admin.from("messages").select("status, bounced_at, bounce_code").eq("provider_id", s.gmailId).single(), "the send");
  expect(send).toMatchObject({ status: "sent", bounce_code: "GMAIL_BOUNCED" });
  expect(Date.now() - Date.parse(send.bounced_at!)).toBeLessThan(60_000);
  expect(superuserQuery(`select count(*)::int as n from private.email_suppressions where client_id = ${own} and email_sha256 = private.email_hash('${s.email}')`)).toEqual([{ n: 1 }]);
  expect(blocked(s.email)).toBe("bounce");
  const health = ok(await admin.rpc("outreach_health_read", { p_at: new Date().toISOString(), p_client_id: own }), "the health read") as unknown as { mailbox_id: number; signals: { bounces: number; sends: number } }[];
  expect(health.find((h) => h.mailbox_id === s.mailboxId)!.signals).toMatchObject({ bounces: 1, sends: made }); // still a send
  expect((await box(s.mailboxId)).history_id).toBe(google.historyId);
  expect(claude.requests).toEqual([]); // a bounce is never sent to the model
});

test('"remove me" blocks the address before the next tick, with no model call; the quote is not kept', async () => {
  const s = await sentLead();
  const gmailId = google.deliver({ from: `Maria Lopez <${s.email}>`, subject: "Re: About the website", text: `Please remove me from your list.\n\n${thread(s)}`, threadId: s.gmailId });
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 1 });
  expect(claude.requests).toEqual([]);
  expect(await replyOf(gmailId)).toMatchObject({ contact_id: s.contactId, mailbox_id: s.mailboxId, direction: "in", channel: "email", body: "Please remove me from your list.", reply_label: "stop", label_by: "rule" });
  expect(blocked(s.email)).toBe("stop_reply");
  // the next tick: the sequence ends on the reply
  for (let i = 0; i < 5 && (await admin.rpc("engine_match_events", { p_limit: 50 })).data; i++);
  await tick({ providers: {} });
  expect(await runOf(s.contactId)).toMatchObject({ status: "exited", error_code: "REPLIED" });
});

test("a reply is labelled by the model within the AI caps, ends the sequence and shows in Conversations", async () => {
  const s = await sentLead();
  claude.answer = { label: "has a question" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: About the website", text: "Sure, what did you find? We've been meaning to redo the website." });
  const usage = (await admin.from("ai_usage").select("calls").eq("client_id", own).maybeSingle()).data?.calls ?? 0;
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  // the label, then (Task R6d-2) the drafted answer's Fact check, its two passes
  expect(claude.requests.map((r) => r.model)).toEqual(["claude-haiku-5-5", "claude-haiku-5-5", "claude-haiku-5-5"]);
  expect(ok(await admin.from("ai_usage").select("calls").eq("client_id", own).single(), "the AI use").calls).toBe(usage + 3);
  expect(await replyOf(gmailId)).toMatchObject({ contact_id: s.contactId, reply_label: "question", label_by: "model" });
  expect(blocked(s.email)).toBeNull();
  for (let i = 0; i < 5 && (await admin.rpc("engine_match_events", { p_limit: 50 })).data; i++);
  await tick({ providers: {} });
  expect(await runOf(s.contactId)).toMatchObject({ status: "exited", error_code: "REPLIED" });
  expect(ok(await admin.from("conversations").select("last_direction, last_channel, unread").eq("contact_id", s.contactId).single(), "the conversation"))
    .toMatchObject({ last_direction: "in", last_channel: "email", unread: 1 });
  claude.requests.length = 0;
});

test("mail that answers no send of the mailbox is not kept, and an automatic answer leaves the sequence going", async () => {
  const s = await sentLead();
  const stranger = google.deliver({ from: "someone@else.example", subject: "Partnership?", text: "Hello, we sell leads." });
  const own = google.deliver({ from: `Dana Reyes <${boxes.find((b) => b.id === s.mailboxId)!.address}>`, subject: "Re: About the website", text: "Note to self.", threadId: s.gmailId });
  claude.answer = { label: "out of office" };
  const away = google.deliver({ from: s.email, subject: "Automatic reply", text: "I am out of the office until Monday." });
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(stranger)).toBeNull();
  expect(await replyOf(own)).toBeNull(); // the mailbox's own mail, even in a send's thread, is never the prospect's reply
  expect(await replyOf(away)).toMatchObject({ reply_label: "out_of_office", label_by: "model" });
  for (let i = 0; i < 5 && (await admin.rpc("engine_match_events", { p_limit: 50 })).data; i++);
  expect(await runOf(s.contactId)).toMatchObject({ status: "active" });
  claude.requests.length = 0;
});

test("Gmail's 500 or 429 keeps the cursor; the next poll reads from it again", async () => {
  const s = await sentLead();
  const before = (await box(s.mailboxId)).history_id;
  claude.answer = { label: "wants a time" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Can you call me Thursday morning?" });
  google.failReadNext.push({ status: 500, body: { error: { code: 500, message: "Backend Error", errors: [{ reason: "backendError" }] } } });
  await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "GMAIL_HTTP_500" });
  google.failReadNext.push({ status: 403, body: { error: { code: 403, message: "Rate limit", errors: [{ reason: "userRateLimitExceeded" }] } } });
  await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "GMAIL_RATE_LIMIT", status: 429 });
  expect((await box(s.mailboxId)).history_id).toBe(before);
  expect(await replyOf(gmailId)).toBeNull();
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(google.historyReads.slice(-3)).toEqual([before, before, before]);
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "wants_time" });
  expect((await box(s.mailboxId)).history_id).toBe(google.historyId);
  expect((await box(s.mailboxId)).readable).toBe(true);
  claude.requests.length = 0;
});

test("a message that cannot be read (Gmail's 500) keeps the cursor before it; the next poll reads it", async () => {
  const s = await sentLead();
  const before = (await box(s.mailboxId)).history_id;
  claude.answer = { label: "interested" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Yes, tell me more." });
  google.failReadNext.push({ status: 500, body: { error: { code: 500, message: "Backend Error", errors: [{ reason: "backendError" }] } }, on: "message" });
  await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "GMAIL_HTTP_500" });
  expect((await box(s.mailboxId)).history_id).toBe(before);
  expect(await replyOf(gmailId)).toBeNull();
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "interested" });
  claude.requests.length = 0;
});

test("an out-of-date cursor reads the inbox's last 2 days again (each reply once) and starts from Gmail's cursor", async () => {
  const s = await sentLead();
  claude.answer = { label: "has a question" };
  const earlier = google.deliver({ from: s.email, subject: "Re: x", text: "What did you find?" });
  await poll(s.mailboxId);
  expect(await replyOf(earlier)).toMatchObject({ reply_label: "question" });
  claude.requests.length = 0;
  claude.answer = { label: "interested" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Yes, send it over." });
  google.expiredBefore = Number(google.historyId); // every cursor before Gmail's own one is out of date
  // fix round 1 (review Y10): the window starts a day before the mailbox was last read (at most 30 days back), and is read page by page
  const lastRead = new Date(Date.now() - 3 * DAY);
  ok(await admin.from("sender_mailboxes").update({ last_poll_at: lastRead.toISOString() }).eq("id", s.mailboxId).select("id"), "last read 3 days ago");
  google.listPageSize = 3;
  const reads = google.listReads.length;
  const before = (await admin.from("messages").select("id", { count: "exact", head: true }).eq("client_id", own).eq("direction", "in")).count!;
  const result = await poll(s.mailboxId);
  google.expiredBefore = 0;
  google.listPageSize = null;
  const q = google.listReads.at(-1)!;
  expect(q).toMatch(/^\(in:inbox OR in:spam\) after:\d+$/);
  expect(Number(/after:(\d+)/.exec(q)![1])).toBe(Math.floor((lastRead.getTime() - DAY) / 1000));
  expect(google.listReads.length - reads).toBeGreaterThan(1); // more than one page
  expect(result.read).toBeGreaterThanOrEqual(1);
  expect((await admin.from("messages").select("id", { count: "exact", head: true }).eq("client_id", own).eq("direction", "in")).count).toBe(before + 1); // only the new one
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "interested" });
  // the replies read again keep their labels and their answers: one model call for the new one's label, and (Task R6d-2) its drafted
  // answer's Fact check (two passes)
  expect(claude.requests).toHaveLength(3);
  expect((await box(s.mailboxId)).history_id).toBe(google.historyId);
  claude.requests.length = 0;
});

test("Google's warning about a limit is recorded once on the mailbox", async () => {
  const id = boxes[0]!.id;
  google.deliver({ from: "The Gmail Team <mail-noreply@google.com>", subject: "Sending limit reached", text: `${boxes[0]!.address} reached its Gmail sending limit.` });
  await poll(id);
  const first = (await box(id)).google_warning_at;
  expect(first).not.toBeNull();
  ok(await admin.from("sender_mailboxes").update({ history_id: String(Number(google.historyId) - 1) }).eq("id", id).select("id"), "read it again");
  await poll(id);
  expect((await box(id)).google_warning_at).toBe(first);
  ok(await admin.from("sender_mailboxes").update({ google_warning_at: null }).eq("id", id).select("id"), "clear it for the next tests");
});

test("the job reads each due mailbox of the account", async () => {
  const s = await sentLead();
  claude.answer = { label: "not interested" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Thanks, but we are all set." });
  ok(await admin.from("sender_mailboxes").update({ last_poll_at: new Date(Date.now() - 10 * 60_000).toISOString() }).eq("id", s.mailboxId).select("id"), "not read for 10 minutes");
  const report = await JOBS.poll!.run(admin, new Date(), Date.now() + 60_000);
  expect(report).toMatchObject({ read: 1, failed: 0 });
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "not_interested" });
  expect(blocked(s.email)).toBe("not_interested");
  expect(await JOBS.poll!.run(admin, new Date(), Date.now() + 60_000)).toMatchObject({ mailboxes: 0 }); // read just now
  claude.requests.length = 0;
});

test("a revoked token marks the mailbox unreadable; its reconnect keeps the cursor, so nothing that arrived meanwhile is missed", async () => {
  const s = await sentLead();
  const mailbox = boxes.find((b) => b.id === s.mailboxId)!;
  google.revoke(mailbox.refresh);
  claude.answer = { label: "interested" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Interested, call me." });
  await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "GOOGLE_AUTH_REVOKED" });
  const cursor = (await box(s.mailboxId)).history_id;
  expect((await box(s.mailboxId)).readable).toBe(false);
  expect(await poll(s.mailboxId)).toEqual({ read: 0, bounces: 0, stops: 0 }); // waits for its reconnect
  Object.assign(mailbox, await connectMailbox(mailbox.address, mailbox.id));
  expect((await box(s.mailboxId)).history_id).toBe(cursor);
  // fix round 1 (review Y11): due at once, and it sends nothing until the mail it missed is read
  expect(await box(s.mailboxId)).toMatchObject({ backlog_pending: true, last_poll_at: null });
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "interested" });
  expect(await box(s.mailboxId)).toMatchObject({ backlog_pending: false });
  claude.requests.length = 0;
});

// ---------------------------------------------------------------- fix round 1 (Ruling EN468)

test("Y1: a reply with a NUL or another control character is stored without it, and the cursor moves", async () => {
  const s = await sentLead();
  claude.answer = { label: "interested" };
  const gmailId = google.deliver({ from: s.email, subject: "Re:\u0007 x", text: "Yes\u0000 please,\u0001 call me." });
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(gmailId)).toMatchObject({ body: "Yes please, call me.", reply_label: "interested" });
  expect((await box(s.mailboxId)).history_id).toBe(google.historyId);
  claude.requests.length = 0;
});

test("Y1: a message that fails 3 polls in a row is passed over and recorded (no content); the next is read and the cursor moves", async () => {
  const s = await sentLead();
  claude.answer = { label: "interested" };
  const bad = google.deliver({ from: s.email, subject: "Re: x", text: "First." });
  const good = google.deliver({ from: s.email, subject: "Re: x", text: "Second: call me." });
  // fix round 2 (EN470 Z4): a failure that comes back on every read (Gmail refusing the request for it: a 4xx)
  for (let i = 0; i < 2; i++) {
    google.failReadNext.push({ ...GMAIL_400, on: "message" });
    await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "GMAIL_HTTP_400" });
  }
  expect(await replyOf(good)).toBeNull();
  google.failReadNext.push({ ...GMAIL_400, on: "message" });
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(bad)).toBeNull();
  expect(await replyOf(good)).toMatchObject({ reply_label: "interested" });
  expect(superuserQuery(`select failures, reason, skipped_at is not null as skipped from private.outreach_poll_failures where gmail_id = '${bad}'`))
    .toEqual([{ failures: 3, reason: "GMAIL_HTTP_400", skipped: true }]);
  expect(await box(s.mailboxId)).toMatchObject({ history_id: google.historyId, poll_failing_since: null });
  claude.requests.length = 0;
});

test("Y1: a rate limit or a refused access on a message is the mailbox's, never the message's: 3 of them pass nothing over", async () => {
  const s = await sentLead();
  claude.answer = { label: "interested" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Sounds good." });
  for (let i = 0; i < 3; i++) {
    google.failReadNext.push({ status: 429, body: { error: { code: 429, message: "Too many requests", errors: [{ reason: "rateLimitExceeded" }] } }, on: "message" });
    await expect(poll(s.mailboxId)).rejects.toMatchObject({ status: 429 });
  }
  // fix round 2: nor is Google refusing the mailbox's access (403)
  for (let i = 0; i < 3; i++) {
    google.failReadNext.push({ status: 403, body: { error: { code: 403, message: "Insufficient Permission", errors: [{ reason: "insufficientPermissions" }] } }, on: "message" });
    await expect(poll(s.mailboxId)).rejects.toMatchObject({ status: 403 });
  }
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "interested" });
  expect(superuserQuery(`select count(*)::int as n from private.outreach_poll_failures where gmail_id = '${gmailId}'`)).toEqual([{ n: 0 }]);
  claude.requests.length = 0;
});

test("Y1, Z6: a mailbox whose poll has failed for 30 minutes stays readable, held from sending; the next poll that works ends it", async () => {
  const mailbox = boxes[0]!;
  google.failReadNext.push({ ...GMAIL_500, on: "history" });
  await expect(poll(mailbox.id)).rejects.toMatchObject({ code: "GMAIL_HTTP_500" });
  expect((await box(mailbox.id)).poll_failing_since).not.toBeNull(); // a failed poll starts the clock
  ok(await admin.from("sender_mailboxes").update({ poll_failing_since: new Date(Date.now() - 31 * 60_000).toISOString() }).eq("id", mailbox.id).select("id"), "failing for 31 minutes");
  google.failReadNext.push({ ...GMAIL_500, on: "history" });
  await expect(poll(mailbox.id)).rejects.toMatchObject({ code: "GMAIL_HTTP_500" });
  // fix round 2 (EN470 Z6): no reconnect after a passing fault; the send gate holds it (OB015) while its poll_failing_since is 30 minutes old
  expect(await box(mailbox.id)).toMatchObject({ readable: true });
  expect(Date.parse((await box(mailbox.id)).poll_failing_since!)).toBeLessThan(Date.now() - 30 * 60_000);
  expect(await poll(mailbox.id)).toMatchObject({ bounces: 0 });
  expect(await box(mailbox.id)).toMatchObject({ readable: true, backlog_pending: false, poll_failing_since: null });
});

test("Y3: a policy rejection (5.7.x) is recorded on the send and counted, without blocking the address; a delivered notice is nothing", async () => {
  const s = await sentLead();
  google.deliver({ from: daemon, subject: "Delivery Status Notification (Failure)", payload: dsnFor(s, { status: "5.7.26" }), threadId: s.gmailId });
  const relayed = google.deliver({ from: daemon, subject: "Delivery Status Notification (Relay)", payload: dsnFor(s, { action: "relayed", status: "2.0.0" }), threadId: s.gmailId });
  expect(await poll(s.mailboxId)).toEqual({ read: 0, bounces: 1, stops: 0 });
  expect(ok(await admin.from("messages").select("status, bounce_code").eq("provider_id", s.gmailId).single(), "the send")).toEqual({ status: "sent", bounce_code: "GMAIL_REJECTED" });
  expect(blocked(s.email)).toBeNull();
  expect(superuserQuery(`select count(*)::int as n from private.email_suppressions where client_id = ${own} and email_sha256 = private.email_hash('${s.email}')`)).toEqual([{ n: 0 }]);
  expect(await replyOf(relayed)).toBeNull(); // review Y7: never a reply
  expect(claude.requests).toEqual([]);
});

test("Q4: a reply Gmail put in Spam is read too", async () => {
  const s = await sentLead();
  claude.answer = { label: "wants a time" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Can we talk Friday?", labelIds: ["SPAM"] });
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "wants_time" });
  claude.requests.length = 0;
});

test("review Y13: the thread a send went in is stored when it went, and a bounce in that thread (with no address) is matched to it", async () => {
  google.sendThreadId = `thread${RUN}`;
  const s = await sentLead();
  google.sendThreadId = null;
  expect(superuserQuery(`select l.thread_id from private.outreach_links l join public.messages m on m.id = l.message_id where m.provider_id = '${s.gmailId}'`))
    .toEqual([{ thread_id: `thread${RUN}` }]);
  google.deliver({ from: daemon, subject: "Delivery Status Notification (Failure)", payload: dsnFor(s, { recipient: false }), threadId: `thread${RUN}` });
  expect(await poll(s.mailboxId)).toEqual({ read: 0, bounces: 1, stops: 0 });
  expect(ok(await admin.from("messages").select("bounce_code").eq("provider_id", s.gmailId).single(), "the send").bounce_code).toBe("GMAIL_BOUNCED");
});

// ---------------------------------------------------------------- fix round 2 (Ruling EN470)

test("Z4: Gmail's 500 on a message, 3 polls in a row, passes nothing over: the cursor stays and the next poll reads it", async () => {
  const s = await sentLead();
  claude.answer = { label: "interested" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Yes, call me." });
  for (let i = 0; i < 3; i++) {
    google.failReadNext.push({ ...GMAIL_500, on: "message" });
    await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "GMAIL_HTTP_500" });
  }
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "interested" });
  expect(superuserQuery(`select count(*)::int as n from private.outreach_poll_failures where gmail_id = '${gmailId}'`)).toEqual([{ n: 0 }]);
  claude.requests.length = 0;
});

test("Z4: a passing database failure on a message (a serialization failure), 3 polls in a row, passes nothing over", async () => {
  const s = await sentLead();
  claude.answer = { label: "interested" };
  const gmailId = google.deliver({ from: s.email, subject: "Re: x", text: "Sounds good, call me." });
  const fn = `test_replies_refuse_${s.contactId}`;
  trackTestTrigger(fn, "messages");
  superuserExec(`create function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '40001'; end $f$`);
  superuserExec(`create trigger ${fn} before insert on public.messages for each row when (new.contact_id = ${s.contactId} and new.direction = 'in') execute function public.${fn}()`);
  for (let i = 0; i < 3; i++) await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "40001" });
  dropTestTriggers();
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 0 });
  expect(await replyOf(gmailId)).toMatchObject({ reply_label: "interested" });
  expect(superuserQuery(`select count(*)::int as n from private.outreach_poll_failures where gmail_id = '${gmailId}'`)).toEqual([{ n: 0 }]);
  claude.requests.length = 0;
});

test("Z5: an out-of-date cursor's re-read is saved page by page and resumes on the next run; the mailbox sends again once it is read", async () => {
  const s = await sentLead();
  claude.answer = { label: "interested" };
  const replies = [1, 2, 3, 4, 5].map((n) => google.deliver({ from: s.email, subject: "Re: x", text: `Reply ${n}: interested.` }));
  google.expiredBefore = Number(google.historyId); // every cursor before Gmail's own one is out of date
  const lastRead = new Date(Date.now() - 3 * DAY);
  ok(await admin.from("sender_mailboxes").update({ last_poll_at: lastRead.toISOString() }).eq("id", s.mailboxId).select("id"), "last read 3 days ago");
  google.listPageSize = 2;
  try {
    // Gmail's cursor is kept at once, before anything is read: a run that then fails (Gmail's 500 on the history from it) keeps it
    google.failReadNext.push({ ...GMAIL_500, on: "history", skip: 1 });
    await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "GMAIL_HTTP_500" });
    expect(await box(s.mailboxId)).toMatchObject({ history_id: google.historyId, backlog_pending: true, resync_page: null });
    // a run out of time: the re-read waits for the next run; sending waits for it (OB052)
    expect(await pollMailbox(db(), s.mailboxId, { deadline: Date.now() - 1 })).toEqual({ read: 0, bounces: 0, stops: 0 });
    const started = await box(s.mailboxId);
    expect(started).toMatchObject({ history_id: google.historyId, backlog_pending: true, resync_page: null });
    expect(Math.floor(Date.parse(started.resync_after!) / 1000)).toBe(Math.floor((lastRead.getTime() - DAY) / 1000));
    // a run that fails on page 2 (Gmail's 500 on its second message): page 1 is saved
    google.failReadNext.push({ ...GMAIL_500, on: "message", skip: 3 });
    await expect(poll(s.mailboxId)).rejects.toMatchObject({ code: "GMAIL_HTTP_500" });
    expect(await box(s.mailboxId)).toMatchObject({ backlog_pending: true, resync_page: "2" });
    expect(google.listTokens.slice(-2)).toEqual(["", "2"]);
    for (const id of replies.slice(3)) expect(await replyOf(id)).toMatchObject({ reply_label: "interested" }); // page 1: the newest two
    // the next run resumes at page 2, never the first, and reads the window to its end
    const tokens = google.listTokens.length;
    await poll(s.mailboxId);
    expect(google.listTokens[tokens]).toBe("2");
    for (const id of replies) expect(await replyOf(id)).toMatchObject({ reply_label: "interested" });
    expect(await box(s.mailboxId)).toMatchObject({ history_id: google.historyId, backlog_pending: false, resync_after: null, resync_page: null });
    // a saved page Gmail no longer takes (400): the window is read again from its first page
    ok(await admin.from("sender_mailboxes").update({ resync_after: lastRead.toISOString(), resync_page: "stale-token", backlog_pending: true }).eq("id", s.mailboxId).select("id"), "a stale page");
    const again = google.listTokens.length;
    await poll(s.mailboxId);
    expect(google.listTokens.slice(again, again + 2)).toEqual(["stale-token", ""]);
    expect(await box(s.mailboxId)).toMatchObject({ backlog_pending: false, resync_after: null, resync_page: null });
    // a re-read under way whose cursor goes out of date too: the same window again from its first page, so what came since is read
    ok(await admin.from("sender_mailboxes").update({ resync_after: lastRead.toISOString(), resync_page: "2", backlog_pending: true }).eq("id", s.mailboxId).select("id"), "a re-read under way");
    const late = google.deliver({ from: s.email, subject: "Re: x", text: "Reply 6: interested." });
    google.expiredBefore = Number(google.historyId);
    const restarted = google.listTokens.length;
    await poll(s.mailboxId);
    expect(google.listTokens[restarted]).toBe("");
    expect(Number(/after:(\d+)/.exec(google.listReads[restarted]!)![1])).toBe(Math.floor(lastRead.getTime() / 1000));
    expect(await replyOf(late)).toMatchObject({ reply_label: "interested" });
    expect(await box(s.mailboxId)).toMatchObject({ history_id: google.historyId, backlog_pending: false, resync_after: null });
  } finally {
    google.expiredBefore = 0;
    google.listPageSize = null;
    // the window held the earlier tests' mail too: Google's warning read again is cleared for the tests after this one
    ok(await admin.from("sender_mailboxes").update({ google_warning_at: null }).eq("id", s.mailboxId).select("id"), "clear the warning");
  }
  claude.requests.length = 0;
});

test("a spam reply pauses the mailbox and blocks the address for every account, with no model call", async () => {
  const s = await sentLead();
  google.deliver({ from: s.email, subject: "Re: x", text: "This is spam." });
  expect(await poll(s.mailboxId)).toEqual({ read: 1, bounces: 0, stops: 1 });
  expect(claude.requests).toEqual([]);
  expect(await box(s.mailboxId)).toMatchObject({ paused_kind: "spam_reply", paused_reason: "A reply called our email spam." });
  expect(blocked(s.email)).toBe("complaint");
  expect(blocked(s.email, 0)).toBe("complaint"); // any other account: the platform's block
});
