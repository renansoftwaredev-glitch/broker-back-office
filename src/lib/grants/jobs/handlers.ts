import "server-only";
// The grant job handlers by kind, which POST /api/grants/worker hands to runGrantWorker. Each later task adds its kind's handler here; a
// claimed job whose kind has none is failed with no_handler (and reported: private.grant_job_failed, Task 18).
import { buildBrief } from "./build-brief";
import { extractDocument } from "./extract-document";
import { extractSection } from "./extract-section";
import { fetchDetail } from "./fetch-detail";
import { fetchOfficialDocument } from "./fetch-official-document";
import { inferProfile } from "./infer-profile";
import type { GrantJobHandler, GrantJobKind } from "./queue";
import { recheck } from "./recheck";
import { syncAwards } from "./sync-awards";
import { syncCaPortal } from "./sync-ca-portal";
import { syncGrantsGov } from "./sync-grants-gov";
import { syncSam } from "./sync-sam";
// Phase 4: the writer's handlers
import { buildBudget } from "./build-budget";
import { reviewProposal } from "./review-proposal";
import { writeOutline } from "./write-outline";
import { writeSection } from "./write-section";
import { watchPage } from "./watch-page";

// Task 18 (spec §9.6): the daily fact expiry. grant_facts_expire tells each affected workspace's people how many expired; Task 20's
// trigger on grant_facts queues the re-checks.
const expireFacts: GrantJobHandler = async (_job, { admin }) => {
  const { error } = await admin.rpc("grant_facts_expire");
  if (error) throw new Error(`Could not expire grant facts (database error ${error.code ?? "unknown"})`);
};

export const grantJobHandlers: Partial<Record<GrantJobKind, GrantJobHandler>> = {
  extract_document: extractDocument, // Task 7: a linked document's facts
  sync_grants_gov: syncGrantsGov, // Task 18: one Grants.gov search page
  sync_sam: syncSam, // Task 18: every SAM.gov Assistance Listings page
  fetch_detail: fetchDetail, // Task 18: one Grants.gov record in full
  expire_facts: expireFacts, // Task 18
  recheck, // Task 20: one application's eligibility re-check, or the fan-out of a changed record's
  fetch_official_document: fetchOfficialDocument, // Phase 3 Task 7: a grant's documents registered, or one official document read
  sync_awards: syncAwards, // Phase 3 Task 13: one step of a listing's award records (list, detail or the NIH and NSF additions)
  extract_section: extractSection, // Phase 3 Task 23: one section of an official document read by the model, or its support check
  infer_profile: inferProfile, // Phase 3 Task 24: a grant's research profile assembled, with its one analysis call when final
  build_brief: buildBrief, // Phase 3 Task 35: one of a strategy brief's four calls, and its save after the last
  // Phase 4: the writer's jobs
  write_outline: writeOutline, // Task 6: one section's plan notes
  write_section: writeSection, // Task 10: one section's draft or new draft (Task 11: its edits)
  build_budget: buildBudget, // Task 15: one budget's proposed structure
  review_proposal: reviewProposal, // Task 17: one criterion's (or, with no rubric, one section's) review
  sync_ca_portal: syncCaPortal, // Phase 3 Task 45: one page of the California Grants Portal
  watch_page: watchPage, // Phase 3 Task 50: one check of a watched official page (grants-watch-hourly)
};
