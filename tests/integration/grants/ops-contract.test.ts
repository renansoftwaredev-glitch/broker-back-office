// Grant platform Phase 5 Task 14 (contracts C-2, C-4, C-8) against the local Supabase and its Storage. On a fixture grant's application at client
// review on the platform track, a platform_export is never taken (bridge B4: only a released client package is one, and test data is never released;
// the released package itself is writer-release.test.ts's), and a file uploaded by hand (B4-f) goes through approval, submission and an award like
// any other; every row is test data and the analytics reader leaves it out and says so. The C-4 fixture items (FixtureChecklistSource) are refused as source = 'fixture' without the seed flag (GR008).
import { randomBytes } from "node:crypto";
import { PDFDocument, StandardFonts } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { startGrantUpload } from "@/lib/actions/grant-documents";
import { recordOutcome, recordSubmission } from "@/lib/actions/grant-submissions";
import { approveVersionInside, recordClientApproval, registerVersion } from "@/lib/actions/grant-versions";
import { finishVaultUpload } from "@/lib/actions/vault";
import { shapeAnalytics } from "@/lib/grants/ops/analytics";
import { FixtureChecklistSource } from "@/lib/grants/ops/sources/checklist-source";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";

const admin = localAdmin();
const STAMP = `fixture-p5-contract-${Date.now()}`;
const paths: string[] = [];
let fx: Fixture;
let clientId = 0;
let workspaceId = 0;
let applicationId = 0;
let versionId = 0;
let rosa = 0;
let staff: Member;
let owner: Member;

const as = (member: Member) => (session.client = member.client);
async function pdf(line: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([612, 792]).drawText(line, { x: 50, y: 740, size: 11, font });
  return doc.save();
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant ops contract ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "UTC" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Juniper Mills LLC" }).select("id").single(), "make the company").id;
  rosa = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Rosa", email: "rosa@juniper.example", company_id: company }).select("id").single(), "make the contact").id;
  staff = await fx.member("staff", [clientId]);
  owner = await fx.owner();
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: rosa, p_staff: [staff.id] }), "make the workspace");
  // a fixture grant: written as the seed scripts write it, with the seed flag on for the one transaction (GR008)
  superuserExec(`do $$ begin perform set_config('app.grants_seed', 'on', true);
    perform public.grant_opportunity_upsert('{"source_key":"grants_gov","source_id":"${STAMP}","data_origin":"fixture","retrieved_from":"tests/integration/grants/ops-contract.test.ts",
      "record_type":"opportunity","title":"TEST DATA: contract fixture grant","funder_name":"Fixture Funder","official_url":"https://example.org/test-data/grants/${STAMP}",
      "instruments":["grant"],"source_status":"posted","close_date":"2037-06-01","close_time_basis":"unknown","applicant_codes":["22","23"],"detail":true}'::jsonb); end $$`);
  const opportunityId = ok(await admin.from("grant_opportunities").select("id").eq("source_id", STAMP).single(), "read the fixture grant").id;
  applicationId = ok(await staff.client.rpc("grant_application_start", { p_workspace_id: workspaceId, p_opportunity_id: opportunityId }), "start the application");
  // the platform track, at client review (C-5)
  superuserExec(`update public.grant_applications set prep_track = 'platform', stage = 'client_review' where id = ${applicationId}`);
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove([...new Set([...paths, ...files.map((f) => f.storage_path)])]);
  superuserExec(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id = '${STAMP}')`);
  superuserExec(`do $$ begin perform set_config('app.grants_seed', 'on', true); delete from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${STAMP}'; end $$`);
  // linked documents are kept (GR003): the test's own are disposed of first, as the approved disposal does
  if (clientId) {
    superuserExec(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
                   update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
});

// The Documents tab's upload as the browser runs it: begin, seal under the row, send to Storage, then the vault's own finish.
async function uploaded(line: string): Promise<number> {
  as(staff);
  const bytes = await pdf(line);
  const begun = await startGrantUpload({ workspace_id: workspaceId, kind: "other", mime: "application/pdf", size: bytes.length });
  if (!begun.ok) throw new Error(begun.error);
  paths.push(begun.data.path);
  const sealed = await seal(fromBase64(begun.data.key), bytes, documentContext(begun.data.id, "grant_evidence"));
  const put = await staff.client.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, sealed, { contentType: "application/octet-stream" });
  if (put.error) throw new Error(`upload: ${put.error.message}`);
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  return begun.data.id;
}

it("refuses a platform export that is no released package, with or without an export id, and registers an uploaded file", async () => {
  const documentId = await uploaded("The final file (test data).");
  superuserExec(`update public.grant_documents set pages = 12 where workspace_id = ${workspaceId} and vault_document_id = ${documentId}`);

  expect(await registerVersion({ applicationId, grantDocumentId: documentId, source: "platform_export" })).toMatchObject({ ok: false, fieldErrors: { exportRef: expect.any(String) } });
  // owners and admins only (fix round 1, S M-1), and then the released package only
  expect(await registerVersion({ applicationId, grantDocumentId: documentId, source: "platform_export", exportRef: 999_999_999 }))
    .toMatchObject({ ok: false, error: "Only owners and admins can do this for grants." });
  as(owner);
  expect(await registerVersion({ applicationId, grantDocumentId: documentId, source: "platform_export", exportRef: 999_999_999 })).toMatchObject({
    ok: false, fieldErrors: { grantDocumentId: "This package is not the one released last, or the application is no longer at client review. Open the application again." },
  });
  as(staff);
  const registered = await registerVersion({ applicationId, grantDocumentId: documentId, source: "outside_upload" });
  expect(registered).toEqual({ ok: true, data: { versionId: expect.any(Number), versionNo: 1 } });
  if (!registered.ok) return;
  versionId = registered.data.versionId;
  expect(ok(await admin.from("grant_application_versions").select("source, export_ref, status, test_data").eq("id", versionId).single(), "read the version")).toEqual({
    source: "outside_upload", export_ref: null, status: "registered", test_data: true,
  });
});

it("takes it through internal approval, a written client approval, a submission and an outcome, every row test data", async () => {
  as(owner);
  expect(await approveVersionInside({ versionId })).toEqual({ ok: true, data: { versionId } });
  const form = await uploaded("Signed approval form (test data).");
  as(staff);
  const approved = await recordClientApproval({
    versionId, decision: "approved", approverContactId: rosa, approverName: "Rosa Juniper", authorityConfirmed: true, method: "signed_document", evidenceDocumentId: form,
    clientDecidedAt: new Date(Date.now() - 100).toISOString(), clientDecidedTz: "UTC", note: "Test data: signed form.",
  });
  expect(approved).toEqual({ ok: true, data: { approvalId: expect.any(Number) } });
  expect(ok(await admin.from("grant_applications").select("stage").eq("id", applicationId).single(), "read the application").stage).toBe("ready_to_submit");

  await new Promise((r) => setTimeout(r, 100));
  const submitted = await recordSubmission({
    versionId, submittedAt: new Date().toISOString(), submittedTz: "UTC", submittedByName: "Rosa Juniper", channel: "other", confirmationNumber: "TEST-0001",
    requestedAmount: "50000",
  });
  expect(submitted).toEqual({ ok: true, data: { submissionId: expect.any(Number) } });
  if (!submitted.ok) return;
  // stage 2 (T14): an award with its amount, so the analytics below shows a test-data award left out of the awarded total, not a trivial 0
  const notice = await uploaded("Award letter (test data).");
  as(owner);
  const decided = await recordOutcome({
    submissionId: submitted.data.submissionId, decision: "awarded", decidedOn: new Date().toISOString().slice(0, 10), noticeDocumentId: notice, amountAwarded: "75000",
  });
  expect(decided).toEqual({ ok: true, data: { outcomeId: expect.any(Number) } });
  if (!decided.ok) return;
  expect(ok(await admin.from("grant_outcomes").select("decision, amount_awarded_cents").eq("id", decided.data.outcomeId).single(), "read the outcome")).toEqual({
    decision: "awarded", amount_awarded_cents: 7500000,
  });
  expect(ok(await admin.from("grant_applications").select("stage").eq("id", applicationId).single(), "read the application").stage).toBe("awarded");

  for (const table of ["grant_application_versions", "grant_client_approvals", "grant_submissions", "grant_outcomes"] as const) {
    const rows = ok(await admin.from(table).select("test_data").eq("application_id", applicationId), `read ${table}`);
    expect(rows.length, table).toBeGreaterThan(0);
    expect(rows.every((r) => r.test_data), table).toBe(true);
  }
});

it("leaves it out of the analytics and says how many applications it left out", async () => {
  as(owner);
  const view = shapeAnalytics(ok(await owner.client.rpc("grant_ops_analytics", { p_client_id: clientId, p_from: "2000-01-01", p_to: "2100-01-01" }), "read the analytics"));
  expect(view.excluded_test_rows).toBe(1);
  expect(view.submitted).toMatchObject({ submissions: 0, cents: 0 });
  expect(view.awards).toEqual({ awarded: 0, declined: 0, withdrawn: 0, cents: 0 });
  expect(view.workload).toEqual([]);
  expect(view.compliance).toMatchObject({ on_time: 0, late: 0, deadline_unknown: 0 });
});

it("refuses the Phase 3 fixture items as source = 'fixture' without the seed flag (GR008), and takes them with it", async () => {
  const items = await new FixtureChecklistSource().items();
  const lit = (s: string | null) => (s === null ? "null" : `'${s.replaceAll("'", "''")}'`);
  const insert = (flag: boolean) => `do $$ begin ${flag ? "perform set_config('app.grants_seed', 'on', true);" : ""}
    insert into public.grant_package_items (client_id, workspace_id, application_id, title, kind, required, source, citation_url, citation_quote, test_data)
    values ${items.map((i) => `(${clientId}, ${workspaceId}, ${applicationId}, ${lit(i.title)}, ${lit(i.kind)}, ${i.required}, 'fixture', ${lit(i.citationUrl)}, ${lit(i.citationQuote)}, true)`).join(", ")}; end $$`;
  const refusal = (() => {
    try {
      superuserExec(insert(false));
      return "";
    } catch (e) {
      return `${(e as { stderr?: string }).stderr ?? ""}${(e as { stdout?: string }).stdout ?? ""}${(e as Error).message}`;
    }
  })();
  expect(refusal).toMatch(/GR008|Test data can only be written/);
  expect(ok(await admin.from("grant_package_items").select("id").eq("application_id", applicationId).eq("source", "fixture"), "read the items")).toEqual([]);
  superuserExec(insert(true));
  const stored = ok(await admin.from("grant_package_items").select("title, source, test_data").eq("application_id", applicationId).eq("source", "fixture"), "read the items");
  expect(stored).toHaveLength(items.length);
  expect(stored.every((r) => r.test_data)).toBe(true);
});
