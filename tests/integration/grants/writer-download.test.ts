// Grant writer Phase 4 Task 22 (spec §15.6; contract §12 C-2; rulings T19-b, T21-a) against the local Supabase: an internal draft made
// through createExport and downloaded through GET /api/grants/exports/[exportId], rebuilt from its manifest and checked against the hash
// made at creation; and a client package stored once in the vault (storeClientPackage), served from its sealed bytes after their hash check.
// The nsf-rubric-full fixture is seeded into a funding client of its own and its plan built and confirmed through the actions as assigned
// staff S; its Project Description gets text as the database owner. S2 is staff assigned to another workspace of the client only. The live
// application (for the package, which test data never yields: GR102) is written as the database owner in the same workspace: a live grant
// and a live input carrying the fixture's packet with its test-data marks taken off, started by S and moved to internal review. No model.
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { GET as downloadRoute } from "@/app/api/grants/exports/[exportId]/route";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { createExport } from "@/lib/actions/grant-exports";
import { buildPlan, confirmPlan } from "@/lib/actions/grant-writing";
import type { Database } from "@/lib/database.types";
import { loadDocuments } from "@/lib/grants/data";
import { type Manifest, manifestHash, RENDERER_VERSION } from "@/lib/grants/writer/export/manifest";
import { asciiName } from "@/lib/grants/writer/export/package";
import { storeClientPackage } from "@/lib/grants/writer/export/store";
import { zip } from "@/lib/grants/writer/export/zip";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { openDataKey } from "@/lib/vault/server";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";

const admin = localAdmin();
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const GR115 = CODE_MESSAGES.GR115!;
let fx: Fixture;
let staff: Member;
let other: Member;
let owner: Member;
let clientId = 0;
let workspaceId = 0;
let proposalId = 0;
let liveProposalId = 0;
let liveTitle = "";
const paths: string[] = [];

const get = (exportId: number, as: Member) => {
  session.client = as.client;
  return downloadRoute(new Request(`http://localhost:3590/api/grants/exports/${exportId}`), { params: Promise.resolve({ exportId: String(exportId) }) });
};
const exportRow = async (id: number) =>
  ok(await admin.from("grant_exports").select("id, purpose, format, manifest, manifest_hash, content_hash, grant_document_id, data_origin").eq("id", id).single(), "read the export");
const downloads = (exportId: number, userId: string) =>
  (superuserQuery(`select count(*)::int as n from public.audit_log where action = 'grant_export.download' and object_id = '${exportId}' and actor_user_id = '${userId}'`)[0] as { n: number }).n;
const section = async (title: string) =>
  ok(await admin.from("grant_proposal_sections").select("id, current_version_id").eq("proposal_id", proposalId).eq("title", title).single(), `read ${title}`);
// a staff version of a section on top of its current one, with its true body hash (as grant_section_version_save writes it)
const writeText = (title: string, sentences: { id: number; text: string; kind: string; cites?: string[] }[]) => {
  const body = JSON.stringify({ paragraphs: [{ sentences: sentences.map((s) => ({ cites: [], ...s })) }] }).replaceAll("'", "''");
  superuserExec(`do $$ declare s public.grant_proposal_sections; v bigint; b jsonb := '${body}'::jsonb; begin
  select x.* into s from public.grant_proposal_sections x where x.proposal_id = ${proposalId} and x.title = '${title}';
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind, body, body_hash,
                                             word_count, char_count, ai_derived)
  values (s.client_id, s.workspace_id, s.id, (select coalesce(max(x.version_no), 0) + 1 from public.grant_section_versions x where x.section_id = s.id),
          s.current_version_id, (select p.input_id from public.grant_proposals p where p.id = s.proposal_id), 'manual_edit', 'staff', b,
          encode(sha256(convert_to(private.grant_json_canonical(b), 'UTF8')), 'hex'), 10, 60, false)
  returning id into v;
  update public.grant_proposal_sections set current_version_id = v where id = s.id;
end $$`);
};
// a stored version's body changed behind the record's back (versions are never changed by any role). Fix round 1 (M7): the triggers are
// skipped for this one transaction (session_replication_role, as call-transcripts.test.ts does), which takes only the update's row lock;
// turning the trigger off took a lock that blocked every other file's writes to the table
const tamper = (versionId: number, text: string) =>
  superuserExec(`do $$ begin set local session_replication_role = replica;
  update public.grant_section_versions set body = jsonb_set(body, '{paragraphs,0,sentences,0,text}', to_jsonb('${text}'::text)) where id = ${versionId}; end $$`);

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Grant downloads ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed-grant-writer.ts", "--client", String(clientId)], { encoding: "utf8", stdio: "pipe", timeout: 240_000 });
  staff = await fx.member("staff", [clientId]);
  other = await fx.member("staff", [clientId]);
  owner = await fx.owner();
  const app = ok(await admin.from("grant_applications").select("id, workspace_id, grant_opportunities!inner(source_id)").eq("client_id", clientId)
    .eq("grant_opportunities.source_id", "fixture-writer-nsf-rubric-full").single(), "read the nsf application");
  const elsewhere = ok(await admin.from("grant_applications").select("workspace_id, grant_opportunities!inner(source_id)").eq("client_id", clientId)
    .eq("grant_opportunities.source_id", "fixture-writer-nih-review-only").single(), "read the nih application");
  workspaceId = app.workspace_id;
  superuserExec(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, ${workspaceId}, '${staff.id}'),
    (${clientId}, ${elsewhere.workspace_id}, '${other.id}')`);
  proposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: app.id }), "start the nsf writing");
  session.client = staff.client;
  expect(await buildPlan(clientId, app.id)).toMatchObject({ ok: true });
  expect(await confirmPlan(clientId, app.id)).toMatchObject({ ok: true });
  writeText("Project Description", [
    { id: 1, text: "This section describes the proposed work and why it matters.", kind: "framing" },
    { id: 2, text: "Quillfeather Robotics LLC designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] },
  ]);

  // the live application: a live grant and a live input (the fixture's packet without its test-data marks), started by S, at internal review
  const packet = JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/nsf-rubric-full.json", "utf8")) as Record<string, unknown> & { opportunity: { title: string } };
  for (const key of ["recorded", "fixture", "fixtureLabel"]) delete packet[key];
  Object.assign(packet, { origin: "phase3", dataOrigin: "live", opportunity: { ...packet.opportunity, dataOrigin: "live", title: `Live download test ${Date.now()}` } });
  liveTitle = packet.opportunity.title;
  const live = JSON.stringify(packet).replaceAll("'", "''");
  superuserExec(`do $$ declare o bigint; a bigint; begin
  insert into public.grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'download-live-${clientId}', 'live', '${liveTitle}', 'https://grants.gov/search-results-detail/download-${clientId}', 'posted', 'h-download')
  returning id into o;
  insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, ${workspaceId}, o, 'strategy_approval') returning id into a;
  insert into public.grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  values (${clientId}, ${workspaceId}, a, 'writer-packet/1', 'phase3', 'live', '{}', '${live}'::jsonb, repeat('a', 64), 'full_drafting', 'allowed');
end $$`);
  const liveApp = ok(await admin.from("grant_applications").select("id").eq("client_id", clientId).eq("stage", "strategy_approval").eq("workspace_id", workspaceId)
    .order("id", { ascending: false }).limit(1).single(), "read the live application");
  liveProposalId = ok(await staff.client.rpc("grant_writing_start", { p_application_id: liveApp.id }), "start the live writing");
  superuserExec(`update public.grant_applications set stage = 'internal_review' where id = ${liveApp.id}`);
}, 300_000);

afterAll(async () => {
  if (paths.length > 0) await admin.storage.from("vault").remove(paths);
  if (clientId) {
    superuserExec(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
                   update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
  if (clientId) superuserExec(`delete from public.grant_opportunities where source_id = 'download-live-${clientId}'`); // the live grant, once its application is gone
});

it("an internal draft downloads as the bytes made at creation: rebuilt from its manifest, the same hash, no-store, attachment, audited", async () => {
  session.client = staff.client;
  const made = await createExport(clientId, proposalId, "pdf");
  if (!made.ok) throw new Error(made.error);
  // ruling T21-a: what the draft lists comes back with it, for staff (required sections without text here)
  expect(made.data.listed).toContain("\"Project Summary\" is required and has no text.");
  const row = await exportRow(made.data.export_id);
  expect(row).toMatchObject({ purpose: "internal_draft", format: "pdf", data_origin: "fixture", grant_document_id: null });
  expect(row.manifest_hash).toBe(manifestHash(row.manifest as unknown as Manifest)); // the SQL canonical JSON is manifestHash's twin
  expect(row.manifest).toMatchObject({ purpose: "internal_draft", proposalId, signoffIds: [], dataOrigin: "fixture", rendererVersion: RENDERER_VERSION });

  const answer = await get(made.data.export_id, staff);
  expect(answer.status).toBe(200);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  expect(sha(bytes)).toBe(row.content_hash);
  expect(Object.fromEntries(answer.headers)).toMatchObject({
    "content-type": "application/pdf",
    "content-disposition": 'attachment; filename="TEST-DATA-Advanced-Sensing-Small-Business-Research-Phase-I-draft.pdf"',
    "cache-control": "no-store",
  });
  expect(sha(new Uint8Array(await (await get(made.data.export_id, staff)).arrayBuffer()))).toBe(row.content_hash); // and again
  expect(downloads(made.data.export_id, staff.id)).toBe(2);
});

it("a DOCX draft does too, with its own type", async () => {
  session.client = staff.client;
  const made = await createExport(clientId, proposalId, "docx");
  if (!made.ok) throw new Error(made.error);
  const answer = await get(made.data.export_id, staff);
  expect(answer.status).toBe(200);
  expect(answer.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  expect(answer.headers.get("content-disposition")).toBe('attachment; filename="TEST-DATA-Advanced-Sensing-Small-Business-Research-Phase-I-draft.docx"');
  expect(sha(new Uint8Array(await answer.arrayBuffer()))).toBe((await exportRow(made.data.export_id)).content_hash);
});

it("staff of another workspace get a 404 and no audit row; a made-up id is a 404 too", async () => {
  session.client = staff.client;
  const made = await createExport(clientId, proposalId, "pdf");
  if (!made.ok) throw new Error(made.error);
  const answer = await get(made.data.export_id, other);
  expect([answer.status, answer.headers.get("cache-control")]).toEqual([404, "no-store"]);
  expect(downloads(made.data.export_id, other.id)).toBe(0);
  expect((await get(999_999_999, staff)).status).toBe(404);
  expect((await downloadRoute(new Request("http://localhost:3590/api/grants/exports/x"), { params: Promise.resolve({ exportId: "x" }) })).status).toBe(404);
});

it("a stored version's body changed after the export: the download is refused with GR115, nothing is sent and nothing audited", async () => {
  session.client = staff.client;
  const made = await createExport(clientId, proposalId, "pdf");
  if (!made.ok) throw new Error(made.error);
  const { current_version_id: versionId } = await section("Project Description");
  tamper(versionId!, "This section was changed behind the record.");
  try {
    const answer = await get(made.data.export_id, staff);
    expect([answer.status, answer.headers.get("cache-control"), answer.headers.get("content-disposition")]).toEqual([409, "no-store", null]);
    expect(await answer.text()).toBe(GR115);
    expect(downloads(made.data.export_id, staff.id)).toBe(0);
    // Task 21 M7: a refusal at creation has its own words, not GR115's (which fits a rebuild only)
    expect(await createExport(clientId, proposalId, "pdf")).toEqual({
      ok: false, error: "This export cannot be made yet: \"Project Description\": the stored text no longer matches its record.",
    });
  } finally {
    tamper(versionId!, "This section describes the proposed work and why it matters.");
  }
  expect((await get(made.data.export_id, staff)).status).toBe(200); // the text as it was: the same bytes again
});

it("a PDF the standard fonts cannot print is refused with GR116 and each character's code point; the DOCX is still made", async () => {
  writeText("Project Summary", [{ id: 1, text: "The array reports moisture → the farmer's phone every hour.", kind: "framing" }]);
  session.client = staff.client;
  expect(await createExport(clientId, proposalId, "pdf")).toEqual({ ok: false, error: `${CODE_MESSAGES.GR116} "Project Summary": → (U+2192).` });
  expect(await createExport(clientId, proposalId, "docx")).toMatchObject({ ok: true });
  writeText("Project Summary", [{ id: 1, text: "The array reports moisture to the farmer's phone every hour.", kind: "framing" }]);
});

it("a stored client package decrypts back to bytes whose hash is its content_hash, and a changed stored file is refused with GR115", async () => {
  const bytes = zip([{ name: "README.txt", data: new TextEncoder().encode("A client package made for the download test.\n") }], new Date("2026-11-19T15:00:00Z"));
  const manifest: Manifest = {
    purpose: "client_package", format: "zip", proposalId: liveProposalId,
    inputId: ok(await admin.from("grant_proposals").select("input_id").eq("id", liveProposalId).single(), "read the live proposal").input_id,
    versionIds: [], budgetId: null, signoffIds: [], dataOrigin: "live", createdAt: "2026-11-19T15:00:00.000Z", rendererVersion: RENDERER_VERSION,
  };
  // Task 23 (T22-a): grant_export_create now runs every release check first (writer-release.test.ts makes a package through them), so the
  // row is written here as the database owner, as grant_export_create writes it
  const { id: exportId } = superuserQuery(`insert into public.grant_exports (client_id, workspace_id, proposal_id, purpose, format, manifest, manifest_hash,
      content_hash, data_origin, created_by)
    select p.client_id, p.workspace_id, p.id, 'client_package', 'zip', x.m, encode(sha256(convert_to(private.grant_json_canonical(x.m), 'UTF8')), 'hex'),
           '${sha(bytes)}', 'live', '${owner.id}'
    from public.grant_proposals p, (select '${JSON.stringify(manifest)}'::jsonb as m) x where p.id = ${liveProposalId} returning id`)[0] as { id: number };
  // staff cannot store or make one; the package is stored once
  expect((await staff.client.rpc("grant_export_store", { p_export_id: exportId, p_vault_document_id: 1 })).error?.code).toBe("42501");
  const documentId = await storeClientPackage(admin, exportId, bytes);
  await expect(storeClientPackage(admin, exportId, bytes)).rejects.toThrow();
  const stored = await exportRow(exportId);
  expect(stored.grant_document_id).toBe(documentId);
  const link = ok(await admin.from("grant_documents").select("kind, text_status, vault_document_id, vault_documents(status, mime, storage_path)").eq("id", documentId).single(), "read the link");
  expect(link).toMatchObject({ kind: "platform_export", text_status: "no_text", vault_documents: { status: "stored", mime: "application/zip" } });
  const vault = link.vault_documents as unknown as { storage_path: string };
  paths.push(vault.storage_path);

  // T19-b: served from the sealed bytes, never rebuilt, after the hash check
  const answer = await get(exportId, owner);
  expect(answer.status).toBe(200);
  const served = new Uint8Array(await answer.arrayBuffer());
  expect([sha(served), Buffer.from(served).equals(Buffer.from(bytes))]).toEqual([stored.content_hash, true]);
  expect(Object.fromEntries(answer.headers)).toMatchObject({
    // fix round 3 (m6, m7): named as its version would be, by the applicant's legal name its research holds and the grant, without a version number
    "content-type": "application/zip", "content-disposition": `attachment; filename="${asciiName(`Quillfeather Robotics LLC ${liveTitle}`)}-client-package.zip"`, "cache-control": "no-store",
  });
  // fix round 4 (review-fix3.md m-6 and its title check): with no legal name in its research, the company's name; and the grant's title as its record
  // states it now, which private.grant_version_add names the version by too, never the title the research froze
  const companyId = ok(await admin.from("grant_workspaces").select("company_id").eq("id", workspaceId).single(), "read the workspace").company_id;
  const companyName = ok(await admin.from("companies").select("name").eq("id", companyId).single(), "read the company").name;
  const opportunityId = ok(await admin.from("grant_opportunities").select("id").eq("title", liveTitle).single(), "read the live grant").id;
  const facts = `(select coalesce(jsonb_agg(f), '[]') from jsonb_array_elements(packet #> '{packet,client,facts}') f where f ->> 'fieldKey' <> 'legal_name')`;
  const factsBefore = JSON.stringify(ok(await admin.from("grant_writer_inputs").select("packet").eq("id", manifest.inputId).single(), "read the research").packet)
    .replaceAll("'", "''");
  superuserExec(`do $$ begin
    update public.companies set name = 'Download Test Company ${clientId}' where id = ${companyId};
    update public.grant_writer_inputs set packet = jsonb_set(packet, '{packet,client,facts}', ${facts}) where id = ${manifest.inputId};
    update public.grant_opportunities set title = '${liveTitle} renamed' where id = ${opportunityId};
  end $$`);
  try {
    expect((await get(exportId, owner)).headers.get("content-disposition"))
      .toBe(`attachment; filename="${asciiName(`Download Test Company ${clientId} ${liveTitle} renamed`)}-client-package.zip"`);
  } finally {
    superuserExec(`do $$ begin
      update public.companies set name = '${companyName.replaceAll("'", "''")}' where id = ${companyId};
      update public.grant_writer_inputs set packet = '${factsBefore}'::jsonb where id = ${manifest.inputId};
      update public.grant_opportunities set title = '${liveTitle}' where id = ${opportunityId};
    end $$`);
  }
  // Phase 5 bridge B4 (fix round 1, S M-4): once it is a version, it is served under the version's name, the one the approval says
  superuserExec(`insert into public.grant_application_versions (client_id, workspace_id, application_id, version_no, source, export_ref, grant_document_id, file_name, test_data)
    select e.client_id, e.workspace_id, p.application_id, 1, 'platform_export', e.id, ${link.vault_document_id}, private.grant_package_name('${liveTitle}', 1), false
    from public.grant_exports e join public.grant_proposals p on p.id = e.proposal_id where e.id = ${exportId}`);
  const named = await get(exportId, owner);
  expect([named.status, named.headers.get("content-disposition")]).toEqual([200, `attachment; filename="${asciiName(liveTitle)}-client-package-v1.zip"`]);
  expect((await loadDocuments(owner.client as never, workspaceId)).find((d) => d.vault_document_id === link.vault_document_id)?.file_name)
    .toBe(`${asciiName(liveTitle)}-client-package-v1.zip`); // and the Documents tab names it so
  superuserExec(`delete from public.grant_application_versions where export_ref = ${exportId}`);
  expect(downloads(exportId, owner.id)).toBe(3);
  const [opened] = superuserQuery(`select count(*)::int as n from public.vault_access_log where item_id = ${link.vault_document_id} and action = 'download' and user_id = '${owner.id}'`) as { n: number }[];
  expect(opened!.n).toBe(3); // the vault logged each open too

  // the stored file replaced by other bytes sealed under the same key: opened, then refused on its hash
  const [secret] = superuserQuery(`select encode(wrapped_key, 'base64') as wrapped, kek_version from private.vault_secrets where document_id = ${link.vault_document_id}`) as
    { wrapped: string; kek_version: string }[];
  const dataKey = await openDataKey(fromBase64(secret!.wrapped), secret!.kek_version);
  const other = await seal(dataKey, new TextEncoder().encode("not the package"), documentContext(link.vault_document_id, "grant_evidence"));
  ok(await admin.storage.from("vault").upload(vault.storage_path, other, { contentType: "application/octet-stream", upsert: true }), "replace the stored file");
  const refused = await get(exportId, owner);
  expect([refused.status, refused.headers.get("cache-control"), await refused.text()]).toEqual([409, "no-store", GR115]);
  expect(downloads(exportId, owner.id)).toBe(3);
  // fix round 1 (M2): the failed check is recorded, naming who found it, as the signed copy's is
  const [found] = superuserQuery(`select count(*)::int as n from public.audit_log where action = 'grant_export.tamper_detected' and object_id = '${exportId}'
    and actor_user_id = '${owner.id}'`) as { n: number }[];
  expect(found!.n).toBe(1);
});

it("fix round 1 (I1): a signed-out request is a 404, never cached, with no error logged and no audit row", async () => {
  session.client = staff.client;
  const made = await createExport(clientId, proposalId, "docx");
  if (!made.ok) throw new Error(made.error);
  const errors = vi.spyOn(console, "error");
  session.client = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const answer = await downloadRoute(new Request(`http://localhost:3590/api/grants/exports/${made.data.export_id}`), { params: Promise.resolve({ exportId: String(made.data.export_id) }) });
  expect([answer.status, answer.headers.get("cache-control"), await answer.text()]).toEqual([404, "no-store", ""]);
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
  const [rows] = superuserQuery(`select count(*)::int as n from public.audit_log where action like 'grant_export.%' and action <> 'grant_export.create'
    and object_id = '${made.data.export_id}'`) as { n: number }[];
  expect(rows!.n).toBe(0);
});

it("an upload of kind platform_export is refused (ruling T1-a): a person never makes a package made here", async () => {
  const { error } = await staff.client.rpc("grant_document_begin", {
    p_workspace_id: workspaceId, p_kind: "platform_export", p_mime: "application/pdf", p_size: 100, p_wrapped_key: "\\x01", p_kek_version: "v1",
  });
  expect(error?.code).toBe("42501");
});
