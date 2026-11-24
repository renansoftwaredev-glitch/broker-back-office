// The vault end to end against the local Supabase and its Storage (Funding Task 8): the server actions run with a real member session (a
// staff member assigned to the client without the vault grant, and an owner), each signed in with the publishable key and verified with
// TOTP, as the app's cookie session would be. The browser's half (seal, upload to the signed URL, fetch and unseal) is done here the way
// the components do it.
import { randomBytes, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Database } from "@/lib/database.types";
import { fromBase64, seal, unseal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, ok, removeUser, signedInMember } from "./db";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { GET as disposeGet, POST as disposePost } from "@/app/api/vault/dispose/route";
import { beginVaultUpload, finishVaultUpload, openVaultItem, saveVaultValue } from "@/lib/actions/vault";
import { disposeDue, removeListed } from "@/lib/vault/dispose";
import { objectExists, signedDownload, signedUpload } from "@/lib/vault/server";

type Member = { id: string; client: SupabaseClient<Database> };

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const emails: string[] = [];
const paths: string[] = [];
const plain = new TextEncoder().encode(`%PDF-1.7\n${"Statement line 4421.07\n".repeat(400)}%%EOF\n`);
let fx: Fixture;
let clientId: number;
let otherClientId: number;
let contactId: number;
let owner: Member;
let staff: Member;
let documentId: number;

// A member of the fixture's agency with a TOTP factor, signed in and verified just now (MFA fresh).
async function member(role: "owner" | "staff"): Promise<Member> {
  const email = `vault-${role}-${stamp}@example.test`;
  emails.push(email);
  const { id, client } = await signedInMember(admin, fx.agencyId, email, role);
  if (role === "staff") ok(await admin.from("client_assignments").insert({ agency_id: fx.agencyId, client_id: clientId, user_id: id }).select("client_id"), "assign the staff member");
  return { id, client };
}

const as = (who: Member) => {
  session.client = who.client;
};

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client("Vault", { connect: false })).id;
  otherClientId = (await fx.client("Other", { connect: false })).id;
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin" }).select("id").single(), "make a contact").id;
  owner = await member("owner");
  staff = await member("staff");
});

afterAll(async () => {
  if (paths.length > 0) await admin.storage.from("vault").remove(paths);
  for (const email of emails) await removeUser(admin, email);
  await fx?.cleanup();
});

test("a staff upload lands encrypted: the stored object is not the file and unseals with the issued key", async () => {
  as(staff);
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: null, class: "bank_statement", mime: "application/pdf", size: plain.length });
  if (!begun.ok) throw new Error(begun.error);
  const { id, path, uploadToken, key } = begun.data;
  documentId = id;
  paths.push(path);
  expect(path).toMatch(new RegExp(`^${clientId}/[0-9a-f-]{36}$`));
  expect(await finishVaultUpload({ id })).toEqual({ ok: false, error: "The file did not arrive. Upload it again." }); // nothing uploaded yet

  // the browser's half: seal under the row's context, then straight to Storage with the signed upload token
  const sealed = await seal(fromBase64(key), plain, documentContext(id, "bank_statement"));
  const refused = await staff.client.storage.from("vault").uploadToSignedUrl(path, uploadToken, sealed, { contentType: "application/pdf" });
  expect(refused.error).not.toBeNull(); // the bucket takes sealed bytes only (application/octet-stream)
  const upload = await staff.client.storage.from("vault").uploadToSignedUrl(path, uploadToken, sealed, { contentType: "application/octet-stream" });
  expect(upload.error).toBeNull();
  expect(await finishVaultUpload({ id })).toEqual({ ok: true, data: { id } });

  const { data: blob, error } = await admin.storage.from("vault").download(path);
  if (error) throw new Error(`could not download: ${error.message}`);
  const stored = new Uint8Array(await blob.arrayBuffer());
  expect(stored.length).toBe(plain.length + 29); // version byte, IV and tag
  expect(Buffer.from(stored).includes("Statement line")).toBe(false);
  expect(Buffer.from(stored).subarray(0, 5).toString("latin1")).not.toBe("%PDF-");
  expect(await unseal(fromBase64(key), stored, documentContext(id, "bank_statement"))).toEqual(plain);
  await expect(unseal(fromBase64(key), stored, documentContext(id + 1, "bank_statement"))).rejects.toThrow("cannot decrypt"); // FR19

  const row = ok(await admin.from("vault_documents").select("status, file_name, uploaded_by, mime, size_bytes, contact_id").eq("id", id).single(), "read the document");
  expect(row).toEqual({ status: "stored", file_name: "bank-statement-1.pdf", uploaded_by: staff.id, mime: "application/pdf", size_bytes: plain.length, contact_id: contactId });
});

test("the owner opens it after a fresh verify; the object at the signed URL unseals to the original bytes", async () => {
  as(staff); // staff without the vault grant: refused, and the attempt is logged
  expect(await openVaultItem({ kind: "document", id: documentId, reason: "review", reason_text: "" })).toEqual({ ok: false, error: "You cannot open this item." });

  as(owner);
  const opened = await openVaultItem({ kind: "document", id: documentId, reason: "submission", reason_text: "" });
  if (!opened.ok || !("url" in opened.data)) throw new Error(`not opened: ${JSON.stringify(opened)}`);
  expect(opened.data).toEqual({ url: expect.any(String), key: expect.any(String), file_name: "bank-statement-1.pdf", class: "bank_statement", mime: "application/pdf" }); // SEC-1: the row's type, checked again on open
  const response = await fetch(opened.data.url);
  expect(response.ok).toBe(true);
  const sealed = new Uint8Array(await response.arrayBuffer());
  expect(await unseal(fromBase64(opened.data.key), sealed, documentContext(documentId, opened.data.class))).toEqual(plain);

  const log = ok(await admin.from("vault_access_log").select("user_id, action, reason, refusal").eq("item_id", documentId).eq("item_kind", "document").order("id"), "read the log");
  expect(log).toEqual([
    { user_id: staff.id, action: "upload", reason: null, refusal: null },
    { user_id: staff.id, action: "failed_attempt", reason: null, refusal: "NO_ACCESS" },
    { user_id: owner.id, action: "download", reason: "submission", refusal: null },
  ]);
});

test("a number saved through the server reveals for the owner, and staff without the grant cannot replace it", async () => {
  as(staff); // the first save of a kind needs client access only
  expect(await saveVaultValue({ client_id: clientId, contact_id: contactId, kind: "ssn", value: "123-45-6789" })).toEqual({ ok: true, data: { last4: "6789" } });
  expect(await saveVaultValue({ client_id: clientId, contact_id: contactId, kind: "ssn", value: "234-56-7890" })).toEqual({
    ok: false,
    error: "Only owners, admins and staff with vault access can replace a stored value.",
  });
  const value = ok(await admin.from("vault_values").select("id, last4").match({ client_id: clientId, contact_id: contactId, kind: "ssn" }).single(), "read the value");
  expect(value.last4).toBe("6789");

  as(owner);
  expect(await openVaultItem({ kind: "value", id: value.id, reason: "other", reason_text: "" })).toMatchObject({ ok: false, fieldErrors: { reason_text: "Say why you are opening it" } });
  expect(await openVaultItem({ kind: "value", id: value.id, reason: "client_request", reason_text: "" })).toEqual({ ok: true, data: { value: "123456789" } });
});

test("a path outside the client is refused before any Storage call", async () => {
  const spy = vi.spyOn(globalThis, "fetch");
  const uuid = randomUUID();
  for (const path of [`${otherClientId}/${uuid}`, `${clientId}/../${otherClientId}/${uuid}`, `${clientId}${uuid}`, `${clientId}/${uuid}/x`, `/${clientId}/${uuid}`]) {
    await expect(signedUpload(clientId, path)).rejects.toThrow("Vault path outside the client");
    await expect(signedDownload(clientId, path)).rejects.toThrow("Vault path outside the client");
    await expect(objectExists(clientId, path)).rejects.toThrow("Vault path outside the client");
  }
  expect(spy).not.toHaveBeenCalled();
  spy.mockRestore();
});

// ---------------------------------------------------------------- the daily disposal (Funding Task 9)

// An upload begun 3 hours ago (past the signed upload token's 2 hours) and never finished; with `file`, its sealed file did arrive.
async function abandonedUpload(file: boolean): Promise<{ id: number; path: string }> {
  as(staff);
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: contactId, opportunity_id: null, class: "identity", mime: "image/png", size: 4 });
  if (!begun.ok) throw new Error(begun.error);
  const { id, path, uploadToken, key } = begun.data;
  paths.push(path);
  if (file) {
    const sealed = await seal(fromBase64(key), new Uint8Array([1, 2, 3, 4]), documentContext(id, "identity"));
    const upload = await staff.client.storage.from("vault").uploadToSignedUrl(path, uploadToken, sealed, { contentType: "application/octet-stream" });
    if (upload.error) throw new Error(`could not upload: ${upload.error.message}`);
  }
  ok(await admin.from("vault_documents").update({ created_at: new Date(Date.now() - 3 * 3_600_000).toISOString() }).eq("id", id).select("id"), "age the upload");
  return { id, path };
}

const stored = async (path: string) => (await admin.storage.from("vault").exists(path)).data === true;
const disposeLog = async (kind: "document" | "value", id: number) =>
  ok(await admin.from("vault_access_log").select("user_id").match({ item_kind: kind, item_id: id, action: "dispose" }), "read the dispose log");

test("disposal removes the object and the key and keeps the record", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const documentPath = ok(await admin.from("vault_documents").select("storage_path").eq("id", documentId).single(), "read the document").storage_path;
  const valueId = ok(await admin.from("vault_values").select("id").match({ client_id: clientId, contact_id: contactId, kind: "ssn" }).single(), "read the value").id;
  // past their dates (the retention triggers run only when the received date, contact or deal changes)
  ok(await admin.from("vault_documents").update({ retain_until: "2020-01-01" }).eq("id", documentId).select("id"), "date the document");
  ok(await admin.from("vault_values").update({ retain_until: "2020-01-01" }).eq("id", valueId).select("id"), "date the value");
  const partial = await abandonedUpload(true);
  const empty = await abandonedUpload(false);
  expect(await stored(documentPath)).toBe(true);
  expect(await stored(partial.path)).toBe(true);

  // while another run holds the lease, a run touches nothing
  const lease = ok(await admin.rpc("vault_dispose_claim"), "take the lease");
  try {
    expect(await disposeDue(admin)).toEqual({ disposed: 0 });
    expect(ok(await admin.from("vault_documents").select("status").eq("id", documentId).single(), "read the document").status).toBe("stored");
  } finally {
    expect((await admin.rpc("vault_dispose_release", { p_lock: lease })).error).toBeNull();
  }

  // a run whose Storage calls fail: the database half is done (keys gone, records disposed), the files stay for the next run
  const flaky = {
    rpc: (admin.rpc as (...args: unknown[]) => unknown).bind(admin), // a plain function: bind over the generated rpc types is too deep for tsc
    storage: { from: () => ({ remove: async () => ({ data: null, error: { message: "Storage is down", status: 503 } }) }) },
  } as unknown as SupabaseClient<Database>;
  await disposeDue(flaky);
  expect(ok(await admin.from("vault_documents").select("status").eq("id", documentId).single(), "read the document").status).toBe("disposed");
  expect(await stored(documentPath)).toBe(true);
  expect(await stored(partial.path)).toBe(true);

  // the next run removes them; a file that is not there counts as removed
  const run = await disposeDue(admin);
  expect(run.disposed).toBeGreaterThanOrEqual(2);
  expect(await stored(documentPath)).toBe(false);
  expect(await stored(partial.path)).toBe(false);
  const rows = ok(await admin.from("vault_documents").select("id, status, disposed_at").in("id", [documentId, partial.id, empty.id]).order("id"), "read the documents");
  expect(rows).toEqual([
    { id: documentId, status: "disposed", disposed_at: expect.any(String) }, // the record stays
    { id: partial.id, status: "disposed", disposed_at: expect.any(String) }, // a file arrived: its record stays too
  ]); // the upload whose file never arrived is gone
  expect(ok(await admin.from("vault_values").select("disposed_at").eq("id", valueId).single(), "read the value").disposed_at).not.toBeNull();
  for (const [kind, id] of [["document", documentId], ["document", partial.id], ["document", empty.id], ["value", valueId]] as const) {
    expect(await disposeLog(kind, id), `${kind} ${id}`).toEqual([{ user_id: null }]); // once, by the system
  }

  // the keys are gone: the owner, freshly verified, is told so in plain words
  as(owner);
  expect(await openVaultItem({ kind: "document", id: documentId, reason: "review", reason_text: "" })).toEqual({ ok: false, error: "This item was disposed of under the retention schedule." });
  expect(await openVaultItem({ kind: "value", id: valueId, reason: "review", reason_text: "" })).toEqual({ ok: false, error: "This item was disposed of under the retention schedule." });

  expect(await disposeDue(admin)).toEqual({ disposed: 0 }); // nothing left: running again changes nothing
  expect(JSON.stringify(log.mock.calls)).not.toContain("Storage is down");
  log.mockRestore();
});

test("the dispose route answers 401 to a wrong bearer and 405 to GET", async () => {
  const secret = "dispose-secret-for-tests-0123456789";
  const call = (authorization?: string) =>
    disposePost(new Request("http://localhost:3000/api/vault/dispose", { method: "POST", headers: authorization ? { Authorization: authorization } : {} }));
  vi.stubEnv("WORKER_SECRET", "");
  expect(await (await call(`Bearer ${secret}`)).json()).toEqual({ error: "Worker not configured" });
  vi.stubEnv("WORKER_SECRET", `${secret}\n`); // trimmed, as the worker route trims it
  try {
    for (const header of [undefined, "Bearer wrong", `Bearer ${secret}x`, `Basic ${secret}`]) {
      const response = await call(header);
      expect(response.status, String(header)).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
    }
    const response = await call(`Bearer ${secret}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ disposed: 0, removed: expect.any(Number) }); // Task 92-11: and the files listed for removal
  } finally {
    vi.unstubAllEnvs();
  }
  const get = disposeGet();
  expect(get.status).toBe(405);
  expect(get.headers.get("Allow")).toBe("POST");
});

// Task 92-11 (C115): a purged client's vault files leave Storage through the Storage API, from the daily run; another client's stay. The
// client row is deleted as the purge deletes it (one delete; the purge itself is pgTAP's vault_removals.test.sql). Counts only in the audit.
test("a deleted client's vault files are removed by the daily run, a run that stopped part way is finished, and no other client's file is touched", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const gone = (await fx.client("Purged", { connect: false })).id;
  const put = async (client: number) => {
    const path = `${client}/${randomUUID()}`;
    const { error } = await admin.storage.from("vault").upload(path, new Uint8Array([1, 2, 3]), { contentType: "application/octet-stream" });
    if (error) throw new Error(`could not upload: ${error.message}`);
    return path;
  };
  const files = [await put(gone), await put(gone), await put(gone)];
  const kept = await put(otherClientId);
  paths.push(kept, ...files);
  ok(await admin.from("clients").delete().eq("id", gone).select("id"), "delete the client, as the purge does");
  const audits = async () =>
    ok(await admin.from("audit_log").select("actor_user_id, before, after").match({ client_id: gone, action: "client.files_removed" }), "read the audit");

  // a run whose Storage calls fail removes nothing and drops nothing
  const flaky = {
    rpc: (admin.rpc as (...args: unknown[]) => unknown).bind(admin), // a plain function: bind over the generated rpc types is too deep for tsc
    storage: { from: () => ({ remove: async () => ({ data: null, error: { message: "Storage is down", status: 503 } }) }) },
  } as unknown as SupabaseClient<Database>;
  await removeListed(flaky);
  for (const path of files) expect(await stored(path)).toBe(true);
  // a run stopped after Storage removed one file and before the database heard of it; the next run finishes the client
  expect((await admin.storage.from("vault").remove([files[0]!])).error).toBeNull();
  expect(await audits()).toEqual([]);
  expect(await removeListed(admin, 2)).toBeGreaterThanOrEqual(3);
  for (const path of files) expect(await stored(path)).toBe(false);
  expect(await stored(kept)).toBe(true);
  expect(await audits()).toEqual([{ actor_user_id: null, before: null, after: { files: 3 } }]); // by the system, the count only
  await removeListed(admin);
  expect(await audits()).toHaveLength(1); // running again changes nothing
  expect(JSON.stringify(log.mock.calls)).not.toContain("Storage is down");
  log.mockRestore();
});
