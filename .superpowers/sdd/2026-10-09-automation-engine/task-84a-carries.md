# Task 84a carries (controller, 2026-10-13)

The brief (task-84a-brief.md) already applies the e-sign plan review (esign-plan-review.md) and Rulings EN122, EN148–EN151. Also:
1. **Machine:** LEDGER\pc-context.md overrides cloud-context.md. Installing the new dependency: `npm install @pdfme/pdf-lib@6.2.1 --save-exact` (stage package.json and package-lock.json by path in its own commit `build(deps): …`); never `npm audit fix`; if the install is blocked by network, stop BLOCKED with the exact domain.
2. **Newest bodies** (re-create from these if you touch them): send_gate → the newest migration defining it (Task 83's 20261013131014_calls.sql or later — grep); client_restore → 20261012194253_client_trash_grants.sql or later; notification_add → 20261013094433_team_alerts_fixes.sql; redact_text → 20261012201958_email_and_alerts.sql. Grants restated.
3. **Delete client (EN100–EN102, EN109):** public /s/ routes for a Deleted client's request answer as for an unknown link and write nothing; crons skip Deleted clients.
4. **Memory:** integration and e2e with `NODE_OPTIONS=--max-old-space-size=4096`; PDF parsing bounded (size/page caps in the brief); bounded body reads; every loop bounded. A watchdog kills node processes above 8 GB.
5. **Never** a legal promise in copy ("legally binding", "valid in court", "compliant", "ESIGN", "UETA") — the brief's M17 grep test.
