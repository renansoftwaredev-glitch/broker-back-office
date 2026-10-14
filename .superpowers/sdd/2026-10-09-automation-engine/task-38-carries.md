# Task 38 carries (controller, 2026-10-14) — LANE 1, first task of R2 (Ruling EN178)

Not a connector task (no "Verify first"). Exact values stay in task-38-brief.md.

1. **General one-off message box (EN156, ghl-gaps #9):** besides "Request a payment", the contact page gets "Send a message": text or email, a subject for email, the body, Send — through the same `message_begin`/`message_finish` and the send gate. Refusals in plain words with the email fallback offered for a refused text. Placeholders allowed (same renderer as workflows). Shows on the contact's timeline like workflow sends. One click = one message (request_id idempotency).
2. **Lane 2 is re-creating `private.send_gate` and `call_record` (Task 93).** Do NOT re-create either here; call `send_gate` as it is. If Task 38 needs a change inside `send_gate`, stop and report BLOCKED.
3. **Money access (EN10):** for funding/credit-repair clients, a message body that contains a pay link is stored with the link redacted for staff without the money grant (Task 24 M3); the amount follows the same rule. Funding clients default to Manual → "Connect a payment provider to send a payment link." until Authorize.net (Task 41).
4. **Funding offer policy (memory):** never text a funding offer; one-off texts to funding contacts are allowed for status and payment requests only (the content gate already classifies; do not loosen it).
5. **Team reply event:** `team.replied` joins GOAL_EVENTS; a member's one-off email or text ends a wait for a team reply.
6. **Newest bodies:** any function re-created starts from its NEWEST body (grep); grants restated; no overloads. `engine_match_events` if touched: also apply the Task 31b M2 carry (`v_subject not in ('client','review')`).
7. **Machine/rules:** LEDGER\pc-context.md; NODE_OPTIONS=--max-old-space-size=4096 for integration and e2e; never call real providers (mocks only); WCAG; plain words; facts-only copy; never touch C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ or ports 543xx/3000/3200/563xx; do not run unit and e2e at the same time.
