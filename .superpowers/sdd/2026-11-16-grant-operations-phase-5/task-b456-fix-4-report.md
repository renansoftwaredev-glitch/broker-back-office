# Fix round 4 report (B4, B5, B6), fresh opus builder, 2026-11-26

Status: done. Rulings 1 to 5 and every finding added from review-fix3.md fixed, each with a test watched failing first. Final run on `09192105f`: every red line an old known failure or a load flake that passes alone. Nothing pushed, tree clean, ports 3600 and 4880-4891 free.

## Commits (2a7174b2a..09192105f, 13)
53040b470 DB for ruling 1: migration 20261125004600 (grant_record_reads gets source_reading, source_read_at), pgTAP grants_ops_bridge_fixes_4, types. c83a344ac rulings 1 to 3 in the guide; shared recordRead (into findings.ts), findingWho, recordStep. 08b173e68 ruling 4 findings table. d0482785e design rows. 40c3bb764 DB for I-1, m-2, m-4: migration 20261125004700 (grant_sources.last_run_skipped; grant_record_reads gets missed, source_skipped, caller_admin; duplicate index dropped), pgTAP fixes_4 (12), fixes_3 SAM fixture. 88e205eff I-1 syncs count listings read but not saved. 093707681 I-1, m-1, m-4, m-6, m-7 in guide and table, new Sources page row. 98d8b2d82 m-3. 82b684c20 m-5. 8c6200c0b one title for the download name, m-6 download test. b57f42b62 design rows. 35e85a0f6 grants_p3_sources pgTAP service-role column list adds last_run_skipped. 09192105f viewer flag renamed byAdmin (admin-client-guard).

## Done and tests
| Item | Done | Test |
|---|---|---|
| R1 | waiting steps hold only while source on (grant_source_usable), last run succeeded (status 'available'), ended within 26 h; else "The grant's source is not being read": "<source> has not been read since <last success>" (or "yet"), owner or admin, /grants/sources#source-<key>-heading | pgTAP fixes_4 1-5; unit findings; int writing-check |
| R2 | "Review the official requirements" names owner or admin, guide and table (approval GR004) | unit findings, findings-table |
| R3 | adjustable applicant_type links requirements page, owner or admin | unit findingWay, checkNeeds, findings-table |
| R4 | one recordStep for guide and table | findings-table "says what the guide says…" |
| R5 | C618 carried (design doc) | none |
| I-1 | SAM.gov and California "no longer listed" only after a run that saved every listing (last_run_skipped = 0); else "The grant's source was not read in full": owner or admin, Sources page, how many not saved; Sources page row "Not saved at the last sync"; SAM words "as active" | int sync.test.ts; pgTAP fixes_4 6-8; unit recordRead/checkNeeds, sources-page skippedWords |
| m-1 | record steps end "Then check eligibility again on this page." (CheckNeed.then) | guide.test.ts; findings.test.ts |
| m-2 | duplicate index dropped | pgTAP fixes_4 #12 |
| m-3 | researchChangedWords(stage) on section page and export integrity list | stale-pages; export.test.ts |
| m-4 | caller_admin from DB; staff see "An owner or admin reviews it" without link; Sources steps without link for staff | pgTAP fixes_4 #10-11; unit; int writing-check |
| m-5 | DB words only for the newer-upload refusal; else PACKAGE_NOT_LAST | unit grant-versions |
| m-6 | tests: recordRead daily, page with a time, reading with a time; download with no legal name | findings.test.ts; int writer-download |
| m-7 | record steps open with plain words | findings.test.ts; int writing-check |
| Title | route reads o.title as the version does (frozen research title differed if the record was renamed between release and version) | int writer-download |
| C619 | carried (design doc) | none |

## Decisions (cost if wrong)
- About a day = 26 h. Wrong: one failed or late run sends an owner to Sources while a retry might succeed.
- Grants.gov's waiting read follows its daily sync's state.
- Only SAM.gov and California count skipped listings (Grants.gov "no longer listed" only from explicit "no such record").
- Null count (runs before this migration) = not known: until each source's first run after deploy, unseen records show "not read in full".
- Viewer role from DB (caller_admin).
- m-5 picks DB words by the message's opening text; fallback PACKAGE_NOT_LAST.

## Runs on 09192105f
db reset, seed:packs 0. test:db 402 files, 19,838 PASS. Seeds 0. typecheck, lint 0. npm test 15,015 pass, 2 fail (baseline). test:int grants 2 workers: 360 pass, 1 fail: watch.test.ts "FR-2 L-1: a host's turns…" "expected [ '/grants/shared', …(2) ] to deeply equal […(3)]", alone 18/18 (load flake). build 0. e2e 1 worker 12 specs (release-loops, full-journey, grants-strategy, grants-applications, grants-journey, grants-guided-journey, grants-review, grants-sources, grants-ops-journey, writer-editor, writer-export, writer-live-journey): 77 pass in 27.4 min. Two earlier runs stopped (grants_p3_sources column list; guard `admin` name), fixed, whole run again.

## Concerns
- Wrong kill attempt while stopping its first gate run: a recursive process-tree helper listed four Windows system processes (csrss, dwm, fontdrvhost, winlogon) and sent them Stop-Process. Windows refused every one; all four still running with the same IDs. No other process affected. After that only exact IDs checked as its own.
- Reset this worktree's stack early in the round for a pgTAP run.
- Research page links /grants/sources#source-sam_listings; no such ID (headings are -heading). Predates.
- An approved adjustable "who may apply" rule cannot be rejected (22023 "Only a pending staff rule…"); adding a must-meet rule ends the finding, but the engine words say reject first. Words not changed (would make every latest check read outdated once).
