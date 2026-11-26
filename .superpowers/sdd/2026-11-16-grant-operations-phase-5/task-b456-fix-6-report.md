# Fix round 6 report (B4, B5, B6), fresh opus builder, 2026-11-26

Status: done. All seven rulings fixed, each with a test written first. Final run on `422d4228e` green except two known unit failures and one integration timeout that passes alone. Nothing pushed, tree clean. Processes: npx 73538 (ended itself), final6.sh pid 75382 (stopped by exact PID after its unit step found a pgTAP guard failure; its integration npm 77651 finished on its own, 31 files 370 pass, before the next reset), final7.sh pid 79503 (ended itself).

## Commits (933da0461..422d4228e, 7)
691b0270d I-1 pending who-may-apply rule is the step, ENGINE_VERSION grants-eligibility-3. 62468b307 m-3 migration 20261125004900, grant_opportunities_seen raises 22023, pgTAP grants_ops_bridge_fixes_6. 9159ce321 m-1 portal sorted by "PortalID, _id"; stand-in sorts by requested fields. a26b79b50 m-1 SAM.gov, m-2, ruling 5, m-4 integration: whole-run checks, one retry about an hour later, id-change failure; guard list. 4a4936c87 ruling 6, m-4 pgTAP: migration 20261125005000 adds grant_record_reads.nameless and case 6 words; fixes_5 column list, types. 0f247a1aa design table and rows. 422d4228e new pgTAP file empties agencies inside the transaction guard (pgtap-guard.test.ts).

## Grant-record cases after this round
| Case | What ends it | Words | Who | Link |
|---|---|---|---|---|
| 1 Grants.gov read queued or running | worker fetch_detail | "…being read again from Grants.gov by itself. It takes about a minute…" | no one | none |
| 2 Grants.gov, no read asked within a day | opening the grant page; daily sync queues missing records | "Refresh the record from its source." | you | grant page |
| 3 Grants.gov, read asked within a day did not refresh | opening the page after ask + 24 h | "Grants.gov could not give the grant's record when it was last asked. Next: Open the grant's page after <time>…" | you | grant page |
| 4 Grants.gov "no such record" | Grants.gov giving it again | "<source> no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client." | owner or admin | #application-actions |
| 5 SAM.gov or portal: last successful run started after the read, did not list it, every listing had an id | as 4 | as 4; SAM "as active" | owner or admin | as 4 |
| 6a listed but not saved (unreadable, refused, or seen only by a later failed run) | platform team fixes the reader | "We could not read this grant's listing on <source>. Next: Ask the platform team to fix the <source> reader." | owner or admin | none |
| 6b not listed while the run had N id-less listings | same | "The last <source> sync did not list this grant but had N listings without an id, so whether it still lists the grant is not known. Next: Ask the platform team to fix the <source> reader." | owner or admin | none |
| 7 last run's start not recorded, or started before the read | next daily run | "Whether <source> still lists this grant is known after its next daily sync, within a day." | no one | none |
| 8 cases 1, 5, 6, 7 while the source is not read | source read again (also the retry after a changed total) | "<source> has not been read since <time>… Next: See to the source on the Sources page…" | owner or admin | #source-<key>-heading (staff none) |

## Rulings and tests
1 I-1: unit decide "a pending hard rule on who may apply leaves only its own approval…"; unit findings checkNeeds "gives the pending rule on who may apply to an owner or admin…" (Known 2 path, grant with codes, grant with none). 2 m-1: int SAM.gov "a total that changes after page 1…", "a page count that does not fit the total…"; unit ca-portal URL; int California "a reload that renumbers _id between two pages…" (0 of 20 read with _id sort). 3 m-2: int SAM.gov and California "a run that lists none of the records stored before it fails…". 4 m-3: pgTAP fixes_6 #1-3. 5 retry once: int SAM.gov and California total-change tests. 6 id-less count: pgTAP fixes_6 #7-8; unit findings. 7 m-4: pgTAP fixes_6 #6 f6-later (pins existing behaviour); int refused-listing test (passed first run; checked with a mutant, then fails). Sources card already showed the id-less count.

## Decisions (cost if wrong)
- I-1: "Add a rule" skipped whenever any hard who-may-apply rule exists, approved or pending; decision-safety expects ["rule_pending"]. If the pending rule is rejected, "Add a rule" returns.
- Portal sort "PortalID, _id": if CKAN refuses a two-field sort, every portal run fails (not retried), Sources card shows it.
- SAM.gov sort: fixture and connector notes name no sort parameter; none sent.
- Page-count mismatch: `shape`, not retried (10-call daily quota).
- Changed total: new job about an hour later (payload `retried`, dedupe `<kind>:<date>:retry`). Two reloads within about two hours still lose a day.
- m-2 "stored before the run": records with created_at earlier than the run's start; a run whose listings all lack an id fails too. A source that replaces every listing at once fails daily until the platform team looks.
- New failure reasons: "SAM.gov gave N pages for M programs at 1,000 a page…", "…changed while it was read (…). It is read again in about an hour.", "…their ids may have changed. Ask the platform team to check this source's reader."
- ENGINE_VERSION grants-eligibility-3; nothing reads it at runtime.

## Runs on 422d4228e
db reset 0, seed:packs 0. test:db 404 files, 19,857 PASS. Seeds 0. typecheck 0, lint 0. npm test 15,022 pass, 2 fail (baseline). test:int grants 2 workers: 31 files, 369 pass, 1 fail: extract-section.test.ts "reclaim: an extract job run again after its lock expired…" "Error: Test timed out in 30000ms.", alone 18/18. build 0. e2e 1 worker 11 specs (release-loops, full-journey, grants-strategy, grants-sources, grants-research, grants-applications, grants-journey, grants-guided-journey, grants-ops-journey, grants-review, grants-drafted-rules): 89 pass in 28.1 min. Stopped run at 0f247a1aa: outreach/jobs.test.ts "DuckDB is loaded only inside the import" timeout 5000ms, alone pass; writer/pdf.test.ts timed out once in development, alone 22/22.

## Concerns
1. SAM.gov sends no sort; a reorder between pages with the same total can pass a listing over (unverified until a live smoke run).
2. CKAN's acceptance of sort=PortalID, _id unverified live.
3. m-2 compares DB created_at with the app clock; a few seconds of skew could hide only a record created in the same run.
4. While the retry is pending, the failed-job list still says "Nothing to do: the next daily sync tries again." (true, retry sooner).
5. Stack reset twice; migrations applied with `migration up` during development.
