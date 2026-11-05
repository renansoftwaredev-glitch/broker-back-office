// Task R6d-2 (lead engine spec rev 8 R6d "The yes flow" and "Booking", Screen decisions 7 and 8; Rulings EN418, EN425; EN428 C28, C31; carries
// C227, C236; R6d-1 concern 5 and not built 3) against the local Supabase, the Google mock with Gmail's inbox and the Claude mock: the engine
// sends a prospecting run's first email from an outreach mailbox and the poll reads the reply. A positive reply makes the deal at "Replied /
// Interested" (the run owner's), starts the full audit with its person tasks the run owner's and optional, and drafts the answer (the three
// strongest findings, the thank-you, the close; checked as an answer, both checks) in Needs you. A person's Send sends it from the reply's
// mailbox in its Gmail thread, with the one-time booking link (its hash only stored) and the footer; one answer per reply. A person's free
// sentence with a number not on the sheet is refused and blocks the send; a plain thank-you passes. An out-of-office reply keeps its return
// day; a "not now" with no date waits the default and gives the run's owner a task. The composer never emails a prospect who booked no call.
// The send window is stood in for (open), as outreach-replies.test.ts does.
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

vi.mock("@/lib/automation/kick", () => ({ kickEngine: () => {} })); // the tests tick the engine themselves
// fix round (EN479): the Replies actions run with a member's own session (the client the test gives), outside a request
const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", async (original) => ({ ...(await original<typeof import("next/cache")>()), refresh: () => {} }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { cancelLaterSend, draftReplyAnswer, relabelReply, sendAnswer as sendAnswerAction } from "@/lib/actions/replies";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { DbError } from "@/lib/automation/errors";
import { oneOffAction, readRecipient } from "@/lib/automation/one-off";
import { reviseOutreachDraft } from "@/lib/automation/outreach-draft";
import { bookingView } from "@/lib/booking/server";
import { loadAuditForProposal } from "@/lib/business-audit/for-proposal";
import { CATALOG } from "@/lib/proposals/catalog";
import { exchangeGoogleCode, googleRedirectUri } from "@/lib/connectors/google/oauth";
import { BOOKING_LINE, draftAnswer, sendAnswer, waitsUntil } from "@/lib/outreach/answers";
import { answersJob } from "@/lib/outreach/jobs/answers";
import { LATER_WAIT_MS, laterJob } from "@/lib/outreach/jobs/later";
import { mailboxAuthUrl } from "@/lib/outreach/mailboxes";
import { releaseLeads } from "@/lib/outreach/release";
import { pollMailbox } from "@/lib/outreach/replies/poll";
import { scopedDb } from "@/lib/sync/scoped-db";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";
import { type GmailMock, startGmailMock } from "./mocks/gmail";

const admin = localAdmin();
const APP = "https://app.example.test";
const OUTREACH = { id: "integration-outreach-answers.apps.example.test", secret: "integration-outreach-answers-secret" };
const DOMAIN = "trifectaanswers.example";
const DAY = 86_400_000;
const RUN = randomUUID().slice(0, 8);
const MEETING = "https://meet.example.test/trifecta-discovery";
let fx: Fixture;
let other: Fixture;
let owner: Member;
let google: GmailMock;
let claude: AnthropicMock;
let ownerBefore: number | null;
let own: number;
let runId: number;
let workflowId: number;
let calendarId: number;
let domainId: number;
let mailboxId: number;
let made = 0;

const db = () => scopedDb(admin, own);
const prospecting = (): WorkflowDefinition => JSON.parse(readFileSync(join(process.cwd(), "packs/overlays/ai-agency.json"), "utf8")).workflows.prospecting_3.definition;
const WINDOW = readFileSync(join(process.cwd(), "supabase/migrations/20261027064349_outreach_gate.sql"), "utf8")
  .match(/create function private\.outreach_window_opens[\s\S]*?\r?\n\$\$;\r?\n/)![0]
  .replace("create function", "create or replace function");
type Body = { model: string; system: unknown; messages: { content: string }[] };
const inputOf = (body: Body) => JSON.parse(body.messages[0]!.content.replace(/^<input>\n/, "").replace(/\n<\/input>$/, "")) as { items?: { item: number }[] };
const reply = (body: Body, json: unknown) => ({
  status: 200,
  body: { id: "msg_fact", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(json) }], stop_reason: "end_turn", stop_sequence: null,
    usage: { input_tokens: 1_500, output_tokens: 120 } },
});
// the Fact check's two passes say "supported"; the labeller answers `label`
function model(label: string) {
  claude.answer = { label };
  claude.reply = (raw) => {
    const body = raw as unknown as Body;
    if (!JSON.stringify(body.system ?? "").includes("Trifecta may say only what its facts support")) return null;
    const input = inputOf(body);
    return input.items ? reply(body, { verdicts: input.items.map((i) => ({ item: i.item, verdict: "supported", reason: "Its fact says this." })) })
      : reply(body, { verdict: "supported", reason: "Every claim is in the facts." });
  };
}

type Sent = { leadId: number; contactId: number; companyId: number; email: string; gmailId: string; n: number };
// A lead of the run with its approved first email, released, started and sent by the engine from the outreach mailbox; its company has two
// open findings (no online booking, severity 3; no chat or text, severity 2)
async function sentLead(): Promise<Sent> {
  const n = ++made;
  const domain = `harbor-air-${RUN}-${n}.example`;
  const email = `maria@${domain}`;
  const companyId = ok(await admin.from("companies").insert({ client_id: own, name: `Harbor Air ${n}`, domain }).select("id").single(), "make the company").id;
  const contactId = ok(await admin.from("contacts").insert({ client_id: own, first_name: "Maria", email, phone: "+18135550100", company_id: companyId, timezone: "America/New_York" })
    .select("id").single(), "make the contact").id;
  const leadId = ok(await admin.from("outbound_leads").insert({ client_id: own, run_id: runId, company_id: companyId, contact_id: contactId, state: "approved", email, address_source: "site" })
    .select("id").single(), "make the lead").id;
  const audit = ok(await admin.from("business_audits").insert({ client_id: own, company_id: companyId, url: `https://${domain}/`, mode: "light", status: "auto_done" }).select("id").single(), "its light audit").id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({
    client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: [`https://${domain}/`], captured_at: new Date().toISOString(),
  }).select("id").single(), "its evidence").id;
  ok(await admin.from("business_audit_findings").insert([
    { client_id: own, audit_id: audit, company_id: companyId, check_key: "booking", key: "no_online_booking", kind: "lack", severity: 3,
      sentence: "We did not find a way to book online on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - DAY).toISOString() },
    { client_id: own, audit_id: audit, company_id: companyId, check_key: "tools", key: "no_chat_or_text", kind: "lack", severity: 2,
      sentence: "We did not find a chat or text option on the pages we read.", evidence_ids: [evidence], measured_at: new Date(Date.now() - DAY).toISOString() },
  ]).select("id"), "its findings");
  const subject = `About the Harbor Air ${n} website`;
  const body = `Hi Maria,\n\nI'm Dana at Trifecta. Your site has no way to book online.\n\nIf it would help, just reply to this email. (${n})`;
  ok(await admin.from("outreach_checks").insert({
    client_id: own, lead_id: leadId, kind: "draft", step: 1, revision: 1, content_sha256: createHash("sha256").update(`${subject}\n\n${body}`, "utf8").digest("hex"),
    structure: { subject: { phrase: "subject_site", slots: [{ name: "business_name", value: `Harbor Air ${n}` }] }, sentences: [{ phrase: "intro", slots: [{ name: "sender_first_name", value: "Dana" }, { name: "company_name", value: "Trifecta" }] }] },
    company_name: "Trifecta", sender_id: owner.id, rules_result: "passed", fact_result: "supported", approved_by: owner.id, approved_at: new Date().toISOString(), subject, body,
  }).select("id"), "its approved first email");
  expect(await releaseLeads(admin, new Date())).toBe(1);
  const mail = fakeEmail();
  const sendOf = async () => (await admin.from("messages").select("provider_id, status").eq("contact_id", contactId).eq("purpose", "outreach").maybeSingle()).data;
  for (let i = 0; i < 6 && !(await sendOf()); i++) {
    for (let j = 0; j < 5 && (await admin.rpc("engine_match_events", { p_limit: 50 })).data; j++);
    await tick({ providers: { email: mail.sender } });
  }
  const send = await sendOf();
  if (!send) throw new Error(`not sent: ${JSON.stringify(superuserQuery(`select status, error_code, node_id from public.enrollments where contact_id = ${contactId}`))}`);
  expect(send.status).toBe("sent");
  return { leadId, contactId, companyId, email, gmailId: send.provider_id!, n };
}
// the prospect's reply in the send's thread, read by the poll; its message id
async function replied(s: Sent, label: string, text: string): Promise<number> {
  model(label);
  const gmailId = google.deliver({ from: `Maria Lopez <${s.email}>`, subject: `Re: About the Harbor Air ${s.n} website`, text, threadId: s.gmailId });
  expect(await pollMailbox(db(), mailboxId)).toMatchObject({ read: 1 });
  return ok(await admin.from("messages").select("id").eq("provider", "gmail").eq("provider_id", gmailId).single(), "the reply").id;
}
const answerOf = async (replyId: number) =>
  ok(await admin.from("outreach_checks").select("id, revision, subject, body, structure, rules_result, rules_problems, fact_result, passed, sender_id")
    .eq("kind", "answer").eq("reply_message_id", replyId).is("superseded_by", null).single(), "the answer");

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
  own = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `Trifecta ${randomUUID().slice(0, 6)}`, pack_key: "ai-agency", pack_version: 1, timezone: "America/New_York" })
    .select("id").single(), "make the account").id;
  await fx.ownAccount(own);
  ownerBefore = (superuserQuery("select own_agency_id from private.platform_settings") as { own_agency_id: number | null }[])[0]!.own_agency_id;
  expect((await admin.rpc("platform_owner_set", { p_agency_id: fx.agencyId })).error).toBeNull();
  owner = await fx.owner();
  ok(await admin.from("messaging_settings").insert({ client_id: own, email_provider: "gmail", postal_address: "PO Box 2210, Tampa, FL 33601", outreach_email_mode: "automatic" }).select("client_id"), "the sending settings");
  ok(await admin.from("client_billing").upsert({ client_id: own, ai_addon: "growth" }, { onConflict: "client_id" }).select("client_id"), "the account's AI");
  // Sales, with the stages the yes flow and the booking move a deal to
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: own, key: "sales", name: "Sales", position: 0 }).select("id").single(), "Sales").id;
  ok(await admin.from("pipeline_stages").insert([
    { client_id: own, pipeline_id: pipeline, key: "contacted", name: "Contacted", kind: "open", position: 1 },
    { client_id: own, pipeline_id: pipeline, key: "replied", name: "Replied / Interested", kind: "open", position: 2 },
    { client_id: own, pipeline_id: pipeline, key: "discovery_held", name: "Discovery held", kind: "open", position: 4 },
  ]).select("id"), "its stages");
  // the run's calendar: a video discovery call whose location holds the fixed meeting link (EN425), its page on
  const schedule = ok(await admin.from("availability_schedules").insert({ client_id: own, owner_user_id: owner.id, name: "Dana", timezone: "America/New_York" }).select("id").single(), "a schedule").id;
  calendarId = ok(await admin.from("calendars").insert({
    client_id: own, name: "Discovery call", slug: `discovery-${RUN}`, type: "personal", owner_user_id: owner.id, duration_min: 30, location_kind: "video", location_text: MEETING,
  }).select("id").single(), "the calendar").id;
  ok(await admin.from("calendar_members").insert({ client_id: own, calendar_id: calendarId, user_id: owner.id, schedule_id: schedule }).select("calendar_id"), "its person");
  domainId = ok(await admin.from("sender_domains").insert({ client_id: own, domain: DOMAIN, records: { mx: true, spf: true, dkim: true, dmarc: "none" } }).select("id").single(), "the outreach domain").id;
  // the mailbox, connected as the callback connects one
  mailboxId = ok(await admin.from("sender_mailboxes").insert({ client_id: own, domain_id: domainId, person_id: owner.id, first_name: "Dana", last_name: "Reyes" }).select("id").single(), "the mailbox").id;
  google.accountEmail = `dana@${DOMAIN}`;
  const page = await fetch(mailboxAuthUrl("state-of-this-test"), { redirect: "manual" });
  const exchanged = await exchangeGoogleCode(new URL(page.headers.get("location")!).searchParams.get("code")!, googleRedirectUri(), "outreach");
  expect((await db().rpc("sender_mailbox_connected", { p_mailbox_id: mailboxId, p_address: `dana@${DOMAIN}`, p_history_id: google.historyId, p_user: owner.id, p_secret: exchanged.refreshToken })).error).toBeNull();
  ok(await admin.from("sender_mailboxes").update({ cap_today: 25 }).eq("id", mailboxId).select("id"), "today's cap");
  workflowId = (await publishWorkflow(fx, { id: own }, prospecting())).workflowId;
  runId = ok(await admin.from("outbound_runs").insert({
    client_id: own, kind: "prospecting", name: "Tampa HVAC", trades: ["hvac"], status: "running", email_mode: "automatic", created_by: owner.id, workflow_id: workflowId,
    calendar_id: calendarId, coverage_plan: { areas: [{ key: "tampa-bay", name: "Tampa Bay", state: "FL" }], current: 0 },
  }).select("id").single(), "the running run").id;
}, 120_000);

afterAll(async () => {
  superuserExec(WINDOW);
  if (ownerBefore !== undefined) expect((await admin.rpc("platform_owner_set", { p_agency_id: ownerBefore as number })).error).toBeNull();
  await fx?.cleanup();
  await other?.cleanup();
  await google?.close();
  await claude?.close();
  vi.unstubAllEnvs();
}, 60_000);

let yes: { s: Sent; replyId: number };

test("a positive reply: the deal at Replied / Interested, the full audit with its person tasks the run owner's and optional, the drafted answer", async () => {
  const s = await sentLead();
  const replyId = await replied(s, "interested", "Yes, send it over. What did you find?");
  yes = { s, replyId };
  // the deal, on the lead, the run owner's, at Replied / Interested
  const lead = ok(await admin.from("outbound_leads").select("opportunity_id").eq("id", s.leadId).single(), "the lead");
  const deal = ok(await admin.from("opportunities").select("owner_user_id, contact_id, company_id, name, pipeline_stages(key)").eq("id", lead.opportunity_id!).single(), "the deal");
  expect(deal).toMatchObject({ owner_user_id: owner.id, contact_id: s.contactId, company_id: s.companyId, name: `Harbor Air ${s.n}`, pipeline_stages: { key: "replied" } });
  // the full audit (EN428 C28): its person tasks are the run owner's, and optional
  const audit = ok(await admin.from("business_audits").select("id, mode, tasks_optional, requested_by, opportunity_id").eq("company_id", s.companyId).eq("mode", "full").single(), "the full audit");
  // Task R6f-2 (carry C246): on the deal the reply made, with its person tasks
  expect(audit).toMatchObject({ tasks_optional: true, requested_by: owner.id, opportunity_id: lead.opportunity_id });
  const tasks = ok(await admin.from("tasks").select("title, assignee_user_id, opportunity_id").eq("client_id", own).like("title", `%(Harbor Air ${s.n})`), "its tasks");
  expect(tasks.length).toBeGreaterThan(0);
  expect(tasks.every((t) => t.title.startsWith("Audit (optional): ") && t.assignee_user_id === owner.id && t.opportunity_id === lead.opportunity_id)).toBe(true);
  // the drafted answer: the thread's subject as Re:, the greeting, the thank-you, the strongest findings as their own sentences, the close
  const answer = await answerOf(replyId);
  expect(answer).toMatchObject({ revision: 1, subject: `Re: About the Harbor Air ${s.n} website`, rules_result: "passed", fact_result: "supported", passed: true, sender_id: owner.id });
  expect(answer.body).toMatch(/^Hi Maria,\n\nThanks for getting back to me\./);
  expect(answer.body).toContain("We did not find a way to book online on the pages we read.");
  expect(answer.body!.indexOf("book online")).toBeLessThan(answer.body!.indexOf("chat or text")); // the stronger finding first
  expect(answer.body).toMatch(/If it would help, just reply to this email\.$/);
  // read again, the poll makes no second deal, audit or answer
  google.deliver({ from: `Maria Lopez <${s.email}>`, subject: "Re: x", text: "One more thing: we open at 7.", threadId: s.gmailId });
  model("has a question");
  await pollMailbox(db(), mailboxId);
  expect(ok(await admin.from("business_audits").select("id").eq("company_id", s.companyId).eq("mode", "full"), "the audits")).toHaveLength(1);
  expect(ok(await admin.from("opportunities").select("id").eq("contact_id", s.contactId), "the deals")).toHaveLength(1);
}, 120_000);

test("a person's Send: the answer goes from the reply's mailbox in its Gmail thread, with the one-time link and the footer; one answer per reply", async () => {
  const { s, replyId } = yes;
  const answer = await answerOf(replyId);
  const sent = google.sent.length;
  const outcome = await sendAnswer(owner.client, db(), { clientId: own, checkId: answer.id, userId: owner.id, requestId: randomUUID() });
  expect(outcome).toMatchObject({ status: "sent" });
  expect(google.sent).toHaveLength(sent + 1);
  const mail = google.sent.at(-1)!;
  expect(mail).toMatchObject({ to: s.email, subject: `Re: About the Harbor Air ${s.n} website`, threadId: s.gmailId });
  const header = (name: string) => mail.headers.find(([key]) => key.toLowerCase() === name)?.[1];
  const reply = ok(await admin.from("messages").select("provider_id").eq("id", replyId).single(), "the reply");
  expect(header("in-reply-to")).toBe(`<${reply.provider_id}@mail.example.test>`);
  expect(header("references")).toBe(`<${reply.provider_id}@mail.example.test>`);
  const paragraphs = mail.body.replace(/\r\n/g, "\n").split("\n\n");
  const link = new RegExp(`^${BOOKING_LINE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("\\{link\\}", `${APP}/b/t/([A-Za-z0-9_-]{43})`)}$`).exec(paragraphs.at(-2)!);
  expect(link).not.toBeNull();
  expect(paragraphs.at(-1)).toMatch(/^Dana Reyes, Trifecta, PO Box 2210, Tampa, FL 33601\. This is a sales email from Trifecta\./);
  expect(paragraphs.slice(0, -2).join("\n\n")).toBe(answer.body);
  // the link books the run's calendar once, for this prospect; only its hash is kept, and the stored copy masks it
  const token = link![1]!;
  expect(superuserQuery(`select calendar_id, contact_id from private.booking_once where token_hash = sha256(convert_to('${token}', 'UTF8'))`)).toEqual([{ calendar_id: calendarId, contact_id: s.contactId }]);
  const stored = ok(await admin.from("messages").select("status, purpose, mailbox_id, sent_by, check_id, body").eq("contact_id", s.contactId).eq("check_id", answer.id).single(), "the answer sent");
  expect(stored).toMatchObject({ status: "sent", purpose: "outreach", mailbox_id: mailboxId, sent_by: owner.id });
  expect(stored.body).toContain("[booking link]");
  expect(stored.body).not.toContain(token);
  expect(ok(await admin.from("outreach_checks").select("approved_by, sent_by").eq("id", answer.id).single(), "who sent it")).toEqual({ approved_by: owner.id, sent_by: owner.id });
  // one answer per reply
  await expect(sendAnswer(owner.client, db(), { clientId: own, checkId: answer.id, userId: owner.id, requestId: randomUUID() })).rejects.toMatchObject({ code: "55000" });
}, 60_000);

test("a person's free sentence with a number not on the sheet is refused and blocks the send; a plain thank-you passes (EN418, EN428 C31)", async () => {
  const s = await sentLead();
  const replyId = await replied(s, "has a question", "What did you see on our site?");
  const answer = await answerOf(replyId);
  type S = { subject: unknown; sentences: unknown[] };
  const structure = answer.structure as S;
  const withFree = (text: string): S => ({ ...structure, sentences: [...structure.sentences.slice(0, -1), { text, facts: [] }, structure.sentences.at(-1)] });
  const refused = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: answer.id, structure: withFree("We cut missed calls 40%."), editedBy: owner.id });
  expect(refused.rules.map((p) => p.code)).toEqual(expect.arrayContaining(["COMPANY_CLAIM", "UNLISTED"]));
  const blocked = await answerOf(replyId);
  expect(blocked).toMatchObject({ id: refused.checkId, revision: 2, rules_result: "refused", passed: false });
  const failure = await sendAnswer(owner.client, db(), { clientId: own, checkId: refused.checkId, userId: owner.id, requestId: randomUUID() }).catch((e: unknown) => e);
  expect(failure).toBeInstanceOf(DbError);
  expect(failure).toMatchObject({ code: "OB024" });
  const thanks = await reviseOutreachDraft(owner.client, db(), { clientId: own, checkId: refused.checkId, structure: withFree("Thanks for getting back to me."), editedBy: owner.id });
  expect(thanks.rules).toEqual([]);
  expect(await answerOf(replyId)).toMatchObject({ id: thanks.checkId, revision: 3, rules_result: "passed", fact_result: "supported", passed: true });
}, 120_000);

test("an out-of-office reply keeps its return day; a not-now reply with no date waits the default and gives the run's owner a task", async () => {
  const back = new Date(Date.now() + 10 * DAY);
  const words = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" }).format(back);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(back);
  const away = await sentLead();
  const awayId = await replied(away, "out of office", `I am out of the office until ${words} with no email.`);
  expect(ok(await admin.from("messages").select("waits_until").eq("id", awayId).single(), "the reply").waits_until).toBe(day);
  expect(ok(await admin.from("tasks").select("id").eq("engine_key", `outreach_wait:${awayId}`), "no task")).toEqual([]);
  const later = await sentLead();
  const laterId = await replied(later, "not now", "Not right now, maybe later.");
  const stored = ok(await admin.from("messages").select("waits_until, body, created_at").eq("id", laterId).single(), "the reply");
  const wait = waitsUntil("not_now", stored.body!, new Date(stored.created_at), "America/New_York");
  expect(wait.read).toBe(false);
  expect(stored.waits_until).toBe(wait.day);
  const task = ok(await admin.from("tasks").select("title, assignee_user_id, due_at").eq("engine_key", `outreach_wait:${laterId}`).single(), "the task");
  expect(task).toMatchObject({ title: `Write to Harbor Air ${later.n} again from Replies: they asked us to wait until now`, assignee_user_id: owner.id });
  expect(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(task.due_at!))).toBe(`${wait.day}, 09:00`);
}, 120_000);

test("the composer never emails a prospect who booked no call from the account's own email (R6d-1 concern 5); once they book, the guard lets go", async () => {
  const { s } = yes;
  const to = (await readRecipient(owner.client, s.contactId))!;
  const message = () => ({ channel: "email" as const, subject: "Following up", body: "Hello", requestId: randomUUID(), userId: owner.id });
  expect(await oneOffAction(db(), to, message())).toEqual({ ok: false, error: CODE_MESSAGES.OB053 });
  ok(await admin.from("appointments").insert({
    client_id: own, contact_id: s.contactId, calendar_id: calendarId, title: "Discovery call", starts_at: new Date(Date.now() + 2 * DAY).toISOString(),
    ends_at: new Date(Date.now() + 2 * DAY + 1_800_000).toISOString(), assigned_user_id: owner.id,
  }).select("id"), "their booking");
  expect(await oneOffAction(db(), to, message())).not.toEqual({ ok: false, error: CODE_MESSAGES.OB053 });
}, 60_000);

// fix round (EN481): the reply-started full audit runs once per lead per 30 days [A]: a later positive reply within them starts none, even
// once the first audit is no longer running; after them it starts one
test("a reply-started full audit runs once per lead per 30 days", async () => {
  const s = await sentLead();
  await replied(s, "interested", "Yes, send it over.");
  const audits = async () => ok(await admin.from("business_audits").select("id, started_at").eq("company_id", s.companyId).eq("mode", "full").order("id"), "the full audits");
  const [first] = await audits();
  expect(first).toBeDefined();
  ok(await admin.from("business_audits").update({ status: "review" }).eq("id", first!.id).select("id"), "the first audit no longer running");
  await replied(s, "has a question", "And what would it cost?");
  expect(await audits()).toHaveLength(1);
  ok(await admin.from("business_audits").update({ started_at: new Date(Date.now() - 31 * DAY).toISOString() }).eq("id", first!.id).select("id"), "31 days ago");
  await replied(s, "wants a time", "Can we talk Thursday?");
  expect(await audits()).toHaveLength(2);
}, 120_000);

// fix round (EN479 I3, M2): Replies drafts the answer to a not-now reply once its day has come, with no deal and no audit, and it goes
// through the gate; "Draft the answer" refuses a reply the member's own session cannot read, a not-now reply before its day, and a reply
// that asks for no answer
test("a not-now reply: from its day, its answer is drafted and sent with no deal and no audit; the draft action's refusals", async () => {
  const s = await sentLead();
  const replyId = await replied(s, "not now", "Not right now, maybe later.");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const answers = async () => ok(await admin.from("outreach_checks").select("id").eq("kind", "answer").eq("reply_message_id", replyId), "the answers");
  // before its day: refused in words, nothing drafted
  session.client = owner.client;
  expect(await draftReplyAnswer({ client_id: own, message_id: replyId })).toEqual({
    ok: false, error: "An answer is drafted for a reply labelled interested, wants a time or has a question, or for a not-now reply once the day it gave has come.",
  });
  expect(await answers()).toEqual([]);
  ok(await admin.from("messages").update({ waits_until: today }).eq("id", replyId).select("id"), "its day has come");
  // a member of another agency: their own session cannot read the reply, so nothing is drafted for them (M2)
  other = await Fixture.create(admin);
  session.client = (await other.owner()).client;
  expect(await draftReplyAnswer({ client_id: own, message_id: replyId })).toEqual({ ok: false, error: "This is not one of this account's prospecting replies." });
  expect(await answers()).toEqual([]);
  // the owner, from its day: the answer only
  session.client = owner.client;
  expect(await draftReplyAnswer({ client_id: own, message_id: replyId })).toEqual({ ok: true, data: true });
  expect(await answers()).toHaveLength(1);
  expect(ok(await admin.from("outbound_leads").select("opportunity_id").eq("id", s.leadId).single(), "the lead").opportunity_id).toBeNull();
  expect(ok(await admin.from("business_audits").select("id").eq("company_id", s.companyId).eq("mode", "full"), "no full audit")).toEqual([]);
  const answer = await answerOf(replyId);
  expect(answer).toMatchObject({ passed: true });
  expect(await sendAnswer(owner.client, db(), { clientId: own, checkId: answer.id, userId: owner.id, requestId: randomUUID() })).toMatchObject({ status: "sent" });
  // a reply that asks for no answer (M2's POSITIVE check): refused, nothing drafted
  const t = await sentLead();
  const no = await replied(t, "not interested", "Thanks, not for us.");
  expect(await draftReplyAnswer({ client_id: own, message_id: no })).toMatchObject({ ok: false });
  expect(ok(await admin.from("outreach_checks").select("id").eq("kind", "answer").eq("reply_message_id", no), "no answer")).toEqual([]);
}, 120_000);

// fix round 2 (EN482 R1): weeks after the site was read (its findings 31 days old, so none is current): a positive reply's answer and a
// not-now reply's answer each go end to end, their footer naming the day we read the site; the not-now answer opens and closes for the time
// they asked for
test("31 days after the site was read: a positive answer and a not-now answer each go, the footer naming that day", async () => {
  const read = new Date(Date.now() - 31 * DAY);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric" }).format(read);
  const age = async (x: Sent) =>
    ok(await admin.from("business_audit_findings").update({ measured_at: read.toISOString() }).eq("company_id", x.companyId).select("id"), "the findings, 31 days old");
  const sendIt = async (replyId: number) => {
    const answer = await answerOf(replyId);
    expect(answer).toMatchObject({ rules_result: "passed", passed: true });
    expect(await sendAnswer(owner.client, db(), { clientId: own, checkId: answer.id, userId: owner.id, requestId: randomUUID() })).toMatchObject({ status: "sent" });
    const mail = google.sent.at(-1)!;
    expect(mail.body.replace(/\r\n/g, "\n")).toContain(`Why you got it: we looked at `);
    expect(mail.body.replace(/\r\n/g, "\n")).toContain(` on ${day}. Not interested?`);
    return answer;
  };
  const yes = await sentLead();
  await age(yes);
  const positive = await sendIt(await replied(yes, "interested", "Yes, send it over."));
  expect(positive.body).toMatch(/^Hi Maria,\n\nThanks for getting back to me\./);
  expect(positive.body).not.toContain("book online"); // a finding 31 days old is off the sheet, so it is not quoted (OB033)
  const later = await sentLead();
  await age(later);
  const replyId = await replied(later, "not now", "Not right now, maybe later.");
  ok(await admin.from("messages").update({ waits_until: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()) }).eq("id", replyId).select("id"), "its day has come");
  session.client = owner.client;
  expect(await draftReplyAnswer({ client_id: own, message_id: replyId })).toEqual({ ok: true, data: true });
  const notNow = await sendIt(replyId);
  // no finding is current, so none is quoted between the two lines; the close is a sentence of its own, read with the opener
  expect(notNow.body).toBe("Hi Maria,\n\nYou asked to hear back around now. If now is a better time to talk, just reply to this email.");
}, 120_000);

// fix round 2 (EN482 M-c): an audit that failed does not count toward the 30 days, so the next positive reply starts another
test("a failed reply-started audit does not hold back the next one", async () => {
  const s = await sentLead();
  await replied(s, "interested", "Yes, send it over.");
  const audits = async () => ok(await admin.from("business_audits").select("id").eq("company_id", s.companyId).eq("mode", "full"), "the full audits");
  const [first] = await audits();
  ok(await admin.from("business_audits").update({ status: "failed" }).eq("id", first!.id).select("id"), "the first audit failed");
  await replied(s, "has a question", "And what would it cost?");
  expect(await audits()).toHaveLength(2);
}, 120_000);

// Task R6f-2 (carry C246): the full audit a positive reply starts is on its deal, so once reviewed "Use audit findings" finds it from the
// deal itself, even when the deal names no company
test("a reply-started audit, reviewed, is found for the deal's proposal from the deal", async () => {
  const s = await sentLead();
  await replied(s, "interested", "Yes, send it over.");
  const deal = ok(await admin.from("outbound_leads").select("opportunity_id").eq("id", s.leadId).single(), "the lead").opportunity_id!;
  const audit = ok(await admin.from("business_audits").select("id, opportunity_id").eq("company_id", s.companyId).eq("mode", "full").single(), "the full audit");
  expect(audit.opportunity_id).toBe(deal);
  ok(await admin.from("business_audits").update({ status: "done", reviewed_at: new Date().toISOString(), report: { v: 1, checked_on: "2026-10-29", lacks: [], sources: [] } })
    .eq("id", audit.id).select("id"), "the audit reviewed");
  ok(await admin.from("opportunities").update({ company_id: null }).eq("id", deal).select("id"), "the deal names no company");
  expect(await loadAuditForProposal(owner.client as never, own, deal, CATALOG)).toMatchObject({ id: audit.id });
}, 120_000);

// fix round 2 (EN482, Q8): what a failed send of an answer is: one that may have gone (Gmail's 5xx) is unknown and never sent again; one
// Gmail refused (a 4xx) failed, so nothing went
test("an answer Gmail may have taken is unknown; one it refused failed", async () => {
  const sendTo = async (failure: { status: number; body: unknown }) => {
    const s = await sentLead();
    const answer = await answerOf(await replied(s, "interested", "Yes, send it over."));
    google.failNext.push(failure);
    const outcome = await sendAnswer(owner.client, db(), { clientId: own, checkId: answer.id, userId: owner.id, requestId: randomUUID() });
    const stored = ok(await admin.from("messages").select("status").eq("check_id", answer.id).single(), "the answer's message");
    return { outcome, status: stored.status };
  };
  expect(await sendTo({ status: 500, body: { error: { code: 500, message: "Backend Error", errors: [{ reason: "backendError" }] } } }))
    .toEqual({ outcome: { status: "unknown", reason: "GMAIL_HTTP_500" }, status: "unknown" });
  expect(await sendTo({ status: 400, body: { error: { code: 400, message: "Invalid To header", errors: [{ reason: "invalidArgument" }] } } }))
    .toMatchObject({ outcome: { status: "failed" }, status: "failed" });
}, 120_000);

// fix round 2 (EN482, Q8): the booking page says "Video call: <link>, or call us at" only for a video calendar a prospecting run books
test("bookingView marks only a video calendar a prospecting run books", async () => {
  const slug = ok(await admin.from("clients").select("booking_slug").eq("id", own).single(), "the account's link").booking_slug;
  const calendar = async (name: string, kind: string) => {
    const id = ok(await admin.from("calendars").insert({
      client_id: own, name, slug: `${name}-${RUN}`, type: "personal", owner_user_id: owner.id, duration_min: 30, location_kind: kind, location_text: kind === "video" ? MEETING : "12 Main St",
    }).select("id").single(), "a calendar").id;
    const schedule = ok(await admin.from("availability_schedules").select("id").eq("client_id", own).limit(1).single(), "the schedule").id;
    ok(await admin.from("calendar_members").insert({ client_id: own, calendar_id: id, user_id: owner.id, schedule_id: schedule }).select("calendar_id"), "its person");
    return id;
  };
  const inPerson = await calendar("visit", "in_person");
  await calendar("loose", "video"); // no run books it
  ok(await admin.from("outbound_runs").insert({ client_id: own, kind: "prospecting", name: "In person", status: "paused", email_mode: "by_hand", created_by: owner.id, calendar_id: inPerson })
    .select("id"), "a run that books the in-person calendar");
  expect((await bookingView(slug, `discovery-${RUN}`))?.outreach).toBe(true);
  expect((await bookingView(slug, `visit-${RUN}`))?.outreach).toBe(false);
  expect((await bookingView(slug, `loose-${RUN}`))?.outreach).toBe(false);
}, 60_000);

// EN484 C-3: a positive reply's answer was drafted, then the reply was relabelled not now; on its day "Draft the answer" replaces that
// unsent answer with a fresh not-now draft (the send path is unchanged)
test("on a not-now reply's day, an unsent answer drafted for its positive label is replaced by a not-now draft", async () => {
  const s = await sentLead();
  const replyId = await replied(s, "interested", "Yes, send it over.");
  const first = await answerOf(replyId);
  expect(first.body).toContain("Thanks for getting back to me.");
  session.client = owner.client;
  expect(await relabelReply({ client_id: own, message_id: replyId, label: "not_now" })).toMatchObject({ ok: true });
  // before its day (the usual 30 days), draftAnswer keeps the answer it has
  expect(await draftAnswer(db(), replyId)).toEqual({ checkId: first.id });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  ok(await admin.from("messages").update({ waits_until: today }).eq("id", replyId).select("id"), "its day has come");
  ok(await admin.from("outreach_checks").update({ created_at: new Date(Date.now() - 2 * DAY).toISOString() }).eq("id", first.id).select("id"), "drafted days before");
  expect(await draftReplyAnswer({ client_id: own, message_id: replyId })).toEqual({ ok: true, data: true });
  const fresh = await answerOf(replyId);
  expect(fresh.id).not.toBe(first.id);
  expect(fresh.revision).toBe(2);
  expect(fresh.body).toContain("You asked to hear back around now.");
  expect(ok(await admin.from("outreach_checks").select("superseded_by").eq("id", first.id).single(), "the first").superseded_by).toBe(fresh.id);
  // drafted on the day: asked again, it stays
  expect(await draftReplyAnswer({ client_id: own, message_id: replyId })).toEqual({ ok: true, data: true });
  expect((await answerOf(replyId)).id).toBe(fresh.id);
  // an answer that went is never drafted again, whenever it was drafted
  const t = await sentLead();
  const sentReply = await replied(t, "interested", "Yes, send it over.");
  const gone = await answerOf(sentReply);
  ok(await admin.from("messages").insert({
    client_id: own, contact_id: t.contactId, channel: "email", direction: "out", purpose: "outreach", status: "sent", subject: "Re: x", body: "B", mailbox_id: mailboxId,
    check_id: gone.id, content_sha256: createHash("sha256").update(`gone ${t.n}`).digest("hex"),
  }).select("id"), "the answer went");
  expect(await relabelReply({ client_id: own, message_id: sentReply, label: "not_now" })).toMatchObject({ ok: true });
  ok(await admin.from("messages").update({ waits_until: today }).eq("id", sentReply).select("id"), "its day has come");
  ok(await admin.from("outreach_checks").update({ created_at: new Date(Date.now() - 2 * DAY).toISOString() }).eq("id", gone.id).select("id"), "drafted days before");
  await draftReplyAnswer({ client_id: own, message_id: sentReply });
  expect((await answerOf(sentReply)).id).toBe(gone.id);
}, 120_000);

// ---------------------------------------------------------------- Task R6f-1 (carries C244, C247, C248, C252)

const CLOSED = "create or replace function private.outreach_window_opens(p_at timestamptz, p_zone text) returns timestamptz language sql as $$ select p_at + interval '1 hour' $$";
const OPEN = "create or replace function private.outreach_window_opens(p_at timestamptz, p_zone text) returns timestamptz language sql as $$ select null::timestamptz $$";
// the mailbox's day has room again: this file's earlier sends moved to two days ago (a mailbox takes 25 outreach sends a day)
const freshLead = () => {
  superuserExec(`update public.messages set created_at = created_at - interval '2 days' where client_id = ${own} and mailbox_id = ${mailboxId} and direction = 'out'`);
  return sentLead();
};
const laterOfCheck = async (id: number) => ok(await admin.from("outreach_checks").select("send_at, send_code").eq("id", id).single(), "its later send");
// a person's Send while the window is shut: held, and kept to go by itself when it opens
async function heldAnswer(): Promise<{ s: Sent; answerId: number }> {
  const s = await freshLead();
  const answer = await answerOf(await replied(s, "interested", "Yes, send it over."));
  superuserExec(CLOSED);
  try {
    const outcome = await sendAnswer(owner.client, db(), { clientId: own, checkId: answer.id, userId: owner.id, requestId: randomUUID() });
    expect(outcome).toMatchObject({ status: "held", reason: "OUTREACH_WINDOW" });
    expect(await laterOfCheck(answer.id)).toEqual({ send_at: expect.any(String), send_code: "OUTREACH_WINDOW" });
  } finally {
    superuserExec(OPEN);
  }
  return { s, answerId: answer.id };
}
// its time has come (the window opened)
const timeCame = async (id: number) => ok(await admin.from("outreach_checks").update({ send_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", id).select("id"), "its time came");
const runAnswers = () => answersJob.run(admin, new Date(), Date.now() + 60_000);

test("C244: a held answer goes by itself once, when the window opens, in the reply's thread, as the person who pressed Send", async () => {
  const sent = google.sent.length;
  const { s, answerId } = await heldAnswer();
  expect(google.sent).toHaveLength(sent + 1); // the first email only: the answer was held
  await timeCame(answerId);
  expect(await runAnswers()).toMatchObject({ sent: 1, failed: 0 });
  expect(google.sent).toHaveLength(sent + 2);
  expect(google.sent.at(-1)).toMatchObject({ to: s.email, threadId: s.gmailId, subject: `Re: About the Harbor Air ${s.n} website` });
  expect(ok(await admin.from("messages").select("status, sent_by").eq("check_id", answerId).single(), "the answer sent")).toEqual({ status: "sent", sent_by: owner.id });
  expect(await laterOfCheck(answerId)).toEqual({ send_at: null, send_code: null });
  expect(await runAnswers()).toMatchObject({ sent: 0 }); // once
  expect(google.sent).toHaveLength(sent + 2);
}, 120_000);

test("C244: a fact gone out of date since the press puts the answer back in Needs you with the reason; nothing goes", async () => {
  const { s, answerId } = await heldAnswer();
  ok(await admin.from("business_audit_findings").update({ measured_at: new Date(Date.now() - 40 * DAY).toISOString() }).eq("company_id", s.companyId).select("id"), "its facts aged");
  await timeCame(answerId);
  const sent = google.sent.length;
  expect(await runAnswers()).toMatchObject({ back: 1, sent: 0 });
  expect(google.sent).toHaveLength(sent);
  expect(await laterOfCheck(answerId)).toEqual({ send_at: null, send_code: "OB033" });
}, 120_000);

test("C244: a later send that fails after it was taken is back in Needs you with the failure's code, never left looking held", async () => {
  const { s, answerId } = await heldAnswer();
  await timeCame(answerId);
  const sent = google.sent.length;
  // the database refuses the send's message row after the take (a fault put in for this answer only)
  superuserExec("create function public.r6f1_refuse() returns trigger language plpgsql as $$ begin raise exception 'refused for the test' using errcode = 'XX001'; end $$");
  superuserExec(`create trigger r6f1_refuse before insert on public.messages for each row when (new.check_id = ${answerId}) execute function public.r6f1_refuse()`);
  try {
    expect(await runAnswers()).toMatchObject({ failed: 1, sent: 0 });
  } finally {
    superuserExec("drop trigger r6f1_refuse on public.messages"); // one statement a call
    superuserExec("drop function public.r6f1_refuse()");
  }
  expect(google.sent).toHaveLength(sent);
  expect(await laterOfCheck(answerId)).toEqual({ send_at: null, send_code: "DB_XX001" });
  // fold (EN492 N1): the try's link stays: when a step after the take fails, its email may have gone with it
  expect(unusedLinks(s.contactId)).toBe(1);
  expect(await runAnswers()).toMatchObject({ failed: 0, sent: 0 }); // not taken again
}, 120_000);

test("C244: a person cancels the later send; it never goes by itself", async () => {
  const { answerId } = await heldAnswer();
  session.client = owner.client;
  expect(await cancelLaterSend({ client_id: own, check_id: answerId })).toEqual({ ok: true, data: true });
  expect(await laterOfCheck(answerId)).toEqual({ send_at: null, send_code: null });
  expect(await cancelLaterSend({ client_id: own, check_id: answerId }))
    .toEqual({ ok: false, error: "It is not waiting any more: it went, it is going now, or it was cancelled. Reload to see it." });
  const sent = google.sent.length;
  expect(await runAnswers()).toMatchObject({ sent: 0, back: 0 });
  expect(google.sent).toHaveLength(sent);
}, 120_000);

test("C247: a reply to email 1 after email 2 went is answered in email 1's thread, with its subject", async () => {
  const s = await freshLead();
  // email 2 went after it, from the same mailbox, in a thread of its own
  ok(await admin.from("messages").insert({
    client_id: own, contact_id: s.contactId, channel: "email", direction: "out", purpose: "outreach", status: "sent", provider: "gmail", provider_id: `email-2-${RUN}-${s.n}`,
    subject: "A second note", body: "B", mailbox_id: mailboxId, content_sha256: createHash("sha256").update(`second ${RUN} ${s.n}`).digest("hex"),
  }).select("id"), "email 2");
  const replyId = await replied(s, "interested", "Yes, about your first email: send it over.");
  const answer = await answerOf(replyId);
  expect(answer.subject).toBe(`Re: About the Harbor Air ${s.n} website`);
  const outcome = await sendAnswer(owner.client, db(), { clientId: own, checkId: answer.id, userId: owner.id, requestId: randomUUID() });
  expect(outcome).toMatchObject({ status: "sent" });
  expect(google.sent.at(-1)).toMatchObject({ to: s.email, threadId: s.gmailId, subject: `Re: About the Harbor Air ${s.n} website` });
}, 120_000);

test("C248: after the contact's email is edited, the answer is refused in plain words and nothing goes", async () => {
  const s = await freshLead();
  const answer = await answerOf(await replied(s, "interested", "Yes, send it over."));
  ok(await admin.from("contacts").update({ email: `maria.new@harbor-air-${RUN}-${s.n}.example` }).eq("id", s.contactId).select("id"), "staff edit the email");
  const sent = google.sent.length;
  session.client = owner.client;
  expect(await sendAnswerAction({ client_id: own, check_id: answer.id, request_id: randomUUID() }))
    .toEqual({ ok: false, error: "Not sent: an answer goes only to the address the reply came from, and the contact's email is not that address now." });
  expect(google.sent).toHaveLength(sent);
  expect(await laterOfCheck(answer.id)).toEqual({ send_at: null, send_code: "OB059" });
}, 120_000);

test("C252: a later automatic reply voids the out-of-office wait and wakes the follow-up held for it", async () => {
  const back = new Date(Date.now() + 10 * DAY);
  const words = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" }).format(back);
  const s = await freshLead();
  await replied(s, "out of office", `I am out of the office until ${words}.`);
  // its follow-up, held for the wait (as the gate holds it, OB054)
  const run = ok(await admin.from("enrollments").select("id").eq("contact_id", s.contactId).eq("workflow_id", workflowId).single(), "its sequence").id;
  ok(await admin.from("enrollments").update({ error_code: "OB054", next_run_at: new Date(back.getTime() + DAY).toISOString() }).eq("id", run).select("id"), "held for the wait");
  await replied(s, "automatic reply", "Thanks for your email. This mailbox is read once a week.");
  const woken = ok(await admin.from("enrollments").select("next_run_at").eq("id", run).single(), "the follow-up");
  expect(Date.parse(woken.next_run_at!)).toBeLessThanOrEqual(Date.now());
}, 120_000);

// ---------------------------------------------------------------- Task R6f-1 fix round (Ruling EN491: I1, M2, M4, M5)

const outsOf = async (contactId: number) => ok(await admin.from("messages").select("id").eq("contact_id", contactId).eq("direction", "out"), "their emails").length;

test("EN491 I1: an interested reply leaves the follow-up held for an earlier wait asleep; message.replied ends the sequence; nothing is sent", async () => {
  const back = new Date(Date.now() + 10 * DAY);
  const words = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric" }).format(back);
  const s = await freshLead();
  await replied(s, "out of office", `I am out of the office until ${words}.`);
  const run = ok(await admin.from("enrollments").select("id").eq("contact_id", s.contactId).eq("workflow_id", workflowId).single(), "its sequence").id;
  const asleep = new Date(back.getTime() + DAY).toISOString();
  ok(await admin.from("enrollments").update({ error_code: "OB054", next_run_at: asleep }).eq("id", run).select("id"), "held for the wait");
  const before = await outsOf(s.contactId);
  await replied(s, "interested", "Back early. Yes, send over what you found.");
  // labelled: the held step is not due, so an engine tick before the matcher sends nothing
  expect(Date.parse(ok(await admin.from("enrollments").select("next_run_at").eq("id", run).single(), "the follow-up").next_run_at!)).toBeGreaterThan(Date.now());
  await tick({ providers: { email: fakeEmail().sender } });
  expect(await outsOf(s.contactId)).toBe(before);
  for (let j = 0; j < 5 && (await admin.rpc("engine_match_events", { p_limit: 50 })).data; j++);
  expect(ok(await admin.from("enrollments").select("status").eq("id", run).single(), "the sequence").status).not.toBe("active");
  await tick({ providers: { email: fakeEmail().sender } });
  expect(await outsOf(s.contactId)).toBe(before);
}, 120_000);

const unusedLinks = (contactId: number) =>
  (superuserQuery(`select count(*)::int as n from private.booking_once where contact_id = ${contactId} and used_at is null`) as { n: number }[])[0]!.n;
const triedOutcomes = (checkId: number) =>
  (superuserQuery(`select after ->> 'outcome' as outcome from public.audit_log where action = 'outreach.answer_send_later_tried' and object_id = '${checkId}' order by id`) as
    { outcome: string }[]).map((r) => r.outcome);

test("EN491 M2: a held try waits again and leaves no link, each try audited; 3 business days after the press it is back in Needs you", async () => {
  const { s, answerId } = await heldAnswer();
  expect(unusedLinks(s.contactId)).toBe(0); // the press was held: its link is gone
  superuserExec(CLOSED);
  try {
    await timeCame(answerId);
    expect(await runAnswers()).toMatchObject({ held: 1, sent: 0 });
  } finally {
    superuserExec(OPEN);
  }
  expect(await laterOfCheck(answerId)).toEqual({ send_at: expect.any(String), send_code: "OUTREACH_WINDOW" });
  expect(unusedLinks(s.contactId)).toBe(0);
  expect(triedOutcomes(answerId)).toEqual(["OUTREACH_WINDOW"]);
  ok(await admin.from("outreach_checks").update({ send_until: new Date(Date.now() - 3_600_000).toISOString() }).eq("id", answerId).select("id"), "its deadline passed");
  await timeCame(answerId);
  const sent = google.sent.length;
  expect(await runAnswers()).toMatchObject({ back: 1, sent: 0 });
  expect(google.sent).toHaveLength(sent);
  expect(await laterOfCheck(answerId)).toEqual({ send_at: null, send_code: "OB060" });
  expect(triedOutcomes(answerId)).toEqual(["OUTREACH_WINDOW", "OB060"]);
}, 120_000);

test("EN491 M5: once they wrote again, the earlier answer never goes by itself; their newer reply has its own answer", async () => {
  const { s, answerId } = await heldAnswer();
  const newer = await replied(s, "has a question", "One more question: do you work on weekends?");
  await timeCame(answerId);
  const sent = google.sent.length;
  expect(await runAnswers()).toMatchObject({ back: 1, sent: 0 });
  expect(google.sent).toHaveLength(sent);
  expect(await laterOfCheck(answerId)).toEqual({ send_at: null, send_code: "OB061" });
  expect(await answerOf(newer)).toMatchObject({ rules_result: "passed" });
}, 120_000);

test("EN491 M4: a reply someone else at the business wrote is refused in the ruling's words; nothing goes", async () => {
  const s = await freshLead();
  model("interested");
  const gmailId = google.deliver({ from: `Pat Owner <pat@harbor-air-${RUN}-${s.n}.example>`, subject: `Re: About the Harbor Air ${s.n} website`,
    text: "I run the place. Yes, send it over.", threadId: s.gmailId });
  expect(await pollMailbox(db(), mailboxId)).toMatchObject({ read: 1 });
  const replyId = ok(await admin.from("messages").select("id, contact_id").eq("provider", "gmail").eq("provider_id", gmailId).single(), "the reply");
  expect(replyId.contact_id).toBe(s.contactId); // filed on the contact whose email it answers
  const answer = await answerOf(replyId.id);
  const sent = google.sent.length;
  session.client = owner.client;
  expect(await sendAnswerAction({ client_id: own, check_id: answer.id, request_id: randomUUID() }))
    .toEqual({ ok: false, error: "Someone else at the business wrote this reply; add them as a contact to answer them." });
  expect(google.sent).toHaveLength(sent);
  expect(await laterOfCheck(answer.id)).toEqual({ send_at: null, send_code: "OB062" });
}, 120_000);

// Task R6f-2 (carry C251; Ruling EN482 R1, option b): on a not-now reply's day the later job starts a light audit of the company's site
// (automated checks only, no person task, the month's light cap) and drafts the answer once its findings land, from them; one that has not
// landed in LATER_WAIT_MS [A] is drafted from what exists, and so is one whose site asked not to be read (no audit can start)
const todayIn = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
async function notNowDue(): Promise<{ s: Sent; replyId: number }> {
  const s = await sentLead();
  const replyId = await replied(s, "not now", "Not right now, maybe later.");
  const read = new Date(Date.now() - 40 * DAY).toISOString(); // the site was read 40 days ago: none of its findings is current
  ok(await admin.from("business_audits").update({ started_at: read }).eq("company_id", s.companyId).select("id"), "the light audit 40 days ago");
  ok(await admin.from("business_audit_findings").update({ measured_at: read }).eq("company_id", s.companyId).select("id"), "its findings 40 days old");
  ok(await admin.from("messages").update({ waits_until: todayIn() }).eq("id", replyId).select("id"), "its day has come");
  return { s, replyId };
}
const later = () => laterJob.run(admin, new Date(), Date.now() + 60_000);
const answersTo = async (replyId: number) => ok(await admin.from("outreach_checks").select("id").eq("kind", "answer").eq("reply_message_id", replyId), "the answers");
const auditsToday = async (companyId: number) =>
  ok(await admin.from("business_audits").select("id, mode, status, url, requested_by, opportunity_id").eq("company_id", companyId)
    .gte("started_at", new Date(Date.now() - DAY).toISOString()), "the audits started today");

test("C251: on a not-now reply's day a light audit reads the site again, and the answer is drafted from its findings once they land", async () => {
  const { s, replyId } = await notNowDue();
  await later();
  const fresh = await auditsToday(s.companyId);
  expect(fresh).toEqual([expect.objectContaining({ mode: "light", status: "running", url: `https://harbor-air-${RUN}-${s.n}.example/`, requested_by: null, opportunity_id: null })]);
  expect(ok(await admin.from("tasks").select("id").eq("client_id", own).like("title", `%(Harbor Air ${s.n})`), "no person task")).toEqual([]);
  expect(await answersTo(replyId)).toEqual([]); // it waits for the audit's findings
  await later();
  expect(await auditsToday(s.companyId)).toHaveLength(1); // started once
  expect(await answersTo(replyId)).toEqual([]);
  // its findings land: the answer is drafted from them
  const audit = fresh[0]!.id;
  const evidence = ok(await admin.from("business_audit_evidence").insert({
    client_id: own, audit_id: audit, check_key: "booking", kind: "pages_read", pages: [`https://harbor-air-${RUN}-${s.n}.example/`], captured_at: new Date().toISOString(),
  }).select("id").single(), "its evidence").id;
  ok(await admin.from("business_audit_findings").insert({ client_id: own, audit_id: audit, company_id: s.companyId, check_key: "booking", key: "no_web_form", kind: "lack",
    severity: 3, sentence: "We did not find a contact form on the pages we read.", evidence_ids: [evidence], measured_at: new Date().toISOString() }).select("id"), "its finding");
  ok(await admin.from("business_audits").update({ status: "auto_done" }).eq("id", audit).select("id"), "the light audit done");
  await later();
  const answer = await answerOf(replyId);
  expect(answer).toMatchObject({ rules_result: "passed", fact_result: "supported", passed: true });
  expect(answer.body).toMatch(/^Hi Maria,\n\nYou asked to hear back around now\. We did not find a contact form on the pages we read\. /);
  expect(answer.body).toMatch(/If now is a better time to talk, just reply to this email\.$/);
  expect(answer.body).not.toContain("book online"); // the 40-day-old findings are not quoted
  await later(); // drafted once
  expect(await answersTo(replyId)).toHaveLength(1);
}, 180_000);

test("C251: a light audit that has not landed in its time, or a site that asked not to be read: the answer is drafted from what exists", async () => {
  const slow = await notNowDue();
  await later();
  const [audit] = await auditsToday(slow.s.companyId);
  expect(audit).toMatchObject({ mode: "light", status: "running" });
  // C363: over 2 hours after it started, by the job's clock moved on, not by its start moved back: a start moved back past the reply's local
  // midnight (05:00Z-07:01Z in New York) is no longer its day's audit, so the job tries another, gets BA004 and waits
  await laterJob.run(admin, new Date(Date.now() + LATER_WAIT_MS + 60_000), Date.now() + 60_000);
  expect((await answerOf(slow.replyId)).body).toBe("Hi Maria,\n\nYou asked to hear back around now. If now is a better time to talk, just reply to this email.");
  // a site that asked not to be read: no audit, the answer at once
  const opted = await notNowDue();
  ok(await admin.from("business_audit_optouts").insert({ agency_id: fx.agencyId, domain: `harbor-air-${RUN}-${opted.s.n}.example` }).select("id"), "the site asked not to be read");
  await later();
  expect(await auditsToday(opted.s.companyId)).toEqual([]);
  expect(await answersTo(opted.replyId)).toHaveLength(1);
}, 180_000);
