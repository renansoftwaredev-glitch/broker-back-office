import { createHash } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { publishAuthorizationText } from "@/lib/actions/authorizations";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { updateOpportunity } from "@/lib/actions/opportunities";
import { fake } from "./fake-supabase";

const M = "11111111-1111-1111-1111-111111111111";
const BODY = "I agree that Trifecta Funding may share my application with the lenders named here.";
const input = { client_id: 7, kind: "data_sharing" as const, title: "Sharing with lenders", body: BODY, counsel_reviewed_on: "2026-10-01" };

beforeEach(() => {
  fake.reset();
  fake.user = { id: M };
  fake.ok("clients.select", { pack_key: "funding" });
  fake.ok("authorization_texts.insert", { version: 2 });
});

test("a client on no funding or credit-repair pack is refused before any write (FR7)", async () => {
  fake.ok("clients.select", { pack_key: "hvac" });
  expect(await publishAuthorizationText(input)).toEqual({ ok: false, error: "Authorization texts are for clients on the funding or credit-repair packs." });
  expect(fake.all("authorization_texts.insert")).toEqual([]);
});

test("an owner publishes a text: the stored hash is the SHA-256 of its UTF-8 text, in the owner's own name", async () => {
  expect(await publishAuthorizationText({ ...input, body: `  ${BODY}  ` })).toEqual({ ok: true, data: { version: 2 } });
  expect(fake.one("authorization_texts.insert").payload).toEqual({
    client_id: 7,
    kind: "data_sharing",
    title: "Sharing with lenders",
    body: BODY,
    body_sha256: `\\x${createHash("sha256").update(BODY, "utf8").digest("hex")}`,
    counsel_reviewed_on: "2026-10-01",
    published_by: M,
  });
});

test("no review date is sent as null", async () => {
  await publishAuthorizationText({ ...input, counsel_reviewed_on: "" });
  expect(fake.one("authorization_texts.insert").payload).toMatchObject({ counsel_reviewed_on: null });
});

test("a text that promises approval is refused before any write", async () => {
  const result = await publishAuthorizationText({ ...input, body: "Approval guaranteed." });
  expect(result).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { body: '"guaranteed" promises a result. Remove it.' } });
  expect(fake.calls).toEqual([]);
});

test("a text naming a tool is refused", async () => {
  const result = await publishAuthorizationText({ ...input, body: "We keep your answers in our CRM." });
  expect(result).toMatchObject({ ok: false, fieldErrors: { body: expect.stringContaining("crm") } });
  expect(fake.calls).toEqual([]);
});

test("the title is checked too, on its own line (FC52): a title ending in A and a text starting with I are not read as AI", async () => {
  expect(await publishAuthorizationText({ ...input, title: "Guaranteed approval" })).toMatchObject({ ok: false, fieldErrors: { body: expect.any(String) } });
  expect(await publishAuthorizationText({ ...input, title: "Schedule A", body: "I authorize the sharing of my file." })).toEqual({ ok: true, data: { version: 2 } });
});

test("an unknown kind, an empty text and a date that is not a day are refused before any write", async () => {
  const result = await publishAuthorizationText({ ...input, kind: "payday" as "fee_terms", body: " ", counsel_reviewed_on: "2026-13-40" });
  expect(result).toMatchObject({ ok: false, fieldErrors: { kind: expect.any(String), body: expect.any(String), counsel_reviewed_on: "Use a date" } });
  expect(fake.calls).toEqual([]);
});

test("an admin's publish gets the owners-only message", async () => {
  fake.fail("authorization_texts.insert", { code: "42501", message: "new row violates row-level security policy" });
  expect(await publishAuthorizationText(input)).toEqual({ ok: false, error: "Only owners publish authorization texts." });
});

test("a deal edit refused by the attestation lock shows CR021's message, never the database text", async () => {
  expect(CODE_MESSAGES.CR021).toBe("These figures were attested by the client. Ask the client to attest the new figures.");
  fake.ok("opportunities.select", { custom: { monthly_revenue_stated: 4000000 } });
  fake.ok("field_definitions.select", [{ key: "monthly_revenue_stated", type: "money", options: null, required: false }]);
  fake.fail("opportunities.update", { code: "CR021", message: "raw database text" });
  expect(await updateOpportunity({ client_id: 7, id: 21, custom: { monthly_revenue_stated: 5000000 } })).toEqual({ ok: false, error: CODE_MESSAGES.CR021 });
});

test("a delete refused for authorizations kept 5 years (FR26) has its own message, not the legal-hold one", () => {
  expect(CODE_MESSAGES.CR032).toBe("This client has authorizations that must be kept for 5 years.");
});
