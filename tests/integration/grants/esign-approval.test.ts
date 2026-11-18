// Grant platform Phase 5 Task 8 (spec §5.5, §8, D5-3, D5-7) against the local Supabase and its Storage: the client's approval of an exact
// version by the CRM's own e-signature. sendApprovalForSignature sends the approval statement as a written signing document through the
// signing system's own send (its emails pass the send gate; the email goes to a fake sender, as signing.test.ts does); the signer completes
// it through the signer link's routes, as a browser calls them; recordSignedApproval records it from the signed request.
import { createHash, randomBytes } from "node:crypto";
import { PDFDocument, StandardFonts } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));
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
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import { POST as viewRoute } from "@/app/(public)/s/[token]/view/route";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { startGrantUpload } from "@/lib/actions/grant-documents";
import { approveVersionInside, recordSignedApproval, registerVersion, sendApprovalForSignature } from "@/lib/actions/grant-versions";
import { sendForSignature } from "@/lib/actions/signing";
import { finishVaultUpload } from "@/lib/actions/vault";
import type { Json } from "@/lib/database.types";
import { approvalStatement } from "@/lib/grants/ops/approval";
import { textToPdf } from "@/lib/signing/pdf";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "../db";

const admin = localAdmin();
const STAMP = `p5-esign-${Date.now()}`;
const CLIENT = `Grant e-sign ${Date.now()}`;
const TITLE = "Grant application approval";
const paths: string[] = [];
let fx: Fixture;
let clientId = 0;
let otherClientId = 0;
let workspaceId = 0;
let applicationId = 0;
let versionId = 0;
let dana = 0;
let yuri = 0;
let statement = "";
let fingerprint = "";
let staff: Member;
let owner: Member;

const as = (member: Member) => (session.client = member.client);
const lastToken = () => /\/s\/([A-Za-z0-9_-]{43})/.exec(mail.sent.at(-1)!.body)?.[1] ?? "";
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const form = (path: string, fields: Record<string, string>) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3600${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", accept: "application/json" },
  });
};
// The signer link's own steps, as signing.test.ts completes a signature: open it, agree to sign electronically, sign with a typed name.
async function signAs(token: string, name: string) {
  expect((await viewRoute(form(`/s/${token}/view`, {}), ctx(token))).status).toBe(200);
  expect(await (await consentRoute(form(`/s/${token}/consent`, { consent: "on" }), ctx(token))).json()).toEqual({ done: "consented" });
  expect(await (await signRoute(form(`/s/${token}/sign`, { name, method: "typed" }), ctx(token))).json()).toEqual({ done: "signed" });
}
const request = async (id: number) =>
  ok(await admin.from("signing_requests").select("client_id, contact_id, title, source, status, original_sha256, signed_at").eq("id", id).single(), "read the request");

async function pdf(line: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([612, 792]).drawText(line, { x: 50, y: 740, size: 11, font });
  return doc.save();
}

// The client's email: a connected Gmail account that is never called (the sender is the fake above).
async function connectEmail(id: number) {
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: id, provider: "google", status: "connected", account_ref: "office@example.com" }).select("id"), "connect Gmail");
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(CLIENT, { connect: false })).id;
  otherClientId = (await fx.client(`${CLIENT} other`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding", timezone: "America/Chicago" }).in("id", [clientId, otherClientId]).select("id"), "put the clients on the funding pack");
  await fx.ownAccount(clientId);
  for (const id of [clientId, otherClientId]) await connectEmail(id);
  const company = ok(await admin.from("companies").insert({ client_id: clientId, name: "Juniper Mills LLC" }).select("id").single(), "make the company").id;
  const yarrow = ok(await admin.from("companies").insert({ client_id: clientId, name: "Yarrow Mills" }).select("id").single(), "make another company").id;
  const contact = (first_name: string, email: string, company_id: number) =>
    admin.from("contacts").insert({ client_id: clientId, first_name, email, company_id }).select("id").single();
  const rosa = ok(await contact("Rosa", "rosa@juniper.example", company), "make the primary contact").id;
  dana = ok(await contact("Dana", "dana@juniper.example", company), "make the approver").id;
  yuri = ok(await contact("Yuri", "yuri@yarrow.example", yarrow), "make a contact at another company").id;
  staff = await fx.member("staff", [clientId]);
  owner = await fx.owner();
  workspaceId = ok(await owner.client.rpc("grant_workspace_create", { p_client_id: clientId, p_company_id: company, p_primary_contact_id: rosa, p_staff: [staff.id] }), "make the workspace");
  const recordId = ok(await admin.rpc("grant_opportunity_upsert", {
    p: {
      source_key: "grants_gov", source_id: STAMP, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity",
      title: "Juniper rural grant (synthetic)", funder_name: "Rural Development", official_url: `https://grants.gov/search-results-detail/${STAMP}`,
      instruments: ["grant"], source_status: "posted", close_date: "2027-06-01", close_time_basis: "unknown", applicant_codes: ["22", "23"], detail: true,
    } as Json,
  }), "write the record")[0]!.id;
  applicationId = ok(await staff.client.rpc("grant_application_start", { p_workspace_id: workspaceId, p_opportunity_id: recordId }), "start the application");
  // on the outside track at drafting, so the approval inside the agency takes it to client review (ruling PF-2), as the pgTAP fixture does
  superuserExec(`update public.grant_applications set prep_track = 'outside', stage = 'drafting' where id = ${applicationId}`);

  // the final file, uploaded through the Documents tab's own actions, its pages counted (as the document's text reading does), registered
  as(staff);
  const bytes = await pdf("Juniper Mills application, final.");
  const begun = await startGrantUpload({ workspace_id: workspaceId, kind: "other", mime: "application/pdf", size: bytes.length });
  if (!begun.ok) throw new Error(begun.error);
  paths.push(begun.data.path);
  const sealed = await seal(fromBase64(begun.data.key), bytes, documentContext(begun.data.id, "grant_evidence"));
  const put = await staff.client.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, sealed, { contentType: "application/octet-stream" });
  if (put.error) throw new Error(`upload: ${put.error.message}`);
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  superuserExec(`update public.grant_documents set pages = 3 where workspace_id = ${workspaceId} and vault_document_id = ${begun.data.id}`);
  const registered = await registerVersion({ applicationId, grantDocumentId: begun.data.id, source: "outside_upload" });
  if (!registered.ok) throw new Error(registered.error);
  versionId = registered.data.versionId;
  as(owner);
  const approved = await approveVersionInside({ versionId });
  if (!approved.ok) throw new Error(approved.error);

  const version = ok(await admin.from("grant_application_versions").select("fingerprint, file_name").eq("id", versionId).single(), "read the version");
  fingerprint = version.fingerprint!;
  const agency = ok(await admin.from("agencies").select("name").eq("id", fx.agencyId).single(), "read the agency");
  statement = approvalStatement({
    versionNo: 1, funder: "Rural Development", grantTitle: "Juniper rural grant (synthetic)", fileName: version.file_name, pages: 3,
    fingerprint, company: "Juniper Mills LLC", agencyName: agency.name,
  });
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").in("client_id", [clientId, otherClientId]), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove([...new Set([...paths, ...files.map((f) => f.storage_path)])]);
  superuserExec(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id = '${STAMP}')`);
  superuserExec(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${STAMP}'`);
  // linked documents are kept (GR003): the test's own are disposed of first, as the approved disposal does, so the agency goes
  if (clientId) {
    superuserExec(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
                   update public.vault_documents set status = 'disposed', disposed_at = now() where client_id = ${clientId} and status <> 'disposed'; end $$`);
  }
  await fx?.cleanup();
});

let signingRequestId = 0;
let danaToken = ""; // the signer link of the request tied to the version

it("sends the approval statement of the version to the approver, through the signing system's own send", async () => {
  expect(statement).toContain(`fingerprint ${fingerprint.slice(0, 12)})`);
  as(staff);
  expect(await sendApprovalForSignature({ versionId, approverContactId: yuri, expiresDays: 14 })).toEqual({ ok: false, error: CODE_MESSAGES.GR507 });
  expect(await sendApprovalForSignature({ versionId, approverContactId: dana, expiresDays: 0 })).toMatchObject({ ok: false, fieldErrors: { expiresDays: expect.any(String) } });
  mail.sent.length = 0;
  const sent = await sendApprovalForSignature({ versionId, approverContactId: dana, expiresDays: 14 });
  expect(sent).toEqual({ ok: true, data: { signingRequestId: expect.any(Number) } });
  if (!sent.ok) return;
  signingRequestId = sent.data.signingRequestId;
  const row = await request(signingRequestId);
  expect(row).toMatchObject({ client_id: clientId, contact_id: dana, title: TITLE, source: "text", status: "sent" });
  // the stored document is exactly the statement, rendered as the signing system renders a typed document
  expect(row.original_sha256).toBe(`\\x${createHash("sha256").update(await textToPdf(TITLE, statement, CLIENT)).digest("hex")}`);
  expect(mail.sent).toHaveLength(1);
  expect(mail.sent[0]).toMatchObject({ to: "dana@juniper.example", subject: `Please sign: ${TITLE}` });
  danaToken = lastToken();
  // fix round 1 (I1): the request is tied to the version it was sent for
  expect(ok(await admin.from("grant_approval_requests").select("version_id, application_id").eq("signing_request_id", signingRequestId), "read the link")).toEqual([
    { version_id: versionId, application_id: applicationId },
  ]);
  // the send gate let it go (signing_message_begin): the stored copy, its link masked
  const stored = ok(await admin.from("messages").select("status, contact_id").eq("client_id", clientId).eq("kind", "signing_request"), "read the message");
  expect(stored).toEqual([{ status: "sent", contact_id: dana }]);
});

it("refuses to record it before it is signed (GR506), a send never tied to the version (GR506), another contact (GR507) or another client account (23503)", async () => {
  as(staff);
  expect(await recordSignedApproval({ versionId, signingRequestId })).toEqual({ ok: false, error: CODE_MESSAGES.GR506 });

  // fix round 1 (I1): the same title and statement sent to Dana through the generic signing send, signed by her, was never tied to the version
  const generic = await sendForSignature({
    client_id: clientId, contact_id: dana, opportunity_id: null, title: TITLE, source: "text", body: statement, expires_in_days: 14,
    remind_every_days: 3, not_excluded: true,
  });
  if (!generic.ok) throw new Error(generic.error);
  await signAs(lastToken(), "Dana Juniper");
  expect((await request(generic.data.request_id)).status).toBe("signed");
  expect(await recordSignedApproval({ versionId, signingRequestId: generic.data.request_id })).toEqual({ ok: false, error: CODE_MESSAGES.GR506 });

  // the tied request with another approver than the contact it was sent to
  const otherApprover = await staff.client.rpc("grant_client_approval_record", {
    p: { version_id: versionId, decision: "approved", approver_contact_id: yuri, authority_confirmed: true, method: "e_signature",
         signing_request_id: signingRequestId, client_decided_tz: "America/Chicago" },
  });
  expect(otherApprover.error?.code).toBe("GR507");

  // a request of another client account the owner also reaches
  as(owner);
  const stranger = ok(await admin.from("contacts").insert({ client_id: otherClientId, first_name: "Gus", email: "gus@example.com" }).select("id").single(), "make a contact").id;
  const theirs = await sendForSignature({
    client_id: otherClientId, contact_id: stranger, opportunity_id: null, title: TITLE, source: "text", body: statement, expires_in_days: 14,
    remind_every_days: 3, not_excluded: true,
  });
  if (!theirs.ok) throw new Error(theirs.error);
  as(staff);
  expect(await recordSignedApproval({ versionId, signingRequestId: theirs.data.request_id })).toMatchObject({ ok: false, fieldErrors: { signingRequestId: expect.any(String) } });
  const direct = await staff.client.rpc("grant_client_approval_record", {
    p: { version_id: versionId, decision: "approved", approver_contact_id: dana, authority_confirmed: true, method: "e_signature",
         signing_request_id: theirs.data.request_id, client_decided_tz: "America/Chicago" },
  });
  expect(direct.error?.code).toBe("23503");
  expect(ok(await admin.from("grant_client_approvals").select("id").eq("application_id", applicationId), "read the approvals")).toEqual([]);
});

it("records the signed approval with method e_signature and the request, and the application is ready to submit", async () => {
  await signAs(danaToken, "Dana Juniper");
  const signed = await request(signingRequestId);
  expect(signed.status).toBe("signed");
  as(staff);
  const recorded = await recordSignedApproval({ versionId, signingRequestId });
  expect(recorded).toEqual({ ok: true, data: { approvalId: expect.any(Number) } });
  if (!recorded.ok) return;
  const row = ok(await admin.from("grant_client_approvals")
    .select("decision, method, signing_request_id, evidence_document_id, approver_contact_id, approver_name, authority_confirmed, client_decided_at, client_decided_tz, statement_version")
    .eq("id", recorded.data.approvalId).single(), "read the approval");
  expect(row).toEqual({
    decision: "approved", method: "e_signature", signing_request_id: signingRequestId, evidence_document_id: null, approver_contact_id: dana,
    approver_name: "Dana Juniper", authority_confirmed: true, client_decided_at: signed.signed_at, client_decided_tz: "America/Chicago",
    statement_version: "p5-approval-1",
  });
  expect(ok(await admin.from("grant_applications").select("stage").eq("id", applicationId).single(), "read the application").stage).toBe("ready_to_submit");
});
