// Signing hand-off (Task 87, EN175) end to end against the local Supabase and its Storage: the signer whose turn it is hands their place
// to another person from their link (the old link dies at once, the new person gets their own link by email, signs, and the certificate
// prints the hand-off); the sender replaces a signer (Replace signer); refusals answer in words. Email goes to a fake sender.
import { randomBytes, randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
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

import { POST as handOffRoute } from "@/app/(public)/s/[token]/hand-off/route";
import { GET as documentRoute } from "@/app/(public)/s/[token]/document/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { POST as viewRoute } from "@/app/(public)/s/[token]/view/route";
import { replaceSigner, sendForSignature } from "@/lib/actions/signing";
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
const ROBIN = "robin@example.com";
const JO = "jo.lane@example.com";
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const tokenFor = (to: string) => tokenOf(mail.sent.findLast((m) => m.to === to)!.body);
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const form = (path: string, fields: Record<string, string>, json = true) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
      "user-agent": "Integration",
      "x-forwarded-for": "203.0.113.7",
      ...(json && { accept: "application/json" }),
    },
  });
};
const handOff = (token: string, fields: Record<string, string>, json = true) => handOffRoute(form(`/s/${token}/hand-off`, fields, json), ctx(token));
const sign = (token: string, name: string) => signRoute(form(`/s/${token}/sign`, { consent: "on", name, method: "typed" }), ctx(token));
const view = (token: string) => viewRoute(form(`/s/${token}/view`, {}), ctx(token));
const signers = async (requestId: number) =>
  ok(await admin.from("signing_signers").select("id, position, name, email, status, contact_id").eq("request_id", requestId).order("position"), "read the signers");

async function pdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Agreement page 1", { x: 72, y: 700, size: 12 });
  return doc.save();
}

// Every text drawn in a PDF, as the hex pdf-lib writes for a standard font, from its compressed content streams.
function drawnHex(doc: PDFDocument): string {
  return [...doc.context.enumerateIndirectObjects()]
    .flatMap(([, o]) => (o instanceof PDFRawStream && o.dict.get(PDFName.of("Filter"))?.toString() === "/FlateDecode" ? [inflateSync(o.contents).toString("latin1")] : []))
    .join("\n")
    .toUpperCase();
}
const hexOf = (text: string) => Buffer.from(text, "latin1").toString("hex").toUpperCase();

const send = async (people?: { position: number; role: string; signer: "contact" | { name: string; email: string } }[]) => {
  const sent = await sendForSignature({
    client_id: clientId,
    contact_id: contactId,
    opportunity_id: null,
    title: "Service agreement",
    source: "upload",
    document_id: contract,
    expires_in_days: 30,
    remind_every_days: 3,
    not_excluded: true,
    ...(people && { signers: people }),
  });
  if (!sent.ok) throw new Error(sent.error);
  return sent.data.request_id;
};

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Hand Off ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@handoff.example" }).select("id"), "connect Gmail");
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Signer", email: ROBIN }).select("id").single(), "make a contact").id;
  owner = await fx.member("owner");
  session.client = owner.client;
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

test("the signer hands it on: their link dies, the new person signs on their own link, and the certificate shows the hand-off", async () => {
  mail.sent.length = 0;
  const requestId = await send();
  const robin = tokenFor(ROBIN);
  expect((await view(robin)).status).toBe(200);
  const answer = await handOff(robin, { name: "Jo Lane", email: JO, reason: "Jo signs contracts for our company" });
  expect(answer.status).toBe(200);
  expect(await answer.json()).toEqual({ done: "handed_off", emailed: true });
  expect(await resolveSigningLink(admin, robin)).toBeNull(); // dead at once

  const email = mail.sent.findLast((m) => m.to === JO)!;
  expect(email.subject).toBe("Please sign: Service agreement");
  expect(email.body).toContain("Robin Signer passed it on to you to sign.");
  expect(email.body).not.toContain("Jo signs contracts"); // the reason is never put in an email
  const [place] = await signers(requestId);
  expect(place).toMatchObject({ position: 1, name: "Jo Lane", email: JO, status: "sent", contact_id: null });

  const jo = tokenFor(JO);
  expect((await sign(jo, "Jo Lane")).status).toBe(200);
  const request = ok(await admin.from("signing_requests").select("status").eq("id", requestId).single(), "read the request");
  expect(request.status).toBe("signed");
  const signed = await documentRoute(new Request(`http://localhost:3100/s/${jo}/document`, { headers: { "user-agent": "Integration" } }), ctx(jo));
  expect(signed.status).toBe(200);
  const text = drawnHex(await PDFDocument.load(new Uint8Array(await signed.arrayBuffer())));
  // the line may wrap: its words are read joined
  const words = [...text.matchAll(/<([0-9A-F]+)> TJ/g)].map((m) => Buffer.from(m[1]!, "hex").toString("latin1")).join(" ");
  expect(words).toContain("Handed from Robin Signer <robin@example.com> to Jo Lane <jo.lane@example.com> by Robin Signer: Jo signs contracts for our");
  expect(text).toContain(hexOf("Handed to someone else"));
  const audit = ok(await admin.from("audit_log").select("actor_user_id, after").eq("client_id", clientId).eq("action", "signing.handed_off"), "read the audit");
  expect(audit).toEqual([{ actor_user_id: null, after: { signer_id: place!.id, by: "signer" } }]);
  const alert = ok(await admin.from("notifications").select("text").eq("client_id", clientId).like("engine_key", `signing:${requestId}:handed_off:%`), "read the alert");
  expect(alert.map((a) => a.text)).toEqual(['Robin Signer handed "Service agreement" to Jo Lane.']);
});

test("a refused hand-off says why, and the link still works", async () => {
  mail.sent.length = 0;
  await send([
    { position: 1, role: "Client", signer: "contact" },
    { position: 2, role: "Owner", signer: { name: "Bo Boss", email: "bo@example.com" } },
  ]);
  const robin = tokenFor(ROBIN);
  const taken = await handOff(robin, { name: "Bo", email: "BO@example.com", reason: "Bo signs" });
  expect(taken.status).toBe(409);
  expect(await taken.json()).toEqual({ error: "SG015" });
  const blank = await handOff(robin, { name: "Jo Lane", email: "not an address", reason: "x" });
  expect(blank.status).toBe(400);
  expect(await blank.json()).toEqual({ error: "HAND" });
  // the name opens the email to the new person: never a link or an address
  for (const name of ["Click https://example.test/x", "see www.example.test", "jo@example.com", `Jo ${String.fromCharCode(0x202e)}enal`, `Jo${String.fromCharCode(0x200b)}Lane`]) {
    expect(await (await handOff(robin, { name, email: JO, reason: "x" })).json()).toEqual({ error: "HAND" });
  }
  // a form post without a script comes back to the page with the reason, where the form opens again
  const page = await handOff(robin, { name: "Jo Lane", email: JO, reason: "" }, false);
  expect(page.status).toBe(303);
  expect(page.headers.get("location")).toBe(`/s/${robin}?error=HAND`);
  expect(await resolveSigningLink(admin, robin)).not.toBeNull();
});

// Task SEC-1: a typed demo client sends nothing, so its signer's hand-off is refused before anything changes (refuseDemo's rule)
test("SEC-1: a typed demo client's signer cannot hand the document on, and the link still works", async () => {
  mail.sent.length = 0;
  await send();
  const robin = tokenFor(ROBIN);
  superuserExec(`insert into public.demo_prospects (agency_id, client_id, business_name, trade) values (${fx.agencyId}, ${clientId}, 'Demo', 'other')`);
  try {
    const answer = await handOff(robin, { name: "Jo Lane", email: JO, reason: "Jo signs contracts for our company" });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: "DEMO" });
    expect(await resolveSigningLink(admin, robin)).not.toBeNull();
    expect(mail.sent.filter((m) => m.to === JO)).toEqual([]);
  } finally {
    superuserExec(`delete from public.demo_prospects where client_id = ${clientId}`);
  }
});

test("the sender replaces the signer whose turn it is and a signer still waiting", async () => {
  mail.sent.length = 0;
  const requestId = await send([
    { position: 1, role: "Client", signer: "contact" },
    { position: 2, role: "Owner", signer: { name: "Bo Boss", email: "bo@example.com" } },
  ]);
  const robin = tokenFor(ROBIN);
  const [first, second] = await signers(requestId);
  const waiting = await replaceSigner({ client_id: clientId, signer_id: second!.id, name: "Cy Dale", email: "cy@example.com", reason: "Bo left the company" });
  expect(waiting).toEqual({ ok: true, data: { emailed: null } });
  expect(mail.sent.filter((m) => m.to === "cy@example.com")).toHaveLength(0); // their link comes with their turn

  const current = await replaceSigner({ client_id: clientId, signer_id: first!.id, name: "Di Fox", email: "di@example.com", reason: "Robin asked us" });
  expect(current).toEqual({ ok: true, data: { emailed: true } });
  expect(await resolveSigningLink(admin, robin)).toBeNull();
  const di = (await resolveSigningLink(admin, tokenFor("di@example.com")))!;
  expect([di.name, di.position, di.status]).toEqual(["Di Fox", 1, "sent"]);
  expect((await sign(tokenFor("di@example.com"), "Di Fox")).status).toBe(200);
  expect(mail.sent.findLast((m) => m.to === "cy@example.com")!.subject).toBe("Your turn to sign: Service agreement");

  const again = await replaceSigner({ client_id: clientId, signer_id: first!.id, name: "Ed Moe", email: "ed@example.com", reason: "x" });
  expect(again).toEqual({ ok: false, error: "This document can no longer be signed." });
  const dup = await replaceSigner({ client_id: clientId, signer_id: second!.id, name: "Di", email: "DI@example.com", reason: "x" });
  expect(dup).toEqual({ ok: false, error: "This person is already on this document. Choose someone else." });
});
