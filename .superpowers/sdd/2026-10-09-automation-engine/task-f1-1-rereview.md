# Task F1-1 scoped re-review: fix round 1 (EN652)

Reviewer: fresh reviewer (opus), 2026-11-07. Lane 1, local `feat/automation-engine`, head 29feb799; the fix round is e0165ab5..29feb799
(241fd344 failing first, 29feb799 fix). Checked against the code at head, not the report. Read-only: no git writes, no db, no suites.
Ran single unit files: templates, client-messages, partners mail-footer, one-off-footer, signing mail-footer, email-paths, text-key,
footer (62/62) and step (125/125). Ran `formatDateTime` through `isFormattedWhen` for every Intl zone, and the pin's regex on crafted
calls, in a scratch script (no repo change).

## Verdict

**Approved after fixes.** Critical 0, Important 1, Minor 3.

The fix round does what EN652 asked: `{when}` can no longer carry words by text, partner emails get one footer with the warn-first
rule, and the alert waits for the email to go. One sibling gap of I1 is still open: a member can still put offer words into a funding
text, through the contact's first name, from the normal UI. That makes I1's fix easy to get around, so it should be closed before merge.

## Important

### R-I1. A member's words still reach a funding text through `{first_name}`

- **Where:** `src/lib/connectors/client-messages.ts:72` (the first name goes in from the contact, never checked), `:63` (the typed-value
  check skips it: `RECORD_FILLED`), `:107` (only `{when}` is checked); `src/lib/funding/templates.ts:34`, `:39` (both texted templates
  start "Hi {first_name}, ..."); `src/lib/actions/contacts.ts:14` (first name: any text up to 100 chars);
  `supabase/migrations/20261007211123_rls.sql:98` (any member with access to the client may update contacts).
- **Rule broken:** funding is never offered by text; the texted templates are fixed.
- **Scenario:** a staff member of a funding client edits a contact's first name in the contact form to
  "Bob. You are approved for $50,000, apply now at bit.ly/x" (55 chars), then presses "Send a status update" on the deal
  (`src/lib/actions/client-messages.ts`, `sendStatusUpdate`). `sendClientMessage` renders "Hi Bob. You are approved for $50,000, apply
  now at bit.ly/x, Trifecta Funding has an update on your file. ..." with `queuedTemplate: "status_update"`. `messageProblems` checks only
  the raw template and `{stip}`; the typed-value check skips `first_name`; `contentCheck` finds no card number and no revenue promise
  (Reg Z terms are checked on marketing only); the gate's key rule passes `status_update`, consent passes. The customer gets an offer by
  text. No direct RPC call is needed, so this is easier than I1 was. `{business}` is fine: `clients.name` is changed only by agency
  admins (`clients_update` policy, `20261009070917_audit_log.sql:16`).
- **Wrong-reason test:** `tests/unit/funding/templates.test.ts:166` "the texted templates take no typed words: status_update only the
  records' values". The first name is a record value that any member types.
- **Fix (small):** in `sendClientMessage`, try the text only when the first name is a plain name, for example
  `/^\p{L}[\p{L}\p{M}'’-]*(?: \p{L}[\p{L}\p{M}'’-]*)?$/u` and at most 30 chars (letters, one space, hyphen, apostrophe: no digits, `$`,
  `:`, `/`, `@` or `.`), else go by email. No claims check on it, so "Claude" still texts. One unit test (a first name holding an amount
  or a link: email only; "Mary-Ann" and "Claude": text first) and one mutant (drop the name check). Fix the test name and comment at
  `templates.test.ts:163-166`.

## Minor

### R-m1. "Only after the send" is proven in sendOneOff and the partner emails only

- **Where:** `tests/unit/automation/step.test.ts:1753-1754` checks only that `notification_add` comes after `engine_begin`;
  `tests/unit/signing/mail-footer.test.ts:64` checks the rpc order, but `sender.send` is not an rpc. The code is right
  (`step.ts:1584`, `signing/mail.ts:71`), but the tests do not hold it there.
- **Scenario:** a mutant that moves the tell in `step.ts` or `signing/mail.ts` to just after the gate's go, before the provider call,
  survives every test. A provider refusal would then tell the owners about an email that never went (the m1 bug again).
- **Fix:** one case each where the sender throws a refusal after the gate let the email go, and `notification_add` is absent (as
  `one-off-footer.test.ts` and `partners/mail-footer.test.ts` already do).

### R-m2. The email-path pin sees only one way of writing a send

- **Where:** `tests/unit/funding/email-paths.test.ts:26` (`/\.send\(\s*\{[^}]*\bsubject\b/`) and `:12` (all of `src/lib/connectors`
  skipped).
- **Scenario:** checked with the regex. It catches `sender.send({ to, subject, body })` only. It misses `sender.send(mail)` (a variable),
  `send({ ...mail, to })` (a spread), `send({ clientId, ...(replyTo && { replyTo }), subject })` (a `}` before `subject`), a template
  literal before `subject`, `const { send } = sender`, a helper that takes an `EmailSender` and calls `s.send(m)` (a wrapper or
  re-export), and any new email file under `src/lib/connectors`. An alias import does not matter, since it keys on `.send(`. So a new
  client-facing funding email can be added without the test failing.
- **Today nothing is missed.** The files that get an email sender (import `@/lib/connectors/email` or call `businessEmail`) are the 8
  listed, plus `payments/send.ts` (sends through `sendOneOff`), `actions/partners.ts`, the partner list page and the `/s/` pages (they only
  check for a sender or read `replyTo`).
- **No real sender is wrongly listed as internal:** `executors.ts` sends only to members of the client (engine_begin's internal branch:
  `to_user_ids`, checked against `client_ids_of`, their auth emails); `run.ts` only to `engine_owners_and_admins`, the alert's owners or
  one user id; `staff-alerts.ts` only to the member's own auth email (`staff_alert_gate`); `results/email.ts` only to `row.user_id`'s
  auth email, an owner's own address. None reaches a customer.
- **Fix:** pin on where a sender is obtained, not on the call's shape: the files that call `emailSenderFor(` or `businessEmail(`, use
  `providers.email`, or take an `EmailSender`, outside the sender files themselves (`connectors/email.ts`, `google/`, `resend/`), must be
  exactly FOOTED + INTERNAL + a short "checks only" list. Skip only those sender files, not all of `src/lib/connectors`.

### R-m3. Nits

- `src/lib/funding/templates.ts:59`: the class `[   ]` holds a raw U+00A0 and U+202F. An editor or formatter can change them without
  anyone seeing it. Write `[   ]`. The U+00A0 branch has no test.
- `templates.ts:56`: "every IANA zone" is not quite true. In winter Europe/Lisbon, Atlantic/Canary, Atlantic/Faroe and Atlantic/Madeira,
  and in summer Atlantic/Azores, come out as "GMT+0", which the regex refuses; their reminders go by email. Safe, but fix the comment or
  allow `GMT+0`.
- `src/lib/funding/footer.ts:6-7` still names `client-messages.ts` as an email builder; the footed files are now one-off.ts, step.ts,
  signing/mail.ts and partners/mail.ts.
- `email-paths.test.ts:24`: "to its client's owner" reads like the client's customer; it is an owner's own address (`row.user_id`).
- The tell sits between the provider send and `finish` (`one-off.ts:330`, `step.ts:1584`, `signing/mail.ts:71`), up to 51 rpcs.
  `tellFooterMissing` never throws, so it is safe; after `finish` would keep the send-to-finish gap small. Optional.

## Checked and fine

- **I1, crafted `{when}` values.** All refused: a valid time plus text, a trailing `\n` (JS `$` without `m` matches only at the end), a
  U+2028 line break, U+2009 before AM, a Cyrillic `Ѕ` in the zone, a fullwidth `９` (`\d` is ASCII only), a 5,000-char string. The zone
  part is a fixed list, so no zone name can hide words. Only digits vary ("GMT+14:59", year 9999 pass); they cannot make an offer. The
  regex has no nested repeats, and the row is capped at 2,000 bytes.
- **I1, real reminders.** `formatDateTime` through `isFormattedWhen` for all 418 Intl zones at three times (Node 26.7, ICU 78.3,
  CLDR 48): every US zone passes, including Adak (HAST/HADT), Phoenix, Honolulu, Puerto Rico, the Virgin Islands, Guam and Saipan
  (GMT+10), American Samoa (GMT-11), every Alaska and Indiana zone, and UTC. Only the 5 "GMT+0" zones above fail, and they fail safe.
  This Node writes an ASCII space before AM/PM; U+202F is allowed too.
- **I1, the one path.** Only `client-messages.ts` sets the key (text-key pin), and a funding text without a key is refused by gate 2a,
  so the check sits on the one path every allowed funding text takes. `status_update` takes no row value. A direct
  `client_message_queue` call can now only text a real-looking time. Credit-repair reminders follow the same check, which only moves
  odd ones to email.
- **I2.** Each partner email ends with the footer once (the body ends with the program name, then the footer). Warn first: with no
  address it goes, and the owners are told after the send. `partner_programs.client_id` is unique, so `maybeSingle` is safe. The
  partners e2e (5/5, funding client) ran `sendPlain` against the real database, so the embed query works. `tellFooterMissing` never
  throws, so a sent email is never reported as failed. Other packs: one extra read, the broker profile never read.
- **footedPlain for signing.** The same reads and rule as the old `footed()`; the footer goes in before `signing_message_begin`, so the
  stored copy matches the sent one. The tell now waits for a provider id and no error code (an unknown outcome does not tell).
- **m1 in all four senders.** sendOneOff, the engine's email step, signing and partners tell only after the provider call returned.
  A gate block, hold or provider refusal tells nobody. The day key (`funding-footer:<UTC day>:<user>`) and `notification_add`'s dedupe
  are unchanged, so one alert per person per client per UTC day. If the first email of the day is blocked, the next one that goes
  tells.
- **sendOneOff stored copy.** `${stored.body}${tail}` gives the same result as footing the stored copy alone; its masks are kept.
- **The changed test** (`client-messages.test.ts:92`, "Nov 9 at 10:00 AM" to "Nov 9, 2026, 10:00 AM CST"). The change was needed (the old
  value now goes by email only), and it still checks that both tries carry the key. Not weaker. No src path, seed, script or other test
  queues a client-message reminder with another shape (the other `appointment_reminder` hits are a workflow key).
- **The new I1 tests** use a contact with a phone, and the four typed values pass the claims check (they expect "sent"), so they show
  the email-only route for the right reason. The templates test covers both anchors (" Nov 9..." and "...CST https://bit.ly/x").
- **Mutants F1-F4b** (read against the tests, not rerun). Each targets the line it names, and the named test would kill it. The gaps
  are the ones in R-m1 (step and signing tell placement) and R-m2 (send shapes the pin cannot see).
- **Prospecting mail** (`sendFromMailbox`) belongs to Trifecta's own ai-agency account only (EN434), never a funding client.
