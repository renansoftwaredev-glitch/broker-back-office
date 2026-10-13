# Task 30 report: text-first templates with email fallback, reminder keywords C/R, the E4 gate

Status: DONE_WITH_CONCERNS. Everything is built and green. The concerns are product calls and hand-offs, listed below.
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE fc293a4. The controller's 59777bf landed in between.
Staged by path only. Nothing under .superpowers/, .claude/ or .env.local was staged. Not pushed. No migration.

Commits:
- 273fb0e feat(templates): text-first paths with email fallback, reminder keywords, owner digest by text
  - The subject is the brief's own, word for word. The body says the digest stays email-only (EN141).
- 9b8750b test(e2e): pack version 4 (ai-agency 5) and the text-first Speed to lead in the list, the gallery and the pack pages

## Built, file by file

### Engine and catalog
- `src/lib/automation/catalog.ts`
  - `send_sms` params are now `{ body, email_fallback?: { subject, body } }`.
    - The object is strict. Each box is required inside it: "Enter the email's subject" / "Enter the email's message".
  - `textFields` are `body`, `email_fallback.subject` and `email_fallback.body`.
  - The builder gets two optional fields:
    - "Email subject, when a text cannot go (optional)"
    - "Email message, when a text cannot go (optional)"
  - describe: `Send the text "…", or the email "…" when a text cannot go`.
  - New trigger `message.replied` "Reply received" (carry 3). Subject contact, no params, sentence "A contact replies".
- `src/lib/automation/registry.ts`: `textValue(params, field)` reads a dotted text field. The `textFields` comment documents dotted names.
- `src/lib/automation/publish-check.ts` (carry 2): text fields are read through `textValue`.
  - So UNKNOWN_PLACEHOLDER (unknown keys and stray braces) and AI_NEEDS_APPROVAL now check a text's email fallback exactly as they check an email step.
- `src/lib/automation/needs.ts`
  - `neededConnectors` adds `email_provider` for a text that has a fallback.
  - `placeholderGaps` reads the fallback's values.
  - `workflowNeeds`: when every text has a fallback, the words become:
    - "Connect Twilio to send texts (email goes until then)"
    - "Texts go by email until A2P is approved"
  - Otherwise the old words stay.
- `src/lib/automation/definition.ts`: `appointment.reschedule_requested` is added to GOAL_EVENTS.
  - Its words were added in test-run.ts, gallery.ts and step-card.tsx.
- `src/components/step-card.tsx`: the builder handles dotted field keys.
  - `valueAt` / exported `withValue` read and set a field inside an object param.
  - Emptying both fallback boxes removes `email_fallback`.
  - "Insert a value" works on these fields.
- `step.ts` and `test-run.ts`: comments only. The executor already sent `email_fallback` through `sendMessage(… "email" …)`, through its own gate, copy check and content gate (Task 9). This task adds no new runtime path.

### Inbound texts: `src/lib/connectors/sms-inbound.ts` (carry 4, every provider)
- `reminderKeyword(body)` reads `c` → confirm and `r` → reschedule.
  - Only one letter on its own, normalised as Task 28 normalises (case, NFKC, punctuation, spaces).
  - "C please", "R 3pm" and "CC" are plain replies.
- `REMINDER_READ_WITHIN_MS` = 24 h [A].
- Where it runs in `handleInboundSms`: after the opt-out, opt-in and HELP handling, only for a text that is a reply and has a contact.
  - classifyInbound never returns "c" or "r" as an opt-out, so a STOP is never read as C or R.
  - A text read more than 24 h after its `receivedAt` (or one with a missing or unreadable `receivedAt`) is a plain reply.
- `answerReminder` picks the contact's next appointment that is booked or confirmed and starts after now.
  - **C**: `update status = 'confirmed' where status = 'booked'`. The existing status trigger emits `appointment.confirmed` once. An appointment already confirmed changes nothing.
  - **R**: `engine_event_add('appointment.reschedule_requested')` with:
    - source = the provider, external id `<providerId>:r`;
    - subject = the appointment, contact = the contact, payload `{match:{}}`.
  - **R** also makes a task, `Reschedule <first name>` ("Reschedule this contact" when there is no first name), due now, linked to the appointment's deal.
  - With no such appointment, nothing more happens.
- C and R still add `message.replied` as any reply does. So a wait for a reply hears them: the reminders' reply wait ends without a call task.

### Templates (`packs/shared/workflows.json`), with every pack one version up (EN64)
All templates stay switched off on install. Node ids are unchanged.

**Speed to lead**
- `n_reply01` is now a transactional text: "Hi {{contact.first_name}}, thanks for contacting {{business.name}}. We got your request and will get back to you shortly. If it is urgent, call us at {{business.phone}}."
  - Its email fallback is Task 17's email, unchanged.
- `n_nudge01` is now a transactional text: "Hi {{contact.first_name}}, following up on your request to {{business.name}}. Reply with a good time to talk, or call us at {{business.phone}}."
  - Its email fallback is the old nudge email.

**Appointment reminders** (all three are texts, `content_class: "appointment"`, each with the old email as its fallback)
- The confirmation text.
- The day-before reminder: "Hi {{contact.first_name}}, a reminder of your appointment with {{business.name}} on {{appointment.when}}. Reply C to confirm or R to reschedule." [A]
- The 2-hour reminder: "see you soon …".

**Review request**
- Both asks are marketing texts with no class (EN15). Each has the old email as its fallback.

**Unchanged**
- No-show rebook is not named in the brief and stays email.
- The daily digest stays email-only (EN141).
- invoice_chaser does not exist yet (EN141, carry to Task 25/26).

**Pack versions**
- Every pack is now version 4, and ai-agency version 5. `job-estimate.json` changes only by its version.

### Demo data
- `scripts/demo-data.ts`: the Speed to lead sample runs walk `send_sms`.
  - A web lead has no texting consent, so the text is refused with `NO_CONSENT` and its email fallback takes over, as the engine does.
  - The walk fails loudly if a text has no fallback, or if a web lead has a texting consent the walk does not read.
- `scripts/seed-demo.ts`: such a step gets the text's `blocked` line (`{channel: "sms", then: "email"}`) before its own lines.
- `docs/demo.md` is updated to match.

### Tests
- **New integration test `tests/integration/templates-sms.test.ts` (5)**
  - The brief's three tests by name:
    - "speed-to-lead texts first when the gates pass and emails before A2P approval". It also covers Twilio never connected (A2P not started) → the email.
    - "a held quiet-hours text goes at the open slot". A hold sends no email.
    - "C confirms the appointment and R makes a reschedule task". Covers the template's reply wait, C sent twice giving one event, and R through `ghl`.
  - "C or R with no appointment ahead, or read a day late, is a plain reply; STOP is never read as one".
  - "a text on Do not disturb goes by email only while email is not on Do not disturb too" (carry 6).
  - The brief's digest test is dropped (EN141).
- **Unit tests**
  - `content.test.ts`:
    - template shapes and copy, fallbacks, versions 4/5, needs;
    - the status-only copy check now reads nested text;
    - every shared text has a fallback.
  - `registry.test.ts`: send_sms fallback params, the trigger and the samples.
  - `publish-check.test.ts`: 3 cases with nested text.
  - `needs.test.ts`: the fallback needs and the new words.
  - `opt-out.test.ts`: C/R rows.
  - `step-card.test.ts`: `withValue`.
  - Updated: `gallery.test.ts`, `definition.test.ts` (GOAL_EVENTS), `proposals/build.test.ts` (version 4).
- **Cleanup**: the temporary `send_sms` param widenings ("Task 30 adds email_fallback …") were removed. They were in engine.test.ts, demo.test.ts, connectors-ghl-sms.test.ts and step.test.ts. Those tests now run against the real schema.
- **`pack-templates.test.ts`**: the speed_to_lead version needs `["google","twilio"]` / `["resend","twilio"]`.
- **E2E**: pack v4/v5 in design.spec and settings.spec, and Speed to lead's needs and step sentences in workflows.spec.

## TDD evidence
- **RED**, before any implementation:
  - Unit: 33 failed across registry, publish-check, needs, opt-out (C/R) and content.
  - Integration `templates-sms.test.ts`: 4 failed, 1 passed. The plain-reply test passed already, because C/R were plain replies before; it pins behaviour that must stay.
- **GREEN**:
  - Unit: the touched folders 1475 passed after the gallery expectations were moved.
  - Integration `templates-sms.test.ts`: 5/5. Its first green run failed one case because of my own test helper: `due()` moved a record wait's own time. It now copies templates-e2's rule.
- **Order honesty**: these were changed or written after the implementation:
  - the GOAL_EVENTS expectation in definition.test.ts;
  - the gallery.test.ts, build.test.ts and pack-templates expectations, found by the runs;
  - the `withValue` unit test.

## Deviations (and why)
1. **EN141 is applied.** There is no digest by text and no invoice_chaser. The brief's commit subject was kept word for word (it says "owner digest by text"); the commit body says the digest stays email-only.
2. **No text-to-email fallback on CONNECTION_MISSING.**
   - Whether a text steps without a sender (Telnyx, or no settings row) fall back to email: I tried it, then took it out.
   - Every client has `sms_provider` (default twilio) and a Twilio sender. Without an approved A2P, gate 5 refuses the text and the email goes.
   - The rule "fails closed into email or a task" holds either way.
3. **C/R also emit `message.replied`**, because the text is a reply. Workflows with `stop_on_reply` therefore stop on C or R, as on any reply. The reminders' reply wait resumes, so no "Call to confirm" task is made.
4. **`appointment.reschedule_requested` is added to GOAL_EVENTS**, so a workflow can wait for it or exit on it.
   - The reminders template does not exit on it. When staff move the appointment, the reminders follow the new time (Task 23). The cost is that the 2-hour "see you soon" text can still go if staff have not moved the appointment yet.
5. **The R task is not de-duplicated per appointment.** One task is made per R text; a repeat delivery of the same text is already dropped as a duplicate message.
6. **Status-only clients.** The shared templates now carry a marketing text (the review request) for funding as well.
   - Gate 2a refuses it (SMS_CONTENT_CLASS, or SMS_PROVIDER_NOT_ALLOWED), and the email fallback goes.
   - The content test now asserts that such a text carries its fallback, instead of saying no template has one.
   - Speed to lead's texts have no class, so a funding client's go by email the same way.

## Concerns for later tasks / Renan
- **Staging release**:
  - Run `seed:packs` to add pack v4/v5. Existing clients get the text-first templates only when v4 is applied (apply_pack).
  - Already-installed templates stay on their old version.
- **Needs list**: every template that texts now lists "Connect Twilio to send texts (email goes until then)" and "Texts go by email until A2P is approved" for clients without texting. These lines are information; nothing blocks switching on.
- **Run log**: every text a client cannot send yet adds a "Blocked: … → email instead" line before the email. This is the honest record, but the log is longer.
- **Review request by text**: needs marketing SMS consent. Most contacts get the email instead (NO_CONSENT → email, then email marketing consent as before).
- **A failure after the inbound message is stored** (the task insert, the confirm) makes the route answer 500, and the provider's retry is then a duplicate. The C/R effect is lost the same way a reply event is lost today. A ponytail-level ceiling, as in Task 28.
- **Carry → Task 25/26 (EN141)**: invoice_chaser text first, with an email fallback, send steps `content_class: "status"`.
- **Lawyer packet**: the C/R reading [A] (single letter, 24 h late-read cut-off).

## E4 gate (one run each, after 273fb0e; the e2e fixes in 9b8750b change spec files only)
| Step | Result |
|---|---|
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | 0 / "Seeded 13 new pack(s)" / 0 |
| `npm run test:db` | 74 files, 4054 tests, PASS |
| `npm test` (4 GB cap) | 169 files, 4490 passed |
| `npm run test:int` (4 GB cap) | 36 files, 346 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff |
| `npm run build` | success |
| whole e2e, run 1 (`npx playwright test`, 4 GB cap) | 231 passed, 2 failed, 41 did not run (10.8 m). Both failures are expectations of this change: settings.spec:259 expected /packs/hvac/3 (now 4); workflows.spec:63 needs list lacked the two new text lines. The serial rest of both specs did not run |
| fixes | settings.spec hvac/4; workflows.spec needs lines (list and gallery) and the gallery's step sentences |
| re-run alone: settings + workflows | 43 passed, 1 failed (workflows.spec:1235, the gallery's needs list, which was not reached in run 1), 6 did not run |
| re-run alone: workflows | 39 passed |
| whole e2e, run 2 | 274 passed (13.1 m) |
| `npm run demo:reset` | exit 0 |

The dev-server line "The destination stream errored while writing data" appeared in the run, as since Task 13. No test failed on it. Nothing of mine is left running.

## Fix round 1 (EN146, EN147, M1–M5)

Status: DONE. Commits:
- ac2a88a fix(engine): a visit's text quiet hours would hold past its start goes by email now (EN146); reminder replies queued first and read against the visit ahead when received; status-only needs words
- f65312a fix(templates): a request for a new time ends the reminders, and a moved visit starts a fresh run with the new time (EN147)

Staged by path, not pushed. No migration, no pack bump: v4 and ai-agency v5 were not released yet, so they stay.

### Per finding
- **EN146 (I1)**:
  - Where: `step.ts` `gateDecision`.
  - When it applies: a gate hold (not GATE_ERROR) of a text with `content_class: "appointment"`, or a text in a run whose subject is an appointment, where the hold's `until` is at or after the start of the run's appointment (`loadAppointment`).
  - With an email fallback: a `blocked` line `VISIT_STARTS_FIRST` `{channel: sms, then: email}`, then the email at once through its own gate.
  - Without a fallback: a `skipped` line `VISIT_STARTS_FIRST`, and the run goes to the next step.
  - Run log words: "Skipped: the visit starts before texts may go" and "Blocked: the visit starts before texts may go → email instead". `REASON_TEXT.VISIT_STARTS_FIRST` was added, and a `skipped` line with that reason names this step, not the next one.
  - `test-run.ts` mirrors it (it compares against the test context's appointment).
- **EN147 (I2)**: `appointment_reminders` gains:
  - the goal `appointment.reschedule_requested` → exit;
  - the trigger `t_moved001` `appointment.changed`.
  - reentry stays `after_end`, so a move while a run is live does not start a second run.
- **M1**:
  - `NeedsStatus.statusOnly` comes from `clientFacts`, via `isStatusOnly(pack_key)`.
  - For a status-only client, texts that gate 2a always refuses (not transactional, or no content class) give:
    - "This text goes by email" for one, "These texts go by email" for several;
    - with no fallback: "Only status, document, stip and appointment texts go to this client's customers".
  - The texts it allows say "Turn on GoHighLevel texting" (never Twilio), plus the A2P line.
- **M2**: "(email goes until then)" and "Texts go by email until A2P is approved" appear only while A2P is not approved.
- **M3**: `message.replied` is queued before `answerReminder`.
- **M4**: `answerReminder` picks the first booked or confirmed visit with `starts_at > receivedAt`. If that visit has started by the time the text is handled, the text is a plain reply.
- **M5**: builder field ids use `field.key.replace(".", "-")`. This one has no test of its own: rendering the field needs the builder context, and the e2e builder specs pass.
- **M6**: nothing to change here. Note it in the merge summary.

### RED (tests first)
- **Unit: 6 failed.**
  - step.test: 2 (EN146: fallback email now; skip with no fallback, and an earlier hold still holds). Both failed because `engine_hold` was called.
  - test-run.test: 1 (EN146 mirror).
  - needs.test: 2 (M2; M1).
  - new `tests/unit/connectors/sms-inbound.test.ts`: 1 (M3: the reply was not queued when the appointment read failed).
- **content.test: 1 failed** (EN147: the trigger and goal were missing).
- **Integration `templates-sms.test.ts`: 3 failed / 3 passed.**
  - EN147: after R, the run was still `['active', null]` and not exited by the goal.
  - EN146 (new test "a visit that starts before texts may go gets its confirmation and reminder by email at once, and no late text"): it expected the two VISIT_STARTS_FIRST lines and found none.
  - M4: a late C confirmed the next visit (`['booked','confirmed']`).

### GREEN and checks
| Step | Result |
|---|---|
| unit connectors + automation + packs | 1650 passed |
| templates-sms + templates-e2 | 15 passed |
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | 0 / "Seeded 13 new pack(s)" / 0 |
| `npm run test:db` | 74 files, 4054 tests, PASS |
| `npm test` (4 GB cap) | 170 files, 4496 passed |
| `npm run test:int` (4 GB cap) | 36 files, 347 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff |
| `npx playwright test tests/e2e/workflows.spec.ts tests/e2e/settings.spec.ts` | 50 passed (3.1 m) |
| `npm run demo:reset` | exit 0 |

### Notes
- The EN146 check covers only gate holds. A workflow's own sending hours (Task 81's send window, checked before the gate) can still hold a visit's text past its start. The templates have no send window.
- A CLOSED_DAY hold past the visit sends the email now, but the email meets the same closed day in its own gate and is held too. This is only possible on a closed day before the visit.
- After EN147, a visit moved while its run is live gets no fresh confirmation: the live run's record waits follow the new time, as in Task 23.

## Fix round 2 (EN146 scope, N1, N2)

Status: DONE. Staged by path, not pushed. No migration, no pack bump: v4 and ai-agency v5 are still unreleased.

Commits:
- f62c3f1 fix(engine): EN146 covers the workflow's sending hours and only a visit still ahead; a date condition can compare with now
- 6879d31 fix(templates): appointment reminders end quietly for a visit that is not booked or confirmed and ahead (N2)

### Changes
- **The check is shared.** `step.ts` has a new `visitStartsFirst(ctx, node, until)`. It is true only when all of these hold:
  - the step is an appointment-class send, or the run's subject is an appointment;
  - the run's visit (`loadAppointment`) is still ahead (`starts_at > ctx.now`, N1);
  - `until` is at or after the visit's start.
- **Where it is used:**
  - The gate-hold branch (round 1) uses it.
  - The `SEND_WINDOW` branch uses it too: when the sending hours open at or after the start of a visit still ahead, the step is skipped (`skipped` `VISIT_STARTS_FIRST`), because the email would meet the same hours.
  - The run log reads "Skipped: the visit starts before texts may go". These words were added in round 1.
- **test-run.ts mirrors it** with its own `visitStartsFirst`, which uses the test's appointment and the test's own clock, in both the gate-hold and the sending-hours branches.
- **N2, `conditions.ts`:** a date condition's value `"now"` is the moment the condition is read. "Appointment start is on or after now" reads in words. Only the template uses it; the builder does not offer it.
- **N2, `packs/shared/workflows.json`:** appointment_reminders now starts with `n_ahead001`, an if_else:
  - It goes on when (status = booked AND starts_at ≥ now) OR (status = confirmed AND starts_at ≥ now).
  - Otherwise it goes to `n_ended001`, an exit ("Ended at an End step"), and nothing is sent.

### RED (tests first)
- **step.test: 2 failed.**
  - N1: a visit that has passed, with a quiet-hours hold, sent the email instead of holding.
  - Sending hours: the window hold was taken even though the hours opened after the visit's start.
- **test-run.test: 1 failed** (both cases).
- **conditions.test: 1 failed** ("now" did not match).
- **content.test: 1 failed** (the if_else was missing).
- **Integration**: the new test "moving a cancelled, completed or past visit sends nothing" failed: 5 texts went where 1 was expected.
- The "a booked visit ahead, moved after its run ended, gets one fresh run" case is pinned by the existing C/R test (round 1). It stays green.

### GREEN and checks
| Step | Result |
|---|---|
| unit automation + packs | 1388 passed |
| templates-sms + templates-e2 + pack-templates | 18 passed |
| `npx supabase db reset && npm run seed:packs && npm run demo:seed` | 0 / "Seeded 13 new pack(s)" / 0 (so the e2e runs on the round-2 pack content) |
| `npm test` (4 GB cap) | 170 files, 4500 passed |
| `npm run test:int` (4 GB cap) | 36 files, 348 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| content.test.ts | 227 passed |
| `npm run build` | success |
| whole e2e (`npx playwright test`, 4 GB cap) | 274 passed (13.0 m), first run |
| `npm run demo:reset` | exit 0 |

### Notes
- `"now"` is a template-only value. A person typing "now" in a date condition gets the same meaning.
- The skip on sending hours applies to email steps about a visit too, not only to texts.
