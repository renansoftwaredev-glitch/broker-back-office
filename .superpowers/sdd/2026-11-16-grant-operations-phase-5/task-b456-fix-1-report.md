# Fix round 1 report (B4, B5, B6), builder a4f148d6c2a1c2715 (opus), 2026-11-25

Status: done. Every finding fixed except S M-5 (carry C617). Final checks in one run on tip `279ac978f`. Nothing pushed. progress.md untouched.

## Commits (a92c67127..279ac978f, 13)
1. fd54cbee6 database half: migration 20261125004300_grants_ops_bridge_fixes.sql and its pgTAP.
2. fcedd9e64 S I-2, S M-2, S M-3, S M-4, I3, I4, I5, M1, M5, M11.
3. 541db50a2 I1, I2, I6, M2, M3, M8 (notes), M12.
4. 4ed002b56 M6, M7 (My grant work); M1 and M8 on the Release page and Versions section.
5. f8d0a34d9 I2: a finding whose answer is on file but too short links "Update in <step>".
6. f28badac0 design document (B4-c, B4-k, B4-l, B4-m to B4-s, B6-c, B6-d, B6-g to B6-i), contracts C-2 1.3 and C-3 1.3.
7. a68e1a5db, 0a304c180, ed3a57208 who acts on a writing step that something stops (found by the new e2e).
8. efd0f85d1 I8 and M10: the journeys and new release-loops.spec.ts.
9. 6a00b52e1 M9 wording moved into private.grant_brief_proceed_words (pgTAP grants_p3_stage_moves test 58 forbids stage names in any function that updates an application). 4300 edited in place: this round's own migration, never pushed.
10. 91956d45e, 279ac978f two older tests updated for S M-1 and M2.

## Findings
| Finding | Done | Test that fails without it |
|---|---|---|
| S I-1 | grant_brief_submit refuses a second submit while written (22023) | pgTAP grants_ops_brief_while_writing |
| S I-2 | release note reused only when the presser recorded it; else GR516 asks | int writer-release.test.ts; e2e release-loops test 2 |
| S M-1 | grant_version_begin platform_export: owners and admins only (GR004) | pgTAP grants_ops_bridge_releases, grants_p5_versions; int ops-contract |
| S M-2 / M4 | GR506 in grant_client_approval_release(); disclosure list and grant_disclosure_record refuse a package (22023) | pgTAP grants_ops_bridge_fixes, grants_p3_services 14; unit grant-programs |
| S M-3 | e-signature of an old version refused GR504 before sending | unit grant-versions |
| S M-4 / I7 | file_name = <Grant-Slug>-client-package-v<N>.zip; fingerprint = first 12 of content_hash everywhere; statement stays p5-approval-1 | pgTAP fixes; unit version-file, approval, documents; int writer-download; e2e |
| S M-5 | carry C617 | n/a |
| I1 | closed grant while writing: one step is Withdraw on application, Strategy, Writing pages | unit guide, ops-guide; e2e release-loops test 4 |
| I2 | step is what ends it ("being checked again", "Check eligibility again" only when outdated, else what the check lists, who, link); Strategy status and Writing note use guide words | unit findings, guide, writer/guide; int writing-check (7); e2e full journey |
| I3 | withdrawn released version: "Change the text and release it again" with link | unit next-step, versions-section; e2e release-loops test 4 |
| I4 | decision compared with consumed_at, cut to the minute, DB and action | pgTAP fixes; unit grant-versions; e2e full journey |
| I5 | own words; step "Check the released package again"; never Upload | unit version-file, next-step, versions-section; e2e release-loops test 3 |
| I6 | Plan, Budget, Section, Review use same ResearchNote | unit stale-pages; e2e |
| I8 | no DB-owner write stands in for a button; release-loops.spec.ts (4 tests): B6 at internal review, pending registration (test-only trigger, dropped in test and beforeAll/afterAll), another admin, changes asked and release 2, package not checked, withdrawn version, closed grant | the specs |
| M1 | share/waiting words only at client review | unit versions-section |
| M2 | Strategy page shows application page's list; same titles | unit ops-guide, guide; e2e |
| M3 | "Something the brief rests on changed…" with true reason | unit guide; e2e |
| M5 | archived workspace own words | unit versions-section |
| M6 | releasedVersionWords names button only while it exists | unit versions-section; e2e |
| M7 | daily reminder once per package after a day; My grant work "Released packages to use" | pgTAP grants_p5_reminders, fixes; e2e |
| M8 | notes follow track; ineligible = one instruction Withdraw | unit versions-section, guide |
| M9 | at internal review the notice says send back to drafting first | pgTAP brief_while_writing; e2e |
| M10 | assertions check real values; analytics entries on different days (8, 7, 5); GR100 check back | e2e full and live journeys |
| M11 | "Client package" | unit documents |
| M12 | "1 section." and "Released" badge | unit stale-pages |

New e2e at 1280 and 390 px with axe. Screenshots in screens/ (full-, b6-, loops-).

## Decisions (cost if wrong)
- Package name built from grant title in SQL; vault label stays grant-package-N.zip (vault check constraint). Cost: one function.
- "Could answer differently" = run engine in memory under RLS, compare decision and findings signature with latest check. Cost: one set of reads per written application not Eligible.
- Who acts on a stopped writing step: when the way past the stop is not the step's own action, names Phase 3's step person (none while check runs) or "You". Cost: words.
- Missing fact words keep Phase 3's "X is missing" ("Registrations is missing" reads odd). Cost: words.
- Contracts C-2, C-3 bumped to 1.3 minor. C-2 tightens platform_export; only Phase 5's bridge calls it.
- Closed-grant test closes grant via grant_opportunity_upsert, only in the spec's last test.

## Runs on 279ac978f
- reset, seed:packs, gen:types: exit 0, no diff.
- test:db: 399 files, 19,799 tests PASS.
- seeds (demo, grants, grant-writer, grants-ops): exit 0.
- typecheck, lint: exit 0.
- npm test: 14,979 pass, 2 fail (demo-safety port, baseline).
- test:int --maxWorkers=2: 1,841 pass, 8 fail, load flakes: deadlines.test.ts (3), payments-subscriptions.test.ts (5), timeouts at 100% CPU; both pass alone 28/28.
- eval:grants: 141 pass, 5 skipped.
- build: exit 0.
- grant e2e 1 worker after fresh reset and five seeds: 159 tests; 128 pass, 7 fail, 24 did not run. Failures: writer-editor:370, writer-review:360 (axe html-has-lang on Next dev error page); grants-journey:220, grants-onboarding:66, grants-ops-journey:105 (page loads over 15 s); grants-knowledge:167 (element not found in time); grants-ops-board:82 ("failed to connect to postgres: Connection timed out"). Those 7 files rerun alone: 37/37 pass.

## Concerns
- Machine at 100% CPU from other load the whole final run.
- First pass found 3 stale tests and the test-58 rule; one run spoiled when a script stop left children; only own processes stopped.
- release-loops.spec.ts creates and drops private.e2e_release_loops_refuse and its trigger. A run killed mid-test leaves them until the next beforeAll; pgTAP function_grants could then fail.
- Screenshots spot-checked only (about 6).
