# Task 30 carries and rulings (controller, 2026-10-13)

Not a connector task: no "Verify first". Exact values stay in task-30-brief.md. This task closes phase E4: Step 4 is the FULL gate (whole e2e included).

1. **Ruling EN141 (the brief vs EN136 and EN99):**
   - `daily_digest` stays email-only: staff texts were not built (EN136: no alert phone, no `staff_sms_check`). Drop the brief's digest-by-text part and its test ("the digest texts an opted-in owner…"); keep the digest unchanged.
   - `invoice_chaser` does not exist yet (payments, Task 24, now come after calls and e-sign, EN99/EN122). Skip it here; Carry → Task 25/26: when the invoice chaser template is written, give it the text-first path with an email fallback (send steps `content_class: "status"`, EF43).
   - cost: none now; two template paths move to later tasks.
2. **Carry (ledger l.66):** publish checks read nested text: `send_sms.email_fallback { subject, body }` must go through UNKNOWN_PLACEHOLDER and AI_NEEDS_APPROVAL (and the copy checks for status-only clients, Task 81 M1 pattern) exactly like a send_email step.
3. **Carry (Task 28):** add the catalog trigger "Reply received" (`message.replied`; subject contact) so a workflow can start on a reply; GOAL_EVENTS already stops runs on reply where set.
4. **Reminder keywords "C" / "R" (Task 28 classification):** add them to `sms-inbound.ts` for EVERY provider, AFTER opt-out/opt-in/help classification (a STOP is never read as C/R): exact single-letter "C" / "R" (normalised like Task 28, case-insensitive) on a contact with an upcoming booked/confirmed appointment → `C` sets that appointment `confirmed` (emits appointment.confirmed once), `R` emits `appointment.reschedule_requested` and makes a task "Reschedule {{contact.first_name}}". With no upcoming appointment, the text is a plain reply. The reminder copy "Reply C to confirm or R to reschedule" [A]. Late reads (Task 70 I1 pattern): a C/R read more than 24 h [A] after its receivedAt is a plain reply.
5. **Every SMS step fails closed into email or a task until A2P is approved (spec §7):** gate 5 (Twilio A2P via a2p_status_set; GHL via ghl_a2p_confirm) already blocks; the fallback email goes through its own gate (Task 9). Status-only (funding/credit) clients text only through GHL and only status/document/stip/appointment classes — unchanged.
6. **DND (Task 28b, EN130):** a text blocked by DND falls back to email only when email DND is off; email DND blocks the fallback too.
7. **Templates switched off on install; pack versions bump (EN64):** every pack whose shared templates change moves one version; staging needs seed:packs at release (add to the release notes).
8. **Memory:** integration/e2e with `NODE_OPTIONS=--max-old-space-size=4096`; time moved with `now`, never real sleeps; every loop bounded.
