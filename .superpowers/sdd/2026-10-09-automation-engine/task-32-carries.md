# Task 32 carries (controller, 2026-10-14) — LANE 1, R2 (Ruling EN178)

Not a connector task. Exact values stay in task-32-brief.md.

1. **Ledger l.58:** a timed-out approval's `on_timeout` path must END the run (never rejoin the main line), else a later `{{draft.X}}` send goes out unapproved — publish cannot see it. Enforce at publish (refuse an on_timeout branch that reaches the main line) and at run time; tests.
2. **Approved texts pass the gates:** an approved, edited draft still goes through contentCheck, clientCopy rules for status-only clients (EF7: authored/edited text before merge fields fill), and the send gate (STOP, DND, quiet hours, consent, caps). Approval never skips a gate.
3. **Funding offer policy (memory):** approval does not turn a funding offer into an allowed text; the content-class rules stay.
4. **Review subject (Task 31b):** an approval on a review run (`subject = review`) shows the review ("Review from <date>, <n> of 5"), never the reviewer's name past 30 days; on a purged review the approval ends with REVIEW_GONE.
5. **Approver checks in SQL:** approver = owner/admin of the client (owner_or_admin) or the named user who still works on the client (EN001); aal2; another agency refused; staff refused for owner_or_admin; edits only on keys in the node's `reviews`, each ≤ 1,600 characters, no control characters; one decision per (run, node, visit) — a second decision refused; audited.
6. **Sidebar count:** "Approvals" with a count of pending approvals the viewer can decide; zero shows no badge; accessible name includes the count.
7. **Deleted clients:** approvals of a client in Deleted are hidden and cannot be decided; on Restore they stay waiting (runs stay paused per delete-client rules).
8. **Newest bodies:** any engine function re-created starts from its NEWEST body (grep — Tasks 31b, 38, 72, 89/merge re-created several); if `engine_match_events` is re-created apply the Task 31b M2 carry; grants restated; no overloads. Do NOT re-create send_gate or call_record (lane 2 Task 93).
9. **Machine/rules:** LEDGER\pc-context.md; NODE_OPTIONS=--max-old-space-size=4096; mocks only; WCAG (textareas labelled, buttons named, status announced); plain words; never touch C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ or ports 543xx/3000/3200/563xx/3300/573xx; don't run unit and e2e at the same time.
