import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
// EN154: a proposal link's token is issued with the service role; the same fake records it
vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("./fake-supabase");
  return { createAdminSupabase: () => fake.client() };
});
// The real check runs on every send; one test makes it report a problem.
vi.mock("@/lib/proposals/build", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/proposals/build")>();
  return { ...actual, factsCheck: vi.fn(actual.factsCheck) };
});

import { newProposalLink, saveProposalDraft, sendProposal, turnOffProposalLink } from "@/lib/actions/proposals";
import { loadAllPacks } from "@/lib/packs/load";
import { roiSchema } from "@/lib/packs/schema";
import { buildProposal, factsCheck } from "@/lib/proposals/build";
import { CATALOG } from "@/lib/proposals/catalog";
import { loadOffer, loadOfferState, loadRoiPacks } from "@/lib/proposals/load";
import { MODULES } from "@/lib/proposals/modules";
import { tokenHash } from "@/lib/proposals/token";
import { draft, offer as storedOffer } from "../../fixtures/proposal";
import { fake, type Call } from "./fake-supabase";

// The HVAC pack as the packs table stores it; the offer and the full draft are the shared fixtures (tests/fixtures/proposal.ts).
const hvacDefinition = JSON.parse(JSON.stringify(loadAllPacks().find((p) => p.key === "hvac")));
const proposal = { id: 12, client_id: 7, opportunity_id: 21, draft, link_token_hash: null, link_revoked_at: null, clients: { agency_id: 1, timezone: "America/Chicago", agencies: { name: "Trifecta" } } };
const send = (valid_until = "2026-11-08") => sendProposal({ proposal_id: 12, valid_until });
const payload = (call: Call) => call.payload as Record<string, unknown>;
const NOT_SENT = "Send the proposal before making a link.";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-09T15:00:00Z")); // 10:00 on Oct 9 in Chicago
  fake.reset();
  fake.ok("proposals.select", proposal);
  fake.ok("packs.select", [{ key: "hvac", name: "HVAC", version: 1, definition: hvacDefinition }]);
  fake.ok("agency_offer.select", storedOffer);
  fake.ok("rpc.proposal_send", { version: 1, new_link: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- sendProposal

test("sends: the server builds the snapshot, and the first send makes the link", async () => {
  const r = await send();
  expect(r.ok && [r.data.version, r.data.earlier_link]).toEqual([1, null]);
  const link = r.ok ? r.data.link! : "";
  expect(link).toMatch(/^\/p\/[A-Za-z0-9_-]{43}$/);
  const call = fake.one("rpc.proposal_send");
  expect(call.payload).toMatchObject({ p_proposal_id: 12, p_valid_until: "2026-11-08", p_content: { v: 1, number: 12, mode: "proposal" } });
  expect(call.payload).not.toHaveProperty("p_new_token_hash"); // EN154: the owner's session never names a token
  expect(fake.one("rpc.proposal_issue_token").payload).toEqual({ p_client_id: 7, p_proposal_id: 12, p_token_hash: tokenHash(link.slice(3)) });
  // The whole snapshot is the server's build from the stored draft, the newest pack, the agency's offer and the client's today.
  const pack = { key: "hvac", name: "HVAC", version: 1, roi: roiSchema.parse(hvacDefinition.roi) };
  const built = buildProposal({ number: 12, draft, pack, offer: storedOffer, agencyName: "Trifecta", catalog: CATALOG, modules: MODULES, today: "2026-10-09" });
  expect(payload(call).p_content).toEqual(built.content);
  expect(fake.one("proposals.select").filters).toContainEqual(["eq", "id", 12]);
  expect(fake.one("agency_offer.select").filters).toContainEqual(["eq", "agency_id", 1]);
});

test("a later send keeps the link and says whether it was on or turned off", async () => {
  fake.ok("proposals.select", { ...proposal, link_token_hash: "\\xabab" });
  fake.ok("rpc.proposal_send", { version: 2, new_link: false });
  expect(await send()).toEqual({ ok: true, data: { version: 2, link: null, earlier_link: "on" } });
  expect(payload(fake.one("rpc.proposal_send"))).not.toHaveProperty("p_new_token_hash");
  expect(fake.all("rpc.proposal_issue_token")).toEqual([]);
  // A turned-off link stays off after a send (proposal_send leaves link_revoked_at alone).
  fake.calls = [];
  fake.ok("proposals.select", { ...proposal, link_token_hash: "\\xabab", link_revoked_at: "2026-10-09T14:00:00Z" });
  fake.ok("rpc.proposal_send", { version: 3, new_link: false });
  expect(await send()).toEqual({ ok: true, data: { version: 3, link: null, earlier_link: "off" } });
});

test("an overlapping first send returns no link", async () => {
  fake.ok("rpc.proposal_send", { version: 1, new_link: false });
  expect(await send()).toEqual({ ok: true, data: { version: 1, link: null, earlier_link: null } });
  expect(fake.all("rpc.proposal_issue_token")).toEqual([]);
});

test("EN154: when the server cannot issue the first link's token, the link is turned off and the owner is told to use New link", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.proposal_issue_token", { code: "XX000", message: "boom" });
  expect(await send()).toEqual({ ok: false, error: "Version 1 is sent, but its link could not be made, so the link is off. Use New link to make one." });
  const off = fake.one("proposals.update");
  expect(off.payload).toEqual({ link_revoked_at: "2026-10-09T15:00:00.000Z" });
  expect(off.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 12], ["is", "link_revoked_at", null]]));
});

test("refuses before any write when prices are missing", async () => {
  fake.ok("agency_offer.select", null);
  expect(await send()).toEqual({ ok: false, error: "Set your plan prices first" });
  expect(fake.all("rpc.proposal_send")).toHaveLength(0);
});

test("an invalid stored offer counts as no prices", async () => {
  fake.ok("agency_offer.select", { ...storedOffer, annual_discount_bp: 9999 });
  expect(await send()).toEqual({ ok: false, error: "Set your plan prices first" });
  expect(fake.all("rpc.proposal_send")).toHaveLength(0);
});

test("the send runs factsCheck and refuses an unlabelled number", async () => {
  vi.mocked(factsCheck).mockReturnValueOnce(["money.total: a number has no label"]);
  expect(await send()).toEqual({ ok: false, error: "Not sent: money.total: a number has no label" });
  expect(fake.all("rpc.proposal_send")).toHaveLength(0);
});

test("valid-until must be from today to 90 days ahead in the client's time zone", async () => {
  const message = "Choose a day from today to 90 days ahead";
  for (const day of ["2026-10-08", "2027-01-08"]) expect(await send(day)).toMatchObject({ ok: false, fieldErrors: { valid_until: message } });
  expect(fake.all("rpc.proposal_send")).toHaveLength(0);
  for (const day of ["2026-10-09", "2027-01-07"]) expect(await send(day)).toMatchObject({ ok: true });
  // 22:00 on Oct 9 in Chicago is already Oct 10 in UTC: today is the client's day.
  vi.setSystemTime(new Date("2026-10-10T03:00:00Z"));
  expect(await send("2026-10-09")).toMatchObject({ ok: true });
});

test("valid-until must be a real day, checked before any database call", async () => {
  for (const day of ["2026-02-30", "tomorrow", "2026-11-8", ""]) {
    expect(await send(day)).toMatchObject({ ok: false, fieldErrors: { valid_until: "Choose a day" } });
  }
  expect(await sendProposal({ proposal_id: 0, valid_until: "2026-11-08" })).toMatchObject({ ok: false, fieldErrors: { proposal_id: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

test("staff never find the proposal", async () => {
  fake.ok("proposals.select", null);
  expect(await send()).toEqual({ ok: false, error: "Proposal not found." });
  expect(fake.all("rpc.proposal_send")).toHaveLength(0);
});

test("a stored draft that no longer passes is never sent", async () => {
  fake.ok("proposals.select", { ...proposal, draft: { ...draft, locations: 0 } });
  expect(await send()).toEqual({ ok: false, error: "Open the editor and save the proposal again." });
  expect(fake.all("rpc.proposal_send")).toHaveLength(0);
});

test("the database's own refusals become plain messages", async () => {
  fake.fail("rpc.proposal_send", { code: "PR001", message: "proposal not found" });
  expect(await send()).toEqual({ ok: false, error: "Proposal not found." });
  fake.fail("rpc.proposal_send", { code: "PR002", message: "the valid-until day is missing or in the past" });
  expect(await send()).toEqual({ ok: false, error: "Check the highlighted fields.", fieldErrors: { valid_until: "Choose today or a later day" } });
});

test("a database error is a plain message and never logs the token", async () => {
  fake.fail("rpc.proposal_send", { code: "XX000", message: "boom" });
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await send()).toEqual({ ok: false, error: "Could not send the proposal. Please try again." });
  expect(spy).toHaveBeenCalledWith("could not send the proposal", { code: "XX000" }); // SEC-1: the code only, never the text
});

// Audit Task 14: a draft that uses a reviewed audit. The send reads it again through the member's own session (the deal's company, then
// the audit of that company or of the deal), and the snapshot leads with What we found; the browser sends only the gap numbers.
test("a send of a draft that uses an audit reads the audit through row-level security and the snapshot has What we found", async () => {
  const report = {
    v: 1, checked_on: "2026-10-08", save: [],
    lacks: [{ n: 1, key: "no_online_booking", sentence: "We did not find a way to book online on the 9 pages we read.", source: 1 }],
    sources: [{ name: "The pages of your site we read", url: "https://hartley.example/", date: "Oct 8, 2026", kind: "what we observed" }],
  };
  fake.ok("proposals.select", { ...proposal, draft: { ...draft, audit: { id: 9, found: [1] } } });
  fake.ok("opportunities.select", { company_id: 31 });
  fake.ok("business_audits.select", { id: 9, report, reviewed_at: "2026-10-08T20:00:00Z", business_audit_findings: [] });
  const r = await send();
  expect(r.ok).toBe(true);
  expect(fake.one("business_audits.select").filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "status", "done"], ["or", "company_id.eq.31,opportunity_id.eq.21"], ["eq", "id", 9]]));
  const content = payload(fake.one("rpc.proposal_send")).p_content as { found?: unknown; sources: { kind: string }[] };
  expect(content.found).toEqual({ checked_on: "2026-10-08", items: [{ sentence: report.lacks[0]!.sentence, source: 1 }] });
  expect(content.sources[0]).toEqual(report.sources[0]);
  // the audit is read before the service role issues the link
  const order = fake.calls.map((c) => c.key);
  expect(order.indexOf("business_audits.select")).toBeLessThan(order.indexOf("rpc.proposal_issue_token"));
});

test("a draft without an audit reads none; one whose audit no longer reads sends without What we found", async () => {
  await send();
  expect(fake.all("business_audits.select")).toEqual([]);
  fake.calls = [];
  fake.ok("proposals.select", { ...proposal, draft: { ...draft, audit: { id: 9, found: [1] } } });
  fake.ok("opportunities.select", { company_id: 31 });
  fake.ok("business_audits.select", null);
  expect((await send()).ok).toBe(true);
  expect(payload(fake.one("rpc.proposal_send")).p_content).not.toHaveProperty("found");
});

// ---------------------------------------------------------------- saveProposalDraft

test("saveProposalDraft takes created_by from the session and validates the draft", async () => {
  fake.user = { id: "session-user" };
  fake.ok("proposals.update", []);
  fake.ok("proposals.insert", [{ id: 12 }]);
  const input = { client_id: 7, opportunity_id: 21, draft, created_by: "someone-else" };
  expect(await saveProposalDraft(input)).toEqual({ ok: true, data: { id: 12 } });
  const update = fake.one("proposals.update");
  expect([update.payload, update.filters]).toEqual([{ draft }, [["match", { client_id: 7, opportunity_id: 21 }]]]);
  expect(fake.one("proposals.insert").payload).toEqual({ client_id: 7, opportunity_id: 21, draft, created_by: "session-user" });

  // An existing proposal is updated in place.
  fake.calls = [];
  fake.ok("proposals.update", [{ id: 12 }]);
  expect(await saveProposalDraft({ client_id: 7, opportunity_id: 21, draft })).toEqual({ ok: true, data: { id: 12 } });
  expect(fake.all("proposals.insert")).toHaveLength(0);

  // No proposal, and the deal is not this client's: the composite foreign key refuses the insert.
  fake.ok("proposals.update", []);
  fake.fail("proposals.insert", { code: "23503", message: "fk" });
  expect(await saveProposalDraft({ client_id: 7, opportunity_id: 99, draft })).toEqual({ ok: false, error: "Deal not found." });

  fake.calls = [];
  const bad = await saveProposalDraft({ client_id: 7, opportunity_id: 21, draft: { ...draft, locations: 0, note: "x".repeat(601) } });
  expect(bad).toMatchObject({ ok: false, fieldErrors: { "draft.locations": "Use a whole number from 1 to 100", "draft.note": expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

// ---------------------------------------------------------------- the link actions

test("newProposalLink: the owner's write kills the old token and turns the link on, the server issues the new one; before a send it refuses", async () => {
  fake.ok("proposals.select", { client_id: 7, link_token_hash: "\\xabab", link_expires_at: "2026-11-09T06:00:00Z" });
  fake.ok("proposals.update", [{ id: 12 }]);
  const r = await newProposalLink({ id: 12 });
  const link = r.ok ? r.data.link : "";
  expect(link).toMatch(/^\/p\/[A-Za-z0-9_-]{43}$/);
  const update = fake.one("proposals.update");
  // EN154: the database stores a hash nobody holds for this write (the old token stops working); the server then issues the new one
  expect(update.payload).toEqual({ link_token_hash: null, link_revoked_at: null });
  expect(update.filters).toEqual([["eq", "id", 12], ["not", "link_token_hash", "is", null]]);
  expect(fake.one("rpc.proposal_issue_token").payload).toEqual({ p_client_id: 7, p_proposal_id: 12, p_token_hash: tokenHash(link.slice(3)) });

  fake.calls = [];
  fake.ok("proposals.select", { link_token_hash: null, link_expires_at: null });
  expect(await newProposalLink({ id: 12 })).toEqual({ ok: false, error: NOT_SENT });
  expect(fake.all("proposals.update")).toHaveLength(0);

  // The hash was cleared between the read and the write.
  fake.ok("proposals.select", { link_token_hash: "\\xabab", link_expires_at: "2026-11-09T06:00:00Z" });
  fake.ok("proposals.update", []);
  expect(await newProposalLink({ id: 12 })).toEqual({ ok: false, error: NOT_SENT });

  fake.ok("proposals.select", null);
  expect(await newProposalLink({ id: 12 })).toEqual({ ok: false, error: "Proposal not found." });
});

test("EN154: when the server cannot issue the new link's token, the link is turned off and the owner is told", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.ok("proposals.select", { client_id: 7, link_token_hash: "\\xabab", link_expires_at: "2026-11-09T06:00:00Z" });
  fake.ok("proposals.update", [{ id: 12 }]);
  fake.fail("rpc.proposal_issue_token", { code: "XX000", message: "boom" });
  expect(await newProposalLink({ id: 12 })).toEqual({ ok: false, error: "The new link could not be made, so the link is off. Try New link again." });
  const [, off] = fake.all("proposals.update");
  expect(off!.payload).toEqual({ link_revoked_at: "2026-10-09T15:00:00.000Z" });
  expect(off!.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 12], ["is", "link_revoked_at", null]]));
});

test("newProposalLink refuses an expired link", async () => {
  for (const expires of ["2026-10-01T05:00:00Z", "2026-10-09T15:00:00Z"]) {
    fake.ok("proposals.select", { link_token_hash: "\\xabab", link_expires_at: expires });
    expect(await newProposalLink({ id: 12 })).toEqual({ ok: false, error: "The link has expired; send a new version." });
  }
  expect(fake.all("proposals.update")).toHaveLength(0);
});

test.each([{ id: -1 }, { id: 1.5 }, {}])("the link actions validate the id: %j", async (input) => {
  expect(await newProposalLink(input as { id: number })).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  expect(await turnOffProposalLink(input as { id: number })).toMatchObject({ ok: false, fieldErrors: { id: expect.any(String) } });
  expect(fake.calls).toHaveLength(0);
});

test("turnOffProposalLink sets revoked once", async () => {
  fake.ok("proposals.update", [{ id: 12 }]);
  expect(await turnOffProposalLink({ id: 12 })).toEqual({ ok: true, data: { id: 12 } });
  const update = fake.one("proposals.update");
  expect(update.payload).toEqual({ link_revoked_at: "2026-10-09T15:00:00.000Z" });
  expect(update.filters).toEqual([["eq", "id", 12], ["not", "link_token_hash", "is", null], ["is", "link_revoked_at", null]]);

  fake.ok("proposals.update", []);
  expect(await turnOffProposalLink({ id: 12 })).toEqual({ ok: false, error: "The link is already off." });
});

// ---------------------------------------------------------------- loaders

test("loadRoiPacks keeps the newest version of each pack with a valid ROI block, never ai-agency or an internal pack (FR33)", async () => {
  fake.ok("packs.select", [
    { key: "hvac", name: "HVAC old", version: 1, definition: hvacDefinition },
    { key: "hvac", name: "HVAC", version: 2, definition: hvacDefinition },
    { key: "plumbing", name: "Plumbing", version: 3, definition: { ...hvacDefinition, roi: { estimates: "broken" } } },
    { key: "plumbing", name: "Plumbing old", version: 2, definition: hvacDefinition },
    { key: "ai-agency", name: "AI agency", version: 1, definition: hvacDefinition },
    { key: "visit", name: "Visit", version: 1, definition: null },
    { key: "funding", name: "Funding brokerage", version: 1, definition: { ...hvacDefinition, internal: true } },
    { key: "roofing", name: "Roofing", version: 1, definition: { ...hvacDefinition, internal: false } },
  ]);
  const packs = await loadRoiPacks(fake.client() as never);
  expect(packs.map((p) => [p.key, p.name, p.version])).toEqual([["hvac", "HVAC", 2], ["roofing", "Roofing", 1]]);
  expect(packs[0]!.roi).toEqual(roiSchema.parse(hvacDefinition.roi));

  fake.fail("packs.select", { code: "XX000", message: "boom" });
  vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(loadRoiPacks(fake.client() as never)).rejects.toMatchObject({ result: { ok: false, error: "Could not load the industry packs. Please try again." } });
});

test("loadOffer is null without a valid row", async () => {
  expect(await loadOffer(fake.client() as never, 1)).toEqual(storedOffer);
  fake.ok("agency_offer.select", null);
  expect(await loadOffer(fake.client() as never, 1)).toBeNull();
  fake.ok("agency_offer.select", { ...storedOffer, faq: "nope" });
  expect(await loadOffer(fake.client() as never, 1)).toBeNull();
});

test("loadOfferState tells no row yet from a stored row that does not pass", async () => {
  expect(await loadOfferState(fake.client() as never, 1)).toEqual({ offer: storedOffer, unreadable: false });
  fake.ok("agency_offer.select", null);
  expect(await loadOfferState(fake.client() as never, 1)).toEqual({ offer: null, unreadable: false });
  fake.ok("agency_offer.select", { ...storedOffer, faq: "nope" });
  expect(await loadOfferState(fake.client() as never, 1)).toEqual({ offer: null, unreadable: true });
});
