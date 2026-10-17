# Task R4a-2 review: the Conversations composer (lane 1)

Package `cdbd566a..13a61c66` (12 code commits, feat/automation-engine, unpushed). Migration `20261017065032_conversation_composer.sql`.
Reviewer: opus, 2026-10-17. No code edited. No Playwright run (e2e.lock absent at the time, but lane 2 has e2e in flight, so I kept to
focused runs).

**Spec: MET.** **Quality: Needs fixes** (0 Critical, 2 Important, 9 Minor, 5 Nit).

## What I ran (553xx, HEAD d1d811f6 = code 13a61c66 + ledger)

- pgTAP `conversation_composer.test.sql` **67/67**; `access`, `rls` and `schema` **150/150**.
- Unit: `tests/unit/conversations/`, `tests/unit/packs/`, `admin-client-guard`, `gmail`, `polls` **530/530**; `proposals/build`, `describe`,
  `nav` and `client-messages` **160/160**.
- Integration: `scheduled-messages` and `payments-text-to-pay` **14/14** (the second one checks EN276's email offer on the payment path).
- DB inspection: all 8 new functions are `prosecdef` with `search_path=""` (`apply_pack` is still invoker with `search_path=""`). Add, edit and
  cancel are executable by `authenticated` only, claim and done by `service_role` only, and the private helpers by nobody. Table grants:
  `scheduled_messages` gives authenticated SELECT only; `snippets` gives authenticated SELECT and DELETE plus column INSERT and UPDATE
  (never `created_by`, and never `client_id` on update). `messages_client_number_check` has `convalidated = f`.

## Focus answers

1. **Exactly once: holds.**
   - **Two ticks at once.** `for update of s skip locked` holds the row lock until the RPC commits. A claim whose snapshot predates the
     other's commit re-checks the row through EvalPlanQual. The row is then `sending` with `locked_until > now()`, which fails the WHERE, so
     it is not taken twice. The integration test runs two drains at once: 1 request to the mock.
   - **Crash mid-send.** The row keeps its own `request_id`. `message_begin` is idempotent on `(client_id, request_id)` under the
     contact's advisory lock. A re-claim after the lease runs out finds the begun message: `existing = 'sending'` becomes
     `done('sent', 'SEND_UNKNOWN')`, so it is never re-sent; `existing = 'sent'` becomes `done('sent')`. A gate hold creates no message, so
     an edit after a hold sends the edited words.
   - **Retry.** A send slower than the 120 s lease ends with the row marked `sent`/`SEND_UNKNOWN` by the second claimer. The first
     claimer's `done` then answers false (stale lock). That is a cosmetic code on a row the thread no longer shows, never a second send.
   - **Against EN37/38/43/45/45b/46.** Lost outcomes end unknown and are never re-sent (EN37, EN45b). No release frees a begun send
     (EN38). DbErrors from `sendOneOff` leave the row `sending` for the lease to expire (the EN45b shape). After 5 tries the row fails as
     SEND_UNKNOWN.
2. **Gates: every send goes through `sendOneOff` → `message_begin` → `send_gate`** as the creator: consent, A2P, caps, quiet hours, zone
   and suppression.
   - The claim adds STOP/DND cancel (OPTED_OUT/DND) and the quiet-hours move (`private.quiet_until`, the gate's own). EN274 holds: a text
     in quiet hours is never stored (add and edit both return `quiet_until`).
   - `send_anyway` defaults to true, as for a member's Send now (EN187: closed days do not hold a member's own send). That is consistent;
     note it if Renan expects Send later to respect closed days.
   - Status-only texts keep the copy rules (`clientCopyProblem`) and `content_class: status`. `precheck` runs them at schedule time too.
   - EN275: `noTextReplies` and the lint test keep funding and credit-repair at 0 saved replies, with their versions unchanged.
3. **Security.**
   - Definers check `accessible_client_ids()`, which is membership and aal2 in one query. Every not-yours refusal comes before any
     validation, so there is no oracle: add raises CV001, edit and cancel raise CV002, the edit action raises CV002 on an RLS miss, and an
     update of another client's snippet says "not found".
   - Grants are explicit, and RLS is on both tables.
   - Ruling 53 pins three new lines: `run.ts: handed to drainScheduled`, `drain.ts: handed to readRecipient` and
     `drain.ts: rpc scheduled_messages_claim`.
   - `client_number` adds a nullable column with no default, so there is no rewrite. NOT VALID means no scan. Existing rows are NULL, and a
     NULL passes a CHECK, so later updates of old rows cannot fail. Both writers validate E.164 first (inbound `E164.test`; zod plus
     `phone_numbers` for sends).
   - Gap: see I2.
4. **Newest bodies.**
   - `apply_pack` was diffed against `20261011091914_pack_template_needs.sql`, its newest definition (later migrations only mention it in
     comments). The bodies are identical apart from the snippets insert.
   - The migration re-creates no send-gate or engine function: `send_gate`, `message_begin` and `message_finish` are untouched.
5. **Packs.** All 11 bumps are exactly one past `origin/feat/automation-engine` (appointment 14, b2b 13, consult 13, job-estimate 14,
   membership 13, visit 14, ai-agency 16, hvac 14, law-firm 13, plumbing 14, roofing 15).
   - The lint (claims, links, GSM-7, at most 2 texts, one-off placeholders; `business.name` exists) passes.
   - There are no AI or tool names in the shared replies or in any new client-facing string.
   - Lane 2 (`feat/lane2o`) bumps no pack. Its one migration, `20261017082209`, sorts after this one and touches no function here.
6. **EN276 (`one-off.ts`): no regression found.** The offer now needs `contact.email`.
   - The contact page's e2e contact (Pia) has an email, so `payments.spec.ts:205` still holds. `payments-text-to-pay` passes.
   - Side effect: `payments.ts:1318` now retires the payment link when a text to a contact with no email is refused. That is correct,
     since the old "Send it by email" offer was a dead end that kept a live link, but it is a behaviour change on the payment path. Say so
     at the merge.
7. **UI.**
   - The combobox and listbox use `aria-activedescendant`.
   - The counter is `aria-live="polite"`, but chatty: see M6.
   - The switch is a native `radiogroup`.
   - Field errors are tied by `aria-describedby`, except CV003: see M4.
   - Every draft read and write is in a try. The 390 test and axe ran at the gate; I did not re-run e2e.
8. **The report's concerns:** see M1–M3, M8 and N4–N5.

## Findings

### Important

**I1. Ctrl+Enter sends now while Send later is open.**
- **Where:** `composer.tsx:167-170`. `onKeyDown` always calls `send(channel)`. Only `onSubmit` looks at `later`.
- **Effect:** with the Send later panel open (primary button "Schedule"), Ctrl+Enter or Cmd+Enter in the message box sends at once, the
  shortcut the Send button's title teaches. That is an irreversible customer message at a time the person did not choose.
- **Fix:** call `formRef.current?.requestSubmit()` (or `later ? schedule(later.at) : send(channel)`), and add one e2e line: Ctrl+Enter with
  Send later open shows "Scheduled." and the mock gets nothing.

**I2. The new free-text tables skip the sensitive-number guard.**
- **Where:** `scheduled_messages.subject` and `body` (migration :54-80), and `snippets.name`, `folder` and `body` (:22-33).
- **Effect:** these hold member-typed text with neither `private.reject_sensitive` (CR020) nor `redact_message`. A Send now with a dashed SSN
  is masked in `messages.body`, but the same words through Send later sit raw in `scheduled_messages`. The row is kept for good after it
  sends, and every member of the client can read it through RLS. Saved replies are message templates, like the workflow drafts and versions
  that already carry `reject_sensitive_draft` and `reject_sensitive_definition`. The rule is spec 2026-10-09 §"SSNs never in normal fields";
  R4a-3's brief applies `redact_message` to notes.
- **Fix:** add `reject_sensitive` triggers on those columns. CR020's words already exist in `CODE_MESSAGES`; map CR020 to the body field in
  the composer, the Edit form and the snippet form. Add a pgTAP check per table, and a mutation that drops the trigger and fails it.

### Minor

**M1. The counter ignores a first text's additions (report concern 1).** `contentCheck(firstSms)` adds "<Business>: " and
" Reply STOP to opt out.", about 25 to 60 more characters. A 140-character first reply reads "1 text · 20 left" but goes as 2 texts, and the
owner pays for both. Leads who texted in first are the common case. Yes, it misleads owners. The page knows when the thread has no
outbound text: pass `firstText` and count `contentCheck(body, { firstSms: true }).text`. Words "(includes the business name and STOP line)".

**M2. CC and BCC are not kept on the sent message (report concern 2).** They stay only on a scheduled row. Neither a sent message nor a
sent-now email records who was copied, so the team inbox cannot show it (GHL shows CC). Add `cc`/`bcc text[]` on `messages` (or in the
activity) with a carry row.

**M3. The scheduled Edit form has no e2e and no integration test (report concern 3).** pgTAP covers only the SQL. The client path
(`FormData` keyed by `useId` names, the quiet-hours "Use …" button, `editScheduledMessage`'s RLS read and precheck) is unexercised. I read
it and it looks right, since `TextField` sets `name=id`. Add one e2e step: Edit, change the words and time, Save, see "Scheduled for <new>".

**M4. CV003 is not tied to the date field.** A time more than a year out passes the action's `sendAt` (which checks only "after now"). The
DB then raises CV003, which shows as the form-level alert, not under "Date and time" (the brief: errors tied to their fields). Check the
one-year bound in `sendAt` with `invalid({ at })`, or map CV003 to `at`.

**M5. Email shows as available when no email account is connected.** At `page.tsx:156` the Email channel is off only for no address or
DND, while Text is off when texting is not connected. With no email connection the composer says "From the connected email account"
(`composer.tsx:291`), and Send then fails CONNECTION_MISSING. Use `sendingReady(...).email` the way `texting` is used, with "email is not
connected".

**M6. The counter is announced on every keystroke.** `aria-live="polite"` on text that changes per character makes screen readers read
"1 text · 97 left" on each key. Announce only when the number of texts changes (a separate sr-only live node), and keep the visible counter
silent.

**M7. A draft comes back on the other channel after a send.**
- **Where:** `switchTo` (`composer.tsx:109-119`) saves the old channel's draft, and `sent()` (:173-180) clears only the current channel's.
- **Effect:** type a text, switch to Email, send, and the same words return later as a Text draft ("Your unsent draft is back."), which
  invites sending it twice.
- **Fix:** on send or schedule, clear both channels' keys for this conversation when the body moved across.

**M8. STOP and DND cancel only when the row comes due.** The claim cancels at `send_at`, not when the STOP arrives. Until then the thread
still shows "Scheduled for …" with Edit and Cancel, while the composer above says "Text is off: they opted out". It never sends, so it is
safe, but the words disagree. Also, a DND switched on and back off before `send_at` does not cancel the row. That is arguably right; record
it. A cheap fix: in `readThread`, show a scheduled text as "Will not go: they opted out" when `stopped` or DND applies.

**M9. Copies skip the email gate, and late rows have no expiry.**
- **CC/BCC.** The gate checks only the contact's address. A CC/BCC address that belongs to an unsubscribed or DND contact of the client
  still gets the email, with no unsubscribe check. Either rule it (GHL allows free CC) or refuse an address in the client's email
  DND/unsubscribe set.
- **No expiry.** A paused or trashed client's due rows wait and then all go once sending resumes, possibly days late ("On our way" three
  days later). Add a maximum lateness (say 24 h, failed as `TOO_LATE`) or rule it.

### Nit

**N1. The claim's scan is unbounded.** Its WHERE has no `send_at` bound on the `sending` branch, so when few rows are due each tick walks
every future scheduled row in the partial index. `sending` rows always have `send_at <= now()`, so add `and s.send_at <= now()` to the whole
predicate.

**N2. `role="combobox"` on a `<textarea>` breaks ARIA in HTML.** The rule allows no role on a textarea, and axe's best-practice rule
`aria-allowed-role` flags it; the suite's axe runs only WCAG tags. Screen readers cope, and the brief asked for a combobox. Leave it, or
note it in the a11y carry.

**N3. `messages_client_number_check` is left NOT VALID.** It is safe as it is. A later migration can `validate constraint` cheaply, since
every row is NULL or valid.

**N4. The app_errors row is benign (report concern 4).** The row is id 654, `/clients/[clientId]/contacts`, render, count 2,
08:21:55–08:28:54 UTC. Its stack is `PassThrough.emit → emitErrorNT` in `next-server ... runtime.dev.js`: a dev-server render stream that
the browser aborted by navigating away (the "[WebServer] Error: aborted" lines). It is not R4a-2 code. Optional carry: do not record a
client abort as a render error.

**N5. The gate re-runs (report concern 5) are acceptable.** Each first-run failure was a fixture row, a guard pin or a version pin, and its
fix was narrow. I re-ran every touched file plus neighbours (above): green. Commit 13a61c66, after the gate, re-ran typecheck, lint and
conversations.spec but not `build`. The merge gate must run the full suites and build once on top.

## Not findings (checked)

- **Edit and claim race.** Edit's `for update` and the claim's `skip locked` exclude each other. An edit that waits on a claim gets CV004
  afterwards.
- **A one-minute edit.** It is refused against the old `send_at`. Cancel works until `sending`.
- **The demo path.** A demo agency's scheduled send records `demo` and nothing goes out.
- **Gmail CC and BCC.** Every address is checked against the same `ADDRESS` regex and contains no line breaks, so a header cannot be
  injected. Bcc is stripped by Gmail and passed as a field to Resend.
- **Twilio `From` with `MessagingServiceSid`.** This is the documented way to choose a number from the sender pool. The mock now refuses an
  outside number with 21606.
- **The thread query.** It hides sent rows and person-cancelled rows, and shows failed rows and STOP/DND-cancelled rows with their reason.
  The list preview moves only once a row is sent (integration).
- **Process.** The EN268 breach was acknowledged in the report. I ran no Playwright.

---

# Re-review: fix rounds 1–3 (d1d811f6..7667ab04; Rulings EN279, EN280, EN283, EN284)

Reviewer: opus, 2026-10-17. Package `task-r4a-2-fix-1-3-package.diff`. No code edited, no Playwright.

**Verdict: Needs fixes, Minor only.** Every finding is fixed in code. Three fixes (M4, M5, M7) have no test that fails without them; add
those three and this is Approved with no further review.

## Runs (553xx, HEAD 7667ab04)

- **pgTAP:** `conversation_composer`, `rls`, `access` and `schema`: **242/242**. The composer file now has 92 tests.
- **Unit:** `tests/unit/conversations/`, `tests/unit/automation/`, `scripts/demo-data`, `packs/template-quality` and `admin-client-guard`:
  **1412/1412**.
- **Integration:** `scheduled-messages`, `demo` and `payments-text-to-pay`: **25/25**. `demo:reset` ran after the matcher, and its story held:
  Northside's conversations line was printed, HQ shows "Workflow failing" on Clearflow only, 6 demo clients are approved (5 Twilio, 1
  GoHighLevel), and each has 0 connections.
- **Database:** the 5 CR020 triggers and the 2 `scheduled_on_*` triggers are present. The new functions are definers with
  `search_path=""`. `message_copies_check` and the claim run for `service_role` only; the trigger and cancel functions run for nobody.
  `messages_client_number_check` has `convalidated = t`.
- **Claim plan:** with seqscan off, `Index Scan using scheduled_messages_due_idx`, Index Cond `send_at <= now()`. With seqscan on and an
  empty table, the plan is a seq scan, chosen on cost.

## 1. Each finding: fixed, and a test that fails without it?

| # | Fixed | Test that fails without it |
|---|---|---|
| I1 | Yes: Ctrl+Enter calls `requestSubmit()`, which runs onSubmit, so it schedules while Send later is open | Yes: e2e, Ctrl+Enter with the panel open shows "Scheduled." |
| I2 | Yes: `reject_sensitive` on `scheduled_messages` (subject, body) and `snippets` (name, folder, body) | Yes: 6 pgTAP tests, and a mutation that drops the snippets body trigger fails 2. Note: my original I2 overstated Send later. `precheck` → `contentCheck` already refused a card or SSN in the subject and body (`hasCardNumber` = `findSensitive`, which covers SSNs). The real gap was saved replies, plus the missing database backstop. |
| M1 | Yes: `firstSmsText` is shared by `contentCheck` and the counter. `first` follows the gate's EN189 rule (`sent`, `delivered`, `demo`) | Yes: unit tests (121 left, 2 texts, named and STOP counted as typed, not-first) and e2e |
| M2 | Yes: `messages.cc` and `bcc`, the thread's `Copies` line | Yes: integration (copies reach the sender and stay on the message) and e2e |
| M3 | Yes | Yes: an e2e Edit step (not run by me) |
| M4 | Yes: `sendAt` checks the one-year bound, and `refusal` maps the database's CV003 to `at` | **No.** No test asserts `fieldErrors.at` for a time more than a year out. |
| M5 | Yes: `sendingReady(...).email`, else "Email is off: email is not connected" | **No.** The e2e gives the composer client a Resend connection, so a revert passes every test. |
| M6 | Yes: the visible counter is silent; an sr-only live node holds only "N texts" | Yes: unit tests for `textsWords`, and e2e on `[data-slot=texts-live]` |
| M7 | Yes: `sent()` clears both channels' draft keys | **No.** Nothing switches channel, sends, and checks that the other channel has no draft. |
| M8 | Yes: the `scheduled_on_consent` and `scheduled_on_dnd` AFTER triggers call `private.scheduled_cancel` in the opt-out's own transaction, and only on still-scheduled rows | Yes: pgTAP through the real `sms_opt_out` (the text is cancelled OPTED_OUT, the email stays; the unsubscribe and DND emails are cancelled; a sending row is untouched; nothing else changes), and a mutation that drops the consent trigger fails 2 |
| M9 / EN279 | Yes: `message_copies_check` runs before `message_begin` for a new request, and in Send later's and Edit's precheck | Yes: 5 pgTAP cases, integration (refused at both Send later and Send now), and a mutation |
| M9 / EN280 | Yes: a scheduled row more than 24 h past its time is cancelled TOO_LATE; a `sending` row is left alone, since it may have begun | Yes: pgTAP, 23 h late is handed out and 25 h late is cancelled |
| N1 | Yes | Yes: pgTAP pins `where s.send_at <= now()` (the plan is checked above) |
| N3 | Yes | Yes: pgTAP checks `convalidated` |

## 2. Migration 20261017085503_composer_fixes

- **Newest bodies.** I diffed `scheduled_messages_claim` against its only previous body, in 20261017065032. Only two hunks differ: the
  `send_at <= now()` predicate and the EN280 block. Its grants are restated. Nothing else is re-created: `apply_pack`, the gate and
  `message_begin` are untouched.
- **CR020.** It uses the same `private.reject_sensitive('<column>')` per column as `reject_sensitive_draft` on workflows. The update
  triggers fire on `update of <column>` only, so the claim's and done's status writes never fire them.
- **Opt-out in its own transaction.** These are AFTER row triggers on `consents` (insert, revoked) and `contact_dnd` (insert, or update of
  source), so they run in the transaction that records the opt-out.
  - `consents` is append-only: no migration or source path updates a row to revoked, so "after insert" is enough.
  - There is no lock cycle: the claim locks scheduled rows and reads `contact_dnd` without locking it. A trigger that meets a claimed row
    waits for the claim's commit, then finds `sending` and leaves it to the gate.
- **The claim's bound.** The partial index on `send_at` serves it (plan above).

## 3. EN283 and EN284: no new path to a provider, and no demo treatment for a non-demo client

- **`client.demo` cannot be set by a member.** It is `agencies.is_demo`; authenticated has SELECT only, and there is no write policy. The
  one `update public.agencies` in a definer sets only `alert_client_id`. The rls.test pin stands.
- **Every member send path checks demo before choosing a provider.** `sendOneOff` (`client.demo` decides `providerId = "demo"`, which the
  drain inherits), `step.ts` (`ctx.demo`), `client-messages`, `payments/send` and `run.ts` (`from.demo`, `facts.demo`).
- **The remaining factory callers have nothing to send through.** These are `sms-inbound.ts:257` (the STOP confirmation) and the
  executors' and signing's email. A demo client has no number and no connection: connectTwilio, connectResend, connectAuthorizeNet and
  connectCalendly refuse EN004, Google and Stripe OAuth state refuses a demo client, and connect invites exclude demo. EN284 sets only
  `sms_provider` and `a2p_*`, never a connection or an `email_provider`. A sender it now selects (Twilio, or GHL for funding) would fail
  NOT_CONNECTED before any request.
- **No demo treatment for a non-demo client.** The composer's `demo` comes from the same `is_demo` read, through the member's RLS, and it
  only changes which channels are offered. Sends re-read it server side.

## 4. Regressions

- **None found.**
  - `one-off.ts`: the copies check runs only for an email with copies on a new request. The `extra` update keeps `client_number` for texts.
    The payment path has no copies (`payments-text-to-pay` 14/14). `contentCheck`'s first-text rule moved to `firstSmsText` unchanged.
  - The demo seed sets its texting rules last, so its published workflows and sample runs are unchanged. The implementer's two notes stand:
    the agency's onboarding A2P fields disagree, and the Connections page shows "approved, not connected".
- **Merge note.** Lane 2's `20261017082209` sorts before `085503`. The controller already plans to re-stamp it.

## Findings

### Minor

**R1.** M4 has no test. Add an integration or action test: `scheduleMessage` with `at` 13 months out returns
`fieldErrors.at = CV003's words`. A second case can make the database raise CV003, to cover the `refusal` mapping.

**R2.** M5 has no test. Assert "Email is off: email is not connected." in the e2e, on a contact with an email at a client with no email
connection: Dex's client before the Resend row, or a second client.

**R3.** M7 has no test. In the e2e: type a text, switch to Email, send, return, and check that the Text channel shows no "Your unsent draft
is back." and an empty box.

### Nit

**R4.** Two refusals show as form alerts, not on their fields.
- A sensitive number in Send later's words is refused by `precheck` (CARD_NUMBER, "the message holds a card or Social Security number"),
  so `refusal`'s CR020 → `body` mapping is reached only if the TS twin and the SQL ever disagree. Optionally throw
  `invalid({ body: ... })` for CARD_NUMBER in `precheck`.
- An EN279 copy refusal at Send now is a form alert, while at Send later it sits under CC.

**R5.** Two field mappings are approximate.
- A copy refusal goes under CC even when the address is in BCC.
- A database CR020 on a saved reply's name or folder is mapped to `body`. The TS check names the right field first, so this happens only
  if the twins diverge.

**R6.** The first-text test reads only the newest 200 thread entries. A contact whose only outbound texts are older than those 200 would
be counted as getting a first text. That overcounts, which is the safe side.
