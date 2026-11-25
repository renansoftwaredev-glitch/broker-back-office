// Phase 3 Task 44 (spec §12.2 to §12.4): what the verification screen's Save sends to grant_program_verify. Open's missing pieces are left to
// the database (GR039's words, nothing written); Upcoming without its sentence or its day seen is refused here in GR056's words, the approval's
// rule; Unverifiable keeps only what was tried; the day seen is an instant that is never in the future; a new close date drops a stated time.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => {} }));

import { addProgramLead, recordDisclosure, type VerifyProgramInput, verifyProgram } from "@/lib/actions/grant-programs";
import { failure, fake } from "./fake-supabase";

const OFFICIAL = "https://www.example.gov/main-street";
const NOW = new Date("2026-11-20T18:00:00Z"); // 12:00 in Chicago
const input = (over: Partial<VerifyProgramInput> = {}): VerifyProgramInput => ({
  client_id: 7, candidate_id: 3, status_set: "open", official_url: OFFICIAL, quote: "Applications are open now.", quote_url: "", seen_on: "2026-11-20",
  open_date: "", close_date: "2026-12-15", rolling: false, stored_close_date: null, for_profit_quote: "Small businesses may apply.", for_profit_url: "",
  award_floor: "", award_ceiling: "25,000", payment_basis: "reimbursement", window_type: "not_stated", deadline_kind: "not_stated", reapply_limit: "",
  approved_provider_required: "not_stated", provider_list_url: "", quotes_required: "", funds_limited: false, funds_quote: "", contact_note: "",
  eligible_expense_types: ["website"], expense_quote: "", excluded_expense_types: [], excluded_quote: "", coverage: "state", ...over,
});
const sent = () => (fake.one("rpc.grant_program_verify").payload as { p: Record<string, unknown> }).p;

beforeEach(() => {
  fake.reset();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  fake.allModulesOn(7);
  fake.ok("clients.select", { timezone: "America/Chicago" });
  fake.ok("rpc.grant_program_verify", 41);
});
afterEach(() => vi.useRealTimers());

test("Open: the official page with its sentence and the day seen (today: now), who may apply on the official page, the grant and its details", async () => {
  expect(await verifyProgram(input())).toEqual({ ok: true, data: { verification_id: 41 } });
  const p = sent();
  expect(p).toMatchObject({
    candidate_id: 3, status_set: "open", evidence: [{ url: OFFICIAL, quote: "Applications are open now.", seen_at: NOW.toISOString() }],
    for_profit_quote: "Small businesses may apply.", for_profit_url: OFFICIAL,
    grant: { official_url: OFFICIAL, close_date: "2026-12-15", rolling: false, award_ceiling_cents: 2_500_000, award_floor_cents: null },
    details: { coverage: "state", eligible_expense_types: ["website"], payment_basis: "reimbursement", funds_limited: false, funds_quote: null, reapply_limit: null },
  });
  // the close date is new (none was shown): a stated closing time belonged to no date, so the time is not stated
  expect(p.grant).toMatchObject({ close_at: null, close_tz: null, close_time_basis: "unknown" });
});

test("a program whose close date stays keeps its stated closing time; an earlier day seen is noon there", async () => {
  await verifyProgram(input({ candidate_id: undefined, opportunity_id: 9, stored_close_date: "2026-12-15", seen_on: "2026-11-18" }));
  const p = sent();
  expect(p).toMatchObject({ opportunity_id: 9, evidence: [{ seen_at: "2026-11-18T18:00:00.000Z" }] });
  expect(p).not.toHaveProperty("candidate_id");
  expect(p.grant).not.toHaveProperty("close_at");
});

test("Open with no sentence is the database's to refuse, in GR039's words", async () => {
  fake.fail("rpc.grant_program_verify", failure("GR039"));
  expect(await verifyProgram(input({ quote: "" }))).toEqual({
    ok: false, error: "A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.",
  });
  expect(sent().evidence).toEqual([{ url: OFFICIAL, seen_at: NOW.toISOString() }]);
});

test("Upcoming without its sentence, or with it on another site, is refused in GR056's words before anything is sent", async () => {
  const gr056 = { ok: false, error: "A program can be marked upcoming only with its official page, the sentence that gives its dates, and the date you saw it." };
  expect(await verifyProgram(input({ status_set: "upcoming", quote: "" }))).toEqual(gr056);
  expect(await verifyProgram(input({ status_set: "upcoming", quote_url: "https://grants-list.example.com/main-street" }))).toEqual(gr056);
  expect(fake.all("rpc.grant_program_verify")).toHaveLength(0);
  await verifyProgram(input({ status_set: "upcoming", quote_url: "https://example.gov/main-street/dates" })); // www. is the same site
  expect(sent().evidence).toEqual([{ url: "https://example.gov/main-street/dates", quote: "Applications are open now.", seen_at: NOW.toISOString() }]);
});

test("Unverifiable keeps only what was tried, and asks for it when nothing was", async () => {
  expect(await verifyProgram(input({ status_set: "unverifiable", official_url: "", contact_note: "" }))).toMatchObject({
    ok: false, fieldErrors: { contact_note: "Record what you tried: the page you opened, or who at the program office you asked." },
  });
  await verifyProgram(input({ status_set: "unverifiable", quote: "", contact_note: "Called the office on Nov 20: no answer." }));
  expect(sent()).toEqual({ candidate_id: 3, status_set: "unverifiable", evidence: [{ url: OFFICIAL, seen_at: NOW.toISOString() }], contact_note: "Called the office on Nov 20: no answer." });
});

// fix round 1 (M-2): the close date the screen showed decides whether a stated time is dropped, so it is a date or nothing
test("the close date the screen showed is a date or null, nothing else", async () => {
  expect(await verifyProgram(input({ stored_close_date: "2026-12-15'; drop" }))).toMatchObject({ ok: false, fieldErrors: { stored_close_date: "Open the program again." } });
  expect(await verifyProgram(input({ stored_close_date: "" }))).toMatchObject({ ok: false, fieldErrors: { stored_close_date: "Open the program again." } });
  expect(fake.all("rpc.grant_program_verify")).toHaveLength(0);
});

// fix round 1 (M-7): the lead is filed under the agency of the client it is added from (the writer checks the caller reaches that client)
test("a lead names the client it is added from", async () => {
  fake.ok("rpc.grant_program_candidate_add", 12);
  expect(await addProgramLead({ client_id: 7, title: "Main Street Grant", funder_name: "", lead_url: "https://news.example.org/a", lead_source: "news",
    official_url: "", jurisdiction: "TX", coverage: "", note: "" })).toEqual({ ok: true, data: { candidate_id: 12 } });
  expect((fake.one("rpc.grant_program_candidate_add").payload as { p: Record<string, unknown> }).p).toMatchObject({ client_id: 7, title: "Main Street Grant", jurisdiction: "TX", coverage: null });
});

// Phase 5 bridge B4 (fix round 1, S M-2): a client package made here is not evidence that the client was told
test("a disclosure's evidence that is a client package made here is refused on its field; any other 22023 keeps its words", async () => {
  fake.ok("grant_applications.select", { workspace_id: 6, opportunity_id: 11 });
  const record = () => recordDisclosure({ client_id: 7, application_id: 5, client_person_name: "Ines Rivera", told_how: "phone", told_on: "2026-11-19", evidence_document_id: 8 });
  fake.fail("rpc.grant_disclosure_record", { ...failure("22023", "raw"), hint: "package" } as ReturnType<typeof failure>);
  expect(await record()).toMatchObject({ ok: false, fieldErrors: { evidence_document_id: "A client package made here is not evidence that the client was told. Choose another document" } });
  fake.fail("rpc.grant_disclosure_record", failure("22023", "raw"));
  expect(await record()).toMatchObject({ ok: false, error: expect.stringMatching(/^This could not be recorded/) });
});

test("a day seen after today, Funds limited without its words and a close date before the open date are field errors", async () => {
  expect(await verifyProgram(input({ seen_on: "2026-11-21" }))).toMatchObject({ ok: false, fieldErrors: { seen_on: "Choose today or an earlier day" } });
  expect(await verifyProgram(input({ funds_limited: true }))).toMatchObject({ ok: false, fieldErrors: { funds_quote: "Paste the program's words that say its funds are limited" } });
  expect(await verifyProgram(input({ open_date: "2027-01-01" }))).toMatchObject({ ok: false, fieldErrors: { close_date: "The close date is before the open date" } });
  expect(fake.all("rpc.grant_program_verify")).toHaveLength(0);
});
