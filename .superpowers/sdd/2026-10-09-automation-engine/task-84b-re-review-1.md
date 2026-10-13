### Finding Verdicts

Scope: I read the fix diff once (9ba64be..b18b20d, commit b18b20d), focused on `20261013172607_signing_staff_fixes.sql`, `src/`, the tests and the report's "Fix round 1". I made one check outside the diff for each named risk:
- **Newest bodies.** I compared each re-created function with its newest body:
  - `signing_message_begin`: `20261013144804_signing.sql`, its only body.
  - `signing_message_finish` and `signing_due_reminders`: `20261013162311_signing_staff.sql`.
  - `signing_alert`: `20261013144804`, its only body.
  - `signing_event_note`: `20261013154314_signing_fixes.sql`.
- **Gate decisions.** I read `private.send_gate`'s newest body (`20261013131014_calls.sql`): it returns only `send`, `hold` or `block`.
- **Audit actor.** `private.audit`'s last argument is the actor.
- **Contract rule.** I read `signing_create`'s C2 rule.

I ran no tests; the counts are as the report states.

- **I1 (the request page counts claimed slots as sent): ADDRESSED.**
  - `documents/[requestId]/page.tsx:52,84` shows `remindersWords(every, reminded)`. `reminded` comes from `signingReminderCount` (`src/lib/data/load.ts`), a head count of `reminded` events, which `signing_message_finish` writes only after a confirmed send.
  - `reminders_sent` is no longer selected.
  - Test: `signing-staff.test.ts`, "no email sender connected": the slot is claimed (`reminders_sent` = 1) and the count is 0.
- **I2 (statuses wrong past the 1,000-row cap; unbounded hourly retries): ADDRESSED.**
  - (a) `public.signing_email_states` (`fixes.sql:142-157`) works out each signer's outcome in SQL:
    - It finds the signer's latest `sent` event.
    - `emailed` is true when an `email_sent` exists since then.
    - It returns the latest email event and its code and decision.
    - It returns one row per signer and takes at most 500 ids. The Documents tab asks for 200 and the contact and deal pages for 20, so the reply stays far below the cap.
    - `signingRows` and the request page use it. No event list goes through PostgREST for status any more.
    - pgTAP proves the right state with 1,100 events. Integration proves "Not sent yet" with 1,100 events, then "Sent" after the retry.
  - (b) The retry schedule (`fixes.sql:118-126`):
    - A `block` is never retried.
    - A `hold`, a provider `failed`, or an older event with no decision is retried hourly for 24 tries, then daily.
    - Counts are taken since the latest `sent` event.
    - It stops at the link's end, at most 60 days, so the schedule is bounded at about 24 + 59 tries per link. Send again resets it.
    - Tested both ways: in pgTAP (`signing_staff_fixes.test.sql:110-117`), and in integration ("a blocked email stops retrying").
  - (c) The request history reads the latest 200 events, newest first, then reverses them (`page.tsx:40-55`), with "Showing the latest 200 events." at the cap.
- **M1 (the signed count undercounts past 1,000): ADDRESSED.**
  - `public.signed_document_counts()` (`fixes.sql:162-168`) is security invoker and returns a grouped count. `clients/page.tsx:27` uses it.
  - pgTAP proves the owner's count and that a member who does not reach the client gets 0 rows.
- **M2 (a reminder stretches a link in its last day): ADDRESSED.** `fixes.sql:114` adds `s.expires_at > now() + interval '1 day'`, tested at pgTAP lines 123-125. This has a side effect on held request emails; see New Breakage B1.
- **M3 (the reminder loop ignores the deadline): ADDRESSED.**
  - `run.ts` claims `min(REMINDER_BATCH, floor(time left / 1 s))` and starts no send once the deadline has passed.
  - The unit test `polls.test.ts` proves a limit of at most 3 with a 3 s budget, and 20 with 35 s.
  - A slot claimed but then cut off by the deadline is spent, as at-most-once requires, and is not shown as sent, because I1 counts `reminded` events.
- **M4 (alerts link to the contact page): ADDRESSED.**
  - `private.signing_alert` (`fixes.sql:173-180`), re-created from its only body, now links to `/clients/<id>/documents/<request>`.
  - Its revoke from public, anon, authenticated and service_role is restated. Tested in pgTAP line 130 and in `signing.test.ts`.
- **M5 (the tamper audit has no actor): ADDRESSED.**
  - `signing_event_note` is dropped and re-created from its newest body (`20261013154314`), identical except for `p_actor uuid default null`, which is passed to `private.audit` as the actor.
  - Grants are restated for the new signature: revoked from public, anon and authenticated, granted to service_role.
  - The route passes `getClaims().sub` (`signed/route.ts:63`). The signer-link callers keep working through the default.
  - Integration asserts `actor_user_id = owner.id`.
- **M7 (the send form offers uploads already sent): ADDRESSED.**
  - Without the vault power, `signingContracts` drops uploads used as any request's `original_document_id`.
  - The signed-copy half of `signing_create`'s rule (`signed_document_id`) cannot match, because signed copies have source `signing` and the list filters `source = 'staff'`.
  - Integration proves an upload is offered before it is sent and not after. One remaining gap against the database rule is in B2.
- **M6 (`signing_emit` copies `engine_emit`): noted for `engine_emit`'s next re-creation, as ruled.**

### New Breakage in the Fix Diff

- **Staff isolation: safe.**
  - `signing_email_states` and `signed_document_counts` are `security invoker`, `stable`, `search_path=''`, revoked from public and anon, and granted to authenticated.
  - Row-level security on `signing_signers`, `signing_events` and `signing_requests` decides what each member reads. `signing_email_states` also filters by `p_client_id`.
  - pgTAP proves a member who does not reach the client gets 0 rows from both functions (lines 98 and 145).
- **Block versus hold mapping: correct.** `send_gate` returns only `send`, `hold` or `block`, and `signing_message_begin` stores that exact value. The synthetic `NO_EMAIL` is a `block`. Two edge cases:
  - `COUNSEL_HOLD` is a `block` despite its name, so it is not retried until Send again, which is the right behaviour.
  - `ZONE_NEEDED` and `GATE_ERROR` are holds and are retried.
- **Provider refusal treated like a hold: acceptable as built.** Retrying is right for a broken or expired connection and for 429. It is bounded, and once a bounce is recorded the gate itself blocks with `EMAIL_BOUNCED`. A permanent refusal, such as an invalid address the provider rejects outright, is retried up to about 80 times per link. Each try is refused, so nothing reaches the person. See the out-of-scope note for a possible refinement.
- **Budgeted claim: safe.** A slot claimed after the deadline is spent and never counted as sent.
- **Re-created SQL: correct.** Each function came from its newest body, and the grants are restated (see I2, M4 and M5 above). `signing_message_begin`'s grants (service_role only) are restated individually.
- **B1 (Minor, new). M2's one-day guard also stops held request emails.**
  - What: the guard sits in the shared `where` clause (`fixes.sql:114`), so it also applies to the not-yet-emailed branch. A held request email is never retried when its link has a day or less left.
  - That includes every request sent with "Link works for 1 day", whose first email was held.
  - Why it matters: the screen still reads "Not sent yet: <hold reason>" without "It is not tried again". The form and Send again tell the user it "is tried again within the hour".
  - Fix: apply the one-day guard only to the emailed (reminder) branch. Or, for the request email, issue the retry's link with the old expiry (no one-day floor). Or show "not tried again" when `expires_at < now() + 1 day`.
- **B2 (Minor). The offer list does not filter `mime = 'application/pdf'`, which `signing_create` requires.** A non-PDF contract in the vault is offered (both lists) and then refused with SG002. This existed before M7 and is safe, but M7 aimed to match the database rule. Fix: add `.eq("mime", "application/pdf")` in `signingContracts`.
- **Whole e2e not re-run: low risk.**
  - The shared code changed here is `load.ts`, the move of `signing-events` to `state.ts`, `run.ts`'s reminder limit and `database.types.ts`.
  - The re-run specs exercise the contact and deal pages and the Documents tab, which call the new RPC: signing, signing-signer, design, settings and agency-os, 69/69.
  - Typecheck catches any import that moved and was missed.
  - No other spec depends on how many reminders a kick claims.

### Out-of-Scope Observations

- **Permanent refusals.** A possible refinement is to treat permanent provider refusals (an invalid or suppressed recipient) as `block` and keep transient ones (429, auth or connection) as `hold`. Not needed now: the schedule is bounded.
- **Reminder versus request email (from Task 84a).** The emailed branch of `signing_due_reminders`, and `remindSigner`'s choice between the two emails, test whether `email_sent` exists at any time, not since the latest `sent` event. After a Send again whose new request email was held, the tick sends a "Reminder", not the request email, for the new link. The words are slightly off, but the email still carries the fresh working link.
- **M6.** It stays open for `engine_emit`'s next re-creation.

### Verdict

All ruled findings are ADDRESSED: I1, I2, M1, M2, M3, M4, M5 and M7, with M6 noted.
- No Critical or Important breakage. Staff isolation of the new functions is proved, the retry schedule is bounded, and the gate mapping is correct.
- Two new Minor items: B1 (held request emails on links with a day or less left are never retried, and the screen does not say so) and B2 (the PDF mime filter is missing from the offer list).

**Task quality:** Approved

**Reasoning:** Every ruled finding is fixed in SQL or TypeScript with tests, and the staff record screens now report what actually happened, whatever the number of events. The remaining items are Minor and can be carried.
