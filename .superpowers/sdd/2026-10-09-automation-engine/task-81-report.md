# Task 81 report: workflow send window and default email sender

Status: DONE_WITH_CONCERNS (everything built and green; the concerns are limits for later tasks, below).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 297283e (ledger's 0c42d86 + the
controller's ledger commit). Not pushed. Staged by path only; nothing under .superpowers/, .claude/ or .env.local staged.

Commits:
- 4167bfc feat(db): a workflow's sending hours: next opening of a weekday-and-hours window in a zone
- 8028a86 feat(engine): messages wait for a workflow's sending hours; email takes the workflow's or the step's from-name and reply-to
- 722579f feat(workflows): per-workflow sending hours and default sender for email

## Built, file by file

### SQL: `supabase/migrations/20261013000439_send_window.sql` (made with `npx supabase migration new send_window`)
- `private.window_open_at(p_weekdays int[], p_start time, p_end time, p_zone text, p_at timestamptz) returns timestamptz` (plpgsql
  stable, `search_path=''`, revoked from public, anon, authenticated, service_role): local time = `p_at at time zone p_zone`; inside
  (weekday in the list, start <= time < end) → null; else the first of at most 8 candidate days (carry 5: `for i in 0..7`) that is a chosen
  weekday (today only when before the start), returned as `((local_date + i) + p_start) at time zone p_zone` (the brief's construction).
  No day, a day outside 0–6 or null, or end <= start → 22023 (fail closed: a window that cannot be read never sends).
- `public.engine_window_open_at(p_client_id bigint, p_window jsonb, p_zone text, p_at timestamptz)` (sql stable, definer,
  `search_path=''`, revoked from public/anon/authenticated, granted to service_role): `{weekdays, start, end}` from the jsonb; p_zone
  null → the client's zone (Deviation 1).
- No existing function re-created (carry 4: nothing new for Delete client; a run held by SEND_WINDOW is an active run and is paused by
  client_delete like any other).
- `supabase/tests/send_window.test.sql` (new, 13): the brief's four (wrapper signature with bigint), the end itself is outside, before the
  start opens the same day, a one-day window just past its end opens next week, empty days and end-before-start raise 22023, the wrapper
  reads the client's zone when none is given and the contact's when given, wrapper grants/definer/search_path, private function grants.
- `src/lib/database.types.ts`: regenerated (`engine_window_open_at`).

### TypeScript
- `src/lib/automation/definition.ts`: `SendWindow` type; `settings.send_window?: { weekdays (0–6, each once, at least one: "Choose at
  least one day to send on"), start, end ("HH:MM"; refine "The end time must be after the start time") }`; `settings.sender?: {
  from_name?, reply_to? }` (strict objects, both optional, no defaults: a workflow without them parses exactly as before).
- `src/lib/automation/catalog.ts`: exported `FROM_NAME` (1–60 characters, not blank, no control characters incl. CR/LF) and `REPLY_TO`
  (`z.email`, at most 254), shared by the settings and `send_email` params `from_name?`, `reply_to?`; the email card gains "From name" and
  "Replies go to" (help: empty uses the workflow's).
- `src/lib/connectors/email.ts`: `EmailSender.send` input gains `fromName?`, `replyTo?`; `senderDetails(workflowSender, stepParams)`: the
  step's own value wins, each value on its own.
- `src/lib/connectors/google/gmail.ts`: `buildMime` takes `fromName?`, `replyTo?`. From = `"Name" <account>` (ASCII as a quoted string
  with `\` and `"` escaped) or RFC 2047 B-words (folded, the subject's encoder) for a non-ASCII name; the address is always the
  connected account (EN96, carry 1). `Reply-To:` only when given, one address (ADDRESS check). Guards (carry 2): a name with a control
  character or over 60 or blank throws, a second address throws, `reply-to` added to the headers a caller may not set. `gmailSender`
  passes both through; a bad value is `GMAIL_BAD_MESSAGE` as before.
- `src/lib/automation/step.ts`: `workflowZone(ctx)` (the recurring wait's zone read, extracted: the contact's zone unless the setting is
  business or there is no contact; null = the client's); `windowOpensAt(ctx, w)` calls `engine_window_open_at` through scopedDb. In
  `sendMessage`, after the copy/content checks and just before `engine_begin`: outside the window → `engine_hold` `SEND_WINDOW` until the
  opening (history line `held` with `until`), so the gate then applies quiet hours, closed days, caps and consent unchanged (carry 3).
  Internal steps, waits, branches and staff notices (`internal_notice`, through runOutside) never reach this. A run claimed at the opening
  it was held for uses max(app clock, next_run_at) (M7: the claim compared next_run_at with the database's clock), so a server clock a
  little behind never holds it again. Email sends add `senderDetails(def.settings.sender, step params)`.
- `src/lib/automation/describe.ts`: `REASON_TEXT.SEND_WINDOW` = "outside this workflow's sending hours"; SEND_WINDOW joins SENDS_AT (the
  run log reads "Held: outside this workflow's sending hours, sends 9:00 AM Mon (…)"); `windowWords(w)` → "Mon–Fri 9:00 AM–5:00 PM" (three
  or more days in a row as a range, "Every day" for all seven); `clock()` extracted from `recurringWords`.
- `src/lib/automation/test-run.ts`: `windowOpenAt` (JS, 8 days at most, the workflow's zone setting); before the gate a send outside the
  window logs `held SEND_WINDOW` "Would wait for this workflow's sending hours (Mon–Fri 9:00 AM–5:00 PM, contact's time zone)." and moves
  the test clock to the opening (the gate is then asked for that time).
- `src/lib/automation/load.ts`: `clientFacts` reads `account_ref` and returns `fromAddress` (the Google account when Gmail sends);
  `BuilderOptions.fromAddress`.
- `src/components/workflow-builder.tsx`: Settings gain `SendingFields`: fieldset "Send only on these days and hours" (seven named
  checkboxes Monday…Sunday, "Start time", "End time" prefilled 09:00/17:00; no day ticked = no window), the summary "Sends Mon–Fri
  9:00 AM–5:00 PM" (or "Sends on any day and at any hour quiet hours allow."), "From name" (hint "Sends from <address>." or "Sends from
  the connected email address."), "Replies go to" (type email, its error shown once the field is left). Only a whole window or a valid
  name/address reaches the draft; what is typed stays on screen; an end before the start says "Choose an end time after the start time.".
  "Days and hours follow" hint now also names the sending hours. No provider named.

### Tests
- `tests/unit/automation/definition.test.ts` (+2): the brief's send-window test; the sender rules (settings and step params).
- `tests/unit/connectors/gmail.test.ts` (+1): the brief's test (senderDetails precedence; From/Reply-To in the sent raw message; RFC 2047
  name; escaped ASCII name; no name = address alone; guards).
- `tests/unit/automation/test-run.test.ts` (+1): the held line's words and time, the gate asked at the opening, a task before it not held,
  the business zone, inside the window no hold.
- `tests/integration/engine-window.test.ts` (new, 4): the brief's three plus "inside the window an email goes at once". Own fake email
  sender recording fromName/replyTo (the shared engine-fixture fakeEmail keeps only to/subject/body; not changed).
- `tests/e2e/workflows.spec.ts`: the brief's test (five ticks, two times, summary, end-before-start error, from-name, reply-to, reload,
  no provider words, 375 px, axe). The Task 74 test's `getByRole("group", { name: "On these days" })` now passes `exact: true` (the new
  legend "Send only on these days and hours" contains that text; Playwright matches names as substrings).

## TDD evidence
- pgTAP RED: `function private.window_open_at(...) does not exist`, plan 13 ran 0. GREEN 13/13 after `npx supabase migration up --local`.
- Unit RED (definition + gmail + test-run): 4 failed / 103 passed. GREEN 107/107.
- Integration RED: 4 failed / 4 (strict parse refused send_window: INVALID_DEFINITION). GREEN 4/4.
- e2e RED: 1 failed (the group did not exist). GREEN 1 passed.

## Gate (one run each, after 722579f)

| Step | Result |
|---|---|
| `npm run test:db` | 65 files, 3749 tests, PASS |
| `npm test` | 160 files, 4242 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 27 files, 223 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff (ignoring line endings) |
| `npm run build` | success |
| `npx playwright test tests/e2e/workflows.spec.ts` | 38 passed (2.7 m) |
| `npm run demo:reset` | exit 0 |

No database reset (the migration went in with `npx supabase migration up --local`), so no demo:seed was needed. No shared e2e helper or
layout changed, so only workflows.spec.ts ran.

## Deviations (and why)
1. `public.engine_window_open_at(p_client_id bigint, p_window jsonb, p_zone text, p_at timestamptz)`: p_client_id added, as Task 74 did for
   engine_next_fire: the executor reaches the database only through scopedDb, which can call only functions that take p_client_id. A
   null p_zone is the client's zone (the brief's "falls back to the client's"). The pgTAP privilege check names `(bigint,jsonb,text,timestamptz)`.
2. The window holds every customer message (text and email), not only email: the brief's executor rule is "a customer message"; the
   from-name/reply-to are email only. Staff notices and the daily alert keep their own sender (no from-name): they are not customer email.
3. An empty weekday list and an end not after the start are refused in drafts too (not only at publish): the builder never stores either
   (no tick = no window; an unfinished time stays on screen only), so a draft never needs them.
4. The test-run line ends with a period after the brief's words, like every other test-run line.
5. `src/lib/automation/load.ts` and `tests/unit/automation/test-run.test.ts` changed beyond the brief's file list (the sending address
   for the "From name" field; the test-run words).
6. The executor reads the window with max(app clock, next_run_at) for a run held by SEND_WINDOW (M7), see step.ts above.
7. A step's `from_name` / `reply_to` are also fields on every "Send email" card (the brief's catalog params need a way to be set).

## Concerns for later tasks
- The opening is built with Postgres's `at time zone` (the brief's construction), not `private.local_instant`: a start time inside a
  skipped hour (2:00–2:59 on a spring-forward night) moves by the gap as Postgres reads it. Only such starts are affected.
- `fromAddress` is shown only for Gmail. Tasks 53 (Microsoft) and 58 (Resend) must add their address to `clientFacts.fromAddress` and
  honour `fromName`/`replyTo` in their senders (the input fields are on EmailSender now).
- The e2e covers the "no sender connected" hint only (no shared helper seeds a Google connection with an account address; adding one
  would change users.ts and the whole e2e). The integration test covers email only; a text outside the window takes the same code path.
- The run log's "sends …" time shows in the run log's zone (contact's, else the client's) even for a business-zone workflow; the instant
  is right.

## Fix round 1 (review M1, M2, M3, M5)

Status: DONE. Commit 61d1ddd fix(workflows): the from-name passes the copy rules; the test run re-checks sending hours after a gate hold;
Monday-first days; time errors only with a day ticked (staged by path, not pushed).

- **M1**: `senderDetails` moved to `src/lib/automation/definition.ts`. It is pure, so the test run can use it; `connectors/email.ts`
  re-exports it. In `step.ts sendMessage` the email's from-name (the step's own, else the workflow's) now goes through
  `clientCopyProblem` (status-only clients) with the authored subject and body, and through `contentCheck` with the rendered texts. The same
  value is passed to the sender. `test-run.ts message()` does the same. Tests:
  - integration "a funding client's from-name with a claim is refused like the same words in the subject": workflow from-name "Guaranteed
    Approval Team", on_fail continue. Nothing is sent, no message, the task "Email not sent: the message breaks the funding copy rules…",
    and a step_failed CLIENT_COPY_CLAIM line.
  - unit (test-run): the claim in the subject, in the step's from_name and in the workflow's from_name are all refused alike. A revenue
    promise in the from-name fails like the same words in the subject.
- **M2**: `test-run.ts` checks the window at the top of each pass of the `holds` loop, so a gate hold that ends outside the window waits for
  it again. Unit test "quiet hours that end outside the sending hours wait for the next opening": SEND_WINDOW Mon 14:00Z, then QUIET_HOURS
  23:00Z, then SEND_WINDOW Tue 14:00Z, then send, with the gate last asked at Tue 14:00Z.
- **M3**: `windowWords` sorts Monday first and finds runs by Monday-first place, so Fri–Sun reads "Fri–Sun", Sat+Sun reads "Sat, Sun" and
  Sun+Mon reads "Mon, Sun" (no wrap). Unit test in describe.test.ts covers these, Mon–Fri, Mon/Wed/Fri and every day.
- **M5**: `workflow-builder.tsx` shows `timeError` only when at least one day is ticked (no new test; workflows.spec re-run).

RED, before the fixes:
- unit describe + test-run: 3 failed / 47 passed. M3 gave 'Sun, Fri, Sat …', M2 was missing the second SEND_WINDOW hold, M1 was not refused.
- integration engine-window: 1 failed / 4 passed (the email was sent).

GREEN:
- unit automation + connectors: 1045/1045
- engine-window: 5/5
- `npm test`: 160 files, 4245 passed
- `npm run test:int`: 27 files, 224 passed
- typecheck and lint: exit 0 / exit 0
- `npx playwright test tests/e2e/workflows.spec.ts`: 38 passed
- `npm run demo:reset`: exit 0

No migration, so test:db, gen:types and build were not re-run.
