# Task 14 carries (binding, on top of task-14-brief.md)

Read `task-4-report.md` … `task-13-report.md` (with fix rounds) for exact shipped names and codes. Re-create any SQL function you change from its NEWEST body.

## Reason words (REASON_TEXT / CODE_MESSAGES, plain client words, no AI/tool names)
1. Every reason code the engine can write so far, including: REENTRY_NEVER, REENTRY_LIVE, NO_CONTACT (Task 9), NO_PHONE, TEXT_TOO_LONG, UNKNOWN_PLACEHOLDER, MISSING_VALUE, GATE_ERROR, RATE_LIMIT, CONNECTION_INVALID, TRANSIENT, INTERRUPTED, UNEXPECTED, DB_<state> (generic wording), WORKFLOW_OFF, STALE, all WEBHOOK_* codes (Task 12: WEBHOOK_URL_REFUSED, WEBHOOK_ADDRESS_REFUSED, WEBHOOK_TIMEOUT, WEBHOOK_NETWORK, WEBHOOK_REQUEST_INVALID, WEBHOOK_FIELD_NOT_ALLOWED, …) and MAPPING_INVALID. A unit test asserts every code the engine source can emit has words (grep the source for code literals).
2. Runs paused with LOOP_NODE_VISITS re-pause on Retry/Skip — hide Retry for them or explain in words what happens.
3. Show events the matcher set aside (with their error_code) in the log, in plain words.
4. Status 0 from a webhook delivery reads "no answer".

## Bulk actions and manual starts (EN46, EN45b)
5. Retry/Skip/Remove go through `enrollments_act` (newest body, Task 10 fix: Retry/Skip move past a node whose step run is started/done/unknown and clear the lease). Never add a client-side path that re-runs a send. Staff refusals CR007; zod on every input; client from the row read under RLS.
6. Test runs (`runWorkflowTest`) never send to a real customer unless the brief says so; say exactly what a test run does and does not do in the UI.

## Builder follow-ups (Task 13 re-review notes)
7. "Try again" shows "Saving…" (dispatch an edit when flush re-sends a failed edit) so a repeat failure is announced.
8. Clear the workflow list's switch overrides whenever the `rows` prop changes.
9. "Has unpublished changes" compares `draftOf()` of both sides.

## Rules
dispatch-common.md. New migration only via `npx supabase migration new workflow_test_log`; definers `search_path=''`; explicit grants; rls/schema/access fixtures; EN13. Next.js 16 guides under `node_modules/next/dist/docs/` before pages/actions. Accessibility: tables with headers, live regions for bulk results, focus after actions. Contact page "Automations" section must not show other clients' data (RLS) and shows only what the viewer's role allows.
