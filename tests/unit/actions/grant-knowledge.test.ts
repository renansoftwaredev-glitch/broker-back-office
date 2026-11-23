// Phase 3 Task 8 (spec §7.2, §15.6): the Knowledge page's actions. Each refusal is read by its code; a recorded licence check and Check again
// queue the item's fetch (fetch_official_document, dedupe fetch_doc:<id>) only after the member's own session wrote or read it.
import { beforeEach, expect, test, vi } from "vitest";
import { FakeSupabase } from "./fake-supabase";

// the service role: Gate 3A M-1 asks it whether official documents is approved before a fetch is queued
const admin = new FakeSupabase();
const service = admin.client();
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("@/lib/grants/jobs/queue", () => ({ enqueueGrantJob: vi.fn(async () => 41) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: vi.fn(() => service) }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { addKnowledgeItem, recheckKnowledgeItem, reviewKnowledgeItem } from "@/lib/actions/grant-knowledge";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { failure, fake } from "./fake-supabase";

const queue = vi.mocked(enqueueGrantJob);
const ADD = { client_id: 7, title: "Uniform guidance", source_url: "https://www.ecfr.gov/current/title-2", doc_type: "regulation", scope: "global" as const, evidence_label: "verified" as const };
const PUBLIC_DOMAIN = { client_id: 7, id: 5, licence_status: "public_domain_us_gov" as const, evidence_label: "verified" as const, licence_basis: "17 U.S.C. 105; federal notice from www.ecfr.gov" };

beforeEach(() => {
  fake.reset();
  admin.reset();
  admin.ok("rpc.grant_source_usable", true);
  queue.mockClear();
  queue.mockResolvedValue(41);
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("grant_knowledge_items.select", ITEM);
});

// the item as the member's own session reads it: the client's agency's (3), reviewed and public domain
const ITEM = { id: 5, owner_agency_id: 3, source_url: "https://www.ecfr.gov/current/title-2", doc_type: "regulation", licence_status: "public_domain_us_gov",
  licence_scope: null, reviewed_at: "2026-11-15T10:00:00Z", revoked_at: null, licence_expires_on: null };
const OPEN = { client_id: 7, id: 5, licence_status: "open_licence" as const, evidence_label: "verified" as const, licence_basis: "CC BY-NC 4.0",
  licence_reference: "https://creativecommons.org/licenses/by-nc/4.0/", attribution_text: "By the foundation, CC BY-NC 4.0" };

test("addKnowledgeItem: the client's agency, the address as the tables store it, and its re-check interval", async () => {
  fake.ok("rpc.grant_knowledge_item_add", 5);
  expect(await addKnowledgeItem({ ...ADD, assistance_listings: "10.080, 93.123" })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("rpc.grant_knowledge_item_add").payload).toEqual({
    p: {
      agency_id: 3, scope: "global", funder_id: null, doc_type: "regulation", title: "Uniform guidance", source_url: "https://www.ecfr.gov/current/title-2",
      publisher: null, version_label: null, assistance_listings: ["10.080", "93.123"], summary_note: null, evidence_label: "verified", mirror_url: null,
      freshness_days: 180,
    },
  });
  fake.reset();
  fake.allModulesOn(7);
  fake.ok("clients.select", { agency_id: 3 });
  await addKnowledgeItem({ ...ADD, shared: true });
  expect(fake.one("rpc.grant_knowledge_item_add").payload).toMatchObject({ p: { agency_id: null } }); // the platform owner's (GR030 for anyone else)
});

test("addKnowledgeItem: an address the tables refuse, a mirror read without its address and a funder left out are field errors, before any call", async () => {
  expect(await addKnowledgeItem({ ...ADD, source_url: "https://user@www.nsf.gov/x" })).toMatchObject({ ok: false, fieldErrors: { source_url: expect.stringContaining("plain https") } });
  expect(await addKnowledgeItem({ ...ADD, evidence_label: "verified_mirror", mirror_url: "" })).toMatchObject({ ok: false, fieldErrors: { mirror_url: "Enter the mirror's address" } });
  expect(await addKnowledgeItem({ ...ADD, scope: "funder" })).toMatchObject({ ok: false, fieldErrors: { funder_id: "Choose the funder" } });
  expect(await addKnowledgeItem({ ...ADD, doc_type: "playbook" })).toMatchObject({ ok: false, fieldErrors: { doc_type: expect.any(String) } });
  expect(fake.all("rpc.grant_knowledge_item_add")).toEqual([]);
});

test("addKnowledgeItem: the same address again, and the database's refusals, in words", async () => {
  fake.fail("rpc.grant_knowledge_item_add", failure("23505", "duplicate"));
  expect(await addKnowledgeItem(ADD)).toMatchObject({ ok: false, fieldErrors: { source_url: "This address is already in the list." } });
  fake.fail("rpc.grant_knowledge_item_add", failure("GR030", "raw"));
  expect(await addKnowledgeItem({ ...ADD, shared: true })).toEqual({ ok: false, error: CODE_MESSAGES.GR030 });
  fake.fail("rpc.grant_knowledge_item_add", failure("GR004", "raw"));
  expect(await addKnowledgeItem(ADD)).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
});

test("reviewKnowledgeItem: records the license check, then queues the document's fetch", async () => {
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.one("rpc.grant_knowledge_item_review").payload).toEqual({
    p_id: 5,
    p: {
      licence_status: "public_domain_us_gov", evidence_label: "verified", licence_basis: "17 U.S.C. 105; federal notice from www.ecfr.gov", licence_reference: null,
      licence_scope: [], licence_expires_on: null, third_party_flags: [], attribution_text: null,
    },
  });
  expect(queue).toHaveBeenCalledWith(service, { kind: "fetch_official_document", payload: { item_id: 5 }, clientId: 7, dedupeKey: "fetch_doc:5" });
  expect(admin.one("rpc.grant_source_usable").payload).toEqual({ p_key: "official_documents" });
});

// Gate 3A M-1: a fetch queued while the source is unapproved only fails and tells owners and admins of a failure they cannot act on. Fix
// round 1 (ruling T18a-a): the item is marked as the fetch job marks it (source_not_approved, so the page says it waits and the daily run
// fetches it once the source is approved), and the saved check is a success
test("reviewKnowledgeItem: while official documents is not approved, the check is saved, the item marked waiting for the source, and nothing queued", async () => {
  admin.ok("rpc.grant_source_usable", false);
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.all("rpc.grant_knowledge_item_review")).toHaveLength(1);
  expect(admin.one("rpc.grant_knowledge_item_checked").payload).toEqual({ p_item_id: 5, p_code: "source_not_approved" });
  expect(queue).not.toHaveBeenCalled();
});

test("reviewKnowledgeItem: a mark that cannot be written says the fetch could not be queued", async () => {
  admin.ok("rpc.grant_source_usable", false);
  admin.fail("rpc.grant_knowledge_item_checked", failure("57014"));
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: false, error: "The license check was saved, but the document's fetch could not be queued. Choose Check again." });
  expect(queue).not.toHaveBeenCalled();
});

test("reviewKnowledgeItem: an open license that allows nothing (an empty scope) is link only, so no fetch is queued (Gate 3A M-2)", async () => {
  expect(await reviewKnowledgeItem({ ...OPEN, licence_scope: [] })).toEqual({ ok: true, data: { id: 5 } });
  expect(queue).not.toHaveBeenCalled();
  expect(await reviewKnowledgeItem({ ...OPEN, licence_scope: ["store", "quote", "summarize", "model_processing"] })).toEqual({ ok: true, data: { id: 5 } });
  expect(queue).toHaveBeenCalledOnce();
});

test("reviewKnowledgeItem: each status's Needs are field errors, before any call", async () => {
  expect(await reviewKnowledgeItem({ ...PUBLIC_DOMAIN, licence_basis: "federal" })).toMatchObject({ ok: false, fieldErrors: { licence_basis: expect.stringContaining("17 U.S.C. 105") } });
  expect(await reviewKnowledgeItem({ client_id: 7, id: 5, licence_status: "licensed", evidence_label: "verified" })).toMatchObject({
    ok: false,
    fieldErrors: { licence_basis: "Name the agreement", licence_reference: expect.any(String), licence_scope: "Tick what it allows", licence_expires_on: "Enter the day it ends" },
  });
  expect(await reviewKnowledgeItem({ client_id: 7, id: 5, licence_status: "open_licence", evidence_label: "verified", licence_basis: "CC BY 4.0", licence_reference: "creativecommons.org" }))
    .toMatchObject({ ok: false, fieldErrors: { licence_reference: expect.stringContaining("https://"), attribution_text: expect.any(String) } });
  expect(fake.all("rpc.grant_knowledge_item_review")).toEqual([]);
  expect(queue).not.toHaveBeenCalled();
});

test("reviewKnowledgeItem: GR032 and GR045 in their words, and nothing is queued", async () => {
  fake.fail("rpc.grant_knowledge_item_review", failure("GR032", "raw"));
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: false, error: CODE_MESSAGES.GR032 });
  fake.fail("rpc.grant_knowledge_item_review", failure("GR045", "raw"));
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: false, error: CODE_MESSAGES.GR045 });
  fake.fail("rpc.grant_knowledge_item_review", failure("P0002", "raw"));
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: false, error: "This knowledge item was not found. Open Knowledge again." });
  expect(queue).not.toHaveBeenCalled();
});

test("reviewKnowledgeItem: a fetch that cannot be queued says so; a playbook has none to queue", async () => {
  queue.mockRejectedValueOnce(new Error("down"));
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: false, error: "The license check was saved, but the document's fetch could not be queued. Choose Check again." });
  queue.mockClear();
  fake.ok("grant_knowledge_items.select", { ...ITEM, source_url: null });
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: true, data: { id: 5 } });
  expect(queue).not.toHaveBeenCalled();
});

test("reviewKnowledgeItem: a check that leaves the item link only queues no fetch (ruling T8-a: link-only items are never fetched)", async () => {
  expect(await reviewKnowledgeItem({ ...PUBLIC_DOMAIN, licence_status: "link_only", licence_basis: "" })).toEqual({ ok: true, data: { id: 5 } });
  expect(fake.all("rpc.grant_knowledge_item_review")).toHaveLength(1);
  expect(queue).not.toHaveBeenCalled();
});

test("reviewKnowledgeItem: a sample application's check queues no fetch, whatever its license (Task 13b; ruling T9-e)", async () => {
  fake.ok("grant_knowledge_items.select", { ...ITEM, doc_type: "sample_application" });
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: true, data: { id: 5 } });
  expect(queue).not.toHaveBeenCalled();
});

test("reviewKnowledgeItem: an item of another agency is not this client's to check (M-7), and nothing is written", async () => {
  fake.ok("grant_knowledge_items.select", { ...ITEM, owner_agency_id: 9 });
  expect(await reviewKnowledgeItem(PUBLIC_DOMAIN)).toEqual({ ok: false, error: "This knowledge item was not found. Open Knowledge again." });
  expect(fake.all("rpc.grant_knowledge_item_review")).toEqual([]);
  expect(queue).not.toHaveBeenCalled();
});

test("recheckKnowledgeItem: owners and admins only, and never an excluded item", async () => {
  fake.ok("agency_members.select", { role: "staff" });
  expect(await recheckKnowledgeItem({ client_id: 7, id: 5 })).toEqual({ ok: false, error: "Only owners and admins can do this." });
  expect(queue).not.toHaveBeenCalled();
  fake.ok("agency_members.select", { role: "admin" });
  expect(await recheckKnowledgeItem({ client_id: 7, id: 5 })).toEqual({ ok: true, data: { id: 5 } });
  expect(queue).toHaveBeenCalledWith(service, { kind: "fetch_official_document", payload: { item_id: 5 }, clientId: 7, dedupeKey: "fetch_doc:5" });
  queue.mockClear();
  fake.ok("grant_knowledge_items.select", null);
  expect(await recheckKnowledgeItem({ client_id: 7, id: 5 })).toEqual({ ok: false, error: "This knowledge item was not found. Open Knowledge again." });
  fake.ok("grant_knowledge_items.select", { ...ITEM, owner_agency_id: 9 }); // another agency's (M-7)
  expect(await recheckKnowledgeItem({ client_id: 7, id: 5 })).toEqual({ ok: false, error: "This knowledge item was not found. Open Knowledge again." });
  expect(queue).not.toHaveBeenCalled();
});

test("recheckKnowledgeItem: only a reviewed document whose license is in force and not link only is fetched again (T8-a, M-6)", async () => {
  fake.ok("agency_members.select", { role: "owner" });
  const refused = "Only a document whose license check is recorded and in force, and that is not link only, is fetched again.";
  for (const item of [{ ...ITEM, licence_status: "link_only" }, { ...ITEM, licence_status: "excluded", reviewed_at: null }, { ...ITEM, reviewed_at: null },
    { ...ITEM, revoked_at: "2026-11-15T10:00:00Z" }, { ...ITEM, licence_status: "licensed", licence_expires_on: "2020-01-01" }, { ...ITEM, source_url: null },
    { ...ITEM, doc_type: "sample_application" }, // Task 13b: a sample application, whatever its licence (T9-e)
    { ...ITEM, licence_status: "open_licence", licence_scope: [] }]) { // Gate 3A M-2: an open licence that allows nothing is link only
    fake.ok("grant_knowledge_items.select", item);
    expect(await recheckKnowledgeItem({ client_id: 7, id: 5 }), JSON.stringify(item)).toEqual({ ok: false, error: refused });
  }
  expect(queue).not.toHaveBeenCalled();
  fake.ok("grant_knowledge_items.select", { ...ITEM, owner_agency_id: null }); // a shared document is every agency's to check again
  expect(await recheckKnowledgeItem({ client_id: 7, id: 5 })).toEqual({ ok: true, data: { id: 5 } });
});

test("recheckKnowledgeItem: while official documents is not approved, nothing is queued, in GR029's words (Gate 3A M-1)", async () => {
  fake.ok("agency_members.select", { role: "admin" });
  admin.ok("rpc.grant_source_usable", false);
  expect(await recheckKnowledgeItem({ client_id: 7, id: 5 })).toEqual({ ok: false, error: CODE_MESSAGES.GR029 });
  expect(admin.one("rpc.grant_source_usable").payload).toEqual({ p_key: "official_documents" });
  expect(admin.one("rpc.grant_knowledge_item_checked").payload).toEqual({ p_item_id: 5, p_code: "source_not_approved" }); // fix round 1: it waits
  expect(queue).not.toHaveBeenCalled();
});
