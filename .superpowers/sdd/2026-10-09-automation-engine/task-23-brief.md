### Task 23: E2 templates, "Mark replied", and the E2 gate

**Files:**
- Create: `supabase/migrations/<stamp>_digest_and_replied.sql`, `tests/integration/templates-e2.test.ts`
- Modify: `packs/shared/workflows.json`, `src/lib/automation/catalog.ts` (`digest.send`), `src/lib/automation/executors.ts`, contact page and run log ("Mark replied"), `src/lib/actions/workflows.ts` (`markReplied`), `tests/unit/packs/content.test.ts`, `tests/e2e/workflows.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Produces (SQL): `public.contact_mark_replied(p_contact_id bigint) returns void` (definer, any member with access and aal2; emits `message.replied`, source `user`): email replies land in the owner's inbox (Gmail is send-only), so a person presses "Mark replied" (spec §14.9). `public.client_daily_digest(p_client_id bigint, p_day date) returns table (new_leads int, deals_won int, won_cents bigint, tasks_due int, tasks_overdue int, collected_cents bigint)` (service role; the client's local day; `collected_cents` is 0 until Task 24).
- Produces (action): `digest.send` "Send the daily summary" (internal; params `{ to: "owners_and_admins"; skip_if_empty: boolean }`): numbers come from `client_daily_digest` only, in one fixed sentence (mode A): "Yesterday: 3 new leads, 1 deal won ($1,200.00). Today: 4 tasks due, 2 overdue." A day with all zeros sends nothing when `skip_if_empty`.
- Produces (templates in `packs/shared/workflows.json`, all switched off on install):
  - `appointment_reminders` "Appointment reminders": subject appointment; every send step carries `content_class: "appointment"` (gate 2a passes a status-only client's text only with a class; F ruling FR14, EN11, EF43); trigger `appointment.booked`; goals `appointment.cancelled` → exit; nodes: confirmation email (transactional, `{{appointment.when}}`) → wait record `appointment.starts_at` −24 h [A] (`if_passed: skip`) → reminder email → wait event `message.replied` 20 h, `on_timeout`: task "Call {{contact.first_name}} to confirm" → wait record −2 h [A] → reminder email.
  - `no_show_rebook` "No-show rebook": trigger `appointment.no_show`; send steps carry `content_class: "appointment"`; wait 60 min [A] → email with `{{business.booking_link}}` → wait 2 days [A] → email → task "Call to rebook".
  - `review_request` "Review request": subject opportunity; no content class (marketing; installed Off for every pack, funding included, and gate 2a keeps a status-only client's texts off, EN15); trigger `opportunity.stage_entered` `{ stage_kind: "won" }` (the event's `match` carries `stage_kind`, Task 6); purpose marketing (CW default); goals `link.clicked` → exit, `review.received` → exit (Task 31); wait 1 day [A] → email with `{{review.link}}` (the same ask to every customer: no gating, no incentive) → wait 3 days [A] → reminder email.
  - `daily_digest` "Daily summary": subject client; trigger `schedule` `{ daily_at: "07:00" }` [A]; one `digest.send` step.
- **Usability acceptance:** "Mark replied" sits next to the contact's open automations and stops their follow-ups in one click.

- [ ] **Step 1: Write the failing tests** (`templates-e2.test.ts`, fake email, time moved with `now`): `reminders: confirmation now, 24 h and 2 h before, and a moved appointment moves them`; `no-show rebook sends within an hour, again after 2 days, then a task`; `review request ends when the link is clicked`; `the daily summary skips a day with nothing and sends the sentence otherwise`; `Mark replied stops speed-to-lead's nudge`. Content: the new templates pass the strict schema and publish checks; every send step of `appointment_reminders` and `no_show_rebook` has `content_class: "appointment"` and `review_request` has none (EF43). E2E: `Mark replied from the contact page ends the follow-up`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces; re-seed (`npx supabase db reset && npm run seed:packs`).
- [ ] **Step 4: Run the E2 gate:** `npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** the task's files, then `git commit -m "feat(templates): reminders, no-show rebook, review request, daily summary; Mark replied"`.

---

## Phase E3: Stripe and the payment seam

