# Final re-review of fix round 6 (933da0461..422d4228e), fresh opus reviewer, 2026-11-26

Critical: none. Important: 1. Minor: 5. Ruling 1 right on every path traced. Ran 9 unchanged unit files (267 pass); no DB runs.

## Important
**I-1. Ruling 3 (m-2) stops a false "no longer listed" for one day only, when the new ids are ones the reader accepts.** `src/lib/grants/sources.ts:70-83`; the run saves before the check (`sync-ca-portal.ts:67`, `sync-sam.ts:60`). The portal renumbers PortalIDs, or SAM.gov sends ids the strict parse accepts in a new form ("10.0800", `sam-listings.ts:57`). Day 1: every listing saved as a new record and marked seen; the check fails the run (right). Day 2: "stored before the run" includes day 1's records; seen count above 0; success with skipped 0; every old record reads `gone`; after 72 h every written application on those grants says "Withdraw the application and tell the client" for grants still listed; each grant stored twice. Should: keep failing until the platform team acts. The report's "fails daily" is wrong (day 1 only). Fix: compare against records created before the last successful run started (`grant_sources.last_run_started_at`, this run's start when null). Test: the renumbered portal run twice; the second still fails.

## Minor
- **m-1** ids changed: the card says "…Ask the platform team to check this source's reader." while the failed-job list (`sources.ts:193`, `failureWords` for `shape`) says "Nothing to do: the next daily sync tries again." and the owner notice (`grant_job_failed`, `20261124100206`) "The next daily sync tries again." Fix: own code (e.g. `ids_changed`), not retried, own ERROR_WORDS and CODE_NEXT; notice words in a later migration.
- **m-2** grant with no codes and only an adjustable who-may-apply rule: `decide.ts:77-86` pushes "Add a rule saying who may apply" with "No approved rule of this grant says who may apply" (false: an approved adjustable rule exists); words never say "must be met", so another adjustable rule repeats the step. Fix: the else-if uses WHO_ADJUSTABLE words ("Add a rule that must be met…") when an adjustable rule exists.
- **m-3** ruling 5 retries only a total that changes between pages; a reload seen at page 0 as empty (total 0) fails "listed nothing", not retried; a CKAN 404 fails `http_404`, not retried. If the 09:30 run overlaps the reload either way, case 8 returns daily. Unverified live.
- **m-4** new code on the old DB: `findings.ts:58` passes `read.nameless` undefined, words at `findings.ts:135-136` say "had undefined listings…" (only if code deploys before 20261125005000). Fix: `nameless: read.nameless ?? null`.
- **m-5** tests: the SAM.gov total-change "once only" queued check cannot fail if the `retried` check is removed (dedupe returns the running retry job; the status-reason check still catches it). No test runs the m-2 case a second day.

## Checked and right
Ruling 1: a hard who-may-apply rule, pending or approved for an older version, suppresses both "Add a rule" steps; its "Approve or reject this rule" names owner or admin, links requirements page; `grant_requirement_decide` allows it; official-field rules always approved; rejected rule left out (`check-service.ts:45`) so "Add a rule" returns; never ELIGIBLE. Rulings 2 and 5: checks before save and mark; retry bounded (`retried` on every page, dedupe only against queued or running); at most one extra call set a day (SAM about 5 calls); other `shape` not retried. Ruling 3: no misfire on first run or no stored records. Ruling 4: null key refused, null list 0; SAM 1,000 ids a page, portal 100. Migrations: `grant_opportunities_seen` same update, plpgsql plus the check; `grant_record_reads` = 4800 body plus `nameless`; definer, `search_path ''`, no dynamic SQL, grants re-stated, RLS untouched. Tests fail without fixes; pgTAP guard holds; stand-in sorts.

Not checked: live SAM.gov and CKAN; runs; requirements page controls; notice words beyond reading.

## Controller rulings (2026-11-26)
Fix round 7 (`task-b456-fix-7-brief.md`): I-1, m-1, m-2, m-3 (a page-0 empty answer while records are stored is retried once, as a changed total is; a 404 stays not retried), m-4, m-5.
