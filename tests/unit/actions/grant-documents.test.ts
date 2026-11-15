// Grant intelligence Task 11 (spec §4.3.1, §9.3, §11; rulings T11-a, T11-b, T11-d, T11-f, T11-h): the Documents tab's actions against the
// fake database. The upload begins through grant_document_begin (a PDF or a DOCX, checked first); "Use as grant evidence" checks the
// company rule before the call, as the database does; Read it anyway and Try again go to their functions; every refusal is said in its own
// house words, so a missing vault power never reads as "Sign in again with MFA".
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fromBase64, generateDataKey, toBase64, unwrapKey } from "@/lib/vault/crypto";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    storage: {
      from: () => ({
        createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `http://storage.test/upload/${path}?token=up`, path, token: "up" }, error: null }),
      }),
    },
  }),
}));

import { ADMIN_ONLY, CODE_MESSAGES } from "@/lib/actions/common";
import { linkVaultDocument, readUnscanned, retryExtraction, saveUnscannedPolicy, startGrantUpload } from "@/lib/actions/grant-documents";
import { failure, fake } from "./fake-supabase";

const KEK = generateDataKey();
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const WORKSPACE = { id: 31, client_id: 7, company_id: 10, status: "active" };
const PATH = "7/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f80";
const VAULT_POWER = "Only owners, admins and staff with vault access can use an existing vault document as grant evidence.";
const NOT_FOUND = "This grant workspace was not found. Open Grant customers again.";
const rpcs = () => fake.calls.filter((c) => c.key.startsWith("rpc.grant_")).map((c) => c.key);
const upload = { workspace_id: 31, kind: "business_plan", mime: "application/pdf", size: 2048 } as const;
const candidate = (over: Record<string, unknown> = {}) => ({
  id: 50, class: "business_document", status: "stored", mime: "application/pdf", company_id: null, contacts: { company_id: 10 }, opportunities: null, ...over,
});

beforeEach(() => {
  fake.reset();
  process.env.VAULT_KEK_V1 = toBase64(KEK);
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_workspaces.select", WORKSPACE);
  fake.ok("grant_documents.select", { id: 5, workspace_id: 31 });
  fake.ok("vault_documents.select", candidate());
  fake.ok("rpc.grant_document_begin", [{ id: 50, storage_path: PATH, file_name: "grant-evidence-1.pdf", grant_document_id: 5 }]);
  fake.ok("rpc.grant_document_link", 6);
});
afterEach(() => vi.restoreAllMocks());

test("startGrantUpload begins the grant upload with a fresh data key wrapped by the KEK, and returns Storage's upload token", async () => {
  const result = await startGrantUpload(upload);
  expect(result).toMatchObject({ ok: true, data: { id: 50, grant_document_id: 5, path: PATH, uploadToken: "up" } });
  const sent = fake.one("rpc.grant_document_begin").payload as Record<string, unknown>;
  expect(sent).toMatchObject({ p_workspace_id: 31, p_kind: "business_plan", p_mime: "application/pdf", p_size: 2048, p_kek_version: "v1" });
  const wrapped = Uint8Array.from(Buffer.from(String(sent.p_wrapped_key).replace(/^\\x/, ""), "hex"));
  if (!result.ok) throw new Error(result.error);
  expect(await unwrapKey(KEK, wrapped)).toEqual(fromBase64(result.data.key));
});

test("T11-b: a DOCX begins as a grant upload; any other type is refused in the type's words before any call", async () => {
  expect(await startGrantUpload({ ...upload, mime: DOCX })).toMatchObject({ ok: true });
  expect((fake.one("rpc.grant_document_begin").payload as Record<string, unknown>).p_mime).toBe(DOCX);
  fake.calls = [];
  for (const mime of ["image/png", "application/vnd.ms-word.document.macroEnabled.12", "text/plain"]) {
    expect(await startGrantUpload({ ...upload, mime })).toMatchObject({ ok: false, fieldErrors: { mime: "Upload a PDF or a Word (DOCX) file" } });
  }
  expect(await startGrantUpload({ ...upload, size: 0 })).toMatchObject({ ok: false, fieldErrors: { size: "This file is empty" } });
  expect(await startGrantUpload({ ...upload, kind: "scrapbook" as never })).toMatchObject({ ok: false, fieldErrors: { kind: "Choose what kind of document this is" } });
  expect(fake.calls).toEqual([]);
  // the database's own type refusal reads the same (never a raw 22023), by its code alone (fix wave B: never by message text)
  fake.fail("rpc.grant_document_begin", failure("22023", "any text"));
  expect(await startGrantUpload(upload)).toMatchObject({ ok: false, fieldErrors: { mime: "Upload a PDF or a Word (DOCX) file" } });
});

test("an archived workspace, one not reached and a plan without the grant desk are refused before the upload begins", async () => {
  fake.ok("grant_workspaces.select", { ...WORKSPACE, status: "archived" });
  expect(await startGrantUpload(upload)).toEqual({ ok: false, error: "This grant workspace is archived. An owner or admin can restore it." });
  fake.ok("grant_workspaces.select", null);
  expect(await startGrantUpload(upload)).toEqual({ ok: false, error: NOT_FOUND });
  fake.ok("grant_workspaces.select", WORKSPACE);
  fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: [], usage: {} }]);
  expect(await startGrantUpload(upload)).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
  expect(rpcs()).toEqual([]);
});

test("T11-d: the database's 42501 reads as not found, never as a sign-in problem", async () => {
  fake.fail("rpc.grant_document_begin", failure("42501", "workspace not found"));
  expect(await startGrantUpload(upload)).toEqual({ ok: false, error: NOT_FOUND });
});

test("T11-h: Use as grant evidence checks the company rule before the call, in GR001's words", async () => {
  expect(await linkVaultDocument({ workspace_id: 31, vault_document_id: 50, kind: "other" })).toEqual({ ok: true, data: { grant_document_id: 6 } });
  expect(fake.one("rpc.grant_document_link").payload).toEqual({ p_workspace_id: 31, p_vault_document_id: 50, p_kind: "other" });
  fake.calls = [];
  for (const other of [candidate({ contacts: { company_id: 20 } }), candidate({ contacts: null }), candidate({ opportunities: { company_id: 20 } }), null]) {
    fake.ok("vault_documents.select", other);
    expect(await linkVaultDocument({ workspace_id: 31, vault_document_id: 50, kind: "other" })).toEqual({ ok: false, error: CODE_MESSAGES.GR001 });
  }
  fake.ok("vault_documents.select", candidate({ class: "identity" }));
  expect(await linkVaultDocument({ workspace_id: 31, vault_document_id: 50, kind: "other" })).toEqual({
    ok: false, error: "ID documents, credit reports, credit repair files and consent records are never grant evidence.",
  });
  expect(rpcs()).toEqual([]);
});

test("T11-d: each refusal of grant_document_link has its own words, by its code alone (fix wave B)", async () => {
  const words = async (code: string, message: string) => {
    fake.failOnce("rpc.grant_document_link", failure(code, message));
    const result = await linkVaultDocument({ workspace_id: 31, vault_document_id: 50, kind: "other" });
    return result.ok ? null : result.error;
  };
  expect(await words("GR017", "raw")).toBe(VAULT_POWER);
  expect(await words("42501", "workspace not found")).toBe(NOT_FOUND);
  expect(await words("GR001", "This document belongs to another company or to none.")).toBe(CODE_MESSAGES.GR001);
  expect(await words("GR015", "raw")).toBe("This document was disposed of under the retention schedule.");
  expect(await words("GR016", "raw")).toBe("ID documents, credit reports, credit repair files and consent records are never grant evidence.");
  expect(await words("GR014", "raw")).toBe("This grant workspace is archived. An owner or admin can restore it.");
  expect(await words("23505", "duplicate key")).toBe("This document is already used as evidence in this workspace.");
  expect(await words("22023", "something new")).toBe("Could not use the document as grant evidence. Please try again.");
  // the old message texts under their old codes no longer decide the words
  expect(await words("22023", "This document has been disposed of.")).toBe("Could not use the document as grant evidence. Please try again.");
  expect(await words("42501", "Only owners, admins and staff with the vault grant can use an existing vault document as grant evidence.")).toBe(NOT_FOUND);
});

test("Read it anyway calls its function for a document of this workspace; GR010 and the other refusals in words", async () => {
  expect(await readUnscanned({ workspace_id: 31, document_id: 5 })).toEqual({ ok: true, data: { document_id: 5 } });
  expect(fake.one("rpc.grant_document_read_unscanned").payload).toEqual({ p_grant_document_id: 5 });
  fake.failOnce("rpc.grant_document_read_unscanned", failure("GR010", "raw"));
  expect(await readUnscanned({ workspace_id: 31, document_id: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.GR010 });
  fake.failOnce("rpc.grant_document_read_unscanned", failure("GR018", "raw"));
  expect(await readUnscanned({ workspace_id: 31, document_id: 5 })).toEqual({ ok: false, error: "This file needs no choice: it is read as it is, or never read." });
  fake.ok("grant_documents.select", null);
  fake.calls = [];
  expect(await readUnscanned({ workspace_id: 31, document_id: 5 })).toEqual({ ok: false, error: "This document was not found. Open Documents again." });
  expect(rpcs()).toEqual([]);
});

test("T11-f: Try again re-queues through grant_document_retry; GR009 asks for Read it anyway first; the job running and nothing to retry say so", async () => {
  expect(await retryExtraction({ workspace_id: 31, document_id: 5 })).toEqual({ ok: true, data: { document_id: 5 } });
  expect(fake.one("rpc.grant_document_retry").payload).toEqual({ p_grant_document_id: 5 });
  fake.failOnce("rpc.grant_document_retry", failure("GR009", "raw"));
  expect(await retryExtraction({ workspace_id: 31, document_id: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.GR009 });
  fake.failOnce("rpc.grant_document_retry", failure("GR020", "raw"));
  expect(await retryExtraction({ workspace_id: 31, document_id: 5 })).toEqual({ ok: false, error: "This document is being read now. Try again in a minute." });
  // fix round 1: an upload whose file has not arrived says so, never "disposed of"
  fake.failOnce("rpc.grant_document_retry", failure("GR011", "This upload has not finished."));
  expect(await retryExtraction({ workspace_id: 31, document_id: 5 })).toEqual({ ok: false, error: "This upload has not finished. If it stopped, upload the file again." });
  expect(CODE_MESSAGES.GR011).toBe("This upload has not finished. If it stopped, upload the file again.");
  fake.failOnce("rpc.grant_document_retry", failure("GR019", "raw"));
  expect(await retryExtraction({ workspace_id: 31, document_id: 5 })).toEqual({ ok: false, error: "This document has nothing to read again. Open Documents again to see where it stands." });
  // fix wave C (L5): staff's fourth Try again of the day, in plain words with no code
  fake.failOnce("rpc.grant_document_retry", failure("GR028", "raw"));
  const capped = await retryExtraction({ workspace_id: 31, document_id: 5 });
  expect(capped).toEqual({ ok: false, error: "Try again was used 3 times on this document today. An owner or admin can try again now, or you can try again tomorrow." });
  expect(JSON.stringify(capped)).not.toMatch(/GR0|\d{5}/);
});

// Task 24 fix round 1 (review 1, Minor 1): the Sources page's rule for unscanned files reaches grant_settings_save with the client's agency
// and the rule chosen; staff and an off-list rule are refused before any call.
test("saveUnscannedPolicy: an owner's Never read is saved for the client's agency", async () => {
  fake.ok("clients.select", { agency_id: 4 });
  fake.ok("agency_members.select", { role: "owner" });
  fake.ok("rpc.grant_settings_save", null);
  expect(await saveUnscannedPolicy({ client_id: 7, policy: "block" })).toEqual({ ok: true, data: { policy: "block" } });
  expect(fake.one("rpc.grant_settings_save").payload).toEqual({ p_agency_id: 4, p_unscanned_policy: "block" });
});

test("saveUnscannedPolicy: staff are refused in code, and GR004 from the database reads in its words", async () => {
  fake.ok("clients.select", { agency_id: 4 });
  fake.ok("agency_members.select", { role: "staff" });
  expect(await saveUnscannedPolicy({ client_id: 7, policy: "allow" })).toEqual({ ok: false, error: ADMIN_ONLY });
  expect(fake.all("rpc.grant_settings_save")).toEqual([]);
  fake.ok("agency_members.select", { role: "admin" });
  fake.fail("rpc.grant_settings_save", failure("GR004", "raw"));
  expect(await saveUnscannedPolicy({ client_id: 7, policy: "allow" })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
});

test("saveUnscannedPolicy: a rule not on the list is a field error, with no call", async () => {
  expect(await saveUnscannedPolicy({ client_id: 7, policy: "scan" as never })).toEqual({
    ok: false, error: expect.any(String), fieldErrors: { policy: "Choose what happens to files not scanned for malware" },
  });
  expect(fake.all("rpc.grant_settings_save")).toEqual([]);
});
