# Phase 5 stage 1: final whole-branch review

Branch `claude/grant-operations-p5`, base 94131345, head 4279206c (31 commits). Reviewer: final whole-branch seat (method: `requesting-code-review/code-reviewer.md`). Read-only; no tests or servers run (the Task 15 gate run is separate).

**How this was reviewed (in passes).** Pass 1: spec, contracts v1.1, global constraints, ledger. Pass 2: every Phase 5 migration in full, in order, so the newest body of each re-created function is the one judged (`grant_ops_stage_guard`: 000100 → 000700 → 000900 → 001000; `grant_ops_daily`: 000500 → 000510 → 000700 → 000710 → 001110, diffed body to body). Pass 3: the four action files, `snapshot.ts`, `next-step.ts`, `approval.ts`, `words.ts`, `ops-sections.tsx`, `versions-section.tsx`, `outcome-section.tsx`, the analytics and board pages, the seed script. Pass 4: cross-checks against Phases 1–2 code the branch touches (grant_check_save, grant_dispose_confirm, grant_notify, the client digest, Agency HQ). Tests were checked by grep for the guards, the five-role read tests and the C-1 pass-through case, not read line by line.

## Strengths

- **The stage guard is whole.** The newest body (`20261125001000_grants_ops_outcomes.sql:149-185`) holds all five §5.8 rules: GR512 (outside track into strategy), GR505 (ready_to_submit only with an approval in force for the current version), GR509 twice (into submitted; submitted back to ready_to_submit) and GR510 (out of submitted into a decision). Each of the three "only this writer" rules needs both the transaction-local flag and the writer's own row stamped `created_at = now()`, so a plain update by the database owner is refused. pgTAP drives each rule with a plain `update` (`grants_p5_approvals.test.sql:303-305`, `grants_p5_submissions.test.sql:282, 365`, `grants_p5_outcomes.test.sql:182`, `grants_p5_foundation.test.sql:143-149`, the last also proving the C-1 pass-through).
- **Every writer that moves a stage uses the right path.** Outside start, internal approval (PF-2), version begin and withdraw, approval record and revoke all go through `private.grant_version_stage_move` with no flag, and none of them needs one. Submission, technical rejection and first decision set and clear `app.grant_ops_move` around the move (`…000900:281-283, 399-402`, `…001000:323-325`). An outcome correction moves between decision stages, which no rule covers, so it needs no flag. No Phase 1–2 trigger polices stage moves, so nothing else interferes.
- **`grant_ops_daily` kept every rule through four re-creations.** The 001110 body differs from 000710 by one filter line only (checked with a body diff). 000710 holds deadline, deadline_changed, milestone due, overdue, checklist, document_expires, version_waiting and client_approval_waiting, with the T5-a zone days and the PF-4 rule.
- **The approval chain is sound end to end.**
  - `grant_version_approved` needs `approved`, not revoked, fingerprint equal and the version current.
  - A new version supersedes every older one (`…000410:55-60`) and sends ready_to_submit back to client_review.
  - Withdraw and revoke do the same. Both refuse from submitted on, so an approval a submission relied on cannot be pulled away.
  - The submission writer re-checks the approval in force, GR513, and that the time is not before the client's decision (22008).
  - T7-a, T7-b and T8-a hold: a version file is never evidence, evidence used on another version is refused, a decision before registration is refused, and an e-signature counts only through its `grant_approval_requests` row.
- **Test data stays test data.** Every one of the nine tables takes `test_data` from the grant's `data_origin` inside the writer. No writer reads a `test_data` key. Analytics excludes test data twice: through the application's grant (`live`) and through each row's own flag.
- **Isolation.**
  - Each of the nine tables has the `grant_workspace_ids()` select policy and a five-role read test.
  - The four definer readers (T12-a) filter every branch by `workspace_id in (select private.grant_workspace_ids())` (`…001210:49, 72, 85, 111, 123, 136`; `…001310:29`).
  - Analytics also calls `require_client_access` and the owner-or-admin check.
  - Every private helper is revoked from all API roles, the service role included.
  - `vault_documents` is read only as the `grant_documents` embed Phases 1–2 already use (`snapshot.ts:44`, same as `grants/data.ts:160`) and as one service-role row read through `scopedDb` before hashing.
- **C-1 and C-6 hold.** Every `create or replace` targets a function first created in a Phase 5 migration; no Phases 1–2 body is touched. No column, trigger or value is added to `tasks`, `notifications`, `document_links`, `signing_*`, `audit_log` or `vault_documents`. The only additions to Phase 1–2 tables are the two allowed `grant_applications` columns with `grant_ops_` triggers and the lead-cleanup trigger on `grant_workspace_staff` that spec §5.1 asks for.
- **Words.** No promise, odds, chance, rate or vendor name in any added text a client or Renan reads. The approval statement says the agency "does not promise any result". The awards line says the amounts "do not predict future awards", and the awards panel says "Awarded N of M decided".

## Issues

### Critical (must fix)

None.

### Important (should fix)

1. **Open pre-submission milestone tasks stay overdue forever. The CRM's overview counts them.**
   - **Where:**
     - Only "Submit by" is closed at submission: `supabase/migrations/20261125000900_grants_ops_submissions.sql:286-293`.
     - T11-a silences the other three kinds after submission: `…001110_grants_ops_reminders_after_submit.sql:55`, `…001210_grants_ops_views_fix.sql:38, 86, 113`.
     - The application page still marks them overdue: `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/ops-sections.tsx:87`.
     - The client daily digest counts every open task past due: `supabase/migrations/20261018184728_digest_content.sql:32-33`, said as "N overdue" in `src/lib/automation/executors.ts:190`.
     - Agency HQ does the same: `20261016205743_deadline_audit_and_hq_setup.sql:317-322`, shown as the "overdue_work" attention item in `src/lib/hq/attention.ts:78-83`.
   - **What is wrong:** "Client documents due", "Internal review done" and "Client approval received" are CRM tasks. After the client submits, nothing in Phase 5 closes them, and T11-a stops every reminder that would make the lead tick them. They stay open and past due in three places:
     - the lead's CRM task list;
     - the funding client's daily digest;
     - Agency HQ's "overdue tasks" attention card, with "The oldest was due …".

     Every submitted, awarded or declined application can leave up to three such tasks, for good. The Phase 5 surfaces also disagree with each other: board, Deadlines and My grant work hide these tasks, while the application page's Team and dates shows them as overdue.
   - **Why it matters:** Renan sees a standing "overdue work" alarm on HQ that no grant step will ever clear. Staff are never prompted to clear it, because My grant work hides the tasks. This is a cross-task effect: Task 9 closes only submit_by, Task 11-a silences the rest, and the per-task reviews did not look at HQ or the digest.
   - **This is a plan-level issue (ruling T11-a), so the controller decides.** Choose one and record it:
     - (a) At submission, close the open pre-submission milestone tasks (`done_at = now()`). Analytics then needs another way to count "closed without being ticked", for example the task closed in the same transaction as the submission (`done_at = s.recorded_at`).
     - (b) Keep them open, but list them in My grant work as "Tick or remove: the application was submitted", and drop the overdue mark on the application page after submission.
     - (c) Accept the risk in writing and tell Renan in the stage report that HQ will show these as overdue.

     Option (a) is the smallest change that also fixes HQ and the digest.

### Minor (nice to have)

1. **Five staff notices about test data do not start with "Test data:".**
   - `20261125000100_grants_ops_foundation.sql:98-100` (lead chosen) and `:123-125` (lead cleared).
   - `20261125000400_grants_ops_versions.sql:234-237` (version waiting for approval) and `:305-308` (approved inside the agency).
   - `20261125000610_grants_ops_outside_fix.sql:70-72` (outside track started).

   Task 7 M2 set the rule for approval, submission, outcome and every daily reminder, and these five notices were written before it. Renan sees them on demo data as if they were live (F4). Each is a one-line fix: the `case when o.data_origin <> 'live' then 'Test data: ' else '' end` prefix the later writers use.
2. **The "Submit by" task counts as late when the submission is recorded late.** `…000900_grants_ops_submissions.sql:287` sets `done_at = now()`, which is the time staff record the submission, not the client's `submitted_at`. Analytics compliance (`…001310_grants_ops_analytics_fix.sql:117`) then counts an on-time client submission recorded two days later as a milestone "Done late". The submission's own On time is correct, so the two figures on one page disagree. Fix: `done_at = least(now(), v_at)`, or leave it and say so in the `unticked` and compliance tooltips.
3. **A technically rejected submission counts as submitted funding.** `…001310:42-49` takes the newest submission that no other submission replaces. After a `rejected_technical` update, that is still the rejected one. It counts in "Submitted funding" and in on-time or late until a resubmission replaces it, and forever if the client gives up (Phase 2's withdraw from ready_to_submit). Spec §5.6 says `submitted_at` is when the portal accepted it, and a rejected one was not accepted. This follows spec §7 to the letter, so it is a judgement call. A one-line filter, "no rejected_technical update on it", would make the figure honest.
4. **Any member can register a `platform_export` version on a live grant before Phase 4 exists.** `…000410_grants_ops_versions_fix.sql:40` accepts any non-blank `export_ref`. The UI never offers this, but a direct RPC call can. C-2 calls this a seed-only fixture until the bridge. When C-5 turns `export_ref` into a foreign key, any such row will make that migration fail. Either refuse `platform_export` on live grants until bridge B4 (the bridge lifts the refusal), or note in C-5 that the bridge must check for such rows first.
5. **The ledger has no disposition for 13 of Task 11's review minors.** `progress.md:147-149` says only Minor 1 and Minor 8 were sent, and lists two re-review minors. Minors 2–7 and 9–15 of `task-11-review.md` are recorded nowhere. They are triaged below; add one ledger line for them so the gate report is complete.

## Cross-task checks (the five focus areas)

| Focus | Result |
|---|---|
| 1. Newest guard and daily bodies keep every rule; writers use the guard path | Holds (Strengths 1–3). |
| 2. Approval chain; new version voids; T7-a, T7-b, T8-a; test data never real | Holds. One effect after submission: Important 1. |
| 3. Isolation: tables, definer readers (T12-a), no trusted client input, no staff `vault_documents` listing | Holds. Every reader branch is filtered. Workspace, role and test_data always come from the database. Ids are the only client input, and each is reach-checked. |
| 4. C-1 and C-6: no Phases 1–2 body changed, no closed list widened, no shared CRM table altered | Holds. The Phase 5 foreign keys to `tasks`, `document_links` and `signing_requests` add Postgres's internal RI triggers on those tables. The spec itself requires these keys, so they are not counted as C-6 additions. |
| 5. Words | Holds. Minor 1 is a test-data prefix, not a promise or vendor word. |

## Triage of deferred minors and parked items

"Fix before merge" means fix now; it is cheap, and a client or Renan meets it in stage 1. "Wait" means stage 2 or the bridge tasks.

| Item | Verdict | Why |
|---|---|---|
| T1 M1 lead who loses owner/admin stays lead | Wait | T1-a makes every reader treat that lead as no lead (daily, board, my work, analytics, snapshot all checked) |
| T1 M2 lead set on archived workspace or ended application | Wait | Sends one notice; changes no data a guard depends on |
| T1 M3 lead cleanup writes no audit row | Wait | The staff removal itself is audited by Phase 1's writer; add a row in stage 2 |
| T1 M4 action re-implements a helper (grant-ops.ts:21-24) | Wait | Style |
| T1 M5 client_assignments cascade path untested | Wait | Row triggers fire on cascaded deletes; add the test in stage 2 (Review Focus 5) |
| T2 M2 planned_from_close_at round-trips wall time | Wait | No wrong date found |
| T2 M3 hand-added milestone does not stop the plan making the same kind | Wait | Duplicate task only |
| T2 M4 fixture plan on a fixed date | Resolved | T5-b (40db0eb7) |
| T2 re-review: any 22023 from the add action reads as a zone error | Wait | Only a zone the database lacks reaches it |
| T2 parked: Phases 1–2 page shows an unapproved review's deadline (data.ts:333) | Stage report | Phases 1–2 code, not Phase 5's |
| T3 M2 SQL link-open at now() vs TS request_open | Wait | Same answer within one request |
| T3 M3 unlinking keeps accepted_by/at | Wait | Status ignores them; a new attach clears them |
| T3 re-review: link made but never issued blocks items until expiry | Wait | Needs a crash between two calls |
| T3 concern: only the action runs the claims check on client-facing item titles | Wait | Bypass needs a staff member calling the RPC directly; move the check into SQL in stage 2 |
| T4 M1 stage handling uneven across three writers | Wait | No wrong move found |
| T4 M3 words that do not fit every path | Wait | Words only |
| T4 M5 GR516 coverage misses date-dependent statuses | Wait | Tests only |
| T4 re-review: staff trigger the hash before GR004 | Wait | The registerer hashes it anyway |
| T4 re-review: redundant version read | Wait | Cost only |
| T5 M1 version wait counted from created_at | Wait | Off by seconds |
| T5 M2 unticked plan milestones keep reminding | Resolved | T11-a (904d3df1); but see Important 1 |
| T5 M4 "moved" silent when the deadline is removed or moved back | Wait | Edge |
| T5 M5 checklist notice ignores attached-but-expired items | Wait | The page shows Expired; the expires-before-deadline notice covers the usual path |
| T6 M5 22023 words also cover a too-long note | Wait | Words only |
| T7 M4 changes-requested task gaps | Wait | The CRM title reads "client approval received" for a changes task; fold into the Important 1 decision |
| T7 M5 coverage gaps | Wait | Tests only |
| T7 re-review: same evidence on two applications not serialised | Wait | Needs two staff recording at the same second |
| T7 re-review: an approval dated before registration must use a later date | Wait | By design (T7-a) |
| T8 M1 page count only from grant_documents.pages | Wait | The page says so and offers the written path |
| T8 M2 GR506 words on the e-signature path | Wait | Unreachable from the UI (only signed, tied requests show the button) |
| T8 M3 email outcome dropped | Wait | The signing system shows it |
| T8 M6, re-review NOT_TIED untested | Wait | Tests only; fails safe |
| T8 re-review: the link does not check the signed text names this version | Wait | Staff-only writer; same trust level as an uploaded email |
| T9 M1 22008 off-label | Wait | The action validates first |
| T9 M2 rejection notice wider than §9.10 | Wait | More people told, not fewer |
| T9 M3 follow_up_due_at not validated | Wait | A past date makes an overdue task, nothing worse |
| T9 M4 withdrawn version gets the stage message | Wait | Words only |
| T9 M5 approval tied to its version only by the writer | Wait | The only writer enforces it |
| T9 M6 duplicated stored-document block | Wait | Style |
| T9 M7 coverage gaps | Wait | Tests only |
| T9 M8 second GR509 words differ from §5.10 | Wait | Unreachable from the UI; the action shows the spec's words by code |
| T9 M9 full test:db before the last re-wrap | Resolved by gate | Task 15 runs the full suite |
| T10 M3 error-path coverage | Wait | Tests only |
| T10 M4 amount-only correction repeats the award notice | Wait | Words only |
| T10 M5 decline or withdrawal keeps award number, period and match | Wait | Staff-entered; nothing counts them |
| T11 parked ⚠️4 client decision dated before the internal approval | Wait | Ruled; the fingerprint pins the file |
| T11 parked ⚠️5 on time for a day-only deadline | Stage report | Renan's question |
| T11 re-review: noTime words key off s.deadline only | Wait | Words only |
| T11 re-review: e2e up to 60 s slower | Wait | Speed only |
| T11 M2 (not in ledger) "Withdraw this version" shown on submitted, decided and closed-out applications, always refused (`versions-section.tsx:113`) | **Fix before merge** | A control Renan can press that can never work; one prop (`canWithdraw = !AFTER.has(stage)`) |
| T11 M3 (not in ledger) "Plan the dates" sticks when all four dates are past (`next-step.ts:77`) | **Fix before merge** | For a late-starting application, "What happens next" repeats "Plan the dates" for good and never reaches checklist or upload; that line is the non-expert's guide |
| T11 M4 (not in ledger) Disclose drops a refusal's words when the next step changes | Wait | Recoverable (Check again shows them); first in stage 2 |
| T11 M5 (not in ledger) getOpsSnapshot needs a request context for the team | Wait | Note it in C-3 before a non-request consumer exists |
| T11 M6 (not in ledger) snapshot shaping has no unit test | Wait | e2e covers the approved path |
| T11 M7 (not in ledger) two primary buttons when a signed request exists | Wait | Visual |
| T11 M9 (not in ledger) C-2 stand-in seeded `registered` though C-2 v1.1 says internal_approved | Wait | Demo seed only |
| T11 M10 (not in ledger) closeout step words broader than T10-a | Wait | Words; the section text below it is exact |
| T11 M11 (not in ledger) closeout block not tagged as test data | **Fix before merge** | C-8 says every test-data row carries the note; two lines |
| T11 M12 (not in ledger) no eligibility hint in the next step | Wait | GR513 explains itself |
| T11 M13 (not in ledger) seed cleanup read wider than its delete | Wait | Local stack only |
| T11 M14, M15 (not in ledger) contracts doc and zone-abbreviation nits | Wait | Docs and words |
| T12 M1 Deadlines list key can repeat | Wait | Needs two follow-ups at the same instant |
| T12 M2 unused reader columns | Wait | Cost only |
| T12 M3 wrong empty state when all are withdrawn | Wait | Words |
| T12 M4 removed assignee shows with no hint on Deadlines | Wait | Stage 2 with Review Focus 5 |
| T12 M5 My grant work has no primary action | Wait | Per-row Mark done covers it |
| T12 M6 Term imported across routes | Wait | Style |
| T12 M8 test gaps | Wait | Tests only; the reader filters were re-read here |
| T12 M9 T11-a predicate repeated in five places | Wait | Drift risk; a private helper in stage 2 |
| T12 M11 grants_judgements_fix flake | Process | Ledger already notes it passes alone |
| T13 M1 workload by lead, not assignee | Renan confirms | Matches spec §7's words |
| T13 M3 pgTAP 17 redundant | Wait | Tests only |
| T13 M4 coverage gaps; filled page never rendered | Wait (verify) | See Recommendation 2 |
| T13 M7 throughput by recorded time, awards by decided_on | Wait | Tooltips say so |
| T14 parked I1 runtime key test cannot fail on drift | Wait | T14-a: typecheck enforces the key sets, and typecheck is in the gate |
| T14 fixture items inserted directly; awarded not covered in the contract test | Wait | Tests only |
| For Renan: the Next.js security-upgrade notice | Stage report | Shared dependency; Renan decides |

**Deferred items that must be fixed before merge: 3** (T11 M2, T11 M3, T11 M11).

## Recommendations

1. Decide Important 1 before merge (option a, b or c) and write the ruling in the ledger. If option (a) is chosen, the analytics "closed without being ticked" count changes with it.
2. Before Renan's review, render Grant analytics once with live-origin rows on the local stack. Today only the zero state has passed axe and the word scan (T13 M4), and that is the page he will judge the numbers by.
3. Add one ledger line triaging Task 11's minors 2–7 and 9–15, as above (Minor 5).
4. Stage 2: move the claims check for client-facing checklist titles into `grant_package_item_add` (T3 concern), and put the T11-a predicate in one private helper (T12 M9).

## Declined to judge

- **T12-a, definer readers instead of the spec's invoker readers.** This is a recorded ruling. I re-checked each reader's workspace filter instead of re-arguing the choice.
- **The `vault_documents(file_name, status)` embed through `grant_documents`.** It is the Phases 1–2 pattern (`grants/data.ts:160`), scoped to one workspace, so not a staff listing.
- **The submission writer sets `tasks.done_at` directly** instead of calling a CRM task function. Phase 2's `grant_application_withdraw` is the precedent the code cites.
- **The approval statement names the fingerprint of the sealed object,** which the client cannot check themselves. D5-6 accepted this.
- **Daily reminders about test-data applications go to real staff** (with "Test data:"). This is designed (Task 5).
- **Moves Phase 3 or 4 might make around an approval in force** (for example Phase 4's client_review → drafting). C-1 assigns those to them, and C-1 says Phase 4 never touches ready_to_submit.
- **`grant_ops_daily` makes one pass over every application of every client.** That is fine at today's scale; I did not judge performance at many thousands of applications.
- **Test results.** No suite was run here; the Task 15 gate owns them.

## Assessment

**Ready to merge: No, needs fixes.**

**Reasoning:** The database rules this phase exists for hold across all tasks: the stage guard, the approval chain, isolation and test data. I found no Critical issue. One plan-level effect must be decided before merge: open pre-submission milestone tasks raise a permanent "overdue work" alarm in Agency HQ and the daily digest. Three cheap Renan-facing fixes from Task 11's review were never recorded in the ledger; they should go in the same small round.
