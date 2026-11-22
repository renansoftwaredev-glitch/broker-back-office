// Documents & Contracts end to end against the local Supabase and its Storage (Task 84a): an owner (signed in, TOTP verified) uploads a
// contract through the vault's own actions and sends it; the email goes to a fake sender (the client's email settings point at a connected
// Gmail account that is never called); the signer link's routes are called as a browser calls them.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PDFDocument, PDFName, PDFNumber, PDFString } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok } from "./db";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[], fail: false }));
vi.mock("@/lib/connectors/email", () => ({
  emailSenderFor: () => ({
    send: async (m: { to: string; subject: string; body: string }) => {
      if (mail.fail) {
        mail.fail = false;
        throw new Error("socket hang up"); // the provider may or may not have taken it
      }
      mail.sent.push(m);
      return { providerId: `fake-${mail.sent.length}` };
    },
  }),
}));

import { GET as documentRoute } from "@/app/(public)/s/[token]/document/route";
import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as paperRoute } from "@/app/(public)/s/[token]/paper/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { POST as viewRoute } from "@/app/(public)/s/[token]/view/route";
import { sendForSignature, sendSigningAgain } from "@/lib/actions/signing";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { newLinkToken } from "@/lib/proposals/token";
import { resolveSigningLink } from "@/lib/signing/link";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let otherClientId = 0;
let contactId = 0;
let owner: Member;
let contract = { id: 0, key: "", path: "" };
let original: Uint8Array;

const OCTET = { contentType: "application/octet-stream" }; // the vault bucket takes sealed files only
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const lastToken = () => tokenOf(mail.sent.at(-1)!.body);
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const form = (path: string, fields: Record<string, string>, json = true) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", "x-forwarded-for": "203.0.113.7, 10.0.0.1", ...(json && { accept: "application/json" }) },
  });
};
const view = (token: string) => viewRoute(form(`/s/${token}/view`, {}), ctx(token));
const consent = (token: string) => consentRoute(form(`/s/${token}/consent`, { consent: "on" }), ctx(token));
const sign = (token: string, fields: Record<string, string> = { name: "Robin Signer", method: "typed" }, json = true) => signRoute(form(`/s/${token}/sign`, fields, json), ctx(token));
const getDocument = (token: string) => documentRoute(new Request(`http://localhost:3100/s/${token}/document`, { headers: { "user-agent": "Integration" } }), ctx(token));
const signerOf = async (token: string) => (await resolveSigningLink(admin, token))!;
const events = async (signerId: number) =>
  ok(await admin.from("signing_events").select("kind, email, ip").eq("signer_id", signerId).order("id"), "read the events");

async function pdf(pages: number, text = "Agreement"): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage().drawText(`${text} page ${i + 1}`, { x: 72, y: 700, size: 12 });
  return doc.save();
}

// The vault's own upload (the vault panel's steps): begin, seal under the row in the "browser", put it at the signed path, finish.
async function upload(bytes: Uint8Array) {
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: null, class: "contract", mime: "application/pdf", size: bytes.length });
  if (!begun.ok) throw new Error(begun.error);
  const sealed = await seal(fromBase64(begun.data.key), bytes, documentContext(begun.data.id, "contract"));
  ok(await admin.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, sealed, OCTET), "upload the sealed file");
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  return { id: begun.data.id, key: begun.data.key, path: begun.data.path };
}

const send = (documentId: number, over: Record<string, unknown> = {}) =>
  sendForSignature({ client_id: clientId, contact_id: contactId, opportunity_id: null, title: "Service agreement", source: "upload", document_id: documentId, expires_in_days: 30, remind_every_days: 3, not_excluded: true, ...over });

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Bakery ${stamp}`, { connect: false })).id;
  otherClientId = (await fx.client(`Sign Other ${stamp}`, { connect: false })).id;
  for (const id of [clientId, otherClientId]) {
    ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
    ok(await admin.from("connections").insert({ client_id: id, provider: "google", status: "connected", account_ref: "office@bakery.example" }).select("id"), "connect Gmail");
  }
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Signer", email: "robin@example.com" }).select("id").single(), "make a contact").id;
  owner = await fx.member("owner");
  session.client = owner.client;
  original = await pdf(2);
  contract = await upload(original);
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").in("client_id", [clientId, otherClientId]), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("sending emails one link and the stored message has no token", async () => {
  mail.sent.length = 0;
  const sent = await send(contract.id);
  expect(sent).toEqual({ ok: true, data: { request_id: expect.any(Number), emailed: true, copied: true } }); // Task ES-2a (item 10): no copies asked for, so none failed
  expect(mail.sent).toHaveLength(1);
  expect(mail.sent[0]!.to).toBe("robin@example.com");
  expect(mail.sent[0]!.body).toContain('"Ask for paper instead"');
  const token = lastToken();
  expect(token).toHaveLength(43);
  const stored = ok(await admin.from("messages").select("status, kind, body").eq("client_id", clientId).eq("kind", "signing_request"), "read the message");
  expect(stored).toHaveLength(1);
  expect(stored[0]!.status).toBe("sent");
  expect(stored[0]!.body).toContain("[signing link]");
  expect(stored[0]!.body).not.toContain(token);
  expect(fx.automationEvents({ id: clientId }, "document.sent")).toBe(1);
});

test("a staff upload is checked and hashed before sending and the bytes never leave the action", async () => {
  const sent = await send(contract.id);
  if (!sent.ok) throw new Error(sent.error);
  expect(Object.keys(sent.data).sort()).toEqual(["copied", "emailed", "request_id"]);
  const row = ok(await admin.from("signing_requests").select("original_sha256, page_count, original_document_id, source").eq("id", sent.data.request_id).single(), "read the request");
  expect(row).toEqual({ original_sha256: `\\x${sha256(original)}`, page_count: 2, original_document_id: contract.id, source: "upload" });
  const broken = await upload(new TextEncoder().encode("%PDF-1.7\nnot really a pdf"));
  expect(await send(broken.id)).toEqual({ ok: false, error: "Use a PDF of 100 pages or fewer, under 10 MB, that is not password-protected." });
  const statement = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: null, class: "bank_statement", mime: "application/pdf", size: 10 });
  if (!statement.ok) throw new Error(statement.error);
  expect(await send(statement.data.id)).toEqual({ ok: false, error: "Choose a PDF saved as a contract for this client." });
  expect(await send(contract.id, { not_excluded: false })).toEqual({ ok: false, error: "Confirm the document is not one that cannot be signed electronically." });
  // a typed document goes through the vault's own upload path
  const typed = await send(0, { source: "text", document_id: undefined, body: "1. The work.\n2. The price." });
  if (!typed.ok) throw new Error(typed.error);
  const doc = ok(await admin.from("signing_requests").select("vault_documents!signing_requests_client_id_original_document_id_fkey(class, source, status)").eq("id", typed.data.request_id).single(), "read the typed document");
  expect(doc).toEqual({ vault_documents: { class: "contract", source: "staff", status: "stored" } });
});

test("view, consent and sign store a signed PDF whose hash matches and start Document signed", async () => {
  await send(contract.id);
  const token = lastToken();
  expect((await view(token)).status).toBe(200);
  expect((await getDocument(token)).status).toBe(200);
  expect(await (await consent(token)).json()).toEqual({ done: "consented" });
  const signed = await sign(token);
  expect(await signed.json()).toEqual({ done: "signed" });
  const link = await signerOf(token);
  expect(link.mode).toBe("copy");
  const copy = await getDocument(token);
  expect(copy.status).toBe(200);
  expect(copy.headers.get("content-type")).toBe("application/pdf");
  const bytes = new Uint8Array(await copy.arrayBuffer());
  expect(sha256(bytes)).toBe(link.signedSha256);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(4); // 2 pages, a signature page, a certificate
  expect(fx.automationEvents({ id: clientId }, "document.signed")).toBe(1);
  expect((await events(link.signerId)).map((e) => e.kind)).toEqual(["sent", "email_sent", "viewed", "opened", "consented", "signed", "email_sent", "downloaded"]);
  expect((await events(link.signerId)).find((e) => e.kind === "viewed")!.ip).toBe("203.0.113.7");
  expect(mail.sent.at(-1)!.subject).toBe("Signed: Service agreement");
  expect(mail.sent.at(-1)!.body).toContain(link.signedSha256!);
  // a second post finds the link in copy mode
  expect((await sign(token)).status).toBe(409);
});

test("a no-JS form post with consent signs in one request", async () => {
  await send(contract.id);
  const token = lastToken();
  const answer = await sign(token, { consent: "on", name: "Robin Signer", method: "typed" }, false);
  expect(answer.status).toBe(303);
  expect(answer.headers.get("location")).toBe(`/s/${token}?done=signed`);
  const link = await signerOf(token);
  expect(link.mode).toBe("copy");
  expect((await events(link.signerId)).map((e) => e.kind).slice(2, 5)).toEqual(["viewed", "consented", "signed"]);
  // without the box ticked nothing is signed
  await send(contract.id);
  const other = lastToken();
  const refused = await sign(other, { name: "Robin Signer", method: "typed" }, false);
  expect(refused.headers.get("location")).toBe(`/s/${other}?error=SG003`);
  expect((await signerOf(other)).mode).toBe("open");
});

test("a changed original is refused at signing (SG004)", async () => {
  const own = await upload(await pdf(1));
  await send(own.id);
  const token = lastToken();
  // the same row's key and context, other bytes: it opens, but its hash is not the one sent
  const swapped = await seal(fromBase64(own.key), await pdf(1, "Changed"), documentContext(own.id, "contract"));
  ok(await admin.storage.from("vault").update(own.path, swapped, OCTET), "change the stored original");
  const answer = await sign(token, { consent: "on", name: "Robin Signer", method: "typed" });
  expect(answer.status).toBe(409);
  expect(await answer.json()).toEqual({ error: "SG004" });
  expect((await signerOf(token)).mode).toBe("open");
});

test("a tampered signed file is refused on download and audited", async () => {
  await send(contract.id);
  const token = lastToken();
  await sign(token, { consent: "on", name: "Robin Signer", method: "typed" });
  const link = await signerOf(token);
  const doc = ok(await admin.from("vault_documents").select("storage_path").eq("id", link.signedDocumentId!).single(), "read the copy");
  ok(await admin.storage.from("vault").update(doc.storage_path, new Uint8Array([1, 2, 3, 4]), OCTET), "change the signed copy");
  const answer = await getDocument(token);
  expect(answer.status).toBe(409);
  expect(await answer.text()).toBe(`This file has changed since it was signed. Contact Sign Bakery ${stamp}.`);
  expect((await events(link.signerId)).some((e) => e.kind === "tamper_detected")).toBe(true);
  const audit = ok(await admin.from("audit_log").select("action, object_id").eq("client_id", clientId).eq("action", "signing.tamper_detected"), "read the audit");
  expect(audit).toEqual([{ action: "signing.tamper_detected", object_id: String(link.requestId) }]);
});

test("downloads record one event per hour", async () => {
  await send(contract.id);
  const token = lastToken();
  await sign(token, { consent: "on", name: "Robin Signer", method: "typed" });
  for (let i = 0; i < 3; i += 1) expect((await getDocument(token)).status).toBe(200);
  const link = await signerOf(token);
  expect((await events(link.signerId)).filter((e) => e.kind === "downloaded")).toHaveLength(1);
});

test("sending again kills the old link", async () => {
  const sent = await send(contract.id);
  if (!sent.ok) throw new Error(sent.error);
  const old = lastToken();
  expect(await sendSigningAgain({ client_id: clientId, request_id: sent.data.request_id })).toEqual({ ok: true, data: { emailed: true } });
  const fresh = lastToken();
  expect(fresh).not.toBe(old);
  expect((await view(old)).status).toBe(404);
  expect((await view(fresh)).status).toBe(200);
});

test("Send again uses the contact's current email and records it", async () => {
  const sent = await send(contract.id);
  if (!sent.ok) throw new Error(sent.error);
  ok(await admin.from("contacts").update({ email: "robin.new@example.com" }).eq("id", contactId).select("id"), "change the email");
  try {
    await sendSigningAgain({ client_id: clientId, request_id: sent.data.request_id });
    expect(mail.sent.at(-1)!.to).toBe("robin.new@example.com");
    const link = await signerOf(lastToken());
    expect(link.email).toBe("robin.new@example.com");
    expect((await events(link.signerId)).filter((e) => e.kind === "sent").map((e) => e.email)).toEqual(["robin@example.com", "robin.new@example.com"]);
  } finally {
    ok(await admin.from("contacts").update({ email: "robin@example.com" }).eq("id", contactId).select("id"), "restore the email");
  }
});

test("asking for paper stops reminders and alerts the sender", async () => {
  const sent = await send(contract.id);
  if (!sent.ok) throw new Error(sent.error);
  const token = lastToken();
  const link = await signerOf(token);
  const answer = await paperRoute(form(`/s/${token}/paper`, {}, false), ctx(token));
  expect(answer.status).toBe(200);
  expect(await answer.text()).toContain("will send you the document on paper");
  expect(await resolveSigningLink(admin, token)).toBeNull();
  ok(await admin.from("signing_signers").update({ last_reminded_at: null }).eq("id", link.signerId).select("id"), "make it look due");
  ok(await admin.from("signing_requests").update({ sent_at: new Date(Date.now() - 5 * 86_400_000).toISOString() }).eq("id", link.requestId).select("id"), "age it");
  const due = ok(await admin.rpc("signing_due_reminders", { p_limit: 1000 }), "claim reminders");
  expect(due.some((d) => d.signer_id === link.signerId)).toBe(false);
  const alerts = ok(await admin.from("notifications").select("user_id, link").eq("engine_key", `signing:${link.requestId}:paper`), "read the alert");
  expect(alerts).toEqual([{ user_id: owner.id, link: `/clients/${clientId}/documents/${link.requestId}` }]); // Task 84b fix round 1 (M4)
});

test("a link of a Deleted client is not found", async () => {
  const other = ok(await admin.from("contacts").insert({ client_id: otherClientId, first_name: "Sam", email: "sam@example.com" }).select("id").single(), "make a contact").id;
  // a request of the other client, written as signing_create would, with a known token
  const { token, hash } = newLinkToken();
  const own = ok(
    await admin
      .from("vault_documents")
      .insert({ client_id: otherClientId, class: "contract", file_name: "contract-1.pdf", mime: "application/pdf", size_bytes: 1, status: "stored", source: "staff", storage_path: `${otherClientId}/${randomUUID()}` })
      .select("id")
      .single(),
    "make a contract",
  ).id;
  const request = ok(
    await admin.from("signing_requests").insert({ client_id: otherClientId, contact_id: other, title: "Lease", source: "upload", original_document_id: own, original_sha256: `\\x${"0".repeat(64)}`, page_count: 1 }).select("id").single(),
    "make a request",
  ).id;
  ok(await admin.from("signing_signers").insert({ client_id: otherClientId, request_id: request, email: "sam@example.com", token_hash: hash, expires_at: new Date(Date.now() + 86_400_000).toISOString() }).select("id"), "make a signer");
  expect(await resolveSigningLink(admin, token)).not.toBeNull();
  ok(await admin.from("clients").update({ deleted_at: new Date().toISOString(), deleted_from_status: "active", status: "archived" }).eq("id", otherClientId).select("id"), "delete the client");
  expect(await resolveSigningLink(admin, token)).toBeNull();
  expect((await view(token)).status).toBe(404);
  expect((await getDocument(token)).status).toBe(404);
  expect(await events((await admin.from("signing_signers").select("id").eq("token_hash", hash).single()).data!.id)).toEqual([]);
});

// Review I4: a send whose outcome is lost (the provider may have taken it) is never sent again by the system.
test("a lost send outcome stays unknown and is not made due again", async () => {
  mail.fail = true;
  const sent = await send(contract.id);
  expect(sent).toEqual({ ok: true, data: { request_id: expect.any(Number), emailed: false, copied: true } });
  if (!sent.ok) return;
  const signer = ok(await admin.from("signing_signers").select("id").eq("request_id", sent.data.request_id).single(), "read the signer");
  const messages = ok(await admin.from("messages").select("status").eq("client_id", clientId).eq("kind", "signing_request").order("id", { ascending: false }).limit(1), "read the message");
  expect(messages[0]!.status).toBe("unknown");
  expect((await events(signer.id)).map((e) => e.kind)).toEqual(["sent", "email_unknown"]); // Task 84b (N2): the page says it is not known
  ok(await admin.from("signing_requests").update({ sent_at: new Date(Date.now() - 5 * 86_400_000).toISOString() }).eq("id", sent.data.request_id).select("id"), "age it");
  const due = ok(await admin.rpc("signing_due_reminders", { p_limit: 1000 }), "claim reminders");
  expect(due.some((d) => d.signer_id === signer.id)).toBe(false);
});

// Review M5: a file the signing step could not prepare is refused when it is sent, not when the signer presses Sign.
test("a PDF that cannot be prepared for signing is refused when it is sent", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const field = doc.getForm().createTextField("orphan");
  field.addToPage(page, { x: 72, y: 600 });
  // a field whose widget list is not a list: the file opens and passes the checks, but flattening it fails
  field.acroField.dict.set(PDFName.of("Kids"), PDFNumber.of(3));
  const broken = await upload(await doc.save({ updateFieldAppearances: false }));
  const before = ok(await admin.from("signing_requests").select("id", { count: "exact", head: false }).eq("client_id", clientId), "count the requests").length;
  expect(await send(broken.id)).toEqual({ ok: false, error: "This PDF could not be prepared for signing. Print it to PDF first, then upload it again." });
  expect(ok(await admin.from("signing_requests").select("id").eq("client_id", clientId), "count the requests").length).toBe(before);
});

// Task 92-2 (C71): the signer's browser shows the original, so a PDF that runs a script when it opens is refused when it is sent, in words.
test("a PDF with a script is refused when it is sent", async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj({ S: "JavaScript", JS: PDFString.of("app.alert(1)") }));
  const scripted = await upload(await doc.save());
  expect(await send(scripted.id)).toEqual({ ok: false, error: "This PDF has scripts, actions or attached files. Print it to PDF first, then upload it again." });
});

// Review C1: only the server issues a link; a member's own session cannot set a token hash on a signer.
test("a link made by a member's own hash does not resolve", async () => {
  const sent = await send(contract.id);
  if (!sent.ok) throw new Error(sent.error);
  const signer = ok(await admin.from("signing_signers").select("id").eq("request_id", sent.data.request_id).single(), "read the signer");
  const { token, hash } = newLinkToken();
  const issued = await owner.client.rpc("signing_issue_token" as never, { p_client_id: clientId, p_signer_id: signer.id, p_email: "x@example.com", p_token_hash: hash, p_expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString() } as never);
  expect(issued.error?.code).toBe("42501");
  const written = await owner.client.from("signing_signers").update({ token_hash: hash } as never).eq("id", signer.id).select("id");
  expect(written.data ?? []).toEqual([]);
  expect(await resolveSigningLink(admin, token)).toBeNull();
});
