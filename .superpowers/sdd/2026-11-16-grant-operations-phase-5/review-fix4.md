# Combined re-review of fix round 4 (2a7174b2a..09192105f), fresh opus reviewer, 2026-11-26

Critical: none. Important: 1. Minor: 7. Read at 09192105f; ran 3 unchanged unit files (51 pass); no DB runs.

## Important
**I-A. On California's real data "The grant's source was not read in full" never ends, and "no longer listed" can no longer fire.** `20261125004700_grants_ops_bridge_fixes_4b.sql:37-40` (`gone` and `missed` use one count per source, not per record), `src/lib/grants/discovery/ca-portal.ts:131`, `src/lib/grants/findings.ts:125`. The live page recorded 2026-11-22 has 3 of 100 rows with `http://` GrantURLs (PortalIDs 191211, 182706, 182694, dbw.parks.ca.gov); `sync.test.ts` expects `last_run_skipped: 3`. Across 2,035 rows the count is above 0 every run, so `last_run_skipped = 0` never holds for California; every grant the portal drops ends at "See to the source on the Sources page", whose card shows only the count and nothing there ends it. Before this round it got Withdraw. SAM.gov the same once any listing fails the strict zod enums daily (unknown). Suggested fix: record per run the source ids read but not saved (where known); `gone` when the id-less count is 0 and the record's id is not in the list; `missed` only when the record's id is in the list (listing there but unreadable: platform team) or there are id-less skips.

## Minor
- **m-A** two residual false "no longer listed": an empty 200 counts as a whole run (`sam-listings.ts:179-180` accepts `totalRecords` 0, `ca-portal.ts:124` `total` 0; success with 0 skipped); California offsets can shift mid-run (`sync-ca-portal.ts:59-70` never compares later pages' `total` with page 0's). Fix: refuse success when a run reads 0 listings while the source holds live records; carry page 0's `total` and fail the run when a later page's differs.
- **m-B** null count step links a card that does not show it (`sources/page.tsx:112`, `skippedWords(null)` hides the row). Fix: "Not counted at the last sync" for `sam_listings` and `ca_grants_portal` when null.
- **m-C** findings table and guide disagree on a waiting judgement (`findings-table.tsx:109` calls `findingWho(f, reviewState)` without `waits`: "Record a new judgement"; guide says "a new judgement waits. Next: An owner or admin confirms or rejects it", `findings.ts:148`). Fix: pass waiting judgements to the table; same words and who as `need()`.
- **m-D** when the grant is no longer listed, the table's other rows still offer their own steps. Fix: when `read.kind === "gone"`, they say "None: the grant is no longer listed."
- **m-E** test gaps: `missed` false when the last run came within a day of the read; SAM.gov multi-page sum; a sync writing `last_run_skipped: 0`; the Sources row rendered.
- **m-F** note: a California page job queued before deploy starts its count at 0 (only if deployed during the 09:30 UTC run).
- **m-G** the `daily` step is unreachable for SAM.gov and California (a stale record on a source with a success within 26 h is always `gone` or `missed`); the design line never appears.

## Status
R1, R2, R3 done; R4 done for the record row (m-C, m-D); R5 carried C618; I-1 partial (I-A, m-A); m-1 to m-6, m-7 first note, title check done; C619 carried. Count start, partial page, overlap, null count (gives `missed`, ends at next run), Sources anchors for every key: right.

## Checked and right
Both migrations re-create `grant_record_reads` from the newest body, only named lines; grants revoked from public, anon, service_role, granted to authenticated; definer, `search_path ''`, no dynamic SQL. `last_run_skipped` service role only. `caller_admin` only about the caller within `grant_workspace_ids`. ALTER on `grant_sources` (about 10 rows) brief; DROP INDEX brief exclusive lock on `grant_jobs`; dropped index is the duplicate, nothing refers to it. Syncs count right, nothing new calls out, payloads validated, retry recomputes. m-5 prefix matches; download title matches `grant_version_add`; research stage under same RLS. New tests fail without fixes.

Not checked: live SAM.gov data, CKAN during reload, real run durations vs 26 h, pgTAP/integration/e2e runs, browser.

## Controller rulings (2026-11-26)
Fix round 5 (`task-b456-fix-5-brief.md`): I-A by a per-record "seen in the listing" time instead of a per-source count, m-A to m-E, m-G, and the two known items. m-F: note only.
