# Task 32 report: the approval step and approvals (lane 1)

Status: DONE_WITH_CONCERNS

## Commits (branch feat/automation-engine, not pushed)
- e9962a7 feat(db): enrollment_approve and approvals_waiting for the approval step
- ccd4c35 feat(engine): the approval step waits for a person, sends only the approved text, and a timeout never sends
- a9dec30 feat(workflows): approval step with edits, timeout that never sends, approvals page
- ffa0a08 test(engine): the approval step no longer stands in for a step that cannot run
- 9320027 test(design): Approvals is a route word of the app's links

## What was built, file by file
- `supabase/migrations/20261014121639_approvals.sql` (new; no function re-created; send_gate and call_record untouched):
  - `private.approval_node(version, node)` (jsonpath find of the approval step), `private.approval_waiting(run, node)` (active, not test, at
    that node, wait `approval.decided`, not fired/stopped, before timeout_at), `private.approval_decider(client, node)` (definer:
    has_client_access [aal2, not Deleted] and the named user, else is_client_admin). All revoked from public, anon, authenticated, service_role.
  - `public.approvals_waiting(p_client_id bigint)` (definer, stable; null = every client the caller reaches): only approvals the caller can decide, with reviews, drafts (vars.draft_<name>), since, timeout_at.
  - `public.enrollment_approve(p_enrollment_id, p_node_id, p_approve, p_edits) returns void` (definer): require_client_access first (42501 for
    another agency, aal1, a client in Deleted); run locked FOR UPDATE; AP001 not waiting / already decided / timed out; AP002 named approver
    mismatch; owner_or_admin -> require_client_admin (CR007 for staff); AP003 key not in `reviews` (or edits not an object); AP004 not a string,
    blank, > 1,600 chars, or a control character other than line feed. Approve: vars draft_<name> = edited-or-kept text and
    vars.approved.<name> = that exact text; wait.fired = approval.decided. Reject: wait.stop = REJECTED. Both: next_run_at = now(),
    locked_until = null, approver task(s) `approval:<run>:%` done, history line approved/rejected with the actor and `{"edited": n}` only,
    audit `runs.approved` / `runs.rejected` (node id and edit count only). Grants restated (authenticated only).
  - Partial index `enrollments_approval_idx (client_id) where wait->>'event' = 'approval.decided' and status = 'active'`.
- `src/lib/automation/step.ts`: `approval` node: review run whose review is gone -> exited REVIEW_GONE; arrival -> task "Approve a message for
  <first name>" (engine_key `approval:<run>:<visit>`, assigned to the named user; EN001 -> unassigned) and wait {node, event, timeout_at, since},
  line `waiting/APPROVAL_WAIT`; decided -> next node; early wake -> re-arm same time; timeout -> approver task closed, task "Approval timed
  out: nothing was sent" (`approval-timeout:<run>:<visit>`, unassigned), then on_timeout[0] or (none) wait.stop APPROVAL_TIMEOUT (exited).
  A go_to inside an approval's timeout list that targets outside it -> exited APPROVAL_TIMEOUT. EN23: every customer-facing render (sends
  and outside steps) refuses a {{draft.X}} whose vars.draft_X differs from vars.approved.X -> DRAFT_NOT_APPROVED, always a task. Status-only
  clients: the drafts a send uses are checked with clientCopyProblem as authored text (carry 2). placeholderContext.drafts now reads vars.draft_*.
- `src/lib/automation/definition.ts`: an approval's on_timeout list never rejoins the main line (`nextNodeId` -> null at its end);
  `inApprovalTimeout(def, id)` exported.
- `src/lib/automation/publish-check.ts`: `APPROVAL_TIMEOUT_JOINS` for a go_to in a timeout list whose target is outside it.
- `src/lib/automation/test-run.ts`: approval says "Would wait up to 3 days for an owner or admin to approve. The test goes on as if approved."
- `src/lib/automation/describe.ts`: words for APPROVAL_WAIT, REJECTED, APPROVAL_TIMEOUT, DRAFT_NOT_APPROVED, APPROVAL_TIMEOUT_JOINS, AP001–AP004;
  log lines "Waiting for an approval, at most until …", "Nobody approved it in time: nothing was sent", "Approved with edits".
- `src/lib/actions/common.ts`: CODE_MESSAGES AP001–AP004.
- `src/lib/actions/approvals.ts` (new): `decideApproval` (zod; CRLF -> LF; trim; 1–1,600; member's own session; dbFailure).
- `src/components/approval-card.tsx` (new): list with one live status region (outlives the last card), empty state, cards with contact link,
  workflow, review line (date and rating, never the reviewer's name; "no longer kept" note), "Decide by …", labelled textareas,
  "Approve and send" (submit) and "Reject". Only changed drafts are sent as edits.
- `src/app/(app)/clients/[clientId]/approvals/page.tsx` (new): one h1, reads approvals_waiting + names.
- `src/components/app-sidebar.tsx`, `src/lib/shell.ts`, `src/app/(app)/layout.tsx`: Workspace item "Approvals" after Workflows with a count
  from one `approvals_waiting(null)` read; badge only above zero; accessible name "Approvals (1 waiting)"; a failed read logs its code and shows no count.
- `src/lib/automation/load.ts`, `src/components/contact-automations.tsx`: a run waiting for approval shows "Waiting for approval: open Approvals".
- Tests: `supabase/tests/approvals.test.sql` (24), `tests/integration/approvals.test.ts` (7), `tests/e2e/approvals.spec.ts` (3),
  unit additions in definition, publish-check, test-run and app-layout tests; `tests/e2e/users.ts` seeds (`seedApprovalWait`, `runWaitAndVars`);
  `tests/e2e/design.spec.ts` Workspace links 7 -> 8 (EF41; the brief's "5 -> 6" predates Documents/Invoices) and "approvals" route word;
  `tests/integration/engine.test.ts` two tests that used the approval as a "not built" stand-in now use another step.

## TDD evidence (seen failing first)
- pgTAP approvals.test.sql: 10 run, all failing (function missing) before the migration; 24/24 after.
- Integration approvals.test.ts: 7/7 failing (run failed NOT_BUILT; AP001 on decide) before the executor; 7/7 after.
- Unit: definition (timeout list rejoin), publish-check (2 APPROVAL_TIMEOUT_JOINS cases + words): 4 failing before; pass after.
- E2E approvals.spec: the approve test failed first (found a real bug: the action returned data null, which useSubmit reads as failure; fixed to `true`), then 3/3.

## Gate (this worktree, run once each, sequentially)
- `npm run test:db`: 100 files, 4953 tests, PASS.
- Unit `npm test`: 195 files, 4805 tests, all passed.
- `npm run test:int`: 52 files, 505 passed / 2 failed (engine.test.ts used the approval step as a NOT_BUILT stand-in); fixed in ffa0a08,
  then engine.test.ts alone 41/41. The full integration suite was not re-run after that fix (only that file changed).
- `npm run typecheck`: clean. `npm run lint`: clean. `npm run build`: compiled, `/clients/[clientId]/approvals` listed.
- `npm run gen:types`: no diff after the migration commit.
- E2E (one run, approvals + design + workflows + clients-contacts, 89 tests): 73 passed, 1 failed (design.spec link check: "approvals" not
  in ROUTE_WORDS), 15 design tests not run (serial). Fixed in 9320027; design.spec re-run alone 41/41. Approvals 3/3, workflows and
  clients-contacts all passed in the combined run.
- `npm run demo:reset`: done. No db reset was run (migration applied with `supabase migration up --local`).

## Deviations
- E2E lives in its own `tests/e2e/approvals.spec.ts` (the dispatch gate names an approvals spec) instead of workflows.spec.ts.
- Codes AP001–AP004 (new prefix, to avoid colliding with lane 2's codes) instead of EN-numbered ones.
- Approved texts are kept in `vars.approved` (an object) rather than per-key vars, so no draft name can collide with them.
- EN001 for a named approver who left the client shows as 42501 (require_client_access runs first); the run then times out into the
  escalation task. Owners cannot decide an approval that names someone else (AP002), as the brief reads.
- On timeout with steps in on_timeout, the run ends "completed" at the end of that list; with none it ends "exited APPROVAL_TIMEOUT".

## Untested / concerns for later
- A goal or a stop-on-reply that ends a run while it waits at an approval leaves the approver's task open (not closed).
- The escalation task is unassigned (tasks have one assignee; "owners and admins" read it with every member who reaches the client).
- A stale Approvals page form could decide a later visit of the same approval step after a go_to loop (decision identity is the wait, not the visit).
- Goals that jump (go_to) into the main line from inside a timeout list are not refused at publish; the EN23 send-time check still stops an unapproved draft.
- Task 33: its ai_draft writes vars.draft_<name>; a rewrite after approval is refused at send (DRAFT_NOT_APPROVED) with no extra work. The
  review_reply template's gbp.reply is an outside step, so the same check covers it.
- No engine kick after a decision; the cron tick sends within a minute (the page says so).

## Fix round 1 (review I1, M2, M5–M7)

Status: DONE. Commit: ca3954e "feat(workflows): an approval names the wait it decides; timed-out approvals go to the owner with alerts" (not pushed).

- I1: new migration `20261014130224_approvals_since.sql` drops `enrollment_approve(bigint, text, boolean, jsonb)` and re-creates it from its
  newest body (20261014121639) as `enrollment_approve(p_enrollment_id bigint, p_node_id text, p_since timestamptz, p_approve boolean, p_edits jsonb)`:
  AP001 when `(wait->>'since')::timestamptz is distinct from p_since`. `edited` in the history line and audit row now counts only the drafts
  whose text differs from the run's draft. Grants restated (authenticated); no overload left. `since` (raw ISO) goes from approvals_waiting
  through `Approval.since`, the card and `decideApproval` (zod `z.iso.datetime({ offset: true })`); "Waiting since" shows `waitingSince`.
  The card now sends every draft it shows, so the approved text is exactly what was on screen. Types regenerated.
  **Deviation against the brief:** the brief's signature `enrollment_approve(p_enrollment_id, p_node_id, p_approve, p_edits)` gained `p_since`
  (third parameter), per ruling EN199.
- M2: on timeout the escalation task "Approval timed out: nothing was sent" is assigned to the client's owner (new service-role definer
  `public.engine_client_owner(p_client_id)`: the agency's earliest owner, none for a client in Deleted; unassigned when none), and every
  owner and admin (`engine_owners_and_admins`) gets an in-app alert through `notification_add` (key `approval-timeout:<run>:<visit>:<user>`,
  link to the run log).
- M5: pgTAP "a named approver who left the client cannot" (42501).
- M6: `approvals_waiting` dropped and re-created from its newest body with `p_client_id bigint default null`; the layout calls it with `{}`
  (cast removed). Grants restated.
- M7: `loadContactRuns` reads `approvals_waiting(clientId)` (only when a run waits for an approval) and shows "Waiting for approval: open
  Approvals" only on runs the viewer can decide.
- Not this round (per EN199): M1, M4 (Task 92), M3 (Task 33).

Tests (seen failing first: pgTAP approvals 10+ failing against the old 4-parameter function before the migration):
- pgTAP approvals.test.sql 27/27 (new: earlier visit refused AP001, named approver who left 42501, engine_client_owner names the owner;
  staff list now includes both runs naming them). Full `npm run test:db`: 100 files, 4956 tests, PASS.
- Unit `npm test`: 195 files, 4805 passed.
- Integration approvals.test.ts: 8/8 (new: a page left open from an earlier wait decides nothing; the timed-out test now checks the
  owner's task and the one alert).
- typecheck clean; lint clean; build compiled; gen:types no diff after the commit.
- E2E approvals.spec.ts 3/3 (now also: staff see no "open Approvals" link on the contact page, the owner does). Run apart from unit.
- `npm run demo:reset`: done. No db reset (migration applied with `supabase migration up --local`).
- Not re-run: the full integration suite and the workflows/design/contacts e2e specs (no shared engine code beyond step.ts's timeout path and
  load.ts's contact runs, both covered by the approvals tests).
