// Task ES-2a, phase 1 end to end against the local Supabase and its Storage: the last signature stores a sealed copy (PAdES, the install's
// one seal key, reused), the Verify lookup answers for that copy's fingerprint (and only title, status and signer count), the signer link's
// posts are limited per link, a value too long for its box refuses the signing and records nothing, and the certificate prints the audit
// trail's fingerprint (the chain head the signature continues), the how-to-check paragraph and a Unicode name. Email goes to a fake sender.
import { createHash, createVerify, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import forge from "node-forge";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { pdfText } from "./pdf-text";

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

import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as fitRoute } from "@/app/(public)/s/[token]/fit/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { POST as viewRoute } from "@/app/(public)/s/[token]/view/route";
import { POST as verifyRoute } from "@/app/(public)/verify/check/route";
import { sendForSignature } from "@/lib/actions/signing";
import { appUrl } from "@/lib/app-url";
import { readSealed } from "@/lib/signing/store";
import { scopedDb } from "@/lib/sync/scoped-db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let owner: Member;
let n = 0;

const UNICODE = "Łukasz 山田";
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const hex = (bytea: string | null) => bytea?.replace(/^\\x/, "") ?? null;
const words = (text: string) => text.replace(/\s+/g, " ");
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const post = (path: string, fields: Record<string, string>, { ip = "203.0.113.20", json = true } = {}) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(Buffer.byteLength(body)),
      "user-agent": "Integration",
      "x-forwarded-for": ip,
      ...(json && { accept: "application/json" }),
    },
  });
};
const answer = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> });

type Sent = { requestId: number; signerId: number; token: string; title: string };

// a typed document for a new contact (first name, last name), sent by the owner, with fields if given
async function send(name: string, first: string, last: string, fields?: unknown[]): Promise<Sent> {
  n += 1;
  const email = `es2a-${stamp}-${n}@example.com`;
  const contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: first, last_name: last, email }).select("id").single(), "make a contact").id;
  session.client = owner.client;
  const title = `${name} ${stamp}-${n}`;
  const sent = await sendForSignature({
    client_id: clientId, contact_id: contactId, opportunity_id: null, title, source: "text", body: "The terms.",
    expires_in_days: 30, remind_every_days: 0, not_excluded: true, ...(fields && { fields: fields as never }),
  });
  if (!sent.ok) throw new Error(sent.error);
  const signer = ok(await admin.from("signing_signers").select("id").eq("request_id", sent.data.request_id).single(), "read the signer");
  return { requestId: sent.data.request_id, signerId: signer.id, token: tokenOf(mail.sent.findLast((m) => m.to === email)!.body), title };
}
const consent = async (s: Sent, ip?: string) => expect((await consentRoute(post(`/s/${s.token}/consent`, { consent: "on" }, { ip }), ctx(s.token))).status).toBe(200);
const sign = (s: Sent, name: string, fields: Record<string, string> = {}, ip?: string) =>
  signRoute(post(`/s/${s.token}/sign`, { method: "typed", name, ...fields }, { ip }), ctx(s.token)).then(answer);
const requestOf = async (s: Sent) => ok(await admin.from("signing_requests").select("status, signed_document_id, signed_sha256").eq("id", s.requestId).single(), "read the request");
const copyOf = async (s: Sent) => readSealed(scopedDb(admin, clientId), admin, (await requestOf(s)).signed_document_id!, null);
const chain = async (s: Sent) =>
  ok(await admin.from("signing_events").select("chain_seq, kind, signer_id, prev_sha256, sha256").eq("request_id", s.requestId).order("chain_seq"), "read the chain");

// What a reader checks of the seal, from the file alone (tests/unit/signing/seal.test.ts's check): the byte range covers the file but the
// signature, the CMS's message digest is that range's SHA-256, the signature verifies over the signed attributes with the certificate's key.
function sealOf(file: Uint8Array) {
  const text = Buffer.from(file).toString("latin1");
  const range = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(text)!.slice(1).map(Number) as [number, number, number, number];
  const signedBytes = Buffer.concat([Buffer.from(file.subarray(range[0], range[0] + range[1])), Buffer.from(file.subarray(range[2], range[2] + range[3]))]);
  const contents = text.slice(range[0] + range[1] + 1, range[2] - 1); // the CMS, then zeros padding the placeholder
  const cms = forge.asn1.fromDer(forge.util.hexToBytes(contents), { parseAllBytes: false } as unknown as boolean); // by its DER length: the CMS may end in a zero byte of its own
  const parts = (((cms.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[]);
  const certificateDer = Buffer.from(forge.asn1.toDer((parts[3]!.value as forge.asn1.Asn1[])[0]!).getBytes(), "binary");
  const signerInfo = (parts[4]!.value as forge.asn1.Asn1[])[0]!.value as forge.asn1.Asn1[];
  const signedAttributes = signerInfo[3]!;
  const digestAttribute = (signedAttributes.value as forge.asn1.Asn1[]).find(
    (a) => forge.asn1.derToOid((a.value as forge.asn1.Asn1[])[0]!.value as string) === "1.2.840.113549.1.9.4",
  )!;
  const digest = ((((digestAttribute.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!.value as string));
  const verifier = createVerify("sha256");
  verifier.update(Buffer.from(forge.asn1.toDer(forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, signedAttributes.value as forge.asn1.Asn1[])).getBytes(), "binary"));
  const certificate = new X509Certificate(certificateDer);
  return {
    subFilter: /\/SubFilter\s*\/([\w.]+)/.exec(text)![1]!,
    covers: range[0] === 0 && range[2] + range[3] === file.length,
    digestOk: Buffer.from(digest, "binary").equals(createHash("sha256").update(signedBytes).digest()),
    signatureOk: verifier.verify(certificate.publicKey, Buffer.from(signerInfo[5]!.value as string, "binary")),
    certificate,
  };
}

const sealKeys = () =>
  superuserQuery(
    "select count(*)::int as n, bool_and(position('PRIVATE KEY'::bytea in sealed_key) = 0 and position('-----BEGIN'::bytea in sealed_key) = 0) as hidden, min(certificate_pem) as pem from private.signing_seal_keys",
  )[0] as { n: number; hidden: boolean; pem: string };

let first: Sent; // signed in the first test; the Verify and certificate tests read its copy
let firstCopy: Uint8Array;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign ES-2a ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@es2a.example" }).select("id"), "connect Gmail");
  owner = await fx.member("owner");
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("the last signature stores a sealed copy: its stored SHA-256 is the file's, and the PAdES seal verifies with the install's one key", async () => {
  first = await send("Sealed", "Robin", "Signer");
  await consent(first);
  expect(await sign(first, "Robin Signer")).toEqual({ status: 200, body: { done: "signed" } });
  const request = await requestOf(first);
  expect(request.status).toBe("signed");
  firstCopy = await copyOf(first);
  expect(hex(request.signed_sha256)).toBe(sha256(firstCopy));
  const seal = sealOf(firstCopy);
  expect(seal).toMatchObject({ subFilter: "ETSI.CAdES.detached", covers: true, digestOk: true, signatureOk: true });

  // one key for the install, its private part sealed (no PEM, no "PRIVATE KEY"), and the copy carries its certificate
  const key = sealKeys();
  expect(key).toMatchObject({ n: 1, hidden: true });
  expect(seal.certificate.raw.equals(new X509Certificate(key.pem).raw)).toBe(true);

  // a second request is sealed with the same key; no second key is made
  const second = await send("Sealed again", "Robin", "Again");
  await consent(second);
  expect((await sign(second, "Robin Again")).status).toBe(200);
  const again = sealOf(await copyOf(second));
  expect(again).toMatchObject({ digestOk: true, signatureOk: true });
  expect(again.certificate.raw.equals(seal.certificate.raw)).toBe(true);
  expect(sealKeys().n).toBe(1);
});

test("Verify: the copy's fingerprint matches with title, status and signer count only; another, a malformed one, a form, and the 11th a minute", async () => {
  const ip = "203.0.113.30";
  const check = (body: unknown, from = ip) => {
    const json = JSON.stringify(body);
    const headers = { "content-type": "application/json", "content-length": String(Buffer.byteLength(json)), accept: "application/json", "x-forwarded-for": from };
    return verifyRoute(new Request("http://localhost:3100/verify/check", { method: "POST", body: json, headers }));
  };
  const fingerprint = sha256(firstCopy);
  expect(await answer(await check({ sha256: fingerprint }))).toEqual({ status: 200, body: { match: true, title: first.title, status: "signed", signers: 1, sealed: true } });
  expect(await answer(await check({ sha256: fingerprint.toUpperCase() }))).toMatchObject({ status: 200, body: { match: true } }); // case does not matter
  expect(await answer(await check({ sha256: sha256(randomBytes(32)) }))).toEqual({ status: 200, body: { match: false } });
  expect((await check({ sha256: "not a fingerprint" })).status).toBe(400);
  expect((await check({ sha256: fingerprint.slice(1) })).status).toBe(400);

  // the paste form without JavaScript gets a page
  const page = await verifyRoute(post("/verify/check", { sha256: fingerprint }, { ip, json: false }));
  expect([page.status, page.headers.get("content-type")]).toEqual([200, "text/html; charset=utf-8"]);
  const html = await page.text();
  expect(html).toContain("This file matches");
  expect(html).toContain("exactly as it was sealed");
  expect(html).not.toContain("Robin");

  for (let i = 0; i < 4; i += 1) expect((await check({ sha256: fingerprint })).status).toBe(200); // the 7th to 10th lookups
  const slowed = await check({ sha256: fingerprint });
  expect([slowed.status, slowed.headers.get("retry-after")]).toEqual([429, "60"]);
  // another address is not slowed
  expect((await check({ sha256: fingerprint }, "203.0.113.31")).status).toBe(200);
});

test("post limits: the 31st post in a minute on one link is slowed (429 to a script, back to the page to a form); another link is not", async () => {
  const ip = "203.0.113.40";
  const slowed = await send("Limits", "Robin", "Limit");
  const other = await send("Limits other", "Robin", "Other");
  const view = (s: Sent, json = true) => viewRoute(post(`/s/${s.token}/view`, {}, { ip, json }), ctx(s.token));
  for (let i = 0; i < 30; i += 1) expect((await view(slowed)).status).toBe(200);
  const refused = await view(slowed);
  expect([refused.status, refused.headers.get("retry-after"), await refused.json()]).toEqual([429, "60", { error: "SLOW" }]);
  const page = await view(slowed, false);
  expect([page.status, page.headers.get("location")]).toEqual([303, `/s/${slowed.token}?error=SLOW`]);
  expect(await answer(await view(other))).toEqual({ status: 200, body: { done: "viewed" } });
});

// fix round 2 (I2): a name never refuses: it prints smaller, then cut, and the certificate holds it whole; a typed value still does (FIT)
test("fit: a value too long for its box at 6 pt refuses the signing (FIT) and records nothing; /fit names it; a long name signs", async () => {
  const s = await send("Fit", "Robin", "Fit", [
    { signer_position: 1, kind: "signature", page: 1, x: 0.1, y: 0.8, w: 0.1, h: 0.015, required: true },
    { signer_position: 1, kind: "text", page: 1, x: 0.1, y: 0.7, w: 0.1, h: 0.015, required: true, label: "Company" },
  ]);
  const textId = ok(await admin.from("signing_fields").select("id").eq("request_id", s.requestId).eq("kind", "text").single(), "read the field").id;
  await consent(s);
  const long = "Wide Words Company ".repeat(15).trim();
  const longName = "Robin Signerwithaverylongname Andanotherlongfamilyname Thirdname";
  const fit = (name: string, value: string) => fitRoute(post(`/s/${s.token}/fit`, { name, method: "typed", [`field-${textId}`]: value }), ctx(s.token)).then(answer);

  expect(await fit("Al", long)).toEqual({ status: 200, body: { long: [textId] } });
  expect(await fit(longName, "Acme")).toEqual({ status: 200, body: { long: [] } });
  expect(await fit("Al", "Acme")).toEqual({ status: 200, body: { long: [] } });

  expect(await sign(s, "Al", { [`field-${textId}`]: long })).toEqual({ status: 400, body: { error: "FIT" } });
  // nothing was recorded: no fields_filled or signed event, the field empty, the signer not signed
  const kinds = ok(await admin.from("signing_events").select("kind").eq("signer_id", s.signerId), "read the events").map((e) => e.kind);
  expect(kinds).not.toContain("fields_filled");
  expect(kinds).not.toContain("signed");
  expect(ok(await admin.from("signing_fields").select("value, filled_at").eq("id", textId).single(), "read the field")).toEqual({ value: null, filled_at: null });
  expect(ok(await admin.from("signing_signers").select("status").eq("id", s.signerId).single(), "read the signer").status).toBe("consented");
  expect((await requestOf(s)).status).not.toBe("signed");

  // a name longer than its box signs: smaller, then cut in the box; whole in the certificate
  expect(await sign(s, longName, { [`field-${textId}`]: "Acme" })).toEqual({ status: 200, body: { done: "signed" } });
  expect(words(await pdfText(await copyOf(s)))).toContain(longName);
});

test("certificate: the audit trail's fingerprint is the chain head the signature continues, with the how-to-check paragraph", async () => {
  const events = await chain(first);
  events.forEach((e, i) => expect([e.chain_seq, e.prev_sha256]).toEqual([i + 1, i === 0 ? null : events[i - 1]!.sha256]));
  const signed = events.findLast((e) => e.kind === "signed")!;
  const before = events.filter((e) => e.chain_seq < signed.chain_seq).at(-1)!;
  expect(signed.prev_sha256).toBe(before.sha256);
  const text = words(await pdfText(firstCopy));
  expect(text).toContain(`Audit trail fingerprint: ${hex(before.sha256)}`);
  expect(text).toContain("How to check this record");
  expect(appUrl("/verify")).toMatch(/^https?:\/\/[^/]+\/verify$/);
  expect(text).toContain(`open ${appUrl("/verify")} and drop the file on the page`);
});

test("a Unicode name signs and prints as typed in the sealed copy", async () => {
  const s = await send("Unicode", "Łukasz", "山田");
  await consent(s);
  expect(await sign(s, UNICODE)).toEqual({ status: 200, body: { done: "signed" } });
  const copy = await copyOf(s);
  expect(hex((await requestOf(s)).signed_sha256)).toBe(sha256(copy));
  expect(words(await pdfText(copy))).toContain(UNICODE);
});

// ---------------------------------------------------------------- ES-2a fix round 1 (EN995)

const signerEvents = async (s: Sent) => ok(await admin.from("signing_events").select("kind").eq("signer_id", s.signerId).order("id"), "read the events");
const signerStatus = async (s: Sent) => ok(await admin.from("signing_signers").select("status").eq("id", s.signerId).single(), "read the signer").status;
const fieldIds = async (s: Sent) =>
  Object.fromEntries(ok(await admin.from("signing_fields").select("id, kind").eq("request_id", s.requestId), "read the fields").map((f) => [f.kind, f.id]));
const BOXES = [
  { signer_position: 1, kind: "signature", page: 1, x: 0.1, y: 0.8, w: 0.3, h: 0.03, required: true },
  { signer_position: 1, kind: "text", page: 1, x: 0.1, y: 0.7, w: 0.1, h: 0.015, required: false, label: "Company" },
  { signer_position: 1, kind: "number", page: 1, x: 0.1, y: 0.6, w: 0.3, h: 0.03, required: false, label: "Amount" },
];

test("item 14 (m8): a refusal for what was typed (fit, printability, number) posted with the consent records nothing, not even the consent", async () => {
  const s = await send("Nothing recorded", "Robin", "Nothing", BOXES);
  const ids = await fieldIds(s);
  const before = (await signerEvents(s)).map((e) => e.kind);
  const signWith = (name: string, fields: Record<string, string>) =>
    signRoute(post(`/s/${s.token}/sign`, { consent: "on", method: "typed", name, ...fields }), ctx(s.token)).then(answer);
  expect(await signWith("Al", { [`field-${ids.text}`]: "Wide Words Company ".repeat(15).trim() })).toEqual({ status: 400, body: { error: "FIT" } });
  expect(await signWith("Dana כהן", {})).toEqual({ status: 400, body: { error: "GLYPH" } });
  expect(await signWith("Al", { [`field-${ids.text}`]: "Acme 😀" })).toEqual({ status: 400, body: { error: "GLYPH" } });
  expect(await signWith("Al", { [`field-${ids.number}`]: "378282246310005" })).toEqual({ status: 400, body: { error: "NUMBER" } }); // never RETRY
  expect((await signerEvents(s)).map((e) => e.kind)).toEqual(before);
  expect(await signerStatus(s)).not.toBe("consented");
  // what fits, prints and is a number signs, with the consent in the same post
  expect(await signWith("Al", { [`field-${ids.text}`]: "Acme", [`field-${ids.number}`]: "1250" })).toEqual({ status: 200, body: { done: "signed" } });
  expect((await signerEvents(s)).map((e) => e.kind)).toContain("consented");
});

test("item 6 (R2): a send with a text box under 8 points tall is refused with plain words, and nothing goes out", async () => {
  await expect(send("Too small", "Robin", "Small", [BOXES[0], { ...BOXES[1], h: 0.009 }])).rejects.toThrow(
    '"Company, page 1" is too small to print a line of text. Make it at least 8 points tall (about 3 mm).',
  );
});

test("item 6 (R2): a box already out under 8 points tall still signs, its value printed at 0.75 x its height", async () => {
  const s = await send("Small box out", "Robin", "Out", BOXES);
  const ids = await fieldIds(s);
  superuserQuery(`update public.signing_fields set h = 0.008 where id = ${Number(ids.text)} returning id`); // 6.3 pt, as made before this shipped
  await consent(s);
  expect(await sign(s, "Al", { [`field-${ids.text}`]: "Acme" })).toEqual({ status: 200, body: { done: "signed" } });
  expect(words(await pdfText(await copyOf(s)))).toContain("Acme");
});

// ES-2a fix round 1b: a box that prints text holds one character at 6 pt (8 points wide; a signature or initials 12, the script face's)
test("fix 1b: a send with a box too narrow for one character is refused with plain words, and nothing goes out", async () => {
  await expect(send("Too narrow", "Robin", "Narrow", [BOXES[0], { ...BOXES[1], w: 0.01 }])).rejects.toThrow(
    '"Company, page 1" is too narrow to print one character. Make it at least 8 points wide (about 3 mm).',
  );
  const initials = { signer_position: 1, kind: "initials", page: 1, x: 0.5, y: 0.7, w: 0.015, h: 0.03, required: true };
  await expect(send("Too narrow initials", "Robin", "Narrow", [BOXES[0], initials])).rejects.toThrow(
    '"Initials, page 1" is too narrow to print initials. Make it at least 30 points wide (about 11 mm).', // fix round 2 (I2): raised from 12
  );
});

// A box the signer cannot change, made before the floor: a name box 3 points wide refused even a one-letter name (FIT_NAME), initials 9
// points wide a script "H", a required text box 3 points wide every value (FIT), so the request could only be voided. Now each signs, cut.
test("fix 1b: boxes already out too narrow for one character never leave the request stuck: the sign goes through", async () => {
  const s = await send("Narrow out", "Hal", "Out", [
    BOXES[0],
    { signer_position: 1, kind: "name", page: 1, x: 0.5, y: 0.6, w: 0.2, h: 0.03, required: true },
    { signer_position: 1, kind: "initials", page: 1, x: 0.5, y: 0.5, w: 0.1, h: 0.03, required: true },
    { ...BOXES[1], required: true },
  ]);
  const ids = await fieldIds(s);
  for (const [kind, w] of [["name", 0.005], ["initials", 0.015], ["text", 0.005]] as const) {
    superuserQuery(`update public.signing_fields set w = ${w} where id = ${Number(ids[kind])} returning id`); // as made before this shipped
  }
  await consent(s);
  expect(await sign(s, "H", { [`field-${ids.text}`]: "A" })).toEqual({ status: 200, body: { done: "signed" } });
  expect((await requestOf(s)).status).toBe("signed");
});

test("item 12 (m6): the certificate's fingerprint and event count cover every event, past the 2,000 the app once read", async () => {
  const s = await send("Many events", "Robin", "Many");
  superuserQuery(
    `select count(private.signing_event(client_id, id, 'viewed', '203.0.113.9', 'Integration', email)) from public.signing_signers, generate_series(1, 2100) where id = ${Number(s.signerId)}`,
  );
  await consent(s);
  // read as the superuser: the API answers at most 1,000 rows
  const head = () =>
    superuserQuery(
      `select encode(sha256, 'hex') as sha256, encode(prev_sha256, 'hex') as prev, kind, (select count(*)::int from public.signing_events where request_id = ${Number(s.requestId)}) as n from public.signing_events where request_id = ${Number(s.requestId)} order by chain_seq desc limit 1`,
    )[0] as { sha256: string; prev: string; kind: string; n: number };
  const before = head();
  expect(before.n).toBeGreaterThan(2100);
  expect(await sign(s, "Robin Many")).toEqual({ status: 200, body: { done: "signed" } });
  const text = words(await pdfText(await copyOf(s)));
  expect(text).toContain(`Audit trail fingerprint: ${before.sha256}`);
  expect(text).toContain(`chained over the ${before.n} events recorded for this request before the last signature`);
  expect(superuserQuery(`select encode(prev_sha256, 'hex') as prev from public.signing_events where request_id = ${Number(s.requestId)} and kind = 'signed'`)).toEqual([
    { prev: before.sha256 },
  ]);
});

test("item 4 (M4): a copy signed before the seal shipped matches with plain words, never 'exactly as it was sealed'", async () => {
  superuserQuery(`update public.signing_requests set sealed = false where id = ${Number(first.requestId)} returning id`);
  const fingerprint = sha256(firstCopy);
  const json = JSON.stringify({ sha256: fingerprint });
  const headers = { "content-type": "application/json", "content-length": String(Buffer.byteLength(json)), accept: "application/json", "x-forwarded-for": "203.0.113.33" };
  expect(await answer(await verifyRoute(new Request("http://localhost:3100/verify/check", { method: "POST", body: json, headers })))).toEqual({
    status: 200,
    body: { match: true, title: first.title, status: "signed", signers: 1, sealed: false },
  });
  const html = await (await verifyRoute(post("/verify/check", { sha256: fingerprint }, { ip: "203.0.113.33", json: false }))).text();
  expect(html).toContain("This file matches");
  expect(html).toContain("unchanged since it was signed");
  expect(html).not.toContain("sealed");
  superuserQuery(`update public.signing_requests set sealed = true where id = ${Number(first.requestId)} returning id`);
});

// ---------------------------------------------------------------- ES-2a fix round 2 (EN996)

// I2 (re-review): a box already out between the old floor and a name's width: "Robin Race" (31.2 points at 6 pt) in a 20-point name box,
// "MAS" (17.9 points in the script face) in a 15-point initials box; both sign, printed smaller, then cut, and whole in the certificate
test("fix 2 (I2): names and initials never leave a request stuck: Robin Race in a 20-point name box, MAS in a 15-point initials box", async () => {
  for (const [kind, name, w] of [["name", "Robin Race", 20], ["initials", "Maria Ana Silva", 15]] as const) {
    const s = await send(`Name box ${kind}`, "Robin", "Race", [BOXES[0], { signer_position: 1, kind, page: 1, x: 0.5, y: 0.6, w: 0.2, h: 0.03, required: true }]);
    const ids = await fieldIds(s);
    superuserQuery(`update public.signing_fields set w = ${w / 612} where id = ${Number(ids[kind])} returning id`); // as sent before the floors
    await consent(s);
    expect(await sign(s, name)).toEqual({ status: 200, body: { done: "signed" } });
    expect(words(await pdfText(await copyOf(s)))).toContain(name);
  }
});

test("fix 2 (I2): a send with a name box under 72 points, initials under 30 or a date box under 61 is refused with plain words", async () => {
  const box = (kind: string, w: number) => [BOXES[0], { signer_position: 1, kind, page: 1, x: 0.5, y: 0.6, w: w / 612, h: 0.03, required: true }];
  for (const [kind, w, said] of [
    ["name", 70, '"Name, page 1" is too narrow to print a name. Make it at least 72 points wide (about 25 mm).'],
    ["initials", 28, '"Initials, page 1" is too narrow to print initials. Make it at least 30 points wide (about 11 mm).'],
    ["date_signed", 58, '"Date signed, page 1" is too narrow to print the date. Make it at least 61 points wide (about 22 mm).'],
  ] as const) {
    await expect(send(`Floor ${kind}`, "Robin", "Floor", box(kind, w))).rejects.toThrow(said);
  }
});

// Options (re-review): a dropdown or radio option the copy cannot print is refused when the request is sent, as one too long is
test("fix 2: a dropdown option the copy cannot print is refused at send with plain words", async () => {
  const options = { signer_position: 1, kind: "dropdown", page: 1, x: 0.5, y: 0.6, w: 0.3, h: 0.03, required: true, label: "Plan", options: ["Gold", "Gold 😀"] };
  await expect(send("Option glyph", "Robin", "Glyph", [BOXES[0], options])).rejects.toThrow(
    'An option of "Plan, page 1" has a character the document cannot print, such as an emoji or Hebrew or Arabic letters. Change the option.',
  );
});

// N5 (security re-review): a name with a hidden format character (a direction mark, a zero-width space) is refused, as the hand-off does
test("fix 2 (N5): a name with a hidden format character is refused with plain words, and nothing is recorded", async () => {
  const s = await send("Hidden", "Robin", "Hidden");
  await consent(s);
  const before = (await signerEvents(s)).map((e) => e.kind);
  for (const name of ["Robin\u200bHidden", "Robin \u202eneddiH", "Robin\u2066 Hidden", "Robin\u00ad Hidden"]) {
    expect(await sign(s, name)).toEqual({ status: 400, body: { error: "NAME_HIDDEN" } });
  }
  expect((await signerEvents(s)).map((e) => e.kind)).toEqual(before);
  expect(await sign(s, "Robin Hidden")).toEqual({ status: 200, body: { done: "signed" } });
});
