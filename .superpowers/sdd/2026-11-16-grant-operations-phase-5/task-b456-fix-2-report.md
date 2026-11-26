# Fix round 2 report (B4, B5, B6), fresh opus builder, 2026-11-25

Status: done. All 12 findings of both re-reviews fixed; the dev error page could not be reproduced (named a load flake). Final run on `a0218f5bf` green apart from the two demo-safety baseline unit tests. Nothing pushed. progress.md and review files untouched. Ports 3600 and 4880-4891 free.

## Commits (e95b95bd6..a0218f5bf, 7)
1. f2a84228b database half: migration 20261125004400_grants_ops_bridge_fixes_2.sql, pgTAP grants_ops_bridge_fixes_2.test.sql, package-name updates in grants_ops_bridge_releases pgTAP, writer-release.test.ts, live-journey.ts, asciiName unit test.
2. d350a9c7c I-A, M-a, M-h, M-i, judgement link of M-j.
3. 2f35f1de7 M-f on the pages, M-e.
4. 21d62bef7 M-g.
5. a8eae31e6 M-j note at internal review.
6. dc187c741 M-k.
7. a0218f5bf design document and contracts (amended locally from docs to fix prefix; unpushed).

## Findings
| Finding | Done | Test that fails without it |
|---|---|---|
| I-A | source finding links the grant's page under its own words; who "you", except "Review this grant record" (owner or admin). Integration runs what the grant page does on open (detailDue, queueDetailFetch, worker fetch_detail against a Grants.gov stand-in): the read is NOT guaranteed (a record the source no longer returns stays stale; one read per 24 h; next day's open refreshes) | unit findings.test.ts (2); int writing-check.test.ts "a record gone stale" |
| M-a | rulePending also tests cause === "rule_pending" | unit findings.test.ts |
| M-b | GR506 in grant_client_approval_record for platform_export evidence of any decision | pgTAP fixes_2 tests 9, 10 |
| M-c | platform export audit row carries fingerprint_approved and content_hash; C-2 v1.4 states which is whose | pgTAP fixes_2 test 12 |
| M-d | grant_package_name maps letters as asciiName; name <Customer>-<Grant>-client-package-vN.zip; comment corrected; older rows keep names | pgTAP fixes_2 tests 7, 8 |
| M-e | "The file uploaded by hand was withdrawn." via OpsSnapshot.withdrawnSource (C-3 1.4) | unit next-step, versions-section, contract |
| M-f | grant_release_export refuses 22023 hint package with own words; releasedPackageOf null when next would be false; Release page use "none" then | pgTAP fixes_2 tests 1, 2, 5 (Probe B); unit snapshot |
| M-g | helper fromAnotherPage for Strategy guide list and status line | unit ops-guide |
| M-h | one engine run per application and check per render (React cache, by caller's client); comment corrected | int writing-check (expected 1 call, got 3) |
| M-i | shared reader loadCheckReviews (newest 20) for runCheck and the writing check | same int test |
| M-j | judgement link "Record a new judgement"; internal-review note "Send the writing back to drafting first, then take the new research there." | unit findings, writer/guide researchNote; int test 3 |
| M-k | test-only function revoked from public, anon, authenticated, service_role; spec asserts no API role can execute it | spec assertion; rolled-back SQL true before, false after |
| Dev error page | writer-editor and writer-review at 1 worker after fresh reset and seeds: 6/6; under load: 8/8; final run 159/159. Named load flake. Next's default global error page renders html id="__next_error__" with no lang. Dev log shows "Encountered a script tag while rendering React component" on both 404 tests every run | none (round 1 traces not kept) |

## Decisions (cost if wrong)
- Package name built in SQL: letter map in two places, held equal by one shared string in pgTAP and unit test.
- 80-character cap covers customer plus title; a long customer name can crowd out the title.
- releasedPackage.next kept in C-3 but always true when set (removing = major change).
- withdrawnSource added to C-3 (1.4, additive).
- M-b reuses GR506: an approval citing a package gets the function's words before the trigger's.
- M-h cache per render and per client object.
- test:db after seed:packs and before the other four seeds (fully seeded stack fails pgTAP fixtures).
- Race on "Use the released package" after a newer upload: action shows "…Open the application again." not the DB's words.

## Final run on a0218f5bf
reset, seed:packs exit 0. test:db 400 files, 19,811 tests PASS. Seeds exit 0. typecheck 0, lint 0. npm test 14,982 pass, 2 fail (baseline: "expected 60321 to be 54321"; "expected 'Refusing to run: NEXT_PUBLIC_SUPABASE…' to contain 'npx supabase start'"). test:int grants 2 workers: 31 files, 361 pass. eval:grants 141 pass, 5 skipped. Build 0. Fresh reset and five seeds 0. Grant e2e 1 worker: 159 passed in 48.2 min, 0 failed. Outside the final run only: pdf.test.ts "never leaves a heading…" timed out 5,055 and 5,149 ms under load; alone 22/22.

## Concerns
- I-A partly closed: a stale record Grants.gov no longer returns; SAM.gov and California records read only by their daily sync; a second visit within 24 h. Operator can be stuck. Needs a ruling.
- Dev error page cause unproven; rerun with --trace=retain-on-failure if it recurs.
- Release page "none" state has no direct test.
- M-k risk was overstated (function_grants checks public schema only).
- Phase 4's review-round notice still says "Take the new research to go on." Left alone.
