import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { recordTradelineReport, removeTradeline, removeTradelineReport, saveTradeline, type TradelineInput } from "@/lib/actions/tradelines";
import { claimProblems } from "@/lib/funding/claims";
import { BUREAU_LABELS, checkTaskTitle, EXPECTED_NOTE, expectedBy, TIER2_STAGE, tier2Lock, TRADELINE_TYPE_LABELS, TRADELINE_WORDS } from "@/lib/funding/tradelines";
import { fake } from "./fake-supabase";

const failure = (code: string) => ({ code, message: `raw database text for ${code}` });
const input: TradelineInput = {
  client_id: 7,
  opportunity_id: 21,
  vendor: " Uline ",
  type: "net_terms",
  applied_on: "2026-09-20",
  approved_on: "2026-10-09",
  limit: "5,000",
  terms: "Net 30",
  fee: "",
  renewal_on: "",
  due_on: "2026-11-08",
  paid_on: "",
  claimed_bureaus: ["experian", "dnb", "experian"],
  claim_source: "Vendor's website",
};
const row = {
  vendor: "Uline",
  type: "net_terms",
  applied_on: "2026-09-20",
  approved_on: "2026-10-09",
  limit_cents: 500_000,
  terms: "Net 30",
  fee_cents: null,
  renewal_on: null,
  due_on: "2026-11-08",
  paid_on: null,
  claimed_bureaus: ["dnb", "experian"],
  claim_source: "Vendor's website",
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-09T03:30:00Z")); // 22:30 on Oct 8 in Chicago
  fake.reset();
  fake.ok("tradelines.insert", [{ id: 3 }]);
  fake.ok("tradelines.update", [{ id: 3 }]);
  fake.ok("tradelines.select", { id: 3, client_id: 7, opportunity_id: 21, clients: { timezone: "America/Chicago" } });
  fake.ok("vault_documents.select", { id: 12 });
  fake.ok("tradeline_reports.insert", [{ id: 40 }]);
  fake.ok("rpc.client_powers", [{ admin: true, money: false, vault: false }]);
  fake.ok("tradelines.delete", [{ id: 3 }]);
  fake.ok("tradeline_reports.delete", [{ id: 40 }]);
});

const report = (change: Partial<Parameters<typeof recordTradelineReport>[0]> = {}) =>
  recordTradelineReport({ tradeline_id: 3, bureau: "dnb", seen_on: "2026-10-08", vault_document_id: null, source_note: "D&B file, pulled by staff", ...change });

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------- saveTradeline

test("adds a tradeline on the deal: dollars to cents, blanks to null, the claimed bureaus once each in a fixed order", async () => {
  expect(await saveTradeline(input)).toEqual({ ok: true, data: { id: 3 } });
  expect(fake.one("tradelines.insert").payload).toEqual({ client_id: 7, opportunity_id: 21, ...row });
});

test("saves an existing tradeline by id on its own deal, never moving it or touching its file-check task", async () => {
  expect(await saveTradeline({ ...input, id: 3 })).toEqual({ ok: true, data: { id: 3 } });
  const call = fake.one("tradelines.update");
  expect(call.payload).toEqual(row);
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "opportunity_id", 21], ["eq", "id", 3]]));
  expect(fake.all("tradelines.insert")).toEqual([]);
});

test("an id that is not this deal's is not found", async () => {
  fake.ok("tradelines.update", []);
  expect(await saveTradeline({ ...input, id: 99 })).toEqual({ ok: false, error: "Tradeline not found." });
});

test("there is no authorized-user tradeline (rule 16), and the claim names the three business bureaus only", async () => {
  expect(await saveTradeline({ ...input, type: "authorized_user" as "other" })).toMatchObject({ ok: false, fieldErrors: { type: "Choose a type from the list" } });
  expect(await saveTradeline({ ...input, claimed_bureaus: ["transunion" as "dnb"] })).toMatchObject({ ok: false, fieldErrors: { "claimed_bureaus.0": expect.any(String) } });
  expect(fake.calls).toEqual([]);
});

test("the vendor is required; amounts and dates must read as such", async () => {
  const result = await saveTradeline({ ...input, vendor: " ", limit: "five", fee: "-3", approved_on: "2026-13-40" });
  expect(result).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { vendor: "Enter the vendor", limit: "Enter an amount like 5000 or 5000.50", fee: "Enter an amount like 5000 or 5000.50", approved_on: "Use a date" },
  });
  expect(fake.calls).toEqual([]);
});

test("a sensitive number in the terms gets the vault message, never the database text", async () => {
  fake.fail("tradelines.insert", failure("CR020"));
  expect(await saveTradeline(input)).toEqual({ ok: false, error: "Sensitive number: store it in the vault" });
});

// ---------------------------------------------------------------- recordTradelineReport

test("records a bureau seen on the file, on the tradeline's own client, with the credit report of this deal it was seen on", async () => {
  expect(await report({ vault_document_id: 12, source_note: "" })).toEqual({ ok: true, data: { id: 40 } });
  expect(fake.one("tradeline_reports.insert").payload).toEqual({ client_id: 7, tradeline_id: 3, bureau: "dnb", seen_on: "2026-10-08", vault_document_id: 12, source_note: null });
  expect(fake.one("vault_documents.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "opportunity_id", 21], ["eq", "id", 12], ["eq", "class", "credit_report"], ["eq", "status", "stored"]]),
  );
});

test("a report without a saved document says where it was seen, and needs no vault read (FR34)", async () => {
  await report({ bureau: "equifax", seen_on: "2026-10-01", source_note: "  Equifax business report, pulled by staff " });
  expect(fake.all("vault_documents.select")).toEqual([]);
  expect(fake.one("tradeline_reports.insert").payload).toMatchObject({ bureau: "equifax", vault_document_id: null, source_note: "Equifax business report, pulled by staff" });
});

test("with neither a document nor a note, nothing is recorded (FR34)", async () => {
  expect(await report({ source_note: "  " })).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { source_note: "Choose the report you saw it on, or say where you saw it" },
  });
  expect(fake.calls).toEqual([]);
});

test("the document must be a stored credit report of this deal", async () => {
  fake.ok("vault_documents.select", null);
  expect(await report({ vault_document_id: 12 })).toMatchObject({
    ok: false,
    fieldErrors: { vault_document_id: "Choose a stored credit report from this deal's documents" },
  });
  expect(fake.all("tradeline_reports.insert")).toEqual([]);
});

test("a date after today in the client's time zone is refused; today is fine", async () => {
  // 22:30 on Oct 8 in Chicago: Oct 9 is still tomorrow there
  expect(await report({ seen_on: "2026-10-09" })).toMatchObject({ ok: false, fieldErrors: { seen_on: "Use the date you saw it, today or earlier" } });
  expect(await report({ seen_on: "2026-10-08" })).toMatchObject({ ok: true });
});

test("only the three business bureaus, a real date, and a note of at most 200 characters", async () => {
  expect(await report({ bureau: "transunion" as "dnb" })).toMatchObject({ fieldErrors: { bureau: "Choose D&B, Experian or Equifax" } });
  expect(await report({ seen_on: "" })).toMatchObject({ fieldErrors: { seen_on: "Use a date" } });
  expect(await report({ source_note: "x".repeat(201) })).toMatchObject({ fieldErrors: { source_note: "Use 200 characters or fewer" } });
  expect(fake.calls).toEqual([]);
});

test("an unknown or hidden tradeline is not found", async () => {
  fake.ok("tradelines.select", null);
  expect(await report()).toEqual({ ok: false, error: "Tradeline not found." });
});

test("a bureau already verified for this tradeline says so", async () => {
  fake.fail("tradeline_reports.insert", failure("23505"));
  expect(await report()).toEqual({ ok: false, error: "D&B is already verified for this tradeline." });
});

test("a sensitive number in the note gets the vault message", async () => {
  fake.fail("tradeline_reports.insert", failure("CR020"));
  expect(await report()).toEqual({ ok: false, error: "Sensitive number: store it in the vault" });
});

// ---------------------------------------------------------------- removing (FR35)

test("an owner or admin removes a tradeline or a verified report of the client", async () => {
  expect(await removeTradeline({ client_id: 7, id: 3 })).toEqual({ ok: true, data: { id: 3 } });
  expect(fake.one("rpc.client_powers").payload).toEqual({ p_client_id: 7 });
  expect(fake.one("tradelines.delete").filters).toEqual(expect.arrayContaining([["match", { client_id: 7, id: 3 }]]));
  expect(await removeTradelineReport({ client_id: 7, id: 40 })).toEqual({ ok: true, data: { id: 40 } });
  expect(fake.one("tradeline_reports.delete").filters).toEqual(expect.arrayContaining([["match", { client_id: 7, id: 40 }]]));
});

test("staff are told who can remove, and nothing is deleted", async () => {
  fake.ok("rpc.client_powers", [{ admin: false, money: true, vault: true }]);
  expect(await removeTradeline({ client_id: 7, id: 3 })).toEqual({ ok: false, error: "Only owners and admins can remove a tradeline." });
  expect(await removeTradelineReport({ client_id: 7, id: 40 })).toEqual({ ok: false, error: "Only owners and admins can remove a verified report." });
  fake.ok("rpc.client_powers", []); // no access at all
  expect(await removeTradelineReport({ client_id: 7, id: 40 })).toMatchObject({ ok: false });
  expect(fake.all("tradelines.delete")).toEqual([]);
  expect(fake.all("tradeline_reports.delete")).toEqual([]);
});

test("a row that is gone, or not this client's, is not found", async () => {
  fake.ok("tradelines.delete", []);
  fake.ok("tradeline_reports.delete", []);
  expect(await removeTradeline({ client_id: 7, id: 3 })).toEqual({ ok: false, error: "Not found." });
  expect(await removeTradelineReport({ client_id: 7, id: 40 })).toEqual({ ok: false, error: "Not found." });
});

test("a bad id is refused before any call", async () => {
  expect(await removeTradeline({ client_id: 7, id: 0 })).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  expect(fake.calls).toEqual([]);
});

// ---------------------------------------------------------------- the words and the gate

test("the file is expected 90 days after approval, as a vendor-reported estimate", () => {
  expect(expectedBy("2026-10-09")).toBe("2027-01-07");
  expect(EXPECTED_NOTE).toBe("(vendor-reported estimate)");
  expect(checkTaskTitle("Uline")).toBe("Check the business credit files for Uline");
});

test("Tier 2 opens at 2 verified tradelines", () => {
  expect(TIER2_STAGE).toBe("tier_2");
  expect(tier2Lock(0)).toBe("Tier 2 opens after 2 verified tradelines (0 so far)");
  expect(tier2Lock(1)).toBe("Tier 2 opens after 2 verified tradelines (1 so far)");
  expect(tier2Lock(2)).toBeNull();
  expect(tier2Lock(3)).toBeNull();
});

test("every word this feature shows passes the claims check: no score or credit promise, no tool name", () => {
  const words = [
    ...Object.values(TRADELINE_WORDS).map((word) => (typeof word === "function" ? word("Uline") : word)),
    ...Object.values(TRADELINE_TYPE_LABELS),
    ...Object.values(BUREAU_LABELS),
    EXPECTED_NOTE,
    checkTaskTitle("Uline"),
    tier2Lock(1)!,
  ];
  expect(words.flatMap((text) => claimProblems(text))).toEqual([]);
  expect(Object.keys(TRADELINE_TYPE_LABELS)).not.toContain("authorized_user");
});
