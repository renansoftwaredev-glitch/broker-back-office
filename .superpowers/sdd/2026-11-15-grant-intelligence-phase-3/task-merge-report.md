# Merge gate report: Grant Intelligence Phase 3 with origin/main

Status: DONE_WITH_CONCERNS

Branch `claude/grant-intelligence-8d6ac1`, BASE `5f000bbd8`. Nothing pushed. Supabase was local only (ports 583xx); `supabase/config.toml`
stayed skip-worktree with its local lines and was never staged (neither side's commits changed it).

## What was merged, and one thing that differs from the brief

The brief names origin/main as `d02bc7c0` (release 10.19) with newest migration `20261123103605`. When this gate ran `git fetch origin main`,
origin/main had moved to `55646c6b7` ("Merge origin/main (d02bc7c, release 10.19) into release/r10-20", pushed 2026-11-23 13:13 -0500;
`origin/release/r10-20` points at the same commit). It is d02bc7c plus 18 commits: AIO-1 Part B and its fix rounds (migrations
`20261123140000`, `140327`, `151011`, `155836`), two release chores and a revert of the engine worktree ports.

The brief's own step is `git merge --no-ff origin/main`, and the aim is the next release, so the gate merged what origin/main is now. The merge
commit says so: `Merge origin/main (55646c6, release 10.20) into the grant branch`. The newest origin/main migration is therefore
`20261123155836`, not `20261123103605`; the re-stamp target (`20261124000001` upward) is after both. The same 18 files conflicted as the
trial merge found. If the controller wanted d02bc7c exactly, `18db06b80` is the commit to redo.

## Commits (oldest first)

| Commit | Message |
| --- | --- |
| `18db06b80` | Merge origin/main (55646c6, release 10.20) into the grant branch |
| `24bbc1af1` | fix(merge): grant model calls take the AI run, its Grants job and the funding strip (AIO-1) |
| `7a9368d22` | chore(db): re-stamp the grant migrations after origin/main's newest |
| `93e56c499` | fix(merge): the shared-functions migration, and the AI job list knows Grants |
| `10658116d` | fix(grants): US spelling "license" in the database's words |
| `ebb70e851` | fix(merge): unit tests that meet both lines |
| `384cc0b24` | fix(merge): the function allow list holds the grant desk's 83 functions |
| `efa3d3bb9` | fix(merge): the grant specs open the menu's folded groups (UI-1) |
| `7af2e0e22` | fix(merge): the grant jobs read a null AI cap as none, as origin/main's Ruling EN970 means it |
| `4607efa56` | fix(merge): the research limit tests run as another agency's client (EN970) |

## Conflicts and how each was resolved (18 files)

| File | Resolution |
| --- | --- |
| `next.config.ts` | Both `outputFileTracingIncludes` sets: origin's ES-2a fonts and wasm (`/**`, `/s/**`, `/d/**`) and our `/api/grants/worker` pdfjs line, with both comments. The key is still the documented one in next 16.4.6 (`node_modules/next/dist/docs/.../output.md`). |
| `package.json` | Scripts from both (`eval:grants`, `eval:grants:live`, `seed:grants` and origin's `test:e2e:editors`). next and eslint-config-next 16.4.6 and shadcn 4.23.0 from origin; our `sax`, `yauzl`, `@types/sax`, `@types/yauzl` kept. |
| `package-lock.json` | origin's lock, then `npm install`: the lock is origin's plus our five entries (`sax`, `yauzl`, `pend`, `@types/sax`, `@types/yauzl`). node_modules has next 16.4.6. |
| `playwright.config.ts` | Same budgets on both sides; origin's comment (EN841, EN844). Our grants environment block (fake Simpler key T24-a, ports where nothing listens, `GRANT_DOCS_BASE_URL`) auto-merged. |
| `contacts/[contactId]/page.tsx` | Imports joined (`canManageBilling`, `getMemberRoles` for the Grants card; `getDemoClient`, `signedCopyTitles` from origin). The `Promise.all` keeps both `grantRead` (Grants card) and `getDemoClient` (DS-7), destructured as `grantPart, demo`. |
| `documents/[requestId]/page.tsx` | One select with both: our `signed_document_id` (the signed copy button) and origin's `signing_copies(...)` (ES-2a item 10). |
| `src/components/app-sidebar.tsx` | Our structure (menu first, `menuHome` marks only the most specific item, the grants Review and Programs counts, `grants`/`grantAdmin` in `clientMenu`) with origin's UI-1 folding (`groupOpen`, the nav cookie, `links`, `holding`, `first`, `toggle`), origin's `demoLine` in `agencyMenu`, and origin's tighter footer padding with our `footer.map(draw)`. |
| `src/components/funding/package-dialog.tsx` | origin's wrapping class (`min-w-0 [overflow-wrap:anywhere]`, F2-2b) and our `ScanChip`. |
| `src/components/funding/vault-panel.tsx` | origin's title line (`d.title ?? d.file_name`) and our scan chip line. |
| `src/lib/actions/common.ts` | Both sets of codes: ours GR001 to GR059, origin's DM005, DM006, AI001 to AI005 and `...JOB_OFF_WORDS` (`AI_JOB_OFF_*`). No code clashes; origin/main has no GR code. Nothing renumbered. |
| `src/lib/ai/step.ts` | origin's AIO-1 `ask` (under `metered(run, ...)`, `failure()` logging the API reason) with ours inside it: `effort`, and `cause` on the thrown error (`Object.assign(failure(error), { cause: error })`, the merge-notes rule; nothing logs `cause`). `runAiStructured` takes origin's required `funding` and `run`, plus our grant kinds, per-kind max tokens and `effort`; `judge` kept. |
| `src/lib/vault/files.ts` | Both: origin's `openedType` (SEC-1) and our `docx` extension. `openedType` now passes the row's MIME to `sniffType`, so a grant DOCX (zip bytes, DOCX row) opens and a zip under any other row does not. Without this a grant DOCX could not be opened from the vault dialog after the merge. |
| `tests/unit/vault/files.test.ts` | Both imports; two `openedType` cases added: a DOCX row opens as `docx`, zip bytes under a PDF row are refused. |
| `supabase/tests/access.test.sql` | Both lists: `grant_ai_runs`, `grant_research_runs` (one copy each, as the merge notes ask) and origin's `ai_runs`, `client_ai_jobs_off`, `ai_rules`. |
| `supabase/tests/rls.test.sql` | Both blocks of definer-written tables. |
| `supabase/tests/schema.test.sql` | Both lists; our last line's closing parenthesis moved to origin's last line. |
| `tests/unit/automation/describe.test.ts` | One filter with both sides' exclusions (`grants_documents`, `grants_funders`, `_es_2a_fix_1_request_lock`, `^20261123010000_c600_fix_1\.sql$`) and both comments. |
| `tests/unit/nav.test.ts` | `clientMenu` with our `grants`/`grantAdmin`, `agencyMenu` with origin's `demoLine`. |

## Semantic fixes after the merge (code that merged cleanly but broke)

- **AIO-1: every model door takes a run and the funding flag** (`24bbc1af1`). origin/main's AIO-1 makes `run` (the client's AI ledger and
  switch, `aiRun(db, door)`) and `funding` required on `runAiStructured`. The four grant callers now pass them:
  - new doors in `AI_DOORS`: `grant_documents` ("Grant document reading": extract-document), `grant_research` ("Grant funder research":
    extract-section and infer-profile), `grant_brief` ("Grant strategy briefs"); all under a new job `grants` ("Grants", shown to funding
    clients), so an owner can switch the grant desk's AI off on Settings, AI, and AI off for the client stops it (`AI_OFF`, fail closed;
    the jobs end the document or section with that code and do not retry);
  - `private.ai_job_known` gains `'grants'` (migration `20261124000209`);
  - `funding: true` for a customer's own documents (extract-document) and the strategy brief (its customer facts): EN970's strip runs first;
  - `funding: false`, listed in `funding-input.test.ts` with its reason, for funder research (extract-section, infer-profile): public official
    documents, never a client's or a customer's data;
  - the live eval script uses `scriptRun()` (added to the pinned script list);
  - the Grants.gov backend reads `SIMPLER_GRANTS_API_KEY` by name instead of taking `process.env` whole (AIO-1 fix round 2, L1).
- **Unit tests that meet both lines** (`ebb70e851`): SEC-1's dialog test mocks our scan check; B12's prompt list names the five grant kinds
  (none reads a date against today); the grant sidebar test stands in for UI-1's nav cookie.
- **Function allow list** (`384cc0b24`): origin/main's B10 test lists every public function anon or authenticated can run. Our 83 grant
  functions (all to authenticated, none to anon) are added with their definer flag and the access helper their newest body calls first.
- **The menu's folded groups in the grant specs** (`efa3d3bb9`), **the null AI cap** (`7af2e0e22`) and **the research limit tests**
  (`4607efa56`): found by the e2e run; see the e2e and AI cap sections below.

## Re-stamp map (step 3, `7a9368d22`)

origin/main's newest migration is `20261123155836`. The 128 migrations this branch added (`git diff --name-only --diff-filter=A f4ee0f35
5f000bbd8 -- supabase/migrations`, `20261114000100` to `20261115005310`) were renamed with `git mv` to `20261124` plus a time counting
seconds from 00:00:01 (`000001` to `000208`, every stamp a valid time), in the same order and with the same names after the stamp. Every
reference to an old stamp in `src`, `tests`, `scripts`, `supabase` and `docs` (561 references in 155 files, 103 of them grant migrations that name each other; among the rest `brief-sql-lists.test.ts`,
`knowledge-seed.test.ts`, `ai-rule-checking.test.ts`, the pgTAP files that name a migration, `scripts/grants-smoke.ts` and
`docs/grants/merge-notes.md`, whose short forms were fixed by hand and which now has a re-stamp note) names the new file. The build ledger
(`.superpowers`) keeps its history as written. After them come `20261124000209_grants_merge_shared_functions.sql` and
`20261124000210_grants_license_words.sql` (FR-5, merge review M-4: renamed from `20261124900000` and `20261124900001`).

| Old stamp | New stamp | Name |
| --- | --- | --- |
| 20261114000100 | 20261124000001 | grants_workspaces.sql |
| 20261114000200 | 20261124000002 | grants_documents.sql |
| 20261114000300 | 20261124000003 | grants_facts.sql |
| 20261114000400 | 20261124000004 | grants_retention.sql |
| 20261114000500 | 20261124000005 | grants_jobs.sql |
| 20261114000700 | 20261124000006 | grants_ai_runs.sql |
| 20261114000900 | 20261124000007 | grants_workspaces_fix.sql |
| 20261114001000 | 20261124000008 | grants_fact_edit_confirm.sql |
| 20261114001100 | 20261124000009 | grants_documents_upload.sql |
| 20261114001200 | 20261124000010 | grants_retention_page.sql |
| 20261114001300 | 20261124000011 | grants_opportunities.sql |
| 20261114001600 | 20261124000012 | grants_hash_content_only.sql |
| 20261114001800 | 20261124000013 | grants_sync_cron.sql |
| 20261114001810 | 20261124000014 | grants_sync_notices.sql |
| 20261114002000 | 20261124000015 | grants_applications.sql |
| 20261114002100 | 20261124000016 | grants_finder_index.sql |
| 20261114002200 | 20261124000017 | grants_review_notices.sql |
| 20261114002210 | 20261124000018 | grants_review_fix.sql |
| 20261114002300 | 20261124000019 | grants_closed_no_recheck.sql |
| 20261114002310 | 20261124000020 | grants_judgements.sql |
| 20261114002320 | 20261124000021 | grants_judgements_fix.sql |
| 20261114002400 | 20261124000022 | grants_sources_page.sql |
| 20261114002410 | 20261124000023 | grants_sources_operator.sql |
| 20261114002500 | 20261124000024 | grants_decision_safety.sql |
| 20261114002600 | 20261124000025 | grants_data_quality.sql |
| 20261114002700 | 20261124000026 | grants_security.sql |
| 20261114002800 | 20261124000027 | grants_residual.sql |
| 20261115000200 | 20261124000028 | grants_lists.sql |
| 20261115000300 | 20261124000029 | grants_sources.sql |
| 20261115000310 | 20261124000030 | grants_sources_fix.sql |
| 20261115000400 | 20261124000031 | grants_funders.sql |
| 20261115000410 | 20261124000032 | grants_funders_fix.sql |
| 20261115000500 | 20261124000033 | grants_knowledge.sql |
| 20261115000510 | 20261124000034 | grants_knowledge_fix.sql |
| 20261115000520 | 20261124000035 | grants_knowledge_fix2.sql |
| 20261115000700 | 20261124000036 | grants_fetch.sql |
| 20261115000800 | 20261124000037 | grants_knowledge_search.sql |
| 20261115000810 | 20261124000038 | grants_knowledge_search_fix.sql |
| 20261115000900 | 20261124000039 | grants_knowledge_seed.sql |
| 20261115000910 | 20261124000040 | grants_knowledge_seed_fix.sql |
| 20261115001000 | 20261124000041 | grants_awards.sql |
| 20261115001010 | 20261124000042 | grants_awards_fix.sql |
| 20261115001300 | 20261124000043 | grants_research_cron.sql |
| 20261115001310 | 20261124000044 | grants_research_cron_fix.sql |
| 20261115001320 | 20261124000045 | grants_knowledge_hardening.sql |
| 20261115001330 | 20261124000046 | grants_knowledge_hardening_fix.sql |
| 20261115001400 | 20261124000047 | grants_patterns.sql |
| 20261115001410 | 20261124000048 | grants_patterns_fix.sql |
| 20261115001500 | 20261124000049 | grants_ai_rules.sql |
| 20261115001510 | 20261124000050 | grants_ai_rules_fix.sql |
| 20261115001600 | 20261124000051 | grants_ai_rule_licence.sql |
| 20261115001610 | 20261124000052 | grants_research_fix.sql |
| 20261115001810 | 20261124000053 | grants_gate_fix.sql |
| 20261115001820 | 20261124000054 | grants_gate_fix_two.sql |
| 20261115002100 | 20261124000055 | grants_research_runs.sql |
| 20261115002110 | 20261124000056 | grants_research_runs_fix.sql |
| 20261115002200 | 20261124000057 | grants_profiles.sql |
| 20261115002210 | 20261124000058 | grants_profiles_fix.sql |
| 20261115002220 | 20261124000059 | grants_profiles_lock.sql |
| 20261115002300 | 20261124000100 | grants_research_notice.sql |
| 20261115002310 | 20261124000101 | grants_research_notice_fix.sql |
| 20261115002330 | 20261124000102 | grants_delete_cascade_fix.sql |
| 20261115002400 | 20261124000103 | grants_profile_assembly.sql |
| 20261115002410 | 20261124000104 | grants_infer_fix.sql |
| 20261115002420 | 20261124000105 | grants_infer_attempts.sql |
| 20261115002500 | 20261124000106 | grants_drafted_rules.sql |
| 20261115002510 | 20261124000107 | grants_drafted_rules_fix.sql |
| 20261115002520 | 20261124000108 | grants_drafted_rules_origin.sql |
| 20261115002600 | 20261124000109 | grants_research_waiting_notice.sql |
| 20261115002610 | 20261124000110 | grants_drafted_rules_reopen.sql |
| 20261115002810 | 20261124000111 | grants_approval_integrity.sql |
| 20261115002820 | 20261124000112 | grants_approval_integrity_fix.sql |
| 20261115002830 | 20261124000113 | grants_quote_rule.sql |
| 20261115002840 | 20261124000114 | grants_quote_rule_fix.sql |
| 20261115002850 | 20261124000115 | grants_number_runs.sql |
| 20261115002860 | 20261124000116 | grants_number_run_edges.sql |
| 20261115002870 | 20261124000117 | grants_delete_paths_fix.sql |
| 20261115002880 | 20261124000118 | grants_licence_approval.sql |
| 20261115002900 | 20261124000119 | grants_briefs.sql |
| 20261115002910 | 20261124000120 | grants_briefs_fix.sql |
| 20261115002920 | 20261124000121 | grants_briefs_fix_two.sql |
| 20261115003100 | 20261124000122 | grants_assessments.sql |
| 20261115003200 | 20261124000123 | grants_staleness.sql |
| 20261115003210 | 20261124000124 | grants_ai_gate_fix.sql |
| 20261115003300 | 20261124000125 | grants_stage_moves.sql |
| 20261115003310 | 20261124000126 | grants_stage_moves_fix.sql |
| 20261115003410 | 20261124000127 | grants_banned_words_rates.sql |
| 20261115003420 | 20261124000128 | grants_banned_words_narrow.sql |
| 20261115003500 | 20261124000129 | grants_brief_cap_notice.sql |
| 20261115003700 | 20261124000130 | grants_claim_numbers.sql |
| 20261115003800 | 20261124000131 | grants_review_counts.sql |
| 20261115003900 | 20261124000132 | grants_consents.sql |
| 20261115003910 | 20261124000133 | grants_consents_fix.sql |
| 20261115004200 | 20261124000134 | grants_gate_fix_one.sql |
| 20261115004205 | 20261124000135 | grants_gate_fix_one_b.sql |
| 20261115004210 | 20261124000136 | grants_gate_fix_two.sql |
| 20261115004220 | 20261124000137 | grants_gate_fix_three.sql |
| 20261115004225 | 20261124000138 | grants_gate_fix_three_b.sql |
| 20261115004230 | 20261124000139 | grants_gate_fix_five.sql |
| 20261115004235 | 20261124000140 | grants_gate_fix_six.sql |
| 20261115004240 | 20261124000141 | grants_gate_fix_seven.sql |
| 20261115004300 | 20261124000142 | grants_programs.sql |
| 20261115004310 | 20261124000143 | grants_programs_fix.sql |
| 20261115004350 | 20261124000144 | grants_program_review.sql |
| 20261115004360 | 20261124000145 | grants_program_review_fix.sql |
| 20261115004400 | 20261124000146 | grants_program_count.sql |
| 20261115004410 | 20261124000147 | grants_programs_fix_two.sql |
| 20261115004420 | 20261124000148 | grants_programs_fix_three.sql |
| 20261115004500 | 20261124000149 | grants_ca_portal.sql |
| 20261115004510 | 20261124000150 | grants_ca_portal_fix.sql |
| 20261115004600 | 20261124000151 | grants_coverage.sql |
| 20261115004610 | 20261124000152 | grants_coverage_fix.sql |
| 20261115004620 | 20261124000153 | grants_coverage_fix_two.sql |
| 20261115004700 | 20261124000154 | grants_services.sql |
| 20261115004710 | 20261124000155 | grants_services_fix.sql |
| 20261115004900 | 20261124000156 | grants_watch.sql |
| 20261115004910 | 20261124000157 | grants_watch_fix.sql |
| 20261115005000 | 20261124000158 | grants_watch_cron.sql |
| 20261115005010 | 20261124000159 | grants_watch_cron_fix.sql |
| 20261115005020 | 20261124000200 | grants_gate_3d_fixes.sql |
| 20261115005030 | 20261124000201 | grants_gate_3d_fixes_2.sql |
| 20261115005100 | 20261124000202 | grants_handoff.sql |
| 20261115005110 | 20261124000203 | grants_handoff_fix.sql |
| 20261115005120 | 20261124000204 | grants_handoff_fix_2.sql |
| 20261115005200 | 20261124000205 | grants_final_fixes.sql |
| 20261115005210 | 20261124000206 | grants_final_fixes_2.sql |
| 20261115005300 | 20261124000207 | grants_security_fixes.sql |
| 20261115005310 | 20261124000208 | grants_security_fixes_2.sql |

## Shared functions (step 4)

Compared every `create [or replace] function` (and `alter table`, `create policy`, `create trigger`) in origin/main's migrations added since
f4ee0f35 (79 files) with the grant migrations (now `20261124*`). Result: no function, table, check, policy or trigger is defined or altered
by both lines.

- `vault_dispose_due`, `signing_written_sweep`, `vault_document_company_kept`, `purge_deleted_clients`, `vault_document_begin`, `vault_open`,
  `grant_document_protected`: origin/main has not re-created any of them since f4ee0f35, so our newest bodies (which started from main's
  bodies before the fork) already hold everything; nothing to add. The `set constraints ... immediate` lines of `signing_written_sweep`
  stay (pgTAP `grants_p3_delete_paths` passes).
- The `vault_access_log` reason and machine-read checks: origin/main only inserts rows without a reason (`'upload'`, two new definers); our
  checks still accept them (test:db and test:int pass).
- `private.sensitive_kind` and `private.reject_sensitive`: origin/main calls them in new code and adds `reject_sensitive` triggers on new
  columns, but redefines neither, so `private.grant_sensitive_kind` stays their twin as the merge notes require.
- `tasks.description` (ours, guarded by `reject_sensitive`): origin/main's new task inserts do not set it.
- One function changes for the merge itself: `private.ai_job_known` (origin/main's newest body, `20261123080644`) gains `'grants'`.

`20261124000209_grants_merge_shared_functions.sql` records the comparison and holds that one function, with its language, volatility,
`search_path ''` and revoke as before.

## "License" in SQL-made words (step 4b)

`20261124000210_grants_license_words.sql` re-creates the nine functions of task-license-report.md, each whole from its newest body after the
re-stamp, with its security setting, `search_path ''` and its newest revoke and grant lines. A build script asserted each replacement's
count and a diff showed only these lines changed:

| Function (newest body) | Words changed |
| --- | --- |
| `grant_knowledge_item_add` (`20261124000207`) | its 22023 refusal; the notification "waiting for license review" |
| `grant_knowledge_item_review` (`20261124000142`) | five refusals (GR032 three times, three 22023) |
| `grant_knowledge_playbook_save` (`20261124000208`) | GR032 refusal |
| `grant_knowledge_version_save` (`20261124000053`) | GR032 refusal |
| `private.grant_knowledge_seed` (`20261124000039`) | the notification "New shared documents are waiting for license review" (`create function` became `create or replace`) |
| `private.grant_research_daily` (`20261124000141`) | the notification "its source document's license has ended" |
| `private.grant_ai_rule_cite` (`20261124000054`) | GR032 refusal, twice |
| `grant_profile_save` (`20261124000111`) | GR032 refusal |
| `grant_profile_item_add` (`20261124000135`) | GR032 refusal |

The licensed database's reason row reads `No license` (an `update` of the seeded row; no code compares it). Left as they were: the enum
value `open_licence`, the reason key `licence_ended`, the notification key `grant_ai_rule_licence:`, the internal marker `'licence'` in
`grant_profile_save`, every `licence_*` column and comment. Updated to match: pgTAP `grants_p3_ai_rule_licence`, `_gate_fix_three`,
`_knowledge`, `_knowledge_seed`, `_programs`, `_sources`; unit `ai-rule-checking` (now reads the new migration), `sources-page`,
`setup-steps`; e2e `grants-finder`, `-knowledge`, `-research` (a comment), `-sources`; and the setup step's text in `setup-steps.ts` and
`docs/grants/setup.md` ("Unavailable: no license"), which quote the reason.

## Types (step 5)

`npx supabase db reset` (local), then `npm run gen:types`: `src/lib/database.types.ts` came out identical to the merged file (git had
merged both sides' types cleanly), so there was nothing to commit. Seeds after every reset: `seed:packs` (14 packs), `demo:seed`,
`seed:grants` (7 grant fixtures and the funder research fixtures).

## Runs

From a clean local reset and the three seeds, one at a time (the machine was loaded: other worktrees' sessions ran their own test suites and
Playwright the whole time).

| Run | Result |
| --- | --- |
| typecheck (`NODE_OPTIONS=--max-old-space-size=8192`, `next typegen && tsc`) | 0 errors, after the last code commit |
| lint (`eslint`) | clean, after the last commit |
| `npm test` | first run 13,779 passed, 6 failed: 4 were the merge's (fixed in `ebb70e851`), 2 the demo-safety baseline. Second run 13,780 passed, 5 failed: the 2 demo-safety tests and 3 that timed out under load (`admin-client-guard`, `message-words-guard`, `outreach/jobs`), which pass alone (3 files, 62 tests). After the AI cap fix, `tests/unit/grants`: 1,993 of 1,994 passed, the one (`sam-listings`) passes alone (78 tests). |
| `npm run test:db` | first run 363 files, 17,640 tests, 1 failed (`function_grants` test 1, fixed in `384cc0b24`); after a fresh reset and the seeds: 363 files, 17,640 tests, PASS |
| `npm run test:int -- --maxWorkers=1` | 155 files, 1,702 tests passed. After the AI cap fix, the grants integration files again: 17 files, 229 tests passed |
| `npm run eval:grants` | 1 file passed, 5 skipped; 92 tests passed, 5 skipped (the same as before the merge) |

## e2e (step 7), one worker, `ANTHROPIC_MOCK_PORT=4792 OFFICIAL_DOCS_MOCK_PORT=4788 RESEND_MOCK_PORT=4796`

Specs: every `tests/e2e/grants-*.spec.ts` (17 files), plus the conflicted pages' specs: `clients-contacts` (contact page), `signing` (the
signing request page under documents), `navigation` and `design` (the sidebar), `vault` (the funding vault panel and package dialog), and
`loading` (one of the three overlay tests). The full suite was not run and the e2e lock was not touched.

1. First run (157 tests): stopped after 38, when the grant specs failed on menu links. Cause: origin/main's UI-1 folds a funding client's
   menu to the group holding the page, so `Grant customers`, `Coverage` and the Customers group's links were hidden. Fixed in `efa3d3bb9`
   (`openMenu` before each such step, 16 places in 10 specs).
2. Second run (199 tests, design and loading whole, since `design.spec.ts:375` needs the serial tests before it): 167 passed, 4 failed,
   28 did not run (the serial tests after each failure); 38.0 minutes.
   - `grants-research.spec.ts:563` (the limit back, research still paused): a real merge bug, the null AI cap (below), fixed in `7af2e0e22`.
   - `design.spec.ts:338` and `vault.spec.ts:155` (a link click whose page did not arrive in 15 s) and `grants-sources.spec.ts:172` (a
     server action's response past the 90 s test budget): load timing; each passed in the rerun.
3. Rerun of the four files (69 tests): 62 passed, 1 failed, 6 did not run. The failure, `grants-research.spec.ts:520`, came from the cap
   fix: the spec makes the suite's agency the platform's (our own agency) for its AI rule test, and our own agency's clients now have no cap,
   so the limit test's research ran. Fixed in the spec (`4607efa56`): the two limit tests run as another agency's client.
4. `grants-research.spec.ts` alone: 15 passed.

So every test of the run has passed in its latest run: the grant specs, contacts, signing, navigation, vault, design and loading.

**Next.js 16.4.6:** the webServer never stopped on the upgrade notice in any of the four runs (no rerun was needed, and `next upgrade` was
never run). The three overlay tests pass: `design.spec.ts:375` (in the design rerun, whole file passed), `loading.spec.ts:100` and
`navigation.spec.ts:47` (second run).

## The AI cap bug the e2e run found

origin/main's F2-P (Ruling EN970) made `ai_step_facts` answer `cap_cents: null` for a client of our own agency: no monthly cap. The grant
jobs read the cap as `limit?.cap_cents ?? 0`, so null became $0 and every grant document, research section, funder profile and strategy
brief of our own agency's clients would have stopped at the limit before any call. `capAllows` now treats null as no cap, and `capCentsOf`
reads the facts as `statement-server.ts` does (a cap the read did not return stays $0, fail closed). Unit cases are in `reserve.test.ts`.

## Failures already red on origin/main

- `tests/unit/scripts/demo-safety.test.ts`, 2 tests (ruling P5-b): they read this worktree's `supabase/config.toml`, whose API port is the
  local 58321, and expect 54321 and the default stack's start words. The merge did not touch the script or the test; origin/main's
  `91b9ab762` (the revert of the engine ports) shows the test is tied to the default ports. Not fixed.
- No other failure was red on origin/main; every other one above was caused by the merge and is fixed, or was load timing that passed when
  run again.

## What Phases 4 and 5 must do after this re-stamp

Neither worktree was touched; this is read from their branch refs only.

**Phase 4** (`claude/grant-writer-p4`, `c1aaf6bbe`, merge-base with BASE `91d9248b2`): it holds all 128 Phase 1 to 3 migrations under the old
names (`20261114000100` to `20261115005310`) and its own 23 migrations `20261120000100` to `20261120003400`.
1. Take this branch (merge, as this gate did). The renames come with it; keep no copy under an old name, or every grant migration runs twice.
2. Re-stamp its own migrations after `20261124000211` (FR-5's last), keeping their order, and before Phase 5's first (`20261125000100`) if Phase 5 is to
   build on Phase 4, for example `20261124000300` upward. Update every reference to the old stamps (grep each one).
3. FR-1's migrations are now `20261124000205` and `20261124000206` (were `20261115005200`, `005210`); the security fixes `000207`, `000208`.
4. origin/main's AIO-1 now binds every model call: a writer call through `runAiStructured` needs `run: aiRun(db, "<door>")` with a door
   added to `AI_DOORS` and `AI_DOOR_JOBS` under the `grants` job, and `funding: true` when its input holds customer facts (a literal false
   needs a row in `funding-input.test.ts` with its reason); its kind needs a row in `tests/unit/ai/run.test.ts` PROMPTS (B12, whether it
   reads today's date); `process.env` only by named entry; no new SDK import outside `step.ts`.
5. Every new public function granted to anon or authenticated needs a row in `supabase/tests/function_grants.test.sql` (its definer flag
   and the access helper it calls first).
6. A spec that uses a menu link in a group other than the page's calls `openMenu(page)` first (UI-1 folds a funding client's menu); a unit
   test that renders the (app) layout mocks `next/headers` cookies.
7. Codes: GR060 onward, words in `CODE_MESSAGES` (origin/main added AI001 to AI005, DM005, DM006 and `AI_JOB_OFF_*`; none clash).
8. Its access.test.sql copy of the `grant_research_runs` lines (sync S1) must collapse into this branch's one copy.

**Phase 5** (`claude/grant-operations-p5`, `a5380691e`, merge-base with BASE `94131345c`): it holds only the 27 Phase 1 and 2 migrations
under old names (through `20261114002800_grants_residual.sql`) and its own 25 migrations `20261125000100` to `20261125002000`.
1. When it takes Phases 3 and 4, take this branch's names; keep no old-name copy.
2. Its own stamps (`20261125*`) already run after `20261124000211`, and after Phase 4 if Phase 4 re-stamps into `20261124*` as above.
   If Phase 4 lands later than `20261125000100`, Phase 5 moves its migrations after Phase 4's.
3. Points 4 to 7 of Phase 4 apply to it too (AIO-1 runs for any model call, the function allow list, `openMenu`, the nav cookie mock).
4. P5's two demo-safety unit tests stay red on any stack whose API port is not 54321 (ruling P5-b).

## Concerns for the controller and the owner

1. **The merged commit is 55646c6 (release 10.20's line), not d02bc7c.** origin/main moved 18 commits while the brief was written. The
   merge message names what was merged. Redo `18db06b80` if d02bc7c exactly was meant.
2. **EN970's strip now runs on a customer's grant documents and on the strategy brief** (`funding: true`). It removes, before the model
   reads them: full dates in a year someone of working age was born in (a founding date such as "June 1, 2004"), runs of 8 or more digits
   (an EIN, a phone number, a fiscal-year range such as "2026–2027"), and lines that read as a bank statement; it also folds dashes and
   Unicode forms. A fact that quotes a removed part no longer matches the page and is dropped as unsupported (fail closed, never invented).
   Funder research (public official documents) is read word for word: `funding: false`, listed in `funding-input.test.ts` as "never a
   client's or a customer's data". The owner should confirm both choices; they are policy, not mechanics.
3. **A new AI job, "Grants"**, appears on Settings, AI for every funding client (the job list's `shown: "funding"`), also for one without the
   grant desk module. Turning it off stops the grant desk's model calls for that client (`AI_JOB_OFF_GRANTS`); AI off for the client stops
   them too (`AI_OFF`). Its words: "Reads a customer's grant documents and funders' official documents, and drafts strategy briefs for staff
   to check."
4. **Our own agency's clients now have no monthly AI cap for grant work** (EN970, as every other door already had). Before the fix they would
   have had no grant AI at all.
5. **The function allow list's 83 reasons** were read from each function's newest body by its first access helper (and the second where it
   narrows who may change), not from a line-by-line security review.
6. **GR044's words contain "winning"**: "Remove the promise or the odds. We never promise an award or state a chance of winning." This is
   Phase 3's text (staff see it as a refusal), not the merge's; the client-facing words rule bans the word, so it may need new words.
7. **The full e2e suite was not run** (the controller runs it). Specs outside this gate's list that click a funding client's menu links
   outside the page's group would meet the same UI-1 folding; origin/main's own specs mostly go by address.
8. **Not committed:** this report (the ledger is the controller's). `progress.md` was not touched by this gate; its uncommitted lines are the
   controller's session notes. `src/lib/database.types.ts` shows as modified only by its line endings (`gen:types` wrote LF); its content equals HEAD.
9. **Local stack:** started by this gate (ports 583xx) and stopped at the end. `supabase/config.toml` kept its local lines and its
   skip-worktree flag.
