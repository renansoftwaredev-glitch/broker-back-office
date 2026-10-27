// Task R6a-1: the lead engine's actions check their input first (nothing reaches the database on a bad one), call the definer functions with
// the member's own session, and every refusal comes back in words, never the database's text.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));

import { ADMIN_ONLY, CODE_MESSAGES } from "@/lib/actions/common";
import { addBlock, decideLead, eraseLead, moveRun, saveRun, saveStateSetting } from "@/lib/actions/outreach";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  refresh.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const run = {
  clientId: 7, kind: "prospecting" as const, name: " Pilot ", trades: ["hvac", "plumbing"], areas: [{ key: "area-1", name: " Area One ", state: "GA" }],
  sources: ["overture" as const], weeklyTarget: 36,
};

test("saveRun sends the run as the database reads it and returns its id", async () => {
  fake.ok("rpc.outbound_run_save", 12);
  expect(await saveRun(run)).toEqual({ ok: true, data: { runId: 12 } });
  expect(fake.one("rpc.outbound_run_save").payload).toEqual({
    p_client_id: 7,
    p_run: {
      id: null, kind: "prospecting", name: "Pilot", trades: ["hvac", "plumbing"], coverage_plan: { areas: [{ key: "area-1", name: "Area One", state: "GA" }] },
      sources: ["overture"], weekly_target: 36, min_strength: 3, email_mode: "by_hand", daily_cap: null, workflow_id: null, calendar_id: null, reviewers: [],
      ends_on: null,
    },
  });
  expect(refresh).toHaveBeenCalledOnce();
});

test("a run without a name, with a bad area, trade, strength or reviewer is refused before any call", async () => {
  const bad = [
    [{ name: " " }, "name", "Name the run"],
    [{ areas: [{ key: "area-1", name: "Area One", state: "Georgia" }] }, "areas.0.state", "Choose the area's state"],
    [{ trades: ["HVAC repair"] }, "trades.0", "Choose a trade"],
    [{ minStrength: 6 }, "minStrength", "Choose a strength from 1 to 5"],
    [{ reviewers: ["someone"] }, "reviewers.0", "Not a team member"],
  ] as const;
  for (const [change, field, message] of bad) {
    expect(await saveRun({ ...run, ...change } as never), field).toMatchObject({ ok: false, fieldErrors: { [field]: message } });
  }
  expect(fake.calls).toEqual([]);
});

// Task R6a-4 (EN424, EN428 C16): an area's name can fill intro_local ("around {area}"), so a name with a word outreach never uses is refused at
// save, and the county's name is offered instead
test("an area named with a word outreach never uses is refused before any call, and the county name is offered", async () => {
  const profitPark = { ...run, areas: [{ key: "profit-park", name: "Profit Park", state: "GA" }] };
  expect(await saveRun(profitPark)).toMatchObject({
    ok: false, fieldErrors: { "areas.0.name": "This name has a word outreach never uses. Use the county's name instead, for example \"Hillsborough County\"." },
  });
  expect(fake.calls).toEqual([]);
});

test.each(["OB001", "OB005", "OB017", "CR038", "PL001"])("saveRun: %s maps to its message", async (code) => {
  fake.fail("rpc.outbound_run_save", failure(code));
  expect(await saveRun(run)).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  expect(refresh).not.toHaveBeenCalled();
});

test("moveRun sends the move; a state that does not exist is refused before any call", async () => {
  expect(await moveRun({ clientId: 7, runId: 12, to: "running" })).toEqual({ ok: true, data: null });
  expect(fake.one("rpc.outbound_run_move").payload).toEqual({ p_client_id: 7, p_run_id: 12, p_to: "running" });
  fake.reset();
  expect(await moveRun({ clientId: 7, runId: 12, to: "started" as never })).toMatchObject({ ok: false, fieldErrors: { to: "Choose where the run goes" } });
  expect(fake.calls).toEqual([]);
});

// EN429: the run-move refusals OB002-OB005 in plain words; staff pressing Start get CR007
test.each(["OB002", "OB003", "OB004", "OB005", "OB017", "CR007"])("moveRun: %s maps to its message", async (code) => {
  fake.fail("rpc.outbound_run_move", failure(code));
  expect(await moveRun({ clientId: 7, runId: 12, to: "running" })).toEqual({ ok: false, error: CODE_MESSAGES[code] });
});

test("decideLead keeps a lead with the licence a person checked, or skips one with its reason", async () => {
  expect(await decideLead({ clientId: 7, leadId: 3, decision: "keep", licenceBoard: " State board ", licenceNumber: "PL-1234" })).toEqual({ ok: true, data: null });
  expect(fake.one("rpc.outbound_lead_decide").payload).toEqual({
    p_client_id: 7, p_lead_id: 3, p_decision: "keep", p_reason: null, p_note: null, p_licence_board: "State board", p_licence_number: "PL-1234",
  });
  fake.reset();
  await decideLead({ clientId: 7, leadId: 3, decision: "skip", reason: "other", note: " Asked us by phone " });
  expect(fake.one("rpc.outbound_lead_decide").payload).toMatchObject({ p_decision: "skip", p_reason: "other", p_note: "Asked us by phone", p_licence_board: null });
});

test("a skip without a reason, Other without a note, or half a licence is refused before any call", async () => {
  expect(await decideLead({ clientId: 7, leadId: 3, decision: "skip" })).toMatchObject({ ok: false, fieldErrors: { reason: "Choose why" } });
  expect(await decideLead({ clientId: 7, leadId: 3, decision: "skip", reason: "other", note: " " })).toMatchObject({ ok: false, fieldErrors: { note: "Say why" } });
  expect(await decideLead({ clientId: 7, leadId: 3, decision: "keep", licenceBoard: "State board" })).toMatchObject({
    ok: false, fieldErrors: { licenceNumber: "Enter the board and the licence number" },
  });
  expect(await decideLead({ clientId: 7, leadId: 3, decision: "keep", licenceBoard: "State board", licenceNumber: "PL 1234" })).toMatchObject({
    ok: false, fieldErrors: { licenceNumber: "Use letters, digits and dashes" },
  });
  expect(fake.calls).toEqual([]);
});

test("a lead decided already says so", async () => {
  fake.fail("rpc.outbound_lead_decide", failure("55000"));
  expect(await decideLead({ clientId: 7, leadId: 3, decision: "keep" })).toEqual({ ok: false, error: "This lead was decided already. Reload to see where it is now." });
});

test("eraseLead erases; staff are told only owners and admins can", async () => {
  fake.ok("rpc.outbound_lead_erase", { contact_removed: false, company_removed: false, contact_kept: "not_asked", company_kept: null });
  expect(await eraseLead({ clientId: 7, leadId: 3 })).toEqual({ ok: true, data: { contactRemoved: false, companyRemoved: false, contactKept: "not_asked", companyKept: null } });
  expect(fake.one("rpc.outbound_lead_erase").payload).toEqual({ p_client_id: 7, p_lead_id: 3, p_remove_crm: false }); // Task R6a-7: the CRM records stay unless asked
  fake.fail("rpc.outbound_lead_erase", failure("CR007"));
  expect(await eraseLead({ clientId: 7, leadId: 3 })).toEqual({ ok: false, error: ADMIN_ONLY });
});

test("addBlock sends an address, a domain (or an address whose domain is free mail) and a number in E.164", async () => {
  await addBlock({ clientId: 7, kind: "email", value: " Joe@Example.COM. " });
  await addBlock({ clientId: 7, kind: "domain", value: "joe@gmail.com" });
  await addBlock({ clientId: 7, kind: "phone", value: "(212) 555-0100" });
  expect(fake.all("rpc.outbound_block_add").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_kind: "email", p_value: "Joe@Example.COM." },
    { p_client_id: 7, p_kind: "domain", p_value: "joe@gmail.com" },
    { p_client_id: 7, p_kind: "phone", p_value: "+12125550100" },
  ]);
});

test("a free-mail domain, an address without a domain or a bad number is refused before any call", async () => {
  for (const value of ["GMAIL.com.", "www.gmail.com"]) {
    expect(await addBlock({ clientId: 7, kind: "domain", value }), value).toMatchObject({
      ok: false, fieldErrors: { value: "Free email domains like gmail.com are never blocked whole. Block the address instead." },
    });
  }
  expect(await addBlock({ clientId: 7, kind: "email", value: "joe at example" })).toMatchObject({ ok: false, fieldErrors: { value: "Email not valid" } });
  expect(await addBlock({ clientId: 7, kind: "phone", value: "12" })).toMatchObject({ ok: false, fieldErrors: { value: "Phone not valid" } });
  expect(fake.calls).toEqual([]);
});

test("saveStateSetting turns a setting on with its document, or off", async () => {
  expect(await saveStateSetting({ clientId: 7, setting: "texas_prospecting", on: true, documentId: 40 })).toEqual({ ok: true, data: null });
  await saveStateSetting({ clientId: 7, setting: "florida_sales_calls", on: false });
  expect(fake.all("rpc.state_setting_save").map((c) => c.payload)).toEqual([
    { p_client_id: 7, p_setting: "texas_prospecting", p_on: true, p_document_id: 40 },
    { p_client_id: 7, p_setting: "florida_sales_calls", p_on: false, p_document_id: null },
  ]);
});

test("turning a state setting on without its document is refused before any call; admins and staff are told owners only", async () => {
  expect(await saveStateSetting({ clientId: 7, setting: "texas_prospecting", on: true })).toMatchObject({
    ok: false, fieldErrors: { documentId: "Attach the registration, licence or counsel's letter" },
  });
  expect(fake.calls).toEqual([]);
  fake.fail("rpc.state_setting_save", failure("CR007"));
  expect(await saveStateSetting({ clientId: 7, setting: "texas_prospecting", on: false })).toEqual({ ok: false, error: "Only an owner can change the state settings." });
});

// EN374, EN405, EN429: each lead engine code reads in plain words, with no AI, tool or vendor name; OB006-OB009 are reserved (EN428 C30)
test.each(["OB001", "OB002", "OB003", "OB004", "OB005", "OB017", "OB018", "OB020"])("%s has plain words", (code) => {
  expect(CODE_MESSAGES[code]).toMatch(/^[A-Z].+\.$/);
  expect(CODE_MESSAGES[code]).not.toMatch(/\b(AI|Claude|Anthropic|Overture|OpenStreetMap|Google|Apollo|Gmail)\b/);
});

// fix round 1, I1 (EN434): prospecting is Trifecta's own account's only, as open map data is
test("OB001 says prospecting is Trifecta's own account's only", () => {
  expect(CODE_MESSAGES.OB001).toBe("Prospecting runs only in Trifecta's own account.");
});

test("OB006 to OB009 are reserved, not used", () => {
  for (const code of ["OB006", "OB007", "OB008", "OB009"]) expect(Object.hasOwn(CODE_MESSAGES, code)).toBe(false);
});

// Task R6b-1 (EN424): the spec's words for a sending name with a listed word
test("OB020 asks for a sending name with none of the restricted words", () => {
  expect(CODE_MESSAGES.OB020).toBe("Prospecting email needs a sending name with none of the restricted words. Check Settings → Data sources.");
});

// Task R6b-2 (EN428 C5): outreach_draft_approve refuses an email that has not passed both checks (OB024); the generic approval refuses a
// prospecting email (OB025). Plain words, the screen's names for the checks, no AI or tool name.
test("OB024 and OB025 say why a prospecting email cannot be approved there", () => {
  expect(CODE_MESSAGES.OB024).toBe("This email can be approved once it passes the Rules check and the Fact check.");
  expect(CODE_MESSAGES.OB025).toBe("Approve prospecting emails on the Prospecting page, where both checks show.");
  for (const code of ["OB024", "OB025"]) expect(CODE_MESSAGES[code]).not.toMatch(/\b(AI|Claude|Anthropic|model)\b/);
});

// Task R6c-1 (EN428 C4): message_begin refuses an outreach email that is not the text of a passed check, has no mailbox or no footer (OB010)
// fix round 1 (EN454 M3): the spec's words ("Data", codes)
test("OB010 says the email has not passed the checks, in the spec's words", () => {
  expect(CODE_MESSAGES.OB010).toBe("This email has not passed the checks.");
  expect(CODE_MESSAGES.OB010).not.toMatch(/\b(AI|Claude|Anthropic|model)\b/);
});
