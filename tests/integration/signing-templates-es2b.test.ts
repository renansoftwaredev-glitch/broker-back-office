// Task ES-2b, against the local Supabase and its Storage, through the real actions: Save as template from a sent request (item 5: its fields,
// its signers' roles and groups, its deadline, a file of its own, the same floors), and the template editor's save as you go (item 2: the
// revision check: a second tab's save is refused in words and overwrites nothing). Email goes to a fake sender.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { Fixture, localAdmin, type Member, ok } from "./db";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/connectors/email", () => ({ emailSenderFor: () => ({ send: async () => ({ providerId: `fake-${randomUUID()}` }) }) }));

import { saveRequestAsTemplate, saveSigningTemplate, sendForSignature } from "@/lib/actions/signing";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
let fx: Fixture;
let clientId = 0;
let owner: Member;
let staff: Member;
let contactId = 0;

const FIXED = "Tick each signer named here: each one will be asked to sign every document sent from this template.";
const TICKED = [`bo-${stamp}@example.com`, `cy-${stamp}@example.com`];
const SIGNATURE = (position: number, y: number) => ({ signer_position: position, kind: "signature" as const, page: 1, x: 0.1, y, w: 0.3, h: 0.06, required: true });

async function send(fields: Parameters<typeof sendForSignature>[0]["fields"]) {
  session.client = owner.client;
  const sent = await sendForSignature({
    client_id: clientId, contact_id: contactId, opportunity_id: null, title: `Owners agreement ${stamp}`, source: "text", body: "The terms.",
    expires_in_days: 21, remind_every_days: 2, not_excluded: true,
    signers: [
      { position: 1, role: "Owner", signer: "contact", group: 1 },
      { position: 2, role: "Owner", signer: { name: "Bo Owner", email: `bo-${stamp}@example.com` }, group: 1 },
      { position: 3, role: "Client", signer: { name: "Cy Client", email: `cy-${stamp}@example.com` }, group: 2 },
    ],
    ...(fields && { fields }),
  });
  if (!sent.ok) throw new Error(sent.error);
  return sent.data.request_id;
}

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Sign Templates ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@templates.example" }).select("id"), "connect Gmail");
  owner = await fx.member("owner");
  staff = await fx.member("staff", [clientId]);
  contactId = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: "Ann", last_name: "Owner", email: `ann-${stamp}@example.com` }).select("id").single(), "make a contact").id;
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

let templateId = 0;

test("Save as template keeps the request's fields, roles, groups and deadline, on a file of its own", { timeout: 120_000 }, async () => {
  const requestId = await send([SIGNATURE(1, 0.5), SIGNATURE(2, 0.6), SIGNATURE(3, 0.7), { signer_position: 1, kind: "text", page: 1, x: 0.1, y: 0.2, w: 0.4, h: 0.04, required: false, label: "Company name" }]);
  session.client = owner.client;
  const both = [`bo-${stamp}@example.com`, `CY-${stamp}@example.com`]; // ticked in the form (any case)
  expect(await saveRequestAsTemplate({ client_id: clientId, request_id: requestId, name: "Two owners", not_excluded: false, fixed_signers: both })).toMatchObject({ ok: false });
  // fix round 1 (security M1): each signer kept by name and email is asked to sign every document sent from it, so each needs a tick
  for (const ticked of [[], [`bo-${stamp}@example.com`]]) {
    expect(await saveRequestAsTemplate({ client_id: clientId, request_id: requestId, name: "Two owners", not_excluded: true, fixed_signers: ticked })).toEqual({ ok: false, error: FIXED });
  }
  expect(ok(await admin.from("signing_templates").select("id").eq("client_id", clientId), "count the templates")).toHaveLength(0); // nothing saved
  const saved = await saveRequestAsTemplate({ client_id: clientId, request_id: requestId, name: "Two owners", not_excluded: true, fixed_signers: both });
  if (!saved.ok) throw new Error(saved.error);
  templateId = saved.data.template_id;
  const template = ok(
    await admin.from("signing_templates").select("name, title, roles, expires_in_days, remind_every_days, document_id, revision, signing_fields(signer_position, kind, label)").eq("id", templateId).single(),
    "read the template",
  );
  const request = ok(await admin.from("signing_requests").select("original_document_id").eq("id", requestId).single(), "read the request");
  expect(template).toMatchObject({ name: "Two owners", title: `Owners agreement ${stamp}`, expires_in_days: 21, remind_every_days: 2, revision: 1 });
  expect(template.roles).toEqual([
    { position: 1, role: "Owner", signer: "contact", group: 1 },
    { position: 2, role: "Owner", signer: { name: "Bo Owner", email: `bo-${stamp}@example.com` }, group: 1 },
    { position: 3, role: "Client", signer: { name: "Cy Client", email: `cy-${stamp}@example.com` }, group: 2 },
  ]);
  expect(template.signing_fields.map((f) => `${f.signer_position}:${f.kind}:${f.label ?? ""}`).sort()).toEqual(["1:signature:", "1:text:Company name", "2:signature:", "3:signature:"]);
  expect(template.document_id).not.toBe(request.original_document_id); // a copy: the request's file stays the request's
  const copy = ok(await admin.from("vault_documents").select("class, status, contact_id, opportunity_id").eq("id", template.document_id).single(), "read the copy");
  expect(copy).toEqual({ class: "contract", status: "stored", contact_id: null, opportunity_id: null });
});

test("Save as template: owners and admins only, never a funding document or one without fields, and the floors still hold", { timeout: 120_000 }, async () => {
  const requestId = await send([SIGNATURE(1, 0.5), SIGNATURE(2, 0.6), SIGNATURE(3, 0.7)]);
  session.client = staff.client;
  expect(await saveRequestAsTemplate({ client_id: clientId, request_id: requestId, name: "Staff", not_excluded: true, fixed_signers: TICKED })).toMatchObject({ ok: false });
  session.client = owner.client;
  const bare = await send(undefined);
  expect(await saveRequestAsTemplate({ client_id: clientId, request_id: bare, name: "No fields", not_excluded: true, fixed_signers: TICKED })).toMatchObject({
    ok: false, error: expect.stringContaining("no fields placed on its pages"),
  });
  ok(await admin.from("signing_requests").update({ purpose: "fee_agreement" }).eq("id", requestId).select("id"), "mark it a fee agreement");
  expect(await saveRequestAsTemplate({ client_id: clientId, request_id: requestId, name: "Fee", not_excluded: true, fixed_signers: TICKED })).toMatchObject({
    ok: false, error: expect.stringContaining("funding application and the fee agreement"),
  });
  // a box sent before the floors (written straight into the request): the save refuses it in words, and leaves no file behind
  const old = await send([SIGNATURE(1, 0.5), SIGNATURE(2, 0.6), SIGNATURE(3, 0.7)]);
  ok(await admin.from("signing_fields").update({ h: 0.005 }).eq("request_id", old).eq("signer_position", 3).select("id"), "shrink a box");
  const before = ok(await admin.from("vault_documents").select("id").eq("client_id", clientId), "count the files").length;
  const refused = await saveRequestAsTemplate({ client_id: clientId, request_id: old, name: "Too small", not_excluded: true, fixed_signers: TICKED });
  expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("too small to print") });
  expect(ok(await admin.from("vault_documents").select("id").eq("client_id", clientId), "count the files")).toHaveLength(before);
});

test("save as you go: a second tab's save from an older revision is refused in words and overwrites nothing", { timeout: 120_000 }, async () => {
  const template = ok(await admin.from("signing_templates").select("document_id, roles").eq("id", templateId).single(), "read the template");
  const input = (name: string, revision: number) => ({
    client_id: clientId, template_id: templateId, name, title: `Owners agreement ${stamp}`, document_id: template.document_id,
    roles: template.roles as Parameters<typeof saveSigningTemplate>[0]["roles"], expires_in_days: 21, remind_every_days: 2, not_excluded: true, revision,
    fields: [SIGNATURE(1, 0.5), SIGNATURE(2, 0.6), SIGNATURE(3, 0.7)],
  });
  session.client = owner.client;
  expect(await saveSigningTemplate(input("Tab one", 1))).toEqual({ ok: true, data: { template_id: templateId, revision: 2 } });
  const second = await saveSigningTemplate(input("Tab two", 1));
  expect(second).toMatchObject({ ok: false, fieldErrors: { revision: expect.stringContaining("saved in another tab or by someone else") } });
  expect(ok(await admin.from("signing_templates").select("name, revision").eq("id", templateId).single(), "read it")).toEqual({ name: "Tab one", revision: 2 });
  // two saves from the same revision at the same moment: one saves, the other is refused, never both
  const both = await Promise.all([saveSigningTemplate(input("Race A", 2)), saveSigningTemplate(input("Race B", 2))]);
  expect(both.filter((r) => r.ok)).toHaveLength(1);
  expect(both.filter((r) => !r.ok && r.fieldErrors?.revision)).toHaveLength(1);
  const after = ok(await admin.from("signing_templates").select("name, revision").eq("id", templateId).single(), "read it");
  expect(after.revision).toBe(3);
  expect(["Race A", "Race B"]).toContain(after.name);
});
