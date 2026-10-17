# Task 102 report (hotfix C138): a customer's text reply shows on the contact page

**Status:** DONE
**Branch:** feat/automation-engine, lane 1 (AI CRM Platform Automations). Was 7ae00346, now 93f2ed20. Pushed as a fast-forward.
**Commit:** 93f2ed20 fix(messaging): Task 102: a customer's text reply shows on the contact page

## Root cause
`handleInboundSms` (src/lib/connectors/sms-inbound.ts) is the one function both inbound paths call: the Twilio route
(src/lib/connectors/twilio/inbound.ts:35) and the GHL poll (src/lib/connectors/ghl-sms/inbound.ts:70). It stores the text with a direct
service-role `db.insert("messages", …)` and writes no activity. The timeline reads only `activities`, so a reply never showed.
No SQL function sits on the inbound path, and nothing else in src or the migrations inserts `direction = 'in'` messages. That makes a
trigger on `messages` the one place every inbound path meets.

## Fix (one migration, no app code changed)
`supabase/migrations/20261016214710_inbound_text_activity.sql` (made with `npx supabase migration new`; it re-creates no function):
- `private.inbound_message_activity()` is a security definer with `search_path = ''` and execute revoked from every role. It runs in a
  trigger `after insert on public.messages for each row when (new.direction = 'in' and new.contact_id is not null)`. It inserts
  `activities (client_id, contact_id, type = new.channel, body = {"message_id": new.id}, created_at = new.created_at)`, the same shape
  `message_finish` writes for outbound. The existing `Timeline` → `messageText` therefore renders it unchanged as
  "Text message, <time>" and "<text> · Received". `MESSAGE_STATUS.received` already existed.
- Outbound rows never match the trigger's WHEN clause, so `message_finish` and `engine_finish` still write the only outbound line.
- A duplicate (same provider and provider id) fails the insert with 23505, so it writes no line.
- STOP, START and HELP are stored before `handleInboundSms` branches, so they get a line as they arrived.
- The timeline shows `messages.body`, which `redact_message` has already masked. The activity body holds only the id.
- A text from a number with no contact (`contact_id` null) has no timeline, so it gets no line.
- RLS and grants are unchanged.
- Backfill: `private.inbound_message_activities_backfill()` returns how many lines it added. It has execute revoked from every role and
  the migration runs it once. It adds a line for each inbound message that has a contact and no activity of its channel pointing at it,
  dated at the message's `created_at`. Running it again adds 0.

## Tests
- pgTAP, new file `supabase/tests/inbound_text_activity.test.sql` (12 assertions):
  - one exact line per inbound text, with the right client, contact, type, body and time;
  - STOP, START and HELP each get one line;
  - a masked text gets its line and its body stays masked;
  - a text with no contact gets no line;
  - an outbound insert writes no line, and message_finish 'sent' writes exactly one;
  - with the trigger off, the backfill adds 2 lines, a second run adds 0, every inbound text then has exactly one line at its own time,
    and outbound lines are left alone.
  - Before the migration, 3 assertions failed and the run stopped at the missing trigger (red). After it, 12 of 12 passed.
- Integration:
  - `connectors-twilio-inbound.test.ts`: STOP gives 1 line; a reply from a new lead gives 1 line; a repeated text, a repeated opt-out and
    the opt-out confirmation give 2 lines (one for each distinct inbound text, none for a repeat or the outbound confirmation).
  - `connectors-ghl-sms.test.ts`: a STOP read by the poll gives exactly one activity (type sms, `{message_id}`) on the contact, and a
    second poll adds none.
- e2e: `clients-contacts.spec.ts` has a new test, "a customer's text reply shows on the timeline as received". It seeds "Yes, Tuesday
  works" and "STOP" through the new `seedInboundText` helper in `tests/e2e/users.ts`, then checks the Activity region shows the
  "Text message, " label, a visible `<time>`, "Yes, Tuesday works · Received" and "STOP · Received".

## Gate (all run in lane 1 on the 553xx stack, one at a time)
- test:db: 131 files, 6256 tests, PASS.
- unit (connectors, contacts, data, actions/contacts): 28 files, 479 tests passed.
- int (full): 71 files, 725 tests passed.
- typecheck: clean. lint: 0 errors, 2 warnings, both in `.superpowers/.../design/mock-src`, which this task did not touch.
- e2e (clients-contacts, client-messages, contact-dnd, ghl-texting): 12 passed, including the new test. The dev server logged
  ECONNRESET "aborted" lines during the run (aborted requests); no test failed.
- demo:reset: completed.

## Not changed
`step.ts`/`run.ts`, payments files, lane 2, release-1. Nothing under `.superpowers/` was staged. `docs/design/slogan-options.png`,
`docs/screenshots/` and `scripts/walkthrough/` are not in this worktree's status and were not staged.

## Concerns / notes
- The activity time is when the message was stored. For a GHL poll that is up to about 5 minutes after the customer sent it (GHL's
  `dateAdded` is not stored on `messages`). The order with outbound lines is still correct, because both are stamped when stored.
- The backfill touches only the local stack here. On staging or production it runs when the migration is pushed; nothing was pushed to
  a hosted database.
- The two integration test files were briefly rewritten with LF endings by my edit script, then set back to CRLF. The committed blobs
  are LF as before, and the diff covers only the added lines.
- Uncommitted `.superpowers` edits from the Task 92 work were already in the worktree and were left alone.
