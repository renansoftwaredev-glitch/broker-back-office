// Phase 3 Task 16 fix round 1 (review M1, M4, M7): the Funder research actions. Start research reads the client and the grant with the member's
// own session, then queues only what is due with the service role: a source the platform owner has not approved queues nothing (both not
// approved: GR029's words), a listing read within AWARD_REFRESH_DAYS or already syncing is skipped, and a failure after a job was queued reports
// what was queued. A licence refusal of a rule's quote reads in our own words on the quote field.
import { beforeEach, expect, test, vi } from "vitest";
import { FakeSupabase } from "./fake-supabase";

const admin = new FakeSupabase();
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("@/lib/grants/jobs/queue", () => ({ enqueueGrantJob: vi.fn(async () => 41) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: vi.fn(() => admin.client()) }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { recordAiRule, startFunderResearch } from "@/lib/actions/grant-research";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { failure, fake } from "./fake-supabase";

const queue = vi.mocked(enqueueGrantJob);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const queued = () => queue.mock.calls.map(([, job]) => [job.kind, job.payload, job.clientId, job.dedupeKey]);

beforeEach(() => {
  fake.reset();
  admin.reset();
  queue.mockReset();
  queue.mockResolvedValue(41);
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("grant_opportunities.select", { id: 11, assistance_listings: ["47.084", "10.080", "93.RD"] });
  fake.ok("grant_award_listings.select", []);
  admin.ok("rpc.grant_source_usable", true);
  admin.ok("grant_jobs.select", []);
  admin.ok("rpc.ai_step_facts", { used_microcents: 0, cap_cents: 2000 });
});

test("startFunderResearch: the documents and each listing's award sync, for the asking client", async () => {
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toEqual({ ok: true, data: { documents: true, listings: 2, awardsBlocked: false, incomplete: false, limitReached: false } });
  expect(queued()).toEqual([
    ["fetch_official_document", { opportunity_id: 11, requested_by: "user-1" }, 7, "fetch_docs:11"],
    ["sync_awards", { listing: "47.084", phase: "list", n: 0 }, 7, "sync_awards:47.084:list:0"],
    ["sync_awards", { listing: "10.080", phase: "list", n: 0 }, 7, "sync_awards:10.080:list:0"],
  ]);
});

test("startFunderResearch: a listing read within 30 days is current, and one already syncing is left to its pass", async () => {
  fake.ok("grant_award_listings.select", [{ listing: "47.084", detail_done_at: daysAgo(29) }, { listing: "10.080", detail_done_at: daysAgo(31) }]);
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toMatchObject({ ok: true, data: { listings: 1 } });
  expect(queued().map(([kind, payload]) => [kind, (payload as { listing?: string }).listing])).toEqual([["fetch_official_document", undefined], ["sync_awards", "10.080"]]);

  queue.mockClear();
  admin.ok("grant_jobs.select", [{ payload: { listing: "10.080", phase: "detail", n: 2 } }]);
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toMatchObject({ ok: true, data: { listings: 0 } });
  expect(queued().map(([kind]) => kind)).toEqual(["fetch_official_document"]);
});

test("startFunderResearch: neither source approved is GR029's words, and nothing is queued", async () => {
  admin.ok("rpc.grant_source_usable", false);
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toEqual({ ok: false, error: CODE_MESSAGES.GR029 });
  expect(queue).not.toHaveBeenCalled();
});

test("startFunderResearch: USAspending not approved queues the documents only and says the award records are blocked", async () => {
  admin.okOnce("rpc.grant_source_usable", true); // official_documents, asked first
  admin.okOnce("rpc.grant_source_usable", false); // usaspending
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toEqual({ ok: true, data: { documents: true, listings: 0, awardsBlocked: true, incomplete: false, limitReached: false } });
  expect(queued().map(([kind]) => kind)).toEqual(["fetch_official_document"]);
});

test("startFunderResearch: a client with no AI limit (cap_cents null, EN970) is not told it is reached; one at its limit is", async () => {
  admin.ok("rpc.ai_step_facts", { used_microcents: 5_000_000, cap_cents: null });
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toMatchObject({ ok: true, data: { limitReached: false } });
  admin.ok("rpc.ai_step_facts", { used_microcents: 2_000_000_000, cap_cents: 2000 });
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toMatchObject({ ok: true, data: { limitReached: true } });
});

test("startFunderResearch: a failure after a job was queued reports what was queued; a failure before any is could not be started", async () => {
  queue.mockResolvedValueOnce(41).mockRejectedValueOnce(new Error("Could not queue a grant job (database error 57014)"));
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toEqual({ ok: true, data: { documents: true, listings: 0, awardsBlocked: false, incomplete: true, limitReached: false } });

  queue.mockReset();
  queue.mockRejectedValue(new Error("Could not queue a grant job (database error 57014)"));
  expect(await startFunderResearch({ clientId: 7, opportunityId: 11 })).toEqual({ ok: false, error: "Research could not be started. Try again in a minute." });
});

test("recordAiRule: a license refusal (GR032) is our own sentence on the quote field, never 'no recorded license'", async () => {
  fake.ok("grant_knowledge_items.select", { id: 5, licence_status: "public_domain_us_gov", current_version_id: 9 });
  fake.ok("grant_knowledge_sections.select", [{ id: 21, text: "Applicants must disclose generative assistance tools in the narrative." }]);
  fake.fail("rpc.grant_ai_rule_record", failure("GR032"));
  const result = await recordAiRule({ client_id: 7, opportunity_id: 11, rule: "disclosure_required", item_id: 5, quote: "Applicants must disclose generative assistance tools in the narrative." });
  expect(result).toEqual({ ok: false, error: expect.any(String), fieldErrors: { quote: "This document's license does not let us quote these words. Quote fewer words, or choose another document." } });
  expect(JSON.stringify(result)).not.toContain(CODE_MESSAGES.GR032!);
  expect(fake.one("rpc.grant_ai_rule_record").payload).toMatchObject({ p: { opportunity_id: 11, agency_id: 3, section_id: 21 } });
});

// Gate 3A I-1 (spec §7.2: a link-only document's quote shown is "None from the source"): its rule cites the item and keeps no words of it
test("recordAiRule: a link-only document takes no quote, and its rule is recorded citing the item alone", async () => {
  fake.ok("grant_knowledge_items.select", { id: 5, licence_status: "link_only", current_version_id: null });
  fake.ok("rpc.grant_ai_rule_record", 31);
  expect(await recordAiRule({ client_id: 7, opportunity_id: 11, rule: "no_substantial_ai", item_id: 5, quote: "" })).toEqual({ ok: true, data: { id: 31 } });
  expect(fake.one("rpc.grant_ai_rule_record").payload).toEqual({
    p: { opportunity_id: 11, agency_id: 3, rule: "no_substantial_ai", item_id: 5, quote: null, disclosure_text: null },
  });
  expect(fake.all("grant_knowledge_sections.select")).toEqual([]);
});

test("recordAiRule: a document whose text is stored still needs the sentence, before any write", async () => {
  fake.ok("grant_knowledge_items.select", { id: 5, licence_status: "public_domain_us_gov", current_version_id: 9 });
  expect(await recordAiRule({ client_id: 7, opportunity_id: 11, rule: "allowed", item_id: 5, quote: "  " }))
    .toMatchObject({ ok: false, fieldErrors: { quote: "Paste the sentence that says it" } });
  expect(fake.all("rpc.grant_ai_rule_record")).toEqual([]);
});
