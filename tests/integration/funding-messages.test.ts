// Person-approved messages end to end against the local Supabase (Task F1-2b, funding spec §15.2, §15.3, I15, FN003): asking for a lender's
// item is the approval, and the engine's tick sends one email with its own link token (the stored copy masks it), never a staff task; a
// reminder skips itself once the item is received (not only accepted); documents missing fills its counts at send; Cancel reminders
// cancels what still waits; a member cannot approve the two system emails. The actions run as the signed-in owner; email goes to a fake
// sender, as funding-intake.test.ts sends the system emails.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { approveClientMessage, cancelClientMessages } from "@/lib/actions/client-messages";
import { reviewDocumentRequest } from "@/lib/actions/links";
import { askClientForStip, askClientForStips, saveStip } from "@/lib/actions/offers";
import { missingItems } from "@/lib/funding/missing";
import { scopedDb } from "@/lib/sync/scoped-db";
import { linkView, resolveDocumentLink } from "@/lib/vault/link";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "./db";
import { fakeEmail, tick } from "./engine-fixture";

const APP = "http://localhost:3100";
const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const TOKEN_IN = new RegExp(`${APP.replaceAll(".", "\\.")}/d/([A-Za-z0-9_-]{43})`);
const sha = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
let fx: Fixture;
let owner: Member;
let clientId = 0;
let dealId = 0;
let stipId = 0;
let submissionId = 0;

const messages = async () =>
  ok(await admin.from("client_messages").select("id, template, approval, approved_by, status, reason_code, task_id, link_id, item_keys, due_at").eq("client_id", clientId).order("id"),
     "read the queued messages");
const sendTasks = async () => ok(await admin.from("tasks").select("title").eq("client_id", clientId).like("title", "Send the client:%"), "read the tasks");
const dueNow = async (id: number) => ok(await admin.from("client_messages").update({ due_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", id).select("id"), "make it due");

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  session.client = owner.client;
  const client = await fx.client(`Approve-${stamp}`, { connect: false });
  clientId = client.id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId); // its plan holds the lender hub
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "email through Gmail");
  ok(await admin.from("broker_profiles").insert({ client_id: clientId, legal_name: "Approve Funding LLC", address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" }).select("id"),
     "the broker profile");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "business_funding", name: "Business funding" }).select("id").single(), "a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: clientId, pipeline_id: pipeline, key: "submitted", name: "Submitted" }).select("id").single(), "a stage").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Dana", email: "dana.file@example.test", phone: "+12125550188" }).select("id").single(),
                     "a contact").id;
  dealId = ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stage, contact_id: contact, name: "Dana's file", owner_user_id: owner.id })
                .select("id").single(), "a deal").id;
  const lender = ok(await admin.from("lenders").insert({ client_id: clientId, name: "Bayview Revenue Partners", class: "term", status: "active" }).select("id").single(), "a lender").id;
  const submission = ok(await admin.from("submissions").insert({ client_id: clientId, opportunity_id: dealId, lender_id: lender, product: "Term loan", status: "stips_requested",
                                                                 submitted_at: new Date().toISOString(), authorization_ids: [] }).select("id").single(), "a submission").id;
  submissionId = submission;
  stipId = ok(await admin.from("submission_stips").insert({ client_id: clientId, submission_id: submission, title: "A voided business check", item_key: "voided_check", phase: "funding" })
                .select("id").single(), "a stip").id;
});
afterAll(async () => {
  await fx?.cleanup();
  vi.unstubAllEnvs();
});

test("asking for a lender's item is the approval: one email with its own link, reminders queued, the copy masked, never a task", async () => {
  const asked = await askClientForStip({ stip_id: stipId });
  expect(asked).toMatchObject({ ok: true, data: { link: expect.stringMatching(/^\/d\//), unsent: null } });
  const queued = await messages();
  expect(queued.map((m) => [m.template, m.approval, m.approved_by, m.status, m.item_keys])).toEqual(
    Array.from({ length: 4 }, () => ["stip_requested", "person", owner.id, "queued", ["voided_check"]]),
  );
  expect(new Set(queued.map((m) => m.link_id)).size).toBe(1);

  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => [m.to, m.subject])).toEqual([["dana.file@example.test", `Approve-${stamp} needs one more item: A voided business check`]]);
  expect(email.sent[0]!.body).toContain("Hi Dana, ");
  expect(email.sent[0]!.body).toContain("Approve Funding LLC · 100 Example St, Orlando, FL 32801"); // the footer (§9)
  const token = email.sent[0]!.body.match(TOKEN_IN)![1]!;
  expect(await resolveDocumentLink(admin, token)).toMatchObject({ clientId, linkId: queued[0]!.link_id });
  expect(superuserQuery(`select reason from private.document_link_tokens where token_hash = '\\x${sha(token)}'::bytea`)).toEqual([{ reason: "email" }]);
  // the stored copy holds "[your link]", never the token (EN153)
  const stored = ok(await admin.from("messages").select("channel, body").eq("client_id", clientId), "read the stored messages");
  expect(stored).toHaveLength(1);
  expect(JSON.stringify(stored)).toContain("[your link]");
  expect(JSON.stringify(stored)).not.toContain(token);
  expect((await messages())[0]).toMatchObject({ status: "sent", task_id: null });
  expect(await sendTasks()).toEqual([]); // §15.3: never a one-time-link task
});

test("I15: the next reminder skips itself once the item is received, before anyone accepts it", async () => {
  const [, reminder] = await messages();
  ok(await admin.from("document_requests").update({ status: "received" }).eq("client_id", clientId).eq("item_key", "voided_check").select("id"), "the upload arrives");
  await dueNow(reminder!.id);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toEqual([]);
  expect((await messages()).find((m) => m.id === reminder!.id)).toMatchObject({ status: "skipped", reason_code: "RECEIVED", task_id: null });
});

test("documents missing counts the items at send; Cancel reminders cancels the ones that wait", async () => {
  const link = (await messages())[0]!.link_id!;
  ok(await admin.from("document_requests").insert([
    { client_id: clientId, link_id: link, kind: "document", position: 20, title: "Business bank statements", class: "bank_statement", item_key: "bank_statements" },
    { client_id: clientId, link_id: link, kind: "document", position: 21, title: "A photo ID for each owner", class: "identity", item_key: "owner_id" },
  ]).select("id"), "ask two documents on the link");
  const approved = await approveClientMessage({ opportunity_id: dealId, template: "documents_missing", item_keys: ["bank_statements", "owner_id"], reminders: true });
  if (!approved.ok) throw new Error(approved.error);
  ok(await admin.from("document_requests").update({ status: "received" }).eq("client_id", clientId).eq("item_key", "owner_id").select("id"), "one arrives before the tick");
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => m.subject)).toEqual(["Documents still missing: 1 of 2"]);

  const waiting = (await messages()).filter((m) => m.template === "documents_missing" && m.status === "queued");
  expect(waiting).toHaveLength(3);
  expect(await cancelClientMessages({ id: waiting[0]!.id })).toEqual({ ok: true, data: { cancelled: 3 } });
  expect((await messages()).filter((m) => m.template === "documents_missing").map((m) => m.status)).toEqual(["sent", "cancelled", "cancelled", "cancelled"]);
  expect((await messages()).filter((m) => m.template === "stip_requested" && m.status === "queued")).toHaveLength(2); // the stip's own reminders wait
});

// Fix round 1 (EN704, M2): staff's own marks on the stip stop its reminders, though the link's request still waits
test("M2: a stip staff cleared, or marked received, stops its remaining reminders", async () => {
  ok(await admin.from("document_requests").update({ status: "needed" }).eq("client_id", clientId).eq("item_key", "voided_check").select("id"), "the request waits again");
  const [third, fourth] = (await messages()).filter((m) => m.template === "stip_requested" && m.status === "queued");
  const mark = async (status: "cleared" | "received") =>
    expect(await saveStip({ submission_id: submissionId, id: stipId, title: "A voided business check", due_on: "", status })).toEqual({ ok: true, data: { id: stipId } });
  const email = fakeEmail();
  await mark("cleared"); // the lender waived it
  await dueNow(third!.id);
  await tick({ providers: { email: email.sender } });
  await mark("received"); // the client emailed it to staff
  await dueNow(fourth!.id);
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toEqual([]);
  const after = await messages();
  expect([third!.id, fourth!.id].map((id) => after.find((m) => m.id === id)).map((m) => [m!.status, m!.reason_code, m!.task_id])).toEqual([
    ["skipped", "NOTHING_ASKED", null],
    ["skipped", "RECEIVED", null],
  ]);
});

// Fix round 1 (EN704, I2): an approval no open link can carry is refused in words, and nothing is queued
test("I2: approving an item no open link of the deal asks for is refused, and queues nothing", async () => {
  const before = (await messages()).length;
  expect(await approveClientMessage({ opportunity_id: dealId, template: "documents_missing", item_keys: ["articles"], reminders: true })).toEqual({
    ok: false,
    error: "No open link of this deal asks for these items. Ask for them on the client's link first.",
  });
  expect(await messages()).toHaveLength(before);
});

// Task F1-2g (C463, funding spec §14.3): what staff put in the deal's vault counts. A reminder chain already queued for the statements skips
// at send once staff upload them, and the deal page's read (a member without the vault grant) and the portal's read give the same "held".
test("C463: a queued reminder skips once staff put the statements in the vault; the deal page and the portal read them as held", async () => {
  const link = (await messages())[0]!.link_id!;
  const approved = await approveClientMessage({ opportunity_id: dealId, template: "documents_missing", item_keys: ["bank_statements"], reminders: true });
  if (!approved.ok) throw new Error(approved.error);
  const contactId = ok(await admin.from("opportunities").select("contact_id").eq("id", dealId).single(), "read the deal").contact_id!;
  const files = ok(await admin.from("vault_documents").insert([1, 2, 3].map((n) => ({
    client_id: clientId, contact_id: contactId, opportunity_id: dealId, class: "bank_statement", file_name: `bank-statement-${90 + n}.pdf`, mime: "application/pdf",
    size_bytes: 100, status: "stored", source: "staff", storage_path: `${clientId}/${randomUUID()}`,
  }))).select("id").order("id"), "staff upload three statements");
  // F1-2h (C465): a statement counts the month its read covers, and the item asks for the 3 months before the client's month (the reads are
  // the worker's, so they go in as the superuser): the files read for 1, 2 and 3 months back
  superuserExec(`with r as (insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, read_at)
                            select d.client_id, d.opportunity_id, d.id, 'read', now() from public.vault_documents d where d.id in (${files.map((f) => Number(f.id)).join(", ")})
                            returning id, client_id, opportunity_id, vault_document_id)
                 insert into public.statement_periods (client_id, read_id, opportunity_id, period_start, period_end)
                 select r.client_id, r.id, r.opportunity_id, m.start, (m.start + interval '1 month' - interval '1 day')::date
                 from r join (select d.id, (date_trunc('month', private.client_today(d.client_id)) - row_number() over (order by d.id) * interval '1 month')::date as start
                              from public.vault_documents d where d.id in (${files.map((f) => Number(f.id)).join(", ")})) m on m.id = r.vault_document_id`);
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toEqual([]);
  const chain = (await messages()).filter((m) => m.template === "documents_missing" && m.item_keys.join() === "bank_statements");
  expect(chain.map((m) => m.status)).toEqual(["skipped", "queued", "queued", "queued"]);
  expect(chain[0]).toMatchObject({ reason_code: "RECEIVED", task_id: null });

  const staff = await fx.member("staff", [clientId]); // no vault grant
  expect(await staff.client.rpc("deal_items_held", { p_opportunity_id: dealId })).toMatchObject({ data: ["bank_statements"], error: null });
  const view = await linkView(scopedDb(admin, clientId), { linkId: link, business: `Approve-${stamp}`, contactId, opportunityId: dealId, timeZone: "America/Chicago" });
  expect(view.documents.filter((d) => d.title === "Business bank statements").map((d) => d.status)).toEqual(["accepted"]);
});

// Task F1-2g, C464 (ruling EN731; task-f1-6b-rereview.md N2): a lender's conditions asked in one press go on one link under one approval,
// so the client gets one email that counts them, not one email per condition.
test("C464: three conditions asked in one press: one link, one email chain, one email that counts all three", async () => {
  const before = await messages();
  const stips = ok(await admin.from("submission_stips").insert([
    { client_id: clientId, submission_id: submissionId, title: "A letter from your landlord", item_key: "landlord_letter", phase: "funding" },
    { client_id: clientId, submission_id: submissionId, title: "A payoff letter", item_key: "payoff_letter", phase: "funding" },
    { client_id: clientId, submission_id: submissionId, title: "A letter about the March dip", item_key: null, phase: "underwriting" },
  ]).select("id").order("id"), "Harbor asks three more").map((s) => s.id);
  expect(await askClientForStips({ stip_ids: stips })).toEqual({ ok: true, data: { link: null, unsent: null } }); // the deal's open link
  const added = (await messages()).filter((m) => !before.some((b) => b.id === m.id));
  expect(added.map((m) => [m.template, m.status, m.item_keys])).toEqual(
    Array.from({ length: 4 }, () => ["stip_requested", "queued", ["landlord_letter", "payoff_letter", "other"]]),
  );
  expect(new Set(added.map((m) => m.link_id))).toEqual(new Set([before[0]!.link_id]));
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => m.subject)).toEqual([`Approve-${stamp} needs 3 more items: A letter from your landlord, A payoff letter, A letter about the March dip`]);
});

// F1-2g fix round 1 (EN734, review I1): the deal holds three statements (C463 above), and Harbor asks for the newest one and a newer tax
// return. A lender's condition is never held: the one email names and counts both, and the portal shows the statement condition waiting.
test("I1: a lender's condition for an item the deal holds is still emailed and waits on the portal, in a several-condition press", async () => {
  const link = (await messages())[0]!.link_id!;
  const contactId = ok(await admin.from("opportunities").select("contact_id").eq("id", dealId).single(), "read the deal").contact_id!;
  const stips = ok(await admin.from("submission_stips").insert([
    { client_id: clientId, submission_id: submissionId, title: "Your October bank statement", item_key: "bank_statements", phase: "underwriting" },
    { client_id: clientId, submission_id: submissionId, title: "The 2025 tax return", item_key: "tax_return", phase: "underwriting" },
  ]).select("id").order("id"), "Harbor asks two more").map((s) => s.id);
  expect(await askClientForStips({ stip_ids: stips })).toEqual({ ok: true, data: { link: null, unsent: null } });
  const email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => m.subject)).toEqual([`Approve-${stamp} needs 2 more items: Your October bank statement, The 2025 tax return`]);
  const view = await linkView(scopedDb(admin, clientId), { linkId: link, business: `Approve-${stamp}`, contactId, opportunityId: dealId, timeZone: "America/Chicago" });
  expect(view.documents.filter((d) => d.title === "Your October bank statement").map((d) => d.status)).toEqual(["needed"]);
});

test("I16: a member cannot approve the two system emails, by the action or by the function", async () => {
  for (const template of ["application_continue", "link_new"]) {
    expect(await approveClientMessage({ opportunity_id: dealId, template: template as never, item_keys: [], reminders: false })).toMatchObject({ ok: false, fieldErrors: { template: expect.any(String) } });
    const { error } = await owner.client.rpc("client_message_approve", { p_opportunity_id: dealId, p_template: template, p_values: {}, p_item_keys: [], p_reminders: false });
    expect(error).toMatchObject({ code: "22023", message: "The system sends this message itself." });
  }
  expect((await messages()).filter((m) => m.approval === "system")).toEqual([]);
});

// Task F1-2h, C474 (ruling EN747; task-f1-10-rereview.md N1; spec §14.2): two lenders ask for a voided check on a deal of its own. In one
// press the link asks it once (the second condition shares the first's request), so the client's file shows one card and the email counts
// 2 items for 2 documents; one upload marks both conditions received, and the next reminder counts what is left.
test("C474: two lenders' conditions for one item: one request on the link, one card, counted once; one upload answers both", async () => {
  const stage = ok(await admin.from("opportunities").select("pipeline_id, stage_id").eq("id", dealId).single(), "read the stage");
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Kai", email: "kai.file@example.test" }).select("id").single(), "a second client").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, ...stage, contact_id: contact, name: "Kai's file", owner_user_id: owner.id }).select("id").single(), "a deal").id;
  const lenders = ok(await admin.from("lenders").insert([{ client_id: clientId, name: "Harbor Capital", class: "term", status: "active" }, { client_id: clientId, name: "Third Lender", class: "term", status: "active" }])
    .select("id").order("id"), "two lenders").map((l) => l.id);
  const subs = ok(await admin.from("submissions").insert(lenders.map((lender_id) => ({ client_id: clientId, opportunity_id: deal, lender_id, product: "Term loan", status: "stips_requested",
    submitted_at: new Date().toISOString(), authorization_ids: [] }))).select("id").order("id"), "two submissions").map((s) => s.id);
  const stips = ok(await admin.from("submission_stips").insert([
    { client_id: clientId, submission_id: subs[0]!, title: "A voided business check", item_key: "voided_check", phase: "funding" },
    { client_id: clientId, submission_id: subs[1]!, title: "A voided check, please", item_key: "voided_check", phase: "funding" },
    { client_id: clientId, submission_id: subs[0]!, title: "A letter from your landlord", item_key: "landlord_letter", phase: "funding" },
  ]).select("id").order("id"), "both lenders ask").map((s) => s.id);
  const before = await messages();
  const asked = await askClientForStips({ stip_ids: stips });
  expect(asked).toMatchObject({ ok: true, data: { link: expect.stringMatching(/^\/d\//), unsent: null } });
  const chain = (await messages()).filter((m) => !before.some((b) => b.id === m.id));
  expect(chain.map((m) => m.item_keys)).toEqual(Array.from({ length: 4 }, () => ["voided_check", "landlord_letter"]));
  const link = chain[0]!.link_id!;
  const requests = ok(await admin.from("document_requests").select("id, item_key").eq("link_id", link).order("position"), "read the link's requests");
  expect(requests.map((r) => r.item_key)).toEqual(["voided_check", "landlord_letter"]);
  const view = await linkView(scopedDb(admin, clientId), { linkId: link, business: `Approve-${stamp}`, contactId: contact, opportunityId: deal, timeZone: "America/Chicago" });
  expect(view.documents.map((d) => [d.title, d.status])).toEqual([["A voided business check", "needed"], ["A letter from your landlord", "needed"]]);

  let email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => [m.to, m.subject])).toEqual([["kai.file@example.test", `Approve-${stamp} needs 2 more items: A voided business check, A letter from your landlord`]]);

  ok(await admin.from("document_requests").update({ status: "received" }).eq("id", requests[0]!.id).select("id"), "Kai uploads one voided check");
  const statuses = ok(await admin.from("submission_stips").select("status").in("id", stips).order("id"), "read the conditions").map((s) => s.status);
  expect(statuses).toEqual(["received", "received", "asked_of_client"]);
  await dueNow(chain[1]!.id);
  email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => m.subject)).toEqual([`Approve-${stamp} needs one more item: A letter from your landlord`]);
});

// Task F1-2h fix round 1 (EN749, review I1): the condition that owns a shared request ends (North declines). The open request passes to
// South's condition, which still waits: the client's file still shows the voided check, Remind is approved and emailed, and one upload
// marks South's condition received.
test("I1: when the lender whose condition owns a shared request declines, the other lender's item stays asked", async () => {
  const stage = ok(await admin.from("opportunities").select("pipeline_id, stage_id").eq("id", dealId).single(), "read the stage");
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Lea", email: "lea.file@example.test" }).select("id").single(), "a third client").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, ...stage, contact_id: contact, name: "Lea's file", owner_user_id: owner.id }).select("id").single(), "a deal").id;
  const lenders = ok(await admin.from("lenders").insert([{ client_id: clientId, name: "North Lender", class: "term", status: "active" }, { client_id: clientId, name: "South Lender", class: "term", status: "active" }])
    .select("id").order("id"), "two lenders").map((l) => l.id);
  const subs = ok(await admin.from("submissions").insert(lenders.map((lender_id) => ({ client_id: clientId, opportunity_id: deal, lender_id, product: "Term loan", status: "stips_requested",
    submitted_at: new Date().toISOString(), authorization_ids: [] }))).select("id").order("id"), "two submissions").map((s) => s.id);
  const stips = ok(await admin.from("submission_stips").insert([
    { client_id: clientId, submission_id: subs[0]!, title: "A voided business check", item_key: "voided_check", phase: "funding" },
    { client_id: clientId, submission_id: subs[1]!, title: "A voided check, please", item_key: "voided_check", phase: "funding" },
  ]).select("id").order("id"), "both lenders ask").map((s) => s.id);
  const asked = await askClientForStips({ stip_ids: stips });
  if (!asked.ok) throw new Error(asked.error);
  const link = ok(await admin.from("document_links").select("id").eq("opportunity_id", deal).single(), "the deal's link").id;
  let email = fakeEmail();
  await tick({ providers: { email: email.sender } }); // the press's own first email
  expect(email.sent.map((m) => m.subject)).toEqual([`Approve-${stamp} needs one more item: A voided business check`]);

  ok(await admin.from("submissions").update({ status: "declined", decline_code: "credit", decided_at: new Date().toISOString() }).eq("id", subs[0]!).select("id"), "North declines");
  const view = await linkView(scopedDb(admin, clientId), { linkId: link, business: `Approve-${stamp}`, contactId: contact, opportunityId: deal, timeZone: "America/Chicago" });
  expect(view.documents.map((d) => [d.title, d.status])).toEqual([["A voided business check", "needed"]]);
  const before = await messages();
  expect(await approveClientMessage({ opportunity_id: deal, template: "stip_requested", item_keys: ["voided_check"], reminders: false })).toMatchObject({ ok: true });
  const remind = (await messages()).filter((m) => !before.some((b) => b.id === m.id));
  expect(remind.map((m) => [m.template, m.item_keys, m.link_id])).toEqual([["stip_requested", ["voided_check"], link]]);
  email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => [m.to, m.subject])).toEqual([["lea.file@example.test", `Approve-${stamp} needs one more item: A voided business check`]]);

  ok(await admin.from("document_requests").update({ status: "received" }).eq("link_id", link).select("id"), "Lea uploads the voided check");
  const statuses = ok(await admin.from("submission_stips").select("status").in("id", stips).order("id"), "read the conditions").map((s) => s.status);
  expect(statuses[1]).toBe("received"); // South's
});

// Task F1-2i (EN753, C476; F1-2h review M2): a photo ID for each owner on the client's link. Noa and her 50% co-owner Ravi: staff accept
// Noa's ID; the link asks for Ravi's ("Photo ID, owner 2 of 2"), the portal shows it, the deal page reads the item asked (not accepted),
// and the email counts 1 of 2. Once Ravi's is accepted the vault holds the item and the next reminder skips itself.
test("F1-2i: one owner's photo ID accepted: the link asks the next owner's; the portal, the deal page and the email agree on 1 of 2", async () => {
  const stage = ok(await admin.from("opportunities").select("pipeline_id, stage_id").eq("id", dealId).single(), "read the stage");
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Noa Supply" }).select("id").single(), "a company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Noa", email: "noa.file@example.test", company_id: company }).select("id").single(), "a client").id;
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ravi", company_id: company, custom: { ownership_percent: 50 } }).select("id"), "her co-owner");
  const deal = ok(await admin.from("opportunities").insert({ client_id: clientId, ...stage, contact_id: contact, name: "Noa's file", owner_user_id: owner.id }).select("id").single(), "a deal").id;
  const link = ok(await admin.from("document_links").insert({ client_id: clientId, contact_id: contact, opportunity_id: deal, token_hash: `\\x${sha(randomUUID())}`,
    expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(), issued_at: new Date().toISOString() }).select("id").single(), "her link").id;
  const first = ok(await admin.from("document_requests").insert({ client_id: clientId, link_id: link, kind: "document", position: 1, title: "A photo ID for each owner", class: "identity", item_key: "owner_id" })
    .select("id").single(), "the link asks for a photo ID").id;
  const upload = async (request: number) => {
    const file = ok(await admin.from("vault_documents").insert({ client_id: clientId, contact_id: contact, opportunity_id: deal, class: "identity", file_name: `id-${request}.pdf`, mime: "application/pdf",
      size_bytes: 100, status: "stored", source: "link", storage_path: `${clientId}/${randomUUID()}` }).select("id").single(), "a photo ID").id;
    ok(await admin.from("document_requests").update({ status: "received", vault_document_id: file, received_at: new Date().toISOString() }).eq("id", request).select("id"), "the upload arrives");
  };
  const requests = async () => ok(await admin.from("document_requests").select("id, title, status, item_key, stip_id").eq("link_id", link).order("position"), "read the link's requests");
  const portal = () => linkView(scopedDb(admin, clientId), { linkId: link, business: `Approve-${stamp}`, contactId: contact, opportunityId: deal, timeZone: "America/Chicago" });
  const dealPage = async () => {
    const held = ok(await owner.client.rpc("deal_items_held", { p_opportunity_id: deal }), "read what the vault holds");
    const rows = await requests();
    const { items } = missingItems({ product: "Term loan", submissions: [], stips: [], held, requests: rows.map((r) => ({ itemKey: r.item_key, stipId: r.stip_id, status: r.status })) });
    return items.find((i) => i.key === "owner_id");
  };

  await upload(first);
  expect(await reviewDocumentRequest({ id: first, status: "accepted", reason: "" })).toEqual({ ok: true, data: { id: first } });
  expect((await requests()).map((r) => [r.title, r.status])).toEqual([["A photo ID for each owner", "accepted"], ["Photo ID, owner 2 of 2", "needed"]]);
  expect((await portal()).documents.map((d) => [d.title, d.status])).toEqual([["A photo ID for each owner", "accepted"], ["Photo ID, owner 2 of 2", "needed"]]);
  expect(await dealPage()).toMatchObject({ state: "asked" });

  const before = await messages();
  expect(await approveClientMessage({ opportunity_id: deal, template: "documents_missing", item_keys: ["owner_id"], reminders: true })).toMatchObject({ ok: true });
  const chain = (await messages()).filter((m) => !before.some((b) => b.id === m.id));
  let email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent.map((m) => [m.to, m.subject])).toEqual([["noa.file@example.test", "Documents still missing: 1 of 2"]]);

  const second = (await requests())[1]!.id;
  await upload(second);
  expect(await reviewDocumentRequest({ id: second, status: "accepted", reason: "" })).toMatchObject({ ok: true });
  expect((await requests()).map((r) => r.status)).toEqual(["accepted", "accepted"]); // nothing more asked
  expect(await dealPage()).toMatchObject({ state: "accepted" });
  await dueNow(chain[1]!.id);
  email = fakeEmail();
  await tick({ providers: { email: email.sender } });
  expect(email.sent).toEqual([]);
  expect((await messages()).find((m) => m.id === chain[1]!.id)).toMatchObject({ status: "skipped", reason_code: "RECEIVED" });
});
