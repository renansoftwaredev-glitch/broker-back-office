import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fromBase64, generateDataKey, seal, toBase64, unseal, unwrapKey, wrapKey } from "@/lib/vault/crypto";
import { documentContext, valueContext } from "@/lib/vault/files";

// The vault's server actions (Funding Task 8) against the fake database, with a fake Storage behind the service-role client and a KEK made
// here (never .env.local). The crypto is real: what the fake database receives is checked by opening it again.
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const storage = vi.hoisted(() => ({ calls: [] as unknown[][], exists: true }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    storage: {
      from: (bucket: string) => ({
        createSignedUploadUrl: async (path: string) => {
          storage.calls.push(["upload", bucket, path]);
          return { data: { signedUrl: `http://storage.test/upload/${path}?token=up`, path, token: "up" }, error: null };
        },
        createSignedUrl: async (path: string, seconds: number) => {
          storage.calls.push(["download", bucket, path, seconds]);
          return { data: { signedUrl: `http://storage.test/${path}?token=down` }, error: null };
        },
        exists: async (path: string) => {
          storage.calls.push(["exists", bucket, path]);
          return { data: storage.exists, error: null };
        },
      }),
    },
  }),
}));

import { beginVaultUpload, finishVaultUpload, openVaultItem, recordCallBack, saveVaultValue } from "@/lib/actions/vault";
import { kek } from "@/lib/vault/server";
import { fake, failure } from "./fake-supabase";

const KEK = generateDataKey();
const PATH = "7/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f80";
// bytea arrives at PostgREST as "\x" and hex
const bytes = (hex: unknown) => Uint8Array.from(Buffer.from(String(hex).replace(/^\\x/, ""), "hex"));
const payload = (key: string) => fake.one(key).payload as Record<string, unknown>;
const review = { reason: "review", reason_text: "" } as const;

beforeEach(() => {
  fake.reset();
  storage.calls = [];
  storage.exists = true;
  process.env.VAULT_KEK_V1 = toBase64(KEK);
});
afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- the KEK

test("a wrong-length KEK fails without printing it", async () => {
  const short = toBase64(generateDataKey().subarray(0, 16));
  for (const value of [short, "", "not base64 at all!", undefined]) {
    if (value === undefined) delete process.env.VAULT_KEK_V1;
    else process.env.VAULT_KEK_V1 = value;
    expect(() => kek()).toThrow(new Error("VAULT_KEK_V1 is missing or not 32 bytes"));
  }
  process.env.VAULT_KEK_V1 = short;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(saveVaultValue({ client_id: 7, contact_id: 3, kind: "ssn", value: "123-45-6789" })).rejects.toThrow("VAULT_KEK_V1 is missing or not 32 bytes");
  expect(JSON.stringify(log.mock.calls)).not.toContain(short);
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]);
});

test("the KEK comes from an allow-list by version, never from an environment variable named by the stored value", () => {
  expect(kek("v1").key).toEqual(KEK);
  process.env.VAULT_KEK_V2 = toBase64(generateDataKey());
  for (const version of ["v2", "VAULT_KEK_V1", "../v1", "__proto__", "constructor", "toString"]) {
    expect(() => kek(version)).toThrow("Unknown vault key version");
  }
  delete process.env.VAULT_KEK_V2;
});

// ---------------------------------------------------------------- uploads

test("beginVaultUpload accepts text/plain only for a dispute letter", async () => {
  const letter = { client_id: 7, contact_id: 3, opportunity_id: null, mime: "text/plain", size: 120 };
  expect(await beginVaultUpload({ ...letter, class: "bank_statement" })).toMatchObject({ ok: false, fieldErrors: { mime: "Plain text is only for dispute letters" } });
  expect(fake.calls).toEqual([]);

  fake.ok("rpc.vault_document_begin", [{ id: 41, storage_path: PATH, file_name: "dispute-letter-1.txt" }]);
  const result = await beginVaultUpload({ ...letter, class: "dispute_letter" });
  expect(result).toEqual({ ok: true, data: { id: 41, path: PATH, uploadToken: "up", key: expect.any(String) } });
  expect(payload("rpc.vault_document_begin")).toMatchObject({ p_client_id: 7, p_contact_id: 3, p_opportunity_id: null, p_class: "dispute_letter", p_mime: "text/plain", p_size: 120, p_kek_version: "v1" });
});

test("beginVaultUpload wraps a fresh data key with the KEK and returns the key with Storage's upload token", async () => {
  fake.ok("rpc.vault_document_begin", [{ id: 41, storage_path: PATH, file_name: "bank-statement-1.pdf" }]);
  const result = await beginVaultUpload({ client_id: 7, contact_id: null, opportunity_id: 12, class: "bank_statement", mime: "application/pdf", size: 2048 });
  if (!result.ok) throw new Error(result.error);
  const wrapped = bytes(payload("rpc.vault_document_begin").p_wrapped_key);
  expect(await unwrapKey(KEK, wrapped)).toEqual(fromBase64(result.data.key)); // the wrapped key the database keeps opens to the key the browser gets
  expect(storage.calls).toEqual([["upload", "vault", PATH]]);
});

// Task QF-2 (QA-1 F4): an agreement file uploaded on a lender's page is that lender's from its first row
test("beginVaultUpload ties a lender agreement to the lender it was uploaded for; other uploads name none", async () => {
  fake.ok("rpc.vault_document_begin", [{ id: 41, storage_path: PATH, file_name: "lender-agreement-3.pdf" }]);
  await beginVaultUpload({ client_id: 7, contact_id: null, opportunity_id: null, lender_id: 18, class: "lender_agreement", mime: "application/pdf", size: 2048 });
  expect(payload("rpc.vault_document_begin")).toMatchObject({ p_client_id: 7, p_class: "lender_agreement", p_lender_id: 18 });
  fake.reset();
  fake.ok("rpc.vault_document_begin", [{ id: 42, storage_path: PATH, file_name: "bank-statement-1.pdf" }]);
  await beginVaultUpload({ client_id: 7, contact_id: null, opportunity_id: 12, class: "bank_statement", mime: "application/pdf", size: 2048 });
  expect(payload("rpc.vault_document_begin")).not.toHaveProperty("p_lender_id");
  expect(await beginVaultUpload({ client_id: 7, contact_id: null, opportunity_id: null, lender_id: 0, class: "lender_agreement", mime: "application/pdf", size: 2 })).toMatchObject({
    ok: false, fieldErrors: { lender_id: expect.any(String) },
  });
});

// grants Task 2 fix round 1: grant evidence is bound to a grant workspace's company, so only that workspace's own upload makes it
test("beginVaultUpload refuses grant evidence before any call", async () => {
  const upload = { client_id: 7, contact_id: 3, opportunity_id: null, mime: "application/pdf", size: 10 };
  expect(await beginVaultUpload({ ...upload, class: "grant_evidence" })).toMatchObject({
    ok: false, fieldErrors: { class: "Upload grant evidence from the grant workspace's Documents tab." },
  });
  expect(fake.calls).toEqual([]);
});

test("beginVaultUpload refuses a type off the list, an empty file and one over 25 MB before any call", async () => {
  const upload = { client_id: 7, contact_id: 3, opportunity_id: null, class: "identity" as const };
  expect(await beginVaultUpload({ ...upload, mime: "text/html", size: 10 })).toMatchObject({ ok: false, fieldErrors: { mime: "Upload a PDF, JPEG, PNG or HEIC file" } });
  expect(await beginVaultUpload({ ...upload, mime: "image/png", size: 0 })).toMatchObject({ ok: false, fieldErrors: { size: "This file is empty" } });
  expect(await beginVaultUpload({ ...upload, mime: "image/png", size: 25 * 1024 * 1024 + 1 })).toMatchObject({ ok: false, fieldErrors: { size: "Files can be at most 25 MB" } });
  expect(fake.calls).toEqual([]);
});

// grants Task 11 (T11-b): the general vault takes no DOCX (only a grant workspace's upload does), so the words list the types it takes, and
// the database's own type refusal (22023) reads the same, never as a raw error
test("beginVaultUpload refuses a DOCX in the type's words, and the database's type refusal reads the same", async () => {
  const upload = { client_id: 7, contact_id: 3, opportunity_id: null, class: "business_document" as const, size: 10 };
  const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  expect(await beginVaultUpload({ ...upload, mime: docx })).toMatchObject({ ok: false, fieldErrors: { mime: "Upload a PDF, JPEG, PNG or HEIC file" } });
  expect(fake.calls).toEqual([]);
  fake.fail("rpc.vault_document_begin", failure("22023", "unknown file type"));
  expect(await beginVaultUpload({ ...upload, mime: "image/heic" })).toEqual({
    ok: false, error: "Check the highlighted fields.", fieldErrors: { mime: "Upload a PDF, JPEG, PNG or HEIC file" },
  });
});

test("a path the database returns outside the client is refused before any Storage call", async () => {
  fake.ok("rpc.vault_document_begin", [{ id: 41, storage_path: "8/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f80", file_name: "identity-1.pdf" }]);
  await expect(beginVaultUpload({ client_id: 7, contact_id: 3, opportunity_id: null, class: "identity", mime: "application/pdf", size: 10 })).rejects.toThrow("Vault path outside the client");
  expect(storage.calls).toEqual([]);
});

test("finishVaultUpload refuses unless the object is in Storage", async () => {
  fake.ok("vault_documents.select", { client_id: 7, storage_path: PATH });
  storage.exists = false;
  expect(await finishVaultUpload({ id: 41 })).toEqual({ ok: false, error: "The file did not arrive. Upload it again." });
  expect(fake.all("rpc.vault_document_complete")).toEqual([]);

  storage.exists = true;
  expect(await finishVaultUpload({ id: 41 })).toEqual({ ok: true, data: { id: 41 } });
  expect(payload("rpc.vault_document_complete")).toEqual({ p_document_id: 41 });
  expect(storage.calls).toEqual([["exists", "vault", PATH], ["exists", "vault", PATH]]);
});

// ---------------------------------------------------------------- values

test("saveVaultValue sends ciphertext and the last four only", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await saveVaultValue({ client_id: 7, contact_id: 3, kind: "ssn", value: "123-45-6789" })).toEqual({ ok: true, data: { last4: "6789" } });
  const args = payload("rpc.vault_value_set");
  expect(JSON.stringify(args)).not.toContain("123456789");
  expect(JSON.stringify(args)).not.toContain("123-45-6789");
  expect(args).toMatchObject({ p_client_id: 7, p_contact_id: 3, p_kind: "ssn", p_last4: "6789", p_kek_version: "v1" });
  // the ciphertext is the value sealed under its row's context (FR19): it opens there and nowhere else
  const dataKey = await unwrapKey(KEK, bytes(args.p_wrapped_key));
  const sealed = bytes(args.p_ciphertext);
  expect(new TextDecoder().decode(await unseal(dataKey, sealed, valueContext(7, 3, "ssn")))).toBe("123456789");
  await expect(unseal(dataKey, sealed, valueContext(7, 4, "ssn"))).rejects.toThrow("cannot decrypt");
  await expect(unseal(dataKey, sealed, valueContext(7, 3, "itin"))).rejects.toThrow("cannot decrypt");
  expect(log).not.toHaveBeenCalled();
});

test("nine digits SSA never issues as an SSN say so, and point an ITIN to its own kind (Task 92-6 m2)", async () => {
  const result = await saveVaultValue({ client_id: 7, contact_id: 3, kind: "ssn", value: "912-34-5678" });
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { value: "That is not a valid SSN. An ITIN starts with 9: choose ITIN." } });
  expect(fake.calls).toEqual([]);
});

test("an invalid value is a field error that does not repeat it", async () => {
  const result = await saveVaultValue({ client_id: 7, contact_id: 3, kind: "ssn", value: "12-345" });
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { value: "Enter the 9 digits of the SSN" } });
  expect(JSON.stringify(result)).not.toContain("12-345");
  expect(fake.calls).toEqual([]);
});

test("replacing a stored value without the vault power gets the vault message; a held value the legal-hold message", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.vault_value_set", failure("CR007"));
  expect(await saveVaultValue({ client_id: 7, contact_id: 3, kind: "ssn", value: "123456789" })).toEqual({
    ok: false,
    error: "Only owners, admins and staff with vault access can replace a stored value.",
  });
  fake.fail("rpc.vault_value_set", failure("55000"));
  expect(await saveVaultValue({ client_id: 7, contact_id: 3, kind: "ssn", value: "123456789" })).toEqual({ ok: false, error: "This item is under legal hold." });
  fake.fail("rpc.vault_value_set", failure("XX000"));
  const other = await saveVaultValue({ client_id: 7, contact_id: 3, kind: "ssn", value: "123456789" });
  expect(other).toEqual({ ok: false, error: "Could not save the number. Please try again." });
  expect(JSON.stringify([log.mock.calls, other])).not.toContain("123456789");
});

// C603 (EN1000 B14): a stored account number changes only after a call-back to the contact's number on file is recorded by a person
test("C603: replacing a stored account number before its call-back gets plain words; the call-back is recorded and names the number", async () => {
  fake.fail("rpc.vault_value_set", failure("VT001"));
  expect(await saveVaultValue({ client_id: 7, contact_id: 3, kind: "account_number", value: "12345678" })).toEqual({
    ok: false,
    error: "A stored account number changes only after a call-back. Call the contact on the number on file, confirm the new account with them, press Record the call-back, then save the new number.",
  });
  fake.ok("rpc.vault_callback_record", { phone_last4: "0101", called_at: "2026-11-23T15:00:00Z" });
  expect(await recordCallBack({ client_id: 7, contact_id: 3, last4: " 5678 " })).toEqual({ ok: true, data: { phoneLast4: "0101" } });
  expect(payload("rpc.vault_callback_record")).toEqual({ p_client_id: 7, p_contact_id: 3, p_last4: "5678" });
  fake.fail("rpc.vault_callback_record", failure("VT002"));
  expect(await recordCallBack({ client_id: 7, contact_id: 3, last4: "5678" })).toEqual({
    ok: false,
    error: "This contact has no phone number on file, so no call-back can be recorded. Keep the stored account number until a change is confirmed by phone.",
  });
  fake.fail("rpc.vault_callback_record", failure("CR007"));
  expect(await recordCallBack({ client_id: 7, contact_id: 3, last4: "5678" })).toEqual({ ok: false, error: "Only owners, admins and staff with vault access can replace a stored value." });
});

// C603 fix round 1 (security M1, correctness I1): the number called is one known before the change, and the person types the confirmed
// account's last four, which the saved number must end in
test("C603 fix 1: a recently changed number, a wrong last four and a missing last four each get their own words", async () => {
  fake.fail("rpc.vault_callback_record", failure("VT003"));
  expect(await recordCallBack({ client_id: 7, contact_id: 3, last4: "5678" })).toEqual({
    ok: false,
    error: "The phone number on file changed in the last 30 days, so it is not a known number yet. Call a number known before the change, or wait until it is 30 days old.",
  });
  fake.reset();
  expect(await recordCallBack({ client_id: 7, contact_id: 3, last4: "56a8" })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { last4: "Enter the last 4 digits of the new account number" },
  });
  expect(fake.calls).toEqual([]);
  fake.fail("rpc.vault_value_set", failure("VT004"));
  expect(await saveVaultValue({ client_id: 7, contact_id: 3, kind: "account_number", value: "87654321" })).toEqual({
    ok: false,
    error: "The new account number does not end in the 4 digits recorded with the call-back. Check the number with the contact, or record a new call-back.",
  });
});

// ---------------------------------------------------------------- opening

test("a step-up refusal asks for the code and returns no key", async () => {
  fake.ok("rpc.vault_open", { ok: false, code: "STEP_UP" });
  const result = await openVaultItem({ kind: "document", id: 41, ...review });
  expect(result).toEqual({ ok: true, data: { stepUp: true } });
  expect(payload("rpc.vault_open")).toEqual({ p_kind: "document", p_id: 41, p_reason: "review", p_reason_text: "" });
  expect(storage.calls).toEqual([]);
  expect(fake.all("vault_documents.select")).toEqual([]);
});

test("an Other reason without text is a field error", async () => {
  expect(await openVaultItem({ kind: "value", id: 9, reason: "other", reason_text: "   " })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { reason_text: "Say why you are opening it" },
  });
  expect(fake.calls).toEqual([]);
  // the database's REASON refusal with no text reads the same
  fake.ok("rpc.vault_open", { ok: false, code: "REASON" });
  expect(await openVaultItem({ kind: "value", id: 9, reason: "review", reason_text: "" })).toMatchObject({ ok: false, fieldErrors: { reason_text: "Say why you are opening it" } });
});

test("a reason text the database refuses (it holds a number) asks to leave numbers out, without repeating it", async () => {
  fake.ok("rpc.vault_open", { ok: false, code: "REASON" });
  const result = await openVaultItem({ kind: "value", id: 9, reason: "other", reason_text: "SSN 123-45-6789" });
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { reason_text: "Leave numbers such as an SSN out of the reason." } });
  expect(JSON.stringify(result)).not.toContain("6789");
});

test.each([
  ["NO_ACCESS", "You cannot open this item."],
  ["DISPOSED", "This item was disposed of under the retention schedule."],
  ["PENDING", "This file has not finished uploading."],
  ["TOO_MANY", "Too many opens were refused this hour. Try again later."], // QF-3 SA3: the per-user cap on refused opens (words: fix round 1)
  ["MALWARE", "This file did not pass the malware check, so it cannot be opened."], // grants Task 11 (T11-c, spec §11)
  ["SOMETHING_NEW", "Could not open this item. Please try again."],
])("the %s refusal reads in plain words", async (code, message) => {
  fake.ok("rpc.vault_open", { ok: false, code });
  expect(await openVaultItem({ kind: "document", id: 41, ...review })).toEqual({ ok: false, error: message });
  expect(storage.calls).toEqual([]);
});

test("an open the database refuses outright shows a plain message, never its text", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.vault_open", failure("XX000"));
  expect(await openVaultItem({ kind: "document", id: 41, ...review })).toEqual({ ok: false, error: "Could not open this item. Please try again." });
});

test("an opened document returns a 60-second signed URL, its data key, its file name and the class it was sealed under", async () => {
  const dataKey = generateDataKey();
  fake.ok("rpc.vault_open", { ok: true, storage_path: PATH, wrapped_key: toBase64(await wrapKey(KEK, dataKey)), kek_version: "v1", class: "bank_statement" });
  fake.ok("vault_documents.select", { client_id: 7, file_name: "bank-statement-1.pdf" });
  const result = await openVaultItem({ kind: "document", id: 41, ...review });
  expect(result).toEqual({ ok: true, data: { url: `http://storage.test/${PATH}?token=down`, key: toBase64(dataKey), file_name: "bank-statement-1.pdf", class: "bank_statement" } });
  expect(storage.calls).toEqual([["download", "vault", PATH, 60]]);
});

test("an opened value is unsealed on the server under the context the database returns, and under another row's context it does not open", async () => {
  const dataKey = generateDataKey();
  const ciphertext = toBase64(await seal(dataKey, new TextEncoder().encode("123456789"), valueContext(7, 3, "ssn")));
  const opened = { ok: true, ciphertext, wrapped_key: toBase64(await wrapKey(KEK, dataKey)), kek_version: "v1", client_id: 7, contact_id: 3, kind: "ssn" };
  fake.ok("rpc.vault_open", opened);
  expect(await openVaultItem({ kind: "value", id: 9, ...review })).toEqual({ ok: true, data: { value: "123456789" } });

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.ok("rpc.vault_open", { ...opened, contact_id: 4 }); // another contact's row
  const moved = await openVaultItem({ kind: "value", id: 9, ...review });
  expect(moved).toEqual({ ok: false, error: "Could not open this item. Please try again." });
  expect(JSON.stringify([log.mock.calls, moved])).not.toContain("123456789");
  // a document blob carries its row too: the browser unseals with documentContext(id, class) from the database
  const blob = await seal(dataKey, new Uint8Array([1, 2, 3]), documentContext(41, "bank_statement"));
  await expect(unseal(dataKey, blob, documentContext(42, "bank_statement"))).rejects.toThrow("cannot decrypt");
});

test("a KEK version off the allow-list does not open", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const dataKey = generateDataKey();
  fake.ok("rpc.vault_open", { ok: true, storage_path: PATH, wrapped_key: toBase64(await wrapKey(KEK, dataKey)), kek_version: "v9", class: "identity" });
  await expect(openVaultItem({ kind: "document", id: 41, ...review })).rejects.toThrow("Unknown vault key version");
  expect(storage.calls).toEqual([]);
});
