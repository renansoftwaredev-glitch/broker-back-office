### Task 102 (hotfix): a customer's text reply shows on the contact page (C138; LANE 1)

**Bug.** An inbound text is saved to `messages` (direction `in`, status `received`), but no `activities` row is written. The contact timeline reads activities, so staff never see a customer's reply. It affects:
- Twilio: `handleInboundSms`, `src/lib/connectors/sms-inbound.ts:138`;
- GoHighLevel: the 5-minute poll, `src/lib/connectors/ghl-sms/inbound.ts:42`.

Workflows still fire on `message.replied`, so only people are blind.

**Fix it once, where every inbound path meets.** Prefer one SQL place that both paths already go through, or a trigger on `messages` for `direction = 'in'` only. Outbound already writes its activity in `message_finish`, so never write a second one for outbound. Requirements:
- The activity type and body match what outbound uses (`{message_id}`), so the timeline renders it with the same component. It reads as received: the text, the time, and "Received".
- **Backfill** every existing inbound message that has no activity, so past replies appear. Make it idempotent: running it twice adds nothing.
- STOP, START and HELP keywords show too, as they arrived. Staff should see that the contact opted out.
- RLS is unchanged. The insert runs where the message insert runs (service role or definer).
- A masked body stays masked: the timeline shows the stored body.

**Tests:**
- pgTAP: an inbound insert makes exactly one activity; an outbound one makes none extra; the backfill adds the missing ones once.
- Integration: a Twilio inbound webhook and a GHL poll each leave one activity.
- e2e: a seeded inbound text shows on the contact page timeline as received.

**Rules:**
- Make the migration with `npx supabase migration new`, from the newest bodies.
- Never run `git add -A`.
- Do not touch the engine `step.ts`/`run.ts` or the payments files.
- Lane 2 is running Task 92-12. Do not touch it.

**Gate:**
- test:db
- unit (messaging and connectors)
- int
- typecheck and lint
- the e2e specs for contacts and messages
- demo:reset

Commit on feat/automation-engine (now at 7ae00346), then push it.

**Report:** LEDGER\task-102-report.md.
