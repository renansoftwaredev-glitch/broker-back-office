// Grant platform Phase 5 Task 4 (spec §5.4, §9.6, §9.7, D5-6; contract C-2) against the local Supabase and its Storage: registerVersion pins a
// version to its stored vault object. The file is uploaded sealed through the Documents tab's own actions (startGrantUpload, then the vault's
// finishVaultUpload), as documents.test.ts does; the fingerprint the action records is checked against the SHA-256 of the bytes this test
// downloads from Storage itself. A stored object cannot be replaced through its signed upload URL (D5-6). A version whose object is missing
// stays fingerprinting and the action says GR503's words.
import { createHash, randomBytes } from "node:crypto";
import { PDFDocument, StandardFonts } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { startGrantUpload } from "@/lib/actions/grant-documents";
import { approveVersionInside, registerVersion, withdrawVersion } from "@/lib/actions/grant-versions";
import { finishVaultUpload } from "@/lib/actions/vault";
import type { Json } from "@/lib/database.types";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";

const admin = localAdmin();
const STAMP = `p5-versions-${Date.now()}`;
const paths: string[] = [];
let fx: Fixture;
let clientId = 0;
let workspaceId = 0;
let applicationId = 0;
let staff: Member;
let owner: Member;

const as = (member: Member) => (session.client = member.client);
async function pdf(line: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([612, 792]).drawText(line, { x: 50, y: 740, size: 11, font });
  return doc.save();
}

// The Documents tab's upload as the browser runs it: begin, seal under the row, send to Storage, then the vault's own finish.
async function uploaded(bytes: Uint8Array) {
  as(staff);
  const begun = await startGrantUpload({ workspace_id: workspaceId, kind: "other", mime: "application/pdf", size: bytes.length });
  if (!begun.ok) throw new Error(begun.error);
  paths.push(begun.data.path);
  const sealed = await seal(fromBase64(begun.data.key), bytes, documentContext(begun.data.id, "grant_evidence"));
  const put = await staff.client.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, sealed, { contentType: "application/octet-stream" });
  if (put.error) throw new Error(`upload: ${put.error.message}`);
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  return begun.data;
}
const version = async (id: number) =>
  ok(await admin.from("grant_application_versions").select("version_no, status, fingerprint, byte_size, file_name").eq("id", id).single(), "read the version");

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant versions ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Juniper Mills LLC" }).select("id").single(), "make the company").id;
  const contact = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Rosa", company_id: company }).select("id").single(), "make the contact").id;
  staff = await fx.member("staff", [clientId]);
  owner = await fx.owner();
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: contact, p_staff: [staff.id] }), "make the workspace");
  const recordId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: STAMP, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity",
      title: "Juniper rural grant (synthetic)", official_url: `https://grants.gov/search-results-detail/${STAMP}`, instruments: ["grant"],
      source_status: "posted", close_date: "2027-06-01", close_time_basis: "unknown", applicant_codes: ["22", "23"], detail: true,
    } as Json,
  }), "write the record")[0]!.id;
  applicationId = ok(await staff.client.rpc("grant_application_start", { p_workspace_id: workspaceId, p_opportunity_id: recordId }), "start the application");
});
afterAll(async () => {
  if (paths.length > 0) await admin.storage.from("vault").remove(paths);
  superuserExec(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id = '${STAMP}')`);
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${STAMP}'`);
  // linked documents are kept (GR003): the test's own are disposed of first, as the approved disposal does, so the agency goes
  if (clientId) {
    superuserExec(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
                   update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
});

it("registerVersion records the SHA-256 of the stored object, which cannot be replaced; approval and withdrawal follow", async () => {
  const file = await uploaded(await pdf("Juniper Mills application, final."));
  // D5-6: the signed upload URL never overwrites the stored object, even when asked to
  const again = await staff.client.storage.from("vault").uploadToSignedUrl(file.path, file.uploadToken, new Uint8Array([1, 2, 3]), {
    contentType: "application/octet-stream", upsert: true,
  });
  expect(again.error).not.toBeNull();

  as(staff);
  const registered = await registerVersion({ applicationId, grantDocumentId: file.id, source: "outside_upload" });
  expect(registered).toEqual({ ok: true, data: { versionId: expect.any(Number), versionNo: 1 } });
  if (!registered.ok) return;

  const { data: blob, error } = await admin.storage.from("vault").download(file.path);
  expect(error).toBeNull();
  const stored = new Uint8Array(await blob!.arrayBuffer());
  expect(stored.length).toBeGreaterThan(3); // still the sealed PDF, not the three bytes sent again
  expect(await version(registered.data.versionId)).toEqual({
    version_no: 1, status: "registered", fingerprint: createHash("sha256").update(stored).digest("hex"), byte_size: stored.length,
    file_name: expect.stringMatching(/^grant-evidence-\d+\.pdf$/),
  });
  const told = ok(await admin.from("notifications").select("user_id").like("engine_key", `gops:version_ready:${registered.data.versionId}:%`), "read the notices");
  expect(told.map((n) => n.user_id)).toContain(owner.id);

  expect(await approveVersionInside({ versionId: registered.data.versionId })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 }); // staff
  as(owner);
  expect(await approveVersionInside({ versionId: registered.data.versionId })).toEqual({ ok: true, data: { versionId: registered.data.versionId } });
  expect((await version(registered.data.versionId)).status).toBe("internal_approved");
  as(staff);
  expect(await withdrawVersion({ versionId: registered.data.versionId, note: "Too short" })).toMatchObject({ ok: false, fieldErrors: { note: expect.any(String) } });
  expect(await withdrawVersion({ versionId: registered.data.versionId, note: "The client sent a corrected budget." })).toEqual({
    ok: true, data: { versionId: registered.data.versionId },
  });
  expect((await version(registered.data.versionId)).status).toBe("withdrawn");
});

it("a platform export needs its export id before anything is asked of the database", async () => {
  as(staff);
  expect(await registerVersion({ applicationId, grantDocumentId: 1, source: "platform_export" })).toMatchObject({ ok: false, fieldErrors: { exportRef: expect.any(String) } });
});

it("a version whose stored object is missing stays fingerprinting, and the action says GR503's words", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const file = await uploaded(await pdf("Juniper Mills application, second try."));
  ok(await admin.storage.from("vault").remove([file.path]), "remove the stored object");
  as(staff);
  expect(await registerVersion({ applicationId, grantDocumentId: file.id, source: "outside_upload" })).toEqual({ ok: false, error: CODE_MESSAGES.GR503 });
  const [row] = ok(await admin.from("grant_application_versions").select("version_no, status, fingerprint").eq("application_id", applicationId).order("version_no", { ascending: false }).limit(1), "read the newest version");
  expect(row).toEqual({ version_no: 2, status: "fingerprinting", fingerprint: null });
  expect(JSON.stringify(logged.mock.calls)).not.toContain(file.path); // logs hold ids and codes only
  logged.mockRestore();
});
