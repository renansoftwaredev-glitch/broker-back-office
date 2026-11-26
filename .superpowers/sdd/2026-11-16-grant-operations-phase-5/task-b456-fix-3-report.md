# Fix round 3 report (B4, B5, B6), fresh opus builder, 2026-11-25/26

Status: done. Rulings 1 to 3 and every finding of review-fix2.md (I1, I2, m1 to m9) fixed, each with a test that fails without it. Final run on `2a7174b2a` green apart from the two baseline demo-safety unit tests and one PDF test that timed out under load (passes alone). Nothing pushed. Ports 3600 and 4880-4891 free.

## Commits (a0218f5bf..2a7174b2a, 8)
1. d9ef409b0 database half: migration 20261125004500_grants_ops_bridge_fixes_3.sql, pgTAP grants_ops_bridge_fixes_3.test.sql (15), function_grants row, generated types.
2. 82ca3a306 I1 anchor map.
3. 3dab2d834 ruling 1 (I-A), I2, m1, m2, m3, m8.
4. e6fe02800 m4.
5. 20589ad6e m6, m7.
6. dee2ae12e ruling 3, m9.
7. 4243d61c3 design rows (B4-f, B4-k, B6-c, B6-i, small fixes), contract C-2 1.5.
8. 2a7174b2a service-role guard test caught the worker's new call and a local flag named `admin`: allow-list line, flag renamed `byAdmin`.

## What ends each source case (ruling 1)
Phase 3 has no way to verify a public record by hand (`grant_opportunity_review` refuses any record without an owner agency, 42501). Nothing recorded that Grants.gov no longer had a record, so this round adds `grant_opportunities.source_missing_at`, set by the worker's service-role-only `grant_opportunity_source_missing`, counted only while newer than `retrieved_at`. SAM.gov and California: worked out from stored facts (source's last successful run vs the record's last read).

| Case | What ends it | Step words | Who | Link |
|---|---|---|---|---|
| Grants.gov read queued or running | worker fetch_detail | "…being read again from Grants.gov by itself. It takes about a minute: open this page again then." (or "asked for again at <time>") | no one | none |
| Grants.gov, no read asked within 24 h | opening the grant page queues a read; daily sync queues up to 50 records its search no longer returns | "Refresh the record from its source." | you | grant page |
| Grants.gov, read asked within 24 h did not refresh | opening the page after asked_at + 24 h | "…Grants.gov could not give it when it was last asked. Next: Open the grant's page after <time>: it is read again then." | you | grant page |
| Grants.gov answered "no such record" | only Grants.gov giving it again | "The grant is no longer listed": "Grants.gov no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client." Only step left, as for a closed grant | owner or admin | application page #application-actions |
| SAM.gov or California, a whole run finished more than a day after the record's last read | same (no longer listed) | same | owner or admin | same |
| SAM.gov or California otherwise | daily sync (07:30 / 09:30 UTC) | "…read again from <source> by its daily sync, within a day." | no one | none |
| Staff record, re-check due (I2) | staff record a new check on the verification screen, then owner or admin approves | "Review this grant record" | owner or admin | /grants/review#rechecks |
| Staff record pending | owner or admin approves | same | owner or admin | /grants/review#programs |
| Staff record rejected | staff check the official page again | "Check its official page" | you | /grants/programs/grant/<id> |
| No close date / closing time unknown (m1) | funder's deadline in the requirement review, approved by owner or admin (or the day ends) | finding's own words | owner or admin | requirements page #deadline-heading |
| Test data | never asked about while written | none | none | none |

## Review findings
I1 APPLICATION_ANCHORS shared (unit ops-guide). I2 by review state (unit findings, findings-table). m1 requirements page, owner or admin (unit findings). m2 "Add a rule saying who may apply, quoted from the official documents", requirements page, counts as rules not fully recorded (unit decide, findings). m3 "out of date: record a new judgement" (unit findings-table). m4 DB's own words for hint package (unit grant-versions). m5 grant_version_begin returns a release's own version first (pgTAP fixes_3). m6 packageName for the fallback (unit export; int writer-download). m7 applicant's legal name from the package's research input, company name only when none (pgTAP; int writer-release; e2e live journey). m8 only this record's job (int writing-check). m9 withdrawnSourceOf, rewriteOf in snapshot.ts, tested (unit snapshot). Ruling 2 grant_review_ended at internal review: send back first (pgTAP fixes_3). Ruling 3 releaseUse extracted; "none" test fails without round 2's change (unit snapshot).

## Decisions (cost if wrong)
- SAM.gov and California "no longer listed" from stored data (last successful run later than last read plus a day). Wrong: a record the source has but cannot parse or we refuse reads as no longer listed; someone withdraws needlessly.
- Staff record anchors #rechecks, #programs (pending), verification screen (rejected).
- "No longer listed" ends the guide like a closed grant (Withdraw only, after a waiting or outdated check).
- m2 changes engine words without bumping ENGINE_VERSION: applications whose latest check used old words show "Check eligibility again" once.
- m4 shows DB words for both package refusals.
- C-2 1.5; document 1.5; C-3 stays 1.4.

## Runs on 2a7174b2a
db reset, seed:packs 0. test:db 401 files, 19,826 PASS. Seeds 0. typecheck, lint 0. npm test 14,998 pass, 3 fail (2 baseline; pdf.test.ts "never leaves a heading…" "Test timed out in 5000ms", alone 22/22). test:int grants 2 workers: 31 files, 361 pass. build 0. e2e 1 worker, 7 specs (release-loops, full-journey, writer-live-journey, writer-approve, grants-strategy, grants-ops-journey, grants-guided-journey): 41 pass in 20.6 min. An earlier run on 4243d61c3 stopped at the guard test; its integration workers failed to start ("Worker exited unexpectedly with exit code 3221225794 during starting state"), machine.

## Concerns
- SAM.gov or California "daily sync" step waits forever if the source stays failing or off (key removed, approval withdrawn); names no one.
- A Grants.gov record our DB refuses on every read keeps saying "open the page after <time>" each day.
- "Review the official requirements" still names "you" though only an owner or admin approves (predates; the step after m1's saved deadline).
- The adjustable applicant_type finding still has no link.
- The findings table still links "Refresh the record from its source" to the grant page when the guide says no longer listed.
- Internal-review notice tested in pgTAP only.
