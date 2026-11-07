# Task F1-1 report: funding texts, footers and consents

Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`, base 95de0931 (origin feat; already there,
no fast-forward needed). Package: `LEDGER\task-f1-1-package.diff` (26 files, +1,548 / -16 outside `.superpowers`).

## Commits

- `906e9c4a` test(funding): F1-1 failing first: funding texts by template key only, footers on funding email, the consent loader and the four opt-outs
- `73fbc1b5` feat(funding): F1-1 funding texts by template key only, the footer on every funding email, the consent loader and the four opt-outs
- `87e3c1d6` test(funding): F1-1 gate: a funding workflow's status text goes by its email (engine integration)

**Not pushed.** `origin/feat/lane1-f1-1` is not created yet: two open failures from the gate runs (below, both outside F1-1) go to the
controller first (EN525). On the controller's word: `git push origin feat/automation-engine:feat/lane1-f1-1` (new branch, fast-forward,
no force). Nothing pushed to feat, main or staging.

## Scope items

1. **Migration `funding_f1_texts`: done.** `supabase/migrations/20261107075035_funding_f1_texts.sql` (from `npx supabase migration new`;
   sorts after 20261107053451). No later migration re-created either function (checked: only 20261105045807 after 20261030195335).
   - `private.send_gate`: the 10-argument function dropped and re-created from 20261105045807's body, unchanged but for the signature
     (new last argument `p_template text default null`) and one block in gate 2a. The funding rule sits after gate 2a's existing checks
     (provider, class, a deal): for `pack_key = 'funding'` only, a text passes only with `p_template` `status_update` or
     `appointment_reminder`, else `FUNDING_TEXT_NOT_ALLOWED` with fallback `email`. Gates 3 and 4 unchanged; credit repair's gate 2a and
     every other client unchanged. `search_path = ''`, execute revoked from public, anon, authenticated, service_role.
   - The 9-argument wrapper is untouched and resolves to the 11-argument gate; every 10-argument caller (engine_begin,
     signing_message_begin, booking, outreach) resolves to the default (pgTAP checks the 10- and 9-argument calls and the catalog: only
     the 9- and 11-argument signatures exist).
   - `public.message_begin`: re-created from 20261105045807's body, every guard kept; passes `p_send ->> 'template'` as the gate's 11th
     argument. Added guard (defence for bar (b)): a `template` with a person (`user_id`) or Auto-pilot (`ai_assist`), or one that is not a
     JSON string, raises 22023. Grants restated (service_role only), definer, `search_path = ''`.
2. **`content.ts`: no change (§10, M13: no word list).** `tests/unit/funding/templates.test.ts` holds status_update and
   appointment_reminder free of links, amounts and offer words, and their placeholders to records' values only.
3. **`src/lib/funding/footer.ts`: done.** `fundingFooter(facts)` (legal name, or "DBA, a trade name of" the legal name, else the client's
   name; `broker_profiles.address` on one line; `broker_profiles.phone`, else the first location's, formatted as people write it; null with
   no address), `footedEmail` (the footer as the last paragraph, after a marketing email's unsubscribe line; no footer: marketing refused
   with FN001, anything else goes with `warn`), `loadFundingFooter`, `tellFooterMissing` (owners and admins via engine_owners_and_admins,
   notification_add with key `funding-footer:<UTC day>:<user>`, linked to `/clients/<id>/funding/profile`; a failure is logged by code and
   never stops the email), `FOOTER_MISSING` (the "needs you" words; the HQ card itself is F1-2c's). Wired into:
   - engine emails: `step.ts` email branch (`ClientFacts.footer`, read once per tick for funding clients in `run.ts` readClient); a
     marketing email with no address fails into its task with FN001; a text's email fallback gets the footer too;
   - client messages: `client-messages.ts`, the email try only (the owners told only when the email is tried);
   - signing emails: `signing/mail.ts` `send()`, in the stored copy and the email; the signer's client pack is read for every signing
     email, the broker profile only for a funding client.
4. **`src/lib/data/funding-consents.ts`: done.** `loadFundingConsents(supabase, clientId, contactId)`: consents in force
   (`consentsInForce`, one per channel and purpose, ordered sms, email, voice; since, source, evidence) and every granted authorization,
   newest first, with label, scope as stored, text id and version (authorization_texts), given on, revoked on (FR25's first ending
   revocation) and in force. Member session only. The scope's words ("Business lenders Trifecta chooses with you") are left to F1-7.
5. **The four opt-outs in `src/lib/actions/consents.ts`: done.** `stopFundingEmails` (email marketing revoked), `stopTexts` (sms marketing
   and transactional revoked, Do not disturb on for sms), `stopCalls` (voice both purposes revoked, Do not disturb on for voice),
   `stopSharing` (every data_sharing grant in force revoked through `authorization_revoke`; a 22023 race is skipped). Source `staff`,
   evidence "<action>, recorded by staff on the consent card". The first refusal is the answer; what was recorded before it stays.
6. **FN001 and FN002 in `CODE_MESSAGES`: done**, in §18.4's words. `REASON_TEXT` gains `FUNDING_TEXT_NOT_ALLOWED` (FN002's words, for the
   run log and a staff one-off's refusal, which reads "Funding texts are ... agreed to texts. Send it by email instead?") and `FN001`.
7. **Tests: done** (below). The template key reaches the gate only from `client-messages.ts` (`OneOff.queuedTemplate`, copied into
   `p_send.template` by `one-off.ts`), pinned by `tests/unit/funding/text-key.test.ts`.

## Tests

Failing first, on 95de0931 (commit 906e9c4a, before 73fbc1b5):
- `supabase/tests/funding_f1_texts.test.sql` (new, 29): **9 of 29 failed** (6-14: the one-off, a keyless server text, offer_ready,
  documents_missing, stip_requested, the exact key, the workflow's 10 arguments, the 9-argument wrapper, a system text), then the
  11-argument call aborted the file (15-29 not run). Tests 1-5 (the two keys with consent, no consent, STOP) passed: today's gate already
  passed status texts.
- `tests/unit/automation/step.test.ts`: **4 of 124 failed**; `tests/unit/connectors/client-messages.test.ts`: **3 of 8**;
  `tests/unit/funding/text-key.test.ts` (new): **2 of 3**; `tests/unit/actions/consents.test.ts`: **5 of 12**;
  `tests/unit/signing/mail-footer.test.ts` (new): **3 of 3**; `tests/unit/funding/footer.test.ts` and
  `tests/unit/data/funding-consents.test.ts` (new): **failed to load** (modules missing); `tests/unit/funding/templates.test.ts` 18/18
  (the words test guards fixed text, so it passes on the base; its mutant below is killed).
- `tests/integration/client-messages.test.ts`: **2 of 12 failed** (the footer from the broker profile; no address, the email still goes,
  one alert a day).
- Existing pgTAP updated for the new rule (lane 1 files): `send_gate.test.sql` test 33 (a funding status text now goes from its key),
  `outreach_gate.test.sql` test 1 and `receptionist_texts.test.sql` test 8 (the 11th argument in the catalog), `outreach_messages.test.sql`
  (its in-transaction stand-in gate takes the 11 arguments; it had silently made a 10-argument overload and failed 9 of 60).
- `tests/integration/engine.test.ts` (87e3c1d6): "a contact named Claude still gets a funding status message" asserted a funding
  workflow text is texted, which §10 now refuses. The copy-rule case moves to credit repair (unchanged gate 2a); a new case shows a
  funding workflow's status text going by its email fallback with FUNDING_TEXT_NOT_ALLOWED in the run log. 42/42.

Own files green: funding_f1_texts 29/29, send_gate 124/124, outreach_gate 195/195, receptionist_texts 85/85, outreach_messages 60/60;
footer 10/10, step 124/124, client-messages (unit) 8/8, text-key 3/3, templates 18/18, funding-consents 2/2, consents 12/12,
mail-footer 3/3; integration client-messages 12/12, engine 42/42, signing 15/15.

## Gate (under the lock: taken 08:07:20Z with noclobber, released 08:26:05Z, holder line "lane1 F1-1 implementer ...")

- **test:db** (`npx supabase test db` on 39 files: the changed pgTAP and every send-gate, messaging, signing and funding file):
  **38 of 39 files pass, 2,874 tests run, 0 failed**; `outreach_deliverability.test.sql` stops at test 110 of 185 ("more than one row
  returned by a subquery"). **Not F1-1:** it fails the same with the base functions restored in its transaction; the local cron
  `health-check` (*/15) keeps writing an `outreach_paused:%` row into `public.health_problems` from leftover outreach data, and with that
  row deleted inside the test's own transaction the file passes 185/185. Left as found (not my data).
- **Unit, whole suite:** 395 files, **9,483 / 9,483 passed**.
- **Integration** (NODE_OPTIONS=--max-old-space-size=4096): client-messages, funding-money, funding-hq-files, document-link, offers,
  lenders, signing, signing-signers, signing-staff, signing-bulk, signing-handoff, scheduled-messages, autopilot, receptionist-texts,
  outreach-send, payments-text-to-pay, contact-dnd, connectors-ghl-sms, engine, booking-pay: 229 of 232 on the first run (engine's old
  funding-text case, then fixed in 87e3c1d6: engine 42/42; and 2 in outreach-send); then connectors-twilio-a2p, payments-estimates,
  payments-schedules, payments-subscriptions, reply-suggest with outreach-send: 107 of 109 (the same 2 in outreach-send).
  **outreach-send.test.ts passes 21/21 alone, twice**; in a batch "by hand ... Send sends it through the gate" fails on
  `next_run_at <= Date.now()` by 6 ms (the database's clock ahead of the host's), and "C223" then fails on that lead's leftover state.
  A clock comparison, not the gate's outcome; F1-1 does not touch that path beyond passing the gate a null key.
- **E2E** (the funding specs that send email: document-link, submissions, funding-hq, funding-money, authorizations, client-messages):
  **36 / 36 passed** (4.0 min). No lane 2 e2e asserts a funding text: `client-messages.spec.ts` sends `status_update`, an allowed key.
- **typecheck** clean; **lint** 0 errors (2 warnings, both in `.superpowers/.../mock-src`, not mine).
- **gen:types:** no change (private.send_gate is not in the types and message_begin keeps its signature); the regenerated file differed
  only in line endings and was put back, not staged.

## Mutants (all killed; each applied alone, the one file run, then put back)

| # | Rule | Mutant | Killed by |
|---|------|--------|-----------|
| M1 | the funding sms rule | gate 2a's key check removed (`and false`) | funding_f1_texts 6-14, 23 (10 failed) |
| M2 | allowed key status_update | `'status_update'` changed | funding_f1_texts 1, 3-5, 15 |
| M3 | allowed key appointment_reminder | `'appointment_reminder'` changed | funding_f1_texts 2, 3 |
| M4 | the key pin (SQL) | message_begin passes null for the key | funding_f1_texts 1-5 |
| M8 | the key is server code's own | message_begin's person/Auto-pilot check removed | funding_f1_texts 20, 21, 23 |
| T1 | the key pin (TS) | client-messages.ts stops setting queuedTemplate | client-messages unit 1 of 8; integration client-messages 5 of 12 |
| T2 | the key pin (TS) | one-off.ts stops copying it into p_send | text-key 2 of 3 |
| T3 | the footer present | step.ts drops the footed body | step 2 of 124 |
| T4 | the footer present | client-messages.ts sends the email without it | client-messages unit 1 of 8 |
| T5 | the footer present | signing mail skips it | mail-footer 3 of 3 |
| T7 | the footer present | no address gives "" not null | footer 2 of 10 |
| T8 | the footer present | the phone left out | footer 5 of 10 |
| T6 | warn vs refuse | transactional refused too | footer 1 of 10 |
| T6b | warn vs refuse | marketing never refused | step 1 of 124 |
| T9 | warn | client-messages tells nobody | client-messages unit 1 of 8 |
| T10 | Stop texts / calls | Do not disturb not turned on | consents 3 of 12 |
| T11 | Stop sharing | revokes grants no longer in force | consents 1 of 12 |
| T12 | consent loader | revoked on always null | funding-consents 1 of 2 |
| T13 | template words | status_update body holds {link} | templates 4 of 18 |

## Concerns for the controller

1. **Footer coverage is the three builders the brief and §9 name.** A funding client's other emails do not carry it: a member's one-off
   email or inbox reply, Auto-pilot's email, invoice emails (`payments/send.ts`) and booking lifecycle emails, all through `sendOneOff`.
   Bar (c) says "every funding email"; moving the footer into `sendOneOff` (email, funding pack) would cover them and client messages in
   one place. Not done: outside the brief's three builders. Say if F1-1 should take it.
2. **Funding workflow texts now never text** (by design, §10): every workflow, booking, one-off, receptionist and Auto-pilot text of a
   funding client is refused and falls back to email. The funding pack's own `review_request` text step is marketing, already refused
   by SMS_CONTENT_CLASS before this, so nothing in the pack changes. Because the rule sits after gate 2a's existing checks, a funding
   marketing text still reads SMS_CONTENT_CLASS and a contact with no deal SMS_NOT_A_CLIENT (both email); only a transactional,
   allowed-class text to a contact with a deal reads FUNDING_TEXT_NOT_ALLOWED.
3. **The added message_begin guard** (22023 for a key with a person or Auto-pilot, or not text) goes beyond §18.1's text; it makes bar
   (b) hold in the database too, not only by the source pin.
4. **Who is told:** owners and admins (engine_owners_and_admins, as the payment alerts), not owners alone; "a day" is the UTC day
   (`ponytail:` note in footer.ts).
5. **Signing emails** read the signer's client pack on every send (one small read per signing email, every client).
6. **Two open failures outside F1-1** (above): outreach_deliverability.test.sql (local cron data; 185/185 with the row removed in its
   transaction) and outreach-send.test.ts in batch runs (6 ms clock skew; 21/21 alone). Push held for the controller (EN525).

## EN650

**Ruling EN650 applied.** The two open failures are carries C407 (outreach_deliverability's health_problems row) and C408 (outreach-send's
clock lead), checked at the merge gate's fresh reset. The backup was pushed first at 87e3c1d6 (new branch `origin/feat/lane1-f1-1`,
no force) and then fast-forwarded to **e0165ab5** (87e3c1d6..e0165ab5). Accepted as they are: the alert to owners and admins once per
UTC day, message_begin's 22023 guard and the signing pack read.

### Commits

- `d4d498e5` test(funding): F1-1 EN650 failing first: the footer on every funding email sendOneOff sends, exactly once
- `e0165ab5` feat(funding): F1-1 EN650: the footer on every funding email sendOneOff sends, exactly once

### What changed

- `sendOneOff` (`src/lib/automation/one-off.ts`) ends a funding client's email with its footer (loadFundingFooter + footedEmail), in the
  email and its stored copy (a masked copy keeps its mask, the footer after it). That covers a member's message from the contact page, an
  inbox reply, Send later, invoices (`payments/send.ts`), booking emails (refund, deposit link, confirmation) and client messages. Same
  rules: warn first and refuse only marketing with FN001 (every one-off is transactional, `PURPOSE`). With no address it goes without the
  footer and tellFooterMissing tells the owners and admins once a day. A broker-profile read error is a DbError.
- **Exactly one footer:** `client-messages.ts` no longer adds its own, and the client message gets it from sendOneOff. The engine's email
  step and the signing emails add theirs and never go through sendOneOff, so no path gets two. Texts are untouched, Auto-pilot's included
  (Auto-pilot only texts). Other packs never read the broker profile.

### Tests

- Failing first, on 87e3c1d6: `tests/unit/funding/one-off-footer.test.ts` (new) **7 of 9 failed**. The two that passed were the client
  message through the real send (client-messages then added its own) and the texts and other packs. `client-messages.test.ts` (unit)
  **1 of 6 failed**: the three footer cases it held were replaced by one plain-text case.
- One test per path in one-off-footer.test.ts (each asserts the footer once in the email and in the stored copy):
  - a member's message from the contact page;
  - an inbox reply with a copy;
  - Send later;
  - an invoice (plus its masked stored copy);
  - a booking's email;
  - a client message through the real sendClientMessage and sendOneOff;
  - no address: the email goes and the owners and admins are told;
  - texts (Auto-pilot) and credit repair or no pack: as before.
- Integration client-messages also checks the footer appears once.
- Changed unit files green: one-off-footer 9/9, client-messages 6/6, text-key 3/3, one-off 1/1, booking-system-email 3/3,
  invoice-system-email 2/2, receptionist texts 14/14.

### Mutants (killed)

| # | Mutant | Killed by |
|---|--------|-----------|
| E1 | no footer in sendOneOff (its block never runs) | one-off-footer 8 of 9 |
| E2 | client-messages adds its own footer as well (two per email) | one-off-footer 1 of 9; client-messages 1 of 6 |
| E3 | sendOneOff tells nobody when the address is missing | one-off-footer 1 of 9 |
| E4 | the stored copy left without the footer | one-off-footer 7 of 9 |

### Gate (under the lock: waited for lane 2's Merge F1-3a gate, taken 10:08:38Z with noclobber, released 10:30:33Z)

- **Unit, whole suite:** 396 files, **9,490 / 9,490 passed**.
- **Integration**, 23 files, the messaging, booking and payments files that reach sendOneOff: **328 / 328 passed**. The files:
  client-messages, scheduled-messages, autopilot, payments-text-to-pay, receptionist-texts, booking-pay, booking-page, booking-after,
  appointment-series, calendars, invoices-run, invoice-money, payments, payments-estimates, payments-schedules, payments-subscriptions,
  payments-authorizenet, contact-dnd, connectors-ghl-sms, connectors-twilio-a2p, reply-suggest, connectors-resend-inbound,
  funding-money.
- **E2E**, the specs that assert an email body on these paths (invoices, payments, estimates, conversations, booking-pay,
  client-messages, funding-money): **46 passed, 1 failed, 2 not run** in the batch. invoices.spec.ts:320 failed an axe `document-title`
  check on Settings, Payments (a non-funding client's settings page, no email involved). The 2 after it in that serial file did not run.
  **invoices.spec.ts alone: 8 / 8 passed**, the failed test and the two that did not run included. No failure is open.
- **typecheck** clean. **lint** 0 errors (the same 2 warnings in `.superpowers/.../mock-src`).
- Package regenerated: `LEDGER\task-f1-1-package.diff`, 95de0931..e0165ab5 (27 files, +1,684 / -15 outside `.superpowers`).

## Fix round 1 (EN652)

Ruling EN652, from the review `LEDGER\task-f1-1-review.md` (approved after fixes: I1, I2, m1-m4). Lane 1, from e0165ab5. Backup
`origin/feat/lane1-f1-1` fast-forwarded e0165ab5..29feb799 (no force, no rebase). Package: `LEDGER\task-f1-1-package-fix-1.diff`
(e0165ab5..29feb799, 14 files, +278 / -34 outside `.superpowers`).

### Commits

- `241fd344` test(funding): F1-1 fix round 1 failing first (EN652): a typed {when} is never texted, partner emails footed, the alert only once an email went, the email-path pin
- `29feb799` fix(funding): F1-1 fix round 1 (EN652): a typed {when} goes by email, partner emails footed, the alert only once an email went

### Items

- **I1: fixed.**
  - `isFormattedWhen` (`src/lib/funding/templates.ts`) holds a typed `{when}` to exactly the shape `formatDateTime` writes:
    "Nov 9, 2026, 9:00 AM CST", with an ordinary, no-break or narrow no-break space before AM/PM. The zone names are the ones en-US writes
    for every IANA zone (the US and Canada abbreviations, UTC, GMT, GMT±h[:mm]), with a `ponytail:` note.
  - `sendClientMessage` (the send path every funding text passes, so a direct `client_message_queue` call cannot get around it) texts an
    `appointment_reminder` only then; anything else goes by email.
  - `templates.test.ts`: the placeholder check is now its own test and checks what its name says. status_update takes only the values the
    records fill; the reminder's `{when}` is typed, so it is checked against formatDateTime in nine zones (and a narrow no-break space) and
    refused for free text.
  - The template-key test's fixture now uses formatDateTime's shape.
- **I2: fixed.**
  - `sendPlain` (`src/lib/partners/mail.ts`: the sign-in link, "referral received", the owner's confirmation) ends a funding client's
    partner email with its footer through `footedPlain` (`footer.ts`). It is the one helper the signing emails now share; signing's
    `footed()` only reads the signer's client and calls it.
  - The program client's pack and name are read through its partner program (`partner_programs` -> `clients`, one per client).
  - Warn first: with no address the email goes and the owners and admins are told. Partner pages' footer untouched (F1-7's).
- **m1: fixed.** The missing-address alert is raised only once an email actually went without the footer: after the provider send in
  `sendOneOff`, the engine's email step, the signing emails and the partner emails. A blocked or refused email raises nothing.
  `sendOneOff` now calls `footedEmail` once and gives the stored copy the same footer paragraph.
- **m2: fixed.** `tests/unit/funding/email-paths.test.ts` pins every file in `src` (outside the senders in `src/lib/connectors`) that
  calls an email sender's `send` with a subject. Footed: one-off.ts, step.ts, signing/mail.ts, partners/mail.ts. Internal: executors.ts,
  run.ts, staff-alerts.ts, results/email.ts. An unlisted sending file fails. Each footed file adds the footer in exactly one place, no other
  file adds one, and client-messages.ts adds none. The outreach mailbox senders (step.ts, outreach/answers.ts, outreach/mailboxes.ts) are
  pinned as Trifecta's own prospecting.
- **m3:** carry C410, no change. **m4:** no action; noted: one failing-first case in 906e9c4a also failed on a broken regex, and
  73fbc1b5's replacement is stricter.

### Tests failing first (on e0165ab5, commit 241fd344)

| Test file | Failed |
|---|---|
| templates.test.ts | 1 of 19 (isFormattedWhen missing) |
| client-messages.test.ts (unit) | 1 of 8 (the four typed `{when}`: "approved", "$50,000", "apply now", a link, each texted) |
| partners/mail-footer.test.ts (new) | 5 of 5 |
| one-off-footer.test.ts | 2 of 10 (m1: the order; a blocked email) |
| signing mail-footer.test.ts | 2 of 4 (m1) |
| step.test.ts | 2 of 125 (m1) |
| email-paths.test.ts (new) | 1 of 3 (one-off.ts footed in two places; partners not footed) |

### Mutants (all killed; each applied alone, the one file run, then put back)

| # | Item | Mutant | Killed by |
|---|------|--------|-----------|
| F1 | I1 | the shape check dropped (`textable = true`) | client-messages 1 of 8 |
| F1b | I1 | the shape regex loses its end anchor | templates 1 of 19 |
| F2 | I2 | partner email sent without the footed body | partners mail-footer 3 of 5 |
| F3 | m1 | sendOneOff tells before the gate again | one-off-footer 2 of 10 |
| F3b | m1 | partner email tells before the send | partners mail-footer 1 of 5 |
| F4 | m2 | a new file sends email through a sender | email-paths 1 of 3 |
| F4b | m2 | signing's footed() stops calling footedPlain | email-paths 1 of 3 |

### Gate (under the lock: waited for lane 2's F1-6a, taken 11:19:01Z with noclobber, released 11:27:26Z)

- **Changed unit files:**

  | File | Passed |
  |---|---|
  | templates | 19/19 |
  | client-messages | 8/8 |
  | partners mail-footer | 5/5 |
  | one-off-footer | 10/10 |
  | signing mail-footer | 4/4 |
  | step | 125/125 |
  | email-paths | 3/3 |
  | footer | 10/10 |
  | text-key | 3/3 |

- **Unit, whole suite:** 398 files, **9,504 / 9,504 passed**.
- **Integration**, 20 files: **245 / 245 passed**. The files: client-messages, scheduled-messages, payments-text-to-pay, autopilot,
  receptionist-texts, contact-dnd, connectors-ghl-sms, engine, signing, signing-signers, signing-staff, signing-bulk, signing-handoff,
  booking-pay, invoices-run, partner-referrals, partner-portal, partner-refusals, partner-documents, partner-import.
- **E2E** partners.spec.ts: **5 / 5 passed**.
- **typecheck** clean; **lint** 0 errors (the same 2 warnings in `.superpowers/.../mock-src`). No open failure.

## Fix round 2 (EN655)

Ruling EN655, from the re-review `LEDGER\task-f1-1-rereview.md` (approved after fixes: R-I1, R-m1 to R-m3). Lane 1, from 29feb799.
Backup `origin/feat/lane1-f1-1` fast-forwarded 29feb799..a7db072d (no force, no rebase). Package: `LEDGER\task-f1-1-package-fix-2.diff`
(29feb799..a7db072d, 8 files, +118 / -35 outside `.superpowers`).

### Commits

- `2f4ecc6f` test(funding): F1-1 fix round 2 failing first (EN655): a typed first name is never texted, provider refusals raise nothing, the pin keys on where a sender is obtained
- `a7db072d` fix(funding): F1-1 fix round 2 (EN655): a funding text carries only a plain first name; the no-break spaces written as escapes

### Items

- **R-I1: fixed.**
  - `isPlainName` (`src/lib/funding/templates.ts`): letters and combining marks (`\p{L}\p{M}`) only, at most 3 words joined by single
    spaces, hyphens or apostrophes (' or ’), no digits, at most 30 characters. No claims check, so "Claude" still texts.
  - `sendClientMessage` texts a message only when the contact's first name is one; anything else sends the whole message by email. This is
    the same path as I1, so it holds for every funding text.
  - `templates.test.ts` (was :166): the test now says and checks what a texted template carries: the business, a plain first name and, for
    the reminder, formatDateTime's time. It checks isPlainName on the review's string, a link, an amount, digits, 4 words, a double space,
    31 characters and more.
  - `client-messages.test.ts` shows the review's string, a link, an amount, digits and a 4-word name each going by email only; "María
    José", "O'Neil" and "Jean-Luc" still text first.
- **R-m1: fixed (tests).** `step.test.ts` and signing `mail-footer.test.ts` each have a case where the provider refuses after the gate
  let the email go: no alert. The code already told only after the send; the mutants below prove the tests hold it there.
- **R-m2: fixed (test).** `email-paths.test.ts` now keys on where a sender is obtained:
  - Matches: `EmailSender`, `emailSenderFor`, `gmailSender`, `resendSender`, `businessEmail`, `buildMime`, `providers|deps|senders.email`.
    Comments are stripped; only the three sender files (connectors/email.ts, google/gmail.ts, resend/client.ts) are skipped.
  - Every such file is listed with its reason: footed (4), internal (4), through sendOneOff (4: client-messages, drain, booking/pay,
    payments/send), checks only (6: actions/partners, actions/signing, the partner list page, three /s/ files) and outreach (mailboxes.ts).
  - An unlisted file that obtains a sender fails. Each footed file still adds the footer in one place, the through-sendOneOff files add
    none, and the sendFromMailbox callers stay pinned.
- **R-m3: fixed.**
  - The {when} regex writes its no-break spaces as `  ` (a U+00A0 case added to the test).
  - Its comment says the zone list is the US and Canada abbreviations, UTC, GMT and GMT offsets other than +0, and that a zone written
    another way (the "GMT+0" ones such as Europe/Lisbon in winter) sends its reminder by email.
  - `footer.ts` names the four footed paths; `email-paths.test.ts` says the results email goes to an owner's own address.
  - The optional move of the alert after `finish` was not made.

### Tests failing first (on 29feb799, commit 2f4ecc6f)

| Test file | Result on 29feb799 |
|---|---|
| templates.test.ts | 1 of 19 failed (isPlainName missing) |
| client-messages.test.ts (unit) | 1 of 10 failed (the review's string texted first) |
| step.test.ts | 126/126 pass: the new R-m1 case is a guard (the code was right); its mutant G2 is killed |
| signing mail-footer.test.ts | 5/5 pass: same (mutant G3) |
| email-paths.test.ts | 3/3 pass: nothing is missed today; its mutant G4 is killed |

### Mutants (all killed; each applied alone, the one file run, then put back)

| # | Item | Mutant | Killed by |
|---|------|--------|-----------|
| G1 | R-I1 | the plain-name check dropped from sendClientMessage | client-messages 1 of 10 |
| G1b | R-I1 | isPlainName takes any number of words (`{0,2}` to `*`) | templates 1 of 19 |
| G2 | R-m1 | the engine step tells right after the gate's go, before the provider call | step 1 of 126 |
| G3 | R-m1 | the signing email tells before the provider call | signing mail-footer 1 of 5 |
| G4 | R-m2 | a new file obtains a sender with emailSenderFor and sends a variable (`s.send(mail)`) | email-paths 1 of 3 |

### Gate (under the lock: taken 11:43:18Z with noclobber, released 11:46:22Z)

- **Changed unit files:**

  | File | Passed |
  |---|---|
  | templates | 19/19 |
  | client-messages | 10/10 |
  | step | 126/126 |
  | signing mail-footer | 5/5 |
  | email-paths | 3/3 |
  | one-off-footer | 10/10 |
  | partners mail-footer | 5/5 |
  | footer | 10/10 |
  | text-key | 3/3 |

- **Unit, whole suite:** 398 files, **9,508 / 9,508 passed**.
- **Integration**, 12 files: **120 / 120 passed**. The files: client-messages, engine, signing, signing-signers, signing-staff,
  signing-bulk, signing-handoff, partner-referrals, partner-portal, partner-refusals, partner-documents, partner-import.
- **typecheck** clean; **lint** 0 errors (the same 2 warnings in `.superpowers/.../mock-src`). No open failure. Stopped here for the
  controller's package check before the merge gate.
