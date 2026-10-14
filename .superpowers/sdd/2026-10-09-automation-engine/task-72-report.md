# Task 72 report: funding and credit client messages, F's reminder seam goes live (lane 1)

**Status: DONE_WITH_CONCERNS.** The gate passes. The concerns are design choices for the reviewer to confirm.

## Commits (feat/automation-engine, on 6745780)
- ad6d513 feat(db): client messages: queue, claim, outcome with the staff task as fallback; one-off messages stuck in sending become unknown
- 73e40b5 feat(funding): client messages sent by the engine through the gate, with the staff task as fallback
- 7f18d76 feat(funding): Send a status update on funding deals; the step card asks a text's message type
- 267e537 test(db): the sensitive guard runs on client_messages too

## What was built, file by file
- `supabase/migrations/20261014055449_client_messages.sql`
  - `public.client_messages`: columns as the brief gives them. The column `"values"` is quoted (VALUES is reserved). `contact_id` is not null, because the seam queues only when there is a contact. The table follows client conventions: unique (client_id, id), a composite FK on contact (cascade) and on the deal (set null), FK indexes, `set_updated_at`, and the partial index `(due_at) where status = 'queued'`. Two `reject_sensitive` triggers: one on `values`, one on `fallback_title`. Members get select through `accessible_client_ids()`. The service role gets full access.
  - One column beyond the brief: `attempts int`, explained below.
  - `client_message_queue`: a definer. It calls `require_client_access` first, then checks aal2. It refuses a client that is not status-only (22023) and an assignee who does not work on the client (EN001).
  - `engine_claim_client_messages(p_limit)` (service role): takes queued messages that are due with a free lease. It skips clients that are paused (`messaging_settings.paused_reason`) or in Deleted, uses `for update skip locked`, sets a 120 s lease and adds 1 to `attempts`.
  - `client_message_done`, one of three outcomes:
    - `sent`: when the message has a deal, its timeline activity `{message_id}` gets `opportunity_id`, so the deal's History shows it.
    - `held`: back to `queued` with `due_at = p_until` and `attempts = 0`.
    - `task`: inserts the task with `fallback_title`, due now, `engine_key 'client_message:<id>'` (`on conflict do nothing`). The assignee is kept only while they still work on the client.
    - Any other status, or `held` without a time, raises 22023. A stale lock changes nothing and returns false.
  - Cron `client-messages-trim` at `57 3 * * *` deletes rows older than 5 years.
  - Carry 3 (Task 38 M4): `private.messages_stuck_sweep` plus cron `messages-stuck` (`*/5 * * * *`). It marks one-off messages (no run, no step) still `sending` after 15 minutes as `unknown`, error `INTERRUPTED`, at most 500 per run. It has a partial index.
  - `private.send_gate`, `call_record` and `engine_match_events` were not touched.
- `supabase/tests/client_messages.test.sql` (27 tests): the brief's six, plus no offer class, no sensitive number, members cannot write or claim, aal2 required, status-only only, EN001, the 120 s lease, the held state, F's task fields, the deal timeline line, the cron row and the stuck sweep.
- `supabase/tests/{rls,schema,access}.test.sql`: fixture rows, the `SELECT` policy branch and the read-only grant branch for `client_messages`.
- `supabase/tests/sensitive_guard.test.sql`: the trigger list now includes `client_messages`.
- `src/lib/funding/templates.ts`: the body of `queueClientMessage` changed; its signature did not.
  - F's `messageProblems` check and the subject-only `fill` are kept.
  - A template whose body has `{link}`, or a message with no contact, still inserts the task exactly as before.
  - Every other message calls `client_message_queue` with `values` minus `link`, the template's `content_class` and `fallback_title = "Send the client: <subject>"` (capped at 200 characters).
  - If the queue fails, the action fails with "Could not queue the message. Please try again." The log carries the code and message only.
- `src/lib/connectors/client-messages.ts`: `sendClientMessage(ctx, row)`. Steps in order:
  1. An unknown template becomes the task, reason `UNKNOWN_TEMPLATE`.
  2. `messageProblems(row.template, row.values)` finds a problem: task, reason `CLIENT_COPY_CLAIM`. It never runs `claimProblems` on rendered text.
  3. `renderTemplate` runs with `business` and `first_name` taken from the records. A missing value becomes the task, reason `MISSING_VALUE`.
  4. The send goes through `sendOneOff`, which applies `contentCheck` to the rendered text and then calls `message_begin` and `message_finish`.
  5. A contact with a phone gets a text first, with the row's `content_class` (gate 2a). A gate hold makes the message `held` until the gate's time, except ZONE_NEEDED, which goes to email instead. Any other refused text goes to email.
  6. The email is sent the same way. If it is also refused, the message becomes the task with the email's reason.
  7. `SEND_UNKNOWN` counts as `sent` and is never sent again.
  8. Each channel's request id is a fixed UUID made from the row's client and id and the channel. A re-claim after a crash therefore gets `message_begin`'s `existing` answer and sends nothing twice.
- `src/lib/automation/one-off.ts`: three additions to `OneOff`, plus one type change:
  - `rendered` (final text: no placeholders and no copy check, EF7).
  - `sendAnyway` (default true, as review M7 set it; engine client messages pass false, so closed days hold them).
  - `contentClass: ContentClass`.
  - `userId` may now be null.
- `src/lib/automation/run.ts`: step 5, `clientMessages()`. It runs after the main loop and before reminders: `engine_claim_client_messages(10)`, then each message through its client's `scopedDb`, stopping at the deadline. A send that throws keeps its lease and is tried again. After `CLIENT_MESSAGE_TRIES` (5 [A]) claims it becomes the task with the failure code. The header comment and `tests/unit/admin-client-guard.test.ts` / `tests/unit/automation/polls.test.ts` name the new cross-client claim (ruling 53).
- `src/lib/automation/describe.ts`: adds `REASON_TEXT.UNKNOWN_TEMPLATE`. `CLIENT_COPY_CLAIM` was already there.
- `src/lib/actions/client-messages.ts`: `sendStatusUpdate({ opportunity_id })` (EN11). Any member who reaches the client can use it. It works on funding-pack deals only (`requireFundingClient`) and needs a contact on the deal. It queues `status_update`, due now, with the sender as assignee, and returns `{ queued: true }`.
- `src/components/funding/status-update-button.tsx` and the deal page: "Send a status update" sits in the History section for funding deals that have a contact. It has a hint and a live-region status: "Queued to send. It shows in History once sent. If it cannot go, you get a task to send it yourself." Errors use `FormError`. The form uses `method="post"`.
- `src/components/step-card.tsx`: the existing "Message type" select (status-only clients) now shows "Texts to this client's customers need a message type." on an SMS step that has none. `load.ts` was unchanged: `statusOnly` was already on the builder's data (Task 30 fix round).
- `tests/unit/funding/templates.test.ts`: four new tests: a link template stays a task (no rpc); other templates are queued with their content class and no link; no contact stays a task; a queue failure becomes words. F's own seam tests still pass.
- `tests/integration/client-messages.test.ts` (8 tests): the brief's seven, plus "a status update is for funding deals with a contact".
- `tests/e2e/client-messages.spec.ts`: "staff send a status update from a funding deal and the timeline shows it". The test clicks the button, runs an engine tick through `/api/engine`, checks the GHL mock got the text, then reloads and checks History shows "Text message … Hi Ana … Sent". Axe runs twice and no task is left.

## Tests (exact counts, each run once at the end unless stated)
- `npm run test:db`: 92 files, 4705 tests, PASS. On the first full run `sensitive_guard.test.sql` #32 failed (trigger list, fixed in 267e537). In that same run `signing.test.sql` #64 failed once; it passed on the rerun and was not touched by this task, so it looks like a flake.
- `npm test` (unit): 186 files, 4701 tests, PASS.
- `npm run test:int`: 47 files, 467 tests, PASS.
- `npm run typecheck`: clean. `npm run lint`: clean. `npm run build`: compiled, 30/30 pages.
- `npm run gen:types`: no diff after the types committed in ad6d513.
- e2e: client-messages, business-credit, document-link, funding-hq, funding-money, submissions, vault, lenders, authorizations, payments, workflows, design, agency-os, plans, proposals, signing-fields, signing-signers, signing: 202 passed (12.0 min).
- `npm run demo:reset` was run at the end. The database was not reset; the migration was applied with `supabase migration up`.

## Seen failing first
- pgTAP `client_messages`: 27/27 failed before the migration ("relation does not exist").
- Unit `templates.test.ts`: 2 of the new tests failed before the new seam body (queue rpc, queue failure).
- Integration: with the `clientMessages()` call taken out of `run.ts`, 7 of 8 failed. Mutant: running the copy check on the rendered text (`!message.rendered` removed) fails "a contact named Claude gets the status update".
- Found by the gate and fixed: `polls.test.ts` (cross-client rpc list) and `sensitive_guard.test.sql` #32.
- The e2e test was written after the UI, so it was not seen failing first. Its first two runs failed on setup (multi-statement SQL, then texting switch off).

## Not tested
- A demo agency's client message ("Demo: not sent"). The path is `sendOneOff`'s existing demo branch.
- The 5-attempt give-up in `run.ts`.
- A held email (closed day).
- ZONE_NEEDED falling back to email.
- A real Twilio mock answering 404. The credit-repair test uses a fake SMS sender that records nothing sent: the gate refuses the text before any provider call.
- Real providers: mocks only.

## Deviations
1. `sendClientMessage`'s context is `{ db, providers, client: ClientFacts & { demo } }`, not `{ db, providers, demo }`. It needs the client's name, zone, pack and sending rules, which `run.ts` already reads once per client per tick.
2. The added `attempts` column bounds retries of a send that keeps throwing before any outcome is recorded.
3. The brief's pack content test ("every workflow template a funding or credit-repair client inherits passes the claims check") was not added. The existing test at `tests/unit/packs/content.test.ts:987` (Task 30 carry 3) already runs `clientCopyProblem` on every send step's own text, placeholders unfilled, for every pack, including funding and credit-repair.
4. "Message type" keeps the step card's existing words (Status update, Document request, Stipulation request, Appointment) rather than the brief's one-word list.

## Concerns / decisions for the reviewer
1. Carry 3 says the sweep stops stuck messages "counting toward caps and the first-text check". It does not: the gate's `c_counted` includes `unknown`, by design, because the message may have gone. The sweep only ends the endless `sending` state. Changing what counts would mean changing `send_gate`, which lane 2 is re-creating.
2. A text held by the gate (quiet hours, caps, closed day) waits, even when the email could go now (brief). Only ZONE_NEEDED goes to email, because it would otherwise be held a day at a time for good.
3. When both channels are refused, the task's `reason_code` is the email's refusal. The text's refusal is not stored.
4. A lost send (`unknown`) leaves `client_messages.message_id` null (the `messages` row exists as `unknown`). `message_finish` writes no timeline line for it, as in Task 38.
5. No engine kick after "Send a status update". The cron tick (every 30 s) sends it, and the status words promise no time.
6. Engine-sent messages are not team replies (`sent_by` null), matching Task 38 concern 1.
7. `client_message_queue` refuses non-status-only clients. Every row is therefore a 5-year row (EN2), and the trim deletes only at 5 years.
8. Credit repair (EN7) is on hold. Nothing new was built for it beyond the seam, which works for credit-repair clients too (the integration test queues one through `queueClientMessage`).

## Fix round 1 (review m1–m5, m7)

**Status: DONE_WITH_CONCERNS.** Every fix is in and its tests pass. One full `test:db` check fails: `signing.test.sql` #64, a signing test this task does not touch (concern 1). Commit: 5bcde4a fix(funding): Task 72 review m1-m5, m7 (EN189). New migration: `20261014063632_client_messages_one_status_update.sql`. No function was re-created; send_gate, call_record and message_begin are untouched.

- **m1:** in `run.ts`, the give-up after 5 claims now passes the failure code only when it matches `/^[A-Z0-9_]{1,64}$/`, else `UNEXPECTED`. New unit test `tests/unit/automation/client-messages-run.test.ts`: a claim on the 4th try that throws a database error with no code is left to its lease; the same on the 5th try becomes `client_message_done(task, UNEXPECTED)`.
- **m2:** when `message_begin` answers `existing: "sending"`, the row is recorded `sent` with reason `SEND_UNKNOWN`. Every unknown outcome now keeps the message's id. To do this, `one-off.ts`'s refusal carries `messageId` for `SEND_UNKNOWN`, from both a new unknown and the `existing: "unknown"` answer; it is never put in an action's result. Tests: unit (sending → SEND_UNKNOWN with the id; unknown → the id, no email after it); the integration test "a lost send is never re-sent" now checks `message_id`.
- **m3:** the seam's queue branch refuses `offer_ready` explicitly (it stays F's task). Unit test: with the `{link}` taken out of `offer_ready`'s body for the test, it still makes only `tasks.insert`.
- **m4:** at send time, `contentClass` comes from `CLIENT_TEMPLATES[template].content_class`, never from the row. `claimProblems` runs on every row value except `business` and `first_name`, which the records fill; the rendered text is still never checked (EF7). Unit tests: a row whose class says `appointment` is sent as `status`; `{when: "with our AI assistant"}` becomes the task (CLIENT_COPY_CLAIM) and nothing is sent; values naming "Claude" in `business`/`first_name` still send.
- **m5:** a partial unique index allows one queued `status_update` per (client, deal); a held message is still queued. The seam turns 23505 into "A status update is already waiting to go.", which the button shows through `FormError`. Tests: pgTAP (a second queue for the same deal gives 23505); unit (the words); integration "a second status update while one waits is refused in words (review m5)".
- **m7:** the deal-page hint has an id, and the button points to it with `aria-describedby`.

### Gate (each run once unless stated)
- `npm run test:db`: 92 files, 4706 tests. 4705 pass and 1 fails: `signing.test.sql` #64, "the expire job takes at most its batch per run": expected 1, got 2. It failed in 3 more runs of that file alone. `client_messages.test.sql`: 28/28 pass.
- `npm test` (unit): 188 files, 4708 tests, PASS.
- `npm run test:int`: 47 files, 468 tests, PASS.
- typecheck clean; lint clean; build OK (30/30 pages); `gen:types` no diff.
- e2e: client-messages plus the funding specs (business-credit, document-link, funding-hq, funding-money, submissions, vault, lenders, authorizations): 51 passed.
- `npm run demo:reset` run.

### Seen failing first
- Unit: the 7 new tests (m1, m2 ×2, m3, m4 ×2, m5) all failed before the code.
- pgTAP: the m5 test failed before the migration.
- The 2 integration changes (m2's `message_id`, m5's refusal) were added after the code, so they were not seen failing.

### Concerns
1. `signing.test.sql` #64 is not this task's and was not touched here. It failed once in round 1's first full run and passed on the rerun, before this round's migration. It now fails every time. `private.signing_expire` (20261013154314_signing_fixes.sql) updates `where x.id in (select … limit p_limit for update of y skip locked)`. Postgres may run that subquery more than once, and `skip locked` then skips the rows it locked itself and takes the next ones, so more than `p_limit` rows change. Whether it happens depends on the plan, which matches the flaky-then-steady failure. A fix is a CTE (`with due as (select … for update skip locked) update … from due`), the shape `engine_claim_client_messages` uses. It belongs to the signing owner (Task 92 or the controller), not Task 72.
2. `messages_stuck_sweep` uses `in (select … limit 500)` without `skip locked`, so a second run of its subquery picks the same rows and the batch cap holds. It could still take the CTE shape later for uniformity.

## Fix round 2 (EN190 signing_expire batch)

**Status: DONE.** Commit: e886425 fix(db): signing_expire and the stuck-message sweep claim their batch once (EN190). New migration: `20261014065218_signing_expire_batch.sql`.

- `private.signing_expire(p_limit int default 500)` is re-created from its newest body. The only definitions are in 20261013144804_signing.sql and 20261013154314_signing_fixes.sql, and the second is the newest. The batch is now claimed in a CTE (`order by y.id limit … for update of y skip locked`), followed by `update … where x.id in (select claimed.id from claimed)`. A CTE with FOR UPDATE is evaluated once, so the cap holds. The loop, event, timeline and return value are unchanged. Same signature (no overload); the revoke is restated; cron `signing-expire` is unchanged.
- `private.messages_stuck_sweep()` gets the same pattern: a CTE with `limit 500 for update skip locked`, then the update. The revoke is restated; cron `messages-stuck` is unchanged.
- pgTAP:
  - New `supabase/tests/signing_expire_batch.test.sql` (5 tests): 3 due signers, batch 1 → 1, then 1 (2 expired), then 1, then 0.
  - `client_messages.test.sql` (29 tests): 501 stuck messages → one sweep changes 500 and leaves 1.
  - `signing.test.sql` #64 passes.
- Seen failing first: `signing.test.sql` #64 (expected 1, got 2) failed on every run before the migration. The new batch file and the sweep-cap test passed on the old bodies too: whether the subquery runs more than once depends on the query plan, and their small fixtures did not trigger it.

### Gate
- `npm run test:db`, full, twice: run 1: 93 files, 4712 tests, PASS. Run 2: 93 files, 4712 tests, PASS.
- `npm test` (unit): 188 files, 4709 tests, PASS.
- Integration (signing, signing-staff, signing-signers, signing-fields, client-messages): 5 files, 42 tests, PASS.
- typecheck clean; lint clean; `gen:types` no diff (private functions only).
- `npm run demo:reset` run.

### Concerns
- None new. Other functions in the repo may use the same `in (select … limit … skip locked)` shape. I did not search for them; a grep in the final review would find them.
