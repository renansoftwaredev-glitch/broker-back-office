# Task 102 review (hotfix C138: a customer's text reply shows on the contact page)

Commit 93f2ed20 on 7ae00346. Reviewed in `Worktrees\release-1` (detached at 93f2ed20; stack AI_CRM_Platform_Release 573xx, app 3300; db reset, seed:packs, demo:seed). Stack stopped when done.
Env note: `.env.local` was not read; the Supabase URL and keys were pinned through the environment to the release stack for vitest and Playwright.
Local note: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` carry release-1's skip-worktree port edits (57xxx, 3300). The checkout needed them cleared, so I saved them, checked out, restored them, and set skip-worktree again. `git status` shows only the untracked `.superpowers/` and `.design-scratch/` content.

## Verdicts

- **Spec verdict: MET.** All six checks hold in the code and in the runs below.
- **Quality verdict: Needs fixes.** Test-only fixes (2 Medium, 3 Low). The migration and the app code need no change. A mutation that removes the outbound filter from the backfill passes all 12 pgTAP assertions, and nothing in any test pins the definer, `search_path` or the grants.

Counts: Critical 0, High 0, Medium 2, Low 3, Info 2.

## Checks

1. **One activity per inbound message, none for outbound: holds.**
   - Writers of `messages`: the only `direction 'in'` insert is `handleInboundSms` (`src/lib/connectors/sms-inbound.ts:138`). Both the Twilio route (`twilio/inbound.ts:35`) and the GHL poll (`ghl-sms/inbound.ts:70`) call it. All other message inserts (`engine_begin`, `message_begin`, signing, `sms-inbound.ts:258` confirmation) are `'out'`. `scripts/seed-demo.ts` inserts `'out'`. No SQL function inserts `'in'`.
   - The trigger is `after insert ... for each row when (new.direction = 'in' and new.contact_id is not null)`. Outbound never matches. A duplicate (provider, provider id) raises 23505 and rolls back with no line (checked in a rolled-back transaction: 435 lines before and after). An update of an inbound row adds no line. `message_finish` and `engine_finish` are unchanged and still write the only outbound line.
   - An inbound `email` row would get an `email` line too (checked); no inbound email path exists today.
2. **Backfill: idempotent and inbound-only in the code.** Ad hoc run in a rolled-back transaction: 1 old inbound text with no line plus 6 outbound messages with no line (failed, blocked, sending, unknown, demo, sent). First run added 1, second run added 0, outbound got 0. It is dated at `messages.created_at`. The test does not prove the inbound-only part (Finding M1).
3. **Security: holds in the code.** `inbound_message_activity` is a definer with `search_path ''`, owner postgres, ACL `postgres=X` only. The backfill is an invoker with `search_path ''`, ACL `postgres=X` only. `service_role` and `authenticated` get "permission denied for schema private" calling either. No policy, grant or table change in the migration. A masked text (`card [number removed] and ssn [number removed]`) has its line, and the line's body is only `{"message_id": n}`; the timeline reads the stored, masked `messages.body`. The tests do not pin any of this except masking (Finding M2).
4. **Timeline: holds.** `Timeline` (`src/components/contact-sections.tsx:236`) handles `sms` and `email` activities the same for both directions through `messageText`. It shows "Text message, <time>" and "<first 80 chars> · Received" (`MESSAGE_STATUS.received`). The e2e test proves this on the contact page.
5. **Tests fail when the fix is removed:** yes for the trigger, with two gaps in the backfill and the security pins. See the mutation table.
6. **Newest bodies: holds.** The migration re-creates no existing function (two new functions and one new trigger, no `create or replace`). It is the newest migration in the tree (`20261016214710`, after `20261016205813`).

## Findings

### Medium

- **M1. The backfill's "inbound only" filter is not pinned by any test.**
  `supabase/tests/inbound_text_activity.test.sql:63-77` (code: `supabase/migrations/20261016214710_inbound_text_activity.sql:33`).
  The only outbound message in the file (`SMout`) already has its line from `message_finish`, so the `not exists` clause hides it from the backfill. Assertion 12 ("the backfill leaves outbound lines alone", line 77) counts the lines of `SMout` and stays 1 whether or not the filter exists.
  Failure scenario: someone edits the backfill to `where m.contact_id is not null` (mutation m6). All 12 assertions pass. On hosted data the next backfill (or a copy of it in a later migration) writes a timeline line for every outbound message that has no line: failed, blocked, sending, unknown and demo texts and emails. Staff would see a line, with the outbound text and a "Not sent" or "Demo: not sent" label, for each message that never went.
  Fix: before the backfill (line 64 section), add one outbound message with status `failed` (or `blocked`) and no line, and assert the backfill still returns 2 and that message has 0 lines.

- **M2. Nothing pins the definer, `search_path` or the grants of the two new functions.**
  `supabase/tests/inbound_text_activity.test.sql` (no assertion); code at `...inbound_text_activity.sql:13`, `:21`, `:27`, `:42`.
  This repo's convention pins them per feature (for example `client_trash.test.sql:198`, `enrollment_jobs.test.sql:269`, `resend.test.sql:83`). No suite-wide audit exists.
  Failure scenario: a later edit drops `set search_path = ''` from the definer, or adds `grant execute ... to authenticated` or `service_role` on either function (mutations m8, m9). The whole pgTAP suite still passes (131 files, 6256 tests, run with both mutations applied). A definer without `search_path ''` is open to a search-path hijack; a backfill callable by an API role could be run at will.
  Fix: one assertion on `pg_proc` for both functions: `prosecdef` true and `proconfig` `search_path=""` for the trigger function, false and the same for the backfill, and `has_function_privilege` false for `anon`, `authenticated` and `service_role` on both (the pattern in `resend.test.sql:83`).

### Low

- **L1. Activity time for a GHL reply is the poll time, so the timeline can put a reply after the message that answered it.**
  `supabase/migrations/20261016214710_inbound_text_activity.sql:17` (`new.created_at`); `src/lib/connectors/ghl-sms/inbound.ts:70` passes `receivedAt` but `messages` does not store it.
  Failure scenario: a customer texts through GHL at 10:00. A workflow or staff text goes out at 10:02. The poll stores the reply at 10:04. The timeline lists the outbound at 10:02, then the customer's text at 10:04, so the reply reads as an answer to the 10:02 text. The report says the order "is still correct, because both are stamped when stored". That holds only for Twilio (stored at once) and not for the GHL poll, which can be up to about 5 minutes late. The report does list the lateness itself as a known note. Fix would be to store the provider's time in `messages.created_at` for GHL (app change), or accept and word it correctly.

- **L2. The trigger path's timestamp is not tested apart from `now()`.**
  `supabase/tests/inbound_text_activity.test.sql:30-31` and assertion 1.
  Inside the test transaction `now()` is constant, so the first insert's `created_at` equals `now()`. Replacing `new.created_at` with `now()` in the trigger (mutation m10) passes all 12 assertions. Only the backfill part uses back-dated rows. Failure scenario: an importer or seed that inserts an inbound message with an explicit `created_at` would get a line at the wrong time and no test would catch it. Fix: insert one inbound text with an explicit `created_at` of a few days ago and compare.

- **L3. The GHL integration test covers only a STOP, not a plain reply.**
  `tests/integration/connectors-ghl-sms.test.ts:269-274`. The path is the same function, and the Twilio file covers plain replies, so the risk is small.

### Info

- **I1. Funding "last contacted" for a lender changes.** `supabase/migrations/20261011050730_perf_funding_query_shapes.sql:222` counts activities of type `call`, `sms`, `email` on a lender's manager and backup contacts. Their inbound texts now count, and the migration's backfill moves old values on hosted data. This reads as correct (a reply is contact); noting it so it is a known effect.
- **I2. The timeline shows the same icon and the label "Text message" for both directions; "Received" is the only cue.** This is what the brief asked for.

## Mutations tried (each reverted; the function and trigger definitions and ACLs checked again after)

Applied to the running database with the migration's own statements edited, run against the new pgTAP file, then restored from the migration text.

| # | Mutation | pgTAP (inbound_text_activity) | Integration | e2e |
|---|----------|-------------------------------|-------------|-----|
| m1 | drop the trigger | FAIL (assertions 1-3 and more) | FAIL, 4 tests (Twilio STOP, unknown number, repeat text; GHL STOP) | FAIL (new test only; 5 others passed) |
| m2 | trigger without the `direction = 'in'` condition | FAIL (6, 8, 12) | FAIL, 1 test (repeat text: the confirmation got a line) | not run |
| m3 | trigger without the `contact_id is not null` condition | FAIL (5) | not run | not run |
| m4 | trigger writes `{}` as body | FAIL (1, 2, 3, 9) | not run | not run |
| m5 | backfill without the `not exists` clause | FAIL (9, 10) | n/a | n/a |
| m6 | backfill without `direction = 'in'` | **PASS (survived)** | n/a | n/a |
| m7 | backfill without `contact_id is not null` | FAIL (9, 10) | n/a | n/a |
| m8 | definer without `set search_path = ''` | **PASS (survived)**; full suite also PASS | n/a | n/a |
| m9 | grant execute on both functions to `authenticated` and `service_role` | **PASS (survived)**; full suite also PASS (m8 and m9 together) | n/a | n/a |
| m10 | trigger writes `now()` instead of `new.created_at` | **PASS (survived)** | n/a | n/a |

## Runs (release-1, one at a time, never unit and e2e together)

- pgTAP: new file 12 of 12 PASS; full `supabase test db` 131 files, 6256 tests PASS (matches the report).
- Integration: `connectors-twilio-inbound` and `connectors-ghl-sms` 37 of 37 PASS; `connectors-twilio`, `release-safety`, `templates-sms` 49 of 49 PASS. The full integration suite was not re-run (the report has 725 passing).
- Unit (`tests/unit/connectors`, `contacts`, `data`, `actions`): 62 files, 1185 tests PASS.
- e2e (`clients-contacts`, `client-messages`, `contact-dnd`, `ghl-texting`): 12 of 12 PASS, including the new test. A dev-server "destination stream errored" line appeared once; no test failed.
- typecheck: clean. eslint on the four changed test files: clean. Full lint and `demo:reset` were not re-run.
