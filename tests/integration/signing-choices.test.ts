// Task ES-2a (item 10), end to end against the local Supabase and its Storage: number, dropdown and radio fields filled through the signer
// link and stamped into the sealed copy; copy-only recipients who get that copy by email with their own link (which serves the copy only,
// never a signing step); and a deadline changed while the request is out, bringing an expired link back. Email goes to a fake sender.
import { randomBytes, randomUUID } from "node:crypto";
import { PDFDocument } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "./db";
import { pdfText } from "./pdf-text";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
// `refuse`: addresses the provider refuses (ES-2a fix round 1, item 7: a copy email that failed)
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[], n: 0, refuse: new Set<string>() }));
vi.mock("@/lib/connectors/email", () => ({
  emailSenderFor: () => ({
    send: async (m: { to: string; subject: string; body: string }) => {
      if (mail.refuse.has(m.to)) throw Object.assign(new Error("refused"), { code: "SEND_REFUSED", status: 422 });
      mail.sent.push(m);
      mail.n += 1;
      return { providerId: `fake-${mail.n}` };
    },
  }),
}));

import { POST as codeRoute } from "@/app/(public)/s/[token]/code/route";
import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { GET as documentRoute } from "@/app/(public)/s/[token]/document/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { changeSigningDeadline, saveSigningTemplate, sendCopiesAgain, sendFromTemplate, sendSigningAgain } from "@/lib/actions/signing";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { readSealed } from "@/lib/signing/store";
import { scopedDb } from "@/lib/sync/scoped-db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let contactId = 0;
let owner: Member;
let staff: Member;
let contract = 0;

const OCTET = { contentType: "application/octet-stream" };
const ROLES = [{ position: 1, role: "Client", signer: "contact" }];
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const tokenFor = (to: string) => tokenOf(mail.sent.findLast((m) => m.to === to)!.body);
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const form = (path: string, fields: Record<string, string>) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", "x-forwarded-for": "203.0.113.8", accept: "application/json" },
  });
};
const consent = (token: string) => consentRoute(form(`/s/${token}/consent`, { consent: "on" }), ctx(token));
const sign = async (token: string, fields: Record<string, string>) => {
  await consent(token);
  return signRoute(form(`/s/${token}/sign`, { consent: "on", method: "typed", name: "Robin Signer", ...fields }), ctx(token));
};
const field = (kind: string, y: number, extra: Record<string, unknown> = {}) => ({ signer_position: 1, kind, page: 1, x: 0.1, y, w: 0.4, h: 0.05, required: true, ...extra });
const FIELDS = [
  field("signature", 0.8),
  field("number", 0.1, { label: "Seats" }),
  field("dropdown", 0.2, { label: "Plan", options: ["Starter", "Growth plan", "Scale"] }),
  field("radio", 0.3, { label: "Pay by", options: ["Card", "Bank transfer"] }),
];

async function saveTemplate(name: string, fields: unknown[]) {
  session.client = owner.client;
  return saveSigningTemplate({
    client_id: clientId, template_id: null, name, title: `${name} order`, document_id: contract, roles: ROLES as never, expires_in_days: 30, remind_every_days: 3,
    fields: fields as never, not_excluded: true,
  });
}
async function send(templateId: number, copies?: { email: string; name?: string }[]) {
  session.client = staff.client;
  const sent = await sendFromTemplate({ client_id: clientId, template_id: templateId, contact_id: contactId, opportunity_id: null, ...(copies && { copies }) });
  if (!sent.ok) throw new Error(sent.error);
  return sent.data;
}
const fieldId = async (requestId: number, kind: string) => ok(await admin.from("signing_fields").select("id").eq("request_id", requestId).eq("kind", kind).single(), "read a field").id;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Choices ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@choices.example" }).select("id"), "connect Gmail");
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Signer", email: "robin@example.com" }).select("id").single(), "make a contact").id;
  owner = await fx.member("owner");
  staff = await fx.member("staff", [clientId]);
  session.client = owner.client;
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText("Order form", { x: 72, y: 700, size: 12 });
  const original = await doc.save();
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: null, opportunity_id: null, class: "contract", mime: "application/pdf", size: original.length });
  if (!begun.ok) throw new Error(begun.error);
  ok(await admin.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, await seal(fromBase64(begun.data.key), original, documentContext(begun.data.id, "contract")), OCTET), "upload");
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  contract = begun.data.id;
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("a template refuses an option too long to print in its box", async () => {
  const saved = await saveTemplate("Tiny", [field("signature", 0.8), field("dropdown", 0.2, { w: 0.03, h: 0.02, label: "Plan", options: ["A very long option that cannot fit"] })]);
  expect(saved).toMatchObject({ ok: false, error: 'An option of "Plan, page 1" is too long to print in its box. Make the box bigger or the option shorter.' });
});

test("number, dropdown and radio fields are checked, filled and stamped; the copies get the sealed copy and only the copy", async () => {
  const saved = await saveTemplate("Order", FIELDS);
  if (!saved.ok) throw new Error(saved.error);
  mail.sent.length = 0;
  const sent = await send(saved.data.template_id, [{ email: "Counsel@Example.com", name: "Lee Counsel" }, { email: "boss@example.com" }]);
  expect(sent).toMatchObject({ emailed: true, copied: true });
  const requestId = sent.request_id;
  expect(ok(await admin.from("signing_copies").select("position, email, name, sent_at").eq("request_id", requestId).order("position"), "read the copies")).toEqual([
    { position: 1, email: "counsel@example.com", name: "Lee Counsel", sent_at: null },
    { position: 2, email: "boss@example.com", name: null, sent_at: null },
  ]);
  const [seats, plan, pay] = [await fieldId(requestId, "number"), await fieldId(requestId, "dropdown"), await fieldId(requestId, "radio")];
  const token = tokenFor("robin@example.com");

  // the server refuses a value that is not a number or not an option, and a required one left empty, before anything is recorded
  for (const [values, error] of [
    [{ [`field-${seats}`]: "1,250", [`field-${plan}`]: "Starter", [`field-${pay}`]: "Card" }, "NUMBER"],
    [{ [`field-${seats}`]: "12", [`field-${plan}`]: "Enterprise", [`field-${pay}`]: "Card" }, "CHOICE"],
    [{ [`field-${seats}`]: "12", [`field-${plan}`]: "Starter", [`field-${pay}`]: "Cash" }, "CHOICE"],
    [{ [`field-${seats}`]: "12", [`field-${plan}`]: "Starter" }, "SG008"],
  ] as const) {
    const refused = await sign(token, values);
    expect([refused.status, await refused.json()], error).toEqual([400, { error }]);
  }
  expect(ok(await admin.from("signing_fields").select("value").in("id", [seats, plan, pay]), "read the values").every((f) => f.value === null)).toBe(true);

  const signed = await sign(token, { [`field-${seats}`]: "-12.5", [`field-${plan}`]: "Growth plan", [`field-${pay}`]: "Bank transfer" });
  expect(signed.status).toBe(200);
  const request = ok(await admin.from("signing_requests").select("status, signed_document_id, signed_sha256").eq("id", requestId).single(), "read the request");
  expect(request.status).toBe("signed");
  const copy = await readSealed(scopedDb(admin, clientId), admin, request.signed_document_id!, null);
  const text = await pdfText(copy);
  for (const value of ["-12.5", "Growth plan", "Bank transfer"]) expect(text, value).toContain(value);
  expect(text).toContain("Field filled: Plan, page 1");
  expect(text).toContain("Copy sent to: Lee Counsel <counsel@example.com> (does not sign)");
  expect(text).toContain("Copy sent to: boss@example.com (does not sign)");
  expect(text).not.toContain("Added to get a copy"); // a copy's events are the request's, never the signer's list

  // each copy recipient got their own link to the sealed copy, marked sent and recorded
  const counsel = mail.sent.filter((m) => m.to === "counsel@example.com");
  expect(counsel).toHaveLength(1);
  expect(counsel[0]!.subject).toBe("Signed copy: Order order");
  expect(counsel[0]!.body).toContain("You do not need to sign anything.");
  expect(counsel[0]!.body).toContain(request.signed_sha256!.replace(/^\\x/, ""));
  const copyToken = tokenOf(counsel[0]!.body);
  expect(copyToken).not.toBe(tokenFor("boss@example.com"));
  expect(ok(await admin.from("signing_copies").select("sent_at").eq("request_id", requestId), "read the copies").every((c) => c.sent_at !== null)).toBe(true);
  const signerIds = ok(await admin.from("signing_signers").select("id").eq("request_id", requestId), "read the signer").map((s) => s.id);
  const kinds = ok(await admin.from("signing_events").select("kind, email").in("signer_id", signerIds).like("kind", "copy_%").order("id"), "read the events");
  expect(kinds.map((e) => `${e.kind}:${e.email}`)).toEqual([
    "copy_added:counsel@example.com", "copy_added:boss@example.com", "copy_sent:counsel@example.com", "copy_sent:boss@example.com",
  ]);
  // the stored email has the link masked, as a signer's
  const stored = ok(await admin.from("messages").select("body").eq("client_id", clientId).eq("kind", "signing_copy"), "read the stored emails");
  expect(stored).toHaveLength(2);
  expect(stored.every((m) => !m.body?.includes(copyToken) && m.body?.includes("[signing link]"))).toBe(true);

  // the copy link serves the sealed copy, byte for byte, and reaches no signing step
  const opened = await documentRoute(new Request(`http://localhost:3100/s/${copyToken}/document`), ctx(copyToken));
  expect(opened.status).toBe(200);
  expect(Buffer.from(await opened.arrayBuffer()).equals(Buffer.from(copy))).toBe(true);
  const step = await consent(copyToken);
  expect(step.status).toBe(404);
  const signStep = await signRoute(form(`/s/${copyToken}/sign`, { consent: "on", method: "typed", name: "Lee Counsel" }), ctx(copyToken));
  expect(signStep.status).toBe(404);
});

test("a copy recipient who signs already is refused before anything is sent", async () => {
  const saved = await saveTemplate("Twice", FIELDS);
  if (!saved.ok) throw new Error(saved.error);
  session.client = staff.client;
  const sent = await sendFromTemplate({ client_id: clientId, template_id: saved.data.template_id, contact_id: contactId, opportunity_id: null, copies: [{ email: "ROBIN@example.com" }] });
  expect(sent).toMatchObject({ ok: false, error: "A signer gets the signed copy already. Remove them from the copies." });
});

test("a later deadline brings an expired request back, on the link the signer already has", async () => {
  const saved = await saveTemplate("Later", FIELDS);
  if (!saved.ok) throw new Error(saved.error);
  mail.sent.length = 0;
  const { request_id: requestId } = await send(saved.data.template_id);
  const token = tokenFor("robin@example.com");
  const { timezone } = ok(await admin.from("clients").select("timezone").eq("id", clientId).single(), "read the client's zone");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  const day = (n: number) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10);
  session.client = staff.client;
  expect(await changeSigningDeadline({ client_id: clientId, request_id: requestId, until: day(0) })).toMatchObject({ ok: false, error: "Choose a day from tomorrow to 60 days from now." });
  expect(await changeSigningDeadline({ client_id: clientId, request_id: requestId, until: day(61) })).toMatchObject({ ok: false, error: "Choose a day from tomorrow to 60 days from now." });

  superuserExec(`update public.signing_signers set expires_at = now() - interval '1 minute' where request_id = ${requestId}`);
  superuserExec("select private.signing_expire()");
  expect(ok(await admin.from("signing_requests").select("status").eq("id", requestId).single(), "read the request").status).toBe("expired");
  expect((await consent(token)).status).toBe(404); // the uniform dead link while it is expired

  const changed = await changeSigningDeadline({ client_id: clientId, request_id: requestId, until: day(5) });
  if (!changed.ok) throw new Error(changed.error);
  const [signer] = ok(await admin.from("signing_signers").select("status, expires_at").eq("request_id", requestId), "read the signer");
  expect(signer).toMatchObject({ status: "sent", expires_at: expect.any(String) });
  expect(Date.parse(signer!.expires_at!)).toBe(Date.parse(changed.data.expires_at));
  expect(ok(await admin.from("signing_requests").select("status").eq("id", requestId).single(), "read the request").status).toBe("sent");
  expect(mail.sent.filter((m) => m.to === "robin@example.com")).toHaveLength(1); // no new email: the link they have works again
  expect((await consent(token)).status).toBe(200);
  const audit = ok(await admin.from("audit_log").select("action").eq("object_id", String(requestId)).eq("action", "signing.deadline_changed"), "read the audit log");
  expect(audit).toHaveLength(1);
});

// ---------------------------------------------------------------- ES-2a fix round 1 (EN995)

const copyRows = async (requestId: number) => ok(await admin.from("signing_copies").select("email, sent_at").eq("request_id", requestId).order("position"), "read the copies");
const copyEvents = async (requestId: number) =>
  ok(await admin.from("signing_events").select("kind, detail").eq("request_id", requestId).like("kind", "copy_%").order("id"), "read the copy events")
    .filter((e) => e.kind !== "copy_added")
    .map((e) => [e.kind, (e.detail as { code?: string }).code ?? null]);

test("ES-2a fix 1 (item 7): a copy email that failed is on the history and goes again with Send the copy again", async () => {
  const saved = await saveTemplate("Retry", [field("signature", 0.8)]);
  if (!saved.ok) throw new Error(saved.error);
  mail.sent.length = 0;
  mail.refuse.add("cc-fail@example.com");
  const { request_id: requestId } = await send(saved.data.template_id, [{ email: "cc-fail@example.com" }, { email: "cc-ok@example.com" }]);
  expect((await sign(tokenFor("robin@example.com"), {})).status).toBe(200);
  expect((await copyRows(requestId)).map((c) => [c.email, !!c.sent_at])).toEqual([["cc-fail@example.com", false], ["cc-ok@example.com", true]]);
  const [failed, went] = await copyEvents(requestId);
  expect([failed![0], went]).toEqual(["copy_not_sent", ["copy_sent", null]]);
  mail.refuse.clear();
  session.client = staff.client;
  expect(await sendCopiesAgain({ client_id: clientId, request_id: requestId })).toEqual({ ok: true, data: { sent: 1, left: 0 } });
  expect((await copyRows(requestId)).every((c) => c.sent_at)).toBe(true);
  expect(mail.sent.filter((m) => m.to === "cc-fail@example.com").map((m) => m.subject)).toEqual([expect.stringMatching(/^Signed copy: /)]);
  expect(mail.sent.filter((m) => m.to === "cc-ok@example.com")).toHaveLength(1); // the one that went is not sent twice
  expect(await sendCopiesAgain({ client_id: clientId, request_id: requestId })).toEqual({ ok: true, data: { sent: 0, left: 0 } });
});

test("ES-2a fix 1 (item 7): with no email sender connected the copy is recorded as not sent (NO_EMAIL_SENDER), and goes once one is", async () => {
  const saved = await saveTemplate("No sender", [field("signature", 0.8)]);
  if (!saved.ok) throw new Error(saved.error);
  mail.sent.length = 0;
  const { request_id: requestId } = await send(saved.data.template_id, [{ email: "cc-later@example.com" }]);
  const token = tokenFor("robin@example.com");
  ok(await admin.from("connections").update({ status: "invalid" }).eq("client_id", clientId).eq("provider", "google").select("id"), "disconnect Gmail");
  try {
    expect((await sign(token, {})).status).toBe(200);
    expect(await copyEvents(requestId)).toEqual([["copy_not_sent", "NO_EMAIL_SENDER"]]);
    session.client = staff.client;
    expect(await sendCopiesAgain({ client_id: clientId, request_id: requestId })).toMatchObject({ ok: false, error: "Connect an email account first" });
  } finally {
    ok(await admin.from("connections").update({ status: "connected" }).eq("client_id", clientId).eq("provider", "google").select("id"), "connect Gmail again");
  }
  expect(await sendCopiesAgain({ client_id: clientId, request_id: requestId })).toEqual({ ok: true, data: { sent: 1, left: 0 } });
  expect(mail.sent.filter((m) => m.to === "cc-later@example.com")).toHaveLength(1);
});

test("ES-2a fix 1 (item 8): Send again keeps the deadline the sender chose, and gives an expired link the request's own days", async () => {
  session.client = owner.client;
  const saved = await saveSigningTemplate({
    client_id: clientId, template_id: null, name: "Twelve days", title: "Twelve days order", document_id: contract, roles: ROLES as never, expires_in_days: 12, remind_every_days: 3,
    fields: [field("signature", 0.8)] as never, not_excluded: true,
  });
  if (!saved.ok) throw new Error(saved.error);
  const { request_id: requestId } = await send(saved.data.template_id);
  const { timezone } = ok(await admin.from("clients").select("timezone").eq("id", clientId).single(), "read the client's zone");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  session.client = staff.client;
  const changed = await changeSigningDeadline({ client_id: clientId, request_id: requestId, until: new Date(Date.parse(today) + 45 * 86_400_000).toISOString().slice(0, 10) });
  if (!changed.ok) throw new Error(changed.error);
  const deadline = async () => Date.parse(ok(await admin.from("signing_signers").select("expires_at").eq("request_id", requestId).single(), "read the signer").expires_at!);
  expect(await sendSigningAgain({ client_id: clientId, request_id: requestId })).toMatchObject({ ok: true });
  expect(await deadline()).toBe(Date.parse(changed.data.expires_at)); // the 45-day deadline survives, never 30 days
  // an expired link: the request's own 12 days from now
  superuserExec(`update public.signing_signers set expires_at = now() - interval '1 minute' where request_id = ${requestId}`);
  superuserExec("select private.signing_expire()");
  const before = Date.now();
  expect(await sendSigningAgain({ client_id: clientId, request_id: requestId })).toMatchObject({ ok: true });
  const after = await deadline();
  expect(after).toBeGreaterThanOrEqual(before + 12 * 86_400_000);
  expect(after).toBeLessThan(before + 12 * 86_400_000 + 10 * 60_000);
});

test("ES-2a fix 1 (item 17): a template send offers each signer the access code too", async () => {
  const saved = await saveTemplate("Coded", [field("signature", 0.8)]);
  if (!saved.ok) throw new Error(saved.error);
  session.client = staff.client;
  for (const identity of [[{ position: 2, check: "email_code" as const }], [{ position: 1, check: "none" as const }, { position: 1, check: "email_code" as const }]]) {
    const refused = await sendFromTemplate({ client_id: clientId, template_id: saved.data.template_id, contact_id: contactId, opportunity_id: null, identity });
    expect(refused).toMatchObject({ ok: false, error: "Choose one identity check for each signer of the template." });
  }
  const bad = await sendFromTemplate({ client_id: clientId, template_id: saved.data.template_id, contact_id: contactId, opportunity_id: null, identity: [{ position: 1, check: "access_code", code: "12" }] });
  expect(bad).toMatchObject({ ok: false, fieldErrors: { identity: "Use 4 to 20 letters or numbers for each access code." } });
  mail.sent.length = 0;
  const sent = await sendFromTemplate({ client_id: clientId, template_id: saved.data.template_id, contact_id: contactId, opportunity_id: null, identity: [{ position: 1, check: "access_code", code: "Gold-4410" }] });
  if (!sent.ok) throw new Error(sent.error);
  expect(mail.sent.some((m) => /gold-?4410/i.test(m.body))).toBe(false); // the sender gives it themselves
  const token = tokenFor("robin@example.com");
  expect((await consent(token)).status).toBe(403); // IDENTITY until the code passes
  const passed = await codeRoute(form(`/s/${token}/code`, { action: "check", code: "gold 4410" }), ctx(token));
  expect([passed.status, await passed.json()]).toEqual([200, { done: "identity" }]);
});
