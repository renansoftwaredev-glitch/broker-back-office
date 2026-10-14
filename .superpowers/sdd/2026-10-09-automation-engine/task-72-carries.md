# Task 72 carries (controller, 2026-10-14) — LANE 1, R2 (Ruling EN178)

Not a connector task. Exact values stay in task-72-brief.md.

1. **Funding Task 3 review (ledger l.11):** `sendClientMessage` calls `messageProblems(row.template, row.values)` → CLIENT_COPY_CLAIM, never `claimProblems` on rendered text (a contact named "Claude" must not block); `contentCheck(clientCopy)` checks authored text BEFORE merge fields fill; the seam keeps subject-only fill (renderTemplate on {missing,total} throws); read CREDIT_REPAIR_PROVIDERS from `src/lib/funding/thresholds.ts`.
2. **EN11:** "Send a status update" on funding deals (status_update, due now); appointment reminders stay on the shared `appointment_reminders` template with content_class "appointment".
3. **Task 38 M4 (EN187):** a sweep marks one-off and client messages stuck in `sending` as `unknown` after ~15 minutes [A], so they stop counting toward caps and the first-text check; bounded; pgTAP.
4. **Funding offer policy (memory):** texts to funding contacts are status/document/stip/appointment only — never a funding offer; offers by email. Keep the content classes as the brief lists; do not add an offer class to texts.
5. **send_gate / call_record:** lane 2 (Task 93) is re-creating them. Do NOT re-create either here; call send_gate as it is. If Task 72 needs a gate change, stop and report BLOCKED.
6. **engine functions:** if `engine_match_events` is re-created, apply the Task 31b M2 carry (`v_subject not in ('client','review')`). Every re-created function from its NEWEST body (grep — Task 31b and Task 38 re-created several); grants restated; no overloads.
7. **Money access (EN10):** status-only clients' messages never carry amounts or pay links into run vars, history or stored bodies for staff without the money grant.
8. **Machine/rules:** LEDGER\pc-context.md; NODE_OPTIONS=--max-old-space-size=4096 for integration and e2e; mocks only (GHL mock 4699, Twilio, Resend); WCAG; plain words; facts-only copy; never touch C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ or ports 543xx/3000/3200/563xx; don't run unit and e2e at the same time.
