// The document link's routes end to end against the local Supabase and its Storage (Funding Task 12): the client's browser half (seal
// under the row's context, upload to the signed URL) is done here the way the link page does it, and an owner, signed in and verified with
// TOTP, then opens the file through the vault's own action. The one-Confirm test (Task 36) gives authorizations on a link of its own; the
// fixture's cleanup removes them as the superuser (FR26).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Database, TablesInsert } from "@/lib/database.types";
import { fromBase64, seal, unseal } from "@/lib/vault/crypto";
import { documentContext, type VaultClass } from "@/lib/vault/files";
import { Fixture, localAdmin, ok } from "./db";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { POST as authorizeRoute } from "@/app/(public)/d/[token]/authorizations/route";
import { POST as completeRoute } from "@/app/(public)/d/[token]/files/[documentId]/route";
import { POST as beginRoute } from "@/app/(public)/d/[token]/files/route";
import { openVaultItem } from "@/lib/actions/vault";
import { AUTH_KINDS, AUTH_SCOPE_KEYS, AUTH_SCOPE_REQUIRED, FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { LINK_COPY } from "@/lib/funding/templates";
import { newLinkToken } from "@/lib/proposals/token";
import { scopedDb } from "@/lib/sync/scoped-db";
import { linkView, resolveDocumentLink } from "@/lib/vault/link";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const ownerEmail = `link-owner-${stamp}@example.test`;
const plain = new TextEncoder().encode(`%PDF-1.7\n${"Statement line 4421.07\n".repeat(400)}%%EOF\n`);
const MB = 1024 * 1024;
let fx: Fixture;
let clientId = 0;
let contactId = 0;
let ownerClient: SupabaseClient<Database>;
let link: { id: number; token: string };
let statements = 0; // the "Bank statements" request
let taxes = 0; // the "Tax returns" request
let sharing = 0; // a data-sharing request whose lenders the page cannot name yet
let documentId = 0;

// A link of the client's contact, made with the service role as document_link_create would (Task 13 makes them in the app).
async function makeLink(change: { expires_at?: string; revoked_at?: string } = {}) {
  const { token, hash } = newLinkToken();
  const expires = new Date(Date.now() + 14 * 86_400_000).toISOString();
  const row = ok(
    await admin.from("document_links").insert({ client_id: clientId, contact_id: contactId, token_hash: hash, expires_at: expires, ...change }).select("id").single(),
    "make a link",
  );
  return { id: row.id, token };
}

const request = (kind: "document" | "authorization", values: Omit<TablesInsert<"document_requests">, "client_id" | "link_id" | "kind">) =>
  admin.from("document_requests").insert({ client_id: clientId, link_id: link.id, kind, ...values }).select("id").single();

// A POST as a browser sends it: the body's length declared (the routes refuse a body without one).
const post = (path: string, body: unknown) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Request(`http://localhost:3000${path}`, { method: "POST", body: text, headers: { "user-agent": "Integration", "content-length": String(Buffer.byteLength(text)) } });
};
const begin = (token: string, body: unknown) => beginRoute(post(`/d/${token}/files`, body), { params: Promise.resolve({ token }) });
const complete = (token: string, id: string | number) =>
  completeRoute(post(`/d/${token}/files/${id}`, {}), { params: Promise.resolve({ token, documentId: String(id) }) });
const authorize = (token: string, body: unknown) => authorizeRoute(post(`/d/${token}/authorizations`, body), { params: Promise.resolve({ token }) });

const uploads = async () => ok(await admin.from("document_links").select("uploads").eq("id", link.id).single(), "read the link").uploads;

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Link Bakery ${stamp}`, { connect: false })).id;
  // made after the plans migration, so the launch backfill did not make it an own account: mark it as one (plans Task 8, PE1)
  ok(await admin.from("client_plans").upsert({ client_id: clientId, internal: true }, { onConflict: "client_id" }).select("client_id"), "mark an own account");
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", email: "robin@example.com" }).select("id").single(), "make a contact").id;
  const body = "I agree that my application may be shared with the lenders named here.";
  const text = ok(
    await admin
      .from("authorization_texts")
      .insert({ client_id: clientId, kind: "data_sharing", title: "Sharing your application", body, body_sha256: `\\x${createHash("sha256").update(body, "utf8").digest("hex")}` })
      .select("id")
      .single(),
    "publish a text",
  );
  // a real lender of the client: the request is inserted with the service role, which the request guard's scope checks do not cover, so the
  // id must be one the database would accept from a member (Task 23, carry 7). The page still cannot name a lender id (FR27).
  const lender = ok(await admin.from("lenders").insert({ client_id: clientId, name: "Example Capital (Demo)", class: "bank_sba" }).select("id").single(), "add a lender");
  link = await makeLink();
  statements = ok(await request("document", { position: 1, title: "Bank statements", class: "bank_statement" }), "ask for statements").id;
  taxes = ok(await request("document", { position: 2, title: "Tax returns", class: "tax_return" }), "ask for tax returns").id;
  sharing = ok(
    await request("authorization", { position: 3, title: "Sharing your application", authorization_kind: "data_sharing", text_id: text.id, scope: { lender_classes: ["Banks and SBA lenders"], lender_ids: [lender.id] } }),
    "ask for an authorization",
  ).id;

  // an owner of the agency, with TOTP verified just now (MFA fresh), as the app's cookie session would be
  const password = randomBytes(12).toString("hex");
  const { data, error } = await admin.auth.admin.createUser({ email: ownerEmail, password, email_confirm: true });
  if (error) throw new Error(`could not create the owner: ${error.code}`);
  ok(await admin.from("agency_members").insert({ agency_id: fx.agencyId, user_id: data.user.id, role: "owner" }).select("id"), "add the owner");
  ownerClient = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await ownerClient.auth.signInWithPassword({ email: ownerEmail, password });
  if (signIn.error) throw new Error(`could not sign in: ${signIn.error.code}`);
  const { data: factor, error: enrollError } = await ownerClient.auth.mfa.enroll({ factorType: "totp" });
  if (enrollError) throw new Error(`could not enroll: ${enrollError.code}`);
  const verify = await ownerClient.auth.mfa.challengeAndVerify({ factorId: factor.id, code: new TOTP({ secret: Secret.fromBase32(factor.totp.secret) }).generate() });
  if (verify.error) throw new Error(`could not verify: ${verify.error.code}`);
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  const { data } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const owner = data.users.find((u) => u.email === ownerEmail);
  if (owner) await admin.auth.admin.deleteUser(owner.id);
  await fx?.cleanup();
});

test("a client uploads through the link: issue, encrypted upload, complete, and the owner opens the same bytes", async () => {
  const begun = await begin(link.token, { requestId: statements, mime: "application/pdf", size: plain.length });
  expect(begun.status).toBe(200);
  expect(begun.headers.get("cache-control")).toBe("no-store");
  const issued = (await begun.json()) as { documentId: number; class: VaultClass; url: string; key: string };
  expect(Object.keys(issued).sort()).toEqual(["class", "documentId", "key", "url"]);
  expect(issued.class).toBe("bank_statement");
  const path = ok(await admin.from("vault_documents").select("storage_path").eq("id", issued.documentId).single(), "read the path").storage_path;
  expect(path).toMatch(new RegExp(`^${clientId}/[0-9a-f-]{36}$`));
  expect(new URL(issued.url).pathname).toBe(`/storage/v1/object/upload/sign/vault/${path}`); // Storage's signed upload URL for that path
  documentId = issued.documentId;

  // finishing before the file arrives is refused, and leaves the request open
  const early = await complete(link.token, documentId);
  expect(early.status).toBe(400);
  expect(await early.json()).toEqual({ error: LINK_COPY.uploadFailed });

  // the browser's half: sealed under the row's context, then PUT straight to the signed URL, as octet-stream and uncached, with no key
  const sealed = await seal(fromBase64(issued.key), plain, documentContext(documentId, issued.class));
  const put = (body: Uint8Array, type: string) =>
    fetch(issued.url, { method: "PUT", headers: { "Content-Type": type, "Cache-Control": "max-age=0", "x-upsert": "false" }, body: body as Uint8Array<ArrayBuffer> });
  expect((await put(sealed, "application/pdf")).ok).toBe(false); // the bucket takes sealed bytes only
  expect((await put(sealed, "application/octet-stream")).ok).toBe(true);
  const done = await complete(link.token, documentId);
  expect(done.status).toBe(200);
  expect(done.headers.get("cache-control")).toBe("no-store");
  expect(await done.json()).toEqual({ ok: true });
  expect((await complete(link.token, documentId)).status).toBe(404); // once only

  const row = ok(await admin.from("vault_documents").select("status, source, file_name, uploaded_by, mime, contact_id").eq("id", documentId).single(), "read the document");
  expect(row).toEqual({ status: "stored", source: "link", file_name: "bank-statement-1.pdf", uploaded_by: null, mime: "application/pdf", contact_id: contactId });
  expect(ok(await admin.from("document_requests").select("status").eq("id", statements).single(), "read the request").status).toBe("received");

  // what Storage holds is ciphertext; the owner opens it through the vault and gets the same bytes, and only under this row (FR19)
  const { data: blob, error } = await admin.storage.from("vault").download(path);
  if (error) throw new Error(`could not download: ${error.message}`);
  expect(Buffer.from(await blob.arrayBuffer()).includes("Statement line")).toBe(false);
  session.client = ownerClient;
  const opened = await openVaultItem({ kind: "document", id: documentId, reason: "review", reason_text: "" });
  if (!opened.ok || !("url" in opened.data)) throw new Error(`not opened: ${JSON.stringify(opened)}`);
  const stored = new Uint8Array(await (await fetch(opened.data.url)).arrayBuffer());
  expect(await unseal(fromBase64(opened.data.key), stored, documentContext(documentId, opened.data.class))).toEqual(plain);
  await expect(unseal(fromBase64(opened.data.key), stored, documentContext(documentId + 1, opened.data.class))).rejects.toThrow("cannot decrypt");
});

test("the link never returns a file: the view has titles and statuses only", async () => {
  const resolved = await resolveDocumentLink(admin, link.token);
  // the client's time zone (Task 25 fix round 1, M8: an offer's expiry is the client's day); a new client's is UTC
  expect(resolved).toEqual({ linkId: link.id, clientId, contactId, opportunityId: null, business: `Link Bakery ${stamp}`, timeZone: "UTC" });
  const view = await linkView(scopedDb(admin, clientId), resolved!);
  expect(view.documents).toEqual([
    { requestId: statements, title: "Bank statements", status: "received", reason: null, plainText: false },
    { requestId: taxes, title: "Tax returns", status: "needed", reason: null, plainText: false },
  ]);
  expect(view.authorizations).toEqual([
    {
      requestId: sharing,
      kind: "data_sharing",
      title: "Sharing your application",
      body: "I agree that my application may be shared with the lenders named here.",
      scope: null, // the lenders by name cannot be said yet, so the box cannot be ticked (FR27)
      done: false,
    },
  ]);
  const path = ok(await admin.from("vault_documents").select("storage_path").eq("id", documentId).single(), "read the path").storage_path;
  const json = JSON.stringify(view);
  for (const leak of ["storage_path", "file_name", "vault_document_id", "documentId", "bank-statement-1.pdf", path, `"id":${documentId}`]) expect(json, leak).not.toContain(leak);

  // a dead link is the same null as an unknown one: turned off, expired, or never issued
  const off = await makeLink({ revoked_at: new Date().toISOString() });
  const expired = await makeLink({ expires_at: new Date(Date.now() - 60_000).toISOString() });
  for (const token of [off.token, expired.token, newLinkToken().token, "abc"]) expect(await resolveDocumentLink(admin, token)).toBeNull();
});

test("a 51st upload and a 26 MB file are refused", async () => {
  const refused = async (body: unknown, error: string) => {
    const response = await begin(link.token, body);
    expect(response.status, JSON.stringify(body)).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error });
  };
  await refused({ requestId: taxes, mime: "application/pdf", size: 26 * MB }, LINK_COPY.uploadSize);
  await refused({ requestId: taxes, mime: "application/pdf", size: 25 * MB + 1 }, LINK_COPY.uploadSize);
  await refused({ requestId: taxes, mime: "application/pdf", size: 0 }, LINK_COPY.uploadEmpty);
  await refused({ requestId: taxes, mime: "image/gif", size: 100 }, LINK_COPY.uploadType);
  await refused({ requestId: taxes, mime: "text/plain", size: 100 }, LINK_COPY.uploadType); // plain text is for dispute letters only
  expect(await uploads()).toBe(1); // none of these counted

  // the link's 50th upload is begun; the 51st is refused with the limit in words
  ok(await admin.from("document_links").update({ uploads: 49 }).eq("id", link.id).select("id"), "use up 49 uploads");
  expect((await begin(link.token, { requestId: taxes, mime: "image/png", size: 100 })).status).toBe(200);
  await refused({ requestId: taxes, mime: "image/png", size: 100 }, LINK_COPY.uploadLimit);
  expect(await uploads()).toBe(50);
});

test("everything else is Not found: a dead or malformed token, another link's or a received request, a bad body, a box the page cannot say in full", async () => {
  const notFound = async (response: Response, what: string) => {
    expect(response.status, what).toBe(404);
    expect(response.headers.get("cache-control"), what).toBe("no-store");
    expect(await response.json(), what).toEqual({ error: "Not found" });
  };
  const off = await makeLink({ revoked_at: new Date().toISOString() });
  for (const token of [off.token, newLinkToken().token, "abc", `${link.token}x`]) {
    await notFound(await begin(token, { requestId: taxes, mime: "application/pdf", size: 100 }), `begin ${token}`);
    await notFound(await complete(token, documentId), `complete ${token}`);
    await notFound(await authorize(token, { requestIds: [sharing], accepted: true }), `authorize ${token}`);
  }
  await notFound(await begin(link.token, { requestId: statements, mime: "application/pdf", size: 100 }), "a received request");
  await notFound(await begin(link.token, { requestId: sharing, mime: "application/pdf", size: 100 }), "an authorization is not a file");
  await notFound(await begin(link.token, "not json"), "not JSON");
  await notFound(await begin(link.token, { requestId: -1, mime: "application/pdf", size: 100 }), "a bad id");
  for (const id of ["abc", "0", "1.5", String(documentId + 1000)]) await notFound(await complete(link.token, id), `document ${id}`);
  await notFound(await authorize(link.token, { requestIds: [sharing], accepted: true }), "lenders the page cannot name");
  await notFound(await authorize(link.token, { requestIds: [statements], accepted: true }), "a document is not an authorization");
  expect(ok(await admin.from("authorizations").select("id").eq("client_id", clientId), "read the authorizations")).toEqual([]);
});

// Task 36 (FR58): one Confirm sends the ticked boxes; each is recorded as its own authorization, an unticked box stays open, and a box the
// database refuses is answered as failed on its own without losing the others.
test("one Confirm with two boxes ticked and one not records exactly the two, each on its own", async () => {
  const publish = async (kind: "e_records" | "texts", title: string, body: string) =>
    ok(
      await admin
        .from("authorization_texts")
        .insert({ client_id: clientId, kind, title, body, body_sha256: `\\x${createHash("sha256").update(body, "utf8").digest("hex")}` })
        .select("id")
        .single(),
      `publish the ${kind} text`,
    ).id;
  const records = await publish("e_records", "Electronic records", "I agree to get the records of my file electronically.");
  const texts = await publish("texts", "Text messages", "I agree to receive text messages about my file.");
  const sharingText = ok(await admin.from("authorization_texts").select("id").match({ client_id: clientId, kind: "data_sharing" }).single(), "find the sharing text").id;
  const three = await makeLink();
  const box = async (position: number, kind: string, textId: number, scope: Record<string, string[]>) =>
    ok(
      await admin.from("document_requests").insert({ client_id: clientId, link_id: three.id, kind: "authorization", position, title: kind, authorization_kind: kind, text_id: textId, scope }).select("id").single(),
      `ask for ${kind}`,
    ).id;
  const recordsBox = await box(1, "e_records", records, {});
  const textsBox = await box(2, "texts", texts, {});
  const sharingBox = await box(3, "data_sharing", sharingText, { lender_classes: ["Banks and SBA lenders"] });
  const given = async () =>
    ok(await admin.from("authorizations").select("kind, status").eq("client_id", clientId).eq("contact_id", contactId).order("id"), "read the authorizations");
  const statuses = async () =>
    Object.fromEntries(ok(await admin.from("document_requests").select("id, status").eq("link_id", three.id), "read the boxes").map((r) => [r.id, r.status]));

  const first = await authorize(three.token, { requestIds: [recordsBox, textsBox], accepted: true });
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ agreed: [recordsBox, textsBox], failed: [] });
  expect(await given()).toEqual([{ kind: "e_records", status: "granted" }, { kind: "texts", status: "granted" }]); // one record per ticked box
  expect(await statuses()).toEqual({ [recordsBox]: "done", [textsBox]: "done", [sharingBox]: "needed" }); // the unticked box stays open

  // a box already recorded (another tab) is refused on its own; the newly ticked one is still recorded
  const second = await authorize(three.token, { requestIds: [sharingBox, recordsBox], accepted: true });
  expect(await second.json()).toEqual({ agreed: [sharingBox], failed: [recordsBox] });
  expect((await given()).map((a) => a.kind)).toEqual(["e_records", "texts", "data_sharing"]);
});

// Task 13: the staff action types each scope against the TypeScript copies of the database's lists, so they are the database's, kind by kind.
test("the scope keys a box may hold, and the recipient it must name, are the database's lists", async () => {
  for (const kind of AUTH_KINDS) {
    const keys = ok(await admin.rpc("authorization_scope_keys", { p_kind: kind }), `read the keys of ${kind}`);
    const required = ok(await admin.rpc("authorization_scope_required", { p_kind: kind }), `read the required keys of ${kind}`);
    expect([...keys].sort(), kind).toEqual([...AUTH_SCOPE_KEYS[kind]].sort());
    expect([...required].sort(), kind).toEqual([...AUTH_SCOPE_REQUIRED[kind]].sort());
  }
});

// Fix round 1, FR29: the application's product list in the action is the database's.
test("the funding products the action offers are the database's list", async () => {
  expect(ok(await admin.rpc("funding_product_options"), "read the product list")).toEqual([...FUNDING_PRODUCTS]);
});
