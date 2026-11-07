# Task F1-1 review: funding texts, footers and consents

Reviewer: fresh reviewer (opus), 2026-11-07. Lane 1, local `feat/automation-engine`, base 95de0931, head e0165ab5 (5 commits:
906e9c4a, 73fbc1b5, 87e3c1d6, d4d498e5, e0165ab5). Checked against the code at head and the lane 1 database (55322, migrated to
20261107075035), not the report. Read-only: no git writes, no db reset, no suites. Ran 5 unit files alone (text-key, one-off-footer,
footer, mail-footer, templates): 43/43 pass.

## Verdict

**Approved after fixes.** Critical 0, Important 2, Minor 4.

The gate change is small and right: one block added to gate 2a, every other line of the newest bodies kept, no caller broken. The
footer reaches every funding email path the brief and EN650 name, once. Two gaps remain against the binding rules: a member can type
free text into an `appointment_reminder` and text it to a funding customer, and the partner emails of a funding client carry no footer.

## Important

### I1. An `appointment_reminder` texts any words a member types into `{when}`

- **Where:** `src/lib/connectors/client-messages.ts:60-64` (the check on typed values), `:72` (the render), `:94` (the key);
  `public.client_message_queue` (granted to `authenticated`, takes any `p_values`); `tests/unit/funding/templates.test.ts:161`.
- **Rule broken:** FN002 and §10: funding is never offered by text; `appointment_reminder` takes only `{when}` "from the record".
- **Scenario:** a staff member of a funding client, signed in with MFA, calls `client_message_queue` directly (the code's own comment
  at `client-messages.ts:61` says a member can) with `p_template = 'appointment_reminder'` and
  `p_values = {"when": "Nov 9. You are approved for $50,000. Apply now: https://bit.ly/x"}`. The only checks on the value are
  `messageProblems` and `claimProblems`, which look for "guarantee", "pre-approved", tool words and the like; "approved", "$50,000",
  "apply now" and a link all pass. `contentCheck` (`src/lib/automation/content.ts:50`) only refuses Reg Z terms on marketing and revenue
  promises. The row's only limits are no `link` key and 2,000 bytes. `sendClientMessage` renders it, sets
  `queuedTemplate: "appointment_reminder"`, and the gate passes it (gate 2a key allowed, gate 3 consent, gate 4 no STOP). The customer
  gets an offer by text. No path in the app queues an `appointment_reminder` today, so this needs the direct call, but the whole point of
  the key is that the gate holds even then.
- **Wrong-reason test:** `templates.test.ts:161` says the placeholders are "records' and the business's, never a typed value" and only
  checks the template's placeholder names. `{when}` comes from the queued row, which the caller types.
- **Fix (small):** in `sendClientMessage`, for `appointment_reminder`, try the text only when `values.when` has the shape
  `formatDateTime` makes (for example "Nov 9, 2026, 10:00 AM CST"; allow a normal or narrow no-break space before AM/PM), else skip the
  text and go by email (or the task). One unit test (a reminder whose `when` holds a link or an amount is never texted) and one mutant
  (drop the shape check). Fix the test comment at `templates.test.ts:161`. The stronger fix (store the appointment id and fill `{when}`
  from the appointment at send) can wait until a path queues reminders.

### I2. A funding client's partner emails go without the footer

- **Where:** `src/lib/partners/mail.ts:39-49` (`sendPlain`), used by `sendPartnerLink`, `sendReferralReceived` and `sendOwnerConfirm`.
- **Rule broken:** §9 and Ruling EN650 (2): every email a funding client sends ends with the footer, whichever path sends it.
- **Scenario:** partner programs exist only on the funding pack (`src/lib/actions/partners.ts:41`, `requireFundingClient`). A partner
  submits a referral; the referred business owner gets "Please confirm: {partner} referred you to {program}" about funding for their
  business, through the funding client's own sender (`businessEmail` then `sender.send`). It never passes `sendOneOff`, the engine
  email step or `signing/mail.ts`, so it has no footer even with an address on the broker profile, and no owner is told when the
  address is missing. Same for the partner sign-in and "referral received" emails. This is the one outside email path of a funding
  client that F1-1 missed (the others in `src` are internal: team notices, the daily summary, workflow, Google and results alerts,
  staff alerts).
- **Fix (small):** in `sendPlain`, for a funding client, load the footer (`loadFundingFooter`, the first location's phone as
  `signing/mail.ts` reads it), append it with `footedEmail(body, footer, "transactional")`, and call `tellFooterMissing` on `warn`.
  The signing helper `footed()` in `src/lib/signing/mail.ts:37-49` is nearly this; share it rather than copy it. One unit test per
  email (footer once; no address: sent and the owners told) and one mutant.

## Minor

### m1. "Funding emails go without it" is raised before the gate decides

- **Where:** `src/lib/automation/one-off.ts:222`, `src/lib/automation/step.ts:1489`, `src/lib/signing/mail.ts:46`.
- **Scenario:** a funding email with no address to a contact on Do not disturb, opted out or bounced: the gate blocks it, nothing is
  sent, yet the owners are told an email went without the footer. In the engine, a step held for its sending hours tells them before
  it is even asked. Deduped per day, so it is noise, not a flood.
- **Fix:** tell after the gate lets the email go (after `begun.go` in `sendOneOff`, `sendMessage` and the signing `send`).

### m2. The per-path footer tests do not run the paths

- **Where:** `tests/unit/funding/one-off-footer.test.ts:67-75`.
- **Scenario:** the cases named "a member's message", "an invoice", "a booking's email" and "Send later" build the `OneOff` by hand
  and call `sendOneOff`. They keep passing if `messages.ts`, `drain.ts`, `payments/send.ts` or `booking/pay.ts` stopped using
  `sendOneOff` or added a footer of their own. Only the client-message case runs its real caller.
- **Fix:** add a source pin like `text-key.test.ts`: the files in `src` that call an email sender's `send(` are exactly a listed set
  (one-off.ts, step.ts, signing/mail.ts, partners/mail.ts and the internal alert files). A new email path then fails the test until
  someone decides its footer. That pin would have caught I2.

### m3. message_begin's key guard lets a key ride with a system mark or a receptionist session

- **Where:** `supabase/migrations/20261107075035_funding_f1_texts.sql:466`.
- **Scenario:** not reachable today (only `client-messages.ts` sets the key, pinned by the source test), but the guard's job is
  defence in the database: a service-role call with `{"system": "invoice", "template": "status_update"}` or with a
  `receptionist_session` and a key passes the guard, and the gate then passes the text.
- **Fix:** in the next migration that re-creates `message_begin` (never edit this one), also refuse a key with `p_send ? 'system'` or
  `p_send ? 'receptionist_session'`.

### m4. One failing-first case failed on a broken regex

- **Where:** `tests/unit/automation/step.test.ts:1739-1745`, edited in the feat commit 73fbc1b5.
- **Scenario:** the first version of "a marketing email keeps its unsubscribe line, and the footer comes last" built its regex in a
  template literal, so `\.` and `\S` lost their backslashes. Its failure at 906e9c4a was partly that, not only the missing footer. The
  replacement in 73fbc1b5 is stricter (split on blank lines, exact head and last paragraph), so nothing was weakened; the evidence for
  that one case is just not clean. The other test edits in feat commits are a newline literal and a `vi.fn` type, neither weaker.
- **Fix:** none needed; note it in the report.

## Checked and fine

- **The gate.** Diffed `private.send_gate` and `public.message_begin` against `20261105045807_receptionist_texts.sql`: the gate's only
  change is the 11th argument and the funding block at the end of gate 2a (inside `status_only_sms`, which is true for every funding
  client); gates 1, 2, 2b, 3, 4, 4b, 4c and the outreach branch are byte-for-byte the old body. `message_begin` adds only the key guard
  and passes `p_send ->> 'template'`. No later migration re-creates either. No comment was lost by the drop (none existed).
- **Callers.** In the lane 1 database only the 9- and 11-argument gates exist. The 9-argument wrapper is a string-body SQL function,
  so it resolves to the new gate at run time. 10-argument callers: `engine_begin`, `message_begin` (now 11), `signing_message_begin`;
  9-argument via the wrapper: `call_start`, `partner_referral_submit`, `send_gate_preview`, `signing_bulk_send`. Each resolves to the
  defaulted key (null). `receptionist_text_begin` and the booking functions do not call the gate; their texts go through
  `sendOneOff` and `message_begin`. `outreach_answers.test.sql:685` calls it with 10 arguments and still resolves.
- **search_path and grants.** Both run with `search_path=""`; the gate is executable by no API role (owner only); `message_begin` is a
  definer, service role only.
- **No funding text without a key.** Every customer text goes through `sendOneOff` then `message_begin` (member composer, inbox reply,
  Send later, invoices and estimates, booking, receptionist, Auto-pilot, client messages) or `step.ts` then `engine_begin` (no key ever).
  Only `client-messages.ts` sets `queuedTemplate`; every `OneOff` is built in server code, never spread from a request. A workflow
  step's config cannot reach the key: `engine_begin` passes the gate no 11th argument, and its one `message_begin` call is outreach,
  email only. Auto-pilot never runs for a funding client (`autopilot.ts:96`). Texts that skip the gate: the STOP confirmation (fixed
  carrier words, `sms-inbound.ts:275`) and staff alerts or verification codes to staff phones; none is a funding offer.
- **The 22023 guard** is right and breaks no real send: client messages send with no person and no Auto-pilot mark, and nothing else
  sets the key.
- **Credit repair and other clients.** The rule is `pack_key = 'funding'` only; pgTAP 17-19 show credit repair and a no-pack client
  unchanged; the footer code runs only for `funding` (credit repair is not footed, as §9 says).
- **The footer.** One footer on the engine email step (and a text's email fallback), signing mail, and `sendOneOff` (client messages
  no longer add their own). No funding email reaches two of these. The line matches §9 (legal name, or "DBA, a trade name of" the legal
  name, else the client's name; the address on one line; the profile phone, else the first location's). Plain text only (Gmail
  `text/plain` base64, Resend `text`): no HTML to escape; the footer is body only and `oneLine` drops line breaks, so no header
  injection. The masked stored copies keep their masks with the footer after them. Marketing keeps its unsubscribe line, footer last.
- **No address.** Transactional mail goes; marketing in the engine fails into its task with FN001 (`sendOneOff` and signing are always
  transactional). The alert goes to owners and admins (`engine_owners_and_admins`) with key `funding-footer:<UTC day>:<user>`;
  `notification_add` dedupes on `private.notification_keys (client_id, engine_key)`, so one per person per client per UTC day (the
  integration test shows `repeats: 1` after two emails). The link `/clients/<id>/funding/profile` exists.
- **The consents loader** uses `consentsInForce` itself, one row per channel and purpose, and FR25's revocation rule for "revoked on"
  and "in force", the same as `inForce`.
- **The four opt-outs** write the right rows at once: email marketing; sms both purposes plus Do not disturb for sms; voice both plus
  Do not disturb for voice; every data-sharing grant in force through `authorization_revoke` (FR25: the first revoke ends the older
  grants, so the 22023 skip is the only expected refusal, and 22023 is raised there only for "not in force"). Access is checked in the
  database: consents' insert policy and `contact_dnd_set` and `authorization_revoke` all need the client and aal2.
- **Changed existing tests.** `send_gate.test.sql` test 33 now passes the key (the keyless case moved to `funding_f1_texts`);
  `outreach_gate` and `receptionist_texts` only update the catalog to 11 arguments; `outreach_messages`'s stand-in now replaces the
  real 11-argument gate instead of adding a 10-argument overload. `engine.test.ts`'s copy-rule case moves to credit repair with the
  same assertions, and a new case shows a funding workflow text going by email with FUNDING_TEXT_NOT_ALLOWED. None weakens a guard.
- **Mutants.** M1-M4 and M8 hit the gate rule, each key and the pin; T1-T13 and E1-E4 hit the footer, warn vs refuse, the alert, the
  opt-outs and the loader. Not covered by a mutant: I1 and I2 (no code), the alert's day key.
- **Paths with no test:** the partner emails (I2); a typed `{when}` (I1); a receptionist-session text for a funding client (refused by
  gate 2a before gate 3, no pgTAP case); the engine's text-to-email fallback with an address on the profile.
- **C407 and C408 are not F1-1's.** C407: `outreach_deliverability.test.sql:598` reads every `outreach_paused:%` row with no
  `resolved_at` filter, and `health_problems` has no client id, so the file's agency delete does not clear the two leftover rows
  (`outreach_paused:162`, `:79`, both resolved) that sit in the lane 1 database now; F1-1 touches neither `health_check` nor that file.
  C408: `outreach-send.test.ts:267` compares the database's `next_run_at` with the host's `Date.now()`; on that path F1-1 only adds the
  null 11th argument, and the key guard never fires for outreach (no key).
