# Report: Phase 4 (334c2ecc7) merged into claude/grant-operations-p5

Status: **PAUSED** on Renan's request (2026-11-24, about 18:16 EST). Merge and code are committed. Step 7 is partly run.
Nothing pushed. No process of mine is left (no dev server on 3600, no mock on 4880-4891, no node process of this worktree). The Supabase stack
AI_CRM_Platform_GrantOps is up and left for the controller. Its database holds the gate's seeds plus what integration left.

## Commits

| Commit | What |
| --- | --- |
| `ff2403b3d` | `merge: Phase 4, Phase 3 closed and origin/main 880d6335c into Phase 5` (parents e0ce3a714, 334c2ecc7) |
| `97fe34cb4` | `fix(grants-ops): one guide from the research to the decision on the platform track (Phase 4 merge)` |

Uncommitted: `progress.md` only, and it is the controller's change (not touched by me). No incomplete change is left in the tree.

## What is done, by step of the brief

1. **Merge.** Done. Migrations: Phase 3 `20261124100001..100212`, Phase 4 `20261124100300..100550`, Phase 5 `20261125000100..003000`, sorted last. No grant migration
   under an old name. `git grep "20261124(0|9)NNNNN"` over src, tests, scripts, supabase, docs finds nothing. Fixed in Phase 5's own docs: the plan's
   `20261114001800_grants_sync_cron.sql` is `20261124100013_...`; contract C-7's ranges are the re-stamped ones.
   Left as they are at 334c2ecc7, because they are Phase 3's and Phase 4's own planning text and history (see concern 6): `docs/grants/merge-notes.md` 31 and 72, the
   Phase 3 plan 34 and 1560, the Phase 3 design 149, the Phase 4 plan 33 and 713, the Phase 4 contract 169, the Phase 4 design 129.
2. **Conflicts** (5 files): `package.json`, `rls.test.sql`, `function_grants.test.sql` are unions. `tests/e2e/helpers.ts`: both lines fixed the same hung axe scan; the
   kept one polls `playState` (Phase 4's point) and is bounded at 10 s (Phase 5's). `database.types.ts` is regenerated after `db reset`; a second `gen:types` on the
   final database changed nothing. Every other file both sides changed was read (application page, `common.ts`, audit labels and its test, `data.ts`,
   `app-routes.ts`, `access`/`schema`/`rls` tests, `admin-client-guard`, `error-codes`).
3. **Objects two sides define.** A script listed every function, trigger, policy, table, view, index, constraint, type, cron name and drop in all migrations and
   looked for a name defined in a `20261125*` file and in any other file. There is none; the only shared statement is `alter table grant_applications add column`
   (`lead_user_id`, `prep_track`). `grant_application_stage_move`, `grant_documents_kind_check`, `grant_jobs_kind_check`, the notification, audit, vault and signing
   functions are not in any Phase 5 migration, and `private.grant_ops_stage_guard` is in no other line's. So **`20261125003100` is not needed** and there is no body diff.
   `prep_track`: Phase 4's pgTAP added the column for its own test; it now runs on the real one, its set-once trigger and the stage guard
   (`grants_p4_proposals`, `grants_p4_plan`, and `grants_p4_exports`, whose direct update to `ready_to_submit` met GR505). `grants_p5_outside.test.sql` (27 to 29
   tests) proves that `grant_writing_start` and `grant_writing_stage_move` refuse an application that `grant_application_outside_move` started.
4. **FR-7.** Nothing in Phase 5 expects one rule per list entry. B1 reads `submission_rule` items only; its spec and pgTAP write the rows directly.
   The guide names steps, never rule counts. `grants_ops_bridge_checklist` passes. The B1 e2e (`grants-ops-research-checklist`) is still to run.
5. **Guide.** Found on the merged page: at `strategy_approval` and `drafting` the guide's next step was "Upload the final file" while the application is written on the
   platform, with nothing for writing, our own review or the release; the Versions section opened "Prepare it outside the platform" (which cannot be undone) as the
   primary form; and a grant that closed at `ready_to_submit` hid "Record the submission" behind "Not ready for writing". Fixed in `src/lib/grants/ops/guide.ts`,
   `next-step.ts`, the application page and `ops-sections.tsx`. Decisions M-1 to M-6 with their cost if wrong are in
   `docs/superpowers/specs/2026-11-24-grant-operations-phase-5-bridges-b1-b2.md` ("After the Phase 4 merge"); C-3 carries a words-only note.
   Order now: Phase 3's steps, then lead, dates and checklist, then Write the application (Phase 4's link), Our own review, Release to the client, then Phase 5's client approval,
   submission and decision. One step is current.
6. **Stack and seeds.** `npm install` (lockfile unchanged), `supabase start`, `db reset` (twice, clean), `seed:packs`, `gen:types`, `test:db`, `demo:seed`, `seed:grants`,
   `seed:grant-writer`, `seed:grants-ops`: all exit 0.
7. **Suites.** See below.

## Runs so far

| Run | On | Result |
| --- | --- | --- |
| typecheck (`npm run typecheck`) | ff2403b3d | exit 0 |
| lint (`npm run lint`) | ff2403b3d | exit 0 |
| `npm test` | ff2403b3d | 14,879 passed, 2 failed (the demo-safety port tests); 667 files |
| `npx tsc --noEmit`; eslint on the touched folders | 97fe34cb4, before its last test-only edit (below) | exit 0 each |
| unit, 12 guide and ops files | 97fe34cb4's code | 107 passed; `ops-guide.test.ts` 15 passed on its final text |
| `npm run test:db` | after a fresh reset, final SQL | 395 files, 19,628 tests, PASS (first run, before the exports test fix: that one file failed) |
| `npm run test:int -- --maxWorkers=2` | 97fe34cb4 | 170 files, 1,840 tests, all passed, no rerun needed |
| `npm run eval:grants` | 97fe34cb4's code | 141 passed, 5 skipped |
| e2e `grants/writer-live-journey` | 97fe34cb4's code | 2 of 2 (the application page checked at lead, dates, checklist, start writing, section, our review, release, after the release) |
| e2e `grants-ops-journey` | 97fe34cb4's code | 8 of 8, with the new platform-track test: approval, submission, decision |
| e2e `grants-guided-journey` | 97fe34cb4's code | not green yet: run 1 tests 1 to 4 passed and 5 failed; run 2 test 1 passed and 2 failed (below) |

The last test-only edit of 97fe34cb4 came after those e2e runs: two `shots()` calls in `grants-ops-journey.spec.ts` (`ops-journey-start`,
`ops-journey-platform-approval`) and a narrower parameter type in `writer-live-journey.spec.ts`. eslint passed on both files; they have not been run.

## Still to do (step 7)

1. `npm run typecheck`, `npm run lint` (whole) and `npm test` (full) on 97fe34cb4.
2. `npm run build`. Not run at all on the merged code.
3. All grant e2e specs at 1 worker (151 tests in 30 files). Run so far: the three above. The order matters for the next runner: `db reset`, `seed:packs`,
   `demo:seed`, `seed:grants`, `seed:grant-writer`, `seed:grants-ops`, then e2e (integration has run on this database since the seeds).
4. Look at the two new screenshots in `screens/` once written.

Ready scripts (this machine's temp folder): `p5env.sh` (mock ports 4880-4891, MAILPIT_URL, heap), `p5gate2.sh` (typecheck, lint, unit, eval, build),
`p5gate3.sh` (the e2e specs). Env names used: GHL 4891, GOOGLE 4880, TWILIO 4881, RESEND 4882, STRIPE 4883, ANET 4884, CALENDLY 4885, ANTHROPIC 4886,
AUDIT_SITE 4887, PLACES 4888, DNS 4889, OFFICIAL_DOCS 4890.

## Failures not yet explained

- `grants-guided-journey` run 1, test 5 (Strategy page): after the admin recorded the waiver, the step "Get a grant professional's review" still read
  "Do this now" after 15 s. In the same minute two Supabase CLI calls could not finish "Connecting to local database", one in this spec's cleanup and one in
  `grants-ops-journey`'s setup, and the CPU read 100%. My change does not reach the Strategy page (it renders `guideFor` alone). That points to load; it is not proven, because
  the spec has not passed alone yet.
- `grants-guided-journey` run 2, test 2: no request reached the stand-in. Cause seen in the database: run 1's failed cleanup left 11 `grant_research_cache` rows with no
  run, so the research was served from the cache. The reset since then removed them.
- So **test 8 of that spec, which I changed, has never run.** It is the one unchecked piece of the guide change (test data: "Not ready for writing" is current, then the lead, the
  writing, our own review, the release and the client's part follow, none current). The same state is covered by `ops-guide.test.ts`.

## Concerns

1. **A stale brief at drafting has no way out in the app (Phases 3 and 4, not this merge).** A fact edit while an application is being written marks its brief stale. The guide then says "Build the
   brief again", and Phase 4 says "Take the new research". Both are refused: `grant_brief_request` takes only `strategy_in_progress`, or `strategy_approval` with a stale brief
   (read from the live function); `grant_application_stage_move` has no move out of drafting; `grant_writing_stage_move` goes to no strategy stage; `grant_brief_approve` refuses a
   stale brief (GR035). Phase 4's live journey gets past it by updating the brief as the database owner. The only way left to staff is Withdraw. It needs a ruling and a small migration.
2. **Until B4** a released application asks for "Upload the final file": staff pick the stored package by hand, listed as "Other" (`DOC_KIND_LABELS` has no `platform_export`).
3. Phase 4's Writing page, step 20, still links only to its own Files (pinned by Phase 4's `guide.test.ts`), not to Versions and client approval. B4 is the place for it.
4. The Writing page numbers its steps 12 to 20; the application page numbers its own list from 1. The titles match, the numbers do not.
5. The brief lists "research, rules, eligibility, documents, strategy". Phase 3's guide order (its spec §13.2: profile, documents, rules, eligibility, disclosure, research, brief, ask the client,
   professional, decide) is kept; only what follows it changed.
6. The old-stamp mentions listed in step 1 are in Phase 3's and 4's documents and were there at 334c2ecc7. If the rule is literal for them too, they need an edit in a later commit.
7. The customers' list (B2-e) still ends with "Ready for writing" for an application at drafting or internal review; it opens the application, whose guide is right. From client review on it
   now says "Client approval and submission".
8. Before the release the application page also reads Phase 4's writing state, including Phase 3's packet at `strategy_approval`: more queries per load.
9. `claude/grant-writer-p4` has moved to 4d79f37a9 (S4b, three commits) for the second merge.
