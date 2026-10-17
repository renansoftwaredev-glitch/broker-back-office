# Task 92-8 (engine core) report

Lane 1, `feat/automation-engine`, base 96a9a4fb, head 2caa3936. Implementer: opus. Status: DONE_WITH_CONCERNS (C126 left for after
Merge 99; EN245 b not folded). Fix round 1 (f415c076): DONE.

## Commits

| Commit | What |
|---|---|
| f97a6b4f | C02, C18, C84, C85 |
| 57a60bc0 | C21, C22, C23 |
| 8b15d0e3 | C20, C114 (migration `20261016131806_engine_run_end_and_rate_limit.sql`) |
| efda322d | C118 (migration `20261016132045_signing_held_retry.sql`) |
| ab04a787 | test follow-ups for C02 and C118 (two unit expectations the first two commits broke; see Deviations) |
| 2caa3936 | EN245 (a) (migration `20261016132753_send_step_tag_when_sent.sql`), packs +1 |

## What was built, by carry

**C02 (T31b M3).** `src/lib/connectors/google/gbp.ts` `codeOf` and `src/lib/automation/step.ts` `failureCode`: a DbError with no code is
`DB_UNKNOWN` (was `DB_unknown`, which failed `^[A-Z0-9_]{1,64}$`, became UNEXPECTED and read "Google did not answer"). Fixed at both
producers, so the location note says "could not be saved" and a client message given to staff keeps `DB_UNKNOWN` as its reason.
Tests: `tests/unit/connectors/gbp.test.ts` "a database error with no code is noted DB_UNKNOWN" (fake ScopedDb through `pollReviews`;
fails with the old code); `client-messages-run.test.ts` now expects `DB_UNKNOWN`; `describe.test.ts` lists `UNKNOWN` as a non-reason
(the end of DB_UNKNOWN; reasonText words it "something went wrong", as before).

**C18 (T72 m6).** `src/lib/automation/run.ts`: the main loop stops at `deadline - 25% of the budget` (`AFTER_LOOP_SHARE` [A]), so the
jobs after it (client messages, reminders, held signing emails, bulk sends, repeating invoices) always get time under sustained load; a
loop that ends early leaves them all the rest. `clientMessages()` claims `min(10, floor(time left / 1 s))` (`CLIENT_MESSAGE_MS` [A]), so
a claimed-then-skipped row no longer burns a try. Test: `client-messages-run.test.ts` "a busy tick still claims client messages, no more
than its time left allows" (fake Date, engine_claim always returns a run). Fails with the old loop (never claims) and with a fixed 10.

**C84 (T33 m2).** `src/lib/ai/step.ts` exports `aiConfigured(client?)`; `runAi` in step.ts fails `AI_NOT_CONFIGURED` before
`usage_take` when there is no key and no client. Test: `tests/integration/ai-review-reply.test.ts` "with no AI key the step fails
AI_NOT_CONFIGURED before a written reply is taken" (Starter plan; replies used stay 0; mutant without the check: 1).

**C85 (T33 m3).** `AMOUNT` no longer has `pounds?`. Test: "She lost 10 pounds…" and "A 40 pound bag…" pass; `£` and `GBP` still fail
AI_AMOUNT (existing cases). Fails with the old regex.

**C21 (T32 M4).** Publish: a goal's go_to in a workflow that has any timed-out-approval steps must lead into those steps, else
`APPROVAL_TIMEOUT_JOINS` (goal-level, nodeId null). Run: a goal that fires while the run is inside an approval's timeout steps and points
outside them ends the run `APPROVAL_TIMEOUT`, exactly as a go_to step there already does (`step.ts`). Tests: publish-check case + control;
`step.test.ts` "a goal's go_to never takes a run out of a timed-out approval's steps" (inside: engine_stop APPROVAL_TIMEOUT; main line:
apply to the target). Both fail without the change.

**C22 (T93 gap 1).** `publish-check.ts`: in a Missed-call-only workflow an approval counts as a wait, so a text after it is not the reply
(`CALL_TRIGGER_SMS`). Test case fails without it.

**C23 (T93 gap 2).** A go_to step, or a goal's go_to, whose target is at or before the missed-call reply is refused (`CALL_TRIGGER_SMS`,
"…going back to it, or to a step before it, would send it again."). Three cases + a control (a go_to back to a step after the reply).

**C20 (T32 M1).** Migration: `private.enrollments_close_approval_task()` (definer, search_path '', execute revoked from everyone) and
trigger `approval_task_closes` after update of status, node_id, wait on enrollments, when the old wait was an approval wait and the run
ended (completed/exited), moved to another node, or its wait was replaced (a person's Skip). Closes `approval:<run>:%` in the run's
client. Holds, re-arms, pauses and failed runs keep the wait, so the task stays open while the approval can still be decided. Tests:
new `supabase/tests/engine_run_end.test.sql` (9): an owner's Remove as `authenticated` (definer proven), a moved run, an ended run, an
owner's Skip, a hold + re-arm keeping it open and another run's task untouched. Mutant without the trigger: 4 of those fail.

**C114 (E1 ruling).** `engine_hold` re-created from its newest body (20261013105546), same signature, grants restated, with `RATE_LIMIT`
in the list that sets `first_failed_at`. Quota codes (GMAIL_DAILY_LIMIT, RESEND_*) keep their own reasons and are not counted, on
purpose. Tests: two in engine_run_end.test.sql (sets it; keeps an earlier one). `engine_steps.test.sql`'s existing "a rate limit is not a
failure" expectation now reads `(2,t,RATE_LIMIT,t,f)` "…starts the 72-hour total" (deliberate behaviour change).

**C118 (T85a M9).** Migration: `public.signing_held_due(p_limit)` (service role; a claim across clients, ruling 53): signers whose latest
email since their request ended (request `signed_at` for the copy; the signer's `voided` event for the cancelled email) is
`email_blocked` with decision `hold`; claimed once a slot on `last_reminded_at` (hourly the first day, daily after, for 7 days [A]);
never a block, a sent or unknown email, one still sending, or a client in Deleted. `src/lib/signing/mail.ts` `resendHeld`: the signed copy
with a fresh copy link (`signing_issue_copy_token`, issued only once the gate lets it go; "This link replaces the one we sent before."),
or the cancelled email with why. `run.ts` `heldSigningEmails()` after the reminders, in the time left (1 s each). Admin-client guard
and `polls.test.ts` list the new claim; database types regenerated. Tests (`signing-staff.test.ts`): a held copy email held again while
closed, then sent with a working fresh link and the fingerprint, then never again; a held cancelled email sent; a DND-blocked one and one
stopped 8 days ago never retried. Mutants: no tick step fails the first two; no `decision = 'hold'` and no 7-day window each fail the
third.

**C126 (HQ per-client reads to SQL): not done, on purpose.** Lane 2's Task 99 (feat/lane2h, in review) already moved "has a contact"
into one call (`3bf7aa27`, `clients_with_contacts`) and edits the same lines of `src/lib/hq/load.ts`. Building a second version here would
conflict and duplicate it. What is left of C126 is the switched-on-workflows read (one row per enabled workflow under the 1,000-row cap):
a small change after Merge 99.

**EN245 (a): folded in.** It shares step.ts `sendMessage`. `send_sms`/`send_email` take an optional `tag_when_sent` ("Tag the contact when
it goes (optional)", in the step card through the catalog's fields; the step words add "…, and tag the contact "x" when it goes").
`sendMessage` passes it to `engine_begin` as `p_send.tag`; `engine_begin` (re-created from its newest body, 20261011050743, same
signature, grants restated) adds it once the gate says send, under the contact's send lock, with `engine.enrollment_id` set (the run is
the tag events' cause); a hold adds nothing; a contact at 50 tags keeps them and the message still goes; a malformed tag is 22023. The 13
ask templates (review requests in shared/appointment/b2b/consult/job-estimate/membership/ai-agency/funding, the rebook, two referral asks,
two win-backs) drop their `add_tag` step and set the tag on the first message. Every pack +1 (seed:packs: appointment 13, b2b 12, consult
12, job-estimate 13, membership 12, visit 13, ai-agency 15, credit-repair 12, funding 13, hvac 13, law-firm 12, plumbing 13, roofing 14).
Lint Q15 now requires the first message to set the asked tag ("sets its asked tag in a step of its own…"). Tests: `engine_steps.test.sql`
+5 (closed day: CLOSED_DAY and no tag; blank tag 22023; open: go and the tag); `templates-e2.test.ts` "a reply while the ask is held for
a closed day marks nothing" (fails on the old template shape: tag kept); the existing "a reply during the wait marks nothing, and the next
paid invoice asks" fails when engine_begin adds no tag; Q15 unit test rewritten on the real template (own step before the wait, right
before the text, after it). Content tests, the proposal snapshot version and two e2e version strings (design.spec v13, settings.spec
hvac/funding 13) updated.

**EN245 (b): not folded.** The hard-decline branch does not share 92-8's step/run code: a hard decline is not visible today
(`stripeFailure` keeps only the HTTP status, so the Stripe `decline_code` must be surfaced in `src/lib/connectors/stripe/client.ts` and
`src/lib/payments/providers/stripe.ts`), the branch itself is a per-code path that does not exist yet (on_fail is code-agnostic), and
the `failed_payment` template must change. It stays in Task 101.

## Gate (each once, in this worktree)

- `npx supabase db reset`, `npm run seed:packs` (13 new pack versions), `npm run demo:seed`: OK. `npm run gen:types`: no change after the
  reset (the C118 type was committed in efda322d).
- `npm run test:db`: 128 files, 6,163 tests, PASS.
- Unit (`npx vitest run`): 232 files, 5,375 / 5,375.
- Integration (`NODE_OPTIONS=--max-old-space-size=4096 npm run test:int`): 71 files, 709 / 709.
- `npm run typecheck`: clean. `npm run lint`: 0 errors, 2 warnings (both in `.superpowers/.../design/mock-src/*.mjs`, not this task's).
- e2e `workflows.spec`, `hq.spec`, `payments.spec`, `calls.spec`: 75 / 75 (7.2 min). Because the pack versions changed, also
  `design.spec` 41 / 41 and settings.spec's two pack-page tests 2 / 2 (the design test alone fails: it needs the spec's earlier tests).
- `npm run demo:reset`: OK.

TDD evidence: each new test was run against the code without its change (stash or a scratch mutant SQL body applied with
`supabase db query --local`, then restored) and failed as noted per carry above.

## Deviations

1. C126 not built (see above).
2. Commits f97a6b4f and efda322d each left one unit expectation red (`describe.test.ts` "UNKNOWN" literal; `polls.test.ts` call list),
   found by the first full unit run and fixed in ab04a787. Every commit after it is green.
3. C21 refuses a goal's go_to whenever the workflow has any approval timeout steps (as the go_to rule does for steps), not only when a
   run can sit there; the run-time stop covers the exact case. No pack template has a goal with go_to.
4. EN245 (a) sets the tag at the gate's "go", not at the provider's "done": a provider refusal after go (rate limit, transient) leaves the
   tag set while the step is retried later. The window needs a refusal and a reply inside its retry wait.

## Concerns for later

- `src/lib/hq/load.ts`: C126's remaining half after Merge 99.
- The C18 25% after-loop share is an assumption [A]; under heavy load the main loop gets 26 s of the 35 s tick.
- `signing_held_due` reuses `last_reminded_at` as its slot (reminders never read it for a signed or stopped signer).
- Lane 2 (Task 99) touches neither step.ts, run.ts, publish-check.ts, ai/step.ts, gbp.ts, signing/mail.ts nor the packs; merge risk is
  only `database.types.ts` and migration order (mine sort after 20261016121723).

# Fix round 1 (task-92-8-review.md: I-1, I-2, M-1 to M-7)

Commit f415c076 (`fix(engine): Task 92-8 fix round 1`), migration `20261016150426_engine_fix_round_1.sql` (new; re-creates
`engine_begin` from 20261016132753, `engine_finish` from 20261011050742, `signing_held_due` from 20261016132045 and
`signing_due_reminders` from 20261013190247, only the changes below, same signatures, each function's grants restated exactly).

- **I-1 (tags full): done.** `engine_begin` answers a hold when the step has a "tag when it goes", the contact lacks it and already has
  50 tags: `{go: false, decision: hold, reason: TAGS_FULL, until: now + 24 h [A, as ZONE_NEEDED], fallback: task}`. Nothing is begun or
  sent. `step.ts` `gateDecision` holds the run and `tagsTask` makes one task per contact (engine_key `tags_full:<contact>`, masked, at most
  200 characters): "<first last> has 50 tags, the most a contact can hold. Remove one so this message can go." ("This contact" with no
  name). `describe.ts` words the reason ("the contact has 50 tags, the most a contact can hold"; the run log reads "Held: …, tries
  again …"). pgTAP (engine_steps): a 49-tag contact gets the message and the tag (50 then); a 50-tag contact is held TAGS_FULL with a task
  fallback and nothing is begun, sent or tagged. Unit (step.test): the hold and the task row. Mutants: no TAGS_FULL check fails the two
  pgTAP cases; no task call fails the unit test.
- **M-1 (EN245 residual): done here, not carried.** engine_finish is the one place every outcome is recorded, so it is the clean hook:
  `engine_begin` keeps the tag on the step row (new column `step_runs.tag_when_sent`, 1 to 50 characters) and `engine_finish` adds it
  when the status is `done` or `unknown` (may have gone, never sent again), with the run as the tag events' cause. A refusal (`failed`),
  a released step (engine_hold deletes the step row) or a reply before the provider takes the message leaves no tag. pgTAP: after go the
  step row has the tag and the contact none; after `done` the contact has it and its `contact.tag_added` event names the run; a
  `failed` outcome adds none. Mutant: no tag in engine_finish fails three cases. Remaining edges (accepted): a tag added elsewhere between
  begin and finish can leave no room at 50 (the message has gone, so no tag); a person's Retry or Skip or a workflow deleted marks a
  begun step unknown without engine_finish, so no tag then.
- **I-2 (signing scan): done.** Both `signing_events` subqueries of `signing_held_due` and all four of `signing_due_reminders` add
  `e.client_id = s.client_id`. `signing_held_due` also joins the request by client and reads only requests that ended in its 7-day
  retry window [A: the same 7 days it retries for; a request that ended earlier can never be claimed] through
  `r.status in ('signed','declined','voided','paper_requested') and r.updated_at > now() - 7 days` (updated_at is at or after the end,
  so none is missed), ordered by `r.updated_at, s.id`, with a new partial index `signing_requests_ended_idx (updated_at) where status in
  (…)`. EXPLAIN (local, `enable_seqscan = off`, via psql in the lane-1 container): every `signing_events` read in both claims is
  `Index Scan [Backward] using signing_events_signer_idx`, `Index Cond: ((client_id = s.client_id) AND (signer_id = s.id) [AND (at >= …)])`
  (6 in signing_held_due, 4 plus one in signing_due_reminders); the request filter (status, updated_at) sits on the request scan, so the
  events are read only for signers of recently ended requests. On the tiny local data the planner walks signers by their primary key;
  with real statistics the ended-requests index can drive it.
- **M-2 (C18 reserve): done for polls.** Polls are claimed only while `POLL_MIN_BUDGET_MS` (10 s) is left before the loop's end
  (`loopEnd`), and a poll is given `loopEnd` as its deadline, so no poll is claimed after the cut-off or runs into the after-loop share.
  Unit (polls.test): a 40 s tick gives the poll 30 s; a 12 s tick (9 s of loop) claims no poll; each fails on its mutant. Not done:
  going back to the loop when the after-loop jobs find nothing (it would need its own share for the alerts and results emails after it);
  a `ponytail:` note marks it.
- **M-3 (C114 side effects): noted.** step.ts's auth-wait comment now says the 72 h to reconnect count from the step's first failure, so
  a 429 (or a transient failure) on the same step before shortens it; a 429 followed by a long quota hold makes the first retryable
  failure after it final. Both follow the E1 ruling's strict 72 h total, as TRANSIENT already did. No code change.
- **M-4: done.** The goal rule's words: "The goal "…" could take a run out of a timed-out approval's steps to steps it was to approve.
  Choose a step inside that approval's timeout steps, or end the run." The rule itself is unchanged (accepted by the review).
- **M-5: done** (the I-1 and M-1 cases above, plus a gate block (NO_EMAIL) that sends and tags nothing, and a staff notice with a tag
  refused 22023). engine_steps.test.sql plan 99 → 113.
- **M-6: accepted, no change** (the review: narrower than M1's original). A failed or paused run keeps its approver's task while the run
  can still be resumed at its approval.
- **M-7: noted for a bisect.** f97a6b4f and efda322d each fail one unit expectation on their own; ab04a787 fixes both.
- Review note (a contact who can never be reached gets a new run and task at every trigger now that the tag waits for the send): left as
  EN245 intends ("asked next time"); worth one line in the pack notes when they are next edited.

## Fix round 1 gate (each once)

- `npm run test:db`: 128 files, 6,172 tests, PASS (engine_steps plan 113).
- Unit: 5,377 / 5,378. The one failure is `tests/unit/proposals/what-if.test.ts` timing out at 30 s under the full run (the known flake
  the review also saw, carried to 92-12); alone 19 / 19.
- Integration (`NODE_OPTIONS=--max-old-space-size=4096 npm run test:int`): 71 files, 709 / 709.
- `npm run typecheck`: clean. `npm run lint`: 0 errors, 2 warnings (the same two `.superpowers` mock files).
- e2e `workflows`, `hq`, `payments`, `calls`, `design`, `settings`: 127 / 127 (12.7 min), no flaky.
- `npm run demo:reset`: OK.
