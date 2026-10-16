// Documents & Contracts, the staff side, against the local Supabase and its Storage (engine Task 84b): the engine tick's signing reminders
// and held-email retries, the staff download of a signed copy (vault_open, then a re-hash), and Document signed starting a workflow. The
// email goes to a fake sender (the client's settings point at a connected Gmail account that is never called).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PDFDocument } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok, superuserQuery, superuserExec } from "./db";
import { publishWorkflow, tick } from "./engine-fixture";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[] }));
vi.mock("@/lib/connectors/email", () => ({
  emailSenderFor: () => ({
    send: async (m: { to: string; subject: string; body: string }) => {
      mail.sent.push(m);
      return { providerId: `fake-${mail.sent.length}` };
    },
  }),
}));

import { GET as signedRoute } from "@/app/(app)/clients/[clientId]/documents/[requestId]/signed/route";
import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { sendForSignature, voidSigning } from "@/lib/actions/signing";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { signingContracts, signingReminderCount, signingRows } from "@/lib/data/load";
import { resolveSigningLink } from "@/lib/signing/link";
import { signingState } from "@/lib/signing/state";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const DAY = 86_400_000;
let fx: Fixture;
let clientId = 0;
let contactId = 0;
let dealId = 0;
let wonStage = 0;
let owner: Member;
let staff: Member;
let contract = 0;

const OCTET = { contentType: "application/octet-stream" };
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const form = (path: string, fields: Record<string, string>) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", accept: "application/json" },
  });
};
const signNow = async (token: string) => {
  await consentRoute(form(`/s/${token}/consent`, { consent: "on" }), ctx(token));
  return signRoute(form(`/s/${token}/sign`, { name: "Robin Signer", method: "typed" }), ctx(token));
};
const download = (requestId: number) =>
  signedRoute(new Request(`http://localhost:3100/clients/${clientId}/documents/${requestId}/signed`), { params: Promise.resolve({ clientId: String(clientId), requestId: String(requestId) }) });
const mailTo = (subject: RegExp) => mail.sent.filter((m) => subject.test(m.subject));
const quiet = { error: () => {} };

async function pdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Agreement", { x: 72, y: 700, size: 12 });
  return doc.save();
}

async function upload(bytes: Uint8Array) {
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: null, class: "contract", mime: "application/pdf", size: bytes.length });
  if (!begun.ok) throw new Error(begun.error);
  const sealed = await seal(fromBase64(begun.data.key), bytes, documentContext(begun.data.id, "contract"));
  ok(await admin.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, sealed, OCTET), "upload the sealed file");
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  return begun.data.id;
}

// a request sent as the owner (the deal preset), with its first link
async function send(over: Record<string, unknown> = {}) {
  session.client = owner.client;
  const sent = await sendForSignature({
    client_id: clientId, contact_id: contactId, opportunity_id: dealId, title: "Service agreement", source: "upload", document_id: contract,
    expires_in_days: 30, remind_every_days: 3, not_excluded: true, ...over,
  });
  if (!sent.ok) throw new Error(sent.error);
  const signer = ok(await admin.from("signing_signers").select("id").eq("request_id", sent.data.request_id).single(), "read the signer");
  return { requestId: sent.data.request_id, signerId: signer.id, emailed: sent.data.emailed };
}
const age = async (requestId: number, signerId: number, days: number, remindedDaysAgo: number | null = null) => {
  ok(await admin.from("signing_requests").update({ sent_at: new Date(Date.now() - days * DAY).toISOString() }).eq("id", requestId).select("id"), "age the request");
  // Task 85a: reminders count from the signer's latest link (its sent event), so that ages too (signing_events is append-only: the superuser)
  if (days > 0) superuserExec(`update public.signing_events set at = now() - interval '${Number(days)} days' where signer_id = ${Number(signerId)} and kind in ('sent', 'link_sent')`);
  const at = remindedDaysAgo === null ? null : new Date(Date.now() - remindedDaysAgo * DAY).toISOString();
  ok(await admin.from("signing_signers").update({ last_reminded_at: at }).eq("id", signerId).select("id"), "age the reminder");
};
const kinds = async (signerId: number) => ok(await admin.from("signing_events").select("kind").eq("signer_id", signerId).order("id"), "read the events").map((e) => e.kind);

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Staff ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@staff.example" }).select("id"), "connect Gmail");
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Signer", email: "robin@example.com" }).select("id").single(), "make a contact").id;
  // the agency overlay's Sales pipeline, as far as this needs it: Contract out, then Won
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline").id;
  const stages = ok(
    await admin.from("pipeline_stages").insert([
      { client_id: clientId, pipeline_id: pipeline, key: "contract_out", name: "Contract out", kind: "open", position: 1 },
      { client_id: clientId, pipeline_id: pipeline, key: "won", name: "Won", kind: "won", position: 2 },
      { client_id: clientId, pipeline_id: pipeline, key: "lost", name: "Lost", kind: "lost", position: 3 },
    ]).select("id, key"),
    "make the stages",
  );
  wonStage = stages.find((s) => s.key === "won")!.id;
  dealId = ok(
    await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipeline, stage_id: stages.find((s) => s.key === "contract_out")!.id, contact_id: contactId, name: "Robin's plan" }).select("id").single(),
    "make a deal",
  ).id;
  owner = await fx.member("owner");
  staff = await fx.member("staff", [clientId]);
  session.client = owner.client;
  contract = await upload(await pdf());
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("reminders every 3 days, at most 3, none after signing", async () => {
  const { requestId, signerId } = await send();
  const first = tokenOf(mail.sent.at(-1)!.body);
  await age(requestId, signerId, 2);
  await tick({ log: quiet });
  expect(mailTo(/^Reminder/)).toHaveLength(0); // 2 days: not due yet
  await age(requestId, signerId, 4);
  await tick({ log: quiet });
  expect(mailTo(/^Reminder/)).toHaveLength(1);
  const reminder = mailTo(/^Reminder/)[0]!;
  expect(reminder).toMatchObject({ to: "robin@example.com", subject: 'Reminder: please sign "Service agreement"' });
  expect(reminder.body).toContain("This link replaces the one we sent before."); // EN152: a fresh link, the earlier one stops working
  const fresh = tokenOf(reminder.body);
  expect(fresh).not.toBe(first);
  expect(await resolveSigningLink(admin, first)).toBeNull();
  expect(await resolveSigningLink(admin, fresh)).not.toBeNull();
  await tick({ log: quiet });
  expect(mailTo(/^Reminder/)).toHaveLength(1); // once per due slot
  for (const n of [2, 3, 3]) {
    await age(requestId, signerId, 20, 4);
    await tick({ log: quiet });
    expect(mailTo(/^Reminder/)).toHaveLength(n); // at most 3
  }
  expect((await kinds(signerId)).filter((k) => k === "reminded")).toHaveLength(3);

  // a signed request is never reminded
  const other = await send();
  expect((await (await signNow(tokenOf(mail.sent.at(-1)!.body))).json())).toEqual({ done: "signed" });
  await age(other.requestId, other.signerId, 10);
  const before = mail.sent.length;
  await tick({ log: quiet });
  expect(mail.sent.length).toBe(before);
});

test("a held request email is retried on the next tick", async () => {
  const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  ok(await admin.from("client_closed_days").insert({ client_id: clientId, label: "Closed", starts_on: day(-1), ends_on: day(1) }).select("id"), "close the business");
  let held!: Awaited<ReturnType<typeof send>>;
  try {
    held = await send();
    expect(held.emailed).toBe(false);
    expect(await kinds(held.signerId)).toEqual(["sent", "email_blocked"]);
    await tick({ log: quiet });
    expect(await kinds(held.signerId)).toEqual(["sent", "email_blocked", "email_blocked"]); // still closed: held again, the hour starts again
  } finally {
    ok(await admin.from("client_closed_days").delete().eq("client_id", clientId).select("id"), "open the business");
  }
  await age(held.requestId, held.signerId, 0, 2 / 24); // two hours later
  const before = mail.sent.length;
  await tick({ log: quiet });
  expect(mail.sent.length).toBe(before + 1);
  expect(mail.sent.at(-1)!.subject).toBe("Please sign: Service agreement"); // the request itself, not a reminder
  expect(await resolveSigningLink(admin, tokenOf(mail.sent.at(-1)!.body))).not.toBeNull();
  expect(await kinds(held.signerId)).toEqual(["sent", "email_blocked", "email_blocked", "email_sent"]);
  expect(fx.automationEvents({ id: clientId }, "document.sent")).toBeGreaterThan(0);
});

// Task 92 C118 (Task 85a review M9): a signed-copy or cancelled email the gate held is sent again by the tick, as a held request email is
const closedToday = async () => {
  const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  ok(await admin.from("client_closed_days").insert({ client_id: clientId, label: "Closed", starts_on: day(-1), ends_on: day(1) }).select("id"), "close the business");
};
const reopen = async () => ok(await admin.from("client_closed_days").delete().eq("client_id", clientId).select("id"), "open the business");
const emailsSince = (signerId: number, kind: string) => kinds(signerId).then((all) => all.slice(all.lastIndexOf(kind)));

test("a held signed-copy email is sent again by the tick, with a fresh link to the copy", async () => {
  const { requestId, signerId } = await send();
  const token = tokenOf(mail.sent.at(-1)!.body);
  await closedToday();
  try {
    await signNow(token);
    expect(await emailsSince(signerId, "signed")).toEqual(["signed", "email_blocked"]);
    await tick({ log: quiet });
    expect(await emailsSince(signerId, "signed")).toEqual(["signed", "email_blocked", "email_blocked"]); // still closed: held again
  } finally {
    await reopen();
  }
  await age(requestId, signerId, 0, 2 / 24); // two hours later
  const before = mail.sent.length;
  await tick({ log: quiet });
  expect(mail.sent.length).toBe(before + 1);
  const copy = mail.sent.at(-1)!;
  expect(copy.subject).toBe("Signed: Service agreement");
  expect(copy.body).toContain("This link replaces the one we sent before.");
  const request = ok(await admin.from("signing_requests").select("signed_sha256").eq("id", requestId).single(), "read the request");
  expect(copy.body).toContain(`fingerprint is ${request.signed_sha256!.slice(2)}`); // "\x" and the hex
  expect(await resolveSigningLink(admin, tokenOf(copy.body))).not.toBeNull();
  expect(await emailsSince(signerId, "signed")).toEqual(["signed", "email_blocked", "email_blocked", "email_sent"]);
  await age(requestId, signerId, 0, 2);
  await tick({ log: quiet });
  expect(mail.sent.length).toBe(before + 1); // sent: never again
});

test("a held cancelled email is sent again by the tick", async () => {
  const { requestId, signerId } = await send();
  await closedToday();
  try {
    session.client = owner.client;
    expect(await voidSigning({ client_id: clientId, request_id: requestId, reason: "" })).toEqual({ ok: true, data: { told: 0 } });
    expect((await emailsSince(signerId, "voided")).at(-1)).toBe("email_blocked");
  } finally {
    await reopen();
  }
  const before = mail.sent.length;
  await tick({ log: quiet });
  expect(mail.sent.length).toBe(before + 1);
  expect(mail.sent.at(-1)!.subject).toBe("Cancelled: Service agreement");
  expect(mail.sent.at(-1)!.body).toContain("The request was cancelled.");
  expect((await emailsSince(signerId, "voided")).at(-1)).toBe("email_sent");
});

test("a blocked cancelled email, or one held for more than a week, is not tried again", async () => {
  const blocked = await send();
  const old = await send();
  ok(await admin.from("contact_dnd").insert({ client_id: clientId, contact_id: contactId, channel: "email", source: "manual" }).select("id"), "turn email DND on");
  try {
    session.client = owner.client;
    expect((await voidSigning({ client_id: clientId, request_id: blocked.requestId, reason: "" })).ok).toBe(true);
  } finally {
    ok(await admin.from("contact_dnd").delete().eq("client_id", clientId).eq("contact_id", contactId).select("id"), "turn email DND off");
  }
  await closedToday();
  try {
    expect((await voidSigning({ client_id: clientId, request_id: old.requestId, reason: "" })).ok).toBe(true);
  } finally {
    await reopen();
  }
  superuserExec(`update public.signing_events set at = at - interval '8 days' where signer_id = ${Number(old.signerId)}`); // stopped 8 days ago
  const before = mail.sent.length;
  await tick({ log: quiet });
  expect(mail.sent.length).toBe(before);
  expect((await emailsSince(blocked.signerId, "voided")).filter((k) => k === "email_blocked")).toHaveLength(1);
  expect((await emailsSince(old.signerId, "voided")).filter((k) => k === "email_blocked")).toHaveLength(1);
});

test("the staff download re-hashes and refuses a tampered copy (409, audited)", async () => {
  const { requestId } = await send();
  await signNow(tokenOf(mail.sent.at(-1)!.body));
  const request = ok(await admin.from("signing_requests").select("signed_document_id, signed_sha256").eq("id", requestId).single(), "read the request");

  session.client = owner.client;
  const answer = await download(requestId);
  expect(answer.status).toBe(200);
  expect(answer.headers.get("content-type")).toBe("application/pdf");
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(answer.headers.get("content-disposition")).toBe(`attachment; filename="signed-${requestId}.pdf"`);
  expect(`\\x${sha256(new Uint8Array(await answer.arrayBuffer()))}`).toBe(request.signed_sha256);
  const opened = ok(await admin.from("vault_access_log").select("user_id, action, reason").eq("item_id", request.signed_document_id!).eq("user_id", owner.id), "read the access log");
  expect(opened).toContainEqual({ user_id: owner.id, action: "download", reason: "review" });

  // staff without the vault grant see the request, not the copy (EN149)
  session.client = staff.client;
  const refused = await download(requestId);
  expect(refused.status).toBe(403);
  expect(await refused.text()).toBe("Ask an owner for the signed copy.");

  // the stored copy changed: refused in words, recorded and audited
  const doc = ok(await admin.from("vault_documents").select("storage_path").eq("id", request.signed_document_id!).single(), "read the copy");
  ok(await admin.storage.from("vault").update(doc.storage_path, new Uint8Array([1, 2, 3, 4]), OCTET), "change the signed copy");
  session.client = owner.client;
  const tampered = await download(requestId);
  expect(tampered.status).toBe(409);
  expect(await tampered.text()).toBe("This file has changed since it was signed.");
  const signer = ok(await admin.from("signing_signers").select("id").eq("request_id", requestId).single(), "read the signer");
  expect(await kinds(signer.id)).toContain("tamper_detected");
  const audit = ok(await admin.from("audit_log").select("object_id, actor_user_id").eq("client_id", clientId).eq("action", "signing.tamper_detected"), "read the audit");
  expect(audit).toContainEqual({ object_id: String(requestId), actor_user_id: owner.id }); // fix round 1 (M5): the member who found it

  // another client's request, or one not signed, is not found
  expect((await download(requestId + 1_000_000)).status).toBe(404);
  const open = await send();
  expect((await download(open.requestId)).status).toBe(404);
});

test("document.signed starts a workflow that moves the deal to won", async () => {
  const overlay = JSON.parse(readFileSync("packs/overlays/ai-agency.json", "utf8")) as { workflows: Record<string, { definition: WorkflowDefinition }> };
  await publishWorkflow(fx, { id: clientId }, overlay.workflows.agency_contract_signed!.definition);
  const { requestId } = await send();
  await signNow(tokenOf(mail.sent.at(-1)!.body));
  for (let i = 0; i < 3; i += 1) await tick({ log: quiet }); // match, start, step
  const deal = ok(await admin.from("opportunities").select("status, stage_id").eq("id", dealId).single(), "read the deal");
  expect(deal).toEqual({ status: "won", stage_id: wonStage });
  const signed = ok(await admin.from("signing_requests").select("id").eq("client_id", clientId).eq("status", "signed"), "count the signed requests");
  expect(signed.map((r) => r.id)).toContain(requestId);
  expect(fx.automationEvents({ id: clientId }, "document.signed")).toBe(signed.length); // one per signer
});

// ---------------------------------------------------------------- fix round 1 (task-84b-review.md)

const stateOf = async (requestId: number) => {
  const row = (await signingRows(owner.client as never, clientId, {})).find((r) => r.id === requestId)!;
  return signingState(row.status, row.email).words;
};

// I1: "N of 3 sent" counts reminders that went, not the slots the sweep claimed
test("the request page counts only reminders that went (no email sender connected: 0 sent)", async () => {
  const { requestId, signerId } = await send();
  ok(await admin.from("connections").update({ status: "invalid" }).eq("client_id", clientId).eq("provider", "google").select("id"), "disconnect Gmail");
  try {
    await age(requestId, signerId, 4);
    await tick({ log: quiet });
    const signer = ok(await admin.from("signing_signers").select("reminders_sent").eq("id", signerId).single(), "read the signer");
    expect(signer.reminders_sent).toBe(1); // the slot was claimed
    expect(await signingReminderCount(owner.client as never, clientId, signerId)).toBe(0); // nothing went
  } finally {
    ok(await admin.from("connections").update({ status: "connected" }).eq("client_id", clientId).eq("provider", "google").select("id"), "connect Gmail again");
  }
});

// I2: the status is read in SQL, whatever the number of events (PostgREST returns at most 1,000 rows)
test("a request with more than 1,000 email_blocked events still shows its correct latest status", async () => {
  const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  ok(await admin.from("client_closed_days").insert({ client_id: clientId, label: "Closed", starts_on: day(-1), ends_on: day(1) }).select("id"), "close the business");
  let held!: Awaited<ReturnType<typeof send>>;
  try {
    held = await send();
  } finally {
    ok(await admin.from("client_closed_days").delete().eq("client_id", clientId).select("id"), "open the business");
  }
  superuserQuery(
    `insert into public.signing_events (client_id, signer_id, kind, at, detail) select ${clientId}, ${held.signerId}, 'email_blocked', now() + make_interval(secs => n / 10000.0), '{"code": "CLOSED_DAY", "decision": "hold"}' from generate_series(1, 1100) n returning 1`,
  );
  expect(await stateOf(held.requestId)).toBe("Not sent yet: the business is closed that day");
  await age(held.requestId, held.signerId, 0, 2); // the daily retry is due
  await tick({ log: quiet });
  expect(mail.sent.at(-1)!.subject).toBe("Please sign: Service agreement");
  expect(await stateOf(held.requestId)).toBe("Sent");
});

test("a blocked email stops retrying", async () => {
  ok(await admin.from("contact_dnd").insert({ client_id: clientId, contact_id: contactId, channel: "email", source: "manual" }).select("id"), "turn email DND on");
  let blocked!: Awaited<ReturnType<typeof send>>;
  try {
    blocked = await send();
    await age(blocked.requestId, blocked.signerId, 1, 2);
    await tick({ log: quiet });
    expect((await kinds(blocked.signerId)).filter((k) => k === "email_blocked")).toHaveLength(1); // tried once, not again
    expect(await stateOf(blocked.requestId)).toBe("Not sent yet: Do not disturb is on for this channel. It is not tried again until you send it again.");
  } finally {
    ok(await admin.from("contact_dnd").delete().eq("client_id", clientId).eq("contact_id", contactId).select("id"), "turn email DND off");
  }
});

// M7: staff without the vault power are offered only their own fresh uploads that no request uses yet
test("the send form offers staff without the vault power only their own unsent fresh uploads", async () => {
  session.client = staff.client;
  const own = await upload(await pdf());
  expect((await signingContracts(staff.client as never, clientId, false, staff.id)).map((c) => c.id)).toEqual([own]);
  const sent = await sendForSignature({ client_id: clientId, contact_id: contactId, opportunity_id: null, title: "Staff agreement", source: "upload", document_id: own, expires_in_days: 30, remind_every_days: 3, not_excluded: true });
  expect(sent.ok).toBe(true);
  expect(await signingContracts(staff.client as never, clientId, false, staff.id)).toEqual([]);
  session.client = owner.client;
});
