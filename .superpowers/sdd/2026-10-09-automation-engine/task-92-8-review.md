# Task 92-8 (engine core) review

Range 96a9a4fb..2caa3936 on feat/automation-engine (lane 1). Reviewer: opus. Read: pc-context, review-common, the 92-8 plan rows and each
row's source review (T31b M3, T72 m6, T32 M1/M4, T93 re-review gaps 1-2, T33 re-review m2/m3, ledger l.518 E1 ruling, T85a M9,
T98-1 C33/C126), ruling EN245, Task 100 re-review 3 R3-m1, the report and the package diff. The checkout was not changed: every
mutation below was applied, tested and reverted at once (`git diff` clean after each; SQL mutants ran inside rolled-back transactions,
or were restored and checked by md5 of the function source, config and ACL).

1. **Spec Compliance:** ✅ for every carry in scope (C02, C18, C20-C23, C84, C85, C114, C118) and EN245 (a). C126 is correctly
   deferred. Two Important findings are in the new code, not in the carries' asks.

   ⚠️ Could not verify:
   - the e2e specs other than `workflows.spec` (the implementer reports hq, payments, calls, design and settings green);
   - the scale of I-2 on real data (proved by plan and index list, not by a load run);
   - commits f97a6b4f and efda322d on their own (not checked out; the report's account is consistent with ab04a787's diff).

## Each carry against its source

| Carry | Source asked | Built | Test that fails without it (mutation, reverted) |
|---|---|---|---|
| C02 | `DB_${code ?? "UNKNOWN"}` in gbp `codeOf` | gbp.ts:64 and step.ts `failureCode` (both producers) | gbp.test "noted DB_UNKNOWN" fails with `"unknown"` ✓ |
| C18 | claim only what time allows; stop starving the after-loop jobs | 25% reserve (`loopEnd`), `min(10, floor(left/1 s))` | client-messages-run "busy tick": fails with `loopEnd = deadline` ✓ and with a fixed 10 ✓ |
| C20 | close `approval:<run>:%` wherever a run ends, one place in SQL | trigger `approval_task_closes` + private definer | engine_run_end: no trigger fails 4 ✓; a trigger that fires on any update of an approval wait fails the hold/re-arm case ✓ |
| C21 | refuse a goal's go_to out of a timeout list at publish | publish rule + run-time stop (APPROVAL_TIMEOUT) | publish-check case fails without the rule ✓; step.test fails without the run-time stop ✓ |
| C22 | count an approval as a wait | publish-check.ts:87 | "reply after an approval" fails ✓ |
| C23 | refuse a go_to at or before the reply | go_to step and goal | 2 go_to cases fail ✓; the goal case fails ✓ |
| C84 | no `usage_take` without a key | `aiConfigured` before `usage_take` | ai-review-reply "no AI key" fails (replies 1) ✓ |
| C85 | drop `pounds?` | done | ai/step "10 pounds", "40 pound bag" fail with it back ✓ |
| C114 | RATE_LIMIT starts `first_failed_at` (strict 72 h) | engine_hold from 105546 + one word | engine_run_end C114 fails ✓; engine_steps :377 fails ✓ |
| C118 | the tick retries held signed-copy and cancelled emails | `signing_held_due` + `resendHeld` + tick step | no tick step fails 2 ✓; no `decision = 'hold'` fails the blocked case ✓ |
| EN245 a | tag only when the gate lets the message go | `p_send.tag` in engine_begin after the gate | engine_steps: tag added on a held message fails "and adds no tag" ✓; no tag passed from step.ts fails 4 templates-e2 tests ✓ |
| C126 | per-client HQ reads to SQL | deferred | confirmed: lane 2's 3bf7aa27 rewrites the same `loadSetup` lines (src/lib/hq/load.ts:12-32, the contacts probes) |

## SQL

- **Newest bodies.** `engine_hold`: diffed against 20261013105546; the only change is `'RATE_LIMIT'` in the `first_failed_at` list (and
  `create or replace` for the old `drop`/`create`, same signature). `engine_begin`: diffed against 20261011050743 (no newer body);
  the only changes are the tag check and the tag block. No other migration re-creates either.
- **Grants (live DB).** engine_begin, engine_hold, signing_held_due: postgres + service_role only. enrollments_close_approval_task:
  postgres only. One overload each. All four `security definer`, `search_path=""`.
- **No oracle.** The new and changed functions are service-role only; the trigger function has no grant. A malformed tag is a 22023
  with a fixed message.
- **Migrations** are new, sort after feat's newest (20261016121723), and are not edited after their commit.

## Run semantics (no regression found)

- **Exactly once / crash resume.** The tag is written in engine_begin's transaction with the step row and the message row, so it
  commits or rolls back with them; a resumed step (`existing`) never touches it. STALE and the visit limit return before it.
- **Leases.** engine_hold's release still frees only a step begun under this lease (body unchanged). `signing_held_due` is a CTE
  claim with `skip locked`, one slot per `last_reminded_at`, so two ticks never take the same signer.
- **Quiet hours / closed days.** The tag is after `decision is distinct from 'send'` returns, and after the NO_EMAIL override.
- **Stop-on-reply / goals.** C21's run-time stop sits after `settle` and the goal line, before `apply`; exit goals unchanged.
- **Holds / retries / 72 h (C114).** Judged acceptable: it is the E1 ruling's "strict 72 h total", and it matches TRANSIENT. A
  receiver that answers Retry-After 72 h now ends after one wait (next 429: `retryDelayMs` → null). Side effects in M-3.
- **Money (EN230).** No money step, provider or ladder rung changed; EN245 (b) is not folded (agreed: it needs Stripe's decline code
  surfaced first and a per-code branch, Task 101).
- **Deadlocks.** The new `update contacts` takes the row lock already held `for share` under the per-contact send lock; FK
  `key share` locks do not conflict with a non-key update. Same profile as engine_apply's `tag_add`.

## EN245 (a)

- Set only when the gate says send: ✓ (code and the closed-day pgTAP).
- Atomic with the send decision: ✓ (one transaction, under `send:<contact>`).
- A held message sets no tag: ✓ (tested). A gate refusal sets no tag: ✓ (same return; not tested separately, M-5).
- Q15 requires it: ✓ (`claim === firstSend`; the unit test fails a tag step before the wait, right before the text, and after it).
- **The named residual** (go, then a provider refusal, then a reply during the retry hold): **acceptable, Minor (M-1)**. It is strictly
  narrower than both the pre-92-8 template (tag step before the text) and R3-m1. It needs a refusal and a reply inside the hold. Worse
  cases than the report names, still the same class: a CONNECTION_INVALID hold lasts until reconnect, up to 72 h; a run that then fails,
  a GHL_DND release, or a TEXT_TOO_LONG after the first-text intro also leave the tag with nothing sent. In each, staff see a held or
  failed run. Fix later (Task 101): add the tag in engine_finish on `done`/`unknown` instead (pass it through the step row), or remove it
  on release when this begin added it.

2. **Strengths**
   - Each carry fixed where all callers route through: C02 at both producers, C20 as one trigger (every Remove, Skip, goal, reply,
     workflow delete), C84 before the count, EN245 inside engine_begin rather than in TypeScript.
   - Every new test failed on its mutation (17 mutations, table above, plus four SQL mutants).
   - Bodies copied exactly from the newest; grants exact; no overloads; types and the admin-client guard updated.
   - C118 never re-sends a lost outcome (`email_unknown`, a message `sending`/`unknown` since the end), stops at a block, a deleted
     client and 7 days, issues the fresh copy link only once the gate lets the email go.
   - The ask templates (13, counted) now set the asked tag on their first message; Q15 enforces it.

3. **Issues**

### Critical

None.

### Important

**I-1. A contact at 50 tags gets the message but never the asked tag, so it is asked again at every trigger.**
- Where: supabase/migrations/20261016132753_send_step_tag_when_sent.sql:83-86 (`… and cardinality(k.tags) < 50`).
- What: at 50 tags the update adds nothing and the message still goes. The ask's "asked" check then never holds, so each paid job,
  visit or win-back trigger sends the ask again.
- Proved on lane 1 (probe inside a rolled-back transaction on engine_steps' fixtures): contact with 50 tags → engine_begin
  `go=true`, `asked_50` absent, 1 message. The same contact through `tag_add` raises "A contact keeps at most 50 tags" (23514).
- Why it matters: before 92-8 the templates' `add_tag` step (default on_fail `stop`) refused at 50 and the run failed visibly with
  nothing sent. Now the guard this change exists to protect (ask once) silently fails. 50 is not rare for migrated GHL clients: imports
  cap a contact at exactly 50 (20261008113918), and older rows can hold more.
- Fix: when the tag is missing and the contact is at 50, answer the gate as a block (e.g. `TAGS_FULL`, fallback `task`), so nothing
  goes and staff see why, as `tag_add` does. One pgTAP case (50 tags: no message, no tag, the block reason).

**I-2. `signing_held_due` scans every signing event once per stopped signer, every tick and every kick.**
- Where: supabase/migrations/20261016132045_signing_held_retry.sql:23 and :24-26 (`… from public.signing_events e where
  e.signer_id = s.id …`).
- What: neither subquery names `e.client_id`. The only index on signing_events is `(client_id, signer_id, at)`, which cannot serve
  `signer_id = x` alone (PostgreSQL 17, no skip scan). EXPLAIN on lane 1 shows `SubPlan 1 → Seq Scan on signing_events, Filter:
  signer_id = s.id AND kind = 'voided'`. The `since` subplan runs for every signer of every declined, voided or paper request ever
  (nothing bounds `r` by time), and the claim runs in every 30 s tick and every kick.
- Why it matters: cost is stopped signers × all events, and both grow without end (5-year records). It sits in the tick every client
  shares.
- Fix (one clause each): add `e.client_id = s.client_id` to both subqueries (the existing index then serves them), and bound the
  stopped set, e.g. `r.status in ('signed','declined','voided','paper_requested')` plus a time bound on the request. Out of scope but
  same fix: `signing_due_reminders` (20261013190247) has four such subqueries per live signer; carry it.

### Minor

**M-1. EN245 (a) residual after go** (see above): acceptable now; fix in Task 101 by tagging at engine_finish (`done`/`unknown`) or
undoing the tag on release. src/lib/automation/step.ts:1275, migration :83.

**M-2. C18's reserve is time-based only.** src/lib/automation/run.ts:165, :188-195.
- Polls are claimed while 10 s are left to the *deadline* and run up to it (`spec.run({ …, deadline })`), so a poll claimed at ~25 s
  can use the whole reserve; a long step in the last round (an AI call up to 60 s) can too. Passing `loopEnd` as the polls' deadline
  and claim check closes the first.
- When the after-loop jobs have nothing to do the tick idles to its deadline instead of going back to the loop. With the 30 s cron and
  35 s budget the main loop now runs ~26 of every 30 s under sustained load (two ticks' loops no longer overlap); kicks run 6 of 8 s. It still
  drains (each round claims its batch; the next tick continues). Acceptable as [A]; consider re-entering the loop with what is left.

**M-3. C114's side effects.**
- A 429 earlier on the same step now shortens a later CONNECTION_INVALID wait (step.ts:1154: `first_failed_at + 72 h`), so an owner
  may get far less than 72 h to reconnect.
- A 429 followed by a long quota hold (Resend monthly; quota reasons keep `first_failed_at`) makes the first retryable failure after
  the hold final.
- Both follow "72 h total" and TRANSIENT already behaves so; note them in the ruling or docs.

**M-4. C21's publish rule is broader than the risk** (deviation 3), publish-check.ts:109-110.
- Any goal go_to to the main line is refused once any approval has timeout steps.
- A goal go_to *into* a timeout list from the main line is allowed, and would run those steps with no timeout.
- The run-time stop covers the exact case. Accept; the message could say what to do ("Choose a step inside that approval's
  timeout steps, or end the run").

**M-5. Test gaps** (engine_steps.test.sql EN245 block): no case for a gate *block* (only a hold), the internal-purpose tag refusal,
the tag events' cause (`engine.enrollment_id`), or 50 tags (I-1).

**M-6. C20 keeps the approver's task open for a failed or paused run.** The Approvals page lists only active runs, so until the run is
resumed the task points at an empty page. Narrower than M1's original; acceptable.

**M-7. Commits f97a6b4f and efda322d are not green alone** (one unit expectation each, fixed in ab04a787). Not a blocker: the head is
green. Note it for a bisect.

### Notes (no finding)

- With the tag set only on go, a contact who can never be reached (no phone and no email, or blocked on both) gets a new run, and a
  staff task when the block's fallback is a task, at every trigger. Before, the early tag stopped it after the first. EN245 intends
  "asked next time"; worth one line in the pack notes.
- Other `DB_unknown` spellings remain in log-only codes (src/lib/connectors/invites.ts:45, src/lib/automation/polls.ts:50, the connect
  routes). No column check reads them, so this is not a C02 gap.
- C126: what remains (switched-on workflows under the 1,000-row cap, load.ts:23) is in the same function lane 2 rewrites; do it after
  Merge 99.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** Every carry is fixed as its source asked, each with a test that fails without it, and no run-semantics regression was
found. But the new "tag when it goes" silently drops the asked tag at 50 tags (the message still goes, so the person is asked again at
every trigger), and the new held-email claim adds an unbounded per-tick scan of all signing events. Both are small fixes: one
migration and one pgTAP case each.

## Runs (lane 1)

- `npm run test:db`: 128 files, 6,163/6,163, PASS.
- `npx vitest run` (unit): 5,374/5,375. The one failure is `what-if.test.ts` timing out at 30 s under load (known flake, carried to
  92-12); alone 19/19.
- Integration: ai-review-reply, templates-e2, signing-staff 35/35. Full `test:int`: 71 files, 709/709.
- SQL mutants (rolled back): tag on a held message (1 fail), engine_hold without RATE_LIMIT (1 + 1), no trigger (4), a wide trigger (1).
  Persistent mutant `signing_held_due` without `decision = 'hold'` (1 fail), restored, md5/config/ACL identical.
- TS mutants (reverted, `git diff` clean): T1 loop to deadline, T1b fixed 10, T2 goal stop, T3 approval wait, T4/T4b go_to and goal
  loop, T5 goal publish rule, T6 pounds, T7 DB_unknown, T8 key check, T9 tag not passed, T10 no held-email step: each fails its test.
- Probe: 50-tag contact through engine_begin and tag_add (I-1).
- e2e: `npx playwright test tests/e2e/workflows.spec.ts`: 49/49 (6.7 min).
- `npm run demo:reset`: OK. The checkout's tracked files are unchanged by this review (the plan and progress edits at 10:58 are
  another session's).

---

# Re-review 1: fix round 1 (2caa3936..f415c076, commit f415c076)

Scope: I-1, I-2, M-1 to M-7, and anything the fix diff newly breaks. Read the report's "Fix round 1" section and the package diff.
Method: each fix was mutated and the mutation reverted (SQL mutants inside rolled-back transactions on lane 1; TS mutants with
`git checkout` and a clean `git diff` after each). The checkout was not changed.

1. **Spec Compliance:** ✅. I-1, I-2, M-1, M-2, M-4 and M-5 are ADDRESSED. M-3 and M-7 are noted as asked, and M-6 is accepted.

   ⚠️ Could not verify: the e2e specs were not re-run (the implementer reports 127/127); the I-2 plan on real data (see below).

## Newest bodies, grants

- Migration 20261016150426 is new and sorts last. Each re-created function was diffed against feat's newest body:
  - `engine_begin` against 20261016132753;
  - `engine_finish` against 20261011050742 (no newer body);
  - `signing_held_due` against 20261016132045;
  - `signing_due_reminders` against 20261013190247 (no newer body).
- Each differs only by the listed changes, with the same signatures.
- Live DB: each of the four is `security definer`, `search_path=""`, executable by postgres and service_role only, with one overload
  each. The new column, its check (1 to 50 characters) and the partial index are present.

## Findings

**I-1 (tags full): ADDRESSED.**
- The check sits after the gate says send and after the NO_EMAIL override, under the per-contact send lock. A contact that lacks the
  tag and already has 50 tags gets `{go:false, decision:hold, reason:TAGS_FULL, until: now + 24 h, fallback: task}`.
- The return comes before the step row and the message row, so nothing is begun or sent.
- `gateDecision` holds the run and `tagsTask` upserts one task per contact (`tags_full:<contact>`, ignore duplicates; masked; at most
  200 characters), the same pattern as ZONE_NEEDED. `describe.ts` words the reason.
- The 24 h hold is marked [A]. TAGS_FULL is not in engine_hold's failure list, so the run re-holds daily until a tag is removed or the
  run ends, as ZONE_NEEDED does. Accept.
- pgTAP covers 49 tags (message, tag, 50 then) against 50 tags (held TAGS_FULL with a task fallback; 0 steps, 0 messages, no tag).
- Mutations:
  - the cap moved to 51 fails pgTAP 112 and 113;
  - removing the `tagsTask` call fails the step.test case.

**I-2 (signing scan): ADDRESSED.**
- Every `signing_events` subquery in both claims names `e.client_id = s.client_id`: 2 in `signing_held_due`, 4 in
  `signing_due_reminders`.
- The composite foreign keys (`signing_events (client_id, signer_id) → signing_signers (client_id, id)`, and the signers to their
  request) make that equivalent: no row can be dropped.
- `signing_held_due` reads only ended requests with `updated_at` in the 7 days. The `set_updated_at` trigger on signing_requests
  keeps `updated_at` at or after `signed_at` and after the stop, so the window is a superset of `k.since`'s and none is missed.
- The partial index `signing_requests_ended_idx (updated_at) where status in (…)` matches the predicate.
- **EXPLAIN caveat: accepted.** My EXPLAIN with `enable_seqscan = off`:
  - every events probe is `Index Scan [Backward] using signing_events_signer_idx`, `Index Cond: (client_id = s.client_id) AND
    (signer_id = s.id) [AND at >= …]`;
  - the request side is `Index Scan using signing_requests_ended_idx`.
- Tiny tables cannot show the join order the planner will pick at scale. But every index the bounded plan needs now exists:
  - ended requests by `updated_at`;
  - their signers by `(client_id, request_id)`;
  - events by `(client_id, signer_id, at)`.
- Each probe is now an index lookup, so the cost is no longer stopped signers × all events.

**M-1 (tag at the outcome): ADDRESSED.**
- `engine_begin` keeps the trimmed tag on the step row. `engine_finish` adds it only for `done` or `unknown`, with the run as the
  cause, before the lease check (the message went, whatever the run did since).
- A refusal leaves no tag: `failed` adds none (pgTAP 110; a mutant that tags every outcome fails it).
- A release leaves no tag: engine_hold deletes the step row, and with it the tag. The next begin writes it again.
- A reply before the provider takes the message leaves no tag:
  - the run is ended while the step is begun;
  - a refused send releases, so no tag;
  - a send that went records `done` through `engine_finish` even without the lease, so the tag lands, which is right.
- GHL_DND's release and the TEXT_TOO_LONG `failed` outcome now leave no tag either.
- **`unknown` should tag: agreed.** It is the engine's at-most-once rule (EN45b): a message that may have gone is never sent again, so
  it counts as asked. Not tagging it would risk a second ask, which is worse than a missed one. `settle()` and the
  SENDER_CHANGED/IDEMPOTENCY_KEY_EXPIRED paths both go through `engine_finish('unknown')`, so they tag too.
- The report's accepted edges are right:
  - a tag added elsewhere between begin and finish can leave no room;
  - Retry, Skip and workflow delete mark a begun step unknown without `engine_finish`.

**M-2: ADDRESSED.**
- Polls are claimed only while `loopEnd - now > 10 s`, and each is given `loopEnd` as its deadline.
- Two unit tests cover it. The mutant that gives the poll the tick's deadline fails the first; the one that claims against the tick's
  deadline fails the second.
- The idle-tick remainder carries a `ponytail:` note. Accept.

**M-3: noted** (step.ts auth comment). **M-4: ADDRESSED.** The goal message now says what to do: "Choose a step inside that approval's
timeout steps, or end the run." **M-5: ADDRESSED** (the cases are listed under R1-m1 below). **M-6: accepted.** **M-7: noted.**

## New issues

### Critical

None.

### Important

None.

### Minor

**R1-m1. No test pins "`unknown` adds the tag".**
- Where: supabase/tests/engine_steps.test.sql. The fix-round cases cover `done` and `failed`; the M-5 cases (NO_EMAIL block, staff
  notice refused, the tag event's cause, 49/50) are all present.
- A mutant that tags only on `done` passes all 113 pgTAP cases. That mutant would allow a second ask after a lost outcome.
- Fix: one case that begins a tagged message, finishes it `unknown`, and expects the tag. It can go with the next engine_steps edit.

### Note (no finding)

- Tagging at the outcome widens the double-ask window for asks with no wait before the message (consult `referral_ask`,
  `win_back_lapsed`). Before, the window ran from the second run's check to the first run's begin. Now it runs to the first run's
  finish, which adds one provider call (about a second).
- Two triggers for one person must land inside it, and the send caps may still stop the second. Asks with a wait re-read the tag after
  it and are unaffected. Accept.

## Runs (lane 1, at f415c076)

- `npm run test:db`: 128 files, 6,172/6,172, PASS. engine_steps baseline 113/113.
- SQL mutants (rolled back): tag on `done` only (0 fail, R1-m1); no tag in engine_finish (3 fail); tag on every outcome (1 fail); cap
  at 51 (2 fail). Live function sources unchanged after (md5).
- TS mutants (reverted): no tags task (1 fail); poll given the tick's deadline (1 fail); poll claimed against the tick's deadline
  (1 fail). step, polls, describe and publish-check unit files at head: 416/416.
- EXPLAIN of `signing_held_due`'s selection with `enable_seqscan = off` (above).
- Full `test:int`: 71 files, 709/709. `npm run demo:reset`: OK. No tracked code file changed.

## Assessment

**Task quality:** Approved

**Reasoning:** Both Important findings and every Minor the round took on are fixed with tests that fail on their mutants, and the
functions are re-created from feat's newest bodies with exact grants. The one gap left (no test for "`unknown` adds the tag") is Minor
and does not change behaviour.
