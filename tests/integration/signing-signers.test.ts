// Documents & Contracts with several signers (engine Task 85a) end to end against the local Supabase and its Storage: an owner (signed in,
// TOTP verified) sends one PDF to the contact and then a partner; each signs on their own link in turn; a decline, a void and a paper request
// stop the request for everyone and tell those who had a link; a host runs in-person signing. Email goes to a fake sender.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PDFDocument, PDFName, PDFStream } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok } from "./db";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; body: string }[], n: 0 }));
vi.mock("@/lib/connectors/email", () => ({
  emailSenderFor: () => ({
    send: async (m: { to: string; subject: string; body: string }) => {
      mail.sent.push(m);
      mail.n += 1; // provider ids stay unique across tests (the list is emptied per test)
      return { providerId: `fake-${mail.n}` };
    },
  }),
}));

import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as declineRoute } from "@/app/(public)/s/[token]/decline/route";
import { GET as documentRoute } from "@/app/(public)/s/[token]/document/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { POST as viewRoute } from "@/app/(public)/s/[token]/view/route";
import { sendForSignature, startInPerson, voidSigning } from "@/lib/actions/signing";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { resolveSigningLink } from "@/lib/signing/link";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let contactId = 0;
let owner: Member;
let contract = 0;

const OCTET = { contentType: "application/octet-stream" };
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const PARTNER = "bo.partner@example.com";
const THIRD = "cy.third@example.com";
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const mailTo = (to: string, subject: RegExp) => mail.sent.filter((m) => m.to === to && subject.test(m.subject));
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
const view = (token: string) => viewRoute(form(`/s/${token}/view`, {}), ctx(token));
const consent = (token: string) => consentRoute(form(`/s/${token}/consent`, { consent: "on" }), ctx(token));
const sign = (token: string, fields: Record<string, string>) => signRoute(form(`/s/${token}/sign`, { consent: "on", ...fields }), ctx(token));
const decline = (token: string, reason = "") => declineRoute(form(`/s/${token}/decline`, { reason }), ctx(token));
const getDocument = (token: string) => documentRoute(new Request(`http://localhost:3100/s/${token}/document`, { headers: { "user-agent": "Integration" } }), ctx(token));
const signers = async (requestId: number) =>
  ok(await admin.from("signing_signers").select("id, position, status, signed_name, method, signature_document_id, token_hash").eq("request_id", requestId).order("position"), "read the signers");

async function pdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Agreement page 1", { x: 72, y: 700, size: 12 });
  return doc.save();
}

const send = async (people: { position: number; role: string; signer: "contact" | { name: string; email: string } | { user_id: string } }[]) => {
  const sent = await sendForSignature({
    client_id: clientId,
    contact_id: contactId,
    opportunity_id: null,
    title: "Partnership agreement",
    source: "upload",
    document_id: contract,
    expires_in_days: 30,
    remind_every_days: 3,
    not_excluded: true,
    signers: people,
  });
  if (!sent.ok) throw new Error(sent.error);
  return sent.data.request_id;
};
const contactAndPartner = [
  { position: 1, role: "Client", signer: "contact" as const },
  { position: 2, role: "Partner", signer: { name: "Bo Partner", email: PARTNER } },
];

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Multi Sign ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@multi.example" }).select("id"), "connect Gmail");
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Signer", email: "robin@example.com" }).select("id").single(), "make a contact").id;
  owner = await fx.member("owner");
  session.client = owner.client;
  // the contract, through the vault's own upload (an owner holds the vault power, so it may be sent more than once)
  const bytes = await pdf();
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: null, class: "contract", mime: "application/pdf", size: bytes.length });
  if (!begun.ok) throw new Error(begun.error);
  ok(await admin.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, await seal(fromBase64(begun.data.key), bytes, documentContext(begun.data.id, "contract")), OCTET), "upload");
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  contract = begun.data.id;
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("two signers sign in order and both get the signed copy", async () => {
  mail.sent.length = 0;
  const requestId = await send(contactAndPartner);
  expect(mail.sent.map((m) => m.to)).toEqual(["robin@example.com"]); // the partner waits
  const first = tokenFor("robin@example.com");
  expect((await view(first)).status).toBe(200);
  expect((await sign(first, { name: "Robin Signer", method: "typed" })).status).toBe(200);

  // the partner's turn: their own email and link; the first link now says how far it got and serves the original
  expect(mailTo(PARTNER, /^Your turn to sign/)).toHaveLength(1);
  const between = (await resolveSigningLink(admin, first))!;
  expect([between.mode, between.signedCount, between.signerCount]).toEqual(["between", 1, 2]);
  const original = await getDocument(first);
  expect(createHash("sha256").update(Buffer.from(await original.arrayBuffer())).digest("hex")).toBe(between.originalSha256);
  const request = async () => ok(await admin.from("signing_requests").select("status, signed_document_id").eq("id", requestId).single(), "read the request");
  expect((await request()).status).toBe("partly_signed");
  expect(fx.automationEvents({ id: clientId }, "document.signed")).toBe(0);

  const second = tokenFor(PARTNER);
  expect((await sign(second, { name: "Bo Partner", method: "typed" })).status).toBe(200);
  expect((await request()).status).toBe("signed");
  expect(fx.automationEvents({ id: clientId }, "document.signed")).toBe(1);
  // both get the signed copy; the first signer's email carries a fresh link to it (EN152), which opens the signed file
  const copies = mail.sent.filter((m) => m.subject === "Signed: Partnership agreement");
  expect(copies.map((m) => m.to).sort()).toEqual([PARTNER, "robin@example.com"].sort());
  const fresh = tokenOf(copies.find((m) => m.to === "robin@example.com")!.body);
  expect(fresh).not.toBe(first);
  const copy = (await resolveSigningLink(admin, fresh))!;
  expect(copy.mode).toBe("copy");
  // fix round 1 (I2): the first signer's page says when they signed, not when the last one did
  const [one, two] = await signers(requestId);
  const at = async (id: number) => ok(await admin.from("signing_signers").select("signed_at").eq("id", id).single(), "read the time").signed_at!;
  expect(Date.parse(copy.signerSignedAt!)).toBe(Date.parse(await at(one!.id)));
  expect(Date.parse(copy.signerSignedAt!)).toBeLessThan(Date.parse(await at(two!.id)));
  expect(await resolveSigningLink(admin, first)).toBeNull();
  const signed = await getDocument(fresh);
  expect(signed.status).toBe(200);
  const doc = await PDFDocument.load(new Uint8Array(await signed.arrayBuffer()));
  expect(doc.getPageCount()).toBeGreaterThanOrEqual(3); // the page, one signature page for both, the certificate
  expect(mail.sent.every((m) => !/\b(?:legally|binding)\b/i.test(m.body))).toBe(true);
});

test("a drawn first signature reaches the final PDF", async () => {
  mail.sent.length = 0;
  const requestId = await send(contactAndPartner);
  expect((await sign(tokenFor("robin@example.com"), { name: "Robin Signer", method: "drawn", signature: PNG })).status).toBe(200);
  const [one] = await signers(requestId);
  expect(one!.method).toBe("drawn");
  const png = ok(await admin.from("vault_documents").select("mime, status, class, source").eq("id", one!.signature_document_id!).single(), "read the drawing");
  expect(png).toEqual({ mime: "image/png", status: "stored", class: "contract", source: "signing" });
  expect((await sign(tokenFor(PARTNER), { name: "Bo Partner", method: "typed" })).status).toBe(200);
  const copy = mail.sent.findLast((m) => m.to === PARTNER && m.subject.startsWith("Signed:"))!;
  const doc = await PDFDocument.load(new Uint8Array(await (await getDocument(tokenOf(copy.body))).arrayBuffer()));
  // one drawn image (its transparency mask, a second image object, is not counted)
  const images = [...doc.context.enumerateIndirectObjects()].filter(([, o]) => o instanceof PDFStream && o.dict.get(PDFName.of("Subtype"))?.toString() === "/Image");
  const masks = new Set(images.map(([, o]) => (o as PDFStream).dict.get(PDFName.of("SMask"))?.toString()).filter(Boolean));
  expect(images.filter(([ref]) => !masks.has(ref.toString()))).toHaveLength(1);
});

test("a decline stops the request and tells earlier signers", async () => {
  mail.sent.length = 0;
  const requestId = await send(contactAndPartner);
  const first = tokenFor("robin@example.com");
  expect((await sign(first, { name: "Robin Signer", method: "typed" })).status).toBe(200);
  const second = tokenFor(PARTNER);
  const answer = await decline(second, "The price changed");
  expect(answer.status).toBe(200);
  expect(await answer.json()).toEqual({ done: "declined" });
  const request = ok(await admin.from("signing_requests").select("status").eq("id", requestId).single(), "read the request");
  expect(request.status).toBe("declined");
  expect((await signers(requestId)).map((s) => s.status)).toEqual(["signed", "declined"]);
  expect(mailTo("robin@example.com", /^Cancelled:/)).toHaveLength(1);
  expect(mailTo(PARTNER, /^Cancelled:/)).toHaveLength(0); // the one who declined is not told their own decline
  expect(await resolveSigningLink(admin, first)).toBeNull();
  expect(await resolveSigningLink(admin, second)).toBeNull();
  expect(fx.automationEvents({ id: clientId }, "document.declined")).toBeGreaterThanOrEqual(1);
  const alert = ok(await admin.from("notifications").select("text").eq("client_id", clientId).eq("engine_key", `signing:${requestId}:declined`), "read the alert");
  expect(alert).toHaveLength(1);
  // a reason over 500 characters is refused in words
  const again = await send(contactAndPartner);
  expect((await decline(tokenFor("robin@example.com"), "x".repeat(501))).status).toBe(400);
  expect((await signers(again))[0]!.status).toBe("sent");
});

test("void tells everyone who had a link", async () => {
  mail.sent.length = 0;
  const requestId = await send([...contactAndPartner, { position: 3, role: "Witness", signer: { name: "Cy Third", email: THIRD } }]);
  expect((await sign(tokenFor("robin@example.com"), { name: "Robin Signer", method: "typed" })).status).toBe(200);
  const voided = await voidSigning({ client_id: clientId, request_id: requestId, reason: "Wrong price" });
  expect(voided).toEqual({ ok: true, data: { told: 2 } });
  expect(mailTo("robin@example.com", /^Cancelled:/)).toHaveLength(1);
  expect(mailTo(PARTNER, /^Cancelled:/)).toHaveLength(1);
  expect(mail.sent.filter((m) => m.to === THIRD)).toHaveLength(0); // never had a link
  expect((await signers(requestId)).map((s) => `${s.status}:${s.token_hash === null}`)).toEqual(["signed:true", "voided:true", "voided:true"]);
  expect(await voidSigning({ client_id: clientId, request_id: requestId, reason: "Again" })).toEqual({ ok: false, error: "This document can no longer be signed." });
});

test("in-person signing completes without an email link", async () => {
  mail.sent.length = 0;
  const requestId = await send(contactAndPartner);
  const emailed = tokenFor("robin@example.com");
  const [one] = await signers(requestId);
  const started = await startInPerson({ client_id: clientId, signer_id: one!.id });
  if (!started.ok) throw new Error(started.error);
  const token = /^\/s\/([A-Za-z0-9_-]{43})$/.exec(started.data.path)?.[1] ?? "";
  expect(token).not.toBe(emailed);
  expect(mail.sent).toHaveLength(1); // nothing new is emailed
  const link = (await resolveSigningLink(admin, token))!;
  expect(link.inPerson?.host).toBe(owner.id);
  expect(await resolveSigningLink(admin, emailed)).toBeNull(); // only the device in hand signs while the session lasts
  expect((await view(token)).status).toBe(200);
  expect((await consent(token)).status).toBe(200);
  expect((await sign(token, { name: "Robin Signer", method: "typed" })).status).toBe(200);
  const events = ok(await admin.from("signing_events").select("kind, detail").eq("signer_id", one!.id).in("kind", ["viewed", "consented", "signed"]).order("id"), "read the events");
  expect(events.map((e) => `${e.kind}:${(e.detail as { in_person?: boolean; host?: string }).in_person}:${(e.detail as { host?: string }).host === owner.id}`)).toEqual([
    "viewed:true:true",
    "consented:true:true",
    "signed:true:true",
  ]);
  expect(await resolveSigningLink(admin, token)).toBeNull(); // one use
  expect((await resolveSigningLink(admin, emailed))?.mode).toBe("between"); // the signer's own link shows how far it got
  expect(mailTo(PARTNER, /^Your turn to sign/)).toHaveLength(1);
  // a member signer signs only from their own link
  const member = await send([{ position: 1, role: "Countersigner", signer: { user_id: owner.id } }]);
  const [own] = await signers(member);
  expect(await startInPerson({ client_id: clientId, signer_id: own!.id })).toEqual({ ok: false, error: "A team member signs from their own email link." });
});

// fix round 1 (M6): when the signed copy cannot be made after the last signer's drawing was stored, that drawing is removed again
test("a failed signed copy leaves no drawing behind", async () => {
  mail.sent.length = 0;
  const requestId = await send(contactAndPartner);
  expect((await sign(tokenFor("robin@example.com"), { name: "Robin Signer", method: "drawn", signature: PNG })).status).toBe(200);
  const [one] = await signers(requestId);
  const drawing = ok(await admin.from("vault_documents").select("storage_path").eq("id", one!.signature_document_id!).single(), "find the first drawing");
  ok(await admin.storage.from("vault").update(drawing.storage_path, new Uint8Array([1, 2, 3]), { contentType: "application/octet-stream" }), "change the first drawing");
  const pending = async () =>
    (await admin.from("vault_documents").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("status", "pending").eq("source", "signing")).count;
  const before = await pending();
  expect((await sign(tokenFor(PARTNER), { name: "Bo Partner", method: "drawn", signature: PNG })).status).toBe(500);
  expect(await pending()).toBe(before);
  expect((await signers(requestId))[1]!.status).not.toBe("signed");
});
