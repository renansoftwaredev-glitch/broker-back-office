# Fix round 5 report (B4, B5, B6), fresh opus builder, 2026-11-26

Status: done. Rulings 1, 2, m-B to m-E, m-G, both known items fixed; m-F a design note. Final run on `933da0461` green apart from two baseline unit failures and two load flakes (both pass alone). Nothing pushed, tree clean, ports free, no process left (started only final.sh pid 62891 and alone.sh pid 70058; stopped nothing).

## Commits (09192105f..933da0461, 7)
aed2e6454 migration 20261125004800 (grant_opportunities.source_seen_at, grant_sources.last_run_started_at, service-role-only grant_opportunities_seen, grant_record_reads rebuilt: `unread` replaces `missed` and `source_skipped`), pgTAP fixes_5 (12), fixes_3, fixes_4, grants_p3_sources updated, types. 077a83765 syncs: lenient ids, markSeen once a page after the saves, runSucceeded refuses empty runs, portal carries page 0 start and total, unused savePage refusal count removed, guard list. 1acf40e57 Known 2 words, ENGINE_VERSION grants-eligibility-2. ee64246cc guide and table: unread and next steps; m-C, m-D; m-G (daily and missed gone). 20ec66fc3 m-B Sources row, Known 1 anchor, two e2e specs. e443af6e8 design rows (record-case table). 933da0461 SAM.gov and portal "no longer listed" only while the source is read.

## Grant-record cases after this round
| Case | What ends it | Words | Who | Link |
|---|---|---|---|---|
| 1 Grants.gov read queued or running | worker fetch_detail | "…being read again from Grants.gov by itself. It takes about a minute…" | no one | none |
| 2 Grants.gov, no read asked within a day | opening the grant page queues one; daily sync queues missing records | "Refresh the record from its source." | you | grant page |
| 3 Grants.gov, read asked within a day did not refresh | opening the page after asked + 24 h (C618) | "Grants.gov could not give the grant's record when it was last asked. Next: Open the grant's page after <time>…" | you | grant page |
| 4 Grants.gov "no such record" | only Grants.gov giving it again | "<source> no longer lists this grant, so its record cannot be verified. Withdraw the application and tell the client." | owner or admin | #application-actions |
| 5 SAM.gov or portal: last run started after the record's last read, did not list it, every listing had an id | as 4 | as 4; SAM adds "as active" | owner or admin | as 4 |
| 6 SAM.gov or portal: listed but not saved, or not listed while the run had id-less listings | platform team fixes the reader | "We could not read this grant's listing on <source>. Next: Ask the platform team to fix the <source> reader." | owner or admin | none |
| 7 SAM.gov or portal: last run's start not recorded, or started before the read | next daily run, within a day | "Whether <source> still lists this grant is known after its next daily sync, within a day." | no one | none |
| 8 cases 1, 5, 6, 7 while the source is not read (off, no key, terms, failing, no success within 26 h) | source read again | "<source> has not been read since <time>… Next: See to the source on the Sources page…" | owner or admin | #source-<key>-heading (staff no link) |

Steps 1-3 and 5-8 end "Then check eligibility again on this page."

## Items and tests
R1 pgTAP fixes_5 #1-9; int sync (SAM run 1 and the recorded portal page record 0; SAM over two pages records 2; seen = run start); unit connector ids. R1 cases and null wait: pgTAP fixes_5 #1-4; unit findings. R2: int sync three new tests (no listings while records stored; portal total changed mid-run; later page without start/total). m-B unit sources-page; e2e grants-sources. m-C, m-D unit findings-table. m-E pgTAP fixes_5 #1, #4; int sync; e2e grants-sources. m-G unit findings. Known 1 e2e grants-research. Known 2 unit decide, findings, findings-table. Gone only while read: unit findings.

## Decisions (cost if wrong)
Seen time is the run's own start, compared with last_run_started_at, never moves back (a record seen only by a later failed run reads unread, the safe side). last_run_skipped keeps its name, counts only id-less listings. New last_run_started_at (null = nothing marked = case 7). "Run after the read" = last_run_started_at > retrieved_at. Marks after the saves. Lenient ids: SAM trimmed non-empty string; portal positive whole number (an id format change would leave records unmarked and could give false "no longer listed"). Unread step has no link (owner contacts the platform team outside the app). Gone only while the source is read (a dropped grant on a stopped source waits for the source fix). Empty-run and total-change failures use `shape`, not retried (a glitch costs a day). Later portal pages need started and total (job queued before deploy fails bad_payload, m-F). Known 2 names anyone; checks with old words read outdated once.

## Runs on 933da0461
db reset, seed:packs 0. test:db 403 files, 19,848 PASS. Seeds 0. typecheck, lint 0. npm test 15,019 pass, 2 fail (baseline). test:int grants 2 workers: 31 files, 363 pass, 1 fail: watch.test.ts FR-2 L-1 "expected [ '/grants/shared', …(2) ] to deeply equal [ '/grants/shared', …(3) ]", alone 18/18. Build 0. e2e 1 worker 9 specs 80 tests (release-loops, full-journey, grants-strategy, grants-sources, grants-research, grants-applications, grants-journey, grants-guided-journey, grants-ops-journey): 79 pass in 25.3 min, 1 fail: grants-strategy M-6 'Expected: "strategy_in_progress" Received: "client_information_needed"' (15 s poll), alone 13/13.

## Concerns
Id-format risk above. Stack reset twice (early pgTAP, final run).
