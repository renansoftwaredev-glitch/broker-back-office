# SDD ledger — plan: docs/superpowers/plans/2026-11-16-grant-writer-phase-4.md

Grant writer Phase 4: progress ledger.

What is actually built and tested (F6). The spec and plan describe targets; this file records facts.

- Spec: `docs/superpowers/specs/2026-11-16-grant-writer-phase-4-design.md`
- Contract: `docs/superpowers/specs/2026-11-16-grant-writer-phase-4-contract.md`
- Plan: `docs/superpowers/plans/2026-11-16-grant-writer-phase-4.md`

## 2026-11-16

- Worktree `.claude/worktrees/grant-writer-p4`, branch `claude/grant-writer-p4`, created from `049081f5` (Phase 3 ledger through Task 14, the last commit whose task had passed review). Phase 3's Task 15 (`23152296`) was in fix round 1 at the time, so it is not in the base; sync S1 brings it in.
- Ports reserved for this worktree: Supabase API 59321, DB 59322, shadow 59320, Studio 59323, Inbucket 59324, analytics 59327, pooler 59329; app 3590. Checked free against every worktree's `supabase/config.toml` (543xx, 553xx, 563xx, 573xx, 583xx in use) and `netstat` (nothing on 5932x or 3590). No stack started.
- Reservations sent to the Phase 3 session (message queued, not yet confirmed read): migrations `2026112000NNNN_grants_writer_<topic>.sql`; error codes GR100-GR149; `grant_jobs_kind_check` re-created later as Phase 3's full list plus `watch_page` plus Phase 4's four kinds; sync points S1 (Task 15), S2 (Gate 3C), S3 (Task 51).
- Stage 1 deliverables written: spec, contract, plan. No code, no migration, no test run. No `npm install` in this worktree yet.
- Found Phase 5 (session local_309f1484, branch `claude/grant-operations-p5`, commit 287e2713) with contracts v1.0 (`docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md`, read-only). Phase 5 had already adopted Phase 4's reservations (20261120, GR100-GR149) and records Phase 3 at GR029-GR099. Reconciled the Phase 4 docs with C-1 and C-2 (commit a6f14cc1): Phase 4 now ends at `client_review` ("Release to the client", owner or admin); `client_review` to `ready_to_submit` is Phase 5's; the client package is stored once as a `platform_export` grant document (never read for facts, Phase 4 trigger) so Phase 5 can register those bytes; `registerVersion` is wired by Phase 5's bridge because Phase 5 merges last. Acknowledgement and two requests (R-a: Phase 4 owns `client_review` to `drafting`; R-b: Phase 4 never writes `prep_track`) are in contract §12. Request A4 to Phase 3 (list `platform_export` in its never-read rule) is in contract §8.3.
- Docker project id for this worktree: `AI_CRM_Platform_GrantWriter`.
- Status at stage 1: waiting for Renan's review and approval of the plan.

## 2026-11-17: build go-ahead

- Go-ahead (03:4xZ): the starting session relayed Renan's words, "have all sessions just create what they need to and build using their best judgement on how to do things. I will look at all of it when i wake up". Building now without an approval stop; open owner questions take the spec §22 defaults, recorded as changeable. Still binding: no push, merge, deploy, staging or main; Phase 3 code is not ours; fixtures never submission-ready; machine and lock rules.
- Coordination settled: Phase 3 confirms GR up to GR048 (stays below GR100) and its post-Task-2 list values (`watch_page` held, `reviewer_feedback` Task 39, `vault_access_log.reason` `grant_page_read` near Task 51). Phase 5 at 20261125, GR500-GR599, 603xx/3600. Phase 4 keeps 20261120, GR100-GR149, 593xx/3590.
- Setup: `supabase/config.toml` set to 593xx, app 3590, project id `AI_CRM_Platform_GrantWriter`, marked `skip-worktree` (never committed).
- Ruling R0-a: `npm ci` runs without the e2e lock — the task's machine rules and Phase 5 C-7 lock only full e2e, `supabase start`, `test:db` and `test:int`; the plan's stricter line copied Phase 3's — cost if wrong: one install's disk load beside another session's run.
- The lock has named "release-1 R10.7 s01-npm-ci 2026-11-16T23:37:42Z" for 4 h (release-1 node_modules last written 18:42Z); asked the starting session whether it is stale. Not removed: not ours.
- Ruling R0-b: while the lock blocks the database, run the pure tasks first, in this order: 2, 5, 8, 16, 19, 20; then the database tasks from 1 in plan order once the stack can start — cost if wrong: none, these tasks share no files with the database tasks except types they define.
- Ruling R0-c: Task 3's seed helpers are in `scripts/seed-grants-fixtures.ts` (`npm run seed:grants`); the plan's `scripts/seed-grants.ts` is a slip — cost if wrong: none.
- Ruling R0-d: every task that adds a table also appends it to the table lists of `supabase/tests/rls.test.sql` and `schema.test.sql` in a `-- Phase 4` block (Phase 5 C-6) — cost if wrong: a failing schema test the task would catch anyway.

- Phase 5 accepted R-a and R-b; its contracts are v1.1. `registerVersion` on Phase 4's release is Phase 5's bridge B4 (`export_ref` → `grant_exports.id`); a version from Phase 4's release counts as approved inside the agency (no second internal approval). Phase 4 builds against v1.1.
- The lock owner (starting session) says the lock is live (its Release 10.7 gate, 1 to 2 more hours) and serializes full e2e runs only; Phase 4 may `supabase start`, `db reset --local`, run `test:db`, unit tests, typecheck and lint on its own stack. Ruling R0-e: the plan's Global Constraints line that also locks `supabase start`, `npm ci`, full `test:int` and full `test:db` is relaxed to the owner's rule: only full e2e takes the lock; integration never runs beside our own e2e; fewer workers while another gate runs — cost if wrong: a slower run on a loaded machine. Ruling R0-b's order stays (pure tasks already queued), and database tasks follow from Task 1.
- Stack up on 593xx (`npx supabase start`, every migration through `20261115001410` applied, exit 0). This worktree's own `.env.local` written by a script from `supabase status` plus fresh random secrets (no third-party key; never read back, git-ignored).
- Task 2: BASE 7b7b8618, implementer dispatched (opus).
- Task 2: implementer DONE_WITH_CONCERNS, commit bf39416f; writer unit 67/67, typecheck, lint. Full `npm test`: 3 failures outside the task (2 P5 demo-safety baselines; the pgtap-guard check on Phase 3's `grants_p3_patterns.test.sql`, a file in the base). Concerns: view types follow P3 Task 35 (quote and page inside `citation`); instruction items get `value: { name }` and budget-rule `kind` is free text (neither defined by Phase 3); `guidance.examples` become `section` refs with `usable_for = document`; contract §4's "stripped with a logged code" not built (strict everywhere); extra guards tied to G2, G5, G6 and §3.
- Ruling T2-a: `guidance.examples` are `section` refs with `usable_for = document`; contract §5.1 gets that row after the review — cost if wrong: a rename in refs.ts.
- Ruling T2-b: strict everywhere; an unknown field is a failed parse, so the input is blocked with GR100 (fail safe); contract §4's "stripped in production" line is replaced after the review — cost if wrong: a Phase 3 additive field blocks writing until the schema adds it (one line).
- Ruling T2-c: instruction `value: { name }` and free-text budget-rule `kind` stand; both go to the Phase 3 session as contract requests A5 and A6 at the next sync — cost if wrong: an adapter mapping at S3.
- Baseline B1: unit `pgtap-guard` fails on Phase 3's `grants_p3_patterns.test.sql` at this base; not ours.
- Task 2: review dispatched (opus).
- Task 2 review (opus): spec ✅ (⚠️ Phase 3 shapes confirmable only at S3), quality Needs fixes; 0 C, 1 I (I-1 `clientConfirmed` default hides a field Phase 3 lacks; objectives claims silently `basis_only` on live data), 9 Minor.
- Ruling T2-d: objectives claims (any claim_type but missing_evidence) are `plan` refs because P3 §13.3 approval as Proceed requires the client's objectives sign-off and Phase 4 only gets Proceed packets (G1); `clientConfirmed` removed; positioning follows claim_type; spec §8's row is reworded after the round — cost if wrong: a plan sentence cites an objective the client never saw, which Phase 3's approval guard already prevents.
- Task 2: minor (deferred): M1 extras header stricter than `grant_opportunities` columns; M2 section ref hash text differs from contract §5.2 wording; M3 `filters`/`numbers` records uncapped; M4 unknown-claim_type test hits a literal field only; M5 fixture pattern values differ from `awards/patterns.ts` keys; M6 fixtures README overstates the `recorded` check; M7 `claimUse` precedence untested; M8 parse issue strings can carry provider key names; M9 the third unit failure (pgtap-guard on Phase 3's file) is baseline B1, confirmed by a separate run; `sam-listings` 0-based test timed out at 5.4 s under load (flake).
- Task 2: fix round 1 sent (resumed implementer).
- Task 2: fix round 1/5 (1 addressed, 0 open; commits bf39416f..f62a20bb); writer unit 68/68. Implementer kept an objectives `historical_pattern` claim `basis_only` (spec §8: a narrative never cites a pattern), pinned by a test. Re-review (sonnet): I-1 ADDRESSED, no new breakage. Spec §8 row and contract §4, §5.1 updated for T2-a, T2-b, T2-d.
- Task 2: complete (commits 7b7b8618..f62a20bb, review clean).
- Ruling R0-f: the stack is up, so the build follows plan order from Task 1 (Task 2 done); R0-b's pure-first order is withdrawn — cost if wrong: none.
- Task 1: BASE 7f96e42c, implementer dispatched (opus).
- Task 1: implementer DONE_WITH_CONCERNS, commit 0bb07dc4; pgTAP lists 49, writer and error-code unit 145/145, typecheck, lint; full test:db 271 files, 2 failures: `funding_f1_hq` #47 (baseline) and Phase 3's `grants_p3_lists.test.sql` #7 "watch_page is refused" (real: the literal list included `watch_page`). Concerns: `GRANT_DOC_KINDS` unchanged per T1-a; two lines added to `supabase/tests/access.test.sql`.
- Ruling T1-b: both closed-list checks are re-created as the union of the values standing when the migration runs plus Phase 4's own (a DO block over `pg_get_constraintdef`, failing loudly on an empty parse); Phase 4 never adds `watch_page` or `reviewer_feedback` itself, and merge order keeps Phase 3's values — cost if wrong: a parse that misreads a changed constraint format, caught by the pgTAP that every Phase 3 value is still accepted.
- Ruling T1-c: `supabase/tests/access.test.sql` joins the shared append-only test files (contract §11) — cost if wrong: none.
- Task 1: fix (pre-review) sent for T1-b (resumed implementer).
- Task 1: T1-b fix commit 4889c708 (migration edited in place, not a `_fix` file, since nothing has merged it); lists pgTAP P3+P4 57 pass; full test:db 271 files, 1 failure (baseline #47). Note for the S2/S3 merge: the two "refused at this base" assertions (`watch_page`, `reviewer_feedback`) flip once Phase 3's migrations add them. Review dispatched (opus).
- Task 1 review (opus): spec ❌ (I1 `application_id` plain bigint although `grant_applications` has `unique (workspace_id, id)`), quality Needs fixes; 0 C, 1 I, 3 Minor. Reviewer's merge risk: a Phase 3 migration that re-creates a kind check literally after ours would drop Phase 4's kinds (merge order puts ours last; the S2/S3 sync runs the full lists test).
- Ruling T1-d: drop the two "refused at this base" assertions (Phase 3's tests own those values) — cost if wrong: none.
- Task 1: minor (deferred): M1 in-line edits on lines Phase 3 also edits (`step.ts` kind union and max-token ternary, `queue.ts`), a textual merge conflict at sync; M2 the max-token branch for writer kinds is untested; M3 two document-kind lists outside spec §7.4 do not know `platform_export` (retention policy lists in `20261114000400_grants_retention.sql`; Task 22 decides).
- Task 1: fix round 1 sent (resumed implementer).
- Task 1: fix round 1/5 (2 addressed, 0 open; commits 4889c708..4f34834f); lists P3+P4, access, schema, rls pgTAP pass (94 + 112). Re-review (sonnet): I1 and T1-d ADDRESSED, no new breakage.
- Task 1: complete (commits 7f96e42c..4f34834f, review clean).
- Task 3: BASE 39bcc305, implementer dispatched (opus).
- Task 3: implementer DONE_WITH_CONCERNS, commit 316aaefb; pgTAP inputs 51/51, rls/schema/access 150/150, unit 3/3, integration 4/4, typecheck, lint; full test:db: `grants_judgements` 25 and 27 failed, pass alone (load flake); #47 passed. Concerns: the refs equality check moved from pgTAP to the integration test (a temp table does not reach the `supabase test db` session); `grant_json_canonical` speed near 2 MB untested; seed default target is the demo funding client (integration passes `--client`); seeded applications get no events row; the GR008 guard reuses `private.grant_opportunity_origin_guard`; the take writes no audit row while it always raises GR120. Review dispatched (opus).
- Task 3 review (opus): spec ✅ (the moved equality check accepted), quality Approved; 0 C, 0 I, 8 Minor. Only the seed path writes inputs; every key is workspace-bound; SQL walk equals `refsOf` on JS-serialized input.
- Task 3: minor (deferred): M1 walk/hash parity relies on JS-serialized jsonb (Task 26's take must store the parsed input re-serialized); M2 size check runs after the canonical walk; M3 `fixtureSource` throws on a bad file; M4 the import guard is shallower than contract §9; M5 `superseded_by` bound to the workspace, not the application; M6 no pgTAP case pins the composite keys; M7 local-SQL runner copied from the existing seed; M8 the seed's live-data guard checks the grant's origin only.
- Task 3: complete (commits 39bcc305..316aaefb, review clean).
- Task 4: BASE cbea923b, implementer dispatched (sonnet).
- Task 4: implementer DONE, commit 5e9b5bd2; proposals pgTAP 50/50, unit 8/8, typecheck, lint; first full test:db failed `schema.test.sql` #28 (foreign key without covering index), fixed by an index, then schema, rls, access, proposals green (full suite not rerun). Concerns: the `outside` refusal is tested by adding the column inside the rolled-back test transaction; one code (22023) for three refusals in the stage move. Review dispatched (sonnet).
- Task 4 review (sonnet): spec ✅, quality Approved; 0 C, 0 I, 4 Minor.
- Task 4: minor (deferred): M1 the single 22023 message says "note too short" when the note was refused as sensitive (Task 23 re-creates the move: give each refusal its own words); M2 move tests cover only `internal_review` → `drafting` (no `client_review`, >500-character note, sensitive note or audit-row case); M3 start tested on fixture inputs only (live `data_origin` copy unasserted; Task 23's live rows cover it); M4 the move does not require a proposal.
- Task 4: complete (commits cbea923b..5e9b5bd2, review clean).
- Task 5: BASE 3fcdd651, implementer dispatched (sonnet).
- Task 5: implementer DONE, commit 578bc9cf; skeleton 11/11, writer unit 87/87, typecheck, lint; no separate RED run recorded. Concerns: a criterion's name is the text before its colon (or the whole text), matched to a section title under `fold` or contained in the section's instruction text; a second limit on one section was dropped silently.
- Ruling T5-a: a second limit on one section goes to `handChecks` with reason `second_limit`; nothing is dropped silently — cost if wrong: one more hand check for the operator.
- Task 5: T5-a commit ec9212d7, writer unit 88/88. Review (sonnet): spec ✅ (no invented section), quality Needs fixes; 0 C, 3 I (I-1 bare substring criterion match, one criterion in several sections; I-2 parent and children both in the budget split; I-3 tests do not pin the mapping), 7 Minor.
- Ruling T5-b: an exact title match wins; a criterion matching two or more sections' instruction text goes to `unplacedCriteria`; budgets split over leaf criteria only — cost if wrong: the operator places a few more criteria by hand.
- Task 5: fix round 1 sent (resumed implementer).
- Task 5: fix round 1/5 (3 addressed, 0 open; commits ec9212d7..97375f83); writer unit 94/94. Re-review (sonnet): all ADDRESSED, no new breakage.
- Task 5: minor (deferred): M1 `skeleton.ts` and its test start with a BOM and a mojibake "Â§" comment; M2 an orphan child criterion (parent missing) is neither top-level nor mapped; M3 criteria-only titles can be up to 600 characters; M4 a `page_limit` with a null number is labelled `unknown_unit`; M5 duplicate instruction titles give exact-equality limit matches to the first; M6 partly published points split equally (spec §9.3 says equally only when none are published); M7 float shares can floor one unit low; M8 no RED run recorded; the long-title slug cut has no test.
- Task 5: complete (commits 3fcdd651..97375f83, review clean).
- Task 6: BASE ddcd5a93, implementer dispatched (opus).
- Task 6: implementer DONE_WITH_CONCERNS, commit af16c4fe; pgTAP plan 61/61; full test:db 274 files, 14,649 tests, all pass (#47 too); writer unit 103/103; integration 5/5; typecheck, lint; full `npm test` only baselines. Extra choices: `grant_plan_notes_request` SQL writer; section columns `notes_requested_by`, `notes_requested_at`, `notes_error`; a partial-failure notice; `word_budget` jsonb; `grant_plan_save` gains `p_unplaced`; `writer/draft/words.ts` created early with Task 8's interface; `wordBudgetOf` extracted; edits in `grants_p4_lists.test.sql`, `kinds.test.ts`, `admin-client-guard.test.ts`. Risks: GR044 on staff notes only in the action; a job that fails its last attempt before a run row leaves the section "requested"; `grant_writing_runs.proposal_id` still has no foreign key (Task 4 did not add it). Review dispatched (opus).
- Task 6 review (opus): spec ✅, quality Needs fixes; 0 C, 1 I (I1 a request failing before notes save stays open forever and silences the notice; extract-document's last-try cleanup T7-m was left out), 10 Minor; ⚠️ stage and `prep_track` checks on the plan writers.
- Ruling T6-c: `grant_writing_runs.proposal_id` gets its workspace-bound foreign key in Task 6's migration — cost if wrong: none.
- Ruling T6-d: the four plan writers require stage `drafting` and refuse `prep_track = 'outside'` — cost if wrong: planning before writing starts is refused (spec §16.1 starts writing first).
- Task 6: fix round 1 sent (resumed implementer).
- Task 6: fix round 1/5 (3 addressed, 0 open; commits af16c4fe..70a3fdef); I1 fixed by a narrow trigger `grant_writer_outline_failed` on `grant_jobs` (kind `write_outline`, status to `failed` only; lock_expired happens inside `grant_jobs_claim`), RED with the trigger dropped; pgTAP plan 73/73, lists 49/49, integration 8/8, unit 147/147. Re-review (sonnet): all ADDRESSED, no new breakage.
- Task 6: minor (deferred): M1 notice race when two sections end at once; M2 a stale `notes_error` changes the notice words; M3 the cap-reached notice says "try again" though only a raised limit helps; M4 every 22023 from `grant_plan_build` reads as "Some sections already have text"; M5 vendor or model names in model notes are not post-checked (Task 8's word list should include them); M6 `checkNotes` keeps a customer-document ref in `evidence`; M7 the `<packet>` wrapper is escaped twice (runAiStructured escapes too); M8 no bound on the prompt's total size; M9 promise words in staff text checked in the action only, titles not at all (Task 9's SQL word check covers plan writers too); M10 test typo and housekeeping.
- Task 6: complete (commits ddcd5a93..70a3fdef, review clean).
- Task 7: BASE (next ledger commit), implementer dispatched (sonnet).
- Ruling T6-b: accept the extra choices 1 to 8 (each fits spec §9 and the house shape); `admin-client-guard.test.ts` joins the shared append-only test files (as T1-c); Task 8 builds on `writer/draft/words.ts` — cost if wrong: small renames.
- Ruling T6-a: the skeleton's leftovers live on the proposal as `plan_unplaced jsonb` and `plan_hand_checks jsonb` (spec §5.2 names neither) — cost if wrong: a column rename.
- Ruling T1-a: `platform_export` (and `reviewer_feedback`) join the database check only, never `GRANT_DOC_KINDS`, which feeds the upload form; Phase 4 uses `PLATFORM_EXPORT_KIND` from `src/lib/grants/writer/kinds.ts`. Task 22's trigger must also refuse any `platform_export` insert not made by `grant_export_store` (a person must never upload a "package made here") — cost if wrong: the Documents tab shows the raw kind until a label is added.

### Pre-flight scan (pairs that share a file or interface)

| Tasks | Shared | Found |
|---|---|---|
| 1 / 6, 10, 15, 17 | `handlers.ts` stubs replaced | consistent |
| 2 / 3 | `refsOf` vs `private.grant_writer_refs_of` | consistent (equality test in 3) |
| 3 / 26 | `grant_writer_input_take` re-created | consistent |
| 4 / 23 | `grant_writing_stage_move` re-created | consistent |
| 5 / 6 | `Skeleton` into `grant_plan_build` | consistent |
| 8 / 9 / 10 | `checkDraft`, case table, structural SQL | consistent |
| 10 / 11 | `WriteAction` union, edit rules | consistent |
| 8 / 14 | budget lines as plain arrays in `ctx` | consistent (8 is pure) |
| 16 / 17 | `practiceScore` and its SQL twin | consistent |
| 19, 20 / 21 | `DocBlock` | consistent |
| 21 / 22 / 23 | `Manifest`, `storeClientPackage`, release | consistent after the Phase 5 reconciliation |
| 3 | seed helper path | slip, ruling R0-c |
| every table task | rls/schema test lists | not named in plan, ruling R0-d |
