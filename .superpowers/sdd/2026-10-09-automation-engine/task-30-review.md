1. **Spec Compliance:** ✅. Everything the brief asks for under Ruling EN141 is in:
   - `send_sms.email_fallback`, sent through its own gate.
   - Text-first speed_to_lead, appointment_reminders (class `appointment`) and review_request (marketing).
   - C/R for every provider, read after opt-out, opt-in and HELP, only with an upcoming booked/confirmed visit, with a 24 h late-read cut-off.
   - The "Reply received" trigger.
   - Nested text in UNKNOWN_PLACEHOLDER and AI_NEEDS_APPROVAL, and the status-only copy check on the fallback at runtime.
   - DND interplay, templates off on install, and the pack bumps (v4, ai-agency v5).
   - The digest stays email-only and invoice_chaser is skipped, as EN141 rules.

   ⚠️ Not verified:
   - The E4 gate counts (not re-run).
   - The e2e changes.
   - The demo seed output.
   - Issue I1 comes from reading the code, not from a test run: no test file could be written in a read-only review.

   I read the diff in two passes, with `git diff 59777bf 9b8750b`: first the source, packs and scripts, then the tests.

2. **Strengths.**
   - The runtime path is reused, not rebuilt. `gateDecision` (`step.ts:951-963`) already routed a block with `fallback:'email'` into `sendMessage(…'email'…)`. That call runs the email's own gate, the status-only `clientCopyProblem` and `contentCheck`. So "fails closed into email" holds for A2P (gate 5), NO_CONSENT, NO_PHONE, opt-out, DND and gate 2a with no new send code.
   - The send gate cannot be bypassed.
   - Verified against `20261013100629_resend.sql:80-121`: gate 2b DND comes first, so SMS DND sends the email, and that email meets email DND and goes nowhere (`'none'`). Carry 6 holds, and the integration test pins it.
   - `textValue` is one small helper. Publish checks, needs, placeholder gaps, the builder and the content test all read nested text through it, so carry 2 is closed in one place. The three new publish-check cases cover unknown keys, stray braces and an unapproved draft.
   - C/R reading is careful:
     - It sits after opt-out, opt-in and HELP and needs a contact.
     - Only a single letter counts, normalised (`Ｃ`, `c.`); "CC", "C please" and "R 3pm" do not.
     - A missing or unparsable `receivedAt` is a plain reply, because NaN fails the `<=` check.
     - C changes the status only `where status='booked'`, so `appointment.confirmed` is emitted once.
     - R's event has external id `<providerId>:r`, and a repeat delivery of the same text is already dropped by the 23505 on `messages`.
   - The temporary `send_sms` param widenings in four test files are gone, so those tests now run against the real schema.
   - The content test now asserts that every shared text carries a full fallback (`packs.length * 7`).
   - Named risk, a funding client's review request by email: this is allowed. Plan l.764, gate 2a: "Email is not affected". The email goes through the email gate, needs email marketing consent and the marketing footer, and passes `clientCopyProblem` on the authored fallback. This is the same email funding clients' review_request sent before this task.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1. Appointment texts held for quiet hours go out after the visit has started.**
     - Where: `packs/shared/workflows.json:77` (`n_confirm1`) and `:141` (`n_remind02`), with `step.ts:953`.
     - What happens:
       - The send window is 09:00–20:00 local. The schema forces `quiet_start >= 09:00` and `sunday_start >= 12:00` (`20261011050735_send_gate.sql:106-108`).
       - For an 08:00 visit, the 2-hour wait ends at 06:00. `n_remind02` hits gate step 6 (`QUIET_HOURS`) and `gateDecision` holds it until 09:00. At 09:00 `sendMessage` runs again with no check on the appointment, so the contact gets "see you soon: your appointment … is on 8:00 AM" an hour after it started.
       - Any visit before 11:00 is affected, or before 14:00 on Sunday.
       - The confirmation text has the same problem: a visit booked at 22:00 for 08:00 the next day gets its "is booked for 8:00 AM" text at 09:00.
     - Why it matters:
       - Early-morning visits are the normal case for the HVAC, plumbing and roofing packs.
       - The email version had no quiet hours, so it went at 06:00. This is a new customer-facing defect caused by moving these steps to text.
       - EN116 already holds that "1 minute before never runs after it" for the wait. The send step breaks that guarantee.
     - Fix (needs a controller ruling):
       - When a hold's `until` is at or after the start of the run's appointment, do not hold. Send the email fallback now (email has no quiet hours, so the old behaviour returns), or skip the step if there is no fallback.
       - Put this in `gateDecision` for runs whose subject is an appointment (or for `content_class: "appointment"`). Mirror it in `test-run.ts`.
       - Add an integration test: an 08:00 visit in a zone where it is 06:00 gets the email at once and no late text.

   - **I2. After "R", the rest of the reminders still go out for the old time (the implementer's named risk).**
     - Where: `packs/shared/workflows.json:74`, where the goals list `appointment.cancelled` only.
     - What happens: R adds `message.replied`, so `n_reply001` ends as a reply. The run then waits for −120 minutes and sends "see you soon … on <old time>". This happens unless staff moved the visit within about 22 hours.
     - Why it matters: the contact said they cannot come, and the business then confirms the old slot. That reads as ignoring them, on the template this task built the R path for. The new `appointment.reschedule_requested` GOAL_EVENT is added but nothing uses it.
     - Fix: add goal `{ "on": "appointment.reschedule_requested", "then": { "exit": true } }`. Also add `appointment.changed` as a second trigger, so a visit staff move later starts a fresh run whose confirmation states the new time. With `reentry: after_end` this never doubles an active run. Add one integration assertion: no `n_remind02` send after R.
     - Alternative: keep the current behaviour and record it as an [A] ruling.

   **Minor**

   - **M1. Wrong Needs lines for status-only clients.**
     - Where: `src/lib/automation/needs.ts:104-106`.
     - What: a funding or credit-repair client still on the default `sms_provider` twilio now sees "Connect Twilio to send texts (email goes until then)" and "Texts go by email until A2P is approved" on Speed to lead, Reminders and Review request.
     - Why it is wrong:
       - The connections action refuses Twilio for them (`connections.ts:1348`, "This client texts through GoHighLevel only").
       - Their speed_to_lead texts (no class) and review texts (marketing) never go, even after approval, because of gate 2a.
     - Fix: pass `statusOnly` into `workflowNeeds`. For such clients, say "Turn on GoHighLevel texting", and leave out the A2P line for texts gate 2a always refuses, or say "This text goes by email".

   - **M2. "(email goes until then)" is false once A2P is approved.**
     - Where: `needs.ts:105`.
     - What: if A2P is approved and the Twilio connection is later lost, `status.sms` is false, but the text reaches the sender and fails with `TWILIO_NOT_CONNECTED` (401, `twilio/sms.ts:25`). The step then follows the provider-failure ladder, not the email. Telnyx or a missing settings row also gets `CONNECTION_MISSING` → task (`step.ts:849`), the gap the report names.
     - Fix: add the suffix only while `status.a2p !== "approved"`.

   - **M3. A failed C/R now also loses the reply event.**
     - Where: `src/lib/connectors/sms-inbound.ts:170-171`.
     - What: `answerReminder` runs before `message.replied` is queued. If its select, update, event or task insert throws, the route returns 500 and the retry is a duplicate. Before this task the reply event would still have been queued.
     - Fix: queue `message.replied` first, then answer the reminder. The C/R-lost ceiling stays as reported.

   - **M4. A late C/R can act on the wrong visit.**
     - Where: `sms-inbound.ts:193`.
     - What: the "upcoming" test uses the clock now, not `receivedAt`. A C or R read up to 24 h late, after the visit it answered has started, confirms or reschedules the contact's next visit instead.
     - Fix: pick the first booked or confirmed visit with `starts_at > receivedAt`. If that visit has already started, treat the text as a plain reply.

   - **M5. Field ids contain a dot.**
     - Where: `src/components/step-card.tsx:535`.
     - What: ids such as `…-email_fallback.subject` are valid HTML, but a `#id` CSS or Playwright selector needs escaping.
     - Fix: build the id with `field.key.replace(".", "-")`.

   - **M6. The commit subject of 273fb0e says "owner digest by text", which was not built.** The brief's words were kept and the body corrects it. Note it in the merge summary so the history is not misread.

   Named risks not raised as issues:
   - C/R stopping `stop_on_reply` runs is correct: it is a reply.
   - "No email fallback when there is no texting connection" is within "email or a task" (carry 5), apart from the M2 wording.
   - The stored-then-failed C/R ceiling matches Task 28.
   - Packs v4 / ai-agency v5 and `seed:packs` at release are in the report's concerns. The controller should carry them into progress.md's release line.

4. **Assessment**

   **Task quality:** Needs fixes

   **Reasoning:** The fallback, gate, C/R and nested-check work is sound. But moving the reminders to text brings two customer-facing defects that the email version did not have: an appointment text held by quiet hours reaches the contact after the visit started (I1), and after "R" the contact still gets "see you soon" for the old time (I2). Both have small fixes.
