### Task 30: SMS paths in the templates, and the E4 gate

**Files:**
- Create: `tests/integration/templates-sms.test.ts`
- Modify: `packs/shared/workflows.json`, `packs/base/job-estimate.json`, `src/lib/connectors/sms-inbound.ts` (reminder keywords, so they work for every SMS provider), `src/lib/automation/catalog.ts` (`send_sms` param `email_fallback`), no migration (the digest texts reuse Task 82's member alert phone and opt-in, EF24), `tests/unit/packs/content.test.ts`

**Interfaces:**
- `send_sms` params `{ body: string; email_fallback?: { subject: string; body: string } }`: when the gate blocks with fallback `email`, the executor sends the email through its own gate (Task 9).
- Templates: `speed_to_lead` replies by text first (transactional) with an email fallback, nudges the same way; `appointment_reminders` texts "Reply C to confirm or R to reschedule" [A] with email fallbacks (send steps `content_class: "appointment"`, Task 23); inbound `C` → `appointment.confirmed` (status confirmed), `R` → `appointment.reschedule_requested` → task; `invoice_chaser` (send steps `content_class: "status"`, EF43) and `review_request` (no class: marketing, EN15) text first with email fallback; `daily_digest` texts each owner or admin who switched on alert texts for themselves (`agency_members.alert_phone`, `alert_sms_on_at`, checked by `staff_sms_check`, Task 82; CW rule 2: people opt in themselves), else emails (EF24). Every SMS step fails closed into email or a task until A2P is approved (spec §7).

- [ ] **Step 1: Write the failing tests:** `speed-to-lead texts first when the gates pass and emails before A2P approval`, `a held quiet-hours text goes at the open slot`, `C confirms the appointment and R makes a reschedule task`, `the digest texts an opted-in owner and emails one who is not`, and the content test for every changed template.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement**; re-seed.
- [ ] **Step 4: Run the E4 gate** (the full gate). Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(templates): text-first paths with email fallback, reminder keywords, owner digest by text"`.

---

## Phase E5: calls, Google Business Profile and the AI step

