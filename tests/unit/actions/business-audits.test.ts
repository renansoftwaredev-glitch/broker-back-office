// Audit Task 3: the audit actions check their input first (nothing reaches the database on a bad one), call the definer functions with the
// member's own session, and every code comes back in words.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));
const kick = vi.hoisted(() => vi.fn());
vi.mock("@/lib/business-audit/server", () => ({ kickAuditWorker: kick }));
const google = vi.hoisted(() => ({ findPlaces: vi.fn(), liveGoogle: vi.fn() }));
vi.mock("@/lib/business-audit/google", () => google);

import { deleteBusinessAudit, dismissAuditFinding, findBusinessPlaces, setSiteOptOut, showGoogleData, startBusinessAudit } from "@/lib/actions/business-audits";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { failure, fake } from "./fake-supabase";

const start = { clientId: 7, url: " Lumen.example ", companyId: null, companyName: " Lumen Aesthetics ", opportunityId: 12, packKey: "med-spa", placeId: null };

beforeEach(() => {
  fake.reset();
  refresh.mockClear();
  kick.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

test("starts an audit with the session's client and a normalised address, then wakes the worker", async () => {
  fake.ok("rpc.business_audit_start", 41);
  expect(await startBusinessAudit(start)).toEqual({ ok: true, data: { auditId: 41 } });
  expect(fake.one("rpc.business_audit_start").payload).toEqual({
    p_client_id: 7, p_url: "https://lumen.example/", p_company_id: null, p_company_name: "Lumen Aesthetics", p_opportunity_id: 12, p_pack_key: "med-spa",
    p_place_id: null, p_city: null, p_not_on_google: false,
  });
  expect(kick).toHaveBeenCalledOnce();
  // "Other" runs the generic checks only
  await startBusinessAudit({ ...start, packKey: null });
  expect(fake.all("rpc.business_audit_start")[1]!.payload).toMatchObject({ p_pack_key: null });
});

// Audit Task 9: the city as typed, and the person's "Not on Google"; a listing and Not on Google together are refused before any call
test("the city and Not on Google go to the start; a listing and Not on Google together never do", async () => {
  fake.ok("rpc.business_audit_start", 42);
  await startBusinessAudit({ ...start, city: " Austin, TX ", notOnGoogle: true });
  expect(fake.one("rpc.business_audit_start").payload).toMatchObject({ p_place_id: null, p_city: "Austin, TX", p_not_on_google: true });
  fake.reset();
  expect(await startBusinessAudit({ ...start, placeId: "ChIJ_x", notOnGoogle: true })).toMatchObject({ ok: false, fieldErrors: { placeId: "Choose a Google listing or Not on Google, not both" } });
  expect(fake.calls).toEqual([]);
});

const ownAccount = (demo = false, over: Record<string, unknown> = {}) =>
  fake.ok("clients.select", { pack_key: "ai-agency", agencies: { is_demo: demo }, client_plans: { internal: true }, ...over });

test("Find on Google searches with the name and city, for the agency's own account only, and never for a demo agency", async () => {
  google.findPlaces.mockReset().mockResolvedValue([{ id: "ChIJ_1", name: "Lumen", address: "1 Main St" }]);
  expect(await findBusinessPlaces({ clientId: 7, name: " ", city: "Austin" })).toMatchObject({ ok: false, fieldErrors: { name: "Enter the business name" } });
  expect(fake.calls).toEqual([]);
  ownAccount();
  expect(await findBusinessPlaces({ clientId: 7, name: " Lumen ", city: " Austin, TX " })).toEqual({ ok: true, data: { demo: false, places: [{ id: "ChIJ_1", name: "Lumen", address: "1 Main St" }] } });
  expect(google.findPlaces).toHaveBeenCalledWith(expect.objectContaining({ clientId: 7 }), { name: "Lumen", city: "Austin, TX" });
  ownAccount(true);
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: true, data: { demo: true, places: [] } });
  ownAccount(false, { client_plans: { internal: false } });
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: false, error: CODE_MESSAGES.BA001 });
  expect(google.findPlaces).toHaveBeenCalledOnce();
});

test("Google lookups are 10 a minute per member, Find on Google and Show Google data each; Google's failure reads in words", async () => {
  ownAccount();
  google.findPlaces.mockReset().mockResolvedValue([]);
  google.liveGoogle.mockReset().mockResolvedValue({ state: "no_place" });
  fake.user = { id: "user-rate" };
  for (let i = 0; i < 10; i++) expect((await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).ok).toBe(true);
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: false, error: "That is 10 Google lookups this minute. Try again in a minute." });
  expect(google.findPlaces).toHaveBeenCalledTimes(10);
  for (let i = 0; i < 10; i++) expect(await showGoogleData({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: { state: "no_place" } });
  expect((await showGoogleData({ clientId: 7, auditId: 41 })).ok).toBe(false);
  expect(google.liveGoogle).toHaveBeenCalledTimes(10);
  fake.user = { id: "user-other" };
  google.findPlaces.mockRejectedValueOnce(new Error("PLACES_HTTP_503"));
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: false, error: "Google did not answer. Try again, or choose Not on Google if you searched yourself." });
  google.findPlaces.mockRejectedValueOnce(new Error("PLACES_NOT_SET_UP"));
  expect(await findBusinessPlaces({ clientId: 7, name: "Lumen", city: "Austin" })).toEqual({ ok: false, error: "Google's data is not set up yet." });
});

test("Show Google data never calls Google for a demo agency", async () => {
  google.liveGoogle.mockReset();
  ownAccount(true);
  fake.user = { id: "user-demo" };
  expect(await showGoogleData({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: { state: "demo" } });
  expect(google.liveGoogle).not.toHaveBeenCalled();
});

test.each(["", "ftp://lumen.example/", "https://lumen.example:8443/", "https://user:pw@lumen.example/", "https://localhost/", "not a site"])(
  "a bad address is refused before any call: %j",
  async (url) => {
    expect(await startBusinessAudit({ ...start, url })).toMatchObject({ ok: false, fieldErrors: { url: "Enter the website address, like https://example.com" } });
    expect(fake.calls).toEqual([]);
    expect(kick).not.toHaveBeenCalled();
  },
);

test("an industry without audit content, or no business name for a new company, is refused before any call", async () => {
  expect(await startBusinessAudit({ ...start, packKey: "funding" })).toMatchObject({ ok: false, fieldErrors: { packKey: "Choose an industry" } });
  expect(await startBusinessAudit({ ...start, companyName: " " })).toMatchObject({ ok: false, fieldErrors: { companyName: "Enter the business name" } });
  expect(fake.calls).toEqual([]);
});

test.each(["BA001", "BA002", "BA003", "BA004", "BA005", "BA007"])("%s maps to its message", async (code) => {
  fake.fail("rpc.business_audit_start", failure(code));
  const result = await startBusinessAudit(start);
  expect(result).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  expect(CODE_MESSAGES[code]).toMatch(/^[A-Z].+\.$/);
  expect(kick).not.toHaveBeenCalled();
});

test("a dismissal without a reason is refused before any call; with one, and undoing it, go to the database", async () => {
  expect(await dismissAuditFinding({ clientId: 7, findingId: 3, reason: " ab ", dismiss: true })).toMatchObject({
    ok: false, fieldErrors: { reason: "Say why, in 3 to 300 characters" },
  });
  expect(fake.calls).toEqual([]);
  fake.ok("rpc.business_audit_finding_dismiss", null);
  expect(await dismissAuditFinding({ clientId: 7, findingId: 3, reason: " It's in the footer ", dismiss: true })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.business_audit_finding_dismiss").payload).toEqual({ p_client_id: 7, p_finding_id: 3, p_reason: "It's in the footer", p_dismiss: true });
  await dismissAuditFinding({ clientId: 7, findingId: 3, reason: "", dismiss: false });
  expect(fake.all("rpc.business_audit_finding_dismiss")[1]!.payload).toEqual({ p_client_id: 7, p_finding_id: 3, p_reason: null, p_dismiss: false });
  expect(refresh).toHaveBeenCalledTimes(2);
});

test("delete and the opt-out list call their functions; staff get the owners-and-admins message", async () => {
  fake.ok("rpc.business_audit_delete", null);
  expect(await deleteBusinessAudit({ clientId: 7, auditId: 41 })).toEqual({ ok: true, data: true });
  expect(fake.one("rpc.business_audit_delete").payload).toEqual({ p_client_id: 7, p_audit_id: 41 });
  fake.fail("rpc.business_audit_optout_set", failure("CR007"));
  expect(await setSiteOptOut({ agencyId: 2, domain: " https://www.Quiet.example/contact ", on: true, reason: " Asked by phone " })).toEqual({
    ok: false, error: "Only owners and admins can do this.",
  });
  expect(fake.one("rpc.business_audit_optout_set").payload).toEqual({ p_agency_id: 2, p_domain: "quiet.example", p_on: true, p_reason: "Asked by phone" });
  expect(await setSiteOptOut({ agencyId: 2, domain: "nowhere", on: true, reason: "" })).toMatchObject({
    ok: false, fieldErrors: { domain: "Enter a site address, like example.com" },
  });
});
