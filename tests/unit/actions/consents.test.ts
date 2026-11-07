import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { recordConsent, stopCalls, stopFundingEmails, stopSharing, stopTexts } from "@/lib/actions/consents";
import { fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  fake.ok("contacts.select", { client_id: 7 });
  fake.ok("consents.insert", [{ id: 51 }]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("records a consent for the contact's client", async () => {
  const result = await recordConsent(5, "sms", "marketing", "granted", "web form", "Ticked the box on /contact, 2026-10-07");
  expect(result).toEqual({ ok: true, data: { id: 51 } });
  expect(fake.one("contacts.select").filters).toContainEqual(["eq", "id", 5]);
  expect(fake.one("consents.insert").payload).toEqual({
    client_id: 7,
    contact_id: 5,
    channel: "sms",
    purpose: "marketing",
    status: "granted",
    source: "web form",
    evidence: "Ticked the box on /contact, 2026-10-07",
  });
});

test("history is kept: every call adds a row and nothing is updated or deleted", async () => {
  await recordConsent(5, "sms", "marketing", "granted", "web form", null);
  await recordConsent(5, "sms", "marketing", "revoked", "STOP reply", null);
  const inserts = fake.all("consents.insert").map((c) => c.payload);
  expect(inserts).toHaveLength(2);
  expect(inserts.map((p) => (p as { status: string }).status)).toEqual(["granted", "revoked"]);
  expect(fake.all("consents.update")).toHaveLength(0);
  expect(fake.all("consents.upsert")).toHaveLength(0);
  expect(fake.all("consents.delete")).toHaveLength(0);
});

test("source and evidence are optional and stored as null when blank", async () => {
  await recordConsent(5, "email", "transactional", "revoked");
  expect(fake.one("consents.insert").payload).toMatchObject({ source: null, evidence: null });
  await recordConsent(5, "voice", "marketing", "granted", " ", "");
  expect(fake.all("consents.insert")[1]?.payload).toMatchObject({ source: null, evidence: null });
});

test("refuses unknown channels, purposes and statuses before any query", async () => {
  const result = await recordConsent(5, "pigeon" as never, "spam" as never, "maybe" as never);
  expect(result).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { channel: expect.any(String), purpose: expect.any(String), status: expect.any(String) },
  });
  expect(await recordConsent(0, "sms", "marketing", "granted")).toMatchObject({ ok: false, fieldErrors: { contactId: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

test("a contact the caller cannot see is not found, and nothing is written", async () => {
  fake.ok("contacts.select", null);
  expect(await recordConsent(5, "sms", "marketing", "granted")).toEqual({ ok: false, error: "Contact not found." });
  expect(fake.all("consents.insert")).toHaveLength(0);
});

test("maps database errors to plain messages", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("consents.insert", { code: "23503", message: "violates foreign key constraint" });
  expect(await recordConsent(5, "sms", "marketing", "granted")).toMatchObject({ ok: false, error: expect.stringMatching(/linked record/) });
  fake.fail("consents.insert", { code: "XX000", message: "secret" });
  expect(await recordConsent(5, "sms", "marketing", "granted")).toEqual({
    ok: false,
    error: "Could not record the consent. Please try again.",
  });
  expect(log).toHaveBeenCalledOnce();
});

test("fails when signed out", async () => {
  fake.user = null;
  expect(await recordConsent(5, "sms", "marketing", "granted")).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.calls).toHaveLength(0);
});

// ---------------------------------------------------------------- the consent card's four opt-outs (Task F1-1, funding spec §7.2)

const revoked = (channel: string, purpose: string, what: string) => ({
  client_id: 7, contact_id: 5, channel, purpose, status: "revoked", source: "staff", evidence: `${what}, recorded by staff on the consent card`,
});

test("Stop emails about other funding revokes email marketing only", async () => {
  expect(await stopFundingEmails(5)).toEqual({ ok: true, data: "done" });
  expect(fake.all("consents.insert").map((c) => c.payload)).toEqual([revoked("email", "marketing", "Stop emails about other funding")]);
  expect(fake.all("rpc.contact_dnd_set")).toEqual([]);
});

test("Stop texts revokes both text consents and turns Do not disturb on for texts", async () => {
  fake.ok("rpc.contact_dnd_set", null);
  expect(await stopTexts(5)).toEqual({ ok: true, data: "done" });
  expect(fake.all("consents.insert").map((c) => c.payload)).toEqual([revoked("sms", "marketing", "Stop texts"), revoked("sms", "transactional", "Stop texts")]);
  expect(fake.one("rpc.contact_dnd_set").payload).toEqual({ p_contact_id: 5, p_channels: ["sms"], p_on: true, p_confirmed: false });
});

test("Stop calls revokes both call consents and turns Do not disturb on for calls", async () => {
  fake.ok("rpc.contact_dnd_set", null);
  expect(await stopCalls(5)).toEqual({ ok: true, data: "done" });
  expect(fake.all("consents.insert").map((c) => c.payload)).toEqual([revoked("voice", "marketing", "Stop calls"), revoked("voice", "transactional", "Stop calls")]);
  expect(fake.one("rpc.contact_dnd_set").payload).toEqual({ p_contact_id: 5, p_channels: ["voice"], p_on: true, p_confirmed: false });
});

test("Stop sharing with lenders revokes every data-sharing grant still in force, through the existing revocation (FR25)", async () => {
  fake.ok("authorizations.select", [
    { id: 10, contact_id: 5, kind: "data_sharing", status: "granted", revokes_id: null, captured_at: "2026-10-01T15:00:00Z" },
    { id: 11, contact_id: 5, kind: "data_sharing", status: "granted", revokes_id: null, captured_at: "2026-10-03T15:00:00Z" },
    { id: 12, contact_id: 5, kind: "data_sharing", status: "revoked", revokes_id: 10, captured_at: "2026-10-02T15:00:00Z" },
  ]);
  fake.ok("rpc.authorization_revoke", 13);
  expect(await stopSharing(5)).toEqual({ ok: true, data: "done" });
  expect(fake.one("authorizations.select").filters).toEqual(expect.arrayContaining([["eq", "contact_id", 5], ["eq", "kind", "data_sharing"]]));
  expect(fake.all("rpc.authorization_revoke").map((c) => c.payload)).toEqual([{ p_authorization_id: 11, p_note: "Stop sharing with lenders, recorded by staff on the consent card" }]);
  expect(fake.all("consents.insert")).toEqual([]);
});

test("an opt-out stops at its first refusal and says it in words; what was recorded before it stays", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.contact_dnd_set", { code: "42501", message: "client not found" });
  expect(await stopTexts(5)).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
  expect(fake.all("consents.insert")).toHaveLength(2);

  fake.reset();
  fake.ok("contacts.select", null);
  expect(await stopCalls(5)).toEqual({ ok: false, error: "Contact not found." });
  expect(fake.all("rpc.contact_dnd_set")).toEqual([]);

  fake.reset();
  fake.fail("authorizations.select", { code: "XX000", message: "secret" });
  expect(await stopSharing(5)).toEqual({ ok: false, error: "Could not check the authorizations. Please try again." });
  expect(await stopSharing(0)).toMatchObject({ ok: false, fieldErrors: { contactId: expect.any(String) } });
});
