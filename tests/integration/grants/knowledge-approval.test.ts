// Grant intelligence Phase 3 Task 18a fix round 1 (ruling T18a-a; Task 18a review Important 1 and Minor 1), against the local Supabase,
// through the actions: a licence check recorded while the official documents source is not approved is saved (a success), queues nothing,
// and marks the item as the fetch job would (source_not_approved, no next check), so the Knowledge page says it waits; Check again says
// GR029's words meanwhile; once the platform owner approves the source, the daily research run fetches it. The item is the agency's own
// document for every grant (scope global), which only the cron's shared branch picks up. No request leaves the machine.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { addKnowledgeItem, recheckKnowledgeItem, reviewKnowledgeItem } from "@/lib/actions/grant-knowledge";
import { checkWords } from "@/lib/grants/knowledge/words";
import { Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery } from "../db";

const admin = localAdmin();
const STAMP = `t18a-${Date.now()}`;
const DOC_URL = `https://www.nsf.gov/${STAMP}/policy.pdf`;
let fx: Fixture;
let clientId = 0;
let owner: Member;
let itemId = 0;
let before: { approved_at: string | null; approved_by: string | null } = { approved_at: null, approved_by: null };
const sql = (v: string | null) => (v === null ? "null" : `'${v}'`);
const jobs = async () => ok(await admin.from("grant_jobs").select("kind, client_id, status").eq("dedupe_key", `fetch_doc:${itemId}`), "read the item's jobs");

beforeAll(async () => {
  fx = await Fixture.create(admin);
  clientId = (await fx.client(`Knowledge approval ${Date.now()}`, { connect: false })).id;
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", clientId).select("id"), "put the client on the funding pack");
  await fx.ownAccount(clientId);
  owner = await fx.owner();
  before = (superuserQuery("select approved_at, approved_by from public.grant_sources where key = 'official_documents'") as (typeof before)[])[0]!;
  superuserExec("update public.grant_sources set approved_at = null, approved_by = null where key = 'official_documents'");
});
afterAll(async () => {
  if (itemId) superuserExec(`delete from public.grant_jobs where dedupe_key = 'fetch_doc:${itemId}'`);
  await fx?.cleanup(); // the agency's item goes with it
  superuserExec(`update public.grant_sources set approved_at = ${sql(before.approved_at)}, approved_by = ${sql(before.approved_by)} where key = 'official_documents'`);
});
beforeEach(async () => {
  // jobs another file left due would take the claims: set them aside (local database only; the files run one at a time)
  ok(await admin.from("grant_jobs").update({ status: "failed", last_error_code: "test_set_aside", locked_until: null }).in("status", ["queued", "running"]).select("id"), "set aside");
});

it("a licence check saved before the source is approved waits for it, and the daily run fetches the document once it is approved", async () => {
  session.client = owner.client;
  const added = await addKnowledgeItem({ client_id: clientId, title: `Policy guide ${STAMP}`, source_url: DOC_URL, doc_type: "policy_guide", scope: "global", evidence_label: "verified" });
  expect(added).toMatchObject({ ok: true });
  itemId = (added as { data: { id: number } }).data.id;

  // the check is saved, so the person is told it was (Minor 1), and the item waits for the source (Important 1)
  expect(await reviewKnowledgeItem({ client_id: clientId, id: itemId, licence_status: "public_domain_us_gov", evidence_label: "verified",
                                     licence_basis: "17 U.S.C. 105; federal notice from www.nsf.gov" })).toEqual({ ok: true, data: { id: itemId } });
  const row = ok(await admin.from("grant_knowledge_items").select("reviewed_at, last_check_code, next_check_at").eq("id", itemId).single(), "read the item");
  expect(row).toMatchObject({ last_check_code: "source_not_approved", next_check_at: null });
  expect(row.reviewed_at).not.toBeNull();
  // the line its row on the Knowledge page shows (checkWords of its last check)
  expect(checkWords(row.last_check_code, "Nov 17, 2026", false))
    .toBe("Not fetched: the official documents source is not approved yet. The platform owner approves it on the Sources page (Nov 17, 2026)");
  expect(await jobs()).toEqual([]);
  expect(await recheckKnowledgeItem({ client_id: clientId, id: itemId })).toEqual({ ok: false, error: CODE_MESSAGES.GR029 });
  expect(await jobs()).toEqual([]);

  // the platform owner approves the source; the next daily run fetches it, with no client (a shared-branch item)
  const last = ok(await admin.from("grant_jobs").select("id").order("id", { ascending: false }).limit(1), "read the newest job")[0]?.id ?? 0;
  superuserExec("update public.grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key = 'official_documents'");
  superuserExec("select private.grant_research_daily()");
  expect(await jobs()).toEqual([{ kind: "fetch_official_document", client_id: null, status: "queued" }]);
  superuserExec(`delete from public.grant_jobs where id > ${last}`); // the run's other jobs too, so the stack stays as the other files left it
});
