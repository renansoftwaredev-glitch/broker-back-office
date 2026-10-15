### Task 71: Lead scoring (R3; LANE 1, feat/automation-engine)

**Plan text:** docs/superpowers/plans/2026-10-09-automation-engine.md "### Task 71" (l.3111–3162). Follow it, with these changes:
- **Event kinds:** keep the plan's list but include only kinds the engine emits today (grep the catalog: estimate.accepted arrives with Task 36 in lane 2 — add it only if already emitted; else leave a one-line note). Add `booking` events from Calendly (Task 48) if they emit a distinct kind; partner referrals (`referral.received`) are NOT scored.
- **Funding clients:** scoring works for every pack, but the score never appears in any client-facing text and never feeds a funding offer (funding offer policy).
- **Design (ux-priority):** Settings → Scoring and the contact-page "Score" + "Why" follow the redesigned look (Tasks 95–97); the score is a filter and a workflow condition like any other field (the builder's value chips / condition picker). Mock first (impeccable, Operate mode), screenshots 1440 + 390 into LEDGER\design\built\71\.
- **Newest bodies:** `contacts_in_segment` from its NEWEST migration (grep — it may have changed since the plan was written); `engine_match_events` untouched unless needed (if re-created, apply the Task 31b M2 carry); never re-create send_gate, call_record or health_check; grants restated; no overloads.
- The plan's `design.spec.ts:303` tab count may have moved with Task 96's navigation — update whatever the current test asserts.
**Rules:** migrations via `npx supabase migration new`; [A] on suggested points; plain words; WCAG.
