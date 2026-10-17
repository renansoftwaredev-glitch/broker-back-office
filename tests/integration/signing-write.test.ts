// Write your own document (engine Task 88, EN176), end to end against the local Supabase and its Storage: an owner (signed in, TOTP
// verified) writes a document with a value from the record and signing boxes for two signers, previews it, saves it as a template (the
// server renders the PDF, stores it in the vault and keeps the content); it is sent, the template is changed (version 2), and the request
// sent earlier still signs on the file it was sent with. Email goes to a fake sender.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { decodePDFRawStream, PDFArray, PDFDocument, type PDFRawStream } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "./db";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[], n: 0 }));
vi.mock("@/lib/connectors/email", () => ({
  emailSenderFor: () => ({
    send: async (m: { to: string; subject: string; body: string }) => {
      mail.sent.push(m);
      mail.n += 1;
      return { providerId: `fake-${mail.n}` };
    },
  }),
}));

import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { previewWrittenDocument, saveSigningTemplate, sendFromTemplate } from "@/lib/actions/signing";
import { signingContracts } from "@/lib/data/load";
import { readSealed } from "@/lib/signing/store";
import { scopedDb } from "@/lib/sync/scoped-db";
import { removeListed } from "@/lib/vault/dispose";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let contactId = 0;
let owner: Member;
let staff: Member;

const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const PARTNER = "bo.writer@example.com";
const roles = [
  { position: 1, role: "Client", signer: "contact" as const },
  { position: 2, role: "Partner", signer: { name: "Bo Partner", email: PARTNER } },
];
const content = (closing = "Thank you.") => ({
  blocks: [
    { type: "heading" as const, lines: [[{ text: "Service agreement" }]] },
    { type: "paragraph" as const, lines: [[{ text: "Between us and " }, { merge: "contact.first_name" as const }, { text: "." }], [{ text: closing, italic: true }]] },
    { type: "field" as const, kind: "signature" as const, signer: 1, label: "Your signature", required: true },
    { type: "page_break" as const },
    { type: "field" as const, kind: "signature" as const, signer: 2, label: null, required: true },
    { type: "field" as const, kind: "date_signed" as const, signer: 2, label: null, required: true },
  ],
});
const base = { client_id: 0, template_id: null as number | null, name: "Written", title: "Written agreement", roles, expires_in_days: 30, remind_every_days: 3, not_excluded: true };

const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const tokenFor = (to: string) => tokenOf(mail.sent.findLast((m) => m.to === to)!.body);
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const form = (path: string, fields: Record<string, string>) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", "x-forwarded-for": "203.0.113.7", accept: "application/json" },
  });
};
const sign = async (token: string, name: string) => {
  await consentRoute(form(`/s/${token}/consent`, { consent: "on" }), ctx(token));
  return signRoute(form(`/s/${token}/sign`, { consent: "on", method: "typed", name }), ctx(token));
};
async function drawnText(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  const parts: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)) : [contents];
    for (const stream of streams) {
      const text = new TextDecoder("latin1").decode(decodePDFRawStream(stream as PDFRawStream).decode());
      for (const match of text.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) parts.push(Buffer.from(match[1]!, "hex").toString("latin1"));
    }
  }
  return parts.join("\n");
}
const template = async (id: number) => ok(await admin.from("signing_templates").select("document_id, original_sha256, version, page_count").eq("id", id).single(), "read the template");

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Write ${stamp}`, { connect: false })).id;
  base.client_id = clientId;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@write.example" }).select("id"), "connect Gmail");
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Writer", email: "robin.w@example.com" }).select("id").single(), "make a contact").id;
  owner = await fx.member("owner");
  staff = await fx.member("staff", [clientId]);
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("the preview is the PDF Save would make, with its boxes and values; staff cannot preview", async () => {
  session.client = owner.client;
  const shown = await previewWrittenDocument({ client_id: clientId, title: "Written agreement", roles: ["Client", "Partner"], content: content(), logo: PNG_1x1 });
  if (!shown.ok) throw new Error(shown.error);
  const pdf = new Uint8Array(Buffer.from(shown.data.pdf, "base64"));
  expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
  expect(await drawnText(pdf)).toContain("Service agreement");
  expect(shown.data.fields.map((f) => [f.signer_position, f.kind, f.prefill, f.page])).toEqual([
    [1, "text", "contact.first_name", 1],
    [1, "signature", null, 1],
    [2, "signature", null, 2],
    [2, "date_signed", null, 2],
  ]);
  session.client = staff.client;
  expect(await previewWrittenDocument({ client_id: clientId, title: "Written agreement", roles: ["Client"], content: content() })).toMatchObject({ ok: false, error: "Only owners and admins can do this." });
});

test("a written template is saved, sent, changed to version 2, and the request sent earlier signs on its own file", async () => {
  mail.sent.length = 0;
  session.client = owner.client;
  const saved = await saveSigningTemplate({ ...base, content: content(), logo: PNG_1x1 });
  if (!saved.ok) throw new Error(saved.error);
  const id = saved.data.template_id;
  const v1 = await template(id);
  expect(v1).toMatchObject({ version: 1, page_count: 2 });
  const stored = ok(await admin.from("signing_template_contents").select("content, logo").eq("template_id", id).single(), "read the content");
  expect(stored.content).toEqual(content());
  expect(Buffer.from(stored.logo!.replace(/^\\x/, ""), "hex").toString("base64")).toBe(PNG_1x1);
  // the stored file is the rendered PDF, its hash the template's (the file check every send makes)
  const file = await readSealed(scopedDb(admin, clientId), admin, v1.document_id, owner.id);
  expect(createHash("sha256").update(file).digest("hex")).toBe(v1.original_sha256.replace(/^\\x/, ""));
  expect(await drawnText(file)).toContain("Thank you.");
  const fields = ok(await admin.from("signing_fields").select("signer_position, kind, prefill, label").eq("template_id", id).order("id"), "read the fields");
  expect(fields).toEqual([
    { signer_position: 1, kind: "text", prefill: "contact.first_name", label: "Contact first name" },
    { signer_position: 1, kind: "signature", prefill: null, label: "Your signature" },
    { signer_position: 2, kind: "signature", prefill: null, label: null },
    { signer_position: 2, kind: "date_signed", prefill: null, label: null },
  ]);

  // saved again unchanged: the same file and version
  const again = await saveSigningTemplate({ ...base, template_id: id, content: content(), logo: PNG_1x1 });
  expect(again.ok).toBe(true);
  expect(await template(id)).toEqual(v1);

  // sent (staff send templates), then the template changes
  session.client = staff.client;
  const sent = await sendFromTemplate({ client_id: clientId, template_id: id, contact_id: contactId, opportunity_id: null });
  if (!sent.ok) throw new Error(sent.error);
  session.client = owner.client;
  const changed = await saveSigningTemplate({ ...base, template_id: id, content: content("New closing words.") });
  if (!changed.ok) throw new Error(changed.error);
  const v2 = await template(id);
  expect(v2.version).toBe(2);
  expect(v2.document_id).not.toBe(v1.document_id);
  expect(ok(await admin.from("signing_template_contents").select("logo").eq("template_id", id).single(), "read the logo").logo).toBeNull();

  // the request keeps version 1's file; both sign; the signed copy has the value filled in from the record
  const request = ok(await admin.from("signing_requests").select("original_document_id, original_sha256").eq("id", sent.data.request_id).single(), "read the request");
  expect(request).toEqual({ original_document_id: v1.document_id, original_sha256: v1.original_sha256 });
  expect((await sign(tokenFor("robin.w@example.com"), "Robin Writer")).status).toBe(200);
  expect((await sign(tokenFor(PARTNER), "Bo Partner")).status).toBe(200);
  const done = ok(await admin.from("signing_requests").select("status, signed_document_id").eq("id", sent.data.request_id).single(), "read the request");
  expect(done.status).toBe("signed");
  const copy = await drawnText(await readSealed(scopedDb(admin, clientId), admin, done.signed_document_id!, null));
  for (const text of ["Thank you.", "Robin", "Robin Writer", "Bo Partner"]) expect(copy, text).toContain(text);
  expect(copy).not.toContain("New closing words.");
});

test("a written template is refused in words: a box for a signer it does not have, a signer with no signature box, a logo that is not a PNG, staff", async () => {
  session.client = owner.client;
  const one = [roles[0]!];
  expect(await saveSigningTemplate({ ...base, roles: one, content: content() })).toMatchObject({ ok: false, error: "Choose one of the signers for each field." });
  const noSecond = { blocks: content().blocks.filter((b) => !("signer" in b && b.signer === 2 && b.kind === "signature")) };
  expect(await saveSigningTemplate({ ...base, content: noSecond })).toMatchObject({ ok: false, error: "Each signer needs at least one signature field." });
  expect(await saveSigningTemplate({ ...base, content: content(), logo: Buffer.from("GIF89a not a png").toString("base64") })).toMatchObject({
    ok: false,
    error: "Choose a PNG or JPG logo of 200 KB or less",
  });
  expect(await saveSigningTemplate({ ...base, content: { blocks: [{ type: "paragraph", lines: [[{ text: "SSN 123-45-6789" }]] }, ...content().blocks] } })).toMatchObject({ ok: false });
  session.client = staff.client;
  expect(await saveSigningTemplate({ ...base, content: content() })).toMatchObject({ ok: false, error: "Only owners and admins can do this." });
});

// fix round 1 (I2): a value the record does not have refuses the send in words that work for a written template
test("a written template with the deal's name, sent from a contact with no deal, says how to fix it", async () => {
  session.client = owner.client;
  const saved = await saveSigningTemplate({
    ...base,
    name: "Deal plan",
    roles: [roles[0]!],
    content: { blocks: [{ type: "paragraph", lines: [[{ text: "Plan: " }, { merge: "opportunity.name" }]] }, { type: "field", kind: "signature", signer: 1, label: null, required: true }] },
  });
  if (!saved.ok) throw new Error(saved.error);
  expect(await sendFromTemplate({ client_id: clientId, template_id: saved.data.template_id, contact_id: contactId, opportunity_id: null })).toMatchObject({
    ok: false,
    error: "This document fills in the deal name from the record, and the record has none. Add it to the record first (a deal's values need a send from that deal), or take that value out of the template.",
  });
});

// fix round 1 (I3): written files are not saved contracts, and a refused save leaves no file behind
test("the saved contracts leave out every written version, and a refused save removes the file it stored", async () => {
  session.client = owner.client;
  const files = async () => ok(await admin.from("vault_documents").select("id").eq("client_id", clientId), "list the files").length;
  const saved = await saveSigningTemplate({ ...base, name: "Listed", content: content("One.") });
  if (!saved.ok) throw new Error(saved.error);
  const id = saved.data.template_id;
  const first = (await template(id)).document_id;
  const again = await saveSigningTemplate({ ...base, name: "Listed", template_id: id, content: content("Two.") });
  expect(again.ok).toBe(true);
  const second = (await template(id)).document_id;
  const before = await files();
  const refused = await saveSigningTemplate({ ...base, name: "Listed", template_id: id, content: { blocks: [{ type: "paragraph", lines: [[{ text: "SSN 123-45-", bold: true }, { text: "6789" }]] }, ...content().blocks] } });
  expect(refused).toMatchObject({ ok: false, error: "Sensitive number: store it in the vault" });
  expect(await files()).toBe(before);
  expect((await template(id)).document_id).toBe(second);
  const offered = (await signingContracts(owner.client as never, clientId, true, owner.id)).map((c) => c.id);
  expect(offered).not.toContain(first);
  expect(offered).not.toContain(second);
  // both versions are listed as written files (the list the saved contracts leave out)
  const written = ok(await admin.from("signing_written_files").select("document_id").eq("client_id", clientId), "read the written files").map((w) => w.document_id);
  expect(written).toEqual(expect.arrayContaining([first, second]));
});

// Task 92-11 (C73): the written files are left out in the query, before its limit of 50, so 50 newer written versions never hide older uploads
test("with 60 contracts whose newest 50 are written versions, the 10 uploads under them are still offered", async () => {
  const made = ok(
    await admin
      .from("vault_documents")
      .insert(Array.from({ length: 60 }, () => ({ client_id: clientId, class: "contract", file_name: "contract-1.pdf", mime: "application/pdf", size_bytes: 1, status: "stored", source: "staff", storage_path: `${clientId}/${randomUUID()}` })))
      .select("id"),
    "store 60 contracts",
  )
    .map((d) => d.id)
    .sort((a, b) => b - a);
  const [written, uploads] = [made.slice(0, 50), made.slice(50)];
  ok(await admin.from("signing_written_files").insert(written.map((id) => ({ client_id: clientId, document_id: id }))).select("document_id"), "list 50 as written");
  try {
    const offered = (await signingContracts(owner.client as never, clientId, true, owner.id)).map((c) => c.id);
    expect(offered.filter((id) => made.includes(id))).toEqual(uploads);
  } finally {
    ok(await admin.from("vault_documents").delete().in("id", made).select("id"), "remove the 60 contracts");
  }
});

// Task 92-11 (C72): the nightly sweep (signing-written-sweep, then the daily vault run's removal) takes a superseded written version no
// request uses out of the vault and Storage; the template's current file and a version a request was sent with stay, and still open
test("the nightly sweep removes a superseded written version no request uses, and keeps the current one and one a request was sent with", async () => {
  const exists = async (path: string) => (await admin.storage.from("vault").exists(path)).data === true;
  const file = async (id: number) => (await admin.from("vault_documents").select("status, storage_path").eq("id", id).maybeSingle()).data;
  session.client = owner.client;
  const saved = await saveSigningTemplate({ ...base, name: "Swept", content: content("First.") });
  if (!saved.ok) throw new Error(saved.error);
  const id = saved.data.template_id;
  const v1 = (await template(id)).document_id;
  session.client = staff.client;
  const sent = await sendFromTemplate({ client_id: clientId, template_id: id, contact_id: contactId, opportunity_id: null });
  if (!sent.ok) throw new Error(sent.error);
  session.client = owner.client;
  expect((await saveSigningTemplate({ ...base, name: "Swept", template_id: id, content: content("Second.") })).ok).toBe(true);
  const v2 = (await template(id)).document_id;
  const v2Path = (await file(v2))!.storage_path;
  expect((await saveSigningTemplate({ ...base, name: "Swept", template_id: id, content: content("Third.") })).ok).toBe(true);
  const v3 = (await template(id)).document_id;

  superuserExec("select private.signing_written_sweep()");
  expect(await file(v2)).toBeNull(); // the row, and its key with it
  await removeListed(admin);
  expect(await exists(v2Path)).toBe(false);
  for (const kept of [v1, v3]) {
    const row = await file(kept);
    expect(row?.status, String(kept)).toBe("stored");
    expect(await exists(row!.storage_path), String(kept)).toBe(true);
    expect((await readSealed(scopedDb(admin, clientId), admin, kept, owner.id)).length).toBeGreaterThan(0);
  }
  expect((await sign(tokenFor("robin.w@example.com"), "Robin Writer")).status).toBe(200); // the request sent with version 1 still signs
});
