-- Grant intelligence Phase 3 Task 42b (gate-3c-review.md I-1, eval gap 8): the agency's own work is no client missing item. codeClaims
-- (src/lib/grants/research/brief.ts) marks the missing-evidence claims that are the agency's to do, never the client's, with needs = 'agency':
-- a stale source, a funds-limited program, the funder's AI rule not recorded, low Research Confidence, and a rule only a person can check
-- (with the check's own notes on the grant). openGapIds, the Strategy page's Missing items, the guide's Ask the client step and Application
-- Readiness leave them out (src/lib/grants/strategy-state.ts forClient). grant_brief_save already stores each claim's needs as given and its
-- key list already takes needs, so no function changes: the table holds the rule.
--  * grant_brief_claims.needs takes 'agency';
--  * only code's missing-evidence claim may be one: a model's or a person's claim never takes itself off the client's list.

alter table public.grant_brief_claims drop constraint grant_brief_claims_needs_check;
alter table public.grant_brief_claims add constraint grant_brief_claims_needs_check
  check (needs in ('none', 'ask_client', 'grant_professional', 'agency')); -- set by code (spec §13.2; Gate 3C I-1)
alter table public.grant_brief_claims add constraint grant_brief_claims_agency_check
  check (needs <> 'agency' or (origin = 'code' and claim_type = 'missing_evidence'));
