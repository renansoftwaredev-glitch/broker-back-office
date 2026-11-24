// Documents & Contracts, fields and templates (engine Task 85b), end to end against the local Supabase and its Storage: an owner (signed in,
// TOTP verified) saves a template on a contract PDF with its signers and fields; a workflow step sends it when a deal enters Contract out
// (the service role through signing_send_from_template, review C2); two signers fill their own fields and sign, and the signed copy draws
// every field; the template's PDF opens only through vault_open with a code in this sign-in (C490). Email goes to a fake sender.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PDFDocument } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok, superuserExec } from "./db";
import { pdfText } from "./pdf-text";
import { publishWorkflow, tick } from "./engine-fixture";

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

import { GET as templatePdf } from "@/app/(app)/clients/[clientId]/documents/templates/[templateId]/pdf/route";
import { POST as consentRoute } from "@/app/(public)/s/[token]/consent/route";
import { POST as signRoute } from "@/app/(public)/s/[token]/sign/route";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { saveSigningTemplate, sendFromTemplate, startBulkSend } from "@/lib/actions/signing";
import { EXECUTORS } from "@/lib/automation/executors";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { scopedDb } from "@/lib/sync/scoped-db";
import { readSealed } from "@/lib/signing/store";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const quiet = { error: () => {} };
let fx: Fixture;
let clientId = 0;
let contactId = 0;
let pipelineId = 0;
let contractOut = 0;
let owner: Member;
let staff: Member;
let contract = 0;
let original: Uint8Array;

const OCTET = { contentType: "application/octet-stream" };
const PARTNER = "bo.partner@example.com";
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const tokenFor = (to: string) => tokenOf(mail.sent.findLast((m) => m.to === to)!.body);
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const form = (path: string, fields: Record<string, string>) => {
  const body = new URLSearchParams(fields).toString();
  return new Request(`http://localhost:3100${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(Buffer.byteLength(body)), "user-agent": "Integration", "x-forwarded-for": "203.0.113.7", accept: "application/json" },
  });
};
const sign = async (token: string, fields: Record<string, string>) => {
  await consentRoute(form(`/s/${token}/consent`, { consent: "on" }), ctx(token));
  return signRoute(form(`/s/${token}/sign`, { consent: "on", method: "typed", ...fields }), ctx(token));
};
const pdfGet = (templateId: number | "new", query = "") =>
  templatePdf(new Request(`http://localhost:3100/clients/${clientId}/documents/templates/${templateId}/pdf${query}`), { params: Promise.resolve({ clientId: String(clientId), templateId: String(templateId) }) });

async function pdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText("Agreement page 1", { x: 72, y: 700, size: 12 });
  doc.addPage([612, 792]).drawText("Agreement page 2", { x: 72, y: 700, size: 12 });
  return doc.save();
}

// the text drawn on every page of a PDF, as a reader extracts it (Task ES-2a: the signed copy draws with Unicode fonts)
const drawnText = pdfText;

const field = (signer_position: number, kind: string, page: number, y: number, extra: Record<string, unknown> = {}) => ({ signer_position, kind, page, x: 0.1, y, w: 0.3, h: 0.05, required: true, ...extra });

async function saveTemplate(name: string, roles: unknown, fields: unknown[]): Promise<number> {
  session.client = owner.client;
  const saved = await saveSigningTemplate({
    client_id: clientId, template_id: null, name, title: `${name} agreement`, document_id: contract, roles: roles as never, expires_in_days: 30, remind_every_days: 3,
    fields: fields as never, not_excluded: true,
  });
  if (!saved.ok) throw new Error(saved.error);
  return saved.data.template_id;
}

const stepWorkflow = (templateId: number): WorkflowDefinition => ({
  schema: 1,
  triggers: [{ id: "t_contract1", kind: "opportunity.stage_entered", params: { pipeline_key: "sales", stage_key: "contract_out" } }],
  settings: { subject: "opportunity", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes: [{ id: "n_sign0001", type: "action", kind: "signing.send", params: { template_id: templateId, expires_in_days: 10, remind_every_days: 2 } }],
});
// one workflow at a time: the ones of earlier tests are turned off
const onlyWorkflow = async (templateId: number) => {
  ok(await admin.from("workflows").update({ enabled: false }).eq("client_id", clientId).select("id"), "turn the earlier workflows off");
  return publishWorkflow(fx, { id: clientId }, stepWorkflow(templateId));
};
const newDeal = async (name: string) =>
  ok(await admin.from("opportunities").insert({ client_id: clientId, pipeline_id: pipelineId, stage_id: contractOut, contact_id: contactId, name }).select("id").single(), "make a deal").id;
const runSteps = async (workflowId: number) => {
  const runs = ok(await admin.from("enrollments").select("id").eq("workflow_id", workflowId), "read the runs");
  return ok(await admin.from("step_runs").select("node_id, status, error_code, provider_ref").in("enrollment_id", runs.map((r) => r.id)), "read the steps");
};

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Fields ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@fields.example" }).select("id"), "connect Gmail");
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Robin", last_name: "Signer", email: "robin@example.com" }).select("id").single(), "make a contact").id;
  pipelineId = ok(await admin.from("pipelines").insert({ client_id: clientId, key: "sales", name: "Sales" }).select("id").single(), "make a pipeline").id;
  const stages = ok(
    await admin.from("pipeline_stages").insert([
      { client_id: clientId, pipeline_id: pipelineId, key: "contract_out", name: "Contract out", kind: "open", position: 1 },
      { client_id: clientId, pipeline_id: pipelineId, key: "won", name: "Won", kind: "won", position: 2 },
      { client_id: clientId, pipeline_id: pipelineId, key: "lost", name: "Lost", kind: "lost", position: 3 },
    ]).select("id, key"),
    "make the stages",
  );
  contractOut = stages.find((s) => s.key === "contract_out")!.id;
  owner = await fx.member("owner");
  staff = await fx.member("staff", [clientId]);
  session.client = owner.client;
  original = await pdf();
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: null, opportunity_id: null, class: "contract", mime: "application/pdf", size: original.length });
  if (!begun.ok) throw new Error(begun.error);
  ok(await admin.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, await seal(fromBase64(begun.data.key), original, documentContext(begun.data.id, "contract")), OCTET), "upload");
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  contract = begun.data.id;
  // events left by earlier runs or the demo seed would fill the first ticks' matching: match them now, once
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) {
    const { error } = await admin.rpc("engine_match_events", { p_limit: 50 });
    if (error) throw new Error(`could not drain the event queue: ${error.code}`);
  }
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("a workflow step sends from a template to the run's contact", async () => {
  mail.sent.length = 0;
  const templateId = await saveTemplate("Service", [{ position: 1, role: "Client", signer: "contact" }], [
    field(1, "signature", 1, 0.8),
    field(1, "text", 1, 0.1, { prefill: "contact.first_name" }),
    field(1, "text", 1, 0.2, { prefill: "opportunity.name", label: "Plan" }),
  ]);
  const { workflowId } = await onlyWorkflow(templateId);
  const dealId = await newDeal("Gold plan");
  for (let i = 0; i < 3; i += 1) await tick({ log: quiet }); // match, start, step
  expect(await runSteps(workflowId)).toEqual([expect.objectContaining({ node_id: "n_sign0001", status: "done" })]);
  const [request] = ok(await admin.from("signing_requests").select("id, template_id, sent_by, contact_id, opportunity_id, remind_every_days, title, status").eq("client_id", clientId).eq("opportunity_id", dealId), "read the request");
  expect(request).toMatchObject({ template_id: templateId, sent_by: null, contact_id: contactId, remind_every_days: 2, title: "Service agreement", status: "sent" });
  const values = ok(await admin.from("signing_fields").select("prefill, value").eq("request_id", request!.id).not("prefill", "is", null).order("prefill"), "read the prefilled values");
  expect(values).toEqual([{ prefill: "contact.first_name", value: "Robin" }, { prefill: "opportunity.name", value: "Gold plan" }]);
  // the request email went to the run's contact with a working link, made by the server
  const sent = mail.sent.filter((m) => m.to === "robin@example.com" && m.subject === "Please sign: Service agreement");
  expect(sent).toHaveLength(1);
  const token = tokenOf(sent[0]!.body);
  const [signer] = ok(await admin.from("signing_signers").select("token_hash").eq("request_id", request!.id), "read the signer");
  expect(signer!.token_hash!.replace(/^\\x/, "")).toBe(createHash("sha256").update(token).digest("hex"));
});

// ES-2b fix round 1 (correctness 4): a template whose first group is two people (the contact and a partner, at the same time): the step
// emails each their own working link at once (executors.ts, emailTurn), and the step is done
test("a workflow step from a template whose first group is two people emails both, each their own link", async () => {
  mail.sent.length = 0;
  const partner = `al.partner-${stamp}@example.com`;
  const templateId = await saveTemplate("Together", [
    { position: 1, role: "Client", signer: "contact", group: 1 },
    { position: 2, role: "Partner", signer: { name: "Al Partner", email: partner }, group: 1 },
  ], [field(1, "signature", 1, 0.7), field(2, "signature", 1, 0.85)]);
  const { workflowId } = await onlyWorkflow(templateId);
  const dealId = await newDeal("Together plan");
  for (let i = 0; i < 3; i += 1) await tick({ log: quiet }); // match, start, step
  expect(await runSteps(workflowId)).toEqual([expect.objectContaining({ node_id: "n_sign0001", status: "done" })]);
  const [request] = ok(await admin.from("signing_requests").select("id").eq("client_id", clientId).eq("opportunity_id", dealId), "read the request");
  const signers = ok(await admin.from("signing_signers").select("position, status, token_hash").eq("request_id", request!.id).order("position"), "read the signers");
  expect(signers.map((s) => s.status)).toEqual(["sent", "sent"]);
  for (const [to, at] of [["robin@example.com", 0], [partner, 1]] as const) {
    const sent = mail.sent.filter((m) => m.to === to && m.subject === "Please sign: Together agreement");
    expect(sent).toHaveLength(1);
    expect(signers[at]!.token_hash!.replace(/^\\x/, "")).toBe(createHash("sha256").update(tokenOf(sent[0]!.body)).digest("hex"));
  }
});

// EN155 N1: two executors racing one step (a lease taken over): the second's pre-check misses, the database finds the step's request, and
// the step ends SIGNING_ALREADY_SENT with no second email (its new link was never stored, so it would not work)
test("a repeat of one signing step that reaches the database sends one request and one email", async () => {
  const [request] = ok(await admin.from("signing_requests").select("id, engine_key").eq("client_id", clientId).not("engine_key", "is", null), "read the step's request");
  const key = request!.engine_key!;
  const [run] = ok(await admin.from("enrollments").select("*").eq("client_id", clientId).limit(1), "read the run");
  const [templateRow] = ok(await admin.from("signing_requests").select("template_id").eq("id", request!.id), "read the template");
  const node = { id: "n_sign0001", type: "action" as const, kind: "signing.send", params: { template_id: templateRow!.template_id, expires_in_days: 10, remind_every_days: 2 } };
  const real = scopedDb(admin, clientId);
  // the pre-check (the first read of the step's request by key) misses, as it does for a racing executor; every other read is the real one
  let missed = false;
  const racing = { ...real, select: ((table: string, columns: string) => {
    if (table !== "signing_requests" || columns !== "id" || missed) return real.select(table as never, columns);
    missed = true;
    return { eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) };
  }) as typeof real.select };
  const before = mail.sent.length;
  const ctxFor = (db: typeof real) => ({
    db, run: run!, def: stepWorkflow(templateRow!.template_id!), now: Date.now(), random: Math.random, demo: false, statusOnly: false,
    providers: {}, post: async () => ({ status: 200 }), log: quiet, version: 1,
    client: { name: "Sign Fields", timezone: "America/Chicago", bookingUrl: null, reviewUrl: null, packKey: null, location: null, settings: null },
  });
  const step = () => ({ send: null, to: null, sent: false });
  const racingStep = step();
  await expect(EXECUTORS["signing.send"]!(ctxFor(racing) as never, node as never, key, racingStep)).resolves.toMatchObject({ status: "done", code: "SIGNING_ALREADY_SENT", providerRef: `signing:${request!.id}` });
  expect(racingStep.sent).toBe(false);
  await expect(EXECUTORS["signing.send"]!(ctxFor(real) as never, node as never, key, step())).resolves.toMatchObject({ code: "SIGNING_ALREADY_SENT" });
  expect(ok(await admin.from("signing_requests").select("id").eq("client_id", clientId).eq("engine_key", key), "count the step's requests")).toHaveLength(1);
  expect(mail.sent.length).toBe(before);
});

test("a member signer who left the client fails the step SIGNER_NOT_MEMBER", async () => {
  mail.sent.length = 0;
  const leaving = await fx.member("staff", [clientId]);
  const templateId = await saveTemplate("Witnessed", [
    { position: 1, role: "Client", signer: "contact" },
    { position: 2, role: "Witness", signer: { user_id: leaving.id } },
  ], [field(1, "signature", 1, 0.8), field(2, "signature", 2, 0.8)]);
  ok(await admin.from("client_assignments").delete().eq("client_id", clientId).eq("user_id", leaving.id).select("user_id"), "remove the member from the client");
  const { workflowId } = await onlyWorkflow(templateId);
  const dealId = await newDeal("Silver plan");
  for (let i = 0; i < 3; i += 1) await tick({ log: quiet });
  expect(await runSteps(workflowId)).toEqual([expect.objectContaining({ node_id: "n_sign0001", status: "failed", error_code: "SIGNER_NOT_MEMBER" })]);
  expect(ok(await admin.from("signing_requests").select("id").eq("opportunity_id", dealId), "read the requests")).toEqual([]);
  expect(mail.sent).toEqual([]);
});

test("two signers fill their own fields and the final PDF draws every field", async () => {
  mail.sent.length = 0;
  const templateId = await saveTemplate("Partnership", [
    { position: 1, role: "Client", signer: "contact" },
    { position: 2, role: "Partner", signer: { name: "Bo Partner", email: PARTNER } },
  ], [
    field(1, "signature", 1, 0.8),
    field(1, "text", 1, 0.2, { label: "Company" }),
    field(1, "checkbox", 2, 0.1, { w: 0.04, h: 0.03, label: "I read the terms" }),
    field(2, "signature", 2, 0.8),
    field(2, "initials", 2, 0.6, { w: 0.1 }),
    field(2, "date_signed", 2, 0.9, { w: 0.25 }),
    field(2, "text", 1, 0.3, { label: "Title", required: false }),
  ]);
  session.client = staff.client; // anyone on the client sends a template
  const sent = await sendFromTemplate({ client_id: clientId, template_id: templateId, contact_id: contactId, opportunity_id: null });
  if (!sent.ok) throw new Error(sent.error);
  const requestId = sent.data.request_id;
  const fieldsOf = async () => ok(await admin.from("signing_fields").select("id, signer_position, kind, label, value, filled_at").eq("request_id", requestId).order("id"), "read the fields");
  const id = async (label: string) => (await fieldsOf()).find((f) => f.label === label)!.id;

  // the client: a required field left empty refuses the signing (SG008); their own fields only
  const first = tokenFor("robin@example.com");
  const refused = await sign(first, { name: "Robin Signer", [`field-${await id("Company")}`]: "" });
  expect([refused.status, await refused.json()]).toEqual([400, { error: "SG008" }]);
  const signed1 = await sign(first, { name: "Robin Signer", [`field-${await id("Company")}`]: "Acme LLC", [`field-${await id("I read the terms")}`]: "on" });
  expect(signed1.status).toBe(200);

  // the partner: a value for the client's field is not theirs to give and is left as it was
  const second = tokenFor(PARTNER);
  const signed2 = await sign(second, { name: "Bo Partner", [`field-${await id("Title")}`]: "Director", [`field-${await id("Company")}`]: "Other Inc" });
  expect(signed2.status).toBe(200);
  const request = ok(await admin.from("signing_requests").select("status, signed_document_id").eq("id", requestId).single(), "read the request");
  expect(request.status).toBe("signed");
  const fields = await fieldsOf();
  expect(fields.every((f) => f.value !== null && f.filled_at !== null)).toBe(true);
  expect(fields.map((f) => [f.signer_position, f.kind, f.value])).toEqual([
    [1, "signature", "Robin Signer"],
    [1, "text", "Acme LLC"],
    [1, "checkbox", "yes"],
    [2, "signature", "Bo Partner"],
    [2, "initials", "BP"],
    [2, "date_signed", new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date())],
    [2, "text", "Director"],
  ]);
  // the signed copy draws every field on the pages (no separate signature page), then the certificate lists the fields filled
  const copy = await readSealed(scopedDb(admin, clientId), admin, request.signed_document_id!, null);
  expect((await PDFDocument.load(copy)).getPageCount()).toBe(4); // ES-2a (item 8): the identity line of each signer runs the certificate on to a second page
  const text = await drawnText(copy);
  for (const value of ["Robin Signer", "Acme LLC", "X", "Bo Partner", "BP", "Director"]) expect(text, value).toContain(value);
  expect(text).not.toContain("Other Inc");
  expect(text).toContain("Field filled: Company, page 1");
  expect(text).toContain("Field filled: Initials, page 2");
  // each signer's fill is an event of theirs
  const events = ok(await admin.from("signing_events").select("kind").eq("kind", "fields_filled").in("signer_id", ok(await admin.from("signing_signers").select("id").eq("request_id", requestId), "read the signers").map((s) => s.id)), "read the events");
  expect(events).toHaveLength(2);
});

test("the template PDF opens only through vault_open with MFA in this sign-in", async () => {
  const templateId = await saveTemplate("Opening", [{ position: 1, role: "Client", signer: "contact" }], [field(1, "signature", 1, 0.8)]);
  // vault_open's own rows (a reason, or a refusal); signing_document_key's reads have neither
  const opens = async () =>
    ok(await admin.from("vault_access_log").select("action, reason, refusal").eq("item_id", contract).or("reason.not.is.null,refusal.not.is.null").order("id"), "read the log");
  const before = (await opens()).length;

  // an owner with a fresh code: the file, hashed again, logged as an open for review
  session.client = owner.client;
  const answer = await pdfGet(templateId);
  expect(answer.status).toBe(200);
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(createHash("sha256").update(Buffer.from(await answer.arrayBuffer())).digest("hex")).toBe(createHash("sha256").update(original).digest("hex"));
  expect((await opens()).slice(before)).toEqual([{ action: "download", reason: "review", refusal: null }]);
  // a contract chosen for a template not saved yet opens the same way
  expect((await pdfGet("new", `?document=${contract}`)).status).toBe(200);

  // staff are refused before the vault is asked
  session.client = staff.client;
  expect((await pdfGet(templateId)).status).toBe(403);
  expect((await opens()).length).toBe(before + 2);

  // C490 (EN779): the code is asked once per sign-in, not every 5 minutes. A code verified 10 minutes ago, in a refreshed token of the
  // same live session, still opens the file, and the open is logged
  superuserExec(`update auth.mfa_amr_claims set updated_at = now() - interval '10 minutes', created_at = now() - interval '10 minutes'
                 where session_id in (select id from auth.sessions where user_id = '${owner.id}')`);
  const refreshed = await (owner.client as { auth: { refreshSession(): Promise<{ error: unknown }> } }).auth.refreshSession();
  expect(refreshed.error).toBeNull();
  session.client = owner.client;
  const later = await pdfGet(templateId);
  expect(later.status).toBe(200);
  expect((await opens()).at(-1)).toEqual({ action: "download", reason: "review", refusal: null });
});

// ---------------------------------------------------------------- ES-2a fix round 2 (EN996)

// N3 (security re-review): a template saved before the floors (its name box 30 points wide) is refused at every send from it, with the words
// of the box and the template to open and save again; the workflow step records that as its failure reason (TEMPLATE_RESAVE)
test("fix 2 (N3): a template below the floors is refused at its send, its bulk send and its workflow step, naming the template to save again", async () => {
  const templateId = await saveTemplate("Old boxes", [{ position: 1, role: "Client", signer: "contact" }], [field(1, "signature", 1, 0.8), field(1, "name", 1, 0.6)]);
  superuserExec(`update public.signing_fields set w = 0.05 where template_id = ${templateId} and kind = 'name'`); // as saved before the floors
  const said = '"Name, page 1" is too narrow to print a name. Make it at least 72 points wide (about 25 mm). Open the template "Old boxes" and save it again.';
  session.client = owner.client;
  expect(await sendFromTemplate({ client_id: clientId, template_id: templateId, contact_id: contactId, opportunity_id: null })).toEqual({ ok: false, error: said });
  expect(await startBulkSend({ client_id: clientId, template_id: templateId, selection: { ids: [contactId] }, send_window: null })).toEqual({ ok: false, error: said });
  const { workflowId } = await onlyWorkflow(templateId);
  const dealId = await newDeal("Old boxes plan");
  for (let i = 0; i < 3; i += 1) await tick({ log: quiet });
  expect(await runSteps(workflowId)).toEqual([expect.objectContaining({ node_id: "n_sign0001", status: "failed", error_code: "TEMPLATE_RESAVE" })]);
  expect(ok(await admin.from("signing_requests").select("id").eq("opportunity_id", dealId), "read the requests")).toEqual([]);
});

test("fix 2: a template whose dropdown option the copy cannot print is refused at save with plain words", async () => {
  session.client = owner.client;
  const saved = await saveSigningTemplate({
    client_id: clientId, template_id: null, name: "Glyph option", title: "Glyph option agreement", document_id: contract,
    roles: [{ position: 1, role: "Client", signer: "contact" }] as never, expires_in_days: 30, remind_every_days: 3, not_excluded: true,
    fields: [field(1, "signature", 1, 0.8), field(1, "dropdown", 1, 0.5, { label: "Plan", options: ["Gold", "שלום"] })] as never,
  });
  expect(saved).toEqual({ ok: false, error: 'An option of "Plan, page 1" has a character the document cannot print, such as an emoji or Hebrew or Arabic letters. Change the option.' });
});
