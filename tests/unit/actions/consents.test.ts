import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { recordConsent } from "@/lib/actions/consents";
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
