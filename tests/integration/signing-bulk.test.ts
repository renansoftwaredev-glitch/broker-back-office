// Bulk send (Task 87, EN175) end to end against the local Supabase and its Storage: an owner sends one template to several contacts; the
// engine tick claims the items and makes each its own request with the contact's own values, through the send gate (an opted-out contact
// gets nothing, one with no email is skipped); an item whose tick was cut off is taken up again; Pause stops the rest and Resume carries
// on. Email goes to a fake sender.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PDFDocument } from "@pdfme/pdf-lib";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { fromBase64, seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { Fixture, localAdmin, type Member, ok } from "./db";
import { tick } from "./engine-fixture";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK unless the environment has one

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/automation/kick", () => ({ kickEngine: vi.fn() }));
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

import { pauseBulkSend, previewBulkSend, saveSigningTemplate, startBulkSend } from "@/lib/actions/signing";
import { beginVaultUpload, finishVaultUpload } from "@/lib/actions/vault";
import { kickEngine } from "@/lib/automation/kick";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const quiet = { error: () => {} };
const ADMIN_ONLY = "Only owners and admins can do this.";
let fx: Fixture;
let clientId = 0;
let owner: Member;
let staff: Member;
let templateId = 0;
const ids: Record<string, number> = {};

const OCTET = { contentType: "application/octet-stream" };
const tokenOf = (body: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? "";
const items = async (bulkId: number) =>
  ok(await admin.from("signing_bulk_items").select("id, contact_id, status, reason, request_id").eq("bulk_id", bulkId).order("id"), "read the items");
const byName = async (bulkId: number) => {
  const found = await items(bulkId);
  return Object.fromEntries(Object.entries(ids).flatMap(([name, id]) => found.filter((i) => i.contact_id === id).map((i) => [name, `${i.status}${i.reason ? `:${i.reason}` : ""}`])));
};

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Bulk Send ${stamp}`, { connect: false })).id;
  ok(await admin.from("messaging_settings").upsert({ client_id: clientId, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "choose Gmail");
  ok(await admin.from("connections").insert({ client_id: clientId, provider: "google", status: "connected", account_ref: "office@bulk.example" }).select("id"), "connect Gmail");
  for (const [first, email] of [["Ann", "ann@example.com"], ["Bob", "bob@example.com"], ["Nob", null], ["Out", "out@example.com"], ["Cal", "cal@example.com"]] as const) {
    ids[first] = ok(await admin.from("contacts").insert({ client_id: clientId, first_name: first, last_name: "Test", email }).select("id").single(), "make a contact").id;
  }
  ok(await admin.from("consents").insert({ client_id: clientId, contact_id: ids.Out!, channel: "email", purpose: "transactional", status: "revoked", source: "test" }).select("id"), "Out opts out");
  owner = await fx.member("owner");
  staff = await fx.member("staff", [clientId]);
  session.client = owner.client;
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText("Agreement page 1", { x: 72, y: 700, size: 12 });
  const bytes = await doc.save();
  const begun = await beginVaultUpload({ client_id: clientId, contact_id: null, opportunity_id: null, class: "contract", mime: "application/pdf", size: bytes.length });
  if (!begun.ok) throw new Error(begun.error);
  ok(await admin.storage.from("vault").uploadToSignedUrl(begun.data.path, begun.data.uploadToken, await seal(fromBase64(begun.data.key), bytes, documentContext(begun.data.id, "contract")), OCTET), "upload");
  const done = await finishVaultUpload({ id: begun.data.id });
  if (!done.ok) throw new Error(done.error);
  const saved = await saveSigningTemplate({
    client_id: clientId,
    template_id: null,
    name: "Service",
    title: "Service agreement",
    document_id: begun.data.id,
    roles: [{ position: 1, role: "Client", signer: "contact" }],
    expires_in_days: 14,
    remind_every_days: 3,
    fields: [
      { signer_position: 1, kind: "signature", page: 1, x: 0.1, y: 0.8, w: 0.3, h: 0.05, required: true },
      { signer_position: 1, kind: "text", page: 1, x: 0.1, y: 0.6, w: 0.3, h: 0.05, required: true, prefill: "contact.first_name" },
    ],
    not_excluded: true,
  });
  if (!saved.ok) throw new Error(saved.error);
  templateId = saved.data.template_id;
});

afterAll(async () => {
  const files = ok(await admin.from("vault_documents").select("storage_path").eq("client_id", clientId), "list the files");
  if (files.length > 0) await admin.storage.from("vault").remove(files.map((f) => f.storage_path));
  await fx?.cleanup();
});

test("one template to several contacts: each their own request with their own values, through the send gate", async () => {
  mail.sent.length = 0;
  session.client = owner.client;
  const selection = { ids: [ids.Ann!, ids.Bob!, ids.Nob!, ids.Out!] };
  const preview = await previewBulkSend({ client_id: clientId, template_id: templateId, selection });
  expect(preview).toEqual({ ok: true, data: { total: 4, no_email: 1, duplicates: 0, skipped: [{ id: ids.Nob, name: "Nob Test", reason: "NO_EMAIL" }] } });
  const started = await startBulkSend({ client_id: clientId, template_id: templateId, selection, send_window: null });
  if (!started.ok) throw new Error(started.error);
  expect(kickEngine).toHaveBeenCalled();
  const bulk = ok(await admin.from("signing_bulk_sends").select("selection_label, total, title").eq("id", started.data.id).single(), "read the send");
  expect(bulk).toEqual({ selection_label: "4 picked contacts", total: 4, title: "Service agreement" });

  await tick({ log: quiet });
  expect(await byName(started.data.id)).toEqual({ Ann: "made", Bob: "made", Nob: "skipped:NO_EMAIL", Out: "failed:OPTED_OUT" });
  expect(mail.sent.map((m) => m.to).sort()).toEqual(["ann@example.com", "bob@example.com"]);
  // Ann's own request: from the template, sent by the owner, her first name filled in, and a working link made by the server
  const ann = (await items(started.data.id)).find((i) => i.contact_id === ids.Ann)!;
  const request = ok(await admin.from("signing_requests").select("template_id, sent_by, contact_id, status").eq("id", ann.request_id!).single(), "read the request");
  expect(request).toEqual({ template_id: templateId, sent_by: owner.id, contact_id: ids.Ann, status: "sent" });
  const value = ok(await admin.from("signing_fields").select("value").eq("request_id", ann.request_id!).eq("prefill", "contact.first_name").single(), "read the value");
  expect(value.value).toBe("Ann");
  const token = tokenOf(mail.sent.find((m) => m.to === "ann@example.com")!.body);
  const [signer] = ok(await admin.from("signing_signers").select("token_hash").eq("request_id", ann.request_id!), "read the signer");
  expect(signer!.token_hash!.replace(/^\\x/, "")).toBe(createHash("sha256").update(token).digest("hex"));

  // a second send of the same template skips those who already have it open
  const again = await previewBulkSend({ client_id: clientId, template_id: templateId, selection: { ids: [ids.Ann!, ids.Cal!] } });
  expect(again.ok && again.data.duplicates).toBe(1);
});

test("only owners and admins start one, and at most 500 contacts go in one send", async () => {
  session.client = staff.client;
  const refused = await startBulkSend({ client_id: clientId, template_id: templateId, selection: { ids: [ids.Cal!] }, send_window: null });
  expect(refused).toEqual({ ok: false, error: ADMIN_ONLY });
  session.client = owner.client;
  const many = await startBulkSend({ client_id: clientId, template_id: templateId, selection: { ids: Array.from({ length: 501 }, (_, i) => i + 1) }, send_window: null });
  expect(many).toMatchObject({ ok: false, fieldErrors: { "selection.ids": "At most 500 contacts go in one send. Narrow the list." } });
});

test("an item whose tick was cut off is taken up again, and Pause stops the rest until Resume", async () => {
  mail.sent.length = 0;
  session.client = owner.client;
  const started = await startBulkSend({ client_id: clientId, template_id: templateId, selection: { ids: [ids.Cal!] }, send_window: null });
  if (!started.ok) throw new Error(started.error);
  // a tick claims it and stops before sending: the lease runs out and the next tick sends it
  ok(await admin.rpc("signing_bulk_claim", { p_limit: 5 }), "claim");
  ok(await admin.from("signing_bulk_items").update({ locked_until: new Date(Date.now() - 1000).toISOString() }).eq("bulk_id", started.data.id).select("id"), "let the lease run out");
  expect(await pauseBulkSend({ client_id: clientId, bulk_id: started.data.id, paused: true })).toEqual({ ok: true, data: { paused: true } });
  await tick({ log: quiet });
  expect(await byName(started.data.id)).toEqual({ Cal: "queued" });
  expect(await pauseBulkSend({ client_id: clientId, bulk_id: started.data.id, paused: false })).toEqual({ ok: true, data: { paused: false } });
  await tick({ log: quiet });
  expect(await byName(started.data.id)).toEqual({ Cal: "made" });
  expect(mail.sent.map((m) => m.to)).toEqual(["cal@example.com"]);
});

// ES-2b fix round 1 (correctness 4): a template whose first group is two people (the contact and a partner, at the same time): each item's
// request emails both, each their own working link (sendBulkItem, emailTurn)
test("a bulk send of a template whose first group is two people emails both of each request", async () => {
  mail.sent.length = 0;
  session.client = owner.client;
  const template = ok(await admin.from("signing_templates").select("document_id").eq("id", templateId).single(), "read the template");
  const partner = `al.partner-${randomUUID().slice(0, 8)}@example.com`;
  const saved = await saveSigningTemplate({
    client_id: clientId, template_id: null, name: "Together", title: "Together agreement", document_id: template.document_id,
    roles: [{ position: 1, role: "Client", signer: "contact", group: 1 }, { position: 2, role: "Partner", signer: { name: "Al Partner", email: partner }, group: 1 }],
    expires_in_days: 14, remind_every_days: 3, not_excluded: true,
    fields: [
      { signer_position: 1, kind: "signature", page: 1, x: 0.1, y: 0.7, w: 0.3, h: 0.05, required: true },
      { signer_position: 2, kind: "signature", page: 1, x: 0.1, y: 0.85, w: 0.3, h: 0.05, required: true },
    ],
  });
  if (!saved.ok) throw new Error(saved.error);
  const started = await startBulkSend({ client_id: clientId, template_id: saved.data.template_id, selection: { ids: [ids.Cal!] }, send_window: null });
  if (!started.ok) throw new Error(started.error);
  await tick({ log: quiet });
  expect(await byName(started.data.id)).toEqual({ Cal: "made" });
  expect(mail.sent.map((m) => `${m.to}: ${m.subject}`).sort()).toEqual([`${partner}: Please sign: Together agreement`, "cal@example.com: Please sign: Together agreement"].sort());
  const cal = (await items(started.data.id))[0]!;
  const signers = ok(await admin.from("signing_signers").select("status, token_hash, email").eq("request_id", cal.request_id!).order("position"), "read the signers");
  expect(signers.map((s) => s.status)).toEqual(["sent", "sent"]);
  for (const s of signers) {
    const token = tokenOf(mail.sent.find((m) => m.to === s.email)!.body);
    expect(s.token_hash!.replace(/^\\x/, "")).toBe(createHash("sha256").update(token).digest("hex"));
  }
});
